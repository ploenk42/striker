package relay

import (
	"context"
	"fmt"
	"time"

	"github.com/ploenk42/striker/striker/internal/fleet"
	"github.com/ploenk42/striker/striker/internal/hc"
)

// Relay is the loop striker serve runs: every tick it reads the requests of
// the relayed agents, carries out the new ones and keeps the watches going.
type Relay struct {
	C hc.Client
	// Herdr runs herdr-app commands (coord.Start opens spaces with it).
	Herdr func(...string) ([]byte, error)
	// Fleet is loaded once per tick, so edits to fleet.json count at once.
	Fleet func() fleet.Fleet
	// Briefs is the folder of the brief templates.
	Briefs string
	L      *Ledger
	// W watches the task agents; nil: no watches (tests).
	W *Watcher
	// Logf reports what cannot be answered to anyone; may be nil.
	Logf func(format string, a ...any)

	files Reader               // which status files were read, so only changed ones are read again
	said  map[string]time.Time // what say logged, and when
}

// sayAgain is how long say keeps a line to itself after logging it.
const sayAgain = time.Hour

// say logs like Logf, but the same line only once in sayAgain: what a tick
// finds wrong it finds wrong again at the next one (a machine that is away, a
// brief that cannot be sent), and a line every tick would bury the log.
func (r *Relay) say(format string, a ...any) {
	if r.Logf == nil {
		return
	}
	line, now := fmt.Sprintf(format, a...), time.Now()
	if at, ok := r.said[line]; ok && now.Sub(at) < sayAgain {
		return
	}
	for l, at := range r.said {
		if now.Sub(at) >= sayAgain {
			delete(r.said, l)
		}
	}
	if r.said == nil {
		r.said = map[string]time.Time{}
	}
	r.said[line] = now
	r.Logf("%s", line)
}

// Tick first sends the answers that have not reached their requesters yet
// and the briefs of coordinators that were not ready when they were started.
// Then it reads the status files once and handles each new request in file
// order: a refused one is recorded and answered, the rest carried out. Then
// it starts watches for open ledger entries. The error is a failed ledger
// save, after which the tick stops (nothing is done twice).
func (r *Relay) Tick(ctx context.Context) error {
	if err := Answer(r.C, r.L); err != nil {
		return err
	}
	f := r.Fleet()
	if err := Briefs(r.C, f, r.Briefs, r.L, r.say); err != nil {
		return err
	}
	// a machine's requests are handled once its old files were looked through (Baseline)
	ready, held, err := Baseline(r.C, f, r.L, time.Now(), r.say)
	if err != nil {
		return err
	}
	for m, why := range held {
		r.say("relay: Anfragen von %s warten: %s", m, why)
	}
	for _, file := range r.files.Read(r.C, f) {
		if !ready[file.Machine] {
			continue
		}
		for _, req := range file.Requests {
			if ctx.Err() != nil {
				return nil
			}
			// Filtered one request at a time so refusals and actions keep the
			// file's order; a repeated id finds its key in the ledger.
			one := file
			one.Requests = []Request{req}
			keep, drop := Filter(f, r.L, []File{one})
			for _, d := range drop {
				if err := Reject(r.C, r.L, f, d); err != nil {
					return err
				}
			}
			for _, it := range keep {
				if err := Act(r.C, r.Herdr, f, r.Briefs, r.L, it.File, it.Request); err != nil {
					return err
				}
			}
		}
	}
	if r.W != nil {
		r.W.Start(ctx)
	}
	return nil
}

// Run closes what a serve before this one left half done (Resume), resumes
// the watches of the ledger, then ticks at once and every `every` until ctx
// ends; it returns after the watches have ended.
func (r *Relay) Run(ctx context.Context, every time.Duration) {
	if err := Resume(r.L); err != nil && r.Logf != nil {
		r.Logf("relay: %v", err)
	}
	if r.W != nil {
		r.W.Start(ctx)
		defer r.W.Wait()
	}
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		if err := r.Tick(ctx); err != nil && r.Logf != nil {
			r.Logf("relay: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
