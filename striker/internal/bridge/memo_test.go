package bridge

import (
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/ploenk42/striker/striker/internal/gitrepo"
	"github.com/ploenk42/striker/striker/internal/hc"
	"github.com/ploenk42/striker/striker/internal/repoview"
	"github.com/ploenk42/striker/striker/internal/status"
)

// countGit answers git for a repo whose top is /r and counts the calls by their first two words.
type countGit struct {
	n       map[string]int
	text    string // the working file ("" stands for "text")
	base    string // what `git show HEAD:<file>` prints ("" stands for the working file: nothing changed)
	isNew   bool   // the file is not in HEAD: git show fails and ls-tree lists nothing
	showErr bool   // git show fails although HEAD has the file
	broken  bool   // rev-parse fails: no repo
}

func (g *countGit) working() string {
	if g.text == "" {
		return "text"
	}
	return g.text
}

func (g *countGit) Git(dir string, args ...string) ([]byte, error) {
	k := strings.Join(args, " ")
	word := args[0]
	if len(args) > 1 && !strings.HasPrefix(args[1], "-") {
		word += " " + args[1]
	}
	g.n[word]++
	switch {
	case k == "rev-parse --show-toplevel":
		if g.broken {
			return nil, errors.New("fatal: not a git repository")
		}
		return []byte(dir + "\n"), nil
	case k == "rev-parse --path-format=absolute --git-common-dir":
		return []byte("/main/.git\n"), nil
	case strings.HasPrefix(k, "ls-files -s --error-unmatch"):
		if strings.HasSuffix(k, "untracked.md") {
			return nil, errors.New("pathspec did not match")
		}
		return []byte("100644 0123 0\tx\n"), nil
	case strings.HasPrefix(k, "show HEAD:"):
		if g.isNew || g.showErr {
			return nil, errors.New("fatal: path does not exist in 'HEAD'") // git words this in the machine's language
		}
		if g.base == "" {
			return []byte(g.working()), nil
		}
		return []byte(g.base), nil
	case strings.HasPrefix(k, "ls-tree --name-only HEAD -- "):
		if g.isNew {
			return nil, nil
		}
		return []byte(args[len(args)-1] + "\n"), nil
	case k == "branch --show-current":
		return []byte("main\n"), nil
	}
	return nil, errors.New("fake git: " + k)
}

func (g *countGit) Read(path string) ([]byte, error) { return []byte(g.working()), nil }

func memoSrc(g *countGit, now *time.Time) real {
	return real{h: hc.Client{}, runner: func(string) gitrepo.Runner { return g },
		memo: newMemo(func() time.Time { return *now })}
}

func TestDocAsksGitOncePerMemoTTL(t *testing.T) {
	g := &countGit{n: map[string]int{}}
	now := time.Unix(1000, 0)
	s := memoSrc(g, &now)
	for i := 0; i < 3; i++ {
		d, err := s.Doc("remote1", "/r", "docs/a.md")
		if err != nil || d.Text != "text" || d.Base != "text" || len(d.Hunks) != 0 || d.Hunks == nil {
			t.Fatalf("doc %d: %+v %v", i, d, err)
		}
	}
	// the guard and the tracked check once; the HEAD version every time, which is the one git call a read costs
	want := map[string]int{"rev-parse": 1, "ls-files": 1, "show HEAD:docs/a.md": 3}
	for k, n := range want {
		if g.n[k] != n {
			t.Errorf("%s: %d calls, want %d (all: %v)", k, g.n[k], n, g.n)
		}
	}
	// never `git diff`: it starts the programs a repo's config and attributes name (gitrepo.Diff compares instead)
	if g.n["diff"] != 0 || g.n["ls-tree"] != 0 {
		t.Errorf("calls for a clean file: %v", g.n)
	}
	// another file has its own tracked check; an untracked one is refused and not remembered
	if _, err := s.Doc("remote1", "/r", "docs/untracked.md"); err == nil || !strings.Contains(err.Error(), "not tracked") {
		t.Fatalf("untracked: %v", err)
	}
	if _, err := s.Doc("remote1", "/r", "docs/untracked.md"); err == nil {
		t.Fatal("untracked accepted the second time")
	}
	if g.n["ls-files"] != 3 || g.n["rev-parse"] != 1 {
		t.Errorf("after untracked: %v", g.n)
	}
	// out of date: asked again
	now = now.Add(memoTTL)
	if _, err := s.Doc("remote1", "/r", "docs/a.md"); err != nil {
		t.Fatal(err)
	}
	if g.n["rev-parse"] != 2 || g.n["ls-files"] != 4 {
		t.Errorf("after ttl: %v", g.n)
	}
}

// A changed file: the hunks are what differs between the HEAD version and the working file, numbered as git does.
func TestDocWithChanges(t *testing.T) {
	g := &countGit{n: map[string]int{}, base: "# T\nold\nkeep\n", text: "# T\r\nnew\r\nmore\r\nkeep\r\n"}
	now := time.Unix(1000, 0)
	d, err := memoSrc(g, &now).Doc("", "/r", "docs/a.md")
	if err != nil {
		t.Fatal(err)
	}
	want := gitrepo.Hunk{OldStart: 2, OldLines: 1, NewStart: 2, NewLines: 2, Removed: []string{"old"}, Added: []string{"new", "more"}}
	if d.Base != g.base || len(d.Hunks) != 1 || !reflect.DeepEqual(d.Hunks[0], want) {
		t.Fatalf("doc = %+v", d)
	}
	if g.n["show HEAD:docs/a.md"] != 1 || g.n["diff"] != 0 {
		t.Errorf("calls = %v", g.n)
	}
}

// A file HEAD does not have is new: no base, all of it added. A HEAD version that cannot be read is an error,
// not a file that looks new.
func TestDocNewFileAndUnreadableHead(t *testing.T) {
	now := time.Unix(1000, 0)
	g := &countGit{n: map[string]int{}, isNew: true, text: "a\nb\n"}
	d, err := memoSrc(g, &now).Doc("", "/r", "docs/a.md")
	if err != nil {
		t.Fatal(err)
	}
	want := gitrepo.Hunk{OldStart: 0, OldLines: 0, NewStart: 1, NewLines: 2, Added: []string{"a", "b"}}
	if d.Base != "" || len(d.Hunks) != 1 || !reflect.DeepEqual(d.Hunks[0], want) || g.n["ls-tree"] != 1 {
		t.Fatalf("new file: %+v calls %v", d, g.n)
	}
	g = &countGit{n: map[string]int{}, showErr: true}
	if _, err := memoSrc(g, &now).Doc("", "/r", "docs/a.md"); err == nil {
		t.Fatal("an unreadable HEAD version was taken for a new file")
	}
}

func TestGuardFailureIsNotRemembered(t *testing.T) {
	g := &countGit{n: map[string]int{}, broken: true}
	now := time.Unix(1000, 0)
	s := memoSrc(g, &now)
	if _, err := s.Branch("", "/r"); err == nil || !strings.Contains(err.Error(), "not a git worktree") {
		t.Fatalf("broken repo: %v", err)
	}
	g.broken = false
	if _, err := s.Doc("", "/r", "docs/a.md"); err != nil {
		t.Fatalf("repaired repo: %v", err)
	}
	// the memo is per machine: the same path elsewhere is asked on its own
	if _, err := s.Doc("remote1", "/r", "docs/a.md"); err != nil {
		t.Fatal(err)
	}
	if g.n["rev-parse"] != 3 {
		t.Errorf("rev-parse calls = %d, want 3", g.n["rev-parse"])
	}
}

func TestMainPathAskedOnce(t *testing.T) {
	g := &countGit{n: map[string]int{}}
	now := time.Unix(1000, 0)
	s := memoSrc(g, &now)
	var got []string
	s.live = func(machine, path string) status.Repo {
		got = append(got, path)
		return status.Repo{}
	}
	s.extra = func(machine, path string) repoview.Extra {
		got = append(got, path)
		return repoview.Extra{}
	}
	s.Live("", "/r")
	s.Live("", "/r")
	if len(got) != 2 || got[0] != "/main" || got[1] != "/main" {
		t.Fatalf("live paths = %v", got)
	}
	if g.n["rev-parse"] != 1 {
		t.Errorf("git-common-dir asked %d times, want 1", g.n["rev-parse"])
	}
	// without a memo every call asks, as before
	g2 := &countGit{n: map[string]int{}}
	plain := real{h: hc.Client{}, runner: func(string) gitrepo.Runner { return g2 }, live: s.live}
	plain.Live("", "/r")
	plain.Live("", "/r")
	if g2.n["rev-parse"] != 2 {
		t.Errorf("no memo: %d calls, want 2", g2.n["rev-parse"])
	}
}
