package md

import (
	"reflect"
	"strings"
	"testing"
)

func TestLines(t *testing.T) {
	if got := Lines([]byte(BOM + "# T\r\nb\nc\rd")); !reflect.DeepEqual(got, []string{"# T", "b", "c", "d"}) {
		t.Fatalf("lines = %q", got)
	}
	if got := Lines(nil); !reflect.DeepEqual(got, []string{""}) {
		t.Fatalf("empty = %q", got)
	}
}

// inFence marks each line of text with whether Fence counts it to a block.
func inFence(text string) string {
	var f Fence
	out := ""
	for _, l := range strings.Split(text, "\n") {
		if f.Line(l) {
			out += "x"
		} else {
			out += "."
		}
	}
	return out
}

func TestFence(t *testing.T) {
	for _, c := range []struct{ name, text, want string }{
		{"plain", "a\n```\n# code\n```\nb", ".xxx."},
		{"info string", "```bash\n# c\n```", "xxx"},
		{"tildes", "~~~\n```\n~~~\nb", "xxx."},
		// a longer fence holds shorter ones: the usual way to quote Markdown with code in a plan
		{"nested", "````markdown\n```go\nx\n```\n## not a heading\n````\n## heading", "xxxxxx."},
		{"closing needs the same mark", "```\n~~~\n```\nb", "xxx."},
		{"closing has nothing after it", "```\n``` go\n```\nb", "xxx."},
		// under a step of a plan: indented like the list item it belongs to
		{"indented", "- [ ] step\n    ```bash\n# comment\n    ```\nb", ".xxx."},
		{"indented with a tab", "\t```\nx\n\t```\nb", "xxx."},
		{"two backticks are no fence", "``\nb", ".."},
		{"inline code is no fence", "```x``` text\nb", ".."},
		{"never closed", "a\n```\nb\nc", ".xxx"},
	} {
		if got := inFence(c.text); got != c.want {
			t.Errorf("%s: %s, want %s", c.name, got, c.want)
		}
	}
	var f Fence
	f.Line("```")
	if !f.Open() {
		t.Error("open fence not reported")
	}
	f.Line("```")
	if f.Open() {
		t.Error("closed fence reported open")
	}
}
