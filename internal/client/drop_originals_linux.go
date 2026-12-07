//go:build linux && atlas_drop

package client

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/filesystem"
	"github.com/pocketcontext-labs/pocketcontext-atlas/internal/dropfiles"
	"github.com/pocketcontext-labs/pocketcontext-core/appserver"
)

const maxOriginal = 100 << 20 // sources.original collection limit

// Content-address the immutable original before its source record commits.
// PocketBase retains the local copy for all reads, including after depletion.
func reconcileDropOriginals(ctx context.Context, app core.App, p *appserver.Project, mode string) error {
	marker := filepath.Join(p.Cache, "originals-enrolled")
	objects, err := dropfiles.FromEnvironment()
	if err != nil {
		return err
	}
	if _, err := app.DB().NewQuery("CREATE TABLE IF NOT EXISTS _atlas_drop_original_sizes (source TEXT PRIMARY KEY, bytes INTEGER NOT NULL CHECK(bytes >= 0))").Execute(); err != nil {
		return err
	}
	app.OnRecordCreateExecute("sources").BindFunc(func(e *core.RecordEvent) error {
		files := e.Record.GetUnsavedFiles("original")
		if len(files) != 1 {
			return errors.New("one source original is required")
		}
		size := files[0].Size
		if size < 0 || size > maxOriginal {
			return errors.New("invalid source original size")
		}
		if _, err := e.App.DB().NewQuery("INSERT OR REPLACE INTO _atlas_drop_original_sizes(source,bytes) VALUES({:id},{:size})").Bind(dbx.Params{"id": e.Record.Id, "size": size}).Execute(); err != nil {
			return err
		}
		if objects == nil {
			return e.Next()
		}
		f, err := files[0].Reader.Open()
		if err != nil {
			return err
		}
		defer f.Close()
		hash := sha256.New()
		n, err := io.Copy(hash, io.LimitReader(f, maxOriginal+1))
		if err != nil {
			return err
		}
		if n != files[0].Size || n > maxOriginal {
			return errors.New("invalid source original size")
		}
		if _, err = f.Seek(0, io.SeekStart); err != nil {
			return err
		}
		op, cancel := context.WithTimeout(e.Context, 2*time.Minute)
		defer cancel()
		if err := objects.Put(op, hex.EncodeToString(hash.Sum(nil)), n, f); err != nil {
			return fmt.Errorf("replicate source original: %w", err)
		}
		return e.Next()
	})
	if objects == nil {
		if err := os.Remove(marker); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		return nil
	}
	if err := uploadPendingDropOriginals(ctx, app, objects); err != nil {
		return err
	}
	if _, err := os.Stat(marker); err == nil && mode != "recovered" {
		return nil
	} else if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	fs, err := app.NewFilesystem()
	if err != nil {
		return err
	}
	defer fs.Close()
	fs.SetContext(ctx)
	for offset := 0; ; offset += 200 {
		records, err := app.FindRecordsByFilter("sources", "", "id", 200, offset)
		if err != nil {
			return err
		}
		for _, r := range records {
			if err := reconcileOriginal(ctx, objects, fs, r, mode == "recovered"); err != nil {
				return fmt.Errorf("source %s: %w", r.Id, err)
			}
		}
		if len(records) < 200 {
			break
		}
	}
	return os.WriteFile(marker, []byte("1\n"), 0600)
}

func reconcileOriginal(ctx context.Context, objects dropfiles.Objects, fs *filesystem.System, record *core.Record, restore bool) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	fs.SetContext(ctx)
	key := record.BaseFilesPath() + "/" + record.GetString("original")
	digest := record.GetString("sha256")
	// Stage and verify both promotion and restore before publishing any bytes.
	staging, err := os.CreateTemp("", "atlas-original-")
	if err != nil {
		return err
	}
	defer os.Remove(staging.Name())
	defer staging.Close()
	var reader io.ReadCloser
	if restore {
		if local, err := fs.GetReader(key); err == nil {
			h := sha256.New()
			n, readErr := io.Copy(h, io.LimitReader(local, maxOriginal+1))
			local.Close()
			if readErr == nil && n <= maxOriginal && hex.EncodeToString(h.Sum(nil)) == digest {
				return nil
			}
		}
		reader, err = objects.Get(ctx, digest)
	} else {
		reader, err = fs.GetReader(key)
	}
	if err != nil {
		return err
	}
	defer reader.Close()
	h := sha256.New()
	size, err := io.Copy(io.MultiWriter(staging, h), io.LimitReader(reader, maxOriginal+1))
	if err != nil {
		return err
	}
	if size > maxOriginal || hex.EncodeToString(h.Sum(nil)) != digest {
		return errors.New("source original differs from recorded digest")
	}
	if restore {
		file, err := filesystem.NewFileFromPath(staging.Name())
		if err != nil {
			return err
		}
		return fs.UploadFile(file, key)
	}
	if _, err := staging.Seek(0, io.SeekStart); err != nil {
		return err
	}
	return objects.Put(ctx, digest, size, staging)
}

func uploadPendingDropOriginals(ctx context.Context, app core.App, objects dropfiles.Objects) error {
	var hasPending int
	if err := app.DB().NewQuery("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='_atlas_drop_pending_originals'").Row(&hasPending); err != nil || hasPending == 0 {
		return err
	}
	var ids []string
	if err := app.DB().NewQuery("SELECT source FROM _atlas_drop_pending_originals ORDER BY source").Column(&ids); err != nil {
		return err
	}
	if len(ids) == 0 {
		return nil
	}
	fs, err := app.NewFilesystem()
	if err != nil {
		return err
	}
	defer fs.Close()
	fs.SetContext(ctx)
	for _, id := range ids {
		r, err := app.FindRecordById("sources", id)
		if err != nil {
			return fmt.Errorf("pending source %s: %w", id, err)
		}
		if err := reconcileOriginal(ctx, objects, fs, r, false); err != nil {
			return fmt.Errorf("upload restored source %s: %w", id, err)
		}
		if _, err := app.DB().NewQuery("DELETE FROM _atlas_drop_pending_originals WHERE source={:id}").Bind(dbx.Params{"id": id}).Execute(); err != nil {
			return err
		}
	}
	return nil
}
