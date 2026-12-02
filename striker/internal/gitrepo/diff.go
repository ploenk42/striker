package gitrepo

import "strings"

// Diff returns what changed from base to text, line by line, as hunks without
// context, numbered as `git diff -U0` numbers them: a hunk that only adds has
// OldLines 0 and OldStart the line it is added after (0: at the top); one that
// only removes has NewLines 0 and NewStart the line of text it was removed
// after. Line ends are compared as LF (a working file checked out with CRLF
// equals its LF blob), and a missing final line end is no difference.
//
// Striker compares a working file with its HEAD version here instead of asking
// `git diff`: that would run the repo's clean filters, external diff and
// textconv programs and its fsmonitor hook as the person, inside a repo an
// agent may configure.
func Diff(base, text string) []Hunk {
	a, b := diffLines(base), diffLines(text)
	// what both share at the top and at the bottom needs no search
	p := 0
	for p < len(a) && p < len(b) && a[p] == b[p] {
		p++
	}
	s := 0
	for s < len(a)-p && s < len(b)-p && a[len(a)-1-s] == b[len(b)-1-s] {
		s++
	}
	am, bm := a[p:len(a)-s], b[p:len(b)-s]
	pairs, ok := lcsPairs(am, bm)
	if !ok {
		pairs = nil // too different to line up: the whole middle is one change
	}
	var hs []Hunk
	i, j := 0, 0
	emit := func(i1, j1 int) { // am[i:i1] is gone, bm[j:j1] is new
		if i1 == i && j1 == j {
			return
		}
		h := Hunk{OldStart: p + i, OldLines: i1 - i, NewStart: p + j, NewLines: j1 - j}
		if h.OldLines > 0 {
			h.OldStart++
		}
		if h.NewLines > 0 {
			h.NewStart++
		}
		h.Removed = append(h.Removed, am[i:i1]...)
		h.Added = append(h.Added, bm[j:j1]...)
		hs = append(hs, h)
	}
	for _, pr := range pairs {
		emit(pr[0], pr[1])
		i, j = pr[0]+1, pr[1]+1
	}
	emit(len(am), len(bm))
	return hs
}

// diffLines splits s into lines without their ends; "" has no line.
func diffLines(s string) []string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	if s == "" {
		return nil
	}
	return strings.Split(strings.TrimSuffix(s, "\n"), "\n")
}

// diffMaxD bounds the search: two texts that differ in more lines than this
// (after their common top and bottom) are not lined up. The search keeps one
// row per differing line, so the bound is also its memory.
const diffMaxD = 1000

// lcsPairs lines a up with b: the index pairs (i, j) of a longest common
// subsequence, in order (Myers' algorithm). ok is false when they differ in
// more than diffMaxD lines.
func lcsPairs(a, b []string) (pairs [][2]int, ok bool) {
	n, m := len(a), len(b)
	if n == 0 || m == 0 {
		return nil, true
	}
	maxD := min(n+m, diffMaxD)
	off := maxD + 1
	v := make([]int32, 2*maxD+3) // v[off+k]: the furthest x reached on diagonal k (x - y == k)
	var trace [][]int32          // v as it was before round d, diagonals -d-1 … d+1
	found := -1
	for d := 0; d <= maxD && found < 0; d++ {
		trace = append(trace, append([]int32(nil), v[off-d-1:off+d+2]...))
		for k := -d; k <= d; k += 2 {
			var x int32
			if k == -d || (k != d && v[off+k-1] < v[off+k+1]) {
				x = v[off+k+1] // down: a line of b is new
			} else {
				x = v[off+k-1] + 1 // right: a line of a is gone
			}
			y := x - int32(k)
			for int(x) < n && int(y) < m && a[x] == b[y] {
				x++
				y++
			}
			v[off+k] = x
			if int(x) >= n && int(y) >= m {
				found = d
				break
			}
		}
	}
	if found < 0 {
		return nil, false
	}
	// walk back from the end: each round's row says which diagonal the path came from
	x, y := n, m
	for d := found; d >= 0; d-- {
		row := trace[d]
		at := func(k int) int { return int(row[k+d+1]) }
		k := x - y
		pk := k - 1
		if k == -d || (k != d && at(k-1) < at(k+1)) {
			pk = k + 1
		}
		px := at(pk)
		py := px - pk
		for x > px && y > py {
			x--
			y--
			pairs = append(pairs, [2]int{x, y})
		}
		x, y = px, py
	}
	for l, r := 0, len(pairs)-1; l < r; l, r = l+1, r-1 {
		pairs[l], pairs[r] = pairs[r], pairs[l]
	}
	return pairs, true
}
