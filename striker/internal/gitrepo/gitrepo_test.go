package gitrepo

import (
	"errors"
	"reflect"
	"strings"
	"testing"
)

type fakeGit struct {
	out   map[string]string // joined args -> stdout
	calls []string
}

func (f *fakeGit) Git(dir string, args ...string) ([]byte, error) {
	k := strings.Join(args, " ")
	f.calls = append(f.calls, k)
	return []byte(f.out[k]), nil
}

func (f *fakeGit) Read(path string) ([]byte, error) { return nil, nil }

func TestLogParsesRefs(t *testing.T) {
	g := &fakeGit{out: map[string]string{}}
	g.out["log --format=%H%x1f%P%x1f%s%x1f%b%x1e -n 5 main"] =
		"abc\x1fp1 p2\x1fsubject\x1fRefs #42\nFixes #43\n\x1e\ndef\x1f\x1fother\x1f\x1e"
	cs, err := Repo{R: g, Dir: "/r"}.Log("main", 5)
	if err != nil {
		t.Fatal(err)
	}
	if len(cs) != 2 {
		t.Fatalf("commits = %d", len(cs))
	}
	c := cs[0]
	if c.SHA != "abc" || !reflect.DeepEqual(c.Parents, []string{"p1", "p2"}) || c.Subject != "subject" {
		t.Fatalf("commit = %+v", c)
	}
	if !reflect.DeepEqual(c.Refs, []int{42}) || !reflect.DeepEqual(c.Fixes, []int{43}) {
		t.Fatalf("refs/fixes = %v %v", c.Refs, c.Fixes)
	}
	if len(cs[1].Parents) != 0 {
		t.Fatalf("parents = %v", cs[1].Parents)
	}
}

func TestWorktreesPorcelain(t *testing.T) {
	g := &fakeGit{out: map[string]string{
		"worktree list --porcelain": "worktree /r\nHEAD aaa\nbranch refs/heads/main\n\nworktree /r-go\nHEAD bbb\nbranch refs/heads/striker-go\n",
	}}
	ws, err := Repo{R: g, Dir: "/r"}.Worktrees()
	if err != nil {
		t.Fatal(err)
	}
	if len(ws) != 2 || ws[1].Path != "/r-go" || ws[1].Branch != "striker-go" || ws[0].Branch != "main" {
		t.Fatalf("worktrees = %+v", ws)
	}
}

type fakeHC struct{ args []string }

func (f *fakeHC) Run(args ...string) ([]byte, error) {
	f.args = args
	return []byte("ok"), nil
}

func TestRemoteRunsThroughHC(t *testing.T) {
	h := &fakeHC{}
	if _, err := (Remote{HC: h, Machine: "remote1"}).Git("/root/x", "status"); err != nil {
		t.Fatal(err)
	}
	// every git call carries the settings that keep a repo's config from starting programs (safe)
	want := []string{"exec", "--on", "remote1", "--cwd", "/root/x", "git", "--no-pager",
		"-c", "core.fsmonitor=false", "-c", "log.showSignature=false", "-c", "core.quotePath=false", "status"}
	if !reflect.DeepEqual(h.args, want) {
		t.Fatalf("args = %v", h.args)
	}
	if _, err := (Remote{HC: h, Machine: "remote1"}).Read("/root/x/f"); err != nil {
		t.Fatal(err)
	}
	want = []string{"file", "read", "--on", "remote1", "/root/x/f"}
	if !reflect.DeepEqual(h.args, want) {
		t.Fatalf("args = %v", h.args)
	}
}

func TestForLocalAndRemote(t *testing.T) {
	h := &fakeHC{}
	for _, m := range []string{"", "local"} {
		if _, ok := For(h, m).(Local); !ok {
			t.Fatalf("For(%q) is not Local", m)
		}
	}
	if r, ok := For(h, "remote1").(Remote); !ok || r.Machine != "remote1" {
		t.Fatalf("For(remote1) = %#v", For(h, "remote1"))
	}
}

// A branch whose name git would read as an option never reaches a command line: it is no branch for Striker.
func TestRefsThatLookLikeOptions(t *testing.T) {
	g := &fakeGit{out: map[string]string{
		"symbolic-ref --short refs/remotes/origin/HEAD":                         "origin/--output=notes.md\n",
		"for-each-ref --format=%(refname:short) refs/heads refs/remotes/origin": "main\n--output=x\n-n\norigin/-x\norigin/ok\n",
		"worktree list --porcelain":                                             "worktree /r\nbranch refs/heads/main\n\nworktree /w\nbranch refs/heads/--upload-pack=x\n",
	}}
	r := Repo{R: g, Dir: "/r"}
	if b := r.DefaultBranch(); b != "main" {
		t.Fatalf("default = %q, want main", b)
	}
	if bs, _ := r.Branches(); !reflect.DeepEqual(bs, []string{"main", "origin/ok"}) {
		t.Fatalf("branches = %v", bs)
	}
	ws, _ := r.Worktrees()
	if len(ws) != 2 || ws[0].Branch != "main" || ws[1].Branch != "" {
		t.Fatalf("worktrees = %+v", ws)
	}
	for _, c := range g.calls {
		for _, a := range strings.Fields(c)[1:] {
			if strings.HasPrefix(a, "--output") || strings.HasPrefix(a, "--upload-pack") {
				t.Fatalf("an option from a branch name reached git: %q", c)
			}
		}
	}
}

func TestInHead(t *testing.T) {
	g := &fakeGit{out: map[string]string{"ls-tree --name-only HEAD -- a.md": "a.md\n"}}
	r := Repo{R: g, Dir: "/r"}
	if in, err := r.InHead("a.md"); err != nil || !in {
		t.Fatalf("a.md: %v %v", in, err)
	}
	if in, err := r.InHead("new.md"); err != nil || in { // the fake answers nothing: not in HEAD
		t.Fatalf("new.md: %v %v", in, err)
	}
}

func TestDefaultBranchAndBranches(t *testing.T) {
	g := &fakeGit{out: map[string]string{
		"symbolic-ref --short refs/remotes/origin/HEAD":                         "origin/trunk\n",
		"for-each-ref --format=%(refname:short) refs/heads refs/remotes/origin": "main\norigin\norigin/HEAD\norigin/x\n",
	}}
	r := Repo{R: g, Dir: "/r"}
	if b := r.DefaultBranch(); b != "trunk" {
		t.Fatalf("default = %q", b)
	}
	bs, _ := r.Branches()
	if !reflect.DeepEqual(bs, []string{"main", "origin/x"}) {
		t.Fatalf("branches = %v", bs)
	}
	if b := (Repo{R: &fakeGit{out: map[string]string{}}}).DefaultBranch(); b != "main" {
		t.Fatalf("fallback = %q", b)
	}
}

// strictGit answers only the calls it knows; any other call fails like git does.
type strictGit map[string]string

func (g strictGit) Git(dir string, args ...string) ([]byte, error) {
	if out, ok := g[strings.Join(args, " ")]; ok {
		return []byte(out), nil
	}
	return nil, errors.New("exit status 128")
}

func (g strictGit) Read(string) ([]byte, error) { return nil, nil }

func TestDefaultBranchWithoutOrigin(t *testing.T) {
	cases := []struct {
		g    strictGit
		want string
	}{
		{strictGit{"rev-parse --verify --quiet refs/heads/main": "a\n", "rev-parse --verify --quiet refs/heads/master": "b\n"}, "main"},
		{strictGit{"rev-parse --verify --quiet refs/heads/master": "b\n"}, "master"},
		{strictGit{"symbolic-ref --short HEAD": "trunk\n"}, "trunk"},
		// asked in a linked worktree: the main worktree's branch (listed first), not this worktree's own
		{strictGit{"symbolic-ref --short HEAD": "feature-x\n",
			"worktree list --porcelain": "worktree /r\nHEAD aaa\nbranch refs/heads/trunk\n\nworktree /r-x\nHEAD bbb\nbranch refs/heads/feature-x\n"}, "trunk"},
		// a detached main worktree names no branch: this worktree's own
		{strictGit{"symbolic-ref --short HEAD": "feature-x\n", "worktree list --porcelain": "worktree /r\nHEAD aaa\ndetached\n"}, "feature-x"},
		{strictGit{}, "main"},
	}
	for i, c := range cases {
		if b := (Repo{R: c.g, Dir: "/r"}).DefaultBranch(); b != c.want {
			t.Fatalf("case %d: default = %q, want %q", i, b, c.want)
		}
	}
}

func TestMergeCommitOldest(t *testing.T) {
	g := &fakeGit{out: map[string]string{
		"rev-list --merges --ancestry-path b..main": "new\nold\n",
	}}
	if m := (Repo{R: g}).MergeCommit("b", "main"); m != "old" {
		t.Fatalf("merge = %q", m)
	}
	if m := (Repo{R: &fakeGit{out: map[string]string{}}}).MergeCommit("b", "main"); m != "" {
		t.Fatalf("merge = %q", m)
	}
}
