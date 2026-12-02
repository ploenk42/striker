package relay

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/ploenk42/striker/striker/internal/fleet"
	"github.com/ploenk42/striker/striker/internal/hc"
)

// findOld lists the status files not changed within a day (Baseline).
const findOld = `exec --on remote1 find /var/lib/striker/status -maxdepth 1 -type f -name *.json -size -1024k -mmin +1440 -printf %f\n`

// The first relay that counts every file looks through the old ones once: a request in a file older than a day
// that the ledger does not know is recorded, not carried out. After that a file counts however old it is.
func TestBaseline(t *testing.T) {
	now := time.Unix(1796100000, 0)
	f := &fakeHC{out: map[string]any{
		findOld: "alpha.json\nlcars.json\n",
		"file read --on remote1 /var/lib/striker/status/alpha.json": `{"requests":[
			{"id":"c-old","do":"start-coordinator","change":"old"},{"id":"c-done","do":"start-coordinator","change":"done"}]}`,
		"file read --on remote1 /var/lib/striker/status/lcars.json": `{"task":"idle"}`,
	}}
	l := newLedger(t)
	l.Put("remote1|alpha.json|c-done", Entry{Outcome: "started remote1/t2b", Address: "remote1/t2b"})
	ready, held, err := Baseline(hc.Client{R: f}, testFleet, l, now, nil)
	if err != nil || !ready["remote1"] || len(ready) != 1 || len(held) != 0 {
		t.Fatalf("ready %v held %v err %v", ready, held, err)
	}
	if e := saved(t, l, "remote1|alpha.json|c-old"); e.Outcome != baselineText || e.Watch || e.Answer != "" {
		t.Fatalf("old request %+v", e)
	}
	if e := saved(t, l, "remote1|alpha.json|c-done"); e.Outcome != "started remote1/t2b" {
		t.Fatalf("a request that was carried out was touched: %+v", e)
	}
	// once per machine: the next time nothing is asked
	n := len(f.callsNow())
	if ready, _, err = Baseline(hc.Client{R: f}, testFleet, l, now, nil); err != nil || !ready["remote1"] || len(f.callsNow()) != n {
		t.Fatalf("second time: ready %v err %v calls %q", ready, err, f.callsNow()[n:])
	}
	// the old request is in the ledger: a tick does not carry it out
	fl := leadFile
	fl.Requests = []Request{{ID: "c-old", Do: "start-coordinator", Change: "old"}}
	if keep, drop := Filter(testFleet, l, []File{fl}); len(keep)+len(drop) != 0 {
		t.Fatalf("the old request is still handled: %+v %+v", keep, drop)
	}

	// a relay before this one could not read a number as id: its mark says nothing of such requests, so the
	// baseline is made once more; what that relay recorded stays as it is
	f.out["file read --on remote1 /var/lib/striker/status/alpha.json"] = `{"requests":[{"id":7,"do":"start-coordinator","change":"rb"},
		{"id":"c-done","do":"start-coordinator","change":"done"}]}`
	up := newLedger(t)
	up.Put("!baseline|remote1", Entry{Outcome: "baseline"})
	up.Put("remote1|alpha.json|c-done", Entry{Outcome: "started remote1/t2b", Address: "remote1/t2b"})
	if ready, held, err := Baseline(hc.Client{R: f}, testFleet, up, now, nil); err != nil || !ready["remote1"] || len(held) != 0 {
		t.Fatalf("after an update: ready %v held %v err %v", ready, held, err)
	}
	if e := saved(t, up, "remote1|alpha.json|7"); e.Outcome != baselineText {
		t.Errorf("an old request only this relay can read: %+v", e)
	}
	if e := saved(t, up, "remote1|alpha.json|c-done"); e.Outcome != "started remote1/t2b" {
		t.Errorf("a request that was carried out was touched: %+v", e)
	}
	if up.Has("!baseline|remote1") || !up.Has(baselineKey+"remote1") {
		t.Errorf("marks after the update: %v", up.Snapshot())
	}

	// a machine that does not answer, or a file hc could not fetch (the line went, the call timed out): not
	// ready, nothing marked or recorded, asked again, and the reason is given
	const alphaFile = "file read --on remote1 /var/lib/striker/status/alpha.json"
	const lcarsFile = "file read --on remote1 /var/lib/striker/status/lcars.json"
	oldRequest := `{"requests":[{"id":"c-old","do":"start-coordinator","change":"old"}]}`
	for name, out := range map[string]map[string]any{
		"unreachable":    {findOld: lost("exec")},
		"line lost":      {findOld: "alpha.json\nlcars.json\n", alphaFile: oldRequest, lcarsFile: lost("file", "read")},
		"read timed out": {findOld: "alpha.json\n", alphaFile: &hc.ExecError{Args: []string{"file", "read"}, Err: errors.New("hc file: timed out after 30s"), Timeout: true}},
	} {
		l2 := newLedger(t)
		ready, held, err := Baseline(hc.Client{R: &fakeHC{out: out}}, testFleet, l2, now, nil)
		if err != nil || len(ready) != 0 || len(l2.Snapshot()) != 0 || held["remote1"] == "" {
			t.Errorf("%s: ready %v held %v err %v ledger %+v", name, ready, held, err, l2.Snapshot())
		}
	}
}

// One old file that hc reached and could not read (no permission, no text, gone meanwhile) must not keep every
// request of the machine waiting for good: the relay cannot read that file's requests in any tick. It is named
// in the log and the rest of the baseline is done.
func TestBaselineSkipsAFileNobodyCanRead(t *testing.T) {
	now := time.Unix(1796100000, 0)
	for _, kind := range []string{"io", "not_text", "not_found"} {
		t.Run(kind, func(t *testing.T) {
			f := &fakeHC{out: map[string]any{
				findOld: "alpha.json\nlcars.json\n",
				"file read --on remote1 /var/lib/striker/status/alpha.json": &hc.ExecError{Args: []string{"file", "read"}, Err: errors.New("exit status 1"),
					Stderr: `{"error":{"kind":"` + kind + `","message":"x"}}` + "\n"},
				"file read --on remote1 /var/lib/striker/status/lcars.json": `{"requests":[{"id":"c-old","do":"start-coordinator","change":"old"}]}`,
			}}
			l := newLedger(t)
			var log []string
			ready, held, err := Baseline(hc.Client{R: f}, testFleet, l, now, func(format string, a ...any) { log = append(log, fmt.Sprintf(format, a...)) })
			if err != nil || !ready["remote1"] || len(held) != 0 {
				t.Fatalf("ready %v held %v err %v", ready, held, err)
			}
			if e := saved(t, l, "remote1|lcars.json|c-old"); e.Outcome != baselineText {
				t.Fatalf("the readable file's old request: %+v", e)
			}
			if len(log) != 1 || !strings.Contains(log[0], "alpha.json") {
				t.Fatalf("log %q", log)
			}
		})
	}
}

// Why a machine's requests wait is logged, but not with every tick.
func TestTickSaysWhyAMachineWaitsOnce(t *testing.T) {
	f := &fakeHC{out: map[string]any{findOld: lost("exec"), findRemote1: ""}}
	var log []string
	r := &Relay{C: hc.Client{R: f}, Fleet: func() fleet.Fleet { return testFleet }, L: newLedger(t),
		Logf: func(format string, a ...any) { log = append(log, fmt.Sprintf(format, a...)) }}
	for i := 0; i < 3; i++ {
		if err := r.Tick(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	if len(log) != 1 || !strings.Contains(log[0], "remote1") || !strings.Contains(log[0], "warten") {
		t.Fatalf("log %q", log)
	}
	// after sayAgain the line may come again
	for l := range r.said {
		r.said[l] = time.Now().Add(-2 * sayAgain)
	}
	if err := r.Tick(context.Background()); err != nil || len(log) != 2 {
		t.Fatalf("after an hour: %v log %q", err, log)
	}
}

// A tick sends what is still owed before it reads new requests: the answers that did not arrive and the briefs
// of coordinators that were not ready. And Run closes what the serve before left pending, before the first tick.
func TestTickSendsWhatIsOwedAndRunResumes(t *testing.T) {
	briefs := t.TempDir()
	if err := os.WriteFile(filepath.Join(briefs, "coordinator.md"), []byte("Brief {repo} {change}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	l := baselined(t)
	l.Put("remote1|alpha.json|c-rb", Entry{At: time.Now(), Outcome: "started remote1/t2b", Address: "remote1/t2b", Brief: "rb",
		Answer: "Anfrage c-rb: Koordinator für rb läuft als remote1/t2b."})
	l.Put("remote1|alpha.json|c-cut", Entry{At: time.Now().Add(-time.Hour), Outcome: pending})
	answer := "send remote1/t1 [Striker] Anfrage c-rb: Koordinator für rb läuft als remote1/t2b."
	f := &fakeHC{out: map[string]any{
		findRemote1:                            "",
		"ls --label striker.lead=alpha --json": `{"terminals":[{"address":"remote1/t1"}]}`,
		answer:                                 "",
		"get remote1/t2b --json":               `{"address":"remote1/t2b","labels":{"striker.coordinator":"rb","striker.repo":"alpha"},"status":{"state":"idle"}}`,
		"send remote1/t2b Brief alpha rb":      "",
	}, prefixOK: "send remote1/t1 [Striker] Anfrage c-cut abgelehnt: Striker wurde beendet"}
	r := &Relay{C: hc.Client{R: f}, Herdr: (&fakeHerdr{}).run, Fleet: func() fleet.Fleet { return testFleet }, Briefs: briefs, L: l}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { r.Run(ctx, time.Hour); close(done) }()
	for count(f.callsNow(), findRemote1) == 0 { // the tick reads the status files last
		time.Sleep(time.Millisecond)
	}
	cancel()
	<-done
	sends := f.sends()
	sort.Strings(sends) // the answers go out in the ledger's order, which is none
	if len(sends) != 3 || !strings.HasPrefix(sends[0], "send remote1/t1 [Striker] Anfrage c-cut abgelehnt: Striker wurde beendet") ||
		sends[1] != answer || sends[2] != "send remote1/t2b Brief alpha rb" {
		t.Fatalf("sends %q", sends)
	}
	if e := saved(t, l, "remote1|alpha.json|c-rb"); e.Answer != "" || e.Brief != "" {
		t.Fatalf("still owed: %+v", e)
	}
	if e := saved(t, l, "remote1|alpha.json|c-cut"); !strings.HasPrefix(e.Outcome, "error Striker wurde beendet") || e.Answer != "" {
		t.Fatalf("the pending request: %+v", e)
	}
}

// A tick handles no request of a machine whose old files were not looked through yet.
func TestTickWaitsForBaseline(t *testing.T) {
	f := &fakeHC{out: map[string]any{
		findOld:     lost("exec"),
		findRemote1: found("alpha.json"),
		"file read --on remote1 /var/lib/striker/status/alpha.json": `{"requests":[{"id":"c-rb","do":"start-coordinator","change":"rb"}]}`,
	}}
	h := &fakeHerdr{}
	l := newLedger(t)
	r := &Relay{C: hc.Client{R: f}, Herdr: h.run, Fleet: func() fleet.Fleet { return testFleet }, Briefs: t.TempDir(), L: l}
	if err := r.Tick(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(h.calls) != 0 || len(l.Snapshot()) != 0 {
		t.Fatalf("handled before the baseline: herdr %q ledger %+v", h.calls, l.Snapshot())
	}
}

// baselined is a ledger of a relay that has looked through remote1's old files already.
func baselined(t *testing.T) *Ledger {
	l := newLedger(t)
	l.Put(baselineKey+"remote1", Entry{Outcome: "baseline"})
	return l
}

func TestRelayTick(t *testing.T) {
	l := baselined(t)
	l.Put("remote1|alpha--rb.json|2.3-impl-1", Entry{Outcome: "started remote1/t2c", Address: "remote1/t2c", Name: "implementer-2.3", Watch: true, Delivered: true})
	first := "send remote1/t2c [Striker] erst"
	refused := "send remote1/t2b [Striker] Anfrage bad abgelehnt: unbekannte Anfrage \"nope\"."
	second := "send remote1/t2c [Striker] dann"
	f := &fakeHC{out: map[string]any{
		findRemote1:              found("alpha--rb.json"),
		"get remote1/t2c --json": agentT2c,
		"file read --on remote1 /var/lib/striker/status/alpha--rb.json": `{"requests":[
			{"id":"fix-1","do":"send","to":"implementer-2.3","text":"erst"},
			{"id":"bad","do":"nope"},
			{"id":"fix-2","do":"send","to":"implementer-2.3","text":"dann"}]}`,
		first:   "",
		second:  "",
		refused: "",
		"send remote1/t2b [Striker] Anfrage fix-1: an implementer-2.3 (remote1/t2c) geschickt.": "",
		"send remote1/t2b [Striker] Anfrage fix-2: an implementer-2.3 (remote1/t2c) geschickt.": "",
		"ls --label striker.coordinator=rb --json":                                              coordLs,
		"get remote1/t2b --json": `{"address":"remote1/t2b","labels":{"striker.coordinator":"rb","striker.repo":"alpha"}}`,
	}}
	r := &Relay{
		C:      hc.Client{R: f},
		Herdr:  (&fakeHerdr{}).run,
		Fleet:  func() fleet.Fleet { return testFleet },
		Briefs: t.TempDir(),
		L:      l,
	}
	if err := r.Tick(context.Background()); err != nil {
		t.Fatal(err)
	}
	want := []string{
		first,
		"send remote1/t2b [Striker] Anfrage fix-1: an implementer-2.3 (remote1/t2c) geschickt.",
		refused,
		second,
		"send remote1/t2b [Striker] Anfrage fix-2: an implementer-2.3 (remote1/t2c) geschickt.",
	}
	if !reflect.DeepEqual(f.sends(), want) {
		t.Fatalf("sends %q", f.sends())
	}
	for _, id := range []string{"fix-1", "bad", "fix-2"} {
		saved(t, l, "remote1|alpha--rb.json|"+id)
	}
	if e := saved(t, l, "remote1|alpha--rb.json|bad"); e.Outcome != `error unbekannte Anfrage "nope"` {
		t.Fatalf("bad %+v", e)
	}

	// The same files again: nothing new to do.
	n := len(f.sends())
	if err := r.Tick(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(f.sends()) != n {
		t.Fatalf("second tick sent %q", f.sends()[n:])
	}
}

func TestRelayRunTicksAtOnce(t *testing.T) {
	f := &fakeHC{out: map[string]any{findRemote1: ""}}
	r := &Relay{C: hc.Client{R: f}, Fleet: func() fleet.Fleet { return testFleet }, L: baselined(t)}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { r.Run(ctx, time.Hour); close(done) }()
	for len(f.callsNow()) == 0 {
		time.Sleep(time.Millisecond)
	}
	cancel()
	<-done
	if got := f.callsNow(); got[0] != findRemote1 {
		t.Fatalf("calls %q", got)
	}
}
