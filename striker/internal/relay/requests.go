// Package relay does hc work for agents that cannot run hc themselves
// (fleet repos with a user): they write requests into their own status file,
// Striker carries each out once and keeps what it did in its ledger.
package relay

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/ploenk42/striker/striker/internal/coord"
	"github.com/ploenk42/striker/striker/internal/dispatch"
	"github.com/ploenk42/striker/striker/internal/fleet"
	"github.com/ploenk42/striker/striker/internal/hc"
)

// Request is one entry of "requests" in a status file.
type Request struct {
	ID     string `json:"id"`
	Do     string `json:"do"`
	Role   string `json:"role,omitempty"`
	Task   string `json:"task,omitempty"`
	Change string `json:"change,omitempty"`
	To     string `json:"to,omitempty"`
	Text   string `json:"text,omitempty"`

	// bad names the first field that holds something else than text (a list, an object, true); "" if none.
	// Such a request is refused with that as the reason.
	bad string
}

// UnmarshalJSON reads a request as an agent wrote it by hand. An id or a task
// written as a number (7, 2.3) is that text. A field that holds something
// else than text does not lose the request: it is kept, with the field's name
// in bad, so that it is refused with a reason instead of being left out
// without a word (only a request whose id cannot be read has nobody to tell).
// Field names count in any case, as they do for encoding/json.
func (r *Request) UnmarshalJSON(b []byte) error {
	var m map[string]json.RawMessage
	if err := json.Unmarshal(b, &m); err != nil {
		return err
	}
	if m == nil {
		return fmt.Errorf("a request is an object, not null")
	}
	low := make(map[string]json.RawMessage, len(m))
	for k, v := range m {
		if _, exact := m[strings.ToLower(k)]; exact && k != strings.ToLower(k) {
			continue // "id" beside "ID": the name as the brief writes it wins
		}
		low[strings.ToLower(k)] = v
	}
	*r = Request{}
	for _, f := range []struct {
		name   string
		to     *string
		number bool
	}{
		{"id", &r.ID, true}, {"do", &r.Do, false}, {"role", &r.Role, false}, {"task", &r.Task, true},
		{"change", &r.Change, false}, {"to", &r.To, false}, {"text", &r.Text, false},
	} {
		raw, ok := low[f.name]
		if !ok || string(bytes.TrimSpace(raw)) == "null" {
			continue
		}
		var s string
		var n json.Number
		switch {
		case json.Unmarshal(raw, &s) == nil:
			*f.to = s
		case f.number && json.Unmarshal(raw, &n) == nil:
			*f.to = n.String()
		case r.bad == "":
			r.bad = f.name
		}
	}
	return nil
}

// File is a status file with requests: <repo>.json of a lead (Change "")
// or <repo>--<change>.json of a coordinator.
type File struct {
	Machine  string
	Path     string
	Repo     string
	Change   string
	Requests []Request
}

// Key is the ledger key of request id in f: <machine>|<file name>|<id>. An
// id that is refused as an id (badID) is kept as a short hash of itself, so
// the refusal is still answered once only, whatever the id holds and however
// long it is.
func (f File) Key(id string) string {
	if badID(id) {
		sum := sha256.Sum256([]byte(id))
		id = "!" + hex.EncodeToString(sum[:8])
	}
	return f.Machine + "|" + path.Base(f.Path) + "|" + id
}

// badID reports whether id cannot be a ledger key or stand in an answer as it
// is: a bar would split the key, a line break or control character would
// shape the message Striker sends back (a second line reading like a message
// of its own), and a megabyte is no name.
func badID(id string) bool {
	if len(id) > 100 {
		return true
	}
	for _, r := range id {
		if r == '|' || r < 0x20 || r == 0x7f {
			return true
		}
	}
	return false
}

// show is a value an agent wrote, for an answer or a ledger entry: in quotes,
// control characters escaped, at most 60 characters.
func show(s string) string {
	if r := []rune(s); len(r) > 60 {
		return strconv.Quote(string(r[:60]) + "…")
	}
	return strconv.Quote(s)
}

var plainRe = regexp.MustCompile(`^[A-Za-z0-9._#-]{1,60}$`)

// plain is s as it is when it is a short name (an id, a task, a terminal
// name), else show(s). Answers so read as before for what agents normally
// write and cannot be shaped by what they should not.
func plain(s string) string {
	if plainRe.MatchString(s) {
		return s
	}
	return show(s)
}

// splitName gives repo and change of a status file name.
func splitName(name string) (repo, change string) {
	base := strings.TrimSuffix(name, ".json")
	repo, change, _ = strings.Cut(base, "--")
	return repo, change
}

// relayedMachines are the machines with at least one relayed fleet repo
// (one with a user), sorted.
func relayedMachines(f fleet.Fleet) []string {
	seen := map[string]bool{}
	var ms []string
	for _, r := range f.Repos {
		if r.User != "" && r.Machine != "" && !seen[r.Machine] {
			seen[r.Machine] = true
			ms = append(ms, r.Machine)
		}
	}
	sort.Strings(ms)
	return ms
}

// Reader reads the status files with requests, tick after tick. It remembers
// each file's time and size and reads only the files that changed since: a
// folder holds one file per lead and per change ever worked on, nearly all of
// them unchanged from one tick to the next. The zero value is ready.
type Reader struct {
	seen map[string]fileState // by machine and file name
}

type fileState struct {
	stamp    string // find's time and size of the file when it was read
	requests []Request
}

// Read lists, per machine with relayed repos, the status files of its
// status_dir and returns those with requests, sorted by machine and name. A
// file counts however old it is: a request written on Friday is carried out
// on Monday. Only plain files below a megabyte are read (no link an agent put
// there, no pipe, nothing that never ends). Errors (find, read, invalid JSON)
// yield no file: the status report shows them already; a file that could not
// be read is read again at the next tick.
func (rd *Reader) Read(c hc.Client, f fleet.Fleet) []File {
	var files []File
	seen := map[string]fileState{}
	for _, m := range relayedMachines(f) {
		dir, ok := f.StatusDir[m]
		if !ok {
			continue
		}
		// find expands the \n itself; the line is "<time> <size> <name>"
		out, err := c.R.Run("exec", "--on", m, "find", dir, "-maxdepth", "1", "-type", "f", "-name", "*.json",
			"-size", "-1024k", "-printf", `%T@ %s %f\n`)
		if err != nil {
			// the machine did not answer: what is known of its files stays for the next tick
			for k, st := range rd.seen {
				if strings.HasPrefix(k, m+"|") {
					seen[k] = st
				}
			}
			continue
		}
		stamps := map[string]string{}
		var names []string
		for _, l := range strings.Split(string(out), "\n") {
			parts := strings.SplitN(strings.TrimSpace(l), " ", 3)
			if len(parts) != 3 {
				continue
			}
			n := parts[2]
			if strings.HasSuffix(n, ".json") && !strings.ContainsAny(n, `/\`) {
				names = append(names, n)
				stamps[n] = parts[0] + " " + parts[1]
			}
		}
		sort.Strings(names)
		for _, n := range names {
			p := dir + "/" + n
			st, known := rd.seen[m+"|"+n]
			if !known || st.stamp != stamps[n] {
				b, err := c.ReadFile(m, p)
				if err != nil {
					continue // not remembered: read again next time
				}
				st = fileState{stamp: stamps[n], requests: parseRequests(b)}
			}
			seen[m+"|"+n] = st
			if len(st.requests) == 0 {
				continue
			}
			repo, change := splitName(n)
			files = append(files, File{Machine: m, Path: p, Repo: repo, Change: change, Requests: st.requests})
		}
	}
	rd.seen = seen
	return files
}

// Read is one read of the status files without a memory of earlier ones.
func Read(c hc.Client, f fleet.Fleet) []File { return new(Reader).Read(c, f) }

// baselineKey marks in the ledger that a machine's old status files were looked through (Baseline). Its number
// goes up whenever the relay begins to read requests it did not read before (a number as id, for one): an older
// relay recorded none of those, so its mark says nothing about them, and every such request that has stood in an
// old file for weeks would be carried out at the first tick. A relay that finds no mark of its own number makes the
// baseline once more, per machine; what an older relay did record it leaves as it is.
const baselineKey = "!baseline2|"

// oldBaselineKeys are the marks of older relays, dropped when the baseline is made anew.
var oldBaselineKeys = []string{"!baseline|"}

// baselineText is the outcome of a request Baseline found.
const baselineText = "error älter als ein Tag, als das Relay sie zum ersten Mal lesen konnte; nicht ausgeführt"

// Baseline makes the step from a relay that ignored status files not changed within a day to one that counts
// every file safe. Such an old file can hold requests that were never carried out and never recorded (serve was
// off for more than a day back then, or the ledger was started anew). Read without a limit of age they would all
// be carried out at once, weeks late: a coordinator started for a change nobody thinks of any more. So once per
// machine, before its requests are first handled, every request in a file older than a day that the ledger does
// not know is recorded as not carried out. From then on a file counts however old it is. The same step is made
// once more when the relay begins to read requests an older one could not read (baselineKey).
//
// It returns the machines whose requests may be handled, those marked in the ledger, and for every other machine
// why its requests still wait (held): it does not answer now, or one of its old files could not be fetched. A
// file that hc reached and could not read as text (no file any more, no text, no permission) does not hold the
// machine: the relay cannot read its requests either, now or in a later tick, and one such file would keep every
// request of the machine waiting for good. It is named with logf. The error is a failed ledger save.
func Baseline(c hc.Client, f fleet.Fleet, l *Ledger, now time.Time, logf func(string, ...any)) (ready map[string]bool, held map[string]string, err error) {
	ready, held = map[string]bool{}, map[string]string{}
	for _, m := range relayedMachines(f) {
		if l.Has(baselineKey + m) {
			ready[m] = true
			continue
		}
		dir, ok := f.StatusDir[m]
		if !ok {
			held[m] = "fleet.json hat kein status_dir für " + m
			continue
		}
		out, err := c.R.Run("exec", "--on", m, "find", dir, "-maxdepth", "1", "-type", "f", "-name", "*.json",
			"-size", "-1024k", "-mmin", "+1440", "-printf", `%f\n`)
		if err != nil {
			held[m] = fmt.Sprintf("alte Statusdateien nicht auflistbar: %v", err)
			continue
		}
		var found []Entry // by key, put only once every file was looked at
		var keys []string
		for _, n := range strings.Split(string(out), "\n") {
			n = strings.TrimSpace(n)
			if !strings.HasSuffix(n, ".json") || strings.ContainsAny(n, `/\`) {
				continue
			}
			b, err := c.ReadFile(m, dir+"/"+n)
			if err != nil {
				switch hc.ErrorKind(err) {
				case "not_found", "not_text", "io":
					// hc's word about the file itself
					if logf != nil {
						logf("relay: %s: alte Statusdatei %s nicht lesbar, ihre Anfragen bleiben unvermerkt: %v", m, n, err)
					}
					continue
				}
				held[m] = fmt.Sprintf("alte Statusdatei %s nicht geholt: %v", n, err)
				break
			}
			file := File{Machine: m, Path: dir + "/" + n}
			for _, r := range parseRequests(b) {
				if r.ID != "" && !l.Has(file.Key(r.ID)) {
					keys, found = append(keys, file.Key(r.ID)), append(found, Entry{At: now, Outcome: baselineText})
				}
			}
		}
		if held[m] != "" {
			continue
		}
		for i, k := range keys {
			l.Put(k, found[i])
		}
		for _, old := range oldBaselineKeys {
			l.Drop(old + m)
		}
		l.Put(baselineKey+m, Entry{At: now, Outcome: "baseline"})
		if err := l.Save(); err != nil {
			return ready, held, err
		}
		ready[m] = true
	}
	return ready, held, nil
}

// parseRequests reads "requests" of a status file body; an entry that is no
// object is skipped.
func parseRequests(b []byte) []Request {
	b = bytes.TrimSpace(bytes.TrimPrefix(b, []byte("\xEF\xBB\xBF")))
	var v struct {
		Requests []json.RawMessage `json:"requests"`
	}
	if json.Unmarshal(b, &v) != nil {
		return nil
	}
	var rs []Request
	for _, raw := range v.Requests {
		var r Request
		if json.Unmarshal(raw, &r) == nil {
			rs = append(rs, r)
		}
	}
	return rs
}

// Item is a request to carry out.
type Item struct {
	File    File
	Request Request
}

// Dropped is a request Striker refuses, with the reason (German, for the
// answer to the agent).
type Dropped struct {
	File    File
	Request Request
	Reason  string
}

// Filter splits the requests of files into those to carry out and those
// refused with a reason, in file order. Left out silently: requests whose
// key is in the ledger, requests without an id (no key to answer them once
// by) and repeats of an id within a file (only the first counts).
func Filter(f fleet.Fleet, l *Ledger, files []File) (keep []Item, drop []Dropped) {
	for _, fl := range files {
		fileReason := checkFile(f, fl)
		seen := map[string]bool{}
		for _, r := range fl.Requests {
			if r.ID == "" || seen[r.ID] {
				continue
			}
			seen[r.ID] = true
			if l != nil && l.Has(fl.Key(r.ID)) {
				continue
			}
			reason := fileReason
			if reason == "" {
				reason = checkRequest(fl, r)
			}
			if reason != "" {
				drop = append(drop, Dropped{File: fl, Request: r, Reason: reason})
				continue
			}
			keep = append(keep, Item{File: fl, Request: r})
		}
	}
	return keep, drop
}

// checkFile: the file must belong to a relayed fleet repo on its machine,
// a coordinator's file must name a valid change.
func checkFile(f fleet.Fleet, fl File) string {
	relayed := false
	for _, r := range f.Repos {
		if r.Name == fl.Repo && r.Machine == fl.Machine && r.User != "" {
			relayed = true
			break
		}
	}
	if !relayed {
		return "kein weitergeleitetes Fleet-Repo " + plain(fl.Repo) + " auf " + fl.Machine
	}
	if fl.Change != "" && !coord.ValidChange(fl.Change) {
		return "ungültiger Change-Name " + show(fl.Change) + " im Dateinamen"
	}
	return ""
}

func checkRequest(fl File, r Request) string {
	if badID(r.ID) {
		return "ungültige id " + show(r.ID) + " (höchstens 100 Zeichen, kein |, kein Zeilenumbruch)"
	}
	if r.bad != "" {
		return "das Feld " + r.bad + " ist kein Text"
	}
	lead := fl.Change == ""
	switch r.Do {
	case "start-coordinator":
		if !lead {
			return "start-coordinator darf nur der Lead anfragen"
		}
		if !coord.ValidChange(r.Change) {
			return "ungültiger Change-Name " + show(r.Change)
		}
	case "dispatch":
		if lead {
			return "dispatch darf nur ein Koordinator anfragen"
		}
		if !dispatch.ValidRole(r.Role) {
			return "ungültige Rolle " + show(r.Role)
		}
		if strings.TrimSpace(r.Task) == "" {
			return "dispatch ohne task"
		}
	case "send":
		if lead {
			return "send darf nur ein Koordinator anfragen"
		}
		if r.To == "" {
			return "send ohne to"
		}
		if strings.TrimSpace(r.Text) == "" {
			return "send ohne text"
		}
	default:
		return "unbekannte Anfrage " + show(r.Do)
	}
	return ""
}
