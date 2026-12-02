package relay

import (
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"github.com/ploenk42/striker/striker/internal/coord"
	"github.com/ploenk42/striker/striker/internal/dispatch"
	"github.com/ploenk42/striker/striker/internal/fleet"
	"github.com/ploenk42/striker/striker/internal/gitrepo"
	"github.com/ploenk42/striker/striker/internal/hc"
	"github.com/ploenk42/striker/striker/internal/lead"
	"github.com/ploenk42/striker/striker/internal/openspec"
)

// refuse is an error whose text is the reason given to the agent.
func refuse(format string, a ...any) error { return fmt.Errorf(format, a...) }

// notNow is a failure of hc itself before anything was started: Striker could
// not even look, or hc lost the machine on the way. The request stays open
// and the next tick tries again; a refusal would use up the id for a fault
// the requester did not cause, and could not be delivered through the same hc
// anyway. Not for ever (retryFor).
type notNow struct{ error }

// answerFor is how long Striker keeps trying to deliver an answer to a
// requester hc reaches (it is blocked, or hc fails some other way). While hc
// has no line to the requester's machine the answer waits unreachableFor.
const answerFor = time.Hour

// retryFor is how long a request stays open while hc fails before anything
// was started. After that the failure is recorded and answered like any
// other: a fault that stays is an answer after all, and a requester must not
// wait on it without a word.
const retryFor = 10 * time.Minute

// retryTries is how often such a request is tried at least before it is
// given up. While its machine is away no file of it is read and it is not
// tried at all: that time must not end it at the first try after the machine
// is back, when hc may not have its line yet.
const retryTries = 6

// gone reports whether err is hc's word that the terminal at addr is no more
// (hc.Client.Gone).
func gone(c hc.Client, addr string, err error) bool { return c.Gone(addr, err) }

// Act carries out request r of file (one Filter kept): start-coordinator,
// dispatch or send. A request already in the ledger is skipped.
//
// The ledger is written twice. First a "pending" entry, before anything is
// started: if serve ends in the middle, the next serve finds it and tells the
// requester that the request was cut short (Resume), instead of carrying it
// out a second time. Then the outcome, with the answer for the requester. The
// answer stays in the entry until it has reached the requester; Answer sends
// what is still open, tick after tick, so an answer is not lost because hc
// failed once or the requester was blocked at that moment.
//
// run executes herdr-app commands, briefs is the folder of the brief
// templates. The returned error is only a failed ledger save: a failed request
// is an "error" outcome and answer.
func Act(c hc.Client, run func(...string) ([]byte, error), f fleet.Fleet, briefs string, l *Ledger, file File, r Request) error {
	key := file.Key(r.ID)
	if l.Has(key) {
		return nil
	}
	l.Put(key, Entry{At: time.Now(), Outcome: pending})
	if err := l.Save(); err != nil {
		l.Drop(key) // nothing was started: the next tick finds the request new
		return err
	}
	var (
		e      Entry
		answer string
		err    error
	)
	switch r.Do {
	case "start-coordinator":
		var addr string
		addr, err = coord.Start(c, run, f, file.Repo, r.Change, filepath.Join(briefs, "coordinator.md"))
		e.Address = addr
		var waits *coord.NotReadyError
		var owed *coord.BriefError
		switch {
		case err == nil:
			answer = fmt.Sprintf("Anfrage %s: Koordinator für %s läuft als %s.", plain(r.ID), r.Change, addr)
		case errors.As(err, &waits):
			// Started and labelled, but in front of a dialog (the folder's trust question, a login): that is
			// no failure of the request, and the lead could not act on one. The brief is owed and Briefs
			// sends it once the coordinator is ready; until then the board shows the coordinator as blocked.
			e.Brief, err = r.Change, nil
			answer = fmt.Sprintf("Anfrage %s: Koordinator für %s läuft als %s, wartet aber noch auf eine Eingabe des Menschen (Status %s). Striker schickt ihm die Einweisung, sobald er bereit ist.",
				plain(r.ID), r.Change, addr, waits.State)
		case errors.As(err, &owed):
			// Started and labelled, but the brief did not reach it (hc failed after the start). A refusal would
			// be a dead end: the coordinator runs, so a new request for it is refused too. The brief is owed.
			e.Brief, err = r.Change, nil
			answer = fmt.Sprintf("Anfrage %s: Koordinator für %s läuft als %s; die Einweisung kam noch nicht an, Striker schickt sie nach.",
				plain(r.ID), r.Change, addr)
		case addr == "" && hc.Unreached(err):
			err = notNow{err} // hc lost the machine before anything was started
		}
	case "dispatch":
		e, err = startAgent(c, f, file, r)
		if err == nil {
			answer = fmt.Sprintf("Anfrage %s: %s läuft als %s.", plain(r.ID), e.Name, e.Address)
		}
	case "send":
		e, err = send(c, l, file, r)
		if err == nil {
			answer = fmt.Sprintf("Anfrage %s: an %s (%s) geschickt.", plain(r.ID), e.Name, e.Address)
		}
	default:
		err = refuse("unbekannte Anfrage %s", show(r.Do))
	}
	// Nothing was started and hc itself failed (it could not look, or lost the machine before the start): not
	// the requester's fault and no answer to its request. The request stays open for the next tick, for
	// retryFor at most, and retryTries at least.
	var later notNow
	if errors.As(err, &later) {
		if since, n := l.retrying(key); since < retryFor || n < retryTries {
			l.Drop(key)
			return l.Save()
		}
	}
	l.tried(key)
	e.At = time.Now()
	if err != nil {
		reason := strings.TrimSpace(err.Error())
		e.Outcome, e.Watch = "error "+reason, false
		answer = refusedText(r.ID, reason)
	} else if e.Outcome == "" {
		e.Outcome = "started " + e.Address
	}
	e.Answer = answer
	l.Put(key, e)
	if err := l.Save(); err != nil {
		return err
	}
	return deliver(c, l, key)
}

// Reject records a request Filter refused and answers its requester once
// (later ticks skip it by its key). A file of no relayed repo gets the entry
// but no answer: whoever wrote it is no agent Striker relays for.
func Reject(c hc.Client, l *Ledger, f fleet.Fleet, d Dropped) error {
	if d.Request.ID == "" {
		return nil // Filter skips these; nobody to answer, no key
	}
	key := d.File.Key(d.Request.ID)
	if l.Has(key) {
		return nil
	}
	e := Entry{At: time.Now(), Outcome: "error " + d.Reason}
	if checkFile(f, d.File) == "" {
		e.Answer = refusedText(d.Request.ID, d.Reason)
	}
	l.Put(key, e)
	if err := l.Save(); err != nil {
		return err
	}
	return deliver(c, l, key)
}

// Resume closes the requests a serve before this one left "pending": it ended
// while it carried them out, and whether the agent was started is not known.
// The requester is told so and decides (a new id starts a new attempt); to
// carry the request out again by itself could put two agents into one
// worktree. The error is a failed ledger save.
func Resume(l *Ledger) error {
	changed := false
	for k, e := range l.Snapshot() {
		if e.Outcome != pending {
			continue
		}
		id := k[strings.LastIndex(k, "|")+1:]
		reason := "Striker wurde beendet, während er die Anfrage ausführte; ob sie noch wirkte, ist nicht bekannt. Prüfe den Stand und stelle sie bei Bedarf mit neuer id noch einmal"
		// the answer's time starts now: measured from when the request was begun (a night ago, perhaps), it
		// would be given up at the first try that fails
		e.At, e.Outcome, e.Watch, e.Answer = time.Now(), "error "+reason, false, refusedText(id, reason)
		l.Put(k, e)
		changed = true
	}
	if !changed {
		return nil
	}
	return l.Save()
}

// briefFor is how long Striker waits for a coordinator to become ready for
// its brief.
const briefFor = 24 * time.Hour

// Briefs sends the briefs still owed: to each coordinator that was started
// in front of a dialog and is ready now (neither blocked nor working). One
// that is gone (its program ended, or another terminal has its address now),
// or did not become ready within briefFor gets none, and the requester, told
// before that the brief would follow, hears that it will not. The error is a
// failed ledger save.
func Briefs(c hc.Client, f fleet.Fleet, briefs string, l *Ledger, logf func(string, ...any)) error {
	for k, e := range l.Snapshot() {
		if e.Brief == "" {
			continue
		}
		file, ok := fileOfKey(k)
		drop, sent, why := !ok || e.Address == "", false, ""
		const isGone = "ist beendet, bevor er seine Einweisung bekam; für %s läuft keiner"
		if !drop && time.Since(e.At) >= briefFor {
			drop, why = true, "wurde in 24 Stunden nicht bereit (er wartet noch auf eine Eingabe oder arbeitet); Striker schickt ihm die Einweisung nicht mehr"
		}
		if !drop {
			info, err := c.Get(e.Address)
			switch {
			case err != nil:
				if gone(c, e.Address, err) {
					drop, why = true, fmt.Sprintf(isGone, e.Brief)
				}
			case info.Finished(), info.Labels["striker.coordinator"] != e.Brief || info.Labels["striker.repo"] != file.Repo:
				drop, why = true, fmt.Sprintf(isGone, e.Brief) // ended, or another terminal has the address now
			case info.Status != nil && (info.Status.State == "blocked" || info.Status.State == "working"):
				// still not ready
			default:
				err := coord.Brief(c, f, file.Repo, e.Brief, e.Address, filepath.Join(briefs, "coordinator.md"))
				switch {
				case err == nil:
					sent = true
				case gone(c, e.Address, err):
					drop, why = true, fmt.Sprintf(isGone, e.Brief)
				case logf != nil:
					logf("relay: Einweisung für %s (%s): %v", e.Brief, e.Address, err)
				}
			}
		}
		if !drop && !sent {
			continue
		}
		if drop && logf != nil {
			logf("relay: Koordinator %q für %s bekommt keine Einweisung mehr: %s", e.Address, e.Brief, why)
		}
		l.Update(k, func(e *Entry) {
			e.Brief = ""
			if why != "" {
				// the answer's time starts now (deliver measures answerFor from it)
				id := k[strings.LastIndex(k, "|")+1:]
				e.At, e.Answer, e.Unreached = time.Now(), fmt.Sprintf("Anfrage %s: Der Koordinator %s %s.", plain(id), e.Address, why), nil
			}
		})
		if err := l.Save(); err != nil {
			return err
		}
		if why != "" {
			if err := deliver(c, l, k); err != nil {
				return err
			}
		}
	}
	return nil
}

// Answer sends every answer that has not reached its requester yet. The
// error is a failed ledger save.
func Answer(c hc.Client, l *Ledger) error {
	for k, e := range l.Snapshot() {
		if e.Answer == "" {
			continue
		}
		if err := deliver(c, l, k); err != nil {
			return err
		}
	}
	return nil
}

// deliver sends the open answer of the entry at key to its requester with
// striker send semantics and clears it once it arrived. A requester that is
// gone gets nothing, and neither does one that took no message for answerFor
// (or whose machine hc did not reach for unreachableFor): the answer is
// dropped. While hc fails or the requester takes no message (it is blocked),
// the answer stays for the next tick. The error is a failed ledger save.
func deliver(c hc.Client, l *Ledger, key string) error {
	e, ok := l.Get(key)
	if !ok || e.Answer == "" {
		return nil
	}
	file, ok := fileOfKey(key)
	done, cut := !ok, false
	if ok {
		addr, err := requester(c, file)
		switch {
		case err != nil:
			// hc could not say: try again
		case addr == "":
			done = true // nobody to tell
		default:
			err = c.Send(addr, lead.Message(e.Answer))
			done = err == nil
		}
		// A machine hc has no line to is not a requester that takes no message: its agents run on, and when
		// the line is back they still wait for this answer. That is waited out like an agent's result.
		cut = err != nil && hc.Unreached(err)
	}
	if !done {
		// unreachableFor in all; the hour for a requester that takes no message counts from the last try that did
		// not reach its machine, for the time the machine was away is no time the requester refused anything
		if cut && (e.Unreached == nil || time.Since(*e.Unreached) >= time.Minute) {
			now := time.Now()
			l.Update(key, func(e *Entry) { e.Unreached = &now })
			if err := l.Save(); err != nil {
				return err
			}
		}
		from := e.At
		if e.Unreached != nil && e.Unreached.After(from) {
			from = *e.Unreached
		}
		if time.Since(e.At) < unreachableFor && (cut || time.Since(from) < answerFor) {
			return nil
		}
	}
	// only the answer: a watcher may have written the entry's other fields while hc was out
	l.Update(key, func(e *Entry) { e.Answer, e.Unreached = "", nil })
	return l.Save()
}

// fileOfKey is the status file of a ledger key <machine>|<file>|<id>: a
// lead's or a coordinator's. Its path is only the file name, enough for
// File.Key and the requester.
func fileOfKey(key string) (File, bool) {
	parts := strings.SplitN(key, "|", 3)
	if len(parts) != 3 || !strings.HasSuffix(parts[1], ".json") {
		return File{}, false
	}
	repo, change := splitName(parts[1])
	return File{Machine: parts[0], Path: parts[1], Repo: repo, Change: change}, true
}

func refusedText(id, reason string) string {
	reason = strings.TrimSpace(reason)
	if !strings.HasSuffix(reason, ".") {
		reason += "."
	}
	return fmt.Sprintf("Anfrage %s abgelehnt: %s", plain(id), reason)
}

// requester finds the agent that wrote file on its machine: the lead
// (striker.lead=<repo>) or the coordinator (striker.coordinator=<change> with
// striker.repo=<repo>). "" if none runs. An error means hc could not say:
// the call failed, or hc has no line to the machine at the moment. It then
// lists none of the machine's terminals (hc.Cut); taking that for "gone"
// would drop answers and end watches with every short loss of the line.
func requester(c hc.Client, file File) (string, error) {
	if file.Change != "" {
		return coordinator(c, file)
	}
	ts, cut, err := c.ListLabelOn(file.Machine, "striker.lead", file.Repo)
	if err != nil {
		return "", err
	}
	if len(ts) > 0 {
		return ts[0].Address, nil
	}
	if cut {
		return "", &hc.CutError{Machine: file.Machine}
	}
	return "", nil
}

// coordinator is the address of the coordinator that writes file; "" if none
// runs. An error means hc could not say (see requester).
func coordinator(c hc.Client, file File) (string, error) {
	ts, cut, err := c.ListLabelOn(file.Machine, "striker.coordinator", file.Change)
	if err != nil {
		return "", err
	}
	var failed error
	for _, t := range ts {
		info, err := c.Get(t.Address)
		if err != nil {
			if !gone(c, t.Address, err) {
				failed = err // it may be this one: "none" would be a guess
			}
			continue
		}
		if info.Labels["striker.repo"] == file.Repo {
			return t.Address, nil
		}
	}
	if failed == nil && cut {
		failed = &hc.CutError{Machine: file.Machine}
	}
	return "", failed
}

// same reports whether the terminal at e's address is still the agent of
// entry e of file: its labels name the change and the agent, and it was made
// when the agent was (if Striker noted that). hc gives addresses out again,
// for one after the machine restarted; whatever sits at an old address then
// must get no text sent and have none of its screen passed on. An error means
// hc could not say.
func same(c hc.Client, file File, e Entry) (bool, error) {
	info, err := c.Get(e.Address)
	if err != nil {
		if gone(c, e.Address, err) {
			return false, nil
		}
		if notFound(err) { // the word of an hc that has no line to the machine
			m, _, _ := strings.Cut(e.Address, "/")
			err = &hc.CutError{Machine: m}
		}
		return false, err
	}
	if e.Created != 0 && info.CreatedMs != 0 && info.CreatedMs != e.Created {
		return false, nil
	}
	if info.Labels["striker.topic"] != file.Change {
		return false, nil
	}
	if e.Name != "" && info.Labels["striker.role"]+"-"+info.Labels["striker.task"] != e.Name {
		return false, nil
	}
	return true, nil
}

// maxAgents is how many task agents of one change may run at once. A
// coordinator that asks for more is refused: each agent is a Claude session
// of its own, and a list of requests gone wrong must not start them by the
// hundred.
const maxAgents = 12

// startAgent starts task agent r.Role for r.Task of the coordinator's change
// in its worktree, as a sub-agent of the coordinator.
func startAgent(c hc.Client, f fleet.Fleet, file File, r Request) (Entry, error) {
	parent, err := coordinator(c, file)
	if err != nil {
		return Entry{}, notNow{fmt.Errorf("Koordinator von %s nicht lesbar: %v", file.Change, err)}
	}
	if parent == "" {
		return Entry{}, refuse("kein laufender Koordinator für %s von %s auf %s", file.Change, file.Repo, file.Machine)
	}
	p, err := coord.FindWorktree(c, f, file.Repo, file.Change)
	if err != nil {
		if hc.Unreached(err) { // not "your change has no worktree": hc lost the machine while it looked
			return Entry{}, notNow{err}
		}
		return Entry{}, err
	}
	// only this change's folder: its tasks and their plan sections, not the whole store
	ch, found, err := openspec.ReadChange(gitrepo.Repo{R: p.Repo.R, Dir: p.Worktree}, "", file.Change)
	if err != nil {
		if hc.Unreached(err) {
			return Entry{}, notNow{err}
		}
		return Entry{}, refuse("openspec im Worktree %s nicht lesbar: %v", p.Worktree, err)
	}
	if !found {
		return Entry{}, refuse("kein aktiver Change %s im Worktree %s", file.Change, p.Worktree)
	}
	t, err := dispatch.ResolveChange(ch, r.Task)
	if err != nil {
		return Entry{}, refuse("kein Task %s im Change %s", plain(strings.TrimSpace(r.Task)), ch.Name)
	}
	name := r.Role + "-" + t.ID
	// hc lists the terminals that run; ended ones are hidden
	live, cut, err := c.ListLabelOn(file.Machine, "striker.topic", file.Change)
	if err == nil && cut {
		err = &hc.CutError{Machine: file.Machine}
	}
	if err != nil {
		return Entry{}, notNow{fmt.Errorf("Task-Agents von %s nicht lesbar: %v", file.Change, err)}
	}
	n := len(live)
	if n >= maxAgents {
		return Entry{}, refuse("für %s laufen schon %d Task-Agents (höchstens %d); warte, bis einer fertig ist", file.Change, n, maxAgents)
	}
	argv := dispatch.RemoteCommandChange(r.Role, file.Repo, ch, t, p.Machine, p.User, p.Worktree, parent)
	out, err := c.R.Run(argv...)
	if err != nil {
		// hc's word that it has no line to the machine: nothing was started. A call that timed out says no such
		// thing (the agent may be starting), so that one is an outcome and the coordinator looks.
		if hc.ErrorKind(err) == "unavailable" {
			return Entry{}, notNow{err}
		}
		return Entry{}, fmt.Errorf("hc run scheiterte: %v", err)
	}
	// hc run --bg prints the new terminal as one JSON object; with --on its
	// address carries the machine already, a bare one gets it prepended so
	// ledger, answer and watch have the full address.
	var made hc.Terminal
	if err := json.Unmarshal(out, &made); err != nil || made.Address == "" {
		return Entry{}, fmt.Errorf("hc run gab keine Adresse zurück: %s", strings.TrimSpace(string(out)))
	}
	addr := made.Address
	if hc.IsLocal(addr) {
		addr = p.Machine + "/" + addr
	}
	e := Entry{Outcome: "started " + addr, Address: addr, Name: name, Watch: true}
	if info, err := c.Get(addr); err == nil {
		e.Created = info.CreatedMs
	}
	return e, nil
}

// send passes r.Text to the task agent r.To, which Striker must have started
// for this coordinator (a dispatch entry of the same status file) and which
// must still be the terminal at that address.
func send(c hc.Client, l *Ledger, file File, r Request) (Entry, error) {
	prefix := file.Key("")
	var agent Entry
	for k, e := range l.Snapshot() {
		if strings.HasPrefix(k, prefix) && e.Name == r.To && strings.HasPrefix(e.Outcome, "started ") && e.Address != "" && !e.At.Before(agent.At) {
			agent = e
		}
	}
	addr := agent.Address
	if addr == "" {
		return Entry{}, refuse("%s hat Striker nicht für diesen Koordinator gestartet", plain(r.To))
	}
	ok, err := same(c, file, agent)
	if err != nil {
		if hc.Unreached(err) { // nothing was sent, and hc could not look at the agent
			return Entry{}, notNow{err}
		}
		return Entry{Address: addr, Name: r.To}, fmt.Errorf("an %s (%s) nicht zugestellt: %v", r.To, addr, err)
	}
	if !ok {
		return Entry{Address: addr, Name: r.To}, refuse("%s (%s) läuft nicht mehr", r.To, addr)
	}
	if err := c.Send(addr, lead.Message(r.Text)); err != nil {
		return Entry{Address: addr, Name: r.To}, fmt.Errorf("an %s (%s) nicht zugestellt: %v", r.To, addr, err)
	}
	return Entry{Outcome: "sent", Address: addr, Name: r.To, Watch: true, Created: agent.Created}, nil
}
