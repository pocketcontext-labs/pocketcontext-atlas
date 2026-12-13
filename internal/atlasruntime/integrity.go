package atlasruntime

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"math"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	"github.com/pocketcontext-labs/pocketcontext-core/wakestream"
	"github.com/pocketcontext-labs/pocketcontext-core/wakewebhook"
)

var (
	domainCollections = []string{
		"sources", "renditions", "passages", "ingestion_runs",
		"pages", "page_revisions", "citations", "page_links",
	}
	allRetainedCollections = []string{
		"sources", "renditions", "passages", "ingestion_runs",
		"pages", "page_revisions", "citations", "page_links",
		"publications", "audit_log",
	}
	rootCollections = []string{"sources", "ingestion_runs", "pages"}
	parentRelation  = map[string][2]string{
		"renditions":     {"source", "sources"},
		"passages":       {"rendition", "renditions"},
		"page_revisions": {"run", "ingestion_runs"},
		"citations":      {"page_revision", "page_revisions"},
		"page_links":     {"page_revision", "page_revisions"},
	}
	footnoteDefPattern   = regexp.MustCompile(`(?m)^\[\^\d+\]:`)
	footnoteRefPattern   = regexp.MustCompile(`\[\^(\d+)\]`)
	bracketLinkRefPattern = regexp.MustCompile(`\[\[([^\]]+)\]\]`)
	serverManagedFields  = []string{"revision", "created", "updated", "sha256"}
)

// Register binds all Atlas spaces, integrity, audit, and run-check hooks in native Go.
func Register(app core.App) {
	// Spaces & settings hooks (pb_hooks/spaces.pb.js)
	app.OnRecordCreateRequest("spaces").BindFunc(spacesCreateRequest)
	app.OnRecordUpdateRequest("spaces").BindFunc(spacesUpdateRequest)
	app.OnRecordUpdateRequest("settings").BindFunc(settingsUpdateRequest)
	app.OnRecordCreateRequest("settings").BindFunc(func(e *core.RecordRequestEvent) error {
		return router.NewForbiddenError("The project has one settings record.", nil)
	})
	app.OnRecordDeleteRequest("spaces", "settings").BindFunc(func(e *core.RecordRequestEvent) error {
		return router.NewForbiddenError("Spaces are retained; archive a space instead.", nil)
	})

	// Domain integrity & audit hooks (pb_hooks/integrity.pb.js)
	app.OnRecordCreateRequest(domainCollections...).BindFunc(integrityWrite)
	app.OnRecordCreateExecute(domainCollections...).BindFunc(func(e *core.RecordEvent) error {
		err := integrityAudit(e, "create")
		if err == nil && e.Record != nil && e.Record.Collection().Name == "sources" {
			spaceID := e.Record.GetString("space")
			wakestream.Ring(e.App, spaceID)
			wakewebhook.Notify(e.App, wakewebhook.Event{
				Event:    "source.created",
				TopicID:  spaceID,
				RecordID: e.Record.Id,
				Summary:  "New source added: " + e.Record.GetString("title"),
			})
		}
		return err
	})
	app.OnRecordUpdateRequest(domainCollections...).BindFunc(integrityWrite)
	app.OnRecordUpdateExecute(domainCollections...).BindFunc(func(e *core.RecordEvent) error {
		return integrityAudit(e, "update")
	})
	app.OnRecordDeleteRequest(allRetainedCollections...).BindFunc(func(e *core.RecordRequestEvent) error {
		return router.NewForbiddenError("History is retained; archive a page with a new revision", nil)
	})
	app.OnRecordCreateRequest("publications", "audit_log").BindFunc(func(e *core.RecordRequestEvent) error {
		return router.NewForbiddenError("Server managed", nil)
	})
	app.OnRecordUpdateRequest("publications", "audit_log").BindFunc(func(e *core.RecordRequestEvent) error {
		return router.NewForbiddenError("Server managed", nil)
	})

	// Routes
	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		if err := readerIcons(se); err != nil {
			return err
		}
		se.Router.GET("/api/spaces/default", defaultSpaceRequest).Bind(apis.RequireAuth("users"))
		se.Router.GET("/api/pocketcontext/runs/{id}/check", runCheckRequest).Bind(apis.RequireAuth("users"))
		se.Router.GET("/api/mcp/redirect-exceptions", mcpRedirectExceptionsGetRequest).Bind(apis.RequireAuth("users"))
		se.Router.POST("/api/mcp/redirect-exceptions", mcpRedirectExceptionsUpdateRequest).Bind(apis.RequireAuth("users"))
		return se.Next()
	})
}

// RegisterWakeStream attaches the wake_stream_v1 SSE doorbell broker and the
// owner-only outbound wake webhook dispatcher under /api/atlas/wake-*.
func RegisterWakeStream(app core.App, cacheDir string) {
	keyPath := ""
	hookPath := ""
	if cacheDir != "" {
		keyPath = filepath.Join(cacheDir, "atlas-wake.key")
		hookPath = filepath.Join(cacheDir, "atlas-wake-webhook.json")
	}
	broker := wakestream.New(wakestream.Config{
		KeyPath: keyPath,
	})
	broker.Attach(app)

	hook := wakewebhook.New(wakewebhook.Config{
		StorePath: hookPath,
		AppName:   "atlas",
	})
	hook.Attach(app)

	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		if err := broker.RegisterRoutes(se, "/api/atlas"); err != nil {
			return err
		}
		if err := hook.RegisterRoutes(se, "/api/atlas"); err != nil {
			return err
		}
		return se.Next()
	})
}

func findRows(app core.App, table, filter string, params dbx.Params) ([]*core.Record, error) {
	return app.FindRecordsByFilter(table, filter, "", 0, 0, params)
}

func localRecord(app core.App, table, id, space string) (*core.Record, error) {
	if !id15Pattern.MatchString(id) {
		return nil, missingError()
	}
	rec, err := app.FindRecordById(table, id)
	if err != nil || rec == nil || rec.GetString("space") != space {
		return nil, missingError()
	}
	return rec, nil
}

func requireDraftRun(app core.App, id string) (*core.Record, error) {
	rec, err := app.FindRecordById("ingestion_runs", id)
	if err != nil {
		return nil, err
	}
	if rec.GetString("status") != "staging" {
		return nil, badRequest("Run is closed")
	}
	return rec, nil
}

type checkProblem struct {
	Page   string `json:"page"`
	Kind   string `json:"kind"`
	Detail string `json:"detail"`
}

type checkResult struct {
	prior    []*core.Record
	manifest map[string]string
	home     string
}

type reportFn func(page, kind, message, detail string, status int) error

func runPublicationChecks(app core.App, run *core.Record, report reportFn, strict bool) (checkResult, error) {
	space := run.GetString("space")
	pageSlug := func(id string) string {
		rec, err := app.FindRecordById("pages", id)
		if err != nil || rec == nil {
			return ""
		}
		return rec.GetString("slug")
	}

	prior, err := app.FindRecordsByFilter("publications", "space = {:space}", "-sequence", 1, 0, dbx.Params{"space": space})
	if err != nil {
		return checkResult{}, err
	}
	manifest := map[string]string{}
	previousHome := ""
	if len(prior) > 0 {
		raw := prior[0].GetString("manifest")
		if raw != "" {
			if err := json.Unmarshal([]byte(raw), &manifest); err != nil {
				return checkResult{}, err
			}
		}
		previousHome = prior[0].GetString("home")
	}

	revisions, err := findRows(app, "page_revisions", "run = {:id}", dbx.Params{"id": run.Id})
	if err != nil {
		return checkResult{}, err
	}

	changesHome := run.GetString("home") != "" || run.GetBool("clear_home")
	if len(revisions) == 0 && !changesHome {
		if err := report("", "empty-run", "Cannot publish an empty run", "", 0); err != nil {
			return checkResult{}, err
		}
	}
	if changesHome && run.GetString("home_base") != previousHome {
		if err := report("", "stale-home", "Home page changed since staging; reassess the home choice", "", 409); err != nil {
			return checkResult{}, err
		}
	}

	home := previousHome
	if run.GetBool("clear_home") {
		home = ""
	} else if run.GetString("home") != "" {
		home = run.GetString("home")
	}

	for _, r := range revisions {
		pageID := r.GetString("page")
		prev := manifest[pageID]
		base := r.GetString("base_revision")
		if prev != base {
			baseLabel := base
			if baseLabel == "" {
				baseLabel = "(empty)"
			}
			prevLabel := prev
			if prevLabel == "" {
				prevLabel = "(none)"
			}
			detail := "base_revision " + baseLabel + " is not the latest published revision " + prevLabel
			if err := report(pageSlug(pageID), "stale-base", "Page changed since synthesis; reassess in a new run", detail, 409); err != nil {
				return checkResult{}, err
			}
		}
		manifest[pageID] = r.Id
	}

	if home != "" {
		revID := manifest[home]
		archived := false
		if revID != "" {
			revRec, err := app.FindRecordById("page_revisions", revID)
			if err != nil {
				return checkResult{}, err
			}
			archived = revRec.GetBool("archived")
		}
		if revID == "" || archived {
			if err := report(pageSlug(home), "home", "Home page must be published and unarchived; choose a replacement or clear home", "", 0); err != nil {
				return checkResult{}, err
			}
		}
	}

	guard := func(page string, fn func(page string) error) error {
		err := fn(page)
		if err == nil {
			return nil
		}
		if strict {
			return err
		}
		msg := err.Error()
		var apiErr *router.ApiError
		if errors.As(err, &apiErr) && apiErr.Message != "" {
			msg = apiErr.Message
		}
		return report(page, "invalid", msg, msg, 0)
	}

	for _, r := range revisions {
		if err := guard(pageSlug(r.GetString("page")), func(page string) error {
			body := r.GetString("body")
			refBody := ReferenceText(body)
			var refErr error
			CheckReferences(app, body, space, func(kind, message string) {
				if refErr == nil {
					refErr = report(page, kind, message, "", 0)
				}
			})
			if refErr != nil {
				return refErr
			}
			if footnoteDefPattern.MatchString(refBody) {
				if err := report(page, "footnote-definition", "Footnote definitions are rendered from citations", "", 0); err != nil {
					return err
				}
			}
			citations, err := findRows(app, "citations", "page_revision = {:id}", dbx.Params{"id": r.Id})
			if err != nil {
				return err
			}
			matches := footnoteRefPattern.FindAllStringSubmatch(refBody, -1)
			bodyMarkers := make([]string, 0, len(matches))
			for _, m := range matches {
				bodyMarkers = append(bodyMarkers, m[1])
			}
			props, evidence, err := ValidateProperties(r)
			if err != nil {
				return err
			}
			if props["catalog_type"] == "repository_document" && props["output_mode"] == "exact_copy" {
				srcID, _ := props["source_id"].(string)
				src, err := localRecord(app, "sources", srcID, space)
				if err != nil {
					return err
				}
				rends, err := findRows(app, "renditions", "source = {:source} && kind = 'text'", dbx.Params{"source": src.Id})
				if err != nil {
					return err
				}
				if len(rends) == 0 {
					if err := report(page, "property", "Exact-copy source must be a text source", "", 0); err != nil {
						return err
					}
				}
			}
			markers := map[string]struct{}{}
			var markerOrder []string
			addMarker := func(m string) {
				if _, ok := markers[m]; !ok {
					markers[m] = struct{}{}
					markerOrder = append(markerOrder, m)
				}
			}
			for _, m := range bodyMarkers {
				addMarker(m)
			}
			hasAnyEvidence := false
			for _, list := range evidence {
				if len(list) > 0 {
					hasAnyEvidence = true
				}
				for _, m := range list {
					addMarker(m)
				}
			}
			citMarkers := map[string]struct{}{}
			for _, c := range citations {
				citMarkers[c.GetString("marker")] = struct{}{}
			}
			for _, m := range markerOrder {
				if _, ok := citMarkers[m]; !ok {
					if err := report(page, "missing-marker", "Missing citation marker "+m, "", 0); err != nil {
						return err
					}
				}
			}
			for _, c := range citations {
				m := c.GetString("marker")
				if _, ok := markers[m]; !ok {
					if err := report(page, "unused-citation", "Unused citation", "Unused citation marker "+m, 0); err != nil {
						return err
					}
				}
			}
			if len(bodyMarkers) == 0 && !strings.Contains(body, "[needs verification]") &&
				!(props["catalog_type"] == "repository_document" && props["output_mode"] == "markdown" && hasAnyEvidence) {
				if err := report(page, "uncited", "Uncited content must include [needs verification]", "", 0); err != nil {
					return err
				}
			}

			links, err := findRows(app, "page_links", "page_revision = {:id}", dbx.Params{"id": r.Id})
			if err != nil {
				return err
			}
			linkedIDs := map[string]struct{}{}
			linkedSlugs := map[string]struct{}{}
			for _, l := range links {
				tid := l.GetString("target")
				linkedIDs[tid] = struct{}{}
				linkedSlugs[pageSlug(tid)] = struct{}{}
			}
			for _, key := range Relationships {
				for _, id := range propStringSlice(props, key) {
					if _, ok := linkedIDs[id]; !ok {
						if err := report(page, "missing-link-record",
							"Relationship property needs a page_links record: "+key,
							"Relationship property needs a page_links record: "+key+" → "+id, 0); err != nil {
							return err
						}
					}
				}
			}
			for _, m := range bracketLinkRefPattern.FindAllStringSubmatch(refBody, -1) {
				target := strings.SplitN(strings.SplitN(m[1], "|", 2)[0], "#", 2)[0]
				if _, ok := linkedSlugs[target]; !ok {
					if err := report(page, "missing-link-record", "Page link needs a page_links record: "+target, "", 0); err != nil {
						return err
					}
				}
			}
			for _, target := range PageTargets(body) {
				if _, ok := linkedSlugs[target]; !ok {
					if err := report(page, "missing-link-record", "Page link needs a page_links record: "+target, "", 0); err != nil {
						return err
					}
				}
			}
			for _, l := range links {
				targetID := l.GetString("target")
				targetRevID := manifest[targetID]
				archived := false
				if targetRevID != "" {
					tr, err := app.FindRecordById("page_revisions", targetRevID)
					if err != nil {
						return err
					}
					archived = tr.GetBool("archived")
				}
				if targetRevID == "" || archived {
					if err := report(page, "unpublished-link-target", "Link target is not published", "Link target is not published: "+pageSlug(targetID), 0); err != nil {
						return err
					}
				}
			}
			return nil
		}); err != nil {
			return checkResult{}, err
		}
	}

	destinationKeys := map[string]struct{}{}
	manifestPageIDs := make([]string, 0, len(manifest))
	for id := range manifest {
		manifestPageIDs = append(manifestPageIDs, id)
	}
	slices.Sort(manifestPageIDs)

	for _, id := range manifestPageIDs {
		if err := guard(pageSlug(id), func(page string) error {
			r, err := app.FindRecordById("page_revisions", manifest[id])
			if err != nil {
				return err
			}
			if r.GetBool("archived") {
				return nil
			}
			props, _, err := ValidateProperties(r)
			if err != nil {
				return err
			}
			for _, key := range []string{"members", "accountable_owners", "backup_owners", "documents", "destinations"} {
				wantCatalog := TargetCatalogs[key]
				for _, tid := range propStringSlice(props, key) {
					selected := manifest[tid]
					if selected == "" {
						if err := report(page, "relationship-target",
							"Relationship target is not published: "+key,
							"Relationship target is not published: "+key+" → "+pageSlug(tid), 0); err != nil {
							return err
						}
						continue
					}
					targetRec, err := app.FindRecordById("page_revisions", selected)
					if err != nil {
						return err
					}
					targetProps, _, err := ValidateProperties(targetRec)
					if err != nil {
						return err
					}
					if targetRec.GetBool("archived") || targetProps["catalog_type"] != wantCatalog {
						if err := report(page, "relationship-target",
							"Relationship target has invalid catalog type: "+key,
							"Relationship target has invalid catalog type: "+key+" → "+pageSlug(tid), 0); err != nil {
							return err
						}
					}
				}
			}
			if props["catalog_type"] == "repository_document" && props["output_mode"] == "exact_copy" {
				srcID, _ := props["source_id"].(string)
				if _, err := localRecord(app, "sources", srcID, space); err != nil {
					return err
				}
			}
			if props["catalog_type"] == "repository_destination" && props["lifecycle_status"] != "retired" {
				ghRepo, _ := props["github_repository"].(string)
				ghBranch, _ := props["github_branch"].(string)
				ghPath, _ := props["github_path"].(string)
				keyBytes, _ := json.Marshal([]string{strings.ToLower(ghRepo), ghBranch, ghPath})
				key := string(keyBytes)
				if _, exists := destinationKeys[key]; exists {
					if err := report(page, "property", "Duplicate active GitHub destination", "", 0); err != nil {
						return err
					}
				}
				destinationKeys[key] = struct{}{}
			}
			if props["catalog_type"] == "repository_sync" {
				destRevID, _ := props["synced_destination_revision"].(string)
				destRev, err := localRecord(app, "page_revisions", destRevID, space)
				if err != nil {
					return err
				}
				destProps, _, err := ValidateProperties(destRev)
				if err != nil {
					return err
				}
				destRun, err := app.FindRecordById("ingestion_runs", destRev.GetString("run"))
				if err != nil {
					return err
				}
				dests := propStringSlice(props, "destinations")
				if len(dests) == 0 || destRev.GetString("page") != dests[0] || destRev.GetBool("archived") ||
					destProps["catalog_type"] != "repository_destination" || destRun.GetString("status") != "published" {
					if err := report(page, "property", "Sync destination revision must be published and belong to its destination", "", 0); err != nil {
						return err
					}
				}
				destDocs := propStringSlice(destProps, "documents")
				docID := ""
				if len(destDocs) > 0 {
					docID = destDocs[0]
				}
				syncedRevID, _ := props["synced_document_revision"].(string)
				syncedRev, err := localRecord(app, "page_revisions", syncedRevID, space)
				if err != nil {
					return err
				}
				syncedProps, _, err := ValidateProperties(syncedRev)
				if err != nil {
					return err
				}
				syncedRun, err := app.FindRecordById("ingestion_runs", syncedRev.GetString("run"))
				if err != nil {
					return err
				}
				if syncedRev.GetString("page") != docID || syncedRev.GetBool("archived") ||
					syncedProps["catalog_type"] != "repository_document" || syncedRun.GetString("status") != "published" {
					if err := report(page, "property", "Sync revision must be a published revision of the destination document", "", 0); err != nil {
						return err
					}
				}
				if syncedProps["output_mode"] == "exact_copy" {
					srcID, _ := syncedProps["source_id"].(string)
					src, err := localRecord(app, "sources", srcID, space)
					if err != nil {
						return err
					}
					renderedSHA, _ := props["rendered_sha256"].(string)
					if src.GetString("sha256") != renderedSHA {
						if err := report(page, "property", "Rendered hash does not match exact-copy source", "", 0); err != nil {
							return err
						}
					}
				}
			}
			links, err := findRows(app, "page_links", "page_revision = {:id}", dbx.Params{"id": r.Id})
			if err != nil {
				return err
			}
			for _, l := range links {
				tid := l.GetString("target")
				targetRevID := manifest[tid]
				archived := false
				if targetRevID != "" {
					tr, err := app.FindRecordById("page_revisions", targetRevID)
					if err != nil {
						return err
					}
					archived = tr.GetBool("archived")
				}
				if targetRevID == "" || archived {
					if err := report(page, "broken-link", "Publication would leave a broken link", "Publication would leave a broken link to "+pageSlug(tid), 0); err != nil {
						return err
					}
				}
			}
			return nil
		}); err != nil {
			return checkResult{}, err
		}
	}

	if len(manifest) > 10000 {
		if err := report("", "budget", "Publication page budget exceeded", "", 0); err != nil {
			return checkResult{}, err
		}
	}

	return checkResult{prior: prior, manifest: manifest, home: home}, nil
}

func publishRun(app core.App, run *core.Record) error {
	res, err := runPublicationChecks(app, run, func(page, kind, message, detail string, status int) error {
		if status == 409 {
			return router.NewApiError(409, message, nil)
		}
		return badRequest(message)
	}, true)
	if err != nil {
		return err
	}
	col, err := app.FindCollectionByNameOrId("publications")
	if err != nil {
		return err
	}
	p := core.NewRecord(col)
	p.Set("space", run.GetString("space"))
	p.Set("run", run.Id)
	seq := 1
	if len(res.prior) > 0 {
		seq = res.prior[0].GetInt("sequence") + 1
	}
	p.Set("sequence", seq)
	p.Set("manifest", res.manifest)
	p.Set("home", res.home)
	return app.Save(p)
}

func checkProblems(app core.App, run *core.Record) ([]checkProblem, error) {
	out := []checkProblem{}
	seen := map[string]struct{}{}
	add := func(page, kind, detail string) {
		keyBytes, _ := json.Marshal([]string{page, kind, detail})
		key := string(keyBytes)
		if _, ok := seen[key]; !ok {
			seen[key] = struct{}{}
			out = append(out, checkProblem{Page: page, Kind: kind, Detail: detail})
		}
	}
	_, err := runPublicationChecks(app, run, func(page, kind, message, detail string, status int) error {
		d := detail
		if d == "" {
			d = message
		}
		add(page, kind, d)
		return nil
	}, false)
	if err != nil {
		return nil, err
	}
	return out, nil
}

func runCheckRequest(e *core.RequestEvent) error {
	id := e.Request.PathValue("id")
	if !id15Pattern.MatchString(id) {
		return missingError()
	}
	run, err := e.App.FindRecordById("ingestion_runs", id)
	if err != nil || run == nil {
		return missingError()
	}
	status := run.GetString("status")
	var found []checkProblem
	if status == "staging" {
		found, err = checkProblems(e.App, run)
		if err != nil {
			return err
		}
	} else {
		found = []checkProblem{{
			Page:   "",
			Kind:   "run-closed",
			Detail: "Run is " + status + "; only staging runs can be checked and published",
		}}
	}
	return e.JSON(200, map[string]any{
		"run":      run.Id,
		"ok":       len(found) == 0,
		"problems": found,
	})
}

func validateDomainRecord(app core.App, r *core.Record) error {
	t := r.Collection().Name
	space := r.GetString("space")
	if t == "sources" && r.GetString("supersedes") != "" {
		if _, err := localRecord(app, "sources", r.GetString("supersedes"), space); err != nil {
			return err
		}
	}
	if t == "ingestion_runs" {
		if r.GetString("home") != "" && r.GetBool("clear_home") {
			return badRequest("Cannot select and clear home together")
		}
		if r.GetString("home") != "" {
			if _, err := localRecord(app, "pages", r.GetString("home"), space); err != nil {
				return err
			}
		}
		for _, id := range r.GetStringSlice("sources") {
			if _, err := localRecord(app, "sources", id, space); err != nil {
				return err
			}
		}
		if hb := r.GetString("home_base"); hb != "" && !id15Pattern.MatchString(hb) {
			return badRequest("home_base must be empty or a page ID")
		}
		if r.IsNew() && r.GetString("status") != "staging" {
			return badRequest("New runs start in staging")
		}
		if !r.IsNew() {
			if r.Original().GetString("status") != "staging" {
				return badRequest("Closed runs are immutable")
			}
			if r.GetString("key") != r.Original().GetString("key") {
				return badRequest("Run key is immutable")
			}
		}
	}
	if t == "pages" {
		slug := r.GetString("slug")
		if slug == "index" || slug == "log" {
			return badRequest("Reserved page slug")
		}
	}
	if t == "page_revisions" {
		props, _, err := ValidateProperties(r)
		if err != nil {
			return err
		}
		if props["catalog_type"] == "repository_document" && props["output_mode"] == "exact_copy" {
			srcID, _ := props["source_id"].(string)
			if _, err := localRecord(app, "sources", srcID, space); err != nil {
				return err
			}
		}
		if _, err := requireDraftRun(app, r.GetString("run")); err != nil {
			return err
		}
		page, err := localRecord(app, "pages", r.GetString("page"), space)
		if err != nil {
			return err
		}
		if navKind, _ := props["navigation_kind"].(string); navKind != "" && len(page.GetString("slug")) > 64 {
			return badRequest("Navigation definition page slug must be at most 64 characters")
		}
		if base := r.GetString("base_revision"); base != "" {
			baseRec, err := localRecord(app, "page_revisions", base, space)
			if err != nil {
				return err
			}
			if baseRec.GetString("page") != r.GetString("page") {
				return badRequest("Base revision belongs to another page")
			}
		}
	}
	if t == "citations" || t == "page_links" {
		rev, err := app.FindRecordById("page_revisions", r.GetString("page_revision"))
		if err != nil {
			return err
		}
		if _, err := requireDraftRun(app, rev.GetString("run")); err != nil {
			return err
		}
	}
	if t == "citations" {
		if _, err := localRecord(app, "passages", r.GetString("passage"), space); err != nil {
			return err
		}
	}
	if t == "page_links" {
		if _, err := localRecord(app, "pages", r.GetString("target"), space); err != nil {
			return err
		}
	}
	return nil
}

func resolveScope(app core.App, r *core.Record, body map[string]any) error {
	t := r.Collection().Name
	var space string
	if !r.IsNew() {
		space = r.Original().GetString("space")
		if r.GetString("space") != space {
			return badRequest("space is immutable")
		}
	} else if slices.Contains(rootCollections, t) {
		if s, ok := body["space"].(string); ok && s != "" {
			space = s
		} else {
			def, err := DefaultSpace(app)
			if err != nil {
				return err
			}
			space = def.Id
		}
	} else {
		rel := parentRelation[t]
		parent, err := app.FindRecordById(rel[1], r.GetString(rel[0]))
		if err != nil || parent == nil {
			return missingError()
		}
		space = parent.GetString("space")
		if s, ok := body["space"].(string); ok && s != "" && s != space {
			return missingError()
		}
	}
	if _, err := RequireSpace(app, space, true); err != nil {
		return err
	}
	r.Set("space", space)
	return nil
}

func integrityWrite(e *core.RecordRequestEvent) error {
	original := e.App
	r := e.Record
	t := r.Collection().Name
	fresh := r.IsNew()
	info, err := e.RequestInfo()
	if err != nil {
		return err
	}
	body := info.Body

	return original.RunInTransaction(func(txApp core.App) error {
		e.App = txApp
		defer func() { e.App = original }()

		if !fresh {
			if t != "ingestion_runs" {
				return badRequest("Immutable record; create a new version")
			}
			current, err := txApp.FindRecordById(t, r.Id)
			if err != nil {
				return err
			}
			rawExp, ok := body["expected_revision"]
			if !ok {
				return badRequest("expected_revision required")
			}
			var expected int
			switch v := rawExp.(type) {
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
			if current.GetInt("revision") != expected || current.GetInt("revision") != r.Original().GetInt("revision") {
				return router.NewApiError(409, "Revision conflict", nil)
			}
		}
		for _, k := range serverManagedFields {
			if _, has := body[k]; has {
				return badRequest(k + " is server managed")
			}
		}
		if err := resolveScope(txApp, r, body); err != nil {
			return err
		}
		r.Set("_audit_pending", true)
		if fresh {
			r.Set("revision", 1)
		} else {
			r.Set("revision", r.Original().GetInt("revision")+1)
		}
		if err := validateDomainRecord(txApp, r); err != nil {
			return err
		}
		if t == "ingestion_runs" && !fresh && r.GetString("status") == "published" {
			if err := publishRun(txApp, r); err != nil {
				return err
			}
		}
		return e.Next()
	})
}

func integrityAudit(e *core.RecordEvent, action string) error {
	if !e.Record.GetBool("_audit_pending") {
		return e.Next()
	}
	e.Record.Set("_audit_pending", false)
	if err := e.Next(); err != nil {
		return err
	}
	if e.Record.Collection().Name == "sources" && action == "create" {
		fsys, err := e.App.NewFilesystem()
		if err != nil {
			return badRequest("Cannot hash original")
		}
		defer fsys.Close()
		reader, err := fsys.GetReader(e.Record.BaseFilesPath() + "/" + e.Record.GetString("original"))
		if err != nil {
			return badRequest("Cannot hash original")
		}
		h := sha256.New()
		_, copyErr := io.Copy(h, reader)
		_ = reader.Close()
		if copyErr != nil {
			return badRequest("Cannot hash original")
		}
		hash := hex.EncodeToString(h.Sum(nil))
		if !sha256Pattern.MatchString(hash) {
			return badRequest("Cannot hash original")
		}
		e.Record.Set("sha256", hash)
		if err := e.App.SaveNoValidate(e.Record); err != nil {
			return err
		}
	}
	changes := map[string]any{
		"revision": e.Record.GetInt("revision"),
		"status":   e.Record.GetString("status"),
	}
	if e.Record.Collection().Name == "ingestion_runs" {
		changes["home"] = e.Record.GetString("home")
		changes["home_base"] = e.Record.GetString("home_base")
		changes["clear_home"] = e.Record.GetBool("clear_home")
	}
	return writeAudit(e.App, e.Record.GetString("space"), e.Record, action, changes)
}
