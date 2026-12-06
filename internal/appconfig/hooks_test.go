package appconfig

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"runtime/debug"
	"strings"
	"testing"
)

// TestNoJSVMorGojaLinked ensures PocketContext Atlas never links PocketBase's
// JavaScript VM plugin or the goja runtime.
func TestNoJSVMorGojaLinked(t *testing.T) {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		t.Skip("build info unavailable")
	}
	for _, dep := range info.Deps {
		if strings.Contains(dep.Path, "dop251/goja") || strings.Contains(dep.Path, "plugins/jsvm") {
			t.Fatalf("unexpected JavaScript VM dependency linked: %s@%s", dep.Path, dep.Version)
		}
	}
}

// patternReader yields byte i%251 at offset i, n bytes in total.
// syntheticNote has a BOM, CRLF line endings and multi-byte UTF-8.
const syntheticNote = "\ufeff---\r\ntitle: Synthetic note\r\n---\r\n# Café — budget\r\n\r\nLine with tab\there and emoji 📝.\n"

// The real hooks hash an uploaded original in-process and store the same digest.
func TestSourceOriginalHash(t *testing.T) {
	a := newTestApp(t)
	app, handler, token := a.app, a.handler, a.token

	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	_ = w.WriteField("title", "Synthetic note")
	_ = w.WriteField("original_name", "note.md")
	_ = w.WriteField("media_type", "text/markdown")
	header := textproto.MIMEHeader{}
	header.Set("Content-Disposition", `form-data; name="original"; filename="note.md"`)
	header.Set("Content-Type", "application/octet-stream")
	part, err := w.CreatePart(header)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = part.Write([]byte(syntheticNote))
	_ = w.Close()
	req := httptest.NewRequest(http.MethodPost, "/api/collections/sources/records", &body)
	req.Header.Set("Content-Type", w.FormDataContentType())
	req.Header.Set("Authorization", token)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, req)
	if response.Code != http.StatusOK {
		t.Fatalf("upload: %d %s", response.Code, response.Body)
	}
	var created map[string]any
	if err := json.Unmarshal(response.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	stored, err := app.FindRecordById("sources", created["id"].(string))
	if err != nil {
		t.Fatal(err)
	}
	const want = "f07b4bcb6d3e4ef1378a96d7975e0b6174d31780dd5435ac8be90493744d18f4"
	if got := stored.GetString("sha256"); got != want {
		t.Fatalf("stored sha256 = %q; want %s", got, want)
	}
}
