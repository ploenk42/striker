package relay

import (
	"path/filepath"
	"testing"
)

// One holder at a time; closing gives the lock back.
func TestLock(t *testing.T) {
	p := filepath.Join(t.TempDir(), "relay.lock")
	a, err := Lock(p)
	if err != nil {
		t.Fatal(err)
	}
	if b, err := Lock(p); err == nil {
		b.Close()
		t.Fatal("a second lock was given while the first is held")
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	b, err := Lock(p)
	if err != nil {
		t.Fatalf("after the first was closed: %v", err)
	}
	b.Close()
}
