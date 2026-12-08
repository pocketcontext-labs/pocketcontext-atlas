//go:build linux && atlas_drop

package client

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/pocketcontext-labs/pocketcontext-atlas/internal/atlaspolicy"
	"github.com/pocketcontext-labs/pocketcontext-atlas/internal/dropfiles"
	"github.com/pocketcontext-labs/pocketcontext-atlas/internal/workspacecopy"
	"github.com/pocketcontext-labs/pocketcontext-core/appserver"
)

func dropPolicy() appserver.Policy {
	policy := atlaspolicy.Policy()
	base := policy.PublicRoute
	policy.PublicRoute = func(app core.App) func(string, string) bool {
		allowed := base(app)
		return func(method, path string) bool {
			switch path {
			case "/api/workspace/copies":
				return method == http.MethodGet || method == http.MethodPost
			case "/api/workspace/copies/restore":
				return method == http.MethodPost
			case "/api/drop/custom-domain":
				return method == http.MethodGet
			default:
				return allowed(method, path)
			}
		}
	}
	return policy
}

func registerWorkspaceCopies(e *core.ServeEvent, p *appserver.Project, id string) error {
	objects, err := dropfiles.FromEnvironment()
	if err != nil {
		return err
	}
	return workspacecopy.Register(e, workspacecopy.Config{Root: filepath.Dir(p.Cache), AppID: id, IdentityTable: "_atlas_drop_identity", Files: copyOriginals, Objects: objects, Confirm: confirmCopy})
}

func copyOriginals(ctx context.Context, db *sql.DB) ([]workspacecopy.File, error) {
	rows, err := db.QueryContext(ctx, `SELECT c.id || '/' || s.id || '/' || s.original, s.sha256, sizes.bytes
 FROM sources s JOIN _collections c ON c.name='sources'
 LEFT JOIN _atlas_drop_original_sizes sizes ON sizes.source=s.id ORDER BY s.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var files []workspacecopy.File
	for rows.Next() {
		var f workspacecopy.File
		if err := rows.Scan(&f.Path, &f.SHA256, &f.Size); err != nil {
			return nil, err
		}
		if f.Size < 0 || f.Size > maxOriginal {
			return nil, errors.New("invalid original size in snapshot")
		}
		files = append(files, f)
	}
	return files, rows.Err()
}

func confirmCopy(ctx context.Context) error {
	port := os.Getenv("NIBRUN_HOOK_PORT")
	if port == "" {
		port = "8081"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://127.0.0.1:"+port+"/control/sync", nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+os.Getenv("NIBRUN_HOOK_TOKEN"))
	client := http.Client{Timeout: 30 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("replica sync returned HTTP %d", resp.StatusCode)
	}
	return nil
}
