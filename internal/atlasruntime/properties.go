package atlasruntime

import (
	"encoding/json"
	"math"
	"regexp"
	"slices"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

const maxSafeInteger = 9007199254740991.0

var Relationships = []string{
	"deployment_profiles", "applications", "resources", "credentials",
	"consumers", "replaces", "replaced_by", "members",
	"accountable_owners", "backup_owners", "documents", "destinations",
}

var TargetCatalogs = map[string]string{
	"members":            "person",
	"accountable_owners": "group",
	"backup_owners":      "group",
	"documents":          "repository_document",
	"destinations":       "repository_destination",
}

var reservedProperties = []string{
	"pocketcontext_page", "pocketcontext_revision", "id", "page", "page_id",
	"revision", "revision_id", "publication", "publication_id", "kind", "title",
	"summary", "body", "archived", "run", "base_revision", "created", "updated",
	"created_by", "updated_by", "properties", "property_evidence",
	"constructor", "prototype", "__proto__",
}

var (
	propSlugPattern     = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)
	propKeyPattern      = regexp.MustCompile(`^[a-z][a-z0-9_]{0,63}$`)
	id15Pattern         = regexp.MustCompile(`^[a-z0-9]{15}$`)
	ghRepoPattern       = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+$`)
	ghBranchPattern     = regexp.MustCompile(`^[^\s\x00-\x1f\x7f~^:?*\[\\]+$`)
	ghPathPattern       = regexp.MustCompile(`^[^\x00-\x1f\x7f\\]+$`)
	sha256Pattern       = regexp.MustCompile(`^[a-f0-9]{64}$`)
	gitCommitPattern    = regexp.MustCompile(`^(?:[a-f0-9]{40}|[a-f0-9]{64})$`)
	checkedAtPattern    = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$`)
	markerPattern       = regexp.MustCompile(`^[1-9][0-9]{0,5}$`)
	validCatalogTypes   = []string{"resource", "credential", "deployment", "person", "group", "organization", "product", "model", "repository_document", "repository_destination", "repository_sync"}
	validDocumentTypes  = []string{"readme", "license", "copyright", "notice", "contributing", "prompt", "other"}
	validOutputModes    = []string{"exact_copy", "markdown"}
	validSyncStatuses   = []string{"current", "behind", "diverged", "pending", "unknown"}
	displayColumnFields = []string{"title", "summary", "slug", "kind"}
)

func badRequest(msg string) error {
	return router.NewBadRequestError(msg, nil)
}

func jsonObjectField(record *core.Record, field string) (map[string]any, error) {
	raw := record.GetString(field)
	if raw == "" {
		return map[string]any{}, nil
	}
	var val any
	if err := json.Unmarshal([]byte(raw), &val); err != nil {
		return nil, badRequest(field + " must be valid JSON")
	}
	if val == nil {
		return map[string]any{}, nil
	}
	obj, ok := val.(map[string]any)
	if !ok {
		return nil, badRequest(field + " must be an object")
	}
	return obj, nil
}

func isSafeInt(v any) (int64, bool) {
	f, ok := v.(float64)
	if !ok || math.IsNaN(f) || math.IsInf(f, 0) {
		return 0, false
	}
	if math.Trunc(f) != f || math.Abs(f) > maxSafeInteger {
		return 0, false
	}
	return int64(f), true
}

func validateNavigation(properties map[string]any) error {
	for _, key := range []string{"topics", "catalogs"} {
		val, has := properties[key]
		if !has {
			continue
		}
		arr, ok := val.([]any)
		if !ok || len(arr) > 100 {
			return badRequest(key + " must contain up to 100 unique lowercase hyphenated slugs of at most 64 characters")
		}
		seen := make(map[string]struct{}, len(arr))
		for _, item := range arr {
			s, ok := item.(string)
			if !ok || len(s) > 64 || !propSlugPattern.MatchString(s) {
				return badRequest(key + " must contain up to 100 unique lowercase hyphenated slugs of at most 64 characters")
			}
			if _, dup := seen[s]; dup {
				return badRequest(key + " must contain up to 100 unique lowercase hyphenated slugs of at most 64 characters")
			}
			seen[s] = struct{}{}
		}
	}
	navKindVal, hasNavKind := properties["navigation_kind"]
	navKind, _ := navKindVal.(string)
	if hasNavKind && navKind != "topic" && navKind != "catalog" {
		return badRequest("navigation_kind must be topic or catalog")
	}
	if navOrderVal, hasOrder := properties["navigation_order"]; hasOrder {
		n, ok := isSafeInt(navOrderVal)
		if !hasNavKind || !ok || n < 0 {
			return badRequest("navigation_order requires a definition and a nonnegative safe integer")
		}
	}
	for _, key := range []string{"catalog_columns", "catalog_sort"} {
		if _, has := properties[key]; has && navKind != "catalog" {
			return badRequest(key + " requires navigation_kind catalog")
		}
	}
	var colNames []string
	if colsVal, has := properties["catalog_columns"]; has {
		arr, ok := colsVal.([]any)
		if !ok || len(arr) > 12 {
			return badRequest("catalog_columns requires up to 12 unique safe property or display field names")
		}
		seen := make(map[string]struct{}, len(arr))
		for _, item := range arr {
			s, ok := item.(string)
			if !ok || !propKeyPattern.MatchString(s) || (slices.Contains(reservedProperties, s) && !slices.Contains(displayColumnFields, s)) {
				return badRequest("catalog_columns requires up to 12 unique safe property or display field names")
			}
			if _, dup := seen[s]; dup {
				return badRequest("catalog_columns requires up to 12 unique safe property or display field names")
			}
			seen[s] = struct{}{}
			colNames = append(colNames, s)
		}
	}
	if sortVal, has := properties["catalog_sort"]; has {
		s, ok := sortVal.(string)
		key := ""
		if ok {
			key = strings.TrimPrefix(s, "-")
		}
		if key == "" || (key != "title" && !slices.Contains(colNames, key)) {
			return badRequest("catalog_sort must be title or a listed column, optionally prefixed with -")
		}
	}
	return nil
}

// ValidateProperties validates a page_revision's properties and property_evidence JSON fields.
func ValidateProperties(record *core.Record) (map[string]any, map[string][]string, error) {
	properties, err := jsonObjectField(record, "properties")
	if err != nil {
		return nil, nil, err
	}
	evidenceRaw, err := jsonObjectField(record, "property_evidence")
	if err != nil {
		return nil, nil, err
	}
	if len(properties) > 64 {
		return nil, nil, badRequest("Too many properties")
	}
	for key, val := range properties {
		if !propKeyPattern.MatchString(key) || slices.Contains(reservedProperties, key) {
			return nil, nil, badRequest("Invalid or reserved property key: " + key)
		}
		switch v := val.(type) {
		case []any:
			if len(v) > 100 {
				return nil, nil, badRequest("Property lists must contain up to 100 unique bounded strings")
			}
			seen := make(map[string]struct{}, len(v))
			for _, item := range v {
				s, ok := item.(string)
				if !ok || len([]rune(s)) > 2048 && len(s) > 2048 || utf16Len(s) > 2048 {
					return nil, nil, badRequest("Property lists must contain up to 100 unique bounded strings")
				}
				if _, dup := seen[s]; dup {
					return nil, nil, badRequest("Property lists must contain up to 100 unique bounded strings")
				}
				seen[s] = struct{}{}
			}
		case nil, bool:
		case string:
			if utf16Len(v) > 2048 {
				return nil, nil, badRequest("Property values must be bounded scalars or string lists")
			}
		case float64:
			if math.IsNaN(v) || math.IsInf(v, 0) || math.Abs(v) > maxSafeInteger {
				return nil, nil, badRequest("Property values must be bounded scalars or string lists")
			}
		default:
			return nil, nil, badRequest("Property values must be bounded scalars or string lists")
		}
		if key == "catalog_type" {
			s, ok := val.(string)
			if !ok || !slices.Contains(validCatalogTypes, s) {
				return nil, nil, badRequest("Invalid catalog_type")
			}
		}
		if slices.Contains(Relationships, key) {
			arr, ok := val.([]any)
			if !ok {
				return nil, nil, badRequest("Relationship properties require page ID lists")
			}
			for _, item := range arr {
				s, ok := item.(string)
				if !ok || !id15Pattern.MatchString(s) {
					return nil, nil, badRequest("Relationship properties require page ID lists")
				}
			}
		}
	}
	if err := validateNavigation(properties); err != nil {
		return nil, nil, err
	}
	catalog, _ := properties["catalog_type"].(string)
	if _, has := properties["members"]; has && catalog != "group" {
		return nil, nil, badRequest("Only group pages can declare members")
	}
	reqPattern := func(key string, pat *regexp.Regexp) error {
		s, ok := properties[key].(string)
		if !ok || !pat.MatchString(s) {
			return badRequest("Invalid or missing " + key)
		}
		return nil
	}
	for _, pair := range [][2]string{{"documents", "repository_destination"}, {"destinations", "repository_sync"}} {
		if _, has := properties[pair[0]]; has && catalog != pair[1] {
			return nil, nil, badRequest("Invalid relationship source: " + pair[0])
		}
	}
	if catalog == "repository_document" {
		docType, _ := properties["document_type"].(string)
		if !slices.Contains(validDocumentTypes, docType) {
			return nil, nil, badRequest("Invalid document_type")
		}
		outMode, _ := properties["output_mode"].(string)
		if !slices.Contains(validOutputModes, outMode) {
			return nil, nil, badRequest("Invalid output_mode")
		}
		if outMode == "exact_copy" {
			if err := reqPattern("source_id", id15Pattern); err != nil {
				return nil, nil, err
			}
		}
	}
	if catalog == "repository_destination" {
		docs, ok := properties["documents"].([]any)
		if !ok || len(docs) != 1 {
			return nil, nil, badRequest("Destination requires one document")
		}
		if err := reqPattern("github_repository", ghRepoPattern); err != nil {
			return nil, nil, err
		}
		repo := properties["github_repository"].(string)
		repoPart := strings.SplitN(repo, "/", 2)[1]
		if repoPart == "." || repoPart == ".." {
			return nil, nil, badRequest("Invalid github_repository")
		}
		if err := reqPattern("github_branch", ghBranchPattern); err != nil {
			return nil, nil, err
		}
		branch := properties["github_branch"].(string)
		if strings.HasPrefix(branch, "-") || strings.HasPrefix(branch, "/") || strings.HasSuffix(branch, "/") ||
			strings.HasSuffix(branch, ".") || strings.Contains(branch, "..") || strings.Contains(branch, "@{") ||
			branch == "@" {
			return nil, nil, badRequest("Invalid github_branch")
		}
		for _, seg := range strings.Split(branch, "/") {
			if seg == "" || strings.HasPrefix(seg, ".") || strings.HasSuffix(seg, ".lock") {
				return nil, nil, badRequest("Invalid github_branch")
			}
		}
		if err := reqPattern("github_path", ghPathPattern); err != nil {
			return nil, nil, err
		}
		ghPath := properties["github_path"].(string)
		for _, seg := range strings.Split(ghPath, "/") {
			if seg == "" || seg == "." || seg == ".." || strings.ToLower(seg) == ".git" {
				return nil, nil, badRequest("Invalid github_path")
			}
		}
	}
	if catalog == "repository_sync" {
		dests, ok := properties["destinations"].([]any)
		if !ok || len(dests) != 1 {
			return nil, nil, badRequest("Sync requires one destination")
		}
		if err := reqPattern("synced_destination_revision", id15Pattern); err != nil {
			return nil, nil, err
		}
		if err := reqPattern("synced_document_revision", id15Pattern); err != nil {
			return nil, nil, err
		}
		if err := reqPattern("rendered_sha256", sha256Pattern); err != nil {
			return nil, nil, err
		}
		syncStatus, _ := properties["sync_status"].(string)
		if (syncStatus != "unknown" && syncStatus != "pending") || properties["github_commit"] != nil {
			if err := reqPattern("github_commit", gitCommitPattern); err != nil {
				return nil, nil, err
			}
		}
		if err := reqPattern("checked_at", checkedAtPattern); err != nil {
			return nil, nil, err
		}
		checkedAt := properties["checked_at"].(string)
		if !validCheckedAt(checkedAt) {
			return nil, nil, badRequest("Invalid checked_at")
		}
		if !slices.Contains(validSyncStatuses, syncStatus) {
			return nil, nil, badRequest("Invalid sync_status")
		}
	}

	evidence := make(map[string][]string, len(evidenceRaw))
	for key, val := range evidenceRaw {
		if _, has := properties[key]; !has {
			return nil, nil, badRequest("Evidence requires a property: " + key)
		}
		arr, ok := val.([]any)
		if !ok || len(arr) > 32 {
			return nil, nil, badRequest("Property evidence requires up to 32 unique citation markers")
		}
		seen := make(map[string]struct{}, len(arr))
		markers := make([]string, 0, len(arr))
		for _, item := range arr {
			s, ok := item.(string)
			if !ok || !markerPattern.MatchString(s) {
				return nil, nil, badRequest("Property evidence requires up to 32 unique citation markers")
			}
			if _, dup := seen[s]; dup {
				return nil, nil, badRequest("Property evidence requires up to 32 unique citation markers")
			}
			seen[s] = struct{}{}
			markers = append(markers, s)
		}
		evidence[key] = markers
	}
	return properties, evidence, nil
}

func validCheckedAt(s string) bool {
	layout := "2006-01-02T15:04:05Z"
	if strings.Contains(s, ".") {
		layout = "2006-01-02T15:04:05.000Z"
	}
	t, err := time.Parse(layout, s)
	if err != nil {
		return false
	}
	formatted := t.UTC().Format("2006-01-02T15:04:05.000Z")
	return strings.Replace(formatted, ".000Z", "Z", 1) == strings.Replace(s, ".000Z", "Z", 1)
}

func utf16Len(s string) int {
	n := 0
	for _, r := range s {
		if r > 0xFFFF {
			n += 2
		} else {
			n++
		}
	}
	return n
}

func propStringSlice(props map[string]any, key string) []string {
	arr, ok := props[key].([]any)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(arr))
	for _, item := range arr {
		if s, ok := item.(string); ok {
			out = append(out, s)
		}
	}
	return out
}
