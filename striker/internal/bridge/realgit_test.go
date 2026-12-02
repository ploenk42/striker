package bridge

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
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

// linkRepo is a repo with docs/a.md committed, and a file of the same name outside it that /doc must never give
// out.
func linkRepo(t *testing.T) (dir, elsewhere string) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("no git")
	}
	base := t.TempDir()
	dir, elsewhere = filepath.Join(base, "repo"), filepath.Join(base, "elsewhere")
	fixtureFile(t, filepath.Join(dir, "docs", "a.md"), "# A\n")
	fixtureFile(t, filepath.Join(elsewhere, "a.md"), "NOT OF THIS REPO\n")
	fixtureGit(t, dir, "init", "-q", "-b", "main")
	fixtureGit(t, dir, "add", "docs")
	fixtureGit(t, dir, "commit", "-q", "-m", "x")
	return filepath.ToSlash(dir), elsewhere
}

// A link on the way to a tracked file, or behind an index bit that keeps git from looking: the tracked check
// refuses, and /doc gives out nothing from outside the repo, whatever core.symlinks says.
func TestDocFollowsNoLinkGitDoesNotSee(t *testing.T) {
	refused := func(t *testing.T, dir string) {
		t.Helper()
		for _, keeps := range []string{"false", "true"} {
			fixtureGit(t, dir, "config", "core.symlinks", keeps)
			s := real{}
			if err := s.tracked("", s.repo("", dir), "docs/a.md"); err == nil {
				t.Errorf("core.symlinks=%s: the tracked check passed", keeps)
			}
			if d, err := s.Doc("", dir, "docs/a.md"); err == nil || strings.Contains(d.Text, "NOT OF THIS REPO") {
				t.Errorf("core.symlinks=%s: /doc gave out %q (%v)", keeps, d.Text, err)
			}
		}
	}
	t.Run("a folder replaced by a link", func(t *testing.T) {
		dir, elsewhere := linkRepo(t)
		if err := os.RemoveAll(filepath.Join(dir, "docs")); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(elsewhere, filepath.Join(dir, "docs")); err != nil {
			t.Skipf("no symlinks here: %v", err)
		}
		refused(t, dir)
	})
	for _, bit := range []string{"--assume-unchanged", "--skip-worktree"} {
		t.Run("a file replaced by a link, "+bit, func(t *testing.T) {
			dir, elsewhere := linkRepo(t)
			fixtureGit(t, dir, "update-index", bit, "docs/a.md")
			link := filepath.Join(dir, "docs", "a.md")
			if err := os.Remove(link); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(filepath.Join(elsewhere, "a.md"), link); err != nil {
				t.Skipf("no symlinks here: %v", err)
			}
			refused(t, dir)
		})
	}
	// the plain case still passes, and so does a file of an unresolved merge (git tags its entries M, not H)
	dir, _ := linkRepo(t)
	if d, err := (real{}).Doc("", dir, "docs/a.md"); err != nil || d.Text != "# A\n" {
		t.Errorf("a plain tracked file: %q, %v", d.Text, err)
	}
	fixtureGit(t, dir, "checkout", "-q", "-b", "side")
	fixtureFile(t, filepath.Join(dir, "docs", "a.md"), "# side\n")
	fixtureGit(t, dir, "commit", "-q", "-am", "side")
	fixtureGit(t, dir, "checkout", "-q", "main")
	fixtureFile(t, filepath.Join(dir, "docs", "a.md"), "# main\n")
	fixtureGit(t, dir, "commit", "-q", "-am", "main")
	exec.Command("git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "side").Run() // the conflict is the point
	if out, _ := exec.Command("git", "-C", dir, "ls-files", "-u").Output(); len(out) == 0 {
		t.Fatal("the merge left no conflict")
	}
	if err := (real{}).tracked("", (real{}).repo("", dir), "docs/a.md"); err != nil {
		t.Errorf("a file of an unresolved merge: %v", err)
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
