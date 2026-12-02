// Package md holds what Striker's readers of Markdown files share: how a text
// is split into lines and where its fenced code blocks are.
package md

import "strings"

// BOM is the byte order mark (U+FEFF in UTF-8) some editors on Windows put at
// the start of a file.
const BOM = "\xef\xbb\xbf"

// Lines splits text into lines without their line ends (LF, CRLF or a lone
// CR). A byte order mark at the start is no part of the first line: with it a
// heading or task in line one would not be seen.
func Lines(text []byte) []string {
	s := strings.TrimPrefix(string(text), BOM)
	s = strings.ReplaceAll(strings.ReplaceAll(s, "\r\n", "\n"), "\r", "\n")
	return strings.Split(s, "\n")
}

// Fence follows the fenced code blocks of a text read line by line. A block
// opens with three or more backticks or tildes and closes with a line of at
// least as many of the same mark and nothing else, so a block may hold
// shorter fences and fences of the other mark. A fence may be indented by any
// amount: the code blocks of a plan sit under its steps, inside list items.
// The zero value is ready: outside any block.
type Fence struct {
	mark byte
	n    int
}

// Line takes the next line and reports whether it belongs to a fenced block:
// the opening line, the lines inside and the closing line. Such a line is
// code or quoted text, whatever it starts with: `# comment` in a shell block
// is no heading and `- [ ] x` in a quoted file is no task.
func (f *Fence) Line(l string) bool {
	mark, n, rest := fenceRun(l)
	if f.n > 0 {
		if mark == f.mark && n >= f.n && strings.TrimSpace(rest) == "" {
			f.mark, f.n = 0, 0
		}
		return true
	}
	// a backtick fence cannot have a backtick in its info string (it would be inline code)
	if n >= 3 && !(mark == '`' && strings.Contains(rest, "`")) {
		f.mark, f.n = mark, n
		return true
	}
	return false
}

// Open reports whether the text read so far ends inside a fenced block.
func (f *Fence) Open() bool { return f.n > 0 }

// fenceRun finds a run of backticks or tildes at the start of l (after spaces
// and tabs): its mark, its length and what follows it.
func fenceRun(l string) (mark byte, n int, rest string) {
	i := 0
	for i < len(l) && (l[i] == ' ' || l[i] == '\t') {
		i++
	}
	if i >= len(l) || (l[i] != '`' && l[i] != '~') {
		return 0, 0, ""
	}
	mark = l[i]
	j := i
	for j < len(l) && l[j] == mark {
		j++
	}
	return mark, j - i, l[j:]
}
