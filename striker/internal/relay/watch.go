package relay

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/ploenk42/striker/striker/internal/hc"
	"github.com/ploenk42/striker/striker/internal/lead"
)

const (
	// answerLines: at most this many lines of an agent's last answer.
	answerLines = 40
	// tailLines: at most this many non-blank lines of a screen without an
	// answer (a blocked agent).
	tailLines = 20
	// screenLines is the history Striker reads above an agent's screen: enough
	// that a long answer's ● is usually still in it.
	screenLines = 200
)

// Watcher watches the task agents Striker started or sent to (ledger entries
// with watch and not delivered) and tells their coordinator when one is done,
// blocked or ended. One goroutine per agent address, never two for the same.
// The state lives in the ledger, so Start after a restart resumes the watches.
type Watcher struct {
	C hc.Client
	L *Ledger
	// Timeout of one hc wait in seconds; 600 when zero.
	Timeout int
	// Pause between looks at a blocked agent, and after a wait that brought
	// nothing new; 10 s when zero.
	Pause time.Duration
	// StaleAfter: if an agent Striker sent to has not begun a new turn after
	// this long, the coordinator is told once (the watch goes on); 30 min
	// when zero.
	StaleAfter time.Duration
	// Logf reports what cannot be answered to anyone (a failed ledger save);
	// may be nil.
	Logf func(format string, a ...any)

	mu      sync.Mutex
	running map[string]bool
	wg      sync.WaitGroup
}

// Start watches every agent with an open entry in the ledger that is not
// watched yet. Cheap enough to call on every relay tick.
func (w *Watcher) Start(ctx context.Context) {
	for _, addr := range openAddresses(w.L.Snapshot()) {
		w.Watch(ctx, addr)
	}
}

// Watch starts watching addr unless a watch of it runs already.
func (w *Watcher) Watch(ctx context.Context, addr string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.running == nil {
		w.running = map[string]bool{}
	}
	if w.running[addr] {
		return
	}
	w.running[addr] = true
	w.wg.Add(1)
	go func() {
		defer w.wg.Done()
		w.watch(ctx, addr)
	}()
}

// Wait blocks until all watches have ended.
func (w *Watcher) Wait() { w.wg.Wait() }

func open(e Entry) bool { return e.Watch && !e.Delivered && e.Address != "" }

func openAddresses(m map[string]Entry) []string {
	seen := map[string]bool{}
	var as []string
	for _, e := range m {
		if open(e) && !seen[e.Address] {
			seen[e.Address] = true
			as = append(as, e.Address)
		}
	}
	sort.Strings(as)
	return as
}

// waitResult is what `hc wait <addr> --json` prints (task 1): reason
// "status" with status done or blocked, "exit" with the exit code, or
// "timeout".
type waitResult struct {
	Reason   string  `json:"reason"`
	Status   *string `json:"status"`
	ExitCode *int    `json:"exit_code"`
	Turn     int     `json:"turn"`
}

// unreachableFor is how long a watch goes on asking for an agent hc cannot
// reach (its machine is off, renamed or taken out of hc) before it gives up.
const unreachableFor = 24 * time.Hour

func (w *Watcher) watch(ctx context.Context, addr string) {
	var (
		blockedTold bool      // this blockade was reported
		staleSince  time.Time // first wait that brought only a delivered turn
		staleTold   bool
		failSince   time.Time // first of the waits in a row that hc could not carry out
		fails       int
	)
	var (
		undelivered      int       // messages in a row that did not reach the coordinator
		undeliveredSince time.Time // the first of them
		staleRounds      int       // waits in a row that brought only a delivered turn
	)
	// later is what follows a message to the coordinator that did not get through (hc failed, or the coordinator
	// took none because it is blocked itself): a pause, longer each time. The entries stay open, so the next wait
	// brings the same state again and the message is tried again. After unreachableFor nobody is told any more.
	later := func() {
		if undeliveredSince.IsZero() {
			undeliveredSince = time.Now()
		}
		if time.Since(undeliveredSince) >= unreachableFor {
			w.giveUp(addr, "der Koordinator nahm so lange keine Nachricht an")
			return
		}
		undelivered++
		w.pauseFor(ctx, backoff(w.pauseTime(), undelivered))
	}
	through := func() { undelivered, undeliveredSince = 0, time.Time{} }
	// told sends the agent's result and closes its entries, or tries again later.
	told := func(since time.Time, text string, turn int) {
		if w.finish(addr, since, text, turn) {
			through()
		} else {
			later()
		}
	}
	for w.more(ctx, addr) {
		since := time.Now()
		res, err := w.wait(addr)
		if ctx.Err() != nil {
			continue // more ends it
		}
		// Only hc's own word that the terminal does not exist, from an hc that
		// reaches its machine, ends the watch.
		ended := err != nil && gone(w.C, addr, err)
		if err == nil || ended {
			failSince, fails = time.Time{}, 0
		}
		stale := false
		switch {
		case ended:
			told(since, "ist beendet.", 0)
		case err != nil:
			// A lost connection to the machine is waited out, with longer and
			// longer pauses and not for ever.
			if failSince.IsZero() {
				failSince = time.Now()
			}
			if time.Since(failSince) >= unreachableFor {
				w.giveUp(addr, fmt.Sprintf("so lange nicht erreichbar: %v", err))
				break
			}
			fails++
			w.pauseFor(ctx, backoff(w.pauseTime(), fails))
		case res.Reason == "timeout":
			blockedTold = false // it worked all along: a blockade later is a new one
		case res.Reason == "exit":
			text := "ist beendet."
			if res.ExitCode != nil {
				text = fmt.Sprintf("ist beendet (exit %d).", *res.ExitCode)
			}
			told(since, text, res.Turn)
		case res.Status != nil && *res.Status == "done":
			blockedTold = false
			if last := w.lastTurn(addr); last > 0 && res.Turn <= last {
				// hc wait answers a done agent at once with its current turn:
				// the one delivered already. The agent has not begun the turn
				// for the send yet. Or the agent is gone and another terminal
				// has its address, with turns of its own: looked at now and
				// then, so that such a terminal is not waited on for ever.
				if staleRounds%6 == 0 && w.other(addr) {
					told(since, "ist beendet.", res.Turn)
					break
				}
				staleRounds++
				stale = true
				if staleSince.IsZero() {
					staleSince = time.Now()
				} else if !staleTold && time.Since(staleSince) >= w.staleAfter() {
					// said once; a notice that did not get through is tried again with the next round
					delivered, gone := w.tell(addr, "hat seit der letzten Nachricht keinen neuen Turn begonnen; vielleicht kam sie nicht an. Striker beobachtet weiter.")
					if gone {
						// nobody is left to hear of the agent's result: no reason to wait for it
						w.giveUp(addr, "kein Koordinator mehr da")
						break
					}
					staleTold = delivered
				}
				w.pause(ctx)
				break
			}
			if w.other(addr) {
				told(since, "ist beendet.", res.Turn) // another terminal has its address now: none of its screen
				break
			}
			told(since, "ist fertig. Seine letzte Antwort: "+quoted(LastAnswer(w.screen(addr))), res.Turn)
		case res.Status != nil && *res.Status == "blocked":
			if w.other(addr) {
				told(since, "ist beendet.", res.Turn)
				break
			}
			if !blockedTold {
				delivered, gone := w.tell(addr, "wartet auf eine Eingabe: "+quoted(tail(lines(w.screen(addr)))))
				if gone {
					// nobody is left to answer the agent's question or to hear of it
					w.giveUp(addr, "kein Koordinator mehr da")
					break
				}
				if !delivered {
					// the next wait says "blocked" again at once, and the notice is tried again: the
					// coordinator must hear of it, or both wait for each other
					later()
					break
				}
				blockedTold = true
				through()
			}
			if w.untilUnblocked(ctx, addr) {
				blockedTold = false
			}
		default:
			w.pause(ctx)
		}
		if !stale {
			staleSince, staleTold, staleRounds = time.Time{}, false, 0
		}
	}
}

// backoff is the pause after the n-th failure in a row: base, doubled each
// time, at most five minutes.
func backoff(base time.Duration, n int) time.Duration {
	const max = 5 * time.Minute
	d := base
	for i := 1; i < n && d < max; i++ {
		d *= 2
	}
	if d > max {
		d = max
	}
	return d
}

// quoted is text an agent wrote (its answer, its screen), made safe to stand
// in a message that begins with "[Striker]": every line of it that holds
// "[Striker]" gets a quote mark in front. The leads' and coordinators' briefs
// take a "[Striker]" message that cites the person's answer for an approval;
// a task agent must not be able to write one into its own answer. Wherever
// the mark stands in the line: behind a space of any kind, a list mark or
// emphasis it would still read as a line that begins with it.
func quoted(text string) string {
	ls := strings.Split(text, "\n")
	for i, l := range ls {
		if strings.Contains(l, "[Striker]") {
			ls[i] = "> " + l
		}
	}
	return strings.Join(ls, "\n")
}

// other reports whether the terminal at addr is surely not the watched agent
// any more (see same). When hc cannot say, it is taken for the agent.
func (w *Watcher) other(addr string) bool {
	key, e, ok := w.current(addr)
	if !ok {
		return false
	}
	file, ok := keyFile(key)
	if !ok {
		return false
	}
	is, err := same(w.C, file, e)
	return err == nil && !is
}

// giveUp ends the watches of addr without a result, and says why in the log:
// hc could not reach the agent or its coordinator for unreachableFor, or no
// coordinator is left.
func (w *Watcher) giveUp(addr, why string) {
	for k, e := range w.L.Snapshot() {
		if open(e) && e.Address == addr {
			w.L.Update(k, func(e *Entry) { e.Watch = false })
		}
	}
	if err := w.L.Save(); err != nil && w.Logf != nil {
		w.Logf("relay: Ledger nicht gespeichert: %v", err)
	}
	if w.Logf != nil {
		w.Logf("relay: %s wird nicht mehr beobachtet: %s", addr, why)
	}
}

func (w *Watcher) staleAfter() time.Duration {
	if w.StaleAfter == 0 {
		return 30 * time.Minute
	}
	return w.StaleAfter
}

// notFound reports whether err is hc's answer that the terminal does not
// exist: exit 3 with {"error":{"kind":"not_found",...}} on stderr. Any other
// failure (no line to the machine, an unknown machine, a timeout) says
// nothing about the terminal. For a terminal on another machine see gone.
func notFound(err error) bool { return hc.ErrorKind(err) == "not_found" }

// more reports whether addr still has an open entry; if not (or ctx is
// done) the watch ends and a later Watch may start a new one.
func (w *Watcher) more(ctx context.Context, addr string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	if ctx.Err() == nil {
		for _, e := range w.L.Snapshot() {
			if open(e) && e.Address == addr {
				return true
			}
		}
	}
	delete(w.running, addr)
	return false
}

func (w *Watcher) wait(addr string) (waitResult, error) {
	timeout := w.Timeout
	if timeout == 0 {
		timeout = 600
	}
	var res waitResult
	out, err := w.C.R.Run("wait", addr, "--timeout", strconv.Itoa(timeout), "--json")
	if err != nil {
		return res, err
	}
	if err := json.Unmarshal(out, &res); err != nil {
		return res, fmt.Errorf("hc wait %s: parse: %w", addr, err)
	}
	return res, nil
}

func (w *Watcher) pauseTime() time.Duration {
	if w.Pause == 0 {
		return 10 * time.Second
	}
	return w.Pause
}

func (w *Watcher) pause(ctx context.Context) { w.pauseFor(ctx, w.pauseTime()) }

func (w *Watcher) pauseFor(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}

// untilUnblocked waits until addr is no longer blocked: true once hc get
// shows another state (someone answered it, in its terminal or with a send).
// It returns false without that word (hc get failed or shows no status); the
// next hc wait then tells what holds, and the blockade counts as the same.
func (w *Watcher) untilUnblocked(ctx context.Context, addr string) bool {
	for ctx.Err() == nil {
		w.pause(ctx)
		info, err := w.C.Get(addr)
		if err != nil || info.Status == nil {
			return false
		}
		if info.Status.State != "blocked" {
			return true
		}
	}
	return false
}

func (w *Watcher) screen(addr string) string {
	out, err := w.C.R.Run("read", addr, "--lines", strconv.Itoa(screenLines))
	if err != nil {
		return fmt.Sprintf("(Bildschirm nicht lesbar: %v)", err)
	}
	return string(out)
}

// lastTurn is the highest turn of the agent now at addr whose result was
// delivered. hc gives addresses out again: only the entries of this agent's
// own life count, those from its newest "started" entry on (and of the same
// terminal, where its time of creation is known). An earlier agent's turns at
// the same address would make this one's first results look delivered.
func (w *Watcher) lastTurn(addr string) int {
	snap := w.L.Snapshot()
	var born time.Time
	var created int64
	for _, e := range snap {
		if e.Address == addr && strings.HasPrefix(e.Outcome, "started ") && e.At.After(born) {
			born, created = e.At, e.Created
		}
	}
	last := 0
	for _, e := range snap {
		if e.Address != addr || !e.Delivered || e.At.Before(born) {
			continue
		}
		if created != 0 && e.Created != 0 && e.Created != created {
			continue
		}
		if e.Turn > last {
			last = e.Turn
		}
	}
	return last
}

// current is the newest open entry of addr: its key names the coordinator's
// status file, its name the agent.
func (w *Watcher) current(addr string) (string, Entry, bool) {
	var (
		key   string
		entry Entry
		found bool
	)
	for k, e := range w.L.Snapshot() {
		if open(e) && e.Address == addr && (!found || e.At.After(entry.At)) {
			key, entry, found = k, e, true
		}
	}
	return key, entry, found
}

// tell sends the coordinator of addr "[Striker] <name> (<addr>) <text>".
// delivered: it got the message. gone: there is no coordinator to tell any
// more. Neither: hc failed or the coordinator took no message now (it is
// blocked); a later try may get through.
func (w *Watcher) tell(addr, text string) (delivered, gone bool) {
	key, e, ok := w.current(addr)
	if !ok {
		return false, true
	}
	file, ok := keyFile(key)
	if !ok {
		return false, true
	}
	to, err := coordinator(w.C, file)
	if err != nil {
		return false, false
	}
	if to == "" {
		return false, true
	}
	who := addr
	if e.Name != "" {
		who = e.Name + " (" + addr + ")"
	}
	return w.C.Send(to, lead.Message(who+" "+text)) == nil, false
}

// finish tells the coordinator the agent's result and closes the entries of
// addr written before the wait that brought it began (a send that came in
// meanwhile stays open: its answer is the next turn). Delivered if the
// coordinator got it; if it is gone, nobody is left to tell and the watch
// stops. If the message did not get through for another reason, the entries
// stay open and finish returns false: the result is not lost, the next wait
// brings it again.
func (w *Watcher) finish(addr string, since time.Time, text string, turn int) bool {
	delivered, gone := w.tell(addr, text)
	if !delivered && !gone {
		return false
	}
	for k, e := range w.L.Snapshot() {
		if !open(e) || e.Address != addr || e.At.After(since) {
			continue
		}
		// only these fields, under the ledger's lock: the relay loop may be writing the entry's answer
		w.L.Update(k, func(e *Entry) {
			if delivered {
				e.Delivered, e.Turn = true, turn
			} else {
				e.Watch = false
			}
		})
	}
	if err := w.L.Save(); err != nil && w.Logf != nil {
		w.Logf("relay: Ledger nicht gespeichert: %v", err)
	}
	return true
}

// keyFile is the coordinator's status file of a ledger key
// <machine>|<file>|<id> (a watched agent's entry is always in one).
func keyFile(key string) (File, bool) {
	f, ok := fileOfKey(key)
	return f, ok && f.Change != ""
}

// LastAnswer is the agent's last answer on screen: the lines from the last
// line starting with the answer marker ● up to the end of the answer (a line
// starting with ✻ or ──── or a ❯ prompt), without the marker and the
// two-space indent of its continuation lines, trailing blanks dropped, at
// most the last 40 lines. If the ● scrolled out of the screen, the answer is
// the text before the last ✻ status line (back to a ❯ prompt or the top). A
// screen with neither (a blocked agent's dialog) gives its last non-blank
// lines. A right column beside the chat (Claude's diff panel) is cut off.
func LastAnswer(screen string) string {
	ls := lines(screen)
	start, status := -1, -1
	for i := len(ls) - 1; i >= 0; i-- {
		t := strings.TrimLeft(ls[i], " ")
		if strings.HasPrefix(t, "●") {
			start = i
			break
		}
		if strings.HasPrefix(t, "✻") {
			status = i
		}
	}
	var block []string
	switch {
	case start >= 0:
		block = []string{strings.TrimSpace(strings.TrimPrefix(strings.TrimLeft(ls[start], " "), "●"))}
		for _, l := range ls[start+1:] {
			if answerEnd(l) {
				break
			}
			block = append(block, strings.TrimPrefix(l, "  "))
		}
	case status >= 0:
		from := 0
		for i := status - 1; i >= 0; i-- {
			if answerEnd(ls[i]) {
				from = i + 1
				break
			}
		}
		for _, l := range ls[from:status] {
			block = append(block, strings.TrimPrefix(l, "  "))
		}
		for len(block) > 0 && strings.TrimSpace(block[0]) == "" {
			block = block[1:]
		}
	default:
		return tail(ls)
	}
	for len(block) > 0 && strings.TrimSpace(block[len(block)-1]) == "" {
		block = block[:len(block)-1]
	}
	if len(block) > answerLines {
		block = block[len(block)-answerLines:]
	}
	return strings.Join(block, "\n")
}

// answerEnd: a ✻ status line, a ──── rule or a ❯ prompt ends an answer.
func answerEnd(l string) bool {
	t := strings.TrimSpace(l)
	return strings.HasPrefix(t, "✻") || strings.HasPrefix(t, "────") || strings.HasPrefix(t, "❯")
}

// lines splits a screen into lines without trailing white space and without
// a right column (see panelColumn).
func lines(screen string) []string {
	ls := strings.Split(screen, "\n")
	for i, l := range ls {
		ls[i] = strings.TrimRight(l, " \t\r")
	}
	c := panelColumn(ls)
	if c < 0 {
		return ls
	}
	for i, l := range ls {
		rs := []rune(l)
		if len(rs) > c && rs[c] == '│' {
			ls[i] = strings.TrimRight(string(rs[:c]), " ")
		}
	}
	return ls
}

// panelMinColumn: a right column starts at least this far right; a │ further
// left (a table in an answer) is never taken for one.
const panelMinColumn = 40

// panelColumn finds the separator of a right column beside the chat, as
// Claude draws its diff panel in a wide terminal: a │ after a space in the
// same column (in runes) of at least half the non-blank lines, at least two,
// and at least panelMinColumn from the left. -1 if there is none. A line
// whose text fills the chat up to the column has no space before its │; it is
// cut all the same.
func panelColumn(ls []string) int {
	count := map[int]int{}
	nonBlank := 0
	for _, l := range ls {
		if strings.TrimSpace(l) == "" {
			continue
		}
		nonBlank++
		rs := []rune(l)
		for i := panelMinColumn; i < len(rs); i++ {
			if rs[i] == '│' && rs[i-1] == ' ' {
				count[i]++
			}
		}
	}
	best, n := -1, 0
	for c, k := range count {
		if k > n || (k == n && c < best) {
			best, n = c, k
		}
	}
	if n < 2 || 2*n < nonBlank {
		return -1
	}
	return best
}

// tail is the last non-blank lines, at most tailLines.
func tail(ls []string) string {
	var keep []string
	for _, l := range ls {
		if strings.TrimSpace(l) != "" {
			keep = append(keep, l)
		}
	}
	if len(keep) > tailLines {
		keep = keep[len(keep)-tailLines:]
	}
	return strings.Join(keep, "\n")
}
