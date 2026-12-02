package bridge

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"github.com/ploenk42/striker/striker/internal/gitrepo"
	"github.com/ploenk42/striker/striker/internal/graph"
	"github.com/ploenk42/striker/striker/internal/openspec"
	"github.com/ploenk42/striker/striker/internal/overview"
	"github.com/ploenk42/striker/striker/internal/plans"
	"github.com/ploenk42/striker/striker/internal/repoview"
	"github.com/ploenk42/striker/striker/internal/status"
)

// repoEntry is one read of a repo: the /repo answer, and what /space and
// /overview take from the same read.
type repoEntry struct {
	body []byte
	view repoview.View
	caps []openspec.Capability
	has  bool
}

// handler keeps what it read. What belongs to a repo is kept once per repo,
// under its main checkout: every worktree of the repo (the lead's space, each
// coordinator's) shows the same repo view, parts and lead, and would
// otherwise read them again for itself. What belongs to a worktree (its
// branch and plan, the headings of its spec) is kept per worktree.
type handler struct {
	src Source
	now func() time.Time

	repos *cache[repoEntry]      // per repo: the view; out of date it still answers, see cache
	parts *cache[overview.Parts] // per repo: context and REGISTER, like the view
	live  *cache[status.Repo]    // per repo: lead and coordinators
	space *cache[[]byte]         // per worktree: the /space answer
	heads *cache[[]string]       // per worktree and spec file: its `##` headings
}

// Handler serves GET /repo, /space, /doc and /overview. Source errors
// answer 200 with {"error": first line}; a missing parameter answers 400.
func Handler(src Source) http.Handler { return newHandler(src, time.Now) }

func newHandler(src Source, now func() time.Time) http.Handler {
	return newHandlerBG(src, now, func(f func()) { go f() })
}

// newHandlerBG is newHandler with its own runner for background reads (tests run them in place or later).
func newHandlerBG(src Source, now func() time.Time, bg func(func())) http.Handler {
	h := &handler{src: src, now: now,
		repos: newCache[repoEntry](now, bg, repoTTL, staleMax, errTTL),
		parts: newCache[overview.Parts](now, bg, repoTTL, staleMax, errTTL),
		// live state and a worktree's own answer are never given out beyond their time
		live:  newCache[status.Repo](now, bg, spaceTTL, spaceTTL, 0),
		space: newCache[[]byte](now, bg, spaceTTL, spaceTTL, 0),
		heads: newCache[[]string](now, bg, repoTTL, repoTTL, 0),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /repo", h.serveRepo)
	mux.HandleFunc("GET /space", h.serveSpace)
	mux.HandleFunc("GET /doc", h.serveDoc)
	mux.HandleFunc("GET /overview", h.serveOverview)
	return mux
}

func write(w http.ResponseWriter, b []byte) {
	w.Header().Set("Content-Type", "application/json")
	w.Write(b)
}

func writeErr(w http.ResponseWriter, err error) {
	msg, _, _ := strings.Cut(err.Error(), "\n")
	b, _ := json.Marshal(map[string]string{"error": msg})
	write(w, b)
}

// params returns machine and path; path is required.
func params(w http.ResponseWriter, r *http.Request) (machine, path string, ok bool) {
	q := r.URL.Query()
	machine, path = q.Get("machine"), q.Get("path")
	if path == "" {
		http.Error(w, "missing parameter: path", http.StatusBadRequest)
		return "", "", false
	}
	return machine, path, true
}

// key is the cache key of a place: its machine ("local" is this one, like "")
// and its path as normTop spells it, so a place has one key however a request
// writes it.
func key(machine, path string) string {
	if machine == "local" {
		machine = ""
	}
	return machine + "\x00" + normTop(path)
}

type repoBody struct {
	View  repoview.View `json:"view"`
	Graph graph.Graph   `json:"graph"`
}

// repo is the read of the repo with the main checkout main.
func (h *handler) repo(machine, main string) (repoEntry, error) {
	return h.repos.get(key(machine, main), func() (repoEntry, error) {
		rr, err := h.src.Repo(machine, main)
		if err != nil {
			return repoEntry{}, err
		}
		b, err := json.Marshal(repoBody{View: rr.View, Graph: graph.Layout(rr.View)})
		if err != nil {
			return repoEntry{}, err
		}
		return repoEntry{body: b, view: rr.View, caps: rr.Capabilities, has: rr.HasStore}, nil
	})
}

func (h *handler) serveRepo(w http.ResponseWriter, r *http.Request) {
	machine, path, ok := params(w, r)
	if !ok {
		return
	}
	main, err := h.src.Place(machine, path)
	if err != nil {
		writeErr(w, err)
		return
	}
	e, err := h.repo(machine, main)
	if err != nil {
		writeErr(w, err)
		return
	}
	write(w, e.body)
}

type spaceBody struct {
	Topic        *string            `json:"topic"`
	Branch       string             `json:"branch"`
	Plan         *repoview.PlanView `json:"plan"`
	SpecHeadings []string           `json:"spec_headings"`
	Coordinator  *string            `json:"coordinator"`
	Warnings     []string           `json:"warnings"`
}

func (h *handler) serveSpace(w http.ResponseWriter, r *http.Request) {
	machine, path, ok := params(w, r)
	if !ok {
		return
	}
	b, err := h.space.get(key(machine, path), func() ([]byte, error) {
		main, err := h.src.Place(machine, path)
		if err != nil {
			return nil, err
		}
		branch, err := h.src.Branch(machine, path)
		if err != nil {
			return nil, err
		}
		// The plan comes from the repo view, which all worktrees of the repo share.
		e, err := h.repo(machine, main)
		if err != nil {
			return nil, err
		}
		body := spaceBody{Branch: branch, SpecHeadings: []string{}, Warnings: append([]string{}, e.view.Warnings...)}
		if branch != "" {
			for i := range e.view.Plans {
				p := e.view.Plans[i]
				if p.Branch != branch {
					continue
				}
				body.Plan, body.Topic = &p, &p.Topic
				if p.Coordinator != "" {
					body.Coordinator = &p.Coordinator
				}
				if p.Spec != "" {
					body.SpecHeadings = h.specHeadings(machine, path, p.Spec)
				}
				break
			}
		}
		return json.Marshal(body)
	})
	if err != nil {
		writeErr(w, err)
		return
	}
	write(w, b)
}

// specHeadings are the `##` headings of the worktree's spec, which the Bridge lists until /doc answered. They are
// read once per repoTTL and not with every /space (every 10 s): reading the file costs git calls. A file that
// cannot be read now is asked again with the next /space.
func (h *handler) specHeadings(machine, path, spec string) []string {
	hs, err := h.heads.get(key(machine, path)+"\x00"+spec, func() ([]string, error) {
		d, err := h.src.Doc(machine, path, spec)
		if err != nil {
			return nil, err
		}
		if got := plans.ParseSpec(spec, []byte(d.Text)).Headings; got != nil {
			return got, nil
		}
		return []string{}, nil
	})
	if err != nil {
		return []string{}
	}
	return hs
}

// serveOverview merges the repo view (shared with /repo), the repo parts and
// the lead and coordinator state (spaceTTL) per response. The view comes
// first: a repo that cannot be read answers with that error alone.
func (h *handler) serveOverview(w http.ResponseWriter, r *http.Request) {
	machine, path, ok := params(w, r)
	if !ok {
		return
	}
	main, err := h.src.Place(machine, path)
	if err != nil {
		writeErr(w, err)
		return
	}
	k := key(machine, main)
	e, err := h.repo(machine, main)
	if err != nil {
		writeErr(w, err)
		return
	}
	p, err := h.parts.get(k, func() (overview.Parts, error) { return h.src.Parts(machine, main) })
	if err != nil {
		writeErr(w, err)
		return
	}
	l, _ := h.live.get(k, func() (status.Repo, error) { return h.src.Live(machine, main), nil })
	// the store's part comes from the read of the view (p is this request's copy)
	p.Capabilities, p.Has = e.caps, e.has
	b, err := json.Marshal(overview.Build(e.view, p, l))
	if err != nil {
		writeErr(w, err)
		return
	}
	write(w, b)
}

func (h *handler) serveDoc(w http.ResponseWriter, r *http.Request) {
	machine, path, ok := params(w, r)
	if !ok {
		return
	}
	file := filepath.ToSlash(r.URL.Query().Get("file"))
	if !strings.HasSuffix(file, ".md") || strings.HasPrefix(file, "/") || filepath.IsAbs(file) ||
		strings.Contains(file, `\`) || (len(file) >= 2 && file[1] == ':') || file == ".." ||
		strings.HasPrefix(file, "../") || strings.Contains(file, "/../") || strings.HasSuffix(file, "/..") {
		http.Error(w, "missing or invalid parameter: file", http.StatusBadRequest)
		return
	}
	d, err := h.src.Doc(machine, path, file)
	if err != nil {
		writeErr(w, err)
		return
	}
	if d.Hunks == nil {
		d.Hunks = []gitrepo.Hunk{}
	}
	b, err := json.Marshal(d)
	if err != nil {
		writeErr(w, err)
		return
	}
	write(w, b)
}
