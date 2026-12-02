package bridge

import (
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"
)

// testCache is a cache of ints (ttl 10 s, maxAge 30 s, errTTL 5 s) with a clock to set and background reads that
// run when the test says so.
type testCache struct {
	*cache[int]
	now   time.Time
	later []func()
	reads int
}

func newTestCache() *testCache {
	t := &testCache{now: time.Unix(1000, 0)}
	t.cache = newCache[int](func() time.Time { return t.now }, func(f func()) { t.later = append(t.later, f) },
		10*time.Second, 30*time.Second, 5*time.Second)
	return t
}

// read gives a read that returns v (or err) and counts itself.
func (t *testCache) read(v int, err error) func() (int, error) {
	return func() (int, error) { t.reads++; return v, err }
}

func TestCacheAges(t *testing.T) {
	c := newTestCache()
	if v, err := c.get("k", c.read(1, nil)); v != 1 || err != nil || c.reads != 1 {
		t.Fatalf("first: %d %v reads %d", v, err, c.reads)
	}
	c.now = c.now.Add(9 * time.Second)
	if v, _ := c.get("k", c.read(2, nil)); v != 1 || c.reads != 1 || len(c.later) != 0 {
		t.Fatalf("fresh: %d reads %d background %d", v, c.reads, len(c.later))
	}
	// out of date: the old value at once, one read in the background however many ask
	c.now = c.now.Add(2 * time.Second)
	for i := 0; i < 3; i++ {
		if v, _ := c.get("k", c.read(2, nil)); v != 1 {
			t.Fatalf("stale: %d", v)
		}
	}
	if c.reads != 1 || len(c.later) != 1 {
		t.Fatalf("stale: reads %d background %d", c.reads, len(c.later))
	}
	c.later[0]()
	if v, _ := c.get("k", c.read(3, nil)); v != 2 || c.reads != 2 {
		t.Fatalf("after the background read: %d reads %d", v, c.reads)
	}
	// too old to show: the ask waits for the read
	c.now = c.now.Add(30 * time.Second)
	if v, _ := c.get("k", c.read(4, nil)); v != 4 || len(c.later) != 1 {
		t.Fatalf("too old: %d background %d", v, len(c.later))
	}
	// another key is another value
	if v, _ := c.get("other", c.read(9, nil)); v != 9 {
		t.Fatalf("other key: %d", v)
	}
}

func TestCacheErrors(t *testing.T) {
	c := newTestCache()
	boom := errors.New("boom")
	if _, err := c.get("k", c.read(0, boom)); err != boom {
		t.Fatalf("err = %v", err)
	}
	// the failure answers for errTTL without a read, then the next ask reads again
	c.now = c.now.Add(4 * time.Second)
	if _, err := c.get("k", c.read(1, nil)); err != boom || c.reads != 1 {
		t.Fatalf("within errTTL: %v reads %d", err, c.reads)
	}
	c.now = c.now.Add(time.Second)
	if v, err := c.get("k", c.read(1, nil)); v != 1 || err != nil || c.reads != 2 {
		t.Fatalf("after errTTL: %d %v reads %d", v, err, c.reads)
	}
	// a background read that fails drops the value: the next ask shows the failure
	c.now = c.now.Add(11 * time.Second)
	c.get("k", c.read(0, boom))
	c.later[0]()
	if _, err := c.get("k", c.read(2, nil)); err != boom {
		t.Fatalf("after a failed background read: %v", err)
	}
	// a read that panics has failed, and the cache works on
	c.now = c.now.Add(5 * time.Second)
	if _, err := c.get("k", func() (int, error) { panic("nil map") }); err == nil || err.Error() != "panic while reading: nil map" {
		t.Fatalf("panic: %v", err)
	}
	c.now = c.now.Add(5 * time.Second)
	if v, err := c.get("k", c.read(7, nil)); v != 7 || err != nil {
		t.Fatalf("after the panic: %d %v", v, err)
	}
}

// Asks that come while a value is read wait for that read instead of each starting its own.
func TestCacheSharesOneRead(t *testing.T) {
	c := newCache[int](time.Now, func(f func()) { go f() }, time.Minute, time.Minute, 0)
	started, release := make(chan struct{}), make(chan struct{})
	var mu sync.Mutex
	reads := 0
	read := func() (int, error) {
		mu.Lock()
		reads++
		first := reads == 1
		mu.Unlock()
		if first {
			close(started)
		}
		<-release
		return 42, nil
	}
	var wg sync.WaitGroup
	got := make([]int, 8)
	ask := func(i int) {
		defer wg.Done()
		got[i], _ = c.get("k", read)
	}
	wg.Add(1)
	go ask(0)
	<-started
	for i := 1; i < len(got); i++ {
		wg.Add(1)
		go ask(i)
	}
	// let the others reach the cache; whoever has not yet is served from the value afterwards
	time.Sleep(20 * time.Millisecond)
	close(release)
	wg.Wait()
	for i, v := range got {
		if v != 42 {
			t.Errorf("ask %d got %d", i, v)
		}
	}
	if reads != 1 {
		t.Errorf("reads = %d, want 1", reads)
	}
}

// Keys nobody asks for any more go when the cache is full; what is still good stays.
func TestCachePrunes(t *testing.T) {
	c := newTestCache()
	for i := 0; i < cacheMax; i++ {
		c.get(fmt.Sprintf("old%d", i), c.read(i, nil))
	}
	c.now = c.now.Add(31 * time.Second)
	c.get("fresh", c.read(1, nil)) // the cache is full: the old keys go, this one comes
	if len(c.m) != 1 {
		t.Fatalf("after pruning: %d keys", len(c.m))
	}
	for i := 0; i < cacheMax; i++ {
		c.get(fmt.Sprintf("new%d", i), c.read(i, nil))
	}
	if len(c.m) != cacheMax+1 {
		t.Fatalf("good values were dropped: %d keys", len(c.m))
	}
}
