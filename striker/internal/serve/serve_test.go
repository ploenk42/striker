package serve

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/ploenk42/striker/striker/internal/status"
)

func get(t *testing.T, h http.Handler, path string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
	return rec
}

func TestStatusWaitsForFirstBuild(t *testing.T) {
	s := New(func() status.Report {
		time.Sleep(50 * time.Millisecond)
		return status.Report{Repos: []status.Repo{{Name: "a"}}}
	}, time.Hour)
	rec := get(t, s.Handler(), "/status")
	if rec.Code != 200 {
		t.Fatalf("code %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Fatalf("content-type %q", ct)
	}
	var r status.Report
	if err := json.Unmarshal(rec.Body.Bytes(), &r); err != nil {
		t.Fatal(err)
	}
	if len(r.Repos) != 1 {
		t.Fatalf("repos %d", len(r.Repos))
	}
}

func TestServesCachedReport(t *testing.T) {
	var n int32
	s := New(func() status.Report {
		atomic.AddInt32(&n, 1)
		return status.Report{}
	}, time.Hour)
	get(t, s.Handler(), "/status")
	get(t, s.Handler(), "/status")
	if got := atomic.LoadInt32(&n); got != 1 {
		t.Fatalf("builds %d", got)
	}
}

func TestAddedReport(t *testing.T) {
	s := New(func() status.Report { return status.Report{} }, time.Hour)
	var n int32
	s.Add("/crew", func() any {
		atomic.AddInt32(&n, 1)
		return map[string]any{"agents": []string{"PATA"}}
	})
	h := s.Handler()
	get(t, h, "/crew")
	rec := get(t, h, "/crew")
	if rec.Code != 200 || rec.Body.String() != `{"agents":["PATA"]}` || atomic.LoadInt32(&n) != 1 {
		t.Fatalf("code %d body %q builds %d", rec.Code, rec.Body.String(), n)
	}
	if rec := get(t, h, "/status"); rec.Code != 200 {
		t.Fatalf("status code %d", rec.Code)
	}
}

// A report is rebuilt on the interval only while someone asks for it; after a pause the next ask gets a new
// one, not the one from before the pause.
func TestRebuildsOnlyWhileAsked(t *testing.T) {
	var n int32
	s := New(func() status.Report {
		return status.Report{Repos: []status.Repo{{Name: string(rune('a' + atomic.AddInt32(&n, 1) - 1))}}}
	}, 20*time.Second)
	now := time.Unix(1000, 0)
	s.now = func() time.Time { return now }
	h := s.Handler()
	name := func() string {
		var r status.Report
		json.Unmarshal(get(t, h, "/status").Body.Bytes(), &r)
		return r.Repos[0].Name
	}
	s.tick() // nobody asked yet: nothing is built
	if atomic.LoadInt32(&n) != 0 {
		t.Fatalf("built %d reports nobody asked for", n)
	}
	if got := name(); got != "a" {
		t.Fatalf("first ask: %q", got)
	}
	// asked a moment ago: the interval rebuilds it, and the ask gets the cached copy
	now = now.Add(20 * time.Second)
	s.tick()
	if got := name(); got != "b" || atomic.LoadInt32(&n) != 2 {
		t.Fatalf("while asked: %q after %d builds", got, n)
	}
	// nobody asks for three intervals: no more builds
	for i := 0; i < 5; i++ {
		now = now.Add(20 * time.Second)
		s.tick()
	}
	if got := atomic.LoadInt32(&n); got != 4 {
		t.Fatalf("builds = %d, want 4 (two more within the idle time, then none)", got)
	}
	// the ask after the pause waits for a new report
	if got := name(); got != "e" {
		t.Fatalf("after the pause: %q, want a new report", got)
	}
}

// A build that panics leaves the last report standing and does not take the server down.
func TestBuildPanicKeepsReport(t *testing.T) {
	fail := false
	s := New(func() status.Report {
		if fail {
			panic("boom")
		}
		return status.Report{Repos: []status.Repo{{Name: "a"}}}
	}, time.Hour)
	h := s.Handler()
	first := get(t, h, "/status").Body.String()
	fail = true
	s.tick()
	if rec := get(t, h, "/status"); rec.Code != 200 || rec.Body.String() != first {
		t.Fatalf("after a failed build: %d %q", rec.Code, rec.Body.String())
	}
}

func TestUnknownPath404(t *testing.T) {
	s := New(func() status.Report { return status.Report{} }, time.Hour)
	if rec := get(t, s.Handler(), "/nope"); rec.Code != 404 {
		t.Fatalf("code %d", rec.Code)
	}
}
