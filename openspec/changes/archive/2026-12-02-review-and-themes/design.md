# Design: review, fewer process starts, themes

## Request (the person, 2026-12-01)

"Do a full code review and optimize autonomously for efficiency and effectiveness. make sure other themes can be
added easily afterwards." No questions back: the decisions below are Striker's, each with its reason, for the person
to read afterwards.

## The review

Four reviews, each read-only, by a reviewer that did not write the code:

| Part | What it read |
| --- | --- |
| A | the open change bridge-navigation, as a diff against the default branch |
| B | the Go data path, whole files: `serve`, `bridge`, `overview`, `repoview`, `gitrepo`, `openspec`, `plans`, `graph`, `issues` |
| C | fleet and agents, whole files: `cmd/striker`, `coord`, `lead`, `dispatch`, `relay`, `status`, `crew`, `statusline`, `fleet`, `hc`, the setup scripts and both installers |
| D | the mod, whole files: everything in `lcars/` |

A finding is a claim until the code confirms it: Striker traces every one before fixing it, and drops what does not
hold. Findings of part A belong to bridge-navigation and were fixed on its branch (25 findings, 12 important: a
pseudo-tab that hid a worktree's own change, links that could start a program, a docs page that broke the site's
build, and so on; that change's design and spec say what moved). Findings of B, C and D are fixed here, one task per
part; `plan.md` lists them with what was done or why not.

Two things the review found about checking the mod itself:

- `herdr-app check <folder>` does report, but on Windows a direct call loses its output: every earlier "no output"
  was read as "passed" and told nothing. Called with its output sent to files it says `check passed` or names the
  error. `plan.md` gives the call.
- The mod has type declarations (`gpui-kit.d.ts`, written by Herdr). TypeScript's checker, run over the mod without
  strict mode, names every unknown identifier and every import that a file does not export. It is used here as a
  check before and after each refactoring; it is not part of the repo (the mod has no build step and needs none).

## Fewer process starts

`striker serve` answers from caches, but filling them costs a process per question: `hc` for terminals, `git` for
repos, and for a repo on another machine one `hc exec` or `hc file read` per git call or file. Counted for a fleet
of five repos (four on one remote machine) and six terminals:

| Work | Before | After |
| --- | --- | --- |
| the reports (`/status`, `/crew`), every 20 s | 28 starts of `hc` | 17 |
| one remote repo shown in SPEC (`/space`, `/overview`, `/doc`), every 10 s | 13 git or file calls through `hc` | 3, and 2 more once a minute |

**The reports share hc's listings** (`hc.Cache`). `status.Build`, `crew.Build`, `status.For` and the repo view each
list the terminals and then ask `hc get` for every one. A caching runner in front of `hc` keeps the answers of
`hc ls …` and `hc get …` for 5 s and lets concurrent askers share one call. Everything else passes through. Only the
reports get it: the relay acts on what it reads (it starts an agent and then looks for it) and keeps the plain
client. Five seconds add little to answers that are rebuilt every 10 to 60 s. Errors are not kept.

**The Bridge's checks hold for a minute** (`bridge.memo`). Every request first asked git whether the path is a
worktree's top (the guard that keeps a request from reading any folder), most asked for the main checkout's path,
and `/doc` asked whether the file is tracked. These answers change when a repo is moved or a file is untracked, not
between two polls. A positive answer is kept for 60 s per machine and path (and file); a negative one is never kept,
so a repaired repo or a newly tracked file shows at the next ask. The guard is not weakened: what passes was a
worktree top, and a tracked file, less than a minute ago.

**`/doc` costs one git call.** It reads the working file and its HEAD version and compares them itself (see below:
it no longer runs `git diff`). Before, a changed file cost two calls.

**`/space` reads the spec's headings once a minute**, not with every answer: they are only the list the Bridge
shows until `/doc` answered.

Not done: one terminal pass for `status.Build` instead of one `hc ls --label` per repo (it would change how a
vanished lead is reported and rewrite most of the package's tests for five starts per tick), and answering the
Bridge's lead and coordinator state from the last `/status` report (it would tie two endpoints' freshness together).

## What the review changed in the Go data path

`plan.md` (Task 6) lists the 28 findings. The decisions behind the larger ones:

**git cannot start a repo's programs.** `striker serve` runs git with the person's rights, also in repos whose
`.git` an agent can write (a fleet repo on another machine belongs to the person and is open to the fleet user).
Git starts programs a repo's config and attributes name: clean filters, diff drivers and textconv when it compares
files, the fsmonitor hook when it reads the index, gpg for `git log` under `log.showSignature`, a pager. Two
measures, both in `gitrepo`, so no caller can forget them:

- every call carries `--no-pager -c core.fsmonitor=false -c log.showSignature=false` (the command line wins over the
  repo's config), and `-c core.quotePath=false` so that listings give file names as they are;
- Striker does not run `git diff`. `/doc` was its only use; `gitrepo.Diff` now lines the HEAD version (`git show`,
  which prints a blob as it is) up with the working file: Myers' algorithm on lines, common top and bottom cut off
  first, hunks numbered as `git diff -U0` numbers them. A test compares its numbers with git's on a real repo. Two
  texts that differ in more than 1,000 lines are shown as one change. Line ends count as LF, so a file checked out
  with CRLF is not "all changed".

A branch name that starts with `-` (git refuses to create one, a writer of `.git` can) is no branch for Striker, so
none reaches a command line. What Striker still runs is plumbing that reads (`rev-parse`, `for-each-ref`,
`ls-tree`, `ls-files`, `show <blob>`, `log --format`, `rev-list`, `worktree list`, `branch --show-current`). The
further step the reviewer of part C proposed, running the Bridge's git as the fleet user through `sudo`, was weighed
and left: it would put a login shell in front of every git call of a remote repo, and with the measures above there
is no program left for git to start. `striker issues` commits and runs hooks, as any commit does; it is the person's
own command in their own checkout.

**One read per repo, not per worktree** (`bridge/cache.go`, `handler.go`). The repo view, the repo's parts and the
lead's state are the same for every worktree of a repo; the Bridge of each worktree space read them for itself.
They are now kept under the repo's main checkout (`Source.Place` checks the path and names it), so a lead's space
and its coordinators' spaces share one read. What is a worktree's own (its branch and plan, its spec's headings) is
kept per worktree. One cache type holds all five kinds and gives them the same rules: fresh for its time; out of
date it still answers while it is read anew, but only up to three minutes (a view from before a pause is not
shown: the ask waits); asks for the same key share one read; a failure answers for five seconds instead of being
read again by every ask; a panic is a failed read. Keys are spelled one way (`local` is this machine; slashes; the
case of a Windows path), and keys nobody asks for go when there are 256.

**The repo view reads what it shows** (`repoview.Gather`). With an OpenSpec store on the default branch the view
is built from the store alone. Reading the legacy docs of every branch, every branch's merge commit and every
branch's whole store was work nobody looked at. Now: no legacy docs; of the branches only those a change names,
their commits, and the merge commit only where an archived change needs it; from an active change's branch only
that change's folder (`openspec.ReadChange`: `.openspec.yaml`, `tasks.md`, `plan.md`). The store on the default
branch is read once for the view and for `/overview`, and only the files that are parsed (not the spec deltas of
every change). GitHub is asked for closed issues only when a task that is not archived carries an issue. A repo
without a store is read as before.

**Markdown is read one way** (`internal/md`). Five readers each split lines and tracked code fences their own way,
three of them not at all. `planBodies` and `ParsePlan` ended a task's text at the first line starting with `#`,
also inside a code block, so a shell comment cut the task off: the Bridge showed half the steps and
`striker dispatch` handed an implementer half its task. `md.Fence` follows fences as Markdown defines them (three
or more backticks or tildes, closed by at least as many of the same, so a block can quote shorter fences), at any
indentation, because a plan's code sits under its steps. `md.Lines` drops a byte order mark.

**The reports rest when nobody reads them** (`serve`). `/status` and `/crew` were rebuilt every 20 s for as long as
serve ran: with Herdr closed, some 17 hc starts and a round of remote file reads every 20 s for nobody. A report is
now rebuilt on the interval only while it was asked for within the last three intervals; the first ask after a
pause waits for a new one.

**A web page cannot make serve work** (`hostGuard`). The Host check stops a page whose domain was re-pointed at
127.0.0.1. It does not stop a page that points an image at `http://127.0.0.1:7522/repo?…`: that request carries the
right Host, and although the page cannot read the answer, each request starts git or hc. Browsers name the site a
request comes from (`Sec-Fetch-Site`); only the person's own requests (`none`: the address bar) and the listener's
own pages pass. The mod and curl send no such header. The guard also accepts the address serve really listens on
(`--addr [::1]:7522` answered every request with 403).

Left as it is: the task texts of archived changes travel with every `/repo` answer (about 120 of 160 kB for this
repo). The PLAN of a finished change shows its steps from them, and the answer never leaves the loopback.

## What the review changed in fleet and relay

`plan.md` (Task 7) lists the 29 findings. What the relay promises, and how it now keeps it:

**A request is carried out once, also across a kill.** The ledger got its entry after the action, so a serve
that was stopped in between (every `install.ps1` stops it hard) carried the request out again: a second
implementer in the same worktree. The entry is now written first, as `pending`. A serve that finds a pending
entry at its start does not guess: it tells the requester that the request was cut short and that it does not
know whether it took effect, and the requester decides. Carrying it out again was the alternative; it is wrong
exactly when it matters (the agent runs).

**An answer arrives, or Striker keeps trying.** Relayed agents end their turn after writing a request and wait
for Striker's message. That message was sent once, and a failure of `hc send` (the requester sat in front of a
dialog, hc had a bad moment) lost it: the agent waited for ever. The answer now stays in the ledger entry until
it has been delivered, and every tick sends what is open, for an hour. The same for a task agent's result: a
coordinator that is gone ends the watch, as before; a delivery that failed does not, it is tried again with
pauses growing from ten seconds to five minutes, for a day. And when hc fails before anything was started
(Striker cannot even ask whether the coordinator runs), nothing is recorded: the id is not used up for a fault
the requester did not cause, and the next tick tries again.

**A coordinator that starts in front of a dialog is started.** The first start in a new worktree shows Claude's
trust question; `coord.Start` then returned "not ready" with command lines for a human at a shell, and the relay
passed that on to a lead that has no shell with hc, as a refusal. A retry was refused too (the coordinator
exists). Now the request counts as carried out, the lead is told that the coordinator waits for the human, the
board shows the coordinator as blocked, and the relay sends the brief by itself once the terminal is neither
blocked nor working.

**Text goes to the agent, not to its address.** hc numbers terminals anew after a machine restarted. The ledger
kept addresses for ever: a `send` could type a coordinator's text into whatever had the address now (a shell of
the person), and the watcher could pass that terminal's screen to a coordinator. Before a send and before a
screen is read, Striker now asks hc whether the terminal carries the labels it started the agent with (task,
role, change) and, where it noted that, was made at the same time. If not, the agent has ended.

**What an agent wrote cannot pass for Striker's word.** The briefs take a `[Striker]` message that quotes the
human's answer for an approval. Three ways led agent text behind `[Striker]`: a request id (typed back in full
when refused, line breaks and all), a task or terminal name in a refusal, and a task agent's last answer passed
on to its coordinator. Ids and names are now quoted and cut short (an invalid id is kept in the ledger as a
hash), and a line of an agent's answer that begins with `[Striker]` is passed on with a quote mark in front; the
coordinator's brief says that nothing after the first sentence of such a message is an approval. A coordinator's
text to its own task agent is left as it is: the coordinator decides for its task agents anyway.

**Status files are read when they change, however old they are.** The relay listed the files changed within a
day and read each of them on every tick: a request written on Friday was never seen on Monday, and a folder
with one file per change ever worked on cost one hc call per file every ten seconds. It now lists all plain
files with time and size (one call per machine) and reads the ones that changed. The step itself needed a guard:
a folder can hold requests the old relay never saw and never recorded (serve was off for more than a day, or the
ledger was started anew), and read without a limit they would all be carried out at the first tick, a coordinator
started for a change from weeks ago. So once per machine, before its requests are first handled, the files older
than a day are looked through and every request the ledger does not know is recorded as not carried out
(`Baseline`). Found while preparing to run the new serve against the real fleet, not by a reviewer.

**serve ends with its task on Windows.** The scheduled task runs `conhost.exe --headless striker.exe serve`, and
stopping the task ends only the console host. The serve left behind held its port, so a restarted task could
not listen, and every hc and git it started ended with 0xC0000142: they are console programs and their console
was gone. Reproduced with a test serve, then fixed where it starts: serve watches the console host that started
it and ends with it. Starting the children with a console of their own was the alternative; it would keep a
serve running that nobody can stop through its task.

**The setup script trusts nothing in folders the agents write.** `awayteam.sh` runs as root and is run again
after every new repo. It walked a pattern beside each repo and changed owners and modes of everything in the
status folder; in both places an agent could put a link and have root act on its target. It now touches only
what its arguments name, follows no link, and sets owner and mode only on the files it creates itself. The
agents still need to add worktrees beside the repos; the sticky bit on that folder takes the renaming and
replacing of other entries away from them. What that leaves is B8.

## What the review changed in the mod

`plan.md` (Task 8) lists the 33 findings. The decisions behind the larger ones:

**A place is the worktree, not the folder a terminal stands in.** The Bridge keys everything it keeps (the pick,
the mode, the answers of all four endpoints) by the place it shows. For a space outside the fleet the place came
from the first terminal's live folder, so a `cd docs` there was "another place": the pick was dropped, the mode
reset and everything asked again. The poll now asks git for the top of the raw folder and keys by that; the draw
resolves the same way without asking (what git answered for this folder, else the deepest known top the folder
lies in). The bottom field's terminal is kept with its place and goes when the place changes. (Where git's
answers are kept, and how two places are compared, changed again with the second review; see there.)

**One writer of the layout.** `layout()` carries which child the work area's stack shows, and `layout.set` writes
it into the layout file. The bottom-field swap knew that (it sets the stack back to `main` for the file and selects
the shown child again); the prompt fix did not, so after a restart of Striker with the board open the file named
the board, and after the next app start a click on a space no longer brought the terminals back. Both go through
`setLayout` now, which also does nothing in a check run of the mod. And `toTerminals` selects `main` whatever the
keys say, so a layout file from before is repaired by the first click.

**The frame redraws when something changed.** Every `setShared` redraws every part. Two polls wrote on every
round: the fleet (its scan text holds the second of the scan) and the crew (tokens and "last seen" move while any
agent works). The fleet is now written when its content changed, and the scan text counts only while the board,
which alone shows it, is on screen; the crew is compared by what its rows show. Six of the nine parts also redrew
every 15 s for a clock they do not show; only the top (its stardate), the board and the Bridge keep a timer. And
while the system does not present the window (minimised, hidden, on macOS fully covered) no timer redraws and no
poll asks; the first draw after that asks at once. With the reports of `striker serve` resting when nobody asks,
a minimised Herdr now costs neither side anything. Left: painting the tree's marks as grouped paths and keeping
its layout between draws (8.29); with the changes above the bottom field is drawn far less often, and the tree
is small.

**What the lead wrote is read as what it should be.** The status file is the agent's own writing and reaches the
mod as it is. A `needs_you` that was a string threw inside `view()`, which the sidebar, the status row and the
board all draw with: three blank parts until the file was repaired. Every field is now taken only in its shape
(a list, a text or number, a progress with a total); anything else counts as missing.

**Stale is said, not shown as fact.** When `striker serve` stops answering, the mod keeps the last answer. The
board said STALE; the sidebar's slab and the status row went on pulsing "01 NEED YOU" from before. They now turn
neutral and say STALE, and the crew's names are dropped after three minutes without an answer (they would
otherwise stay on whatever terminals later carry those addresses).

**A block that lost its end is changed.** The block diff marks what a hunk touches. A deletion at the very end or
start of a block touches no line of the new block, so the block stayed "same" (and, for an end cut, its old
version was drawn after it). Such a hunk now counts for the block it cut, by what the old text had there. (That
was a rule for one kind of hunk; the second review replaced it by one rule for all, see there.)

**Fences are read one way, here too.** `docHeadings` and `taskSteps` follow the same rule as Striker's
`internal/md` (mark and length, any indentation). And a WORKING card's `STEP n/m` comes from the ticks in the
task's own plan text instead of Striker's count, which for an OpenSpec task is always one step.

## What the second review changed

Tasks 6 to 8 rewrote a good part of the relay, the Bridge's data path and the mod's poll, and the one who wrote
that was the one who had reviewed the code before. So the diff of those three tasks went to two reviewers who had
seen none of it, one for Go and one for the mod, with the brief to find what the changes broke or left half done
and to prove it with a run. `plan.md` (Task 9) lists what they found: fifteen points each. Most are in code those
tasks wrote. The decisions behind the larger ones:

**An empty list says nothing about a machine hc does not reach.** hc lists the terminals of this machine and of
each connected machine. A machine that is connecting, needs a login or is unreachable is named in the answer's
`machines`, and its terminals are left out (hc's own schema says so: `ListResult`, `MachineView.state`). The relay
asks hc "who carries this label" in six places and took an empty answer for "nobody": the answer to a request was
dropped, a watch was closed because "the coordinator is gone", a dispatch was refused for the same reason or its
count of running agents came out too low, and `start-lead` and `start-coordinator` would have started a second
one. `hc.ListLabelOn` now says whether hc had a line to the machine; without one nothing is concluded and the
question is asked again. The same care goes for hc's "no such terminal": it ends a watch, drops an owed brief or
refuses a `send` only when hc names that terminal's machine as connected (`relay.gone`). What hc answers to
`hc get` for a terminal of a machine it has lost was not looked at (no machine was cut off for it), so the code
takes neither possible answer for "gone". An answer for a requester on such a machine now waits a day, like a
watched agent's result, instead of an hour.

**A fault of hc before anything was started is not the request's outcome.** Task 7 left a request open when hc
could not say whether the coordinator runs. The same holds for every look before the start: finding the
worktree, reading the change, looking at the agent a `send` is for, and `hc run` answering that it has no line.
`hc.Unreached` names that kind of failure (hc's "unavailable", a machine left out of a listing, a timeout). It is
not for ever: after ten minutes the fault is recorded and answered like any other, so a requester does not wait
without a word on one that stays. A `hc run` that timed out is an outcome at once; the agent may be starting.

**After the start, what is missing is owed.** A coordinator that was started and labelled is there, and a second
request for it is refused. If hc then fails before the brief has gone out, refusing the first request too leaves
a coordinator that nobody can brief. `coord.Start` says which side of the start a failure is on
(`BriefError`), and the relay treats the later side like a coordinator in front of a dialog: the request counts
as carried out, the brief is sent with a later tick.

**One entry, two writers.** The relay loop clears an entry's answer, a watcher marks its result as delivered,
and both do it after hc calls that take seconds, from a copy they read before. Whoever wrote second undid the
other's field; a result was then told twice. `Ledger.Update` changes fields of the entry as it is now, under the
ledger's lock.

**A watch is of one agent.** hc gives addresses out again. The check "is this turn one I delivered already"
looked at every delivered turn the ledger knows for the address, also those of an agent that had it before: the
new agent's first result (turn 1) looked old (turn 2 was delivered) and was waited on for ever. Only the agent's
own life counts now, from its newest start entry on. And while a watch waits for a new turn after a `send`, it
asks once a minute whether the terminal still is the agent; before, it only asked once a result had come.

**What must arrive is sent until it does.** The notice that an agent waits for an input was sent once; if it did
not get through, the agent stayed blocked and its coordinator never heard. It is repeated like a result, with
growing pauses, for a day. The answer for a request cut short by serve's end was measured from when the request
was begun, so one failed try a night later ended it; its hour starts when the answer is written.

**The baseline holds a machine only for what may still come.** One old status file that hc cannot read kept
every request of its machine waiting, for good and without a line in the log. A file hc reached and could not
read (no permission, no text, gone meanwhile) is now named and skipped: the relay cannot read its requests in
any later tick either. A machine that does not answer, or a read that timed out, still holds it, and the log
says why, once an hour.

**The tracked check names a file.** `/doc` asked git whether its `file` is tracked and passed the name as git
takes pathspecs: `*.md` or `:(top)x.md` passed as soon as they matched any tracked file, and the file read after
that is the one literally so named, tracked or not. The name is now taken literally and compared with what git
lists. The check also looked at the index only; a working file replaced by a link since passes it. Git's own
comparison of index and working tree (`diff-files --raw`, which compares modes and runs nothing) closes that,
within the minute the check is kept for.

**Every copy of the mod knows the same tops.** Each part of the frame runs its own copy of the mod's code over
the same host state. Task 8 kept git's answer for a folder's top in a module variable, and only the Bridge's
copy polls: the bottom field, the tab bar and the board looked for a place's answers under the folder as the
space spells it, while they are kept under the top as git spells it. On Windows those differ for every local
space outside the fleet (backslashes against slashes), so the tree would have stood at SCANNING there. Git's
answers are now shared state (`bridge.tops`), published before anything is kept under them. Two places are
compared through those answers on both sides (`samePlace`), so it no longer matters in which spelling either
was noted; and a place noted for later (a pick, a jump, the bottom field's terminal) is the folder as the space
names it, because git may not have been asked about it yet when it is noted, and a guess noted then would stay
a guess.

**Arriving is not deciding.** When the Bridge comes to another place, what belongs to the place before goes: the
jump mark, the bottom field's terminal, the scroll position, the pick. Task 8 put all of that behind git's word
on what kind of checkout the new place is, to not decide the mode on a guess; in a folder without a repo that
word never comes, so nothing was cleared and git was asked with every tick. Only the mode waits now. A miss is
kept for half a minute like a failed ask for the top, and where git named no top it is not asked what kind of
checkout no repo is.

**The block diff is one rule.** 8.3 added a case for deletions that cut a block. The reviewer's three
counter-examples are the same fault with other hunks (new lines that belong to another block, a blank line put
in). Instead of more cases the diff now maps each line of the base to its place in the working text and asks one
thing of each old block: are all its lines still there, and are they a block by themselves? If so the pair is
unchanged; every other old block is struck and every other new block marked. A random check holds it to what
that means: what reads as unchanged is exactly what was there before and still is.

**A check that runs the poll.** None of the mod's faults above shows in `bridge.check.mjs`, which checks what
is pure; they are in what the poll does across ticks and between copies. `lcars/bridge.sim.mjs` loads `bridge.js`
and `striker.js` as they are under node, with stand-ins for the host's module and for gpui (`lcars/sim/`), and
plays scenarios: a space without a repo for a minute, a change of place, a jump into a folder git spells
differently, git answering late, a `cd`, two copies of the mod, the board opened after a quiet hour. Against the
mod as it was before this task six of its scenarios fail, each for the finding it is for.

## What the third review changed

A third reviewer read the second review's diff without having seen either review (findings 9.31 to 9.42 in
`plan.md`). Three of them were faults that matter; the rest were edges of the second review's own fixes.

**Git's word, not the working tree's look.** The tracked check rests on git comparing the index with the working
tree. Where git does not compare, the check saw nothing: a file marked assume-unchanged or skip-worktree is not
looked at, and a file below a folder that became a link is reported as gone, which the check let pass because a
gone file fails to open anyway. Through the link it does not fail. Now only entries git compares pass (`ls-files -v`
tags `H` and `M`), and a file git sees as gone is refused. Checking each folder on the way with `lstat` was the
other way; it would need a call of its own on another machine and repeat what git already does.

**An ended coordinator is none.** hc answers `hc get` for a terminal whose program has ended (`state: finished`)
and refuses a send to it with the kind `finished`. The second review's brief owed after a fault of hc took that for
a fault too: the lead heard that the coordinator ran. A finished terminal, or "no terminal" from an hc that reaches
the machine, is now the end of the start, and the request is refused with hc's reason. `hc.Client.Gone` holds that
rule for every caller. A lead that was told a brief would follow hears when it will not: its coordinator ended,
another terminal has the address, or it was not ready for a day.

**What an older relay could not read.** The baseline marks a machine once its old files were looked through. A
relay that reads more than the one before (a number as id, since 9.12) finds requests that relay never recorded,
and its mark says nothing about them. The mark carries a number now; a relay without a mark of its own number
makes the baseline once more. That is one ledger key per machine instead of a pass that imitates the old parser.

**Time that is not the requester's.** Two clocks counted time the machine was away: the hour an answer waits for a
requester that takes no message, and the ten minutes a request stays open while hc fails. The first counts from
when hc last did not reach the machine; the second needs six tries as well, since a request is not tried at all
while no file of its machine can be read.

**The place shown, not the folder noted.** The poll noted the folder a space names and judged later whether it was
another place by what git said by then. For a worktree inside another checkout that git could not name at first,
the folder later named itself, and the change of place was never made. The poll notes the top it showed; "another
place" is judged against that. The board's copy asks git about a folder before it makes an absolute path relative
to a guess.

## Weighed and left

From the second review:

- Comparing the fleet by the fields the parts outside the board read (9.28): the real `/status` was read three
  times, 20 s apart, with a lead at work, and only the report's `updated` moved, which the comparison leaves out
  already. Field by field, every new reader of the fleet would be a field to forget.
- `relay.gone` asks hc for its machines when a terminal is "not found" on another machine. That is one more call
  in a case that ends a watch anyway; what hc really answers for a terminal of a cut machine stays unknown.
- The draw's guess for a folder git was not asked about yet (the deepest known top it lies in) is wrong for a
  worktree that lies inside another checkout, until the poll has asked: at most one tick, in a space the Bridge
  is shown in for the first time. (The third review found two places where something was noted under the
  guess, 9.35 and 9.36; neither is any more.)

From the third review and the check in the app:

- The board's sideways scroll (8.22), so that many repos are not cut off: in the app it laid the columns out at
  the width of their longest line, and one repo's long task filled the board. Taken back in Task 10; with very
  many repos the columns are squeezed again.
- The board says SCAN FAILED under SCANNING while it waits for its ask after one that failed. Both are true.
- The tracked check is kept for a minute per file; a file swapped for a link within it is still read until the
  check is made again. Checking with every read would cost two git calls per ten seconds for every open
  document, on another machine each through hc.

From the review of fleet and relay, each recorded in `BUGS.md`:

- Worktrees in a folder of the agents' own instead of beside the repo (B8): right, but it moves folders on the
  person's remote machine and changes `fleet.json`; that is the person's call.
- Starting coordinators outside the relay loop (B9): the loop is serial on purpose (the ledger and the order of
  a file's requests); taking one action out of it needs more than this review should change unasked.
- One user for all agents of a machine (B10): the checks rest on which file a request stands in, and the system
  does not keep agents out of each other's files. Separate users per repo would; that is a new setup.
- Reading status files as the fleet user (`sudo … head -c`) instead of as the person: with `-type f`, a size
  limit and the output cap, what is left is a file swapped between listing and reading.

## Themes

**What "theme" means here.** The frame's colours and fonts: which hue stands for frame, alert, working, done and so
on. Shapes (elbows, round ends), sizes (`TEXT_MIN`, `TEXT_BODY`, `TOUCH`) and words stay the frame's own in every
theme. A frame of another shape is another mod; it can use the files that do not draw (`nav.js`, `overview.js`,
`board.js`, `space.js`, `tree.js`, `blocks.js`, `addr.js`). Splitting the drawing files further for that was weighed
and left: it moves 1,400 lines without changing what a theme can do.

**A theme is one file** in `lcars/themes/`, listed in `themes/index.js`:

- `role`: every role as `#rrggbb`. Two roles are new, `frame2` and `frame3`, for the hues the arms, tabs and passed
  phases took straight from the palette (`C.peach`, `C.tan`); with them no drawing file names a hue.
- `spaces`: the colours that tell machines apart.
- `herdr`: what Herdr draws itself and no role gives (the terminal's sixteen colours, Herdr's surfaces).
- `fonts`: the layout's two fonts.

**The palette is live.** `palette.js` exports `ROLE`, `STATUS` and `SPACE_COLORS` as before, so every place that
reads `ROLE.alert` stays as it is; `setTheme(name)` rewrites the three objects in place. What does not survive that
is a colour copied when a file loads. There were six such constants (`STATUS`, `STATUS_COLOR`, `LANE_COLOR`, `OVAL`,
`COLUMNS`, `LINE_IN`); they now hold role names or are functions. Rule: keep the role's name, ask for the colour
while drawing. The alternative, passing a theme object to every drawing function, would touch every one of those
places for the same effect.

**Which theme is shown:** the person's pick for the session (`lcars.theme:<name>`, shared state), else the theme
named like the shown layout (`shared("layout")`), else `lcars`. Every part calls `setTheme` at the start of its
`render`, which costs a string comparison when nothing changed. Considered and dropped:

- a `theme` prop on each layout block: the Bridge swaps the bottom block's content with `layout.set` and compares it
  with the file's, the machines popup is opened without the layout's props, and eight blocks would have to agree;
- Herdr's own themes (`theme()`, `app.theme`): they hold no second and third frame hue and no identity colours, so
  LCARS itself could not be said in one. Deriving a frame theme from any Herdr theme stays possible later: it would
  be one more entry in `THEMES` whose roles are computed.

**The layout file follows the theme.** Herdr draws terminals, pane borders and menus from the layout's `colors`, the
frame from the theme; both must agree. `themes/layout.js` makes a theme's layout from `layouts/lcars.json` (the
roles it can map, the theme's `herdr` entries, the fonts, the pane and prompt blocks' colours) and
`lcars/theme-layout.mjs <name>` writes `layouts/<name>.json`. A check asserts that `layouts/lcars.json` is exactly
what the LCARS theme makes, so the two cannot drift. The installers copy every layout, not only `lcars.json`.

**No second theme ships.** The person asked for themes to be easy to add, not for one. The check proves the seam
with themes it makes up (every role a different colour): the live objects, the status colours, the tree's lanes, the
board's lines, the prompt block and the layout all follow, and nothing else changes.

## Testing

- Go: `hc.Cache` (TTL, pass-through, errors, a shared call in flight); the memo (one ask per minute, per machine,
  failures not kept, no memo behaves as before); `/doc` with and without changes; `/space` headings per minute.
- Go, from the review: `gitrepo.Diff` against `git diff -U0` on a real repo; the argv of every git call; the
  parsers with code blocks, byte order marks, block lists; `Gather`'s git calls (which it makes and which not); the
  cache's ages, failures, shared read and pruning; worktrees sharing a repo; the reports' rest; the guard.
- A new serve beside the running one (`--addr 127.0.0.1:7601 --no-relay`): the same answers, byte for byte, for a
  local repo with a worktree and a repo on another machine.
- Go, fleet and relay: `pending` and `Resume`, answers and results repeated until they arrive, a send or a screen
  only for the terminal that still is the agent, ids and quoted lines, the reader's memory, the brief that follows;
  on this computer a test serve under a console host, which now ends with it.
- `bridge.check.mjs`, from the review of the mod: cut blocks in the block diff, fences, a task's progress, undated
  archives, the worktree top of a folder, Striker's own terminal, a local space of a remote repo's name, the
  tree's sub-lanes and same-named plans.
- `bridge.check.mjs`: every theme has every role as `#rrggbb`; `themeFor`; `setTheme` with made-up themes;
  `layouts/lcars.json` equals the generated layout; another theme changes colours only.
- From the second review, Go: a test per finding, built on the reviewer's reproduction (a watch on a reused
  address, the blocked notice, the brief owed, the two writers of an entry, a machine without a line in every
  place that asks hc for a label, requests written by hand, the baseline's unreadable file); real git for a bare
  repo with worktrees, for names that are patterns and for a file swapped for a link; a child process under a
  console host that ends with it.
- From the second review, the mod: `bridge.check.mjs` with the block diff's cases and 800 random documents;
  `bridge.sim.mjs`, which runs the poll under node (see above).
- Static: the TypeScript check before and after; no hex colour outside `lcars/themes/`.
- Load: `herdr-app check` with its output captured.
- By hand after a Herdr restart: the frame, the board and the three Bridge modes look as before (screenshots).
