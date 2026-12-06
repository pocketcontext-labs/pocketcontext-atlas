package atlasruntime

import (
	"math"
	"slices"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

const SettingsRecordID = "projectsettings"

func missingError() error {
	return router.NewNotFoundError("The requested resource wasn't found.", nil)
}

// RequireSpace returns the space record and refuses writes to an archived space.
func RequireSpace(app core.App, space string, write bool) (*core.Record, error) {
	if !id15Pattern.MatchString(space) {
		return nil, missingError()
	}
	rec, err := app.FindRecordById("spaces", space)
	if err != nil || rec == nil {
		return nil, missingError()
	}
	if write && rec.GetBool("archived") {
		return nil, router.NewForbiddenError("Restore this archived space before making changes.", nil)
	}
	return rec, nil
}

func settingsRecord(app core.App) (*core.Record, error) {
	return app.FindRecordById("settings", SettingsRecordID)
}

func DefaultSpace(app core.App) (*core.Record, error) {
	s, err := settingsRecord(app)
	if err != nil {
		return nil, err
	}
	return app.FindRecordById("spaces", s.GetString("default_space"))
}

func writeAudit(app core.App, space string, record *core.Record, action string, changes map[string]any) error {
	col, err := app.FindCollectionByNameOrId("audit_log")
	if err != nil {
		return err
	}
	row := core.NewRecord(col)
	row.Set("space", space)
	row.Set("action", action)
	row.Set("collection", record.Collection().Name)
	row.Set("record", record.Id)
	row.Set("changes", changes)
	return app.Save(row)
}

func validSpaceName(v any) (string, error) {
	s, ok := v.(string)
	if !ok {
		return "", badRequest("Space name must contain 1-200 characters.")
	}
	trimmed := strings.TrimSpace(s)
	if trimmed == "" || utf16Len(trimmed) > 200 {
		return "", badRequest("Space name must contain 1-200 characters.")
	}
	return trimmed, nil
}

func onlyBodyKeys(body map[string]any, allowed []string) error {
	for k := range body {
		if !slices.Contains(allowed, k) {
			return badRequest(k + " cannot be set here")
		}
	}
	return nil
}

func checkExpectedRevision(body map[string]any, record *core.Record) error {
	raw, ok := body["expected_revision"]
	if !ok {
		return badRequest("expected_revision required")
	}
	var expected int
	switch v := raw.(type) {
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) || math.Trunc(v) != v {
			return badRequest("expected_revision required")
		}
		expected = int(v)
	case int:
		expected = v
	case int64:
		expected = int(v)
	default:
		return badRequest("expected_revision required")
	}
	if record.GetInt("revision") != expected {
		return router.NewApiError(409, "Revision conflict", nil)
	}
	return nil
}

// CreateSpace creates a new space and writes its audit row inside one transaction.
func CreateSpace(app core.App, name any) (*core.Record, error) {
	trimmed, err := validSpaceName(name)
	if err != nil {
		return nil, err
	}
	var record *core.Record
	err = app.RunInTransaction(func(tx core.App) error {
		col, err := tx.FindCollectionByNameOrId("spaces")
		if err != nil {
			return err
		}
		record = core.NewRecord(col)
		record.Set("name", trimmed)
		record.Set("archived", false)
		record.Set("revision", 1)
		if err := tx.Save(record); err != nil {
			return err
		}
		return writeAudit(tx, record.Id, record, "create", map[string]any{
			"revision": 1,
			"name":     record.GetString("name"),
		})
	})
	if err != nil {
		return nil, err
	}
	return record, nil
}

func spacesCreateRequest(e *core.RecordRequestEvent) error {
	info, err := e.RequestInfo()
	if err != nil {
		return err
	}
	if err := onlyBodyKeys(info.Body, []string{"name"}); err != nil {
		return err
	}
	rec, err := CreateSpace(e.App, info.Body["name"])
	if err != nil {
		return err
	}
	fresh, err := e.App.FindRecordById("spaces", rec.Id)
	if err != nil {
		return err
	}
	return e.JSON(200, fresh)
}

func spacesUpdateRequest(e *core.RecordRequestEvent) error {
	info, err := e.RequestInfo()
	if err != nil {
		return err
	}
	body := info.Body
	if err := onlyBodyKeys(body, []string{"name", "archived", "expected_revision"}); err != nil {
		return err
	}
	var record *core.Record
	err = e.App.RunInTransaction(func(tx core.App) error {
		var err error
		record, err = RequireSpace(tx, e.Record.Original().Id, false)
		if err != nil {
			return err
		}
		if err := checkExpectedRevision(body, record); err != nil {
			return err
		}
		changes := map[string]any{}
		if nameVal, has := body["name"]; has {
			trimmed, err := validSpaceName(nameVal)
			if err != nil {
				return err
			}
			changes["name"] = trimmed
			record.Set("name", trimmed)
		}
		if archVal, has := body["archived"]; has {
			archived, ok := archVal.(bool)
			if !ok {
				return badRequest("archived must be a boolean.")
			}
			if archived {
				s, err := settingsRecord(tx)
				if err != nil {
					return err
				}
				if s.GetString("default_space") == record.Id {
					return badRequest("The default space cannot be archived; make another space the default first.")
				}
			}
			changes["archived"] = archived
			record.Set("archived", archived)
		}
		if len(changes) == 0 {
			return badRequest("No space changes supplied.")
		}
		record.Set("revision", record.GetInt("revision")+1)
		if err := tx.Save(record); err != nil {
			return err
		}
		changes["revision"] = record.GetInt("revision")
		return writeAudit(tx, record.Id, record, "update", changes)
	})
	if err != nil {
		return err
	}
	fresh, err := e.App.FindRecordById("spaces", record.Id)
	if err != nil {
		return err
	}
	return e.JSON(200, fresh)
}

func settingsUpdateRequest(e *core.RecordRequestEvent) error {
	info, err := e.RequestInfo()
	if err != nil {
		return err
	}
	body := info.Body
	if err := onlyBodyKeys(body, []string{"default_space", "expected_revision"}); err != nil {
		return err
	}
	var record *core.Record
	err = e.App.RunInTransaction(func(tx core.App) error {
		var err error
		record, err = settingsRecord(tx)
		if err != nil {
			return err
		}
		if e.Record.Original().Id != record.Id {
			return missingError()
		}
		if err := checkExpectedRevision(body, record); err != nil {
			return err
		}
		defaultSpaceID, _ := body["default_space"].(string)
		space, err := RequireSpace(tx, defaultSpaceID, false)
		if err != nil {
			return err
		}
		if space.GetBool("archived") {
			return badRequest("Restore this archived space before making it the default.")
		}
		record.Set("default_space", space.Id)
		record.Set("revision", record.GetInt("revision")+1)
		if err := tx.Save(record); err != nil {
			return err
		}
		return writeAudit(tx, space.Id, record, "update", map[string]any{
			"revision":      record.GetInt("revision"),
			"default_space": space.Id,
		})
	})
	if err != nil {
		return err
	}
	fresh, err := e.App.FindRecordById("settings", record.Id)
	if err != nil {
		return err
	}
	return e.JSON(200, fresh)
}

func defaultSpaceRequest(e *core.RequestEvent) error {
	e.Response.Header().Set("Cache-Control", "no-store")
	record, err := settingsRecord(e.App)
	if err != nil {
		return err
	}
	space, err := e.App.FindRecordById("spaces", record.GetString("default_space"))
	if err != nil {
		return err
	}
	return e.JSON(200, map[string]any{
		"id":                space.Id,
		"name":              space.GetString("name"),
		"archived":          space.GetBool("archived"),
		"revision":          space.GetInt("revision"),
		"settings_revision": record.GetInt("revision"),
	})
}
