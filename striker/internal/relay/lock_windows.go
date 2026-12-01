package relay

import (
	"io"
	"os"
	"syscall"
)

// Lock takes an exclusive lock on the file at path (made if missing): while
// the returned Closer is open, a second Lock on it fails, in this and in any
// other process. Windows gives the lock back when the process ends, however
// it ends, so a killed serve leaves nothing to clean up.
func Lock(path string) (io.Closer, error) {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	// share mode 0: nobody else may open the file while this handle is open
	h, err := syscall.CreateFile(p, syscall.GENERIC_READ|syscall.GENERIC_WRITE, 0, nil,
		syscall.OPEN_ALWAYS, syscall.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return nil, &os.PathError{Op: "lock", Path: path, Err: err}
	}
	return os.NewFile(uintptr(h), path), nil
}
