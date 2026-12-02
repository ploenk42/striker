// Package bridge serves the repo, space, doc and overview endpoints of the
// LCARS Bridge.
package bridge

import (
	"errors"
	"fmt"
	"io/fs"
	"strings"
	"sync"
	"time"

	"github.com/ploenk42/striker/striker/internal/gitrepo"
	"github.com/ploenk42/striker/striker/internal/hc"
	"github.com/ploenk42/striker/striker/internal/issues"
	"github.com/ploenk42/striker/striker/internal/openspec"
	"github.com/ploenk42/striker/striker/internal/overview"
	"github.com/ploenk42/striker/striker/internal/repoview"
	"github.com/ploenk42/striker/striker/internal/status"
)

const (
	repoTTL  = 60 * time.Second
	spaceTTL = 10 * time.Second
	// staleMax is how old a repo view or the repo parts may be and still
	// answer while they are read anew; older ones are read first.
	staleMax = 3 * repoTTL
	// errTTL is how long a failed read of a repo answers for itself.
	errTTL = 5 * time.Second
)

// Doc is a file of the working tree with its HEAD version and the hunks
// between them.
type Doc struct {
	Text  string         `json:"text"`
	Base  string         `json:"base"`
	Hunks []gitrepo.Hunk `json:"hunks"`
}

// RepoRead is what one read of a repo gives: the view and, from the same
// read of the OpenSpec store on the default branch, what /overview lists of
// it (HasStore: openspec/ exists there).
type RepoRead struct {
	View         repoview.View
	Capabilities []openspec.Capability
	HasStore     bool
}

// Source reads repo state for the handlers. Place checks that path is the
// top of a worktree and names the repo's main checkout, by which everything
// that is the same for all worktrees of a repo is read and kept: Repo, Parts
// (what /overview needs beyond the repo view: the context and the REGISTER)
// and Live (the repo's lead and coordinators). Branch is the branch checked
// out in the worktree at path ("" for a detached or unknown worktree).
type Source interface {
	Place(machine, path string) (main string, err error)
	Repo(machine, main string) (RepoRead, error)
	Branch(machine, path string) (string, error)
	Doc(machine, path, rel string) (Doc, error)
	Parts(machine, main string) (overview.Parts, error)
	Live(machine, main string) status.Repo
}

type real struct {
	h  hc.Client
	gh issues.GH
	// runner overrides how git is reached (tests); nil: locally or through hc.
	runner func(machine string) gitrepo.Runner
	// extra gives the repo's fleet name, coordinator status reader and lead
	// liveness for one request (nil: none).
	extra func(machine, path string) repoview.Extra
	// live gives the repo's lead, its status file and the coordinators
	// (nil: none).
	live func(machine, path string) status.Repo
	// memo keeps the answers that hold for a while (nil: every call asks git).
	memo *memo
}

// NewSource reads from git (locally or through hc) and GitHub; extra and
// live (either may be nil) add what fleet.json, hc labels and the status
// files know about the repo.
func NewSource(h hc.Client, gh issues.GH, extra func(machine, path string) repoview.Extra,
	live func(machine, path string) status.Repo) Source {
	return real{h: h, gh: gh, extra: extra, live: live, memo: newMemo(time.Now)}
}

// memo keeps for memoTTL what hardly changes about a worktree and costs a git
// call each time (through hc on another machine): that a path is a worktree's
// top, where its main checkout is, and that a file is tracked. The Bridge asks
// /space, /overview and /doc every 10 s; without the memo each ask repeats
// these checks. Only positive answers are kept, so a repaired repo or a newly
// tracked file shows at the next ask.
type memo struct {
	now func() time.Time
	mu  sync.Mutex
	m   map[string]memoEntry
}

type memoEntry struct {
	at time.Time
	v  string
}

const (
	memoTTL = repoTTL
	memoMax = 1024 // entries; beyond it the out-of-date ones are dropped
)

func newMemo(now func() time.Time) *memo { return &memo{now: now, m: map[string]memoEntry{}} }

func memoKey(parts ...string) string { return strings.Join(parts, "\x00") }

func (m *memo) get(k string) (string, bool) {
	if m == nil {
		return "", false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	e, ok := m.m[k]
	if !ok || m.now().Sub(e.at) >= memoTTL {
		return "", false
	}
	return e.v, true
}

func (m *memo) put(k, v string) {
	if m == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	now := m.now()
	if len(m.m) >= memoMax {
		for old, e := range m.m {
			if now.Sub(e.at) >= memoTTL {
				delete(m.m, old)
			}
		}
	}
	m.m[k] = memoEntry{now, v}
}

func (s real) repo(machine, path string) gitrepo.Repo {
	if s.runner != nil {
		return gitrepo.Repo{R: s.runner(machine), Dir: path}
	}
	return gitrepo.Repo{R: gitrepo.For(hc.Exec{}, machine), Dir: path}
}

// normTop spells a path so that two spellings of one folder are equal:
// forward slashes, no slash at the end, and a path with a drive letter in
// lower case (Windows does not tell `C:\Repo` from `c:/repo`; fleet.json may
// spell a folder differently than git does).
func normTop(p string) string {
	p = strings.TrimRight(strings.ReplaceAll(strings.TrimSpace(p), `\`, "/"), "/")
	if len(p) >= 2 && p[1] == ':' {
		p = strings.ToLower(p)
	}
	return p
}

// dubiousOwnership reports whether git refused a repo because another user
// owns it. Git says so in the language of the machine; the hint under it
// always names the setting safe.directory.
func dubiousOwnership(err error) bool {
	text := err.Error()
	var xe *hc.ExecError
	if errors.As(err, &xe) {
		text += "\n" + xe.Stderr
	}
	return strings.Contains(text, "dubious ownership") || strings.Contains(text, "safe.directory")
}

// checkTop accepts only the top directory of a worktree, so a request cannot
// make striker read an arbitrary directory.
func checkTop(r gitrepo.Repo) error {
	out, err := r.R.Git(r.Dir, "rev-parse", "--show-toplevel")
	if err != nil {
		// a repo owned by another user is a repo: say why git refuses it, not "no repo"
		if dubiousOwnership(err) {
			return fmt.Errorf("git refuses %s: owned by another user (dubious ownership; safe.directory)", r.Dir)
		}
		return fmt.Errorf("%s is not a git worktree", r.Dir)
	}
	if normTop(string(out)) != normTop(r.Dir) {
		return fmt.Errorf("%s is not a worktree top", r.Dir)
	}
	return nil
}

// top is checkTop, asked of git at most once per memoTTL for a path that passed.
func (s real) top(machine string, r gitrepo.Repo) error {
	k := memoKey("top", machine, r.Dir)
	if _, ok := s.memo.get(k); ok {
		return nil
	}
	if err := checkTop(r); err != nil {
		return err
	}
	s.memo.put(k, "")
	return nil
}

// mainPath is the main checkout of the worktree r (its git common dir
// without /.git), so a worktree space finds the repo's fleet entry and lead;
// path itself when that cannot be told.
func mainPath(r gitrepo.Repo) string {
	m, _ := mainPathOf(r)
	return m
}

// mainPathOf is mainPath, with whether git answered (a failed ask is not kept).
func mainPathOf(r gitrepo.Repo) (string, bool) {
	out, err := r.R.Git(r.Dir, "rev-parse", "--path-format=absolute", "--git-common-dir")
	if err != nil {
		return r.Dir, false
	}
	// The path is the last line, and it is absolute. A git older than 2.31 does not know --path-format: it prints
	// the option back and then a path that may be relative; that is no answer to build on.
	ls := strings.Split(strings.TrimSpace(strings.ReplaceAll(string(out), "\r\n", "\n")), "\n")
	common := strings.TrimRight(strings.ReplaceAll(strings.TrimSpace(ls[len(ls)-1]), `\`, "/"), "/")
	if !strings.HasPrefix(common, "/") && !(len(common) >= 3 && common[1] == ':' && common[2] == '/') {
		return r.Dir, true
	}
	if m, ok := strings.CutSuffix(common, "/.git"); ok && m != "" {
		return m, true
	}
	return r.Dir, true
}

// main is mainPath, asked of git at most once per memoTTL, and only where
// that folder is a checkout. A repo kept as a bare .git folder with its
// worktrees beside it has no main checkout: the folder above .git is no
// worktree, and the repo read "by its main checkout" would be refused. Such
// a worktree stands for itself.
func (s real) main(machine string, r gitrepo.Repo) string {
	k := memoKey("main", machine, r.Dir)
	if m, ok := s.memo.get(k); ok {
		return m
	}
	m, ok := mainPathOf(r)
	if ok && normTop(m) != normTop(r.Dir) {
		out, err := r.R.Git(m, "rev-parse", "--show-toplevel")
		switch {
		case err != nil && hc.Unreached(err):
			return r.Dir // git was not reached: no answer to keep
		case err != nil || normTop(string(out)) != normTop(m):
			m = r.Dir
		}
	}
	if ok {
		s.memo.put(k, m)
	}
	return m
}

// plainMode reports whether mode is git's mode of a regular file. Everything
// else is no text to read: a link (120000) would be read as whatever it
// points at, with the person's rights.
func plainMode(mode string) bool { return mode == "100644" || mode == "100755" }

// tracked reports an error unless rel is a tracked, plain file of r, in the
// index and in the working tree, so /doc reads nothing git does not know and
// follows no link. rel is taken as the name it is: as a pattern, `*.md` or
// `:(top)x.md` would pass once they match any tracked file, and the file read
// after that is the one literally so named. Asked of git at most once per
// memoTTL for a file that passed; a file swapped for a link within that time
// is still read until the check is made again.
func (s real) tracked(machine string, r gitrepo.Repo, rel string) error {
	k := memoKey("tracked", machine, r.Dir, rel)
	if _, ok := s.memo.get(k); ok {
		return nil
	}
	out, err := r.R.Git(r.Dir, "--literal-pathspecs", "ls-files", "-s", "-v", "-z", "--error-unmatch", "--", rel)
	if err != nil {
		return fmt.Errorf("%s is not tracked", rel)
	}
	n := 0
	// "<tag> <mode> <object> <stage>\t<path>" each, more than one while a merge is unresolved; with -z the path
	// is not quoted, so it is rel or it is another file (rel named a folder)
	for _, e := range strings.Split(string(out), "\x00") {
		if e == "" {
			continue
		}
		meta, name, ok := strings.Cut(e, "\t")
		f := strings.Fields(meta)
		if !ok || name != rel || len(f) != 4 {
			return fmt.Errorf("%s is not tracked", rel)
		}
		// H is a tracked file, M one of an unresolved merge. S (skip-worktree) and a lower-case tag
		// (assume-unchanged) mark an entry git does not compare with the working tree: the check below would not
		// see a link there.
		if f[0] != "H" && f[0] != "M" {
			return fmt.Errorf("%s is marked for git not to look at (assume-unchanged or skip-worktree)", rel)
		}
		if !plainMode(f[1]) {
			return fmt.Errorf("%s is not a plain file", rel)
		}
		n++
	}
	if n == 0 {
		return fmt.Errorf("%s is not tracked", rel)
	}
	// The index says what was staged; what is read is the working tree. A file replaced there by a link since
	// shows as ":100644 120000 … T". A folder on the way replaced by a link shows the file as gone (new mode
	// 000000), as does a file that is gone: git does not follow the link, the read would. Only the modes are
	// compared (no filter, no diff driver runs for --raw).
	out, err = r.R.Git(r.Dir, "--literal-pathspecs", "diff-files", "--raw", "-z", "--", rel)
	if err != nil {
		return fmt.Errorf("%s: the working tree could not be compared", rel)
	}
	if f := strings.Fields(strings.SplitN(string(out), "\x00", 2)[0]); len(f) >= 2 {
		switch {
		case f[1] == "000000":
			return fmt.Errorf("%s is not in the working tree", rel)
		case !plainMode(f[1]):
			return fmt.Errorf("%s is not a plain file", rel)
		}
	}
	s.memo.put(k, "")
	return nil
}

// Place accepts only the top of a worktree (so a request cannot make striker
// read an arbitrary directory) and returns the repo's main checkout: path
// itself for the main checkout, or when git cannot tell.
func (s real) Place(machine, path string) (string, error) {
	r := s.repo(machine, path)
	if err := s.top(machine, r); err != nil {
		return "", err
	}
	return s.main(machine, r), nil
}

func (s real) Repo(machine, path string) (RepoRead, error) {
	r := s.repo(machine, path)
	if err := s.top(machine, r); err != nil {
		return RepoRead{}, err
	}
	var x repoview.Extra
	if s.extra != nil {
		x = s.extra(machine, s.main(machine, r))
	}
	in, err := repoview.Gather(r, s.h, s.gh, time.Now(), x)
	if err != nil {
		return RepoRead{}, err
	}
	rr := RepoRead{View: repoview.Build(in)}
	if in.OpenSpec != nil {
		rr.HasStore, rr.Capabilities = true, in.OpenSpec.Capabilities
	}
	return rr, nil
}

func (s real) Branch(machine, path string) (string, error) {
	r := s.repo(machine, path)
	if err := s.top(machine, r); err != nil {
		return "", err
	}
	// the worktree says it itself: no list of worktrees to find the path in, which would have to be spelled the
	// same way (drive letter, slashes) as the request
	out, err := r.R.Git(r.Dir, "branch", "--show-current")
	if err != nil {
		return "", err
	}
	b := strings.TrimSpace(string(out))
	if strings.HasPrefix(b, "-") { // no name git would read as an option (gitrepo.okRef)
		return "", nil
	}
	return b, nil
}

func (s real) Doc(machine, path, rel string) (Doc, error) {
	r := s.repo(machine, path)
	if err := s.top(machine, r); err != nil {
		return Doc{}, err
	}
	if err := s.tracked(machine, r, rel); err != nil {
		return Doc{}, err
	}
	text, err := r.ReadWorking(rel)
	if err != nil {
		return Doc{}, err
	}
	d := Doc{Text: string(text), Hunks: []gitrepo.Hunk{}}
	base, err := r.Show("HEAD", rel)
	if err != nil {
		// No HEAD version: a file that is new (all of it is added), unless git lists it in HEAD; then the read
		// failed and the answer says so, instead of marking the whole file as new.
		if in, lerr := r.InHead(rel); lerr != nil || in {
			return Doc{}, err
		}
	} else {
		d.Base = string(base)
	}
	// The two versions are compared here, not by `git diff`: that would start the repo's filters, diff drivers
	// and fsmonitor hook with the person's rights (gitrepo.Diff).
	if hs := gitrepo.Diff(d.Base, d.Text); hs != nil {
		d.Hunks = hs
	}
	return d, nil
}

// Parts reads the context file and docs/REGISTER.md from the working tree of
// the repo's main checkout. The capabilities of the OpenSpec store are not
// read here: the handler has them from the read of the repo view (RepoRead),
// which reads the store anyway.
func (s real) Parts(machine, path string) (overview.Parts, error) {
	r := s.repo(machine, path)
	if err := s.top(machine, r); err != nil {
		return overview.Parts{}, err
	}
	var p overview.Parts
	// Context and REGISTER belong to the repo: read the main checkout's
	// working tree, also from a worktree space.
	m := s.repo(machine, s.main(machine, r))
	p.Context = overview.FindContext(m.ReadWorking)
	// A missing REGISTER is normal; one that exists but cannot be read is
	// named, so its open items are not lost in silence.
	if b, err := m.ReadWorking(overview.RegisterFile); err == nil {
		p.Register = b
	} else if !missing(err) {
		msg, _, _ := strings.Cut(err.Error(), "\n")
		p.Warnings = append(p.Warnings, "REGISTER UNREADABLE: "+msg)
	}
	return p, nil
}

// missing reports whether a read error means the file does not exist: locally
// fs.ErrNotExist, through `hc file read` only the error text says so.
func missing(err error) bool {
	if errors.Is(err, fs.ErrNotExist) {
		return true
	}
	s := strings.ToLower(err.Error())
	// hc file read: {"kind":"NOT_FOUND","message":"no file …"}
	for _, w := range []string{"not_found", "no file", "no such file", "not found", "does not exist"} {
		if strings.Contains(s, w) {
			return true
		}
	}
	return false
}

func (s real) Live(machine, path string) status.Repo {
	if s.live == nil {
		return status.Repo{Coordinators: []status.Coord{}}
	}
	return s.live(machine, s.main(machine, s.repo(machine, path)))
}
