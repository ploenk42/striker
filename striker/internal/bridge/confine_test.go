package bridge

import (
	"errors"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/ploenk42/striker/striker/internal/gitrepo"
	"github.com/ploenk42/striker/striker/internal/hc"
)

// The two calls of the tracked check, up to the file's name.
const (
	lsFiles   = "--literal-pathspecs ls-files -s -v -z --error-unmatch -- "
	diffFiles = "--literal-pathspecs diff-files --raw -z -- "
)

// confGit answers git for a repo whose top is /r with one tracked file and one tracked link.
type confGit struct{}

func (confGit) Git(dir string, args ...string) ([]byte, error) {
	k := strings.Join(args, " ")
	switch {
	case k == "rev-parse --show-toplevel":
		if dir == "/r" || dir == "/r/" {
			return []byte("/r\n"), nil
		}
		if dir == "/r/sub" {
			return []byte("/r\n"), nil
		}
		return nil, errors.New("not a git repository")
	case k == lsFiles+"docs/a.md":
		return []byte("H 100644 0123456789abcdef 0\tdocs/a.md\x00"), nil
	case k == lsFiles+"docs/link.md":
		return []byte("H 120000 0123456789abcdef 0\tdocs/link.md\x00"), nil
	case k == lsFiles+"docs/swapped.md": // a plain file in the index, a link in the working tree
		return []byte("H 100644 0123456789abcdef 0\tdocs/swapped.md\x00"), nil
	case k == lsFiles+"docs/under-link.md": // its folder is a link in the working tree: git sees the file gone
		return []byte("H 100644 0123456789abcdef 0\tdocs/under-link.md\x00"), nil
	case k == lsFiles+"docs/unchanged.md": // assume-unchanged: git does not look at the working file
		return []byte("h 100644 0123456789abcdef 0\tdocs/unchanged.md\x00"), nil
	case k == lsFiles+"docs/skipped.md": // skip-worktree: neither
		return []byte("S 100644 0123456789abcdef 0\tdocs/skipped.md\x00"), nil
	case k == lsFiles+"docs": // a folder: git lists what is in it
		return []byte("H 100644 0123456789abcdef 0\tdocs/a.md\x00H 120000 0123456789abcdef 0\tdocs/link.md\x00"), nil
	case k == lsFiles+"docs/merge.md": // unresolved: three stages of the one file
		return []byte("M 100644 01 1\tdocs/merge.md\x00M 100644 02 2\tdocs/merge.md\x00M 100644 03 3\tdocs/merge.md\x00"), nil
	case strings.HasPrefix(k, lsFiles):
		return nil, errors.New("pathspec did not match")
	case k == diffFiles+"docs/swapped.md":
		return []byte(":100644 120000 0123456789abcdef 0000000000000000 T\x00docs/swapped.md\x00"), nil
	case k == diffFiles+"docs/under-link.md":
		return []byte(":100644 000000 0123456789abcdef 0000000000000000 D\x00docs/under-link.md\x00"), nil
	case k == diffFiles+"docs/merge.md": // the working file's mode first, then the comparison with stage 2
		return []byte(":000000 100644 0000000000000000 0000000000000000 U\x00docs/merge.md\x00:100644 100644 0123456789abcdef 0000000000000000 M\x00docs/merge.md\x00"), nil
	case strings.HasPrefix(k, diffFiles):
		return nil, nil // the working file is as the index has it
	case strings.HasPrefix(k, "show HEAD:"):
		return []byte("base"), nil
	}
	return nil, errors.New("fake git: " + k)
}

func (confGit) Read(path string) ([]byte, error) { return []byte("text"), nil }

func realSrc() Source {
	return real{h: hc.Client{}, runner: func(string) gitrepo.Runner { return confGit{} }}
}

func TestDocConfinement(t *testing.T) {
	h := Handler(realSrc())
	rec := func(url string) (int, string) {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", url, nil))
		return w.Code, w.Body.String()
	}
	rejected := []string{
		"/doc?path=/r&file=../x.md",
		"/doc?path=/r&file=a/../../x.md",
		"/doc?path=/r&file=/etc/passwd.md",
		"/doc?path=/r&file=C:/x.md",
		"/doc?path=/r&file=docs/a.txt",
		"/doc?path=/r&file=docs/untracked.md",
		"/doc?path=/r&file=docs/link.md", // a tracked link: reading it would read what it points at
		"/doc?path=/r&file=docs/swapped.md",
		"/doc?path=/r&file=docs/under-link.md",
		"/doc?path=/r&file=docs/unchanged.md",
		"/doc?path=/r&file=docs/skipped.md",
		"/doc?path=/r/sub&file=docs/a.md",
		"/doc?path=/nowhere&file=docs/a.md",
	}
	for _, u := range rejected {
		code, body := rec(u)
		if code == 200 && !strings.Contains(body, `"error"`) {
			t.Errorf("%s: accepted: %d %s", u, code, body)
		}
	}
	for f, why := range map[string]string{"docs/link.md": "not a plain file", "docs/swapped.md": "not a plain file",
		"docs/under-link.md": "not in the working tree", "docs/unchanged.md": "assume-unchanged", "docs/skipped.md": "skip-worktree"} {
		if _, body := rec("/doc?path=/r&file=" + f); !strings.Contains(body, why) {
			t.Errorf("%s: %s", f, body)
		}
	}
	for _, f := range []string{"docs/a.md", "docs/merge.md"} {
		code, body := rec("/doc?path=/r&file=" + f)
		if code != 200 || strings.Contains(body, `"error"`) || !strings.Contains(body, `"text":"text"`) {
			t.Errorf("good request for %s: %d %s", f, code, body)
		}
	}
	// what git lists must be the file that was asked for: a name that lists other files is none
	s := realSrc().(real)
	if err := s.tracked("", s.repo("", "/r"), "docs"); err == nil || !strings.Contains(err.Error(), "not tracked") {
		t.Errorf("a folder passed as a file: %v", err)
	}
	for _, u := range []string{"/space?path=/r/sub", "/repo?path=/r/sub", "/overview?path=/r/sub"} {
		if code, body := rec(u); code != 200 || !strings.Contains(body, "not a worktree top") {
			t.Errorf("%s: %d %s", u, code, body)
		}
	}
}
