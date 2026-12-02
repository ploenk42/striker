// Package hc wraps the herdr `hc` command line client.
package hc

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

// Runner runs hc with the given arguments and returns stdout.
type Runner interface {
	Run(args ...string) (stdout []byte, err error)
}

// ExecError is returned by Exec when hc exits non-zero.
type ExecError struct {
	Bin    string // binary that failed (default "hc")
	Args   []string
	Stderr string // full stderr
	Err    error

	Timeout bool
}

func (e *ExecError) Error() string {
	if e.Timeout {
		return e.Err.Error()
	}
	first, _, _ := strings.Cut(strings.TrimSpace(e.Stderr), "\n")
	// the reason, not a megabyte of it: a line of stderr can be as long as whoever wrote it liked (a login
	// profile that prints, a file read as an error text), and this text goes into ledgers and messages
	if r := []rune(first); len(r) > 300 {
		first = string(r[:300]) + "…"
	}
	bin := e.Bin
	if bin == "" {
		bin = "hc"
	}
	return fmt.Sprintf("%s %s: %v: %s", bin, argLine(e.Args), e.Err, first)
}

// argLine is the command line for an error text. An argument can be a whole
// prompt or brief (hc run, hc send): each is cut to its first line and 80
// characters, the line to 400. So a failure says what was called and why it
// failed, and whoever is told about it (an agent, through the relay) is not
// handed the text the call carried.
func argLine(args []string) string {
	const maxArg, maxLine = 80, 400
	parts := make([]string, len(args))
	for i, a := range args {
		first, _, cut := strings.Cut(a, "\n")
		if r := []rune(first); len(r) > maxArg {
			first, cut = string(r[:maxArg]), true
		}
		if cut {
			first += "…"
		}
		parts[i] = first
	}
	line := strings.Join(parts, " ")
	if r := []rune(line); len(r) > maxLine {
		line = string(r[:maxLine]) + "…"
	}
	return line
}

func (e *ExecError) Unwrap() error { return e.Err }

// Exec runs the real hc binary (Bin, default "hc").
type Exec struct {
	Bin     string
	Timeout time.Duration // per call; 30s when zero
}

const defaultTimeout = 30 * time.Second

// timeoutFor: Timeout if set, else 30s, but a call carrying its own `--timeout N`
// (hc wait) gets N+10s so the wrapper never cuts it short.
func (x Exec) timeoutFor(args []string) time.Duration {
	if x.Timeout != 0 {
		return x.Timeout
	}
	d := defaultTimeout
	for i, a := range args {
		if a == "--timeout" && i+1 < len(args) {
			if n, err := strconv.Atoi(args[i+1]); err == nil && time.Duration(n+10)*time.Second > d {
				d = time.Duration(n+10) * time.Second
			}
		}
	}
	return d
}

// maxOutput bounds what one call may print (stdout, and stderr on its own).
// Striker reads files and listings that agents write; a status file swapped
// for a device or grown without end must not grow serve's memory with it. The
// largest honest answers (a hundred files of an OpenSpec store in one git
// show) stay far below.
var maxOutput = 64 << 20

// capped is a buffer that takes at most max bytes; the first write beyond
// calls over (which ends the command) and is refused. The buffer is a field,
// not embedded: its ReadFrom would be promoted, io.Copy would use it and
// never come by Write.
type capped struct {
	buf  bytes.Buffer
	max  int
	over func()
	hit  bool
}

func (c *capped) Write(p []byte) (int, error) {
	if c.buf.Len()+len(p) > c.max {
		if !c.hit {
			c.hit = true
			c.over()
		}
		return 0, errors.New("too much output")
	}
	return c.buf.Write(p)
}

func (c *capped) Bytes() []byte  { return c.buf.Bytes() }
func (c *capped) String() string { return c.buf.String() }

func (x Exec) Run(args ...string) ([]byte, error) {
	bin := x.Bin
	if bin == "" {
		bin = "hc"
	}
	timeout := x.timeoutFor(args)
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, bin, args...)
	cmd.WaitDelay = 2 * time.Second // do not hang on pipes held by grandchildren
	out := &capped{max: maxOutput, over: cancel}
	errb := &capped{max: maxOutput, over: cancel}
	cmd.Stdout, cmd.Stderr = out, errb
	if err := cmd.Run(); err != nil {
		first := ""
		if len(args) > 0 {
			first = args[0]
		}
		if out.hit || errb.hit {
			return nil, &ExecError{Bin: bin, Args: args, Err: fmt.Errorf("%s %s: more than %d MB of output", bin, first, maxOutput>>20), Timeout: true}
		}
		if ctx.Err() == context.DeadlineExceeded {
			return out.Bytes(), &ExecError{Args: args, Stderr: errb.String(), Err: fmt.Errorf("%s %s: timed out after %s", bin, first, timeout), Bin: bin, Timeout: true}
		}
		return out.Bytes(), &ExecError{Bin: bin, Args: args, Stderr: errb.String(), Err: err}
	}
	return out.Bytes(), nil
}

type Terminal struct {
	Address string `json:"address"`
	Agent   string `json:"agent"` // the program herdr recognised, e.g. "claude-code"
	Status  string `json:"status"`
	Cwd     string `json:"cwd"`
	Where   string `json:"where"`
}

type Info struct {
	Address   string            `json:"address"`
	Cwd       string            `json:"cwd"`
	CreatedMs int64             `json:"created_ms"`
	Labels    map[string]string `json:"labels"`
	Status    *struct {
		State string `json:"state"`
		Msg   string `json:"msg"`
	} `json:"status"`
	StatusMs *int64 `json:"status_ms"`
	// State is "live" or "finished": hc get answers for a terminal whose program has ended too, and Reason
	// says why it ended (exited, killed, …).
	State  string `json:"state"`
	Reason string `json:"reason"`
}

// Finished reports whether the terminal's program has ended: it takes no message any more.
func (i Info) Finished() bool { return i.State == "finished" }

// IsLocal reports whether addr is on this machine (no machine prefix).
func IsLocal(addr string) bool { return !strings.Contains(addr, "/") }

type Client struct{ R Runner }

// Machine is another machine hc knows, with the state of hc's line to it as `hc ls` and `hc machine ls` report
// it: "connected", or "connecting", "needs_login", "unreachable" (hc schema, MachineView).
type Machine struct {
	Name  string `json:"name"`
	State string `json:"state"`
}

// Cut reports whether hc has no line to machine now, going by its list of machines. hc lists "this machine's
// terminals, then each connected machine's" (hc schema, ListResult): of a machine that is not connected it lists
// none, whether any run there or not, and waits for none. So an empty answer about a cut machine is no answer.
// A machine the list does not name (this computer, or one taken out of hc) is not cut.
func Cut(ms []Machine, machine string) bool {
	for _, m := range ms {
		if m.Name == machine && m.State != "connected" {
			return true
		}
	}
	return false
}

// CutError: hc has no line to Machine now and so cannot say what runs there.
type CutError struct{ Machine string }

func (e *CutError) Error() string { return fmt.Sprintf("hc erreicht %s gerade nicht", e.Machine) }

func (c Client) list(args ...string) ([]Terminal, []Machine, error) {
	out, err := c.R.Run(args...)
	if err != nil {
		return nil, nil, err
	}
	var v struct {
		Terminals []Terminal `json:"terminals"`
		Machines  []Machine  `json:"machines"`
	}
	if err := json.Unmarshal(out, &v); err != nil {
		return nil, nil, fmt.Errorf("hc %s: parse: %w", strings.Join(args, " "), err)
	}
	return v.Terminals, v.Machines, nil
}

func (c Client) List() ([]Terminal, error) {
	ts, _, err := c.list("ls", "--json")
	return ts, err
}

func (c Client) ListLabel(k, v string) ([]Terminal, error) {
	ts, _, err := c.Labelled(k, v)
	return ts, err
}

// Labelled is ListLabel with hc's list of machines from the same answer, for whoever acts on "none runs" (see
// Cut).
func (c Client) Labelled(k, v string) ([]Terminal, []Machine, error) {
	return c.list("ls", "--label", k+"="+v, "--json")
}

// ListLabelOn is ListLabel for the terminals of one other machine. cut: hc has no line to it now, so that an
// empty list does not mean that none runs.
func (c Client) ListLabelOn(machine, k, v string) (ts []Terminal, cut bool, err error) {
	all, ms, err := c.Labelled(k, v)
	if err != nil {
		return nil, false, err
	}
	for _, t := range all {
		if m, _, remote := strings.Cut(t.Address, "/"); remote && m == machine {
			ts = append(ts, t)
		}
	}
	return ts, Cut(ms, machine), nil
}

// Machines lists the other machines hc knows and the state of its line to each (`hc machine ls`).
func (c Client) Machines() ([]Machine, error) {
	out, err := c.R.Run("machine", "ls", "--json")
	if err != nil {
		return nil, err
	}
	var v struct {
		Machines []Machine `json:"machines"`
	}
	if err := json.Unmarshal(out, &v); err != nil {
		return nil, fmt.Errorf("hc machine ls: parse: %w", err)
	}
	return v.Machines, nil
}

// ErrorKind is the kind of hc's own answer in a failed call: hc prints {"error":{"kind":…}} as one line on
// stderr, "not_found" for a terminal or file that does not exist, "unavailable" for a machine it has no line to,
// "machine_unknown", "blocked" and more (hc schema, the methods' errors). "" if err is no failed hc call or
// carries no such line: the program hc ran failed by itself, or the call timed out.
func ErrorKind(err error) string {
	var xe *ExecError
	if !errors.As(err, &xe) {
		return ""
	}
	// ssh or the shell may have put lines of their own before hc's
	for _, l := range strings.Split(xe.Stderr, "\n") {
		var v struct {
			Error struct {
				Kind string `json:"kind"`
			} `json:"error"`
		}
		if json.Unmarshal([]byte(strings.TrimSpace(l)), &v) == nil && v.Error.Kind != "" {
			return strings.ToLower(v.Error.Kind)
		}
	}
	return ""
}

// Unreached reports whether err is hc failing to reach a machine, rather than an answer about what was asked of
// it there: hc says it has no line to the machine ("unavailable", or a listing that leaves the machine out), or
// the call timed out.
func Unreached(err error) bool {
	var xe *ExecError
	if errors.As(err, &xe) && xe.Timeout {
		return true
	}
	var ce *CutError
	return errors.As(err, &ce) || ErrorKind(err) == "unavailable"
}

// Gone reports whether err is hc's word that the terminal at addr is no more: its program ended ("finished",
// which hc send and the like answer for such a terminal), or no terminal is there ("not_found") and hc has a line
// to addr's machine. Without that line the word says nothing: hc lists none of the terminals of a machine it does
// not reach, and whether it would still find one of them is not known. So "not found" for a terminal on another
// machine counts only while hc names that machine as connected; if hc cannot say that either, the terminal is not
// taken for gone.
func (c Client) Gone(addr string, err error) bool {
	switch ErrorKind(err) {
	case "finished":
		return true
	case "not_found":
	default:
		return false
	}
	m, _, remote := strings.Cut(addr, "/")
	if !remote {
		return true
	}
	ms, err := c.Machines()
	return err == nil && !Cut(ms, m)
}

func (c Client) Get(addr string) (Info, error) {
	var info Info
	out, err := c.R.Run("get", addr, "--json")
	if err != nil {
		return info, err
	}
	if err := json.Unmarshal(out, &info); err != nil {
		return info, fmt.Errorf("hc get %s: parse: %w", addr, err)
	}
	return info, nil
}

func (c Client) ReadFile(machine, path string) ([]byte, error) {
	return c.R.Run("file", "read", "--on", machine, path)
}

func (c Client) Send(addr, text string) error {
	_, err := c.R.Run("send", addr, text)
	return err
}

func (c Client) Label(addr, kv string) error {
	_, err := c.R.Run("label", addr, kv)
	return err
}

func (c Client) Wait(addr string, timeout int) error {
	_, err := c.R.Run("wait", addr, "--timeout", strconv.Itoa(timeout))
	return err
}
