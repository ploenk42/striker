package main

import (
	"context"
	"os"
	"strings"
	"syscall"
	"unsafe"
)

// withConsoleHost returns a context that also ends when the console host that
// started this process ends.
//
// install.ps1 runs serve as `conhost.exe --headless striker.exe serve`, so the
// scheduled task's own process is the console host, and stopping the task
// ends only that host. Left alone, serve would run on and hold its port, and
// every hc and git it starts would fail: they are console programs, their
// console is gone, and Windows ends them with 0xC0000142 before they run. A
// new serve could not start either. With this, stopping the task stops serve.
//
// A serve started another way (from a shell that then exits) has no console
// host as its parent and runs on as before.
func withConsoleHost(ctx context.Context) context.Context {
	ppid := os.Getppid()
	if !isConsoleHost(ppid) {
		return ctx
	}
	h, err := syscall.OpenProcess(syscall.SYNCHRONIZE, false, uint32(ppid))
	if err != nil {
		return ctx
	}
	ctx, cancel := context.WithCancel(ctx)
	go func() {
		defer syscall.CloseHandle(h)
		syscall.WaitForSingleObject(h, syscall.INFINITE)
		cancel()
	}()
	return ctx
}

// isConsoleHost reports whether the process pid runs conhost.exe.
func isConsoleHost(pid int) bool {
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return false
	}
	defer syscall.CloseHandle(snap)
	var pe syscall.ProcessEntry32
	pe.Size = uint32(unsafe.Sizeof(pe))
	for err = syscall.Process32First(snap, &pe); err == nil; err = syscall.Process32Next(snap, &pe) {
		if int(pe.ProcessID) == pid {
			return strings.EqualFold(syscall.UTF16ToString(pe.ExeFile[:]), "conhost.exe")
		}
	}
	return false
}
