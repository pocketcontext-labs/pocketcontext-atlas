//go:build linux && atlas_drop

package workspacecopy

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"

	"github.com/pocketcontext-labs/pocketcontext-core/portablebackup"
)

type memObjects map[string][]byte

func (m memObjects) Put(_ context.Context, key string, _ int64, r io.ReadSeeker) error {
	b, err := io.ReadAll(r)
	if err != nil {
		return err
	}
	m[key] = b
	return nil
}

func (m memObjects) Get(_ context.Context, key string) (io.ReadCloser, error) {
	b, ok := m[key]
	if !ok {
		return nil, os.ErrNotExist
	}
	return io.NopCloser(bytes.NewReader(b)), nil
}

func TestClampPlatformArchiveLimit(t *testing.T) {
	if got := ClampPlatformArchiveLimit(0); got != MaxPlatformArchive {
		t.Fatalf("limit(0) = %d, want %d", got, MaxPlatformArchive)
	}
	if got := ClampPlatformArchiveLimit(-10); got != MaxPlatformArchive {
		t.Fatalf("limit(-10) = %d, want %d", got, MaxPlatformArchive)
	}
	if got := ClampPlatformArchiveLimit(256 << 20); got != 256<<20 {
		t.Fatalf("limit(256MiB) = %d, want %d", got, 256<<20)
	}
	if got := ClampPlatformArchiveLimit(10 << 30); got != HardMaxPlatformArchive {
		t.Fatalf("limit(10GiB) = %d, want %d", got, HardMaxPlatformArchive)
	}
}

func seedAtlasDB(t *testing.T, dbPath, ownerEmail, dropAppID string, withSizes bool, sources []struct {
	id, file string
	data     []byte
}) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(dbPath), 0700); err != nil {
		t.Fatal(err)
	}
	db, err := openCopy(dbPath, false)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	schema := `
CREATE TABLE _collections (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE _params (id TEXT PRIMARY KEY, value TEXT NOT NULL, created TEXT, updated TEXT);
CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE spaces (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE pages (id TEXT PRIMARY KEY, space TEXT NOT NULL, slug TEXT NOT NULL, kind TEXT NOT NULL);
CREATE TABLE sources (id TEXT PRIMARY KEY, space TEXT NOT NULL, title TEXT NOT NULL, original TEXT NOT NULL, sha256 TEXT NOT NULL);
INSERT INTO _collections(id, name) VALUES ('colsource000001', 'sources');
INSERT INTO _params(id, value, created, updated) VALUES ('hosted_owner_id', '"oldowner0000001"', '2026-01-01', '2026-01-01');
INSERT INTO users(id, email, created) VALUES ('usr000000000001', ?, '2026-01-01');
INSERT INTO spaces(id, name) VALUES ('spc000000000001', 'Default');
INSERT INTO pages(id, space, slug, kind) VALUES ('pag000000000001', 'spc000000000001', 'migrated-page', 'summary');
`
	if _, err := db.Exec(schema, ownerEmail); err != nil {
		t.Fatal(err)
	}
	if dropAppID != "" {
		if _, err := db.Exec("CREATE TABLE _atlas_drop_identity (app_id TEXT PRIMARY KEY NOT NULL); INSERT INTO _atlas_drop_identity VALUES (?)", dropAppID); err != nil {
			t.Fatal(err)
		}
	}
	if withSizes {
		if _, err := db.Exec("CREATE TABLE _atlas_drop_original_sizes (source TEXT PRIMARY KEY, bytes INTEGER NOT NULL CHECK(bytes >= 0))"); err != nil {
			t.Fatal(err)
		}
	}
	for _, s := range sources {
		sum := sha256.Sum256(s.data)
		if _, err := db.Exec("INSERT INTO sources(id, space, title, original, sha256) VALUES (?, 'spc000000000001', ?, ?, ?)", s.id, s.file, s.file, hex.EncodeToString(sum[:])); err != nil {
			t.Fatal(err)
		}
		if withSizes {
			if _, err := db.Exec("INSERT INTO _atlas_drop_original_sizes(source, bytes) VALUES (?, ?)", s.id, len(s.data)); err != nil {
				t.Fatal(err)
			}
		}
	}
}

func TestPlatformPortableBackupAndExternalImport(t *testing.T) {
	ctx := context.Background()
	srcRoot := t.TempDir()
	srcLive := filepath.Join(srcRoot, "private", "live", "data.db")
	srcProject := filepath.Join(srcRoot, "project", "pocketcontext.db")
	localBytes := []byte("local-atlas-source-bytes")
	remoteBytes := []byte("s3-only-atlas-source-bytes")
	remoteSum := sha256.Sum256(remoteBytes)
	objects := memObjects{hex.EncodeToString(remoteSum[:]): remoteBytes}

	seedAtlasDB(t, srcLive, "source@example.com", "d-source000000001", true, []struct {
		id, file string
		data     []byte
	}{
		{id: "srclocal0000001", file: "hello.md", data: localBytes},
		{id: "srcremote000002", file: "remote.bin", data: remoteBytes},
	})
	localStorage := filepath.Join(srcRoot, "project", "storage", "colsource000001", "srclocal0000001", "hello.md")
	if err := os.MkdirAll(filepath.Dir(localStorage), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(localStorage, localBytes, 0600); err != nil {
		t.Fatal(err)
	}

	srcPlat := Platform{
		Root:    srcRoot,
		Live:    srcLive,
		Project: srcProject,
		AppID:   "d-source000000001",
		Objects: objects,
	}

	var exported bytes.Buffer
	if err := srcPlat.WithArchiveLimit(ctx, MaxPlatformArchive, func(f *os.File) error {
		_, err := io.Copy(&exported, f)
		return err
	}); err != nil {
		t.Fatalf("WithArchiveLimit: %v", err)
	}

	// Verify exported archive is drop-backup/v1 and contains local + S3-hydrated source originals.
	exportedZip := filepath.Join(t.TempDir(), "exported.zip")
	if err := os.WriteFile(exportedZip, exported.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	m, err := portablebackup.ReadManifest(exportedZip)
	if err != nil {
		t.Fatalf("ReadManifest: %v", err)
	}
	if m.Format != portablebackup.FormatV1 || m.App != "atlas" {
		t.Fatalf("unexpected manifest: %+v", m)
	}
	zr, err := zip.OpenReader(exportedZip)
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]bool{}
	for _, f := range zr.File {
		names[f.Name] = true
	}
	zr.Close()
	for _, want := range []string{
		"manifest.json",
		"local/data.db",
		"local/storage/colsource000001/srclocal0000001/hello.md",
		"local/storage/colsource000001/srcremote000002/remote.bin",
	} {
		if !names[want] {
			t.Fatalf("exported zip missing %s (entries: %v)", want, names)
		}
	}

	// Also verify importing a self-hosted Atlas backup (no _atlas_drop_identity, no _atlas_drop_original_sizes).
	shDir := t.TempDir()
	shLive := filepath.Join(shDir, "live", "data.db")
	shProj := filepath.Join(shDir, "project")
	shFileBytes := []byte("from-self-hosted-atlas")
	seedAtlasDB(t, shLive, "selfhosted@example.com", "", false, []struct {
		id, file string
		data     []byte
	}{
		{id: "srcsh0000000001", file: "doc.md", data: shFileBytes},
	})
	shOrig := filepath.Join(shProj, "storage", "colsource000001", "srcsh0000000001", "doc.md")
	if err := os.MkdirAll(filepath.Dir(shOrig), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(shOrig, shFileBytes, 0600); err != nil {
		t.Fatal(err)
	}
	shZip := filepath.Join(shDir, "selfhosted.zip")
	if err := portablebackup.Create(ctx, shZip, portablebackup.CreateOptions{
		App:      "atlas",
		Version:  "0.27.1",
		LiveDB:   shLive,
		LocalDir: shProj,
	}); err != nil {
		t.Fatalf("create self-hosted zip: %v", err)
	}

	dstRoot := t.TempDir()
	dstLive := filepath.Join(dstRoot, "private", "live", "data.db")
	dstProject := filepath.Join(dstRoot, "project", "pocketcontext.db")
	seedAtlasDB(t, dstLive, "drop-owner@example.com", "d-dest00000000001", true, nil)
	dstPlat := Platform{
		Root:       dstRoot,
		Live:       dstLive,
		Project:    dstProject,
		AppID:      "d-dest00000000001",
		OwnerEmail: "Drop-Owner@Example.COM",
	}

	shZipBytes, err := os.ReadFile(shZip)
	if err != nil {
		t.Fatal(err)
	}
	if err := dstPlat.StagePlatformLimit(ctx, "job-import-1", "external", bytes.NewReader(shZipBytes), MaxPlatformArchive); err != nil {
		t.Fatalf("StagePlatformLimit(self-hosted): %v", err)
	}

	stagedDB := filepath.Join(dstRoot, "owner-restore", "data.db")
	db, err := openCopy(stagedDB, true)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	var appID, email, hostedOwner, pageSlug, pendingID, receiptJob string
	var recordedSize int64
	if err := db.QueryRow("SELECT app_id FROM _atlas_drop_identity").Scan(&appID); err != nil || appID != "d-dest00000000001" {
		t.Fatalf("identity = %q, err = %v", appID, err)
	}
	if err := db.QueryRow("SELECT email FROM users WHERE id='usr000000000001'").Scan(&email); err != nil || email != "drop-owner@example.com" {
		t.Fatalf("owner email = %q, err = %v", email, err)
	}
	if err := db.QueryRow("SELECT value FROM _params WHERE id='contextHostedOwnerID'").Scan(&hostedOwner); err != nil || hostedOwner != `"usr000000000001"` {
		t.Fatalf("contextHostedOwnerID = %q, err = %v", hostedOwner, err)
	}
	if err := db.QueryRow("SELECT slug FROM pages WHERE id='pag000000000001'").Scan(&pageSlug); err != nil || pageSlug != "migrated-page" {
		t.Fatalf("page = %q, err = %v", pageSlug, err)
	}
	if err := db.QueryRow("SELECT bytes FROM _atlas_drop_original_sizes WHERE source='srcsh0000000001'").Scan(&recordedSize); err != nil || recordedSize != int64(len(shFileBytes)) {
		t.Fatalf("recordedSize = %d, want %d, err = %v", recordedSize, len(shFileBytes), err)
	}
	if err := db.QueryRow("SELECT source FROM _atlas_drop_pending_originals").Scan(&pendingID); err != nil || pendingID != "srcsh0000000001" {
		t.Fatalf("pending original = %q, err = %v", pendingID, err)
	}
	if err := db.QueryRow("SELECT job FROM _atlas_drop_restore_receipts").Scan(&receiptJob); err != nil || receiptJob != "job-import-1" {
		t.Fatalf("receipt = %q, err = %v", receiptJob, err)
	}

	gotOrig, err := os.ReadFile(filepath.Join(dstRoot, "project", "storage", "colsource000001", "srcsh0000000001", "doc.md"))
	if err != nil || !bytes.Equal(gotOrig, shFileBytes) {
		t.Fatalf("restored source original = %q, err = %v", gotOrig, err)
	}
}

func TestPlatformRejectsWrongAppAndSizeLimit(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	srcLive := filepath.Join(dir, "src.db")
	seedAtlasDB(t, srcLive, "a@example.com", "", true, nil)
	badZip := filepath.Join(dir, "crew.zip")
	if err := portablebackup.Create(ctx, badZip, portablebackup.CreateOptions{
		App:    "crew",
		LiveDB: srcLive,
	}); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(badZip)
	if err != nil {
		t.Fatal(err)
	}

	dstRoot := t.TempDir()
	dstLive := filepath.Join(dstRoot, "private", "live", "data.db")
	seedAtlasDB(t, dstLive, "b@example.com", "d-dest00000000001", true, nil)
	plat := Platform{
		Root:       dstRoot,
		Live:       dstLive,
		Project:    filepath.Join(dstRoot, "project", "pocketcontext.db"),
		AppID:      "d-dest00000000001",
		OwnerEmail: "b@example.com",
	}

	if err := plat.StagePlatformLimit(ctx, "job-wrong-app", "external", bytes.NewReader(raw), MaxPlatformArchive); err == nil {
		t.Fatal("expected StagePlatformLimit to reject app=crew")
	}
	if err := plat.StagePlatformLimit(ctx, "job-too-big", "external", bytes.NewReader(raw), 16); !errors.Is(err, ErrPlatformArchiveLimit) {
		t.Fatalf("expected ErrPlatformArchiveLimit, got %v", err)
	}
}
