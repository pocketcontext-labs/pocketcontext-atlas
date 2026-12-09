package atlasruntime

import (
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	"github.com/pocketcontext-labs/pocketcontext-core/appserver"
)

const (
	mcpSettingsTable = "_atlas_mcp_settings"
	mcpSettingsID    = "singleton"
)

// MCPRedirectExceptions returns the owner-configured private-scheme OAuth
// callback exceptions for pocketcontext-core's dynamic MCP OAuth hook.
// Stored in a lazily-created internal SQLite table so _migrations stays
// identical to format 1 and older binaries remain rollback-compatible.
func MCPRedirectExceptions(app core.App) ([]string, error) {
	uris, _, err := readMCPRedirectExceptions(app)
	if err != nil || len(uris) == 0 {
		return nil, nil
	}
	return appserver.ValidateOAuthRedirectExceptions(uris)
}

func ensureMCPSettingsTable(app core.App) error {
	_, err := app.DB().NewQuery(`CREATE TABLE IF NOT EXISTS ` + mcpSettingsTable + ` (
		id TEXT PRIMARY KEY NOT NULL,
		redirect_exceptions TEXT NOT NULL DEFAULT '[]',
		revision INTEGER NOT NULL DEFAULT 1,
		updated TEXT NOT NULL DEFAULT ''
	)`).Execute()
	return err
}

func readMCPRedirectExceptions(app core.App) ([]string, int, error) {
	var row struct {
		RedirectExceptions string `db:"redirect_exceptions"`
		Revision           int    `db:"revision"`
	}
	err := app.DB().NewQuery(
		"SELECT redirect_exceptions, revision FROM " + mcpSettingsTable + " WHERE id = {:id}",
	).Bind(dbx.Params{"id": mcpSettingsID}).One(&row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) || strings.Contains(err.Error(), "no such table") {
			return []string{}, 1, nil
		}
		return nil, 0, err
	}
	raw := strings.TrimSpace(row.RedirectExceptions)
	if raw == "" || raw == "null" {
		return []string{}, max(1, row.Revision), nil
	}
	var uris []string
	if err := json.Unmarshal([]byte(raw), &uris); err != nil || uris == nil {
		return []string{}, max(1, row.Revision), nil
	}
	return uris, max(1, row.Revision), nil
}

func mcpRedirectExceptionsGetRequest(e *core.RequestEvent) error {
	e.Response.Header().Set("Cache-Control", "no-store")
	uris, rev, err := readMCPRedirectExceptions(e.App)
	if err != nil {
		return err
	}
	return e.JSON(200, map[string]any{
		"mcp_redirect_exceptions": uris,
		"revision":                rev,
	})
}

func parseExpectedRevision(raw any) (int, error) {
	switch v := raw.(type) {
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) || math.Trunc(v) != v {
			return 0, badRequest("expected_revision must be an integer")
		}
		return int(v), nil
	case int:
		return v, nil
	case int64:
		return int(v), nil
	default:
		return 0, badRequest("expected_revision must be an integer")
	}
}

func mcpRedirectExceptionsUpdateRequest(e *core.RequestEvent) error {
	e.Response.Header().Set("Cache-Control", "no-store")
	info, err := e.RequestInfo()
	if err != nil {
		return err
	}
	body := info.Body
	if err := onlyBodyKeys(body, []string{"mcp_redirect_exceptions", "expected_revision"}); err != nil {
		return err
	}
	raw, exists := body["mcp_redirect_exceptions"]
	if !exists {
		return badRequest("mcp_redirect_exceptions is required (an array of exact private callback URIs).")
	}
	var uris []string
	if raw != nil {
		encoded, err := json.Marshal(raw)
		if err != nil {
			return badRequest("mcp_redirect_exceptions must be an array of exact private callback URIs.")
		}
		if err := json.Unmarshal(encoded, &uris); err != nil || uris == nil {
			return badRequest("mcp_redirect_exceptions must be an array of exact private callback URIs.")
		}
	} else {
		uris = []string{}
	}
	valid, err := appserver.ValidateOAuthRedirectExceptions(uris)
	if err != nil {
		return badRequest(err.Error())
	}
	if valid == nil {
		valid = []string{}
	}
	encodedValid, err := json.Marshal(valid)
	if err != nil {
		return err
	}

	var nextRev int
	err = e.App.RunInTransaction(func(tx core.App) error {
		if err := ensureMCPSettingsTable(tx); err != nil {
			return err
		}
		oldURIs, curRev, err := readMCPRedirectExceptions(tx)
		if err != nil {
			return err
		}
		if rawRev, hasRev := body["expected_revision"]; hasRev {
			expected, err := parseExpectedRevision(rawRev)
			if err != nil {
				return err
			}
			if curRev != expected {
				return router.NewApiError(409, "Revision conflict", nil)
			}
		}
		nextRev = curRev + 1
		now := time.Now().UTC().Format(time.RFC3339)
		if _, err := tx.DB().NewQuery(`INSERT INTO `+mcpSettingsTable+` (id, redirect_exceptions, revision, updated)
			VALUES ({:id}, {:uris}, {:rev}, {:updated})
			ON CONFLICT(id) DO UPDATE SET
				redirect_exceptions = excluded.redirect_exceptions,
				revision = excluded.revision,
				updated = excluded.updated`).Bind(dbx.Params{
			"id":      mcpSettingsID,
			"uris":    string(encodedValid),
			"rev":     nextRev,
			"updated": now,
		}).Execute(); err != nil {
			return err
		}
		if rec, err := settingsRecord(tx); err == nil && rec != nil {
			_ = writeAudit(tx, rec.GetString("default_space"), rec, "update", map[string]any{
				"mcp_redirect_exceptions": map[string]any{
					"old_count": len(oldURIs),
					"new_count": len(valid),
					"revision":  nextRev,
				},
			})
		}
		return nil
	})
	if err != nil {
		return err
	}
	return e.JSON(200, map[string]any{
		"mcp_redirect_exceptions": valid,
		"revision":                nextRev,
	})
}
