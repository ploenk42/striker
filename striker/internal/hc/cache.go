package hc

import (
	"strings"
	"sync"
	"time"
)

// Cache answers hc's read-only listings (`ls …`, `get …`) from memory for ttl.
// The reports striker serve rebuilds every few seconds (status, crew, a repo's
// lead and agents) each list the terminals and get every one of them; behind
// Cache they share one hc call per terminal instead of starting hc once per
// report. Every other call (send, exec, file read, label, wait) passes
// through. Errors are not kept. Concurrent asks for the same listing share one
// call. Not for callers that act and then look: they would see the old answer
// for up to ttl.
func Cache(r Runner, ttl time.Duration) Runner {
	return &cache{r: r, ttl: ttl, now: time.Now, m: map[string]*cached{}}
}

type cache struct {
	r   Runner
	ttl time.Duration
	now func() time.Time

	mu sync.Mutex
	m  map[string]*cached
}

// cached is one answer; done is closed once the call that fills it returned.
type cached struct {
	done chan struct{}
	at   time.Time
	out  []byte
	err  error
}

func cacheable(args []string) bool {
	return len(args) > 0 && (args[0] == "ls" || args[0] == "get")
}

func (c *cache) Run(args ...string) ([]byte, error) {
	if !cacheable(args) {
		return c.r.Run(args...)
	}
	k := strings.Join(args, "\x00")
	c.mu.Lock()
	if e, ok := c.m[k]; ok {
		select {
		case <-e.done:
			if e.err == nil && c.now().Sub(e.at) < c.ttl {
				c.mu.Unlock()
				return e.out, nil
			}
		default: // the call is still out: wait for it and share its answer
			c.mu.Unlock()
			<-e.done
			return e.out, e.err
		}
	}
	// terminals come and go: drop what is out of date, so the map stays as small as the fleet
	for old, e := range c.m {
		select {
		case <-e.done:
			if e.err != nil || c.now().Sub(e.at) >= c.ttl {
				delete(c.m, old)
			}
		default:
		}
	}
	e := &cached{done: make(chan struct{})}
	c.m[k] = e
	c.mu.Unlock()

	e.out, e.err = c.r.Run(args...)
	e.at = c.now()
	close(e.done)
	return e.out, e.err
}
