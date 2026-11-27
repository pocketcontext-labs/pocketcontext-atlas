//go:build linux && atlas_drop

package client

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"github.com/pocketcontext-labs/pocketcontext-atlas/internal/workspacecopy"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

// Core's server owns its process working directory. Use fresh backend processes
// for each boot and replace only the vsock email transport with a test mailbox.
func TestDropSignInAndOriginalRecovery(t *testing.T) {
	const appID = "d-1234567890abcde"
	const owner = "owner@atlas.example.test"
	const host = "atlas.example.test"
	if mode := os.Getenv("ATLAS_TEST_BOOT"); mode != "" {
		ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM)
		defer stop()
		if err := serveDropBackend(ctx, mode, func(code string) error { return os.WriteFile(os.Getenv("ATLAS_TEST_MAILBOX"), []byte(code), 0600) }); err != nil && ctx.Err() == nil {
			t.Fatal(err)
		}
		return
	}
	const source = "Synthetic evidence with original bytes."
	volume, replica, mailbox := t.TempDir(), t.TempDir(), filepath.Join(t.TempDir(), "code")
	t.Setenv("POCKETCONTEXT_DOMAIN", host)
	t.Setenv("DROP_OWNER_EMAIL", owner)
	t.Setenv("CREW_DROP_APP_ID", appID)
	t.Setenv("ATLAS_TEST_MAILBOX", mailbox)
	start := func(root, mode, remote string) (string, func()) {
		t.Helper()
		listen, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		addr := listen.Addr().String()
		listen.Close()
		cmd := exec.Command(os.Args[0], "-test.run=^TestDropSignInAndOriginalRecovery$")
		cmd.Env = append(os.Environ(), "NIBRUN_DATA_DIR="+root, "ATLAS_TEST_BOOT="+mode, "CREW_DROP_BACKEND_ADDR="+addr, "CREW_DROP_FILE_REPLICA="+remote)
		cmd.Stdout = os.Stderr
		cmd.Stderr = os.Stderr
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		stopped := false
		stop := func() {
			if !stopped {
				stopped = true
				cmd.Process.Signal(syscall.SIGTERM)
				if err := cmd.Wait(); err != nil {
					t.Error(err)
				}
			}
		}
		t.Cleanup(stop)
		for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); {
			conn, err := net.DialTimeout("tcp", addr, time.Millisecond*100)
			if err == nil {
				conn.Close()
				return "http://" + addr, stop
			}
			time.Sleep(30 * time.Millisecond)
		}
		t.Fatal("backend did not listen")
		return "", stop
	}
	request := func(base, method, path, token, ct string, body io.Reader) []byte {
		t.Helper()
		r, err := http.NewRequest(method, base+path, body)
		if err != nil {
			t.Fatal(err)
		}
		r.Host = host
		r.Header.Set("X-Forwarded-For", "192.0.2.10")
		r.Header.Set("Content-Type", ct)
		r.Header.Set("Authorization", token)
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		data, err := io.ReadAll(res.Body)
		if err != nil || res.StatusCode < 200 || res.StatusCode >= 300 {
			t.Fatalf("%s: %d %s (%v)", path, res.StatusCode, data, err)
		}
		return data
	}
	field := func(data []byte, name string) string {
		t.Helper()
		var v map[string]any
		if err := json.Unmarshal(data, &v); err != nil {
			t.Fatal(err)
		}
		s, _ := v[name].(string)
		if s == "" {
			t.Fatalf("missing %s", name)
		}
		return s
	}
	login := func(base string) string {
		t.Helper()
		req := request(base, "POST", "/api/collections/users/request-otp", "", "application/json", bytes.NewBufferString(`{"email":"`+owner+`"}`))
		var code []byte
		for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); {
			code, _ = os.ReadFile(mailbox)
			if len(code) == 6 {
				break
			}
			time.Sleep(10 * time.Millisecond)
		}
		if len(code) != 6 {
			t.Fatal("mailbox did not receive complete code")
		}
		os.Remove(mailbox)
		body, _ := json.Marshal(map[string]string{"otpId": field(req, "otpId"), "code": string(code)})
		return field(request(base, "POST", "/api/collections/users/auth-with-otp-code", "", "application/json", bytes.NewReader(body)), "token")
	}
	// Confirm is a local node-lifecycle transport. Full packaged lifecycle/sync
	// is exercised independently by drop/check.py.
	hooks := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/control/sync" || r.Header.Get("Authorization") != "Bearer test-hook" {
			t.Error("invalid private sync request")
			w.WriteHeader(403)
		}
	}))
	defer hooks.Close()
	_, port, err := net.SplitHostPort(strings.TrimPrefix(hooks.URL, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("NIBRUN_HOOK_PORT", port)
	t.Setenv("NIBRUN_HOOK_TOKEN", "test-hook")
	base, stop := start(volume, "new", "")
	token := login(base)
	space := field(request(base, "GET", "/api/spaces/default", token, "", nil), "id")
	var form bytes.Buffer
	w := multipart.NewWriter(&form)
	for k, v := range map[string]string{"space": space, "title": "Source", "original_name": "test.txt", "media_type": "text/plain"} {
		if err := w.WriteField(k, v); err != nil {
			t.Fatal(err)
		}
	}
	f, err := w.CreateFormFile("original", "test.txt")
	if err != nil {
		t.Fatal(err)
	}
	io.WriteString(f, source)
	w.Close()
	record := request(base, "POST", "/api/collections/sources/records", token, w.FormDataContentType(), &form)
	id, name := field(record, "id"), field(record, "original")
	stop()
	base, stop = start(volume, "local", replica)
	verify := func() {
		t.Helper()
		ft := field(request(base, "POST", "/api/files/token", token, "", nil), "token")
		got := request(base, "GET", "/api/files/sources/"+id+"/"+name+"?token="+ft, token, "", nil)
		if string(got) != source {
			t.Fatal("restored original differs")
		}
	}
	verify()
	const chosen = "0123456789abcdef0123456789abcdef"
	const copies = "/api/workspace/copies"
	created := request(base, "POST", copies, token, "application/json", bytes.NewBufferString(`{"id":"`+chosen+`"}`))
	if field(created, "id") != chosen {
		t.Fatal("copy ID changed")
	}
	afterCopy := field(request(base, "POST", "/api/collections/spaces/records", token, "application/json", bytes.NewBufferString(`{"name":"After backup"}`)), "id")
	stop()
	sum := sha256.Sum256([]byte(source))
	got, err := os.ReadFile(filepath.Join(replica, appID, "files", hex.EncodeToString(sum[:])))
	if err != nil || string(got) != source {
		t.Fatal("trial source missing from replica", err)
	}
	replacement := t.TempDir()
	project := filepath.Join(replacement, "atlas", "project")
	if err := os.MkdirAll(project, 0700); err != nil {
		t.Fatal(err)
	}
	originalDB, err := os.ReadFile(filepath.Join(volume, "atlas", "project", "pocketcontext.db"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(project, "pocketcontext.db"), originalDB, 0600); err != nil {
		t.Fatal(err)
	}
	base, stop = start(replacement, "recovered", replica)
	token = login(base)
	verify()
	req, err := http.NewRequest("GET", base+copies, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Host = host
	anon, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	anon.Body.Close()
	if anon.StatusCode != 401 {
		t.Fatalf("anonymous copies HTTP %d", anon.StatusCode)
	}
	inventory := request(base, "GET", copies, token, "", nil)
	if !bytes.Contains(inventory, []byte(chosen)) {
		t.Fatal("replacement lost funded copy")
	}
	restore := request(base, "POST", copies+"/restore", token, "application/json", bytes.NewBufferString(`{"id":"`+chosen+`","confirm":"`+chosen+`"}`))
	if field(restore, "state") != "restoring" {
		t.Fatal("restore not accepted")
	}
	stop()
	appRoot := filepath.Join(replacement, "atlas")
	err = workspacecopy.Apply(appRoot, filepath.Join(project, "pocketcontext.db"), filepath.Join(appRoot, "private", "live", "data.db"), func(path string) error { return nil }, func(id string) error {
		if id != chosen {
			t.Fatal("wrong copy applied")
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	base, stop = start(replacement, "recovered", replica)
	token = login(base)
	verify()
	req, err = http.NewRequest("GET", base+"/api/collections/spaces/records/"+afterCopy, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Host = host
	req.Header.Set("Authorization", token)
	absent, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	absent.Body.Close()
	if absent.StatusCode != 404 {
		t.Fatalf("post-copy space returned %d", absent.StatusCode)
	}
	stop()
	base, stop = start(replacement, "local", "")
	verify()
	stop()
}
