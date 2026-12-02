// Package serve exposes the status report (and further reports, such as the crew) over HTTP from cached copies.
package serve

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/ploenk42/striker/striker/internal/status"
)

// report is one cached JSON answer. It is built when it is first asked for and then again every interval, for as
// long as someone keeps asking: building it starts hc once per terminal and reads the status files of every
// machine, and a report nobody reads (Herdr closed, the computer left alone) is not worth that.
type report struct {
	path  string
	build func() any

	mu    sync.Mutex
	body  []byte
	built time.Time     // when body was built
	asked time.Time     // when the report was last asked for
	busy  chan struct{} // a build is running; closed when it ends
}

// refresh builds the report anew. A build that is running already is waited for instead of starting a second
// one. A build that fails or panics leaves the report as it was.
func (r *report) refresh(now func() time.Time) {
	r.mu.Lock()
	if done := r.busy; done != nil {
		r.mu.Unlock()
		<-done
		return
	}
	done := make(chan struct{})
	r.busy = done
	r.mu.Unlock()
	var b []byte
	func() {
		defer func() {
			if p := recover(); p != nil {
				fmt.Fprintf(os.Stderr, "striker: report %s: %v\n", r.path, p)
			}
		}()
		if x, err := json.Marshal(r.build()); err == nil {
			b = x
		}
	}()
	r.mu.Lock()
	if b != nil {
		r.body, r.built = b, now()
	}
	r.busy = nil
	r.mu.Unlock()
	close(done)
}

// get notes that the report was asked for and returns it: as cached if younger than maxAge, else built first.
func (r *report) get(now func() time.Time, maxAge time.Duration) []byte {
	r.mu.Lock()
	r.asked = now()
	if r.body != nil && r.asked.Sub(r.built) < maxAge {
		b := r.body
		r.mu.Unlock()
		return b
	}
	r.mu.Unlock()
	r.refresh(now)
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.body
}

// Server caches its reports and serves them as JSON.
type Server struct {
	every   time.Duration
	now     func() time.Time
	reports []*report
}

// New serves GET /status from build, rebuilt every interval while it is being asked for.
func New(build func() status.Report, every time.Duration) *Server {
	s := &Server{every: every, now: time.Now}
	s.Add("/status", func() any { return build() })
	return s
}

// idle is how long after its last ask a report is still rebuilt on the interval, and how old a report may be to
// be served as it is. Whoever reads the reports asks at least once per interval, so three intervals without an
// ask mean nobody is there; the next ask then waits for a new report instead of getting one from before the
// pause.
func (s *Server) idle() time.Duration { return 3 * s.every }

// Add serves GET path from build, cached and refreshed like /status. Call before Handler and Run.
func (s *Server) Add(path string, build func() any) {
	s.reports = append(s.reports, &report{path: path, build: build})
}

// Handler serves the reports; every other path is 404.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	for _, r := range s.reports {
		r := r
		mux.HandleFunc("GET "+r.path, func(w http.ResponseWriter, _ *http.Request) {
			b := r.get(s.now, s.idle())
			if b == nil {
				http.Error(w, r.path[1:]+" unavailable", http.StatusInternalServerError)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			w.Write(b)
		})
	}
	return mux
}

// tick rebuilds the reports that were asked for within idle.
func (s *Server) tick() {
	for _, r := range s.reports {
		r.mu.Lock()
		wanted := !r.asked.IsZero() && s.now().Sub(r.asked) < s.idle()
		r.mu.Unlock()
		if wanted {
			r.refresh(s.now)
		}
	}
}

// Run builds every report once, so the first ask finds it, and then keeps those that are being asked for up to
// date, every interval until ctx is done.
func (s *Server) Run(ctx context.Context) {
	for _, r := range s.reports {
		r.get(s.now, s.idle())
	}
	t := time.NewTicker(s.every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.tick()
		}
	}
}
