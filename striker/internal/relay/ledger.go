package relay

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// Entry is what Striker did for one request.
type Entry struct {
	At time.Time `json:"at"`
	// Outcome: "started <address>", "sent" or "error <text>".
	Outcome string `json:"outcome"`
	// Address of the agent started or sent to, if any.
	Address string `json:"address"`
	// Name is the terminal name of that agent (<role>-<task>), if Striker
	// started or sent to a task agent.
	Name string `json:"name,omitempty"`
	// Watch: Striker watches the agent and tells the requester its result.
	Watch bool `json:"watch"`
	// Delivered: the watched agent's result reached the requester.
	Delivered bool `json:"delivered"`
	// Turn is the agent's turn (hc wait) whose result was delivered, so a
	// later watch of the same agent does not deliver it again.
	Turn int `json:"turn,omitempty"`
	// Created is when hc made the agent's terminal (created_ms of hc get). hc
	// gives addresses out again; with it Striker tells the agent from whatever
	// sits at its address later. 0: not known.
	Created int64 `json:"created_ms,omitempty"`
	// Answer is the message for the requester that has not reached it yet; ""
	// once it did (or nobody is left to tell).
	Answer string `json:"answer,omitempty"`
	// Unreached is about when a try to deliver Answer last did not reach the
	// requester's machine (to the minute); nil while every try did.
	Unreached *time.Time `json:"unreached,omitempty"`
	// Brief is the change whose coordinator (at Address) has not got its
	// brief yet: it was started but sat in front of a dialog. "" once sent.
	Brief string `json:"brief,omitempty"`
}

// pending is the outcome of a request Striker is carrying out right now. It
// is written before anything is started; an entry that still says so when
// serve starts was cut short by serve's end.
const pending = "pending"

// Ledger is Striker's record of carried-out requests (~/.striker/relay.json),
// keyed <machine>|<status file>|<id> (File.Key). Striker never writes into the
// agents' status files; this is the only place that says what was done.
// Safe for use by several goroutines.
type Ledger struct {
	Path    string
	Entries map[string]Entry

	mu sync.Mutex
	// tries: when a request that is still open first could not be begun (Act, notNow), and how often it could
	// not. Not saved: after a restart of serve the time starts anew.
	tries map[string]try
}

type try struct {
	first time.Time
	n     int
}

// retrying notes one more try of the request at key that could not be begun
// and returns how long ago the first was and how many there were.
func (l *Ledger) retrying(key string) (time.Duration, int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	t, ok := l.tries[key]
	if !ok {
		if l.tries == nil {
			l.tries = map[string]try{}
		}
		t.first = time.Now()
	}
	t.n++
	l.tries[key] = t
	return time.Since(t.first), t.n
}

// tried forgets the tries of key: the request has its outcome.
func (l *Ledger) tried(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.tries, key)
}

// LoadLedger reads the ledger at path; a missing file is an empty ledger,
// an invalid one an error (so nothing is carried out twice).
func LoadLedger(path string) (*Ledger, error) {
	l := &Ledger{Path: path, Entries: map[string]Entry{}}
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return l, nil
	}
	if err != nil {
		return nil, err
	}
	b = bytes.TrimPrefix(b, []byte("\xEF\xBB\xBF"))
	if err := json.Unmarshal(b, &l.Entries); err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	if l.Entries == nil {
		l.Entries = map[string]Entry{}
	}
	return l, nil
}

func (l *Ledger) Has(key string) bool {
	_, ok := l.Get(key)
	return ok
}

func (l *Ledger) Get(key string) (Entry, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	e, ok := l.Entries[key]
	return e, ok
}

func (l *Ledger) Put(key string, e Entry) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.Entries == nil {
		l.Entries = map[string]Entry{}
	}
	l.Entries[key] = e
}

// Update changes the entry at key under the ledger's lock: fn gets the entry
// as it is now. The relay loop and the watchers both change entries, each its
// own fields, and each after hc calls that take seconds; a Get, the calls and
// then a Put of the whole entry would write back what the other changed in
// between. false: there is no such entry.
func (l *Ledger) Update(key string, fn func(*Entry)) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	e, ok := l.Entries[key]
	if !ok {
		return false
	}
	fn(&e)
	l.Entries[key] = e
	return true
}

// Drop takes an entry out again (a request that could not even be begun and
// is tried anew).
func (l *Ledger) Drop(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.Entries, key)
}

// Snapshot is a copy of all entries.
func (l *Ledger) Snapshot() map[string]Entry {
	l.mu.Lock()
	defer l.mu.Unlock()
	m := make(map[string]Entry, len(l.Entries))
	for k, e := range l.Entries {
		m[k] = e
	}
	return m
}

// Save writes the ledger to a temporary file beside Path and renames it
// over Path, so a crash never leaves half a ledger.
func (l *Ledger) Save() error {
	l.mu.Lock()
	defer l.mu.Unlock()
	b, err := json.MarshalIndent(l.Entries, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(l.Path), 0o700); err != nil {
		return err
	}
	tmp := l.Path + ".tmp"
	if err := os.WriteFile(tmp, append(b, '\n'), 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, l.Path); err != nil {
		os.Remove(tmp)
		return err
	}
	return nil
}
