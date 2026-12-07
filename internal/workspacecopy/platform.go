//go:build linux && atlas_drop

// Package workspacecopy also implements Drop platform backup and restore using
// the universal portable ZIP format (drop-backup/v1: manifest.json + local/ + s3/).
package workspacecopy

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"github.com/pocketcontext-labs/pocketcontext-atlas/internal/buildinfo"
	"github.com/pocketcontext-labs/pocketcontext-core/appserver"
	"github.com/pocketcontext-labs/pocketcontext-core/portablebackup"
)

const MaxPlatformArchive = 90 << 20
const HardMaxPlatformArchive int64 = 5 << 30
const maxSourceOriginalBytes int64 = 100 << 20

var ErrPlatformArchiveLimit = errors.New("platform backup exceeds archive size limit")

// ClampPlatformArchiveLimit resolves an optional per-request backup ceiling.
// Zero or negative values fall back to the historical 90 MiB default.
func ClampPlatformArchiveLimit(limit int64) int64 {
	if limit <= 0 {
		return MaxPlatformArchive
	}
	if limit > HardMaxPlatformArchive {
		return HardMaxPlatformArchive
	}
	return limit
}

type Platform struct {
	Root, Live, Project, AppID, OwnerEmail string
	Objects                                Objects
}

type sourceFile struct {
	ID     string
	Path   string
	SHA256 string
	Size   int64 // -1 when _atlas_drop_original_sizes has no entry
}

func (p Platform) scratch() (string, error) { return os.MkdirTemp(p.Root, ".platform-backup-") }

func tableExists(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, name string) (bool, error) {
	var n int
	if err := q.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?", name).Scan(&n); err != nil {
		return false, err
	}
	return n > 0, nil
}

// WithArchive supplies the finished file while its temporary directory exists.
func (p Platform) WithArchive(ctx context.Context, send func(*os.File) error) error {
	return p.WithArchiveLimit(ctx, MaxPlatformArchive, send)
}

// WithArchiveLimit builds the universal drop-backup/v1 portable ZIP up to
// maxBytes (clamped to HardMaxPlatformArchive).
func (p Platform) WithArchiveLimit(ctx context.Context, maxBytes int64, send func(*os.File) error) error {
	maxBytes = ClampPlatformArchiveLimit(maxBytes)
	dir, err := p.scratch()
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)

	// Verify live database belongs to this Drop app and collect source original metadata.
	liveDB, err := openCopy(p.Live, false)
	if err != nil {
		return err
	}
	conn, err := liveDB.Conn(ctx)
	if err != nil {
		liveDB.Close()
		return err
	}
	var source string
	if err := conn.QueryRowContext(ctx, "SELECT app_id FROM _atlas_drop_identity").Scan(&source); err != nil || source != p.AppID {
		conn.Close()
		liveDB.Close()
		return errors.New("source database identity mismatch")
	}
	var collection string
	var files []sourceFile
	hasSources, err := tableExists(ctx, conn, "sources")
	if err != nil {
		conn.Close()
		liveDB.Close()
		return err
	}
	if hasSources {
		if err := conn.QueryRowContext(ctx, "SELECT id FROM _collections WHERE name='sources'").Scan(&collection); err != nil {
			conn.Close()
			liveDB.Close()
			return err
		}
		files, err = sourceList(ctx, conn)
		if err != nil {
			conn.Close()
			liveDB.Close()
			return err
		}
	}
	conn.Close()
	liveDB.Close()

	projectDir := filepath.Dir(p.Project)
	excludeLocal := []string{"pocketcontext.db"}
	var extraLocal []portablebackup.ExtraFile

	// Hydrate any S3-only source originals that are not yet cached under projectDir/storage.
	remoteDir := filepath.Join(dir, "remote")
	for _, f := range files {
		rel := "storage/" + collection + "/" + f.Path
		localPath := filepath.Join(projectDir, filepath.FromSlash(rel))
		needRemote := false
		if local, err := os.Open(localPath); err == nil {
			var verifyErr error
			if f.Size >= 0 {
				verifyErr = verifiedFile(io.Discard, local, f.Size, f.SHA256)
			} else {
				_, verifyErr = verifyReaderDigest(io.Discard, local, f.SHA256)
			}
			local.Close()
			if verifyErr != nil {
				// Avoid walking a corrupted local cache entry; pull verified copy from S3.
				excludeLocal = append(excludeLocal, rel)
				needRemote = true
			}
		} else if errors.Is(err, os.ErrNotExist) {
			needRemote = true
		} else {
			return err
		}
		if !needRemote {
			continue
		}
		if p.Objects == nil {
			return fmt.Errorf("missing local source original %s and object store unavailable", f.Path)
		}
		if err := os.MkdirAll(remoteDir, 0700); err != nil {
			return err
		}
		reader, err := p.Objects.Get(ctx, f.SHA256)
		if err != nil {
			return err
		}
		dstPath := filepath.Join(remoteDir, strings.ReplaceAll(f.Path, "/", "-"))
		dst, err := os.OpenFile(dstPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			reader.Close()
			return err
		}
		var verifyErr error
		if f.Size >= 0 {
			verifyErr = verifiedFile(dst, reader, f.Size, f.SHA256)
		} else {
			_, verifyErr = verifyReaderDigest(dst, reader, f.SHA256)
		}
		closeErr := errors.Join(reader.Close(), dst.Close())
		if verifyErr != nil || closeErr != nil {
			return errors.Join(verifyErr, closeErr)
		}
		extraLocal = append(extraLocal, portablebackup.ExtraFile{
			ZipPath:    rel,
			SourcePath: dstPath,
			StoreOnly:  true,
		})
	}

	outPath := filepath.Join(dir, "backup.zip")
	if err := portablebackup.Create(ctx, outPath, portablebackup.CreateOptions{
		App:                "atlas",
		Version:            buildinfo.Version,
		LiveDB:             p.Live,
		LocalDir:           projectDir,
		ExcludeLocal:       excludeLocal,
		StoreLocalPrefixes: []string{"storage"},
		ExtraLocal:         extraLocal,
		MaxBytes:           maxBytes,
		TempDir:            dir,
		SanitizeDB:         sanitizeAtlasExportDB,
	}); err != nil {
		if errors.Is(err, portablebackup.ErrArchiveTooLarge) {
			return ErrPlatformArchiveLimit
		}
		return err
	}

	out, err := os.Open(outPath)
	if err != nil {
		return err
	}
	defer out.Close()
	return send(out)
}

func sourceList(ctx context.Context, conn *sql.Conn) ([]sourceFile, error) {
	hasSizes, err := tableExists(ctx, conn, "_atlas_drop_original_sizes")
	if err != nil {
		return nil, err
	}
	query := "SELECT id, original, sha256, -1 FROM sources ORDER BY id"
	if hasSizes {
		query = "SELECT s.id, s.original, s.sha256, COALESCE(sz.bytes, -1) FROM sources s LEFT JOIN _atlas_drop_original_sizes sz ON sz.source=s.id ORDER BY s.id"
	}
	rows, err := conn.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result []sourceFile
	for rows.Next() {
		var id, name string
		var f sourceFile
		if err = rows.Scan(&id, &name, &f.SHA256, &f.Size); err != nil {
			return nil, err
		}
		if !checkedPath(id) || !checkedPath(name) || strings.Contains(id+name, "/") || !digestID.MatchString(f.SHA256) || f.Size > maxSourceOriginalBytes {
			return nil, errors.New("invalid source metadata")
		}
		f.ID = id
		f.Path = id + "/" + name
		result = append(result, f)
	}
	return result, rows.Err()
}

func verifyReaderDigest(dst io.Writer, src io.Reader, digest string) (int64, error) {
	if !digestID.MatchString(digest) {
		return 0, errors.New("invalid file digest")
	}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(dst, h), io.LimitReader(src, maxSourceOriginalBytes+1))
	if err != nil {
		return 0, err
	}
	if n > maxSourceOriginalBytes || hex.EncodeToString(h.Sum(nil)) != digest {
		return 0, errors.New("source size or digest mismatch")
	}
	return n, nil
}

func platformID(job string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(job)))[:32] }

// StagePlatform validates the complete archive before making the restore request
// visible to the supervisor.
func (p Platform) StagePlatform(ctx context.Context, job, source string, body io.Reader) error {
	return p.StagePlatformLimit(ctx, job, source, body, MaxPlatformArchive)
}

func (p Platform) StagePlatformLimit(ctx context.Context, job, source string, body io.Reader, maxBytes int64) error {
	maxBytes = ClampPlatformArchiveLimit(maxBytes)
	dir, err := p.scratch()
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	input := filepath.Join(dir, "download.zip")
	f, err := os.Create(input)
	if err != nil {
		return err
	}
	n, err := io.Copy(f, io.LimitReader(body, maxBytes+1))
	err = errors.Join(err, f.Close())
	if err != nil {
		return err
	}
	if n > maxBytes {
		return ErrPlatformArchiveLimit
	}
	manifest, err := portablebackup.ReadManifest(input)
	if err != nil || manifest.Format != portablebackup.FormatV1 {
		return errors.New("unsupported portable backup archive format")
	}
	return p.stagePortableV1(ctx, dir, input, job, maxBytes)
}

func sanitizeAtlasExportDB(ctx context.Context, dbPath string) error {
	db, err := openCopy(dbPath, false)
	if err != nil {
		return err
	}
	conn, err := db.Conn(ctx)
	if err != nil {
		_ = db.Close()
		return err
	}
	var hasTokenKey int
	_ = conn.QueryRowContext(ctx, "SELECT count(*) FROM pragma_table_info('users') WHERE name='tokenKey'").Scan(&hasTokenKey)
	_ = conn.Close()
	_ = db.Close()
	if hasTokenKey > 0 {
		if err := portablebackup.ScrubPocketBaseAuthSnapshot(ctx, dbPath); err != nil {
			return err
		}
	}
	db, err = openCopy(dbPath, false)
	if err != nil {
		return err
	}
	defer db.Close()
	conn, err = db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, "PRAGMA trusted_schema = OFF"); err != nil {
		return err
	}
	_, err = conn.ExecContext(ctx, "VACUUM")
	return err
}

func (p Platform) stagePortableV1(ctx context.Context, dir, input, job string, maxBytes int64) error {
	extractDir := filepath.Join(dir, "extracted")
	extracted, err := portablebackup.ExtractAndValidate(ctx, input, extractDir, portablebackup.ExtractOptions{
		ExpectedApp: "atlas",
		MaxBytes:    maxBytes,
		ValidateDB: func(dbPath string) error {
			return portablebackup.ValidateSafeSQLiteSchema(ctx, dbPath, portablebackup.SafeSchemaOptions{})
		},
	})
	if err != nil {
		if errors.Is(err, portablebackup.ErrArchiveTooLarge) {
			return ErrPlatformArchiveLimit
		}
		return err
	}

	target := filepath.Join(dir, "data.db")
	if err := os.Rename(extracted.DBPath, target); err != nil {
		return err
	}

	db, err := openCopy(target, false)
	if err != nil {
		return err
	}
	defer db.Close()
	conn, err := db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, "PRAGMA trusted_schema = OFF"); err != nil {
		return err
	}

	hasCollections, err := tableExists(ctx, conn, "_collections")
	if err != nil || !hasCollections {
		return errors.New("restored database is missing PocketBase schema")
	}
	hasUsers, err := tableExists(ctx, conn, "users")
	if err != nil || !hasUsers {
		return errors.New("restored database is missing users table")
	}

	var priorAppID string
	if hasIdentity, err := tableExists(ctx, conn, "_atlas_drop_identity"); err == nil && hasIdentity {
		_ = conn.QueryRowContext(ctx, "SELECT coalesce(min(app_id), '') FROM _atlas_drop_identity").Scan(&priorAppID)
	}

	// Verify all source originals exist inside the archive before mutating anything on disk.
	hasSources, err := tableExists(ctx, conn, "sources")
	if err != nil {
		return err
	}
	var collection string
	var files []sourceFile
	if hasSources {
		if err := conn.QueryRowContext(ctx, "SELECT id FROM _collections WHERE name='sources'").Scan(&collection); err != nil {
			return err
		}
		files, err = sourceList(ctx, conn)
		if err != nil {
			return err
		}
		if err := verifyStagedSources(ctx, filepath.Join(extracted.LocalDir, "storage", collection), files); err != nil {
			return err
		}
	}

	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	// Re-bind database identity to this Drop application.
	if _, err := tx.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS _atlas_drop_identity (app_id TEXT PRIMARY KEY NOT NULL); DELETE FROM _atlas_drop_identity; INSERT INTO _atlas_drop_identity(app_id) VALUES (?)", p.AppID); err != nil {
		return err
	}

	// Reconcile the single workspace owner, remove any extra users/_superusers,
	// and set Core's hosted owner parameter key.
	if email := strings.ToLower(strings.TrimSpace(p.OwnerEmail)); email != "" {
		var ownerID string
		if err := tx.QueryRowContext(ctx, "SELECT id FROM users ORDER BY created ASC, id ASC LIMIT 1").Scan(&ownerID); err == nil && ownerID != "" {
			if _, err := tx.ExecContext(ctx, "DELETE FROM users WHERE id != ?", ownerID); err != nil {
				return fmt.Errorf("prune extra users: %w", err)
			}
			if _, err := tx.ExecContext(ctx, "UPDATE users SET email = ? WHERE id = ?", email, ownerID); err != nil {
				return fmt.Errorf("reconcile owner email: %w", err)
			}
			if hasParams, err := tableExists(ctx, tx, "_params"); err == nil && hasParams {
				encoded, _ := json.Marshal(ownerID)
				if _, err := tx.ExecContext(ctx, "DELETE FROM _params WHERE id = 'hosted_owner_id'"); err != nil {
					return fmt.Errorf("clear legacy hosted owner id: %w", err)
				}
				if _, err := tx.ExecContext(ctx, "INSERT INTO _params(id, value, created, updated) VALUES(?, ?, strftime('%Y-%m-%d %H:%M:%fZ','now'), strftime('%Y-%m-%d %H:%M:%fZ','now')) ON CONFLICT(id) DO UPDATE SET value=excluded.value", appserver.HostedOwnerIDParamKey, string(encoded)); err != nil {
					return fmt.Errorf("reconcile hosted owner id: %w", err)
				}
			}
		}
	}
	if hasSuperusers, err := tableExists(ctx, tx, "_superusers"); err == nil && hasSuperusers {
		if _, err := tx.ExecContext(ctx, "DELETE FROM _superusers"); err != nil {
			return fmt.Errorf("clear superusers: %w", err)
		}
	}

	// Clear stale cross-app workspace copy metadata (other app's S3 chunks are unreachable).
	if priorAppID != p.AppID {
		if hasCopies, err := tableExists(ctx, tx, "_drop_workspace_copies"); err == nil && hasCopies {
			if _, err := tx.ExecContext(ctx, "DELETE FROM _drop_workspace_copies"); err != nil {
				return err
			}
		}
	}

	// Ensure original byte sizes are recorded and queue every source original for
	// S3 replica backfill on next backend startup.
	if hasSources {
		if _, err := tx.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS _atlas_drop_original_sizes (source TEXT PRIMARY KEY, bytes INTEGER NOT NULL CHECK(bytes >= 0))"); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS _atlas_drop_pending_originals (source TEXT PRIMARY KEY); DELETE FROM _atlas_drop_pending_originals"); err != nil {
			return err
		}
		for _, f := range files {
			if _, err := tx.ExecContext(ctx, "INSERT OR REPLACE INTO _atlas_drop_original_sizes(source, bytes) VALUES (?, ?)", f.ID, f.Size); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, "INSERT OR IGNORE INTO _atlas_drop_pending_originals(source) VALUES (?)", f.ID); err != nil {
				return err
			}
		}
	}

	if _, err := tx.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS _atlas_drop_restore_receipts (job TEXT PRIMARY KEY); INSERT OR IGNORE INTO _atlas_drop_restore_receipts(job) VALUES(?)", job); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return err
	}
	if _, err := conn.ExecContext(ctx, "PRAGMA journal_mode=DELETE"); err != nil {
		return err
	}
	conn.Close()
	db.Close()

	// Install only verified source originals into projectDir/storage.
	destStorage := filepath.Join(filepath.Dir(p.Project), "storage")
	if hasSources && len(files) > 0 {
		srcDir := filepath.Join(extracted.LocalDir, "storage", collection)
		dstDir := filepath.Join(destStorage, collection)
		for _, f := range files {
			src := filepath.Join(srcDir, filepath.FromSlash(f.Path))
			dst := filepath.Join(dstDir, filepath.FromSlash(f.Path))
			if err := os.MkdirAll(filepath.Dir(dst), 0700); err != nil {
				return err
			}
			if err := copyFileAtomic(src, dst, 0600); err != nil {
				return err
			}
		}
	}

	if err := os.RemoveAll(extractDir); err != nil {
		return err
	}
	if err := os.Remove(input); err != nil {
		return err
	}
	return p.finalizeStagedRestore(dir, target, job)
}

func (p Platform) finalizeStagedRestore(dir, target, job string) error {
	if err := synced(target); err != nil {
		return err
	}
	for name, value := range map[string]string{"id": platformID(job), "platform-job": job} {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(value), 0600); err != nil {
			return err
		}
		if err := synced(path); err != nil {
			return err
		}
	}
	if err := synced(dir); err != nil {
		return err
	}
	if err := os.Rename(dir, filepath.Join(p.Root, "owner-restore")); err != nil {
		return err
	}
	return synced(p.Root)
}

func copyFileAtomic(srcPath, dstPath string, mode os.FileMode) error {
	src, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer src.Close()
	dir := filepath.Dir(dstPath)
	tmp, err := os.CreateTemp(dir, ".restore-file-")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	ok := false
	defer func() {
		if !ok {
			_ = tmp.Close()
			_ = os.Remove(tmpPath)
		}
	}()
	if err := tmp.Chmod(mode); err != nil {
		return err
	}
	if _, err := io.Copy(tmp, src); err != nil {
		return err
	}
	if err := tmp.Sync(); err != nil {
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, dstPath); err != nil {
		return err
	}
	ok = true
	return synced(dir)
}

func (p Platform) Applied(ctx context.Context, job string) (bool, error) {
	db, err := sql.Open("sqlite3", p.Live+"?mode=ro")
	if err != nil {
		return false, err
	}
	defer db.Close()
	var n int
	if err = db.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_schema WHERE name='_atlas_drop_restore_receipts'").Scan(&n); err != nil || n == 0 {
		return false, err
	}
	err = db.QueryRowContext(ctx, "SELECT count(*) FROM _atlas_drop_restore_receipts WHERE job=?", job).Scan(&n)
	return n != 0, err
}

func verifyStagedSources(ctx context.Context, baseDir string, files []sourceFile) error {
	if len(files) == 0 {
		return nil
	}
	workers := min(max(runtime.NumCPU(), 1), 4, len(files))
	workCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	jobs := make(chan int, len(files))
	for i := range files {
		jobs <- i
	}
	close(jobs)

	var firstErr error
	var mu sync.Mutex
	var wg sync.WaitGroup
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for idx := range jobs {
				if workCtx.Err() != nil {
					return
				}
				f := &files[idx]
				full := filepath.Join(baseDir, filepath.FromSlash(f.Path))
				st, err := os.Lstat(full)
				if err == nil && !st.Mode().IsRegular() {
					err = errors.New("non-regular source original in archive")
				}
				if err == nil {
					fd, openErr := os.Open(full)
					if openErr != nil {
						err = openErr
					} else {
						if f.Size >= 0 {
							err = verifiedFile(io.Discard, fd, f.Size, f.SHA256)
						} else {
							var n int64
							n, err = verifyReaderDigest(io.Discard, fd, f.SHA256)
							if err == nil {
								f.Size = n
							}
						}
						_ = fd.Close()
					}
				}
				if err != nil {
					mu.Lock()
					if firstErr == nil {
						firstErr = fmt.Errorf("source original %s: %w", f.Path, err)
						cancel()
					}
					mu.Unlock()
					return
				}
			}
		}()
	}
	wg.Wait()
	return firstErr
}
