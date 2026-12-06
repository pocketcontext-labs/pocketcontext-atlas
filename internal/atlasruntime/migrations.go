package atlasruntime

import (
	"errors"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

func init() {
	core.AppMigrations.Register(migrate1800000000Initial, func(app core.App) error {
		return errors.New("Restore a verified complete backup for rollback")
	}, "1800000000_initial.js")
}

func strPtr(s string) *string { return &s }
func floatPtr(v float64) *float64 {
	return &v
}

func migrate1800000000Initial(app core.App) error {
	authed := "@request.auth.id != '' && @request.auth.collectionName = 'users'"

	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return err
	}
	users.ListRule = nil
	users.ViewRule = strPtr("id = @request.auth.id")
	users.CreateRule = nil
	users.UpdateRule = nil
	users.DeleteRule = nil
	users.ManageRule = nil
	users.AuthRule = strPtr("")
	users.PasswordAuth.Enabled = true
	users.PasswordAuth.IdentityFields = []string{"email"}
	users.OAuth2.Enabled = false
	users.OTP.Enabled = false
	users.MFA.Enabled = false
	users.AuthToken.Duration = 604800
	users.AuthAlert.Enabled = false
	if err := app.Save(users); err != nil {
		return err
	}

	textField := func(name string, required bool, max int) *core.TextField {
		return &core.TextField{Name: name, Required: required, Max: max}
	}
	choiceField := func(name string, values []string) *core.SelectField {
		return &core.SelectField{Name: name, Values: values, MaxSelect: 1, Required: true}
	}
	revisionField := func() *core.NumberField {
		return &core.NumberField{Name: "revision", Required: true, Min: floatPtr(1), OnlyInt: true}
	}
	createdField := func() *core.AutodateField {
		return &core.AutodateField{Name: "created", OnCreate: true}
	}
	updatedField := func() *core.AutodateField {
		return &core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true}
	}

	spacesCol := core.NewBaseCollection("spaces")
	spacesCol.ListRule = strPtr(authed)
	spacesCol.ViewRule = strPtr(authed)
	spacesCol.CreateRule = strPtr(authed)
	spacesCol.UpdateRule = strPtr(authed)
	spacesCol.DeleteRule = nil
	spacesCol.Fields.Add(
		textField("name", true, 200),
		&core.BoolField{Name: "archived"},
		revisionField(),
		createdField(),
		updatedField(),
	)
	if err := app.Save(spacesCol); err != nil {
		return err
	}

	spaces, err := app.FindCollectionByNameOrId("spaces")
	if err != nil {
		return err
	}

	relField := func(name, table string, required bool) (*core.RelationField, error) {
		col, err := app.FindCollectionByNameOrId(table)
		if err != nil {
			return nil, err
		}
		return &core.RelationField{
			Name:          name,
			CollectionId:  col.Id,
			MaxSelect:     1,
			Required:      required,
			CascadeDelete: false,
		}, nil
	}

	defaultSpaceRel, err := relField("default_space", "spaces", true)
	if err != nil {
		return err
	}
	settingsCol := core.NewBaseCollection("settings")
	settingsCol.ListRule = strPtr(authed)
	settingsCol.ViewRule = strPtr(authed)
	settingsCol.CreateRule = nil
	settingsCol.UpdateRule = strPtr(authed)
	settingsCol.DeleteRule = nil
	settingsCol.Fields.Add(defaultSpaceRel, revisionField(), createdField(), updatedField())
	if err := app.Save(settingsCol); err != nil {
		return err
	}

	space := core.NewRecord(spaces)
	space.Set("name", "Default")
	space.Set("revision", 1)
	if err := app.Save(space); err != nil {
		return err
	}
	settingsFound, err := app.FindCollectionByNameOrId("settings")
	if err != nil {
		return err
	}
	settings := core.NewRecord(settingsFound)
	settings.Set("id", "projectsettings")
	settings.Set("default_space", space.Id)
	settings.Set("revision", 1)
	if err := app.Save(settings); err != nil {
		return err
	}

	create := func(name string, fields []core.Field, indexes []string, writable bool) error {
		spaceRel, err := relField("space", "spaces", true)
		if err != nil {
			return err
		}
		col := core.NewBaseCollection(name)
		col.ListRule = strPtr(authed)
		col.ViewRule = strPtr(authed)
		if writable {
			col.CreateRule = strPtr(authed)
			col.UpdateRule = strPtr(authed)
		} else {
			col.CreateRule = nil
			col.UpdateRule = nil
		}
		col.DeleteRule = nil
		col.Fields.Add(spaceRel)
		for _, f := range fields {
			col.Fields.Add(f)
		}
		if writable {
			col.Fields.Add(revisionField(), createdField(), updatedField())
		} else {
			col.Fields.Add(createdField())
		}
		for _, idx := range indexes {
			col.Indexes = append(col.Indexes, idx)
		}
		col.Indexes = append(col.Indexes, "CREATE INDEX idx_"+name+"_space ON "+name+"(space)")
		return app.Save(col)
	}

	if err := create("sources", []core.Field{
		textField("title", true, 500),
		textField("original_name", true, 500),
		textField("media_type", true, 100),
		textField("source_date", false, 100),
		textField("sha256", false, 64),
		textField("supersedes", false, 15),
		&core.FileField{Name: "original", MaxSelect: 1, MaxSize: 104857600, Protected: true, Required: true},
	}, []string{"CREATE UNIQUE INDEX idx_source_hash ON sources(space, sha256) WHERE sha256 != ''"}, true); err != nil {
		return err
	}

	sourceRel, err := relField("source", "sources", true)
	if err != nil {
		return err
	}
	if err := create("renditions", []core.Field{
		sourceRel,
		textField("kind", true, 100),
		textField("processor", true, 300),
		textField("version_label", true, 100),
		textField("notes", false, 10000),
	}, []string{"CREATE UNIQUE INDEX idx_rendition ON renditions(source, kind, version_label)"}, true); err != nil {
		return err
	}

	renditionRel, err := relField("rendition", "renditions", true)
	if err != nil {
		return err
	}
	if err := create("passages", []core.Field{
		renditionRel,
		&core.NumberField{Name: "ordinal", Required: true, Min: floatPtr(1), OnlyInt: true},
		textField("locator", true, 500),
		textField("body", true, 30000),
	}, []string{"CREATE UNIQUE INDEX idx_passage ON passages(rendition, ordinal)"}, true); err != nil {
		return err
	}

	if err := create("pages", []core.Field{
		&core.TextField{Name: "slug", Required: true, Max: 150, Pattern: "^[a-z0-9]+(-[a-z0-9]+)*$"},
		choiceField("kind", []string{"summary", "concept", "entity", "transcript", "answer", "legacy"}),
	}, []string{"CREATE UNIQUE INDEX idx_page_slug ON pages(space, slug)"}, true); err != nil {
		return err
	}

	sourcesCol, err := app.FindCollectionByNameOrId("sources")
	if err != nil {
		return err
	}
	homeRel, err := relField("home", "pages", false)
	if err != nil {
		return err
	}
	if err := create("ingestion_runs", []core.Field{
		textField("key", true, 100),
		choiceField("status", []string{"staging", "published", "cancelled"}),
		textField("description", true, 2000),
		&core.RelationField{Name: "sources", CollectionId: sourcesCol.Id, MaxSelect: 100, CascadeDelete: false},
		textField("issue", false, 10000),
		homeRel,
		&core.TextField{Name: "home_base", Max: 15, Pattern: "^([a-z0-9]{15})?$"},
		&core.BoolField{Name: "clear_home"},
	}, []string{"CREATE UNIQUE INDEX idx_run_key ON ingestion_runs(space, key)"}, true); err != nil {
		return err
	}

	runRel, err := relField("run", "ingestion_runs", true)
	if err != nil {
		return err
	}
	pageRel, err := relField("page", "pages", true)
	if err != nil {
		return err
	}
	if err := create("page_revisions", []core.Field{
		runRel,
		pageRel,
		textField("base_revision", false, 15),
		textField("title", true, 500),
		textField("summary", true, 2000),
		textField("body", true, 100000),
		&core.BoolField{Name: "archived"},
		&core.JSONField{Name: "properties", MaxSize: 65536},
		&core.JSONField{Name: "property_evidence", MaxSize: 16384},
	}, []string{"CREATE UNIQUE INDEX idx_run_page ON page_revisions(run, page)"}, true); err != nil {
		return err
	}

	citRevRel, err := relField("page_revision", "page_revisions", true)
	if err != nil {
		return err
	}
	passageRel, err := relField("passage", "passages", true)
	if err != nil {
		return err
	}
	if err := create("citations", []core.Field{
		citRevRel,
		passageRel,
		&core.TextField{Name: "marker", Required: true, Max: 8, Pattern: "^[1-9][0-9]*$"},
		textField("note", false, 2000),
	}, []string{"CREATE UNIQUE INDEX idx_citation_marker ON citations(page_revision, marker)"}, true); err != nil {
		return err
	}

	linkRevRel, err := relField("page_revision", "page_revisions", true)
	if err != nil {
		return err
	}
	targetRel, err := relField("target", "pages", true)
	if err != nil {
		return err
	}
	if err := create("page_links", []core.Field{
		linkRevRel,
		targetRel,
	}, []string{"CREATE UNIQUE INDEX idx_page_link ON page_links(page_revision, target)"}, true); err != nil {
		return err
	}

	pubRunRel, err := relField("run", "ingestion_runs", true)
	if err != nil {
		return err
	}
	pubHomeRel, err := relField("home", "pages", false)
	if err != nil {
		return err
	}
	if err := create("publications", []core.Field{
		pubRunRel,
		&core.NumberField{Name: "sequence", Required: true, Min: floatPtr(1), OnlyInt: true},
		&core.JSONField{Name: "manifest", Required: true, MaxSize: 8388608},
		pubHomeRel,
	}, []string{
		"CREATE UNIQUE INDEX idx_publication_seq ON publications(space, sequence)",
		"CREATE UNIQUE INDEX idx_publication_run ON publications(run)",
	}, false); err != nil {
		return err
	}

	if err := create("audit_log", []core.Field{
		choiceField("action", []string{"create", "update"}),
		textField("collection", true, 2000),
		textField("record", true, 2000),
		&core.JSONField{Name: "changes", MaxSize: 5242880},
	}, []string{"CREATE INDEX idx_audit_record ON audit_log(collection, record, created)"}, false); err != nil {
		return err
	}

	config := app.Settings()
	config.Batch.Enabled = true
	config.Batch.MaxRequests = 20
	config.Batch.Timeout = 5
	return app.Save(config)
}
