package hc

import (
	"errors"
	"strings"
	"sync"
	"testing"
	"time"
)

// countRunner counts the calls per argument line and answers with it.
type countRunner struct {
	mu    sync.Mutex
	n     map[string]int
	err   error
	block chan struct{} // when set, every call waits for it
}

func (r *countRunner) Run(args ...string) ([]byte, error) {
	k := strings.Join(args, " ")
	r.mu.Lock()
	if r.n == nil {
		r.n = map[string]int{}
	}
	r.n[k]++
	err, block := r.err, r.block
	r.mu.Unlock()
	if block != nil {
		<-block
	}
	return []byte(k), err
}

func (r *countRunner) calls(k string) int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.n[k]
}

func TestCacheKeepsListingsForTTL(t *testing.T) {
	r := &countRunner{}
	now := time.Unix(1000, 0)
	c := &cache{r: r, ttl: 5 * time.Second, now: func() time.Time { return now }, m: map[string]*cached{}}

	for i := 0; i < 3; i++ {
		out, err := c.Run("get", "t1", "--json")
		if err != nil || string(out) != "get t1 --json" {
			t.Fatalf("get: %q %v", out, err)
		}
		if _, err := c.Run("ls", "--json"); err != nil {
			t.Fatal(err)
		}
	}
	if r.calls("get t1 --json") != 1 || r.calls("ls --json") != 1 {
		t.Fatalf("calls = %v, want one each", r.n)
	}
	// another terminal and another listing are their own answers
	c.Run("get", "t2", "--json")
	c.Run("ls", "--label", "striker.lead=alpha", "--json")
	if r.calls("get t2 --json") != 1 || r.calls("ls --label striker.lead=alpha --json") != 1 {
		t.Fatalf("calls = %v", r.n)
	}
	// out of date after ttl: asked again, and the old answers are dropped
	now = now.Add(5 * time.Second)
	c.Run("get", "t1", "--json")
	if r.calls("get t1 --json") != 2 {
		t.Fatalf("after ttl: calls = %v", r.n)
	}
	if len(c.m) != 1 {
		t.Fatalf("old answers kept: %d entries", len(c.m))
	}
}

func TestCachePassesEverythingElseThrough(t *testing.T) {
	r := &countRunner{}
	c := Cache(r, time.Minute)
	for i := 0; i < 2; i++ {
		c.Run("send", "t1", "hi")
		c.Run("file", "read", "--on", "remote1", "/x")
		c.Run("exec", "--on", "remote1", "git", "status")
	}
	for _, k := range []string{"send t1 hi", "file read --on remote1 /x", "exec --on remote1 git status"} {
		if r.calls(k) != 2 {
			t.Errorf("%s: %d calls, want 2", k, r.calls(k))
		}
	}
	if _, err := c.Run(); err != nil { // no arguments: passed through, not a panic
		t.Fatal(err)
	}
}

func TestCacheDoesNotKeepErrors(t *testing.T) {
	r := &countRunner{err: errors.New("hc down")}
	c := Cache(r, time.Minute)
	if _, err := c.Run("ls", "--json"); err == nil {
		t.Fatal("no error")
	}
	r.mu.Lock()
	r.err = nil
	r.mu.Unlock()
	if _, err := c.Run("ls", "--json"); err != nil {
		t.Fatalf("second ask: %v", err)
	}
	if r.calls("ls --json") != 2 {
		t.Fatalf("calls = %d, want 2", r.calls("ls --json"))
	}
}

func TestCacheSharesACallInFlight(t *testing.T) {
	r := &countRunner{block: make(chan struct{})}
	c := Cache(r, time.Minute)
	var wg sync.WaitGroup
	outs := make([]string, 8)
	for i := range outs {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			out, _ := c.Run("get", "t1", "--json")
			outs[i] = string(out)
		}(i)
	}
	// let every goroutine reach the cache, then answer the one call
	for r.calls("get t1 --json") == 0 {
		time.Sleep(time.Millisecond)
	}
	time.Sleep(20 * time.Millisecond)
	close(r.block)
	wg.Wait()
	if r.calls("get t1 --json") != 1 {
		t.Fatalf("calls = %d, want 1", r.calls("get t1 --json"))
	}
	for i, o := range outs {
		if o != "get t1 --json" {
			t.Fatalf("out[%d] = %q", i, o)
		}
	}
}
