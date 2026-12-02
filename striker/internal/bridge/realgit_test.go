package bridge

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// fixtureGit runs real git in dir to build a test repo.
func fixtureGit(t *testing.T, dir string, args ...string) {
	t.Helper()
	a := append([]string{"-C", dir, "-c", "core.autocrlf=false", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"}, args...)
	if out, err := exec.Command("git", a...).CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v %s", args, err, out)
	}
}

// fixtureFile writes a file of a test repo, with its folders.
func fixtureFile(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

// The tracked check asks real git for a name, not for a pattern: what git would match as a pathspec (a
// wildcard, pathspec magic, a folder) is no tracked file of that name, and the file read after the check is the
// one literally so named.
func TestTrackedTakesTheNameLiterally(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("no git")
	}
	dir := t.TempDir()
	fixtureGit(t, dir, "init", "-q", "-b", "main")
	fixtureFile(t, filepath.Join(dir, "docs", "a.md"), "# A\n")
	fixtureFile(t, filepath.Join(dir, "docs", "b c.md"), "# B\n")
	fixtureFile(t, filepath.Join(dir, "untracked.md"), "# U\n")
	fixtureGit(t, dir, "add", "docs")
	fixtureGit(t, dir, "commit", "-q", "-m", "x")
	s := real{}
	r := s.repo("", dir)
	for _, rel := range []string{"docs/a.md", "docs/b c.md"} {
		if err := s.tracked("", r, rel); err != nil {
			t.Errorf("tracked(%q) = %v", rel, err)
		}
	}
	for _, rel := range []string{"untracked.md", "nope.md", "*.md", "docs/?.md", "d*/a.md", "docs/*.md", ":(top)docs/a.md",
		":(icase)DOCS/A.MD", ":!nothing.md", ":/docs/a.md", "docs", "docs/"} {
		if err := s.tracked("", r, rel); err == nil {
			t.Errorf("tracked(%q) passed", rel)
		}
	}

	// a file changed in the working tree is still that file
	fixtureFile(t, filepath.Join(dir, "docs", "a.md"), "# A\n\nmore\n")
	if err := s.tracked("", r, "docs/a.md"); err != nil {
		t.Errorf("a changed file: %v", err)
	}
	// replaced by a link since it was committed: what would be read is whatever the link points at
	link := filepath.Join(dir, "docs", "a.md")
	if err := os.Remove(link); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(dir, "untracked.md"), link); err != nil {
		t.Skipf("no symlinks here: %v", err)
	}
	// whatever core.symlinks says (off by default on Windows): git still tells that the file is one no longer
	for _, keeps := range []string{"false", "true"} {
		fixtureGit(t, dir, "config", "core.symlinks", keeps)
		if err := s.tracked("", r, "docs/a.md"); err == nil {
			t.Errorf("core.symlinks=%s: a working file replaced by a link passed", keeps)
		}
	}
}

// A repo kept as a bare .git folder with its worktrees beside it: the folder above .git is no checkout, so a
// worktree of it is its own place and its repo can be read.
func TestPlaceInABareRepoWithWorktrees(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("no git")
	}
	base := t.TempDir()
	src := filepath.Join(base, "src")
	if err := os.MkdirAll(src, 0o755); err != nil {
		t.Fatal(err)
	}
	fixtureGit(t, src, "init", "-q", "-b", "main")
	fixtureFile(t, filepath.Join(src, "README.md"), "# R\n")
	fixtureGit(t, src, "add", "-A")
	fixtureGit(t, src, "commit", "-q", "-m", "x")
	proj := filepath.Join(base, "proj")
	if err := os.MkdirAll(proj, 0o755); err != nil {
		t.Fatal(err)
	}
	fixtureGit(t, base, "clone", "-q", "--bare", src, filepath.Join(proj, ".git"))
	fixtureGit(t, filepath.Join(proj, ".git"), "worktree", "add", "-q", filepath.Join(proj, "wt"), "main")
	wt := filepath.ToSlash(filepath.Join(proj, "wt"))
	s := real{}
	main, err := s.Place("", wt)
	if err != nil {
		t.Fatal(err)
	}
	if normTop(main) != normTop(wt) {
		t.Errorf("Place(%s) = %q: the folder above a bare .git is no main checkout", wt, main)
	}
	if err := checkTop(s.repo("", main)); err != nil {
		t.Errorf("the place Place gave is refused as a repo: %v", err)
	}

	// an ordinary repo with a worktree: the main checkout is the place of both
	wt2 := filepath.ToSlash(filepath.Join(base, "src-wt"))
	fixtureGit(t, src, "worktree", "add", "-q", "-b", "side", wt2)
	for _, p := range []string{filepath.ToSlash(src), wt2} {
		if main, err := s.Place("", p); err != nil || normTop(main) != normTop(filepath.ToSlash(src)) {
			t.Errorf("Place(%s) = %q, %v; want %s", p, main, err, filepath.ToSlash(src))
		}
	}
}
