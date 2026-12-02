package bridge

import (
	"errors"
	"strings"
	"testing"

	"github.com/ploenk42/striker/striker/internal/gitrepo"
	"github.com/ploenk42/striker/striker/internal/hc"
)

// refusingGit answers every git call with the given error.
type refusingGit struct{ err error }

func (g refusingGit) Git(string, ...string) ([]byte, error) { return nil, g.err }
func (g refusingGit) Read(string) ([]byte, error)           { return nil, g.err }

func TestCheckTopDubiousOwnership(t *testing.T) {
	err := checkTop(gitrepo.Repo{R: refusingGit{errors.New("exit status 128: fatal: detected dubious ownership in repository at '/opt/x'")}, Dir: "/opt/x"})
	if err == nil || !strings.Contains(err.Error(), "dubious ownership") || strings.Contains(err.Error(), "not a git worktree") {
		t.Fatalf("got %v", err)
	}
	err = checkTop(gitrepo.Repo{R: refusingGit{errors.New("fatal: not a git repository")}, Dir: "/opt/x"})
	if err == nil || err.Error() != "/opt/x is not a git worktree" {
		t.Fatalf("got %v", err)
	}
	// git speaks the machine's language; the hint under its first line always names safe.directory
	german := &hc.ExecError{Args: []string{"exec"}, Err: errors.New("exit status 128"),
		Stderr: "fatal: zweifelhafter Besitz im Repository unter '/opt/x' erkannt\nUm eine Ausnahme hinzuzufügen:\n\n\tgit config --global --add safe.directory /opt/x\n"}
	err = checkTop(gitrepo.Repo{R: refusingGit{german}, Dir: "/opt/x"})
	if err == nil || !strings.Contains(err.Error(), "dubious ownership") {
		t.Fatalf("translated git: got %v", err)
	}
	other := &hc.ExecError{Args: []string{"exec"}, Err: errors.New("exit status 128"), Stderr: "fatal: kein Git-Repository\n"}
	if err = checkTop(gitrepo.Repo{R: refusingGit{other}, Dir: "/opt/x"}); err == nil || err.Error() != "/opt/x is not a git worktree" {
		t.Fatalf("other git error: got %v", err)
	}
}
