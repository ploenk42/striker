// Package gitrepo reads git state of a repo, locally or on a remote machine via hc.
package gitrepo

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/ploenk42/striker/striker/internal/hc"
)

// Runner runs git in a directory and reads files.
type Runner interface {
	Git(dir string, args ...string) ([]byte, error)
	Read(path string) ([]byte, error)
}

// safe goes in front of every git call. Striker runs git as the person, also
// inside repos whose .git an agent can write, and git starts the programs a
// repo's config names: a pager when it believes it writes to a terminal, an
// fsmonitor hook whenever the index is read, gpg for `git log` under
// log.showSignature. All three are switched off for the call (the command
// line wins over the repo's config). core.quotePath=false makes listings give
// file names with letters beyond ASCII as they are. Striker does not run
// `git diff` at all: it would start a repo's filters and diff drivers (see
// Diff).
var safe = []string{"--no-pager", "-c", "core.fsmonitor=false", "-c", "log.showSignature=false", "-c", "core.quotePath=false"}

// Local runs git on this machine.
type Local struct{}

func (Local) Git(dir string, args ...string) ([]byte, error) {
	a := append(append([]string{}, safe...), "-C", dir)
	return hc.Exec{Bin: "git"}.Run(append(a, args...)...)
}

func (Local) Read(path string) ([]byte, error) { return os.ReadFile(path) }

// Remote runs git on another machine through hc.
type Remote struct {
	HC      hc.Runner
	Machine string
}

func (r Remote) Git(dir string, args ...string) ([]byte, error) {
	return r.HC.Run(append(remoteArgv(r.Machine, dir), args...)...)
}

func remoteArgv(machine, dir string) []string {
	return append([]string{"exec", "--on", machine, "--cwd", dir, "git"}, safe...)
}

func (r Remote) Read(path string) ([]byte, error) {
	return r.HC.Run("file", "read", "--on", r.Machine, path)
}

// RemoteGit is how a git call on another machine starts as an hc command line,
// up to git's own arguments ("exec --on <machine> --cwd <dir> git <safe…> ").
// Tests that fake hc key their answers on it.
func RemoteGit(machine, dir string) string {
	return strings.Join(remoteArgv(machine, dir), " ") + " "
}

// For picks Local for an empty machine, else Remote.
func For(h hc.Runner, machine string) Runner {
	if machine == "" || machine == "local" {
		return Local{}
	}
	return Remote{HC: h, Machine: machine}
}

type Commit struct {
	SHA     string   `json:"sha"`
	Parents []string `json:"parents"`
	Subject string   `json:"subject"`
	Refs    []int    `json:"refs"`
	Fixes   []int    `json:"fixes"`
}

type Worktree struct {
	Path   string `json:"path"`
	Branch string `json:"branch"`
}

type Hunk struct {
	OldStart int      `json:"old_start"`
	OldLines int      `json:"old_lines"`
	NewStart int      `json:"new_start"`
	NewLines int      `json:"new_lines"`
	Removed  []string `json:"removed"`
	Added    []string `json:"added"`
}

// Repo is one repository directory reached through a Runner.
type Repo struct {
	R   Runner
	Dir string
}

var (
	refsRe  = regexp.MustCompile(`(?i)\brefs\s+#(\d+)`)
	fixesRe = regexp.MustCompile(`(?i)\bfixes\s+#(\d+)`)
)

func (r Repo) git(args ...string) ([]byte, error) { return r.R.Git(r.Dir, args...) }

func nonEmptyLines(b []byte) []string {
	var out []string
	for _, l := range strings.Split(string(b), "\n") {
		if l = strings.TrimSpace(l); l != "" {
			out = append(out, l)
		}
	}
	return out
}

// DefaultBranch is origin's HEAD branch; without origin a local "main", else a local "master", else the branch
// of the main worktree (asked in a linked worktree, HEAD is that worktree's own branch), else the checked-out
// branch, else "main".
func (r Repo) DefaultBranch() string {
	out, err := r.git("symbolic-ref", "--short", "refs/remotes/origin/HEAD")
	if b := strings.TrimPrefix(strings.TrimSpace(string(out)), "origin/"); err == nil && okRef(b) {
		return b
	}
	for _, b := range []string{"main", "master"} {
		if _, err := r.git("rev-parse", "--verify", "--quiet", "refs/heads/"+b); err == nil {
			return b
		}
	}
	// git lists the main worktree first
	if wts, err := r.Worktrees(); err == nil && len(wts) > 0 && wts[0].Branch != "" {
		return wts[0].Branch
	}
	if out, err := r.git("symbolic-ref", "--short", "HEAD"); err == nil && okRef(strings.TrimSpace(string(out))) {
		return strings.TrimSpace(string(out))
	}
	return "main"
}

// okRef reports whether a branch name may be handed to git as an argument:
// not empty, and not starting with "-", which git would read as an option
// (`git log --output=<file>` writes a file). `git branch` refuses such a name,
// but whoever can write into .git can make the ref. Striker leaves such
// branches out, so none reaches a command line.
func okRef(name string) bool {
	return name != "" && !strings.HasPrefix(name, "-")
}

func numbers(re *regexp.Regexp, s string) []int {
	var out []int
	for _, m := range re.FindAllStringSubmatch(s, -1) {
		n, _ := strconv.Atoi(m[1])
		out = append(out, n)
	}
	return out
}

// Log returns up to n commits reachable from ref, newest first.
func (r Repo) Log(ref string, n int) ([]Commit, error) {
	out, err := r.git("log", "--format=%H%x1f%P%x1f%s%x1f%b%x1e", "-n", strconv.Itoa(n), ref)
	if err != nil {
		return nil, err
	}
	var cs []Commit
	for _, rec := range strings.Split(string(out), "\x1e") {
		rec = strings.TrimLeft(rec, "\r\n")
		if strings.TrimSpace(rec) == "" {
			continue
		}
		f := strings.SplitN(rec, "\x1f", 4)
		for len(f) < 4 {
			f = append(f, "")
		}
		text := f[2] + "\n" + f[3]
		cs = append(cs, Commit{
			SHA:     f[0],
			Parents: strings.Fields(f[1]),
			Subject: f[2],
			Refs:    numbers(refsRe, text),
			Fixes:   numbers(fixesRe, text),
		})
	}
	return cs, nil
}

// Worktrees parses `git worktree list --porcelain`.
func (r Repo) Worktrees() ([]Worktree, error) {
	out, err := r.git("worktree", "list", "--porcelain")
	if err != nil {
		return nil, err
	}
	var ws []Worktree
	for _, l := range strings.Split(strings.ReplaceAll(string(out), "\r\n", "\n"), "\n") {
		switch {
		case strings.HasPrefix(l, "worktree "):
			ws = append(ws, Worktree{Path: l[len("worktree "):]})
		case strings.HasPrefix(l, "branch ") && len(ws) > 0:
			// a name git would read as an option counts as no branch (okRef)
			if b := strings.TrimPrefix(l[len("branch "):], "refs/heads/"); okRef(b) {
				ws[len(ws)-1].Branch = b
			}
		}
	}
	return ws, nil
}

// Branches lists local branches and origin/* remote branches (no origin/HEAD).
func (r Repo) Branches() ([]string, error) {
	out, err := r.git("for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes/origin")
	if err != nil {
		return nil, err
	}
	var bs []string
	for _, l := range nonEmptyLines(out) {
		if l == "origin/HEAD" || l == "origin" || !okRef(l) || !okRef(strings.TrimPrefix(l, "origin/")) {
			continue
		}
		bs = append(bs, l)
	}
	return bs, nil
}

// MergeCommit is the oldest merge on the path from branch into `into`, or "".
func (r Repo) MergeCommit(branch, into string) string {
	out, err := r.git("rev-list", "--merges", "--ancestry-path", branch+".."+into)
	if err != nil {
		return ""
	}
	ls := nonEmptyLines(out)
	if len(ls) == 0 {
		return ""
	}
	return ls[len(ls)-1]
}

// ListFiles lists the entries of dir at ref (paths as git prints them).
func (r Repo) ListFiles(ref, dir string) ([]string, error) {
	out, err := r.git("ls-tree", "--name-only", ref, strings.TrimSuffix(dir, "/")+"/")
	if err != nil {
		return nil, err
	}
	return nonEmptyLines(out), nil
}

// Show returns the content of path at ref.
func (r Repo) Show(ref, path string) ([]byte, error) { return r.git("show", ref+":"+path) }

// showChunk is how many files one git show reads (keeps the command line short).
var showChunk = 100

// ShowAll returns the contents of paths at ref with two git calls per showChunk files (ls-tree for the blob
// sizes, one git show for all of them, split by size) instead of one git show per file: each git process costs
// about 150 ms on Windows. Paths that are no blob at ref are left out. An error means nothing usable was read;
// callers then fall back to Show.
func (r Repo) ShowAll(ref string, paths []string) (map[string][]byte, error) {
	got := map[string][]byte{}
	for len(paths) > 0 {
		n := min(len(paths), showChunk)
		if err := r.showSome(ref, paths[:n], got); err != nil {
			return nil, err
		}
		paths = paths[n:]
	}
	return got, nil
}

func (r Repo) showSome(ref string, paths []string, got map[string][]byte) error {
	out, err := r.git(append([]string{"ls-tree", "-r", "-l", "-z", ref, "--"}, paths...)...)
	if err != nil {
		return err
	}
	size := map[string]int{}
	blob := map[string]string{}
	for _, e := range strings.Split(string(out), "\x00") {
		meta, p, ok := strings.Cut(e, "\t")
		f := strings.Fields(meta)
		if !ok || len(f) != 4 || f[1] != "blob" {
			continue
		}
		if n, err := strconv.Atoi(f[3]); err == nil && n >= 0 {
			size[p], blob[p] = n, f[2]
		}
	}
	// The blobs are shown by the ids the listing gave, so sizes and contents are of the same objects also when the
	// ref moves between the two calls.
	args := []string{"show", "--no-textconv"}
	var want []string
	total := 0
	for _, p := range paths {
		if n, ok := size[p]; ok {
			want = append(want, p)
			args = append(args, blob[p])
			total += n
		}
	}
	if len(want) == 0 {
		return nil
	}
	out, err = r.git(args...)
	if err != nil {
		return err
	}
	if len(out) != total {
		return fmt.Errorf("git show %s: %d bytes for %d files, want %d", ref, len(out), len(want), total)
	}
	at := 0
	for _, p := range want {
		got[p] = out[at : at+size[p] : at+size[p]]
		at += size[p]
	}
	return nil
}

// ReadWorking reads a file of the working tree.
func (r Repo) ReadWorking(rel string) ([]byte, error) {
	return r.R.Read(filepath.ToSlash(filepath.Join(r.Dir, rel)))
}

// InHead reports whether rel is a file of the HEAD commit. The answer comes
// from what git lists, not from an error text, which git words in the
// machine's language.
func (r Repo) InHead(rel string) (bool, error) {
	out, err := r.git("ls-tree", "--name-only", "HEAD", "--", rel)
	if err != nil {
		return false, err
	}
	return strings.TrimSpace(string(out)) != "", nil
}
