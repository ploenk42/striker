package main

import (
	"context"
	"os"
	"testing"
)

// A test binary is no console host, and neither is whatever started it (go test): the context stays as it is.
func TestConsoleHost(t *testing.T) {
	if isConsoleHost(os.Getpid()) {
		t.Fatal("this process was taken for conhost.exe")
	}
	if isConsoleHost(-1) {
		t.Fatal("a process that does not exist was taken for conhost.exe")
	}
	ctx := context.Background()
	if got := withConsoleHost(ctx); got != ctx && !isConsoleHost(os.Getppid()) {
		t.Fatal("a watch was set up although the parent is no console host")
	}
}
