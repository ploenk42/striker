package main

import (
	"context"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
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

// consoleTestDir names the folder in which the child of TestEndsWithItsConsoleHost says what it sees.
const consoleTestDir = "STRIKER_CONSOLE_TEST_DIR"

// TestConsoleHostChild is that child: this test binary, started as serve is by install.ps1, under
// `conhost.exe --headless`. It says whether its parent is the console host ("ready"), and when its context ends
// ("ended"). In an ordinary test run it does nothing.
func TestConsoleHostChild(t *testing.T) {
	dir := os.Getenv(consoleTestDir)
	if dir == "" {
		return
	}
	ctx := withConsoleHost(context.Background())
	host := "no"
	if isConsoleHost(os.Getppid()) {
		host = "yes"
	}
	if err := os.WriteFile(filepath.Join(dir, "ready"), []byte(host), 0o600); err != nil {
		return
	}
	select {
	case <-ctx.Done():
		os.WriteFile(filepath.Join(dir, "ended"), []byte("x"), 0o600)
	case <-time.After(30 * time.Second):
	}
}

// The case the watch is there for: a process started under a console host sees that host as its parent, and its
// context ends when the host is ended (which is what stopping the scheduled task does).
func TestEndsWithItsConsoleHost(t *testing.T) {
	conhost, err := exec.LookPath("conhost.exe")
	if err != nil {
		t.Skip("no conhost.exe")
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	cmd := exec.Command(conhost, "--headless", exe, "-test.run=^TestConsoleHostChild$")
	cmd.Env = append(os.Environ(), consoleTestDir+"="+dir)
	// A headless console host takes its own input and output for the terminal's side of the console. With the
	// null device there (what os/exec gives a command without them) it reads the end of input at once and
	// leaves; it gets a pipe that stays open, and its output is thrown away.
	in, hold, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	defer hold.Close()
	cmd.Stdin, cmd.Stdout, cmd.Stderr = in, io.Discard, io.Discard
	if err := cmd.Start(); err != nil {
		t.Skipf("conhost.exe --headless does not start here: %v", err)
	}
	defer cmd.Wait()
	defer cmd.Process.Kill()
	// said waits up to d for the child's file of that name
	said := func(name string, d time.Duration) (string, bool) {
		for end := time.Now().Add(d); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
			if b, err := os.ReadFile(filepath.Join(dir, name)); err == nil && len(b) > 0 {
				return string(b), true
			}
		}
		return "", false
	}
	host, ok := said("ready", 15*time.Second)
	if !ok {
		t.Skip("the child did not come up under conhost.exe --headless")
	}
	if host != "yes" {
		t.Fatal("a process started by conhost.exe does not see it as its console host")
	}
	if _, ok := said("ended", 300*time.Millisecond); ok {
		t.Fatal("the context ended while the console host still ran")
	}
	if err := cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	if _, ok := said("ended", 15*time.Second); !ok {
		t.Fatal("the console host ended and the context did not")
	}
}
