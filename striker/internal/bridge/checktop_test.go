package bridge

import (
	"errors"
	"strings"
	"testing"

	"github.com/ploenk42/striker/striker/internal/gitrepo"
)

// refusingGit answers every git call with the given error.
type refusingGit struct{ err error }

func (g refusingGit) Git(string, ...string) ([]byte, error) { return nil, g.err }
func (g refusingGit) Read(string) ([]byte, error)            { return nil, g.err }

func TestCheckTopDubiousOwnership(t *testing.T) {
	err := checkTop(gitrepo.Repo{R: refusingGit{errors.New("exit status 128: fatal: detected dubious ownership in repository at '/opt/x'")}, Dir: "/opt/x"})
	if err == nil || !strings.Contains(err.Error(), "dubious ownership") || strings.Contains(err.Error(), "not a git worktree") {
		t.Fatalf("got %v", err)
	}
	err = checkTop(gitrepo.Repo{R: refusingGit{errors.New("fatal: not a git repository")}, Dir: "/opt/x"})
	if err == nil || err.Error() != "/opt/x is not a git worktree" {
		t.Fatalf("got %v", err)
	}
}
