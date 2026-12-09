//go:build linux && atlas_drop

package dropsupervisor

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
)

func TestMutationResponseProxiesWithoutPerRequestSyncfs(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Set-Cookie", "session=fixture")
		w.WriteHeader(http.StatusCreated)
		io.WriteString(w, "committed")
	}))
	defer backend.Close()
	u, _ := url.Parse(backend.URL)
	t.Setenv("CREW_DROP_BACKEND_ADDR", u.Host)
	s := testService(t)
	s.data("ready", nil)
	var flushes atomic.Int32
	s.disk = &volumeBarrier{flush: func() error {
		flushes.Add(1)
		return errors.New("unexpected per-request syncfs")
	}}
	guest := httptest.NewServer(http.HandlerFunc(s.public))
	defer guest.Close()

	resp, err := http.Post(guest.URL+"/api/collections/sources/records", "application/json", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusCreated || resp.Header.Get("Set-Cookie") != "session=fixture" || string(body) != "committed" {
		t.Fatalf("unexpected reply: status=%d cookie=%q body=%q", resp.StatusCode, resp.Header.Get("Set-Cookie"), string(body))
	}
	if flushes.Load() != 0 {
		t.Fatalf("expected no per-request syncfs, got %d", flushes.Load())
	}
}

func TestProxyErrorSetsNoStoreCacheControl(t *testing.T) {
	w := httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodGet, "/api/bundle/auth-mode", nil)
	proxyError(w, r, errors.New("connection refused"))
	if w.Code != http.StatusBadGateway {
		t.Fatalf("got status %d, want %d", w.Code, http.StatusBadGateway)
	}
	if got := w.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("got Cache-Control %q, want %q", got, "no-store")
	}

	// Verify /control/ and /hooks/ 404 responses on the public listener also set Cache-Control: no-store.
	s := testService(t)
	for _, path := range []string{"/control/sync", "/hooks/suspend"} {
		rec := httptest.NewRecorder()
		s.public(rec, httptest.NewRequest(http.MethodPost, path, nil))
		if rec.Code != http.StatusNotFound || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s: status=%d cache-control=%q", path, rec.Code, rec.Header().Get("Cache-Control"))
		}
	}
}

func TestCanceledDiskWaitNeverCompletesAsSuccess(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	gate := make(chan struct{})
	start := make(chan struct{})
	b := &volumeBarrier{flush: func() error { close(start); <-gate; return nil }}
	result := make(chan error, 1)
	go func() { result <- b.wait(ctx) }()
	<-start
	cancel()
	if err := <-result; err != context.Canceled {
		t.Fatal(err)
	}
	close(gate)
}
