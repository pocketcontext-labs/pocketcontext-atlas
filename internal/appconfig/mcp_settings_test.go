package appconfig

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/pocketcontext-labs/pocketcontext-core/appserver"
)

func TestMCPRedirectExceptionsAndConnectionsRedirect(t *testing.T) {
	const domain = "knowledge.example.com"
	const cursorURI = "cursor://anysphere.cursor-mcp/oauth/callback"

	a := newTestApp(t)
	token, err := a.user.NewAuthToken()
	if err != nil {
		t.Fatal(err)
	}
	reader, err := filepath.Abs("../../ui/dist")
	if err != nil {
		t.Fatal(err)
	}
	server, err := Runtime.NewTestServer(a.app, appserver.TestServerOptions{
		Domain:    domain,
		MCP:       true,
		ReaderDir: reader,
		Cache:     t.TempDir(),
		MCPHandler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
		}),
	})
	if err != nil {
		t.Fatal(err)
	}

	send := func(method, path, authToken, accept, body string) *httptest.ResponseRecorder {
		var bodyReader *strings.Reader
		if body != "" {
			bodyReader = strings.NewReader(body)
		} else {
			bodyReader = strings.NewReader("")
		}
		req := httptest.NewRequest(method, "https://"+domain+path, bodyReader)
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if authToken != "" {
			req.Header.Set("Authorization", "Bearer "+authToken)
		}
		if accept != "" {
			req.Header.Set("Accept", accept)
		}
		w := httptest.NewRecorder()
		server.Public().ServeHTTP(w, server.MarkPublic(req))
		return w
	}

	// Browser navigation to /oauth/connections redirects to Atlas's Connect & MCP route.
	nav := send(http.MethodGet, "/oauth/connections", "", "text/html", "")
	if nav.Code != http.StatusSeeOther && nav.Code != http.StatusFound {
		t.Fatalf("GET /oauth/connections browser nav = %d, want redirect", nav.Code)
	}
	if loc := nav.Header().Get("Location"); loc != "/#/connect" {
		t.Fatalf("GET /oauth/connections Location = %q, want /#/connect", loc)
	}

	// JSON API at /oauth/connections still returns connections for authenticated owner.
	apiList := send(http.MethodGet, "/oauth/connections", token, "application/json", "")
	if apiList.Code != http.StatusOK || !strings.Contains(apiList.Body.String(), `"connections"`) {
		t.Fatalf("GET /oauth/connections JSON = %d %s", apiList.Code, apiList.Body.String())
	}

	// Unauthenticated access to /api/mcp/redirect-exceptions is rejected.
	if w := send(http.MethodGet, "/api/mcp/redirect-exceptions", "", "application/json", ""); w.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated GET /api/mcp/redirect-exceptions = %d, want 401", w.Code)
	}
	if w := send(http.MethodPost, "/api/mcp/redirect-exceptions", "", "application/json", `{"mcp_redirect_exceptions":[]}`); w.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated POST /api/mcp/redirect-exceptions = %d, want 401", w.Code)
	}

	// Initial list is empty and Cursor registration is refused by default.
	getRes := send(http.MethodGet, "/api/mcp/redirect-exceptions", token, "application/json", "")
	if getRes.Code != http.StatusOK {
		t.Fatalf("GET /api/mcp/redirect-exceptions = %d %s", getRes.Code, getRes.Body.String())
	}
	var state struct {
		URIs     []string `json:"mcp_redirect_exceptions"`
		Revision int      `json:"revision"`
	}
	if err := json.Unmarshal(getRes.Body.Bytes(), &state); err != nil {
		t.Fatal(err)
	}
	if len(state.URIs) != 0 || state.Revision < 1 {
		t.Fatalf("unexpected initial state: %+v", state)
	}

	denied := send(http.MethodPost, "/oauth/register", "", "application/json",
		`{"client_name":"Cursor","redirect_uris":["`+cursorURI+`"],"token_endpoint_auth_method":"none"}`)
	if denied.Code != http.StatusBadRequest {
		t.Fatalf("expected Cursor callback refused by default (400), got %d %s", denied.Code, denied.Body.String())
	}

	// Invalid URIs are rejected with 400.
	for _, bad := range []string{"javascript:alert(1)", "https://example.com/callback"} {
		w := send(http.MethodPost, "/api/mcp/redirect-exceptions", token, "application/json",
			`{"mcp_redirect_exceptions":["`+bad+`"]}`)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("expected %q rejected with 400, got %d %s", bad, w.Code, w.Body.String())
		}
	}

	// PATCHing settings record directly cannot modify mcp_redirect_exceptions (protects MCP write path).
	patch := send(http.MethodPatch, "/api/collections/settings/records/projectsettings", token, "application/json",
		`{"mcp_redirect_exceptions":["`+cursorURI+`"],"expected_revision":1}`)
	if patch.Code != http.StatusBadRequest {
		t.Fatalf("PATCH settings with mcp_redirect_exceptions = %d, want 400", patch.Code)
	}

	// Owner enables Cursor callback (duplicates are collapsed).
	enable := send(http.MethodPost, "/api/mcp/redirect-exceptions", token, "application/json",
		`{"mcp_redirect_exceptions":["`+cursorURI+`","`+cursorURI+`"],"expected_revision":1}`)
	if enable.Code != http.StatusOK {
		t.Fatalf("POST /api/mcp/redirect-exceptions = %d %s", enable.Code, enable.Body.String())
	}
	if err := json.Unmarshal(enable.Body.Bytes(), &state); err != nil {
		t.Fatal(err)
	}
	if len(state.URIs) != 1 || state.URIs[0] != cursorURI || state.Revision != 2 {
		t.Fatalf("unexpected updated state: %+v", state)
	}

	// Stale expected_revision conflicts with 409.
	conflict := send(http.MethodPost, "/api/mcp/redirect-exceptions", token, "application/json",
		`{"mcp_redirect_exceptions":[],"expected_revision":1}`)
	if conflict.Code != http.StatusConflict {
		t.Fatalf("stale expected_revision = %d, want 409", conflict.Code)
	}

	// Dynamic Core hook immediately allows Cursor registration without server restart.
	allowed := send(http.MethodPost, "/oauth/register", "", "application/json",
		`{"client_name":"Cursor","redirect_uris":["`+cursorURI+`"],"token_endpoint_auth_method":"none"}`)
	if allowed.Code != http.StatusCreated {
		t.Fatalf("expected Cursor registration 201, got %d %s", allowed.Code, allowed.Body.String())
	}

	// Clearing removes it immediately.
	cleared := send(http.MethodPost, "/api/mcp/redirect-exceptions", token, "application/json",
		`{"mcp_redirect_exceptions":[],"expected_revision":2}`)
	if cleared.Code != http.StatusOK {
		t.Fatalf("clear /api/mcp/redirect-exceptions = %d %s", cleared.Code, cleared.Body.String())
	}
	deniedAgain := send(http.MethodPost, "/oauth/register", "", "application/json",
		`{"client_name":"Cursor","redirect_uris":["`+cursorURI+`"],"token_endpoint_auth_method":"none"}`)
	if deniedAgain.Code != http.StatusBadRequest {
		t.Fatalf("expected Cursor refused after clear (400), got %d %s", deniedAgain.Code, deniedAgain.Body.String())
	}
}
