package hc

import (
	"errors"
	"fmt"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"
)

type fake struct {
	out  string
	err  error
	args [][]string
}

func (f *fake) Run(args ...string) ([]byte, error) {
	f.args = append(f.args, args)
	return []byte(f.out), f.err
}

func TestListParsesTerminals(t *testing.T) {
	f := &fake{out: `{"hidden_finished":0,"machines":[],"terminals":[{"address":"t1","agent":"zsh","cwd":"/x","state":"live","turn":0,"where":"gamma / 1"}]}`}
	ts, err := Client{R: f}.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(ts) != 1 || ts[0].Address != "t1" || ts[0].Cwd != "/x" || ts[0].Where != "gamma / 1" {
		t.Fatalf("got %+v", ts)
	}
	if !reflect.DeepEqual(f.args[0], []string{"ls", "--json"}) {
		t.Fatalf("args %v", f.args[0])
	}
}

func TestListLabelArgs(t *testing.T) {
	f := &fake{out: `{"terminals":[]}`}
	if _, err := (Client{R: f}).ListLabel("striker.lead", "alpha"); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(f.args[0], []string{"ls", "--label", "striker.lead=alpha", "--json"}) {
		t.Fatalf("args %v", f.args[0])
	}
}

// hc lists the terminals of this machine and of each connected machine; of a machine it has no line to it
// lists none and names the machine with its state (hc schema: ListResult, MachineView). Whoever acts on "none
// runs there" has to know the difference.
func TestListLabelOnTellsACutMachine(t *testing.T) {
	const ls = `{"hidden_finished":0,"machines":[{"name":"remote1","state":"%s"},{"name":"kirk","state":"connected"}],"terminals":[{"address":"t1"},{"address":"kirk/t4"}%s]}`
	for _, tc := range []struct {
		state, more string
		n           int
		cut         bool
	}{
		{"connected", `,{"address":"remote1/t2"},{"address":"remote1/t3"}`, 2, false},
		{"connected", "", 0, false},
		{"connecting", "", 0, true},
		{"needs_login", "", 0, true},
		{"unreachable", "", 0, true},
	} {
		f := &fake{out: fmt.Sprintf(ls, tc.state, tc.more)}
		ts, cut, err := Client{R: f}.ListLabelOn("remote1", "striker.lead", "alpha")
		if err != nil || len(ts) != tc.n || cut != tc.cut {
			t.Errorf("%s: %d terminals, cut %v, %v", tc.state, len(ts), cut, err)
		}
		for _, x := range ts {
			if !strings.HasPrefix(x.Address, "remote1/") {
				t.Errorf("%s: a terminal of another machine: %s", tc.state, x.Address)
			}
		}
		if !reflect.DeepEqual(f.args[0], []string{"ls", "--label", "striker.lead=alpha", "--json"}) {
			t.Fatalf("args %v", f.args[0])
		}
	}
	// a machine hc does not name (this computer, one taken out of hc, an hc that names none) is not cut
	ms := []Machine{{Name: "remote1", State: "unreachable"}}
	if Cut(ms, "kirk") || Cut(ms, "") || Cut(nil, "remote1") || !Cut(ms, "remote1") {
		t.Error("Cut")
	}
	f := &fake{out: `{"machines":[{"name":"remote1","state":"connecting","host":"h","target":"x"}]}`}
	got, err := Client{R: f}.Machines()
	if err != nil || !reflect.DeepEqual(got, []Machine{{Name: "remote1", State: "connecting"}}) || !reflect.DeepEqual(f.args[0], []string{"machine", "ls", "--json"}) {
		t.Fatalf("Machines: %+v %v %v", got, err, f.args)
	}
}

// hc says what went wrong as one line of JSON on stderr. Its kind tells an answer about the terminal or file
// (not_found) from no line to the machine (unavailable); a call that timed out is no answer either.
func TestErrorKindAndUnreached(t *testing.T) {
	hcErr := func(kind string) error {
		return &ExecError{Args: []string{"get", "remote1/t2"}, Err: errors.New("exit status 3"),
			Stderr: "Warning: Permanently added 'remote1' to the list of known hosts.\n" + `{"error":{"hint":"see hc ls","kind":"` + kind + `","message":"x"}}` + "\n"}
	}
	timeout := &ExecError{Args: []string{"exec"}, Err: errors.New("hc exec: timed out after 30s"), Timeout: true}
	git := &ExecError{Args: []string{"exec", "--on", "remote1", "git"}, Err: errors.New("exit status 128"), Stderr: "fatal: not a git repository\n"}
	for _, tc := range []struct {
		err       error
		kind      string
		unreached bool
	}{
		{hcErr("not_found"), "not_found", false},
		{hcErr("NOT_FOUND"), "not_found", false},
		{hcErr("unavailable"), "unavailable", true},
		{hcErr("machine_unknown"), "machine_unknown", false},
		{fmt.Errorf("git worktree list: %w", hcErr("unavailable")), "unavailable", true},
		{timeout, "", true},
		{fmt.Errorf("Change 'rb' nicht gefunden: %w", timeout), "", true},
		{git, "", false},
		{&CutError{Machine: "remote1"}, "", true},
		{fmt.Errorf("kann nicht prüfen: %w", &CutError{Machine: "remote1"}), "", true},
		{errors.New("boom"), "", false},
		{nil, "", false},
	} {
		if got := ErrorKind(tc.err); got != tc.kind {
			t.Errorf("ErrorKind(%v) = %q, want %q", tc.err, got, tc.kind)
		}
		if got := Unreached(tc.err); got != tc.unreached {
			t.Errorf("Unreached(%v) = %v", tc.err, got)
		}
	}
}

// Gone takes hc's word that a terminal is no more: "finished" always, "not_found" only from an hc that has a
// line to the terminal's machine (asked of hc machine ls for a terminal on another machine).
func TestGone(t *testing.T) {
	hcErr := func(kind string) error {
		return &ExecError{Args: []string{"send"}, Err: errors.New("exit status 3"), Stderr: `{"error":{"kind":"` + kind + `","message":"x"}}` + "\n"}
	}
	up := `{"machines":[{"name":"remote1","state":"connected"}]}`
	cut := `{"machines":[{"name":"remote1","state":"unreachable"}]}`
	for _, tc := range []struct {
		addr     string
		err      error
		machines string
		machErr  error
		gone     bool
	}{
		{"t2", hcErr("finished"), "", nil, true},
		{"remote1/t2", hcErr("finished"), cut, nil, true},
		{"t2", hcErr("not_found"), "", nil, true},
		{"remote1/t2", hcErr("not_found"), up, nil, true},
		{"remote1/t2", hcErr("not_found"), cut, nil, false},
		{"remote1/t2", hcErr("not_found"), "", errors.New("hc down"), false},
		{"remote1/t2", hcErr("unavailable"), up, nil, false},
		{"t2", hcErr("blocked"), "", nil, false},
		{"t2", errors.New("boom"), "", nil, false},
		{"t2", nil, "", nil, false},
	} {
		f := &fake{out: tc.machines, err: tc.machErr}
		if got := (Client{R: f}).Gone(tc.addr, tc.err); got != tc.gone {
			t.Errorf("Gone(%s, %v) with machines %s = %v", tc.addr, tc.err, tc.machines, got)
		}
	}
}

// Trimmed from real `hc get t1 --json` output.
const getSample = `{"address":"t1","cwd":"/Users/you","labels":{"herdr.seen":"0","herdr.space":"sp5e038549d2da6239a315a146a2cb9545","herdr.tab":"tb12bff785b3e63d9afec54c5f37a01145","where":"gamma / 1"},"state":"live","status":null,"status_ms":null}`

func TestGetParsesLabels(t *testing.T) {
	f := &fake{out: getSample}
	info, err := Client{R: f}.Get("t1")
	if err != nil {
		t.Fatal(err)
	}
	if info.Labels["herdr.space"] == "" || info.Cwd != "/Users/you" {
		t.Fatalf("got %+v", info)
	}
	if info.Status != nil || info.StatusMs != nil {
		t.Fatalf("status should be nil: %+v", info)
	}
	if !reflect.DeepEqual(f.args[0], []string{"get", "t1", "--json"}) {
		t.Fatalf("args %v", f.args[0])
	}
}

func TestGetParsesStatus(t *testing.T) {
	f := &fake{out: `{"address":"t1","status":{"state":"working","msg":"hi"},"status_ms":5}`}
	info, err := Client{R: f}.Get("t1")
	if err != nil {
		t.Fatal(err)
	}
	if info.Status == nil || info.Status.State != "working" || info.Status.Msg != "hi" || *info.StatusMs != 5 {
		t.Fatalf("got %+v", info)
	}
}

func TestIsLocal(t *testing.T) {
	if !IsLocal("t3") || IsLocal("remote1/t3") {
		t.Fatal("IsLocal wrong")
	}
}

func TestCommandArgs(t *testing.T) {
	f := &fake{}
	c := Client{R: f}
	if _, err := c.ReadFile("remote1", "/a/b"); err != nil {
		t.Fatal(err)
	}
	c.Send("t1", "hello")
	c.Label("t1", "k=v")
	c.Wait("t1", 30)
	want := [][]string{
		{"file", "read", "--on", "remote1", "/a/b"},
		{"send", "t1", "hello"},
		{"label", "t1", "k=v"},
		{"wait", "t1", "--timeout", "30"},
	}
	if !reflect.DeepEqual(f.args, want) {
		t.Fatalf("got %v", f.args)
	}
}

func TestErrorsPropagate(t *testing.T) {
	f := &fake{err: errors.New("boom")}
	if _, err := (Client{R: f}).List(); err == nil {
		t.Fatal("want error")
	}
	if err := (Client{R: f}).Send("t1", "x"); err == nil {
		t.Fatal("want error")
	}
}

// helperEnv makes the re-executed test binary act as a fake hc (no sh needed).
func helperExec(t *testing.T, timeout time.Duration) Exec {
	t.Helper()
	t.Setenv("STRIKER_HELPER_PROCESS", "1")
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	return Exec{Bin: exe, Timeout: timeout}
}

func TestHelperProcess(t *testing.T) {
	if os.Getenv("STRIKER_HELPER_PROCESS") != "1" {
		return
	}
	args := os.Args
	for i, a := range args {
		if a == "--" {
			args = args[i+1:]
			break
		}
	}
	switch args[0] {
	case "stderr":
		fmt.Fprint(os.Stderr, "oops\nmore\n")
		os.Exit(3)
	case "sleep":
		time.Sleep(10 * time.Second)
	case "spew": // prints without end, like a file that is a device
		chunk := []byte(strings.Repeat("x", 64<<10))
		for {
			if _, err := os.Stdout.Write(chunk); err != nil {
				os.Exit(1)
			}
		}
	}
	os.Exit(0)
}

// A call that prints without end is stopped at maxOutput instead of filling memory until its timeout.
func TestExecStopsEndlessOutput(t *testing.T) {
	old := maxOutput
	maxOutput = 1 << 20
	defer func() { maxOutput = old }()
	start := time.Now()
	out, err := helperExec(t, 30*time.Second).Run("-test.run=TestHelperProcess", "--", "spew")
	if err == nil || !strings.Contains(err.Error(), "more than 1 MB of output") || len(out) != 0 {
		t.Fatalf("got %d bytes, %v", len(out), err)
	}
	if time.Since(start) > 10*time.Second {
		t.Fatal("waited for the timeout instead of stopping the child")
	}
}

// An error names the call, not the text it carried: a prompt or brief is cut to its first line.
func TestExecErrorShortensArguments(t *testing.T) {
	prompt := "Du bist der implementer für Task 2.\n\n### Task 2: secret steps\n" + strings.Repeat("step ", 400)
	e := &ExecError{Args: []string{"run", "--on", "remote1", "--name", "implementer-2", "--", "sh", "-lc", prompt}, Err: errors.New("exit status 1"), Stderr: "parent ended\nmore"}
	msg := e.Error()
	if strings.Contains(msg, "secret steps") || len(msg) > 300 {
		t.Fatalf("the prompt is in the message (%d bytes): %s", len(msg), msg)
	}
	for _, want := range []string{"hc run --on remote1 --name implementer-2 -- sh -lc Du bist der implementer für Task 2.…", ": exit status 1: parent ended"} {
		if !strings.Contains(msg, want) {
			t.Errorf("message lacks %q: %s", want, msg)
		}
	}
	long := &ExecError{Args: []string{"send", "t1", strings.Repeat("ä", 500)}, Err: errors.New("x")}
	if got := long.Error(); !strings.Contains(got, strings.Repeat("ä", 80)+"… ") && !strings.Contains(got, strings.Repeat("ä", 80)+"…:") {
		t.Errorf("long argument not cut at 80 characters: %s", got)
	}
	if got := argLine([]string{"ls", "--json"}); got != "ls --json" {
		t.Errorf("short call changed: %q", got)
	}
	// the reason is a line of stderr, which whoever wrote it made as long as they liked
	noisy := &ExecError{Args: []string{"exec", "--on", "remote1", "cat", "/x"}, Err: errors.New("exit status 1"), Stderr: strings.Repeat("ö", 100000) + "\nmore"}
	if got := noisy.Error(); len([]rune(got)) > 400 || !strings.HasSuffix(got, strings.Repeat("ö", 300)+"…") {
		t.Errorf("the first line of stderr is not cut: %d characters", len([]rune(got)))
	}
}

func TestExecNonZeroCarriesStderr(t *testing.T) {
	_, err := helperExec(t, 0).Run("-test.run=TestHelperProcess", "--", "stderr")
	var ee *ExecError
	if !errors.As(err, &ee) || ee.Stderr != "oops\nmore\n" {
		t.Fatalf("got %v", err)
	}
	if err.Error() == "" || !strings.HasSuffix(err.Error(), ": oops") {
		t.Fatalf("message %q", err.Error())
	}
}

func TestExecTimesOut(t *testing.T) {
	start := time.Now()
	_, err := helperExec(t, 100*time.Millisecond).Run("-test.run=TestHelperProcess", "--", "sleep")
	if err == nil || !strings.Contains(err.Error(), "timed out after 100ms") || !strings.HasPrefix(err.Error(), helperExec(t, 0).Bin+" -test.run=TestHelperProcess: ") {
		t.Fatalf("got %v", err)
	}
	if time.Since(start) > 5*time.Second {
		t.Fatal("did not stop the child")
	}
}

func TestTimeoutForHonoursOwnTimeout(t *testing.T) {
	x := Exec{}
	if d := x.timeoutFor([]string{"wait", "t1", "--timeout", "90"}); d != 100*time.Second {
		t.Fatalf("wait 90: %v", d)
	}
	if d := x.timeoutFor([]string{"wait", "t1", "--timeout", "5"}); d != 30*time.Second {
		t.Fatalf("wait 5: %v", d)
	}
	if d := x.timeoutFor([]string{"ls", "--json"}); d != 30*time.Second {
		t.Fatalf("ls: %v", d)
	}
	if d := (Exec{Timeout: time.Second}).timeoutFor([]string{"ls"}); d != time.Second {
		t.Fatalf("explicit: %v", d)
	}
}

func TestExecErrorNamesBinary(t *testing.T) {
	_, err := Exec{Bin: "definitely-not-a-real-binary-xyz"}.Run("do", "x")
	if err == nil || !strings.HasPrefix(err.Error(), "definitely-not-a-real-binary-xyz do x:") {
		t.Fatalf("got %v", err)
	}
}
