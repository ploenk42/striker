package gitrepo

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// head is a hunk's numbers, as in "@@ -OldStart,OldLines +NewStart,NewLines @@".
func heads(hs []Hunk) [][4]int {
	out := [][4]int{}
	for _, h := range hs {
		out = append(out, [4]int{h.OldStart, h.OldLines, h.NewStart, h.NewLines})
	}
	return out
}

func TestDiff(t *testing.T) {
	cases := []struct {
		name, base, text string
		want             [][4]int
	}{
		{"same", "a\nb\n", "a\nb\n", [][4]int{}},
		{"both empty", "", "", [][4]int{}},
		{"added at the top", "b\nc\n", "a\nb\nc\n", [][4]int{{0, 0, 1, 1}}},
		{"added in the middle", "a\nc\n", "a\nb1\nb2\nc\n", [][4]int{{1, 0, 2, 2}}},
		{"added at the end", "a\nb\n", "a\nb\nc\n", [][4]int{{2, 0, 3, 1}}},
		{"removed at the top", "a\nb\nc\n", "b\nc\n", [][4]int{{1, 1, 0, 0}}},
		{"removed in the middle", "a\nb\nc\n", "a\nc\n", [][4]int{{2, 1, 1, 0}}},
		{"removed at the end", "a\nb\nc\n", "a\nb\n", [][4]int{{3, 1, 2, 0}}},
		{"one line changed", "a\nb\nc\n", "a\nB\nc\n", [][4]int{{2, 1, 2, 1}}},
		{"two changes", "a\nb\nc\nd\ne\n", "a\nB\nc\nd\ne\nf\n", [][4]int{{2, 1, 2, 1}, {5, 0, 6, 1}}},
		{"a new file", "", "a\nb\n", [][4]int{{0, 0, 1, 2}}},
		{"an emptied file", "a\nb\n", "", [][4]int{{1, 2, 0, 0}}},
		{"an empty line is a line", "a\n", "a\n\n", [][4]int{{1, 0, 2, 1}}},
		// a working file checked out with CRLF equals its LF blob; a missing final line end is no change
		{"line ends", "a\nb\n", "a\r\nb\r\n", [][4]int{}},
		{"no final line end", "a\nb\n", "a\nb", [][4]int{}},
	}
	for _, c := range cases {
		got := Diff(c.base, c.text)
		if !reflect.DeepEqual(heads(got), c.want) {
			t.Errorf("%s: hunks %v, want %v", c.name, heads(got), c.want)
		}
	}
	// the lines of a hunk
	h := Diff("a\nb\nc\n", "a\nX\nY\nc\n")
	if len(h) != 1 || !reflect.DeepEqual(h[0].Removed, []string{"b"}) || !reflect.DeepEqual(h[0].Added, []string{"X", "Y"}) {
		t.Errorf("replace: %+v", h)
	}
	if h := Diff("a\n", "a\nb\n"); h[0].Removed != nil {
		t.Errorf("an added hunk has removed lines: %+v", h)
	}
}

// Texts that differ in more lines than the search follows are one change: everything between what they share at
// the top and at the bottom.
func TestDiffTooDifferent(t *testing.T) {
	var a, b []string
	for i := 0; i < diffMaxD+50; i++ {
		a = append(a, fmt.Sprintf("old %d", i))
		b = append(b, fmt.Sprintf("new %d", i))
	}
	base := "top\n" + strings.Join(a, "\n") + "\nbottom\n"
	text := "top\n" + strings.Join(b, "\n") + "\nbottom\n"
	hs := Diff(base, text)
	if want := [][4]int{{2, len(a), 2, len(b)}}; !reflect.DeepEqual(heads(hs), want) {
		t.Fatalf("hunks %v, want %v", heads(hs), want)
	}
	// many changes that stay under the bound are lined up one by one
	var c, d []string
	for i := 0; i < 400; i++ {
		c = append(c, fmt.Sprintf("line %d", i))
		if i%10 == 3 {
			d = append(d, fmt.Sprintf("changed %d", i))
		} else {
			d = append(d, fmt.Sprintf("line %d", i))
		}
	}
	if hs := Diff(strings.Join(c, "\n"), strings.Join(d, "\n")); len(hs) != 40 {
		t.Fatalf("%d hunks, want 40", len(hs))
	}
}

var hunkHead = regexp.MustCompile(`^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@`)

// The numbers are git's: for edits that line up in only one way, Diff gives what `git diff -U0` prints.
func TestDiffNumbersLikeGit(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("no git")
	}
	dir := t.TempDir()
	git := func(args ...string) string {
		t.Helper()
		out, err := exec.Command("git", append([]string{"-C", dir, "-c", "core.autocrlf=false"}, args...)...).CombinedOutput()
		if err != nil && args[0] != "diff" {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
		return string(out)
	}
	git("init", "-q", "-b", "main")
	file := filepath.Join(dir, "f.md")
	base := "# T\n\nfirst\nsecond\nthird\n\n## H\n\n- one\n- two\n- three\n\nend\n"
	os.WriteFile(file, []byte(base), 0o644)
	git("add", "-A")
	git("-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "x")
	for _, text := range []string{
		"intro\n" + base,
		strings.Replace(base, "second\n", "", 1),
		strings.Replace(base, "- two\n", "- 2\n- 2b\n", 1),
		strings.Replace(strings.Replace(base, "first\n", "", 1), "end\n", "end\nmore\n", 1),
		base + "tail\n",
		strings.Replace(base, "# T\n", "", 1),
		"",
	} {
		os.WriteFile(file, []byte(text), 0o644)
		var want [][4]int
		for _, l := range strings.Split(git("diff", "-U0", "--no-ext-diff", "HEAD", "--", "f.md"), "\n") {
			m := hunkHead.FindStringSubmatch(l)
			if m == nil {
				continue
			}
			h := [4]int{0, 1, 0, 1}
			h[0], _ = strconv.Atoi(m[1])
			if m[2] != "" {
				h[1], _ = strconv.Atoi(m[2])
			}
			h[2], _ = strconv.Atoi(m[3])
			if m[4] != "" {
				h[3], _ = strconv.Atoi(m[4])
			}
			want = append(want, h)
		}
		if got := heads(Diff(base, text)); !reflect.DeepEqual(got, want) && !(len(got) == 0 && len(want) == 0) {
			t.Errorf("text %q:\n diff %v\n  git %v", text, got, want)
		}
	}
}
