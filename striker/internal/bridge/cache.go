package bridge

import (
	"errors"
	"fmt"
	"sync"
	"time"
)

// cache keeps what a read gave, per key, for the handlers:
//
//   - A value younger than ttl is given out as it is.
//   - One older than ttl but younger than maxAge is given out at once and read
//     anew in the background, one read at a time. A repo view costs seconds of
//     git calls and the Bridge asks about every ttl, so waiting would make
//     nearly every ask slow.
//   - One older than maxAge, or none: the ask waits for the read. What the
//     Bridge shows after a pause (a closed window, a night) is therefore never
//     older than maxAge. With maxAge == ttl no out-of-date value is given out.
//   - Asks for the same key share one read instead of each starting its own.
//   - A failed read drops the value, and the failure is given out for errTTL
//     without reading again: a broken repo is not read anew by every ask.
//   - A read that panics has failed; it takes neither the server nor the
//     asks waiting for it with it.
//
// A value is as old as the start of its read: what it holds was true then.
type cache[V any] struct {
	now         func() time.Time
	bg          func(func()) // runs a background read (go f(); tests run it in place or later)
	ttl, maxAge time.Duration
	errTTL      time.Duration

	mu sync.Mutex
	m  map[string]*slot[V]
}

type slot[V any] struct {
	val   V
	has   bool
	at    time.Time // when the read of val began
	err   error
	errAt time.Time
	busy  chan struct{} // a read is running; closed when it ends
}

// cacheMax is the number of keys beyond which a new key first drops the keys nobody has asked for in a while.
const cacheMax = 256

func newCache[V any](now func() time.Time, bg func(func()), ttl, maxAge, errTTL time.Duration) *cache[V] {
	return &cache[V]{now: now, bg: bg, ttl: ttl, maxAge: maxAge, errTTL: errTTL, m: map[string]*slot[V]{}}
}

// get returns the value of k, reading it with read as the rules above say.
func (c *cache[V]) get(k string, read func() (V, error)) (V, error) {
	c.mu.Lock()
	s := c.m[k]
	if s == nil {
		c.prune()
		s = &slot[V]{}
		c.m[k] = s
	}
	now := c.now()
	if s.has {
		if age := now.Sub(s.at); age < c.maxAge {
			v := s.val
			if age >= c.ttl && s.busy == nil {
				done := make(chan struct{})
				s.busy = done
				c.mu.Unlock()
				c.bg(func() { c.run(s, read, done) })
				return v, nil
			}
			c.mu.Unlock()
			return v, nil
		}
	} else if s.err != nil && now.Sub(s.errAt) < c.errTTL {
		err := s.err
		c.mu.Unlock()
		var zero V
		return zero, err
	}
	if done := s.busy; done != nil {
		// someone reads it already: that read answers this ask too
		c.mu.Unlock()
		<-done
		c.mu.Lock()
		v, has, err := s.val, s.has, s.err
		c.mu.Unlock()
		if !has && err == nil {
			err = errors.New("read gave nothing")
		}
		return v, err
	}
	done := make(chan struct{})
	s.busy = done
	c.mu.Unlock()
	return c.run(s, read, done)
}

// run reads into s and wakes whoever waits on done.
func (c *cache[V]) run(s *slot[V], read func() (V, error), done chan struct{}) (v V, err error) {
	at := c.now()
	func() {
		defer func() {
			if p := recover(); p != nil {
				err = fmt.Errorf("panic while reading: %v", p)
			}
		}()
		v, err = read()
	}()
	c.mu.Lock()
	if err != nil {
		var zero V
		v = zero
		s.val, s.has, s.err, s.errAt = zero, false, err, c.now()
	} else {
		s.val, s.has, s.at, s.err = v, true, at, nil
	}
	s.busy = nil
	c.mu.Unlock()
	close(done)
	return v, err
}

// prune drops, once there are cacheMax keys, those that hold nothing to give out any more: worktrees come and
// go, and their keys would otherwise stay for as long as serve runs. The caller holds c.mu.
func (c *cache[V]) prune() {
	if len(c.m) < cacheMax {
		return
	}
	now := c.now()
	for k, s := range c.m {
		if s.busy != nil {
			continue
		}
		if (s.has && now.Sub(s.at) >= c.maxAge) || (!s.has && now.Sub(s.errAt) >= c.errTTL) {
			delete(c.m, k)
		}
	}
}
