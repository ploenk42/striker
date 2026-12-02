//go:build !windows

package relay

import (
	"io"
	"os"
	"syscall"
)

// Lock takes an exclusive lock on the file at path (made if missing): while
// the returned Closer is open, a second Lock on it fails, in this and in any
// other process. The system gives the lock back when the process ends,
// however it ends, so a killed serve leaves nothing to clean up.
func Lock(path string) (io.Closer, error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		f.Close()
		return nil, &os.PathError{Op: "lock", Path: path, Err: err}
	}
	return f, nil
}
