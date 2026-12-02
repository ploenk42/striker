// Package openspec reads an OpenSpec store (openspec/ in a repo) from git at any ref
// or from the working tree, without Node.
package openspec

import (
	"fmt"
	"path"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"

	"github.com/ploenk42/striker/striker/internal/gitrepo"
	"github.com/ploenk42/striker/striker/internal/md"
)

// Task is one top-level checkbox line of tasks.md.
type Task struct {
	ID, Title string
	Done      bool
	Issue     int
	After     []string
	Body      string // the "### Task <id>:" section of plan.md, "" if absent
}

// Change is one active or archived change. Design, Proposal, TasksPath and PlanPath are
// repo-relative file paths ("" if the file is absent).
type Change struct {
	Name      string
	Archived  string // YYYY-MM-DD from the archive folder, "" for active changes
	DependsOn []string
	Branch    string
	Tasks     []Task
	Toc       []string // "## " headings of proposal.md then design.md
	Design    string
	Proposal  string
	TasksPath string
	PlanPath  string
	// Capabilities are the capability paths of the change's spec deltas
	// (specs/<path>/spec.md inside the change folder), sorted, never nil.
	Capabilities []string
	Warnings     []string
}

// Capability is one openspec/specs/<path>/spec.md.
type Capability struct {
	Path         string
	Requirements int
}

// Store is everything read from one openspec/ tree.
type Store struct {
	Changes      []Change
	Capabilities []Capability
	Warnings     []string
}

var (
	taskRe     = regexp.MustCompile(`^- \[([ xX])\] (.*)$`)
	idRe       = regexp.MustCompile(`^(\d+(?:\.\d+)*)\s+(.*)$`)
	suffixRe   = regexp.MustCompile(`\s*\(([^()]*)\)\s*$`)
	suffixLike = regexp.MustCompile(`^\s*(#|after\b)`)
	issueRe    = regexp.MustCompile(`^#(\d+)$`)
	taskHeadRe = regexp.MustCompile(`^### Task\s+([^\s:]+)\s*:`)
	archiveRe  = regexp.MustCompile(`^(\d{4}-\d{2}-\d{2})-(.+)$`)
)

// ParseTasks reads the top-level "- [ ] <id> <title> (#issue; after <id>, <id>)" lines
// (not those quoted in a fenced code block). Malformed parts are ignored with a warning;
// the line still counts as a task.
func ParseTasks(text []byte) ([]Task, []string) {
	var ts []Task
	var warns []string
	lineOf := []int{}
	var fence md.Fence
	for i, l := range md.Lines(text) {
		if fence.Line(l) {
			continue
		}
		m := taskRe.FindStringSubmatch(l)
		if m == nil {
			continue
		}
		n := i + 1
		im := idRe.FindStringSubmatch(strings.TrimSpace(m[2]))
		if im == nil {
			warns = append(warns, fmt.Sprintf("line %d: task without id ignored: %q", n, l))
			continue
		}
		t := Task{ID: im[1], Done: m[1] != " ", Title: strings.TrimSpace(im[2])}
		if sm := suffixRe.FindStringSubmatch(t.Title); sm != nil && suffixLike.MatchString(sm[1]) {
			t.Title = strings.TrimSpace(suffixRe.ReplaceAllString(t.Title, ""))
			for _, part := range strings.Split(sm[1], ";") {
				part = strings.TrimSpace(part)
				switch {
				case strings.HasPrefix(part, "after"):
					for _, a := range strings.Split(strings.TrimSpace(strings.TrimPrefix(part, "after")), ",") {
						if a = strings.TrimSpace(a); a != "" {
							t.After = append(t.After, a)
						}
					}
				case strings.HasPrefix(part, "#"):
					if x := issueRe.FindStringSubmatch(part); x != nil {
						t.Issue, _ = strconv.Atoi(x[1])
					} else {
						warns = append(warns, fmt.Sprintf("line %d: bad issue %q ignored", n, part))
					}
				default:
					warns = append(warns, fmt.Sprintf("line %d: unknown suffix part %q ignored", n, part))
				}
			}
			if sm2 := suffixRe.FindStringSubmatch(t.Title); sm2 != nil && suffixLike.MatchString(sm2[1]) {
				warns = append(warns, fmt.Sprintf("line %d: more than one suffix, ignoring (%s)", n, sm2[1]))
			}
		}
		ts = append(ts, t)
		lineOf = append(lineOf, n)
	}
	known := map[string]bool{}
	for _, t := range ts {
		known[t.ID] = true
	}
	for i := range ts {
		var ok []string
		for _, a := range ts[i].After {
			if known[a] && a != ts[i].ID {
				ok = append(ok, a)
			} else {
				warns = append(warns, fmt.Sprintf("line %d: after %q is not a task, ignored", lineOf[i], a))
			}
		}
		ts[i].After = ok
		if len(ok) == 0 && i > 0 {
			ts[i].After = []string{ts[i-1].ID}
		}
	}
	return ts, warns
}

// SetIssue writes "#<issue>" into the top-level line of task id: into an
// existing "(… after …)" suffix as "(#n; after …)", else as " (#n)" at the end.
// Only that line changes (line endings kept). A task that already has an
// issue, or an unknown id, leaves text unchanged and returns false.
func SetIssue(text []byte, id string, issue int) ([]byte, bool) {
	ls := strings.Split(string(text), "\n")
	var fence md.Fence
	for i, raw := range ls {
		l := strings.TrimSuffix(raw, "\r")
		// the line as ParseTasks sees it: without a byte order mark, which stays in the file
		bom := ""
		if i == 0 && strings.HasPrefix(l, md.BOM) {
			bom, l = md.BOM, strings.TrimPrefix(l, md.BOM)
		}
		if fence.Line(l) {
			continue
		}
		m := taskRe.FindStringSubmatch(l)
		if m == nil {
			continue
		}
		im := idRe.FindStringSubmatch(strings.TrimSpace(m[2]))
		if im == nil || im[1] != id {
			continue
		}
		ts, _ := ParseTasks([]byte(l))
		if len(ts) != 1 || ts[0].Issue != 0 {
			return text, false
		}
		num := "#" + strconv.Itoa(issue)
		body := strings.TrimRight(l, " \t")
		if loc := suffixRe.FindStringSubmatchIndex(body); loc != nil && suffixLike.MatchString(body[loc[2]:loc[3]]) {
			inner := strings.TrimSpace(body[loc[2]:loc[3]])
			body = body[:loc[2]] + num + "; " + inner + body[loc[3]:]
		} else {
			body += " (" + num + ")"
		}
		ls[i] = bom + body + raw[len(bom)+len(l):]
		return []byte(strings.Join(ls, "\n")), true
	}
	return text, false
}

// ParseMeta reads x-depends_on and x-branch from a .openspec.yaml; other keys are ignored.
// x-depends_on is a list in brackets ("[a, b]"), one name, or one "- name" per line under
// the key. A "#" at the start of a line or after a space begins a comment.
func ParseMeta(text []byte) (dependsOn []string, branch string) {
	name := func(s string) string { return strings.Trim(strings.TrimSpace(s), `"'`) }
	items := false // the lines under an "x-depends_on:" without a value are its items
	for _, raw := range md.Lines(text) {
		l := uncomment(raw)
		t := strings.TrimSpace(l)
		if t == "" {
			continue
		}
		if items {
			if t == "-" || strings.HasPrefix(t, "- ") {
				if d := name(t[1:]); d != "" {
					dependsOn = append(dependsOn, d)
				}
				continue
			}
			items = false
		}
		k, v, ok := strings.Cut(l, ":")
		if !ok {
			continue
		}
		v = strings.TrimSpace(v)
		switch strings.TrimSpace(k) {
		case "x-depends_on":
			if v == "" {
				items = true
				continue
			}
			for _, d := range strings.Split(strings.Trim(v, "[]"), ",") {
				if d = name(d); d != "" {
					dependsOn = append(dependsOn, d)
				}
			}
		case "x-branch":
			branch = name(v)
		}
	}
	return dependsOn, branch
}

// uncomment cuts a YAML comment off a line: from a "#" at its start or after a
// space, outside quotes.
func uncomment(l string) string {
	quote := byte(0)
	for i := 0; i < len(l); i++ {
		switch c := l[i]; {
		case quote != 0:
			if c == quote {
				quote = 0
			}
		case c == '"' || c == '\'':
			quote = c
		case c == '#' && (i == 0 || l[i-1] == ' ' || l[i-1] == '\t'):
			return l[:i]
		}
	}
	return l
}

// headings returns the "## " headings of text, outside code fences.
func headings(text []byte) []string {
	var out []string
	var fence md.Fence
	for _, l := range md.Lines(text) {
		if !fence.Line(l) && strings.HasPrefix(l, "## ") {
			out = append(out, strings.TrimSpace(l[3:]))
		}
	}
	return out
}

// planBodies maps task id to the text under its "### Task <id>:" heading in plan.md, up
// to the next heading of level one to three. A line inside a fenced code block is no
// heading, whatever it starts with: a "# comment" in a shell snippet or a "## Heading"
// in a quoted file belongs to the task's text.
func planBodies(text []byte) map[string]string {
	out := map[string]string{}
	id := ""
	var buf []string
	flush := func() {
		if id != "" {
			out[id] = strings.TrimSpace(strings.Join(buf, "\n"))
		}
		id, buf = "", nil
	}
	var fence md.Fence
	for _, l := range md.Lines(text) {
		if fence.Line(l) {
			if id != "" {
				buf = append(buf, l)
			}
			continue
		}
		if m := taskHeadRe.FindStringSubmatch(l); m != nil {
			flush()
			id = m[1]
			continue
		}
		if strings.HasPrefix(l, "## ") || strings.HasPrefix(l, "### ") || strings.HasPrefix(l, "# ") {
			flush()
			continue
		}
		if id != "" {
			buf = append(buf, l)
		}
	}
	flush()
	return out
}

func countRequirements(text []byte) int {
	n := 0
	var fence md.Fence
	for _, l := range md.Lines(text) {
		if !fence.Line(l) && strings.HasPrefix(l, "### Requirement:") {
			n++
		}
	}
	return n
}

// list returns every file under dir (openspec, or a folder in it; repo-relative, slash
// separated). Working tree (ref "") uses git ls-files with untracked files; a ref uses a
// recursive git ls-tree. Both go through the Runner, so Local and Remote behave the same.
func list(r gitrepo.Repo, ref, dir string) ([]string, error) {
	var out []byte
	var err error
	if ref == "" {
		out, err = r.R.Git(r.Dir, "ls-files", "--cached", "--others", "--exclude-standard", "--", dir)
	} else {
		out, err = r.R.Git(r.Dir, "ls-tree", "-r", "--name-only", ref, dir+"/")
	}
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	var fs []string
	for _, l := range md.Lines(out) {
		l = strings.TrimSpace(l)
		if strings.HasPrefix(l, dir+"/") && !seen[l] {
			seen[l] = true
			fs = append(fs, l)
		}
	}
	sort.Strings(fs)
	return fs, nil
}

// changeFiles are the files of a change folder that are read; of every other file (the
// spec deltas) only the path counts.
var changeFiles = []string{".openspec.yaml", "proposal.md", "design.md", "tasks.md", "plan.md"}

// reader reads files at ref ("" = working tree): those in batch from it, every other with
// its own call. A file that cannot be read is nil and named in warns.
func reader(r gitrepo.Repo, ref string, batch map[string][]byte, warns *[]string) func(string) []byte {
	return func(p string) []byte {
		if b, ok := batch[p]; ok {
			return b
		}
		var b []byte
		var err error
		if ref == "" {
			b, err = r.ReadWorking(p)
		} else {
			b, err = r.Show(ref, p)
		}
		if err != nil {
			*warns = append(*warns, fmt.Sprintf("%s: unreadable: %v", p, err))
			return nil
		}
		return b
	}
}

// Read reads the store at ref ("" = working tree). The bool reports whether openspec/ exists.
func Read(r gitrepo.Repo, ref string) (Store, bool, error) {
	var s Store
	files, err := list(r, ref, "openspec")
	if err != nil {
		return s, false, err
	}
	if len(files) == 0 {
		return s, false, nil
	}
	have := map[string]bool{}
	for _, f := range files {
		have[f] = true
	}
	// A ref is read in one batch (ShowAll); a failed batch falls back to one git show per
	// file. Only what is parsed is read: the capability specs and each change's own files,
	// not the spec deltas of the changes or whatever else lies in openspec/.
	var batch map[string][]byte
	if ref != "" {
		var want []string
		for _, f := range files {
			rest := strings.TrimPrefix(f, "openspec/")
			parts := strings.Split(rest, "/")
			isSpec := strings.HasPrefix(rest, "specs/") && path.Base(rest) == "spec.md"
			inChange := len(parts) == 3 && parts[0] == "changes" && parts[1] != "archive" ||
				len(parts) == 4 && parts[0] == "changes" && parts[1] == "archive"
			if isSpec || inChange && slices.Contains(changeFiles, path.Base(rest)) {
				want = append(want, f)
			}
		}
		batch, _ = r.ShowAll(ref, want)
	}
	read := reader(r, ref, batch, &s.Warnings)

	changeDirs := map[string]bool{}
	for _, f := range files {
		rest := strings.TrimPrefix(f, "openspec/")
		switch {
		case strings.HasPrefix(rest, "specs/") && path.Base(rest) == "spec.md":
			dir := strings.TrimPrefix(path.Dir(rest), "specs")
			dir = strings.TrimPrefix(dir, "/")
			if dir == "" {
				continue
			}
			s.Capabilities = append(s.Capabilities, Capability{Path: dir, Requirements: countRequirements(read(f))})
		case strings.HasPrefix(rest, "changes/"):
			parts := strings.Split(strings.TrimPrefix(rest, "changes/"), "/")
			switch {
			case parts[0] == "archive" && len(parts) >= 3:
				changeDirs["openspec/changes/archive/"+parts[1]] = true
			case parts[0] != "archive" && len(parts) >= 2:
				changeDirs["openspec/changes/"+parts[0]] = true
			}
		}
	}

	var dirs []string
	for d := range changeDirs {
		dirs = append(dirs, d)
	}
	sort.Strings(dirs)
	for _, d := range dirs {
		s.Changes = append(s.Changes, change(d, files, have, read, true))
	}
	// active changes first (by name), archived after (by date)
	sort.SliceStable(s.Changes, func(i, j int) bool {
		a, b := s.Changes[i], s.Changes[j]
		if (a.Archived == "") != (b.Archived == "") {
			return a.Archived == ""
		}
		return false
	})
	return s, true, nil
}

// change reads the change in folder d. files is a listing that holds the folder's files,
// have the same as a set. toc: also the headings of proposal.md and design.md.
func change(d string, files []string, have map[string]bool, read func(string) []byte, toc bool) Change {
	c := Change{Name: path.Base(d)}
	if path.Base(path.Dir(d)) == "archive" {
		if m := archiveRe.FindStringSubmatch(c.Name); m != nil {
			c.Archived, c.Name = m[1], m[2]
		} else {
			c.Archived = "unknown"
		}
	}
	if p := d + "/.openspec.yaml"; have[p] {
		c.DependsOn, c.Branch = ParseMeta(read(p))
	}
	if c.Branch == "" {
		c.Branch = c.Name
	}
	for _, f := range []struct {
		name string
		dst  *string
	}{{"proposal.md", &c.Proposal}, {"design.md", &c.Design}, {"tasks.md", &c.TasksPath}, {"plan.md", &c.PlanPath}} {
		if p := d + "/" + f.name; have[p] {
			*f.dst = p
		}
	}
	c.Capabilities = []string{}
	for _, f := range files {
		if rest, ok := strings.CutPrefix(f, d+"/specs/"); ok && strings.HasSuffix(rest, "/spec.md") {
			c.Capabilities = append(c.Capabilities, strings.TrimSuffix(rest, "/spec.md"))
		}
	}
	sort.Strings(c.Capabilities)
	if toc {
		for _, p := range []string{c.Proposal, c.Design} {
			if p != "" {
				c.Toc = append(c.Toc, headings(read(p))...)
			}
		}
	}
	if c.TasksPath != "" {
		var warns []string
		c.Tasks, warns = ParseTasks(read(c.TasksPath))
		for _, w := range warns {
			c.Warnings = append(c.Warnings, c.TasksPath+": "+w)
		}
	}
	if c.PlanPath != "" && len(c.Tasks) > 0 {
		bodies := planBodies(read(c.PlanPath))
		for i := range c.Tasks {
			c.Tasks[i].Body = bodies[c.Tasks[i].ID]
		}
	}
	return c
}

// ReadChange reads the active change name at ref ("" = working tree): its metadata, its
// tasks with their plan sections and the capabilities of its spec deltas, without the
// headings of proposal and design (Toc stays empty). That is what Merge takes from a
// branch's copy and what a dispatch needs of a worktree. Only the change's folder is
// listed and only .openspec.yaml, tasks.md and plan.md are read, so the cost does not
// grow with the store. The bool reports whether the folder exists at ref.
func ReadChange(r gitrepo.Repo, ref, name string) (Change, bool, error) {
	if name == "" || name == "." || name == ".." || name == "archive" || strings.ContainsAny(name, `/\`) {
		return Change{}, false, nil
	}
	d := "openspec/changes/" + name
	files, err := list(r, ref, d)
	if err != nil {
		return Change{}, false, err
	}
	if len(files) == 0 {
		return Change{}, false, nil
	}
	have := map[string]bool{}
	for _, f := range files {
		have[f] = true
	}
	var batch map[string][]byte
	if ref != "" {
		var want []string
		for _, f := range []string{".openspec.yaml", "tasks.md", "plan.md"} {
			if have[d+"/"+f] {
				want = append(want, d+"/"+f)
			}
		}
		batch, _ = r.ShowAll(ref, want) // a failed batch falls back to one git show per file
	}
	var unreadable []string
	c := change(d, files, have, reader(r, ref, batch, &unreadable), false)
	c.Warnings = append(unreadable, c.Warnings...)
	return c, true, nil
}

// Merge returns main with, for each active change, the tasks.md/plan.md content of the
// same change in the store of the branch named by the change's Branch, and the
// capabilities of both copies (a delta may exist on only one of them: added on the
// branch, or on the default branch after the branch was cut). Archived changes and
// branch-only changes are left alone. Inputs are not modified.
func Merge(main Store, branches map[string]Store) Store {
	out := main
	out.Changes = make([]Change, len(main.Changes))
	copy(out.Changes, main.Changes)
	for i, c := range out.Changes {
		if c.Archived != "" {
			continue
		}
		bs, ok := branches[c.Branch]
		if !ok {
			continue
		}
		for _, bc := range bs.Changes {
			if bc.Name != c.Name || bc.Archived != "" {
				continue
			}
			out.Changes[i].Tasks = append([]Task(nil), bc.Tasks...)
			out.Changes[i].TasksPath = bc.TasksPath
			out.Changes[i].PlanPath = bc.PlanPath
			out.Changes[i].Capabilities = union(c.Capabilities, bc.Capabilities)
			out.Changes[i].Warnings = append([]string(nil), bc.Warnings...)
			break
		}
	}
	return out
}

// union is every string of a and b once, sorted; never nil.
func union(a, b []string) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, list := range [][]string{a, b} {
		for _, s := range list {
			if !seen[s] {
				seen[s] = true
				out = append(out, s)
			}
		}
	}
	sort.Strings(out)
	return out
}
