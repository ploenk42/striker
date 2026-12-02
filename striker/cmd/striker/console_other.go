//go:build !windows

package main

import "context"

// withConsoleHost is a Windows matter (console_windows.go): launchd and
// systemd stop a service with SIGTERM, which serve takes as its end.
func withConsoleHost(ctx context.Context) context.Context { return ctx }
