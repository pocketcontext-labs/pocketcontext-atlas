// Package atlaspolicy holds what makes this server PocketContext Atlas rather
// than another application of pocketcontext-core: its identity, public route
// allowlist, maintenance reads and copy. It carries no runtime state.
package atlaspolicy

import (
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"github.com/pocketcontext-labs/pocketcontext-core/appidentity"
	"github.com/pocketcontext-labs/pocketcontext-core/appserver"
	"github.com/pocketcontext-labs/pocketcontext-core/maintenance"
	"github.com/pocketcontext-labs/pocketcontext-core/mcpobserve"
)

// Identity is Atlas's identity. Names of files, variables and headers that older
// binaries, hosted containers and backups rely on must never change here.
var Identity = appidentity.Identity{
	AppID:             "pocketcontext-atlas",
	LegacyAppIDs:      []string{"pocketcontext"},
	DisplayName:       "PocketContext Atlas",
	Command:           "pocketcontext-atlas",
	SkillName:         "pocketcontext-atlas",
	Marker:            ".pocketcontext-atlas",
	RouterMarker:      ".pocketcontext-atlas-router",
	RegistryNamespace: "pocketcontext-atlas",
	CacheRoot:         "pocketcontext", // holds the working copy, keys and hosted state; never move
	SocketHost:        "pocketcontext.internal",
	SocketDirPrefix:   "pocketcontext",
	DefaultPort:       8096,
	DatabaseFile:      "pocketcontext.db",
	ConfigFile:        "pocketcontext.json",
	EnvPrefix:         "POCKETCONTEXT",
	LocalKeyHeader:    "X-PocketContext-Local-Key",
	LocalAccountEmail: "me@pocketcontext.localhost",
	ReaderStorageKey:  "pocketcontext.reader.auth",
}

// Text is the copy shown to people.
var Text = appserver.Text{
	AccountName:        "PocketContext",
	LegacyRecreateHint: "Keep using the earlier release for it, or start a new project with `pocketcontext-atlas init --db NEW_PATH` and ingest the sources again",
	OAuthResourceName:  "PocketContext knowledge",
	OAuthConsent: appserver.OAuthConsentText{
		ConnectionsHTML: `<p>These apps can read and change knowledge in every space. Revoke access to disconnect an app.</p>`,
		RequestHTML:     `<p>This assistant will be able to read and update your knowledge in every space, including originals, citations, and published pages (no server administration or shell access).</p>`,
		// Shown where the page has no sign-in action: Core's /oauth/connections page.
		SignInHTML: `If you are not signed in, open your fresh {{.Product}} reader sign-in link in another tab of this browser, then return here. Your setup agent can issue one with <code>open --public</code>. You can also <a href="/" target="_blank" rel="noopener">open the reader</a> and use your password if you set one.`,
		// Browser visits to /oauth/connections redirect to Atlas's Connect & MCP
		// view while the JSON API at /oauth/connections stays unchanged.
		Page: appserver.OAuthPage{
			BrandIconSVG:     oauthBrandIconSVG,
			SignInPath:       "/#/signin",
			ConnectionsPath:  "/#/connect",
			ConnectionsLabel: "Connect & MCP",
		},
	},
	BudgetExhausted: "Knowledge request budget exhausted. Retry after the indicated delay.",
	OTPSubject:      "Log in to PocketContext Atlas",
	OTPSenderName:   "PocketContext Atlas",
	OTPLoginPath:    "/#/login", // the reader route in sign-in emails already sent
}

// The OAuth pages' Content-Security-Policy loads no external images, so the
// compact product icon is inline SVG using pocketcontext-core's accent tokens.
const oauthBrandIconSVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="22" height="22" aria-hidden="true"><rect x="2" y="2" width="28" height="28" rx="8" fill="var(--accent)"/><rect x="7" y="8" width="8" height="16" rx="2.2" fill="var(--accent-text)"/><rect x="17" y="8" width="8" height="10" rx="2.2" fill="var(--accent-text)" opacity="0.86"/><rect x="17" y="20" width="3.5" height="4" rx="1.4" fill="var(--accent-text)" opacity="0.72"/><circle cx="23" cy="22" r="2.2" fill="var(--accent-text)"/></svg>`

// Policy returns the public routes, maintenance reads and observability lists.
func Policy() appserver.Policy {
	return appserver.Policy{
		Accounts:         appserver.AccountsSingle,
		AllowPublicUIDev: true,
		PublicRoute:      PublicRouteFactory,
		Maintenance: maintenance.Policy{
			ReadPosts: map[string]bool{"/api/context/query": true, "/api/context/search": true, "/api/files/token": true},
			ReadGets:  map[string]bool{"/api/context/schema": true},
		},
		Observe:           Observe,
		OAuthScope:        OAuthScope,
		PublicBodyLimit:   110 << 20,
		Legacy:            Legacy,
		Hosted:            HostedBudget,
		HostedRequestCost: HostedRequestCost,
	}
}

// OAuthScope is the one scope of the MCP endpoint. Connected clients store it,
// so it must never change.
const OAuthScope = "knowledge"

// HostedBudget is one hosted account's request budget. Clients match the label
// in 429 responses, so it must never change.
var HostedBudget = appserver.HostedBudget{Label: "authenticated_knowledge", Burst: 1200, PerSecond: 100}

// Legacy identifies databases of the releases before the single-user schema
// (0.11.0), which this release refuses to open. Never remove an entry.
var Legacy = appserver.LegacySchema{
	Migrations: []string{
		"1790300000_users.js",
		"1790300100_knowledge.js",
		"1790300200_google_jit.js",
		"1790500000_search.js",
		"1790700000_home.js",
		"1791400000_properties.js",
		"1791500000_spaces.js",
		"1792700000_project_policy.js",
		"1792700100_space_management.js",
	},
	Tables:      []string{"space_members", "user_directory", "project_policy"},
	Description: "multi-account spaces",
}

// Observe lists the diagnostic labels; anything else is reported as unknown.
var Observe = mcpobserve.Policy{
	Tools:     strings.Fields("whoami schema query search search_sources get new_id create update batch list_spaces create_space rename_space archive_space restore_space default_space set_default_space ingest_text ingest_file extract pending original passages get_page lint stage check_run publish stage_home custom_domain_get"),
	APIRoutes: strings.Fields(`/api/context/schema /api/context/query /api/context/search /api/spaces/default /api/batch /api/files/token /api/files/sources/{id}/{filename} /api/pocketcontext/runs/{id}/check /api/collections/{collection}/records /api/collections/{collection}/records/{id} /api/drop/custom-domain`),
}

// HostedRequestCost reserves the server's maximum batch size before any
// operation runs. This bounds multipart and JSON batches equally without
// reparsing their bodies. Inner record handlers are guest-only, so they do not
// charge a second time.
func HostedRequestCost(re *core.RequestEvent) int {
	if re.Request.URL.Path == "/api/batch" {
		return max(1, re.App.Settings().Batch.MaxRequests)
	}
	return 1
}

// ReaderIcons are the home-screen, manifest and favicon files at the site root
// (generated by ui/scripts/icons.mjs) with their content types. Like the
// reader's assets they are public: iOS fetches the apple-touch-icon without
// cookies.
var ReaderIcons = map[string]string{
	"apple-touch-icon.png":  "image/png",
	"icon-192.png":          "image/png",
	"icon-512.png":          "image/png",
	"icon-maskable-512.png": "image/png",
	"favicon.ico":           "image/x-icon",
	"manifest.webmanifest":  "application/manifest+json",
}

var publicCollections = []string{"spaces", "settings", "sources", "renditions", "passages", "pages", "ingestion_runs", "page_revisions", "citations", "page_links", "publications", "audit_log"}

// PublicRouteFactory resolves the public collections to their ids once, when a
// public handler is built.
func PublicRouteFactory(app core.App) func(method, path string) bool {
	collections := map[string]bool{}
	sources := map[string]bool{"sources": true}
	for _, name := range publicCollections {
		collections[name] = true
		if c, err := app.FindCollectionByNameOrId(name); err == nil {
			collections[c.Id] = true
			if name == "sources" {
				sources[c.Id] = true
			}
		}
	}
	return func(method, p string) bool { return publicRoute(method, p, collections, sources) }
}

// publicRoute is deliberately an allowlist. A future local API does not become
// public merely because it was registered on the application's router.
func publicRoute(method, p string, collections map[string]bool, sources map[string]bool) bool {
	if p == "/api/drop/sign-in" {
		return method == http.MethodGet || method == http.MethodPost
	}
	read := method == http.MethodGet || method == http.MethodHead
	if read && (p == "/" || p == "/api/bundle/auth-mode" || p == "/bundle/login" || p == "/bundle/login.js") {
		return true
	}
	if read && strings.HasPrefix(p, "/assets/") && appserver.ReaderAssetName(strings.TrimPrefix(p, "/assets/")) {
		return true
	}
	if _, icon := ReaderIcons[strings.TrimPrefix(p, "/")]; read && icon && strings.HasPrefix(p, "/") {
		return true
	}
	if read && (p == "/api/context/schema" || p == "/api/spaces/default" || p == "/api/realtime" || p == "/api/mcp/redirect-exceptions" || p == "/api/atlas/wake-status" || p == "/api/atlas/wake-webhook" || p == "/.well-known/drop/wake") {
		return true
	}
	if method == http.MethodPost {
		switch p {
		case "/api/bundle/redeem", "/api/collections/users/auth-with-password", "/api/collections/users/auth-refresh", "/api/context/query", "/api/context/search", "/api/realtime", "/api/files/token", "/api/mcp/redirect-exceptions", "/api/atlas/wake-token", "/api/atlas/wake-test", "/api/atlas/wake-webhook", "/api/atlas/wake-webhook-test":
			return true
		}
	}
	parts := strings.Split(strings.TrimPrefix(p, "/"), "/")
	if len(parts) == 5 && parts[0] == "api" && parts[1] == "pocketcontext" && parts[2] == "runs" && parts[4] == "check" {
		return read
	}
	if len(parts) >= 4 && parts[0] == "api" && parts[1] == "collections" && collections[parts[2]] && parts[3] == "records" {
		if len(parts) == 4 {
			return read || method == http.MethodPost
		}
		if len(parts) == 5 && parts[4] != "" {
			return read || method == http.MethodPatch
		}
	}
	return read && len(parts) == 5 && parts[0] == "api" && parts[1] == "files" && sources[parts[2]] && parts[3] != "" && parts[4] != ""
}
