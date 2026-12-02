# Plan: review, fewer process starts, themes

Design: `design.md`. Branch `review-and-themes`, cut from `bridge-navigation` (this change needs it; the fixes for
that change's own review went onto its branch first). Commits `Task <id>: …`; `tasks.md` ticked in the commit that
ends the task.

Checks after every task:

- `go test ./...` in `striker/`
- `node lcars/bridge.check.mjs`, and from Task 9 on `node lcars/bridge.sim.mjs`
- the mod's load check, with its output sent to files (a direct call loses it on Windows):
  `Start-Process -FilePath herdr-app -ArgumentList "check","<path>\lcars" -NoNewWindow -Wait -RedirectStandardOutput out.txt -RedirectStandardError err.txt`,
  then `out.txt` reads `check passed: …`
- no Go file left unformatted: `gofmt -l` over a copy with LF line ends (git checks files out with CRLF on Windows,
  which `gofmt -l` reports too)

### Task 1: striker serve: the reports share hc's terminal listings

Files: new `striker/internal/hc/cache.go` (+ test), `striker/cmd/striker/main.go`.

1. Test first: a runner that counts its calls. `get t1 --json` and `ls --json` asked three times within the TTL run
   once each; another terminal and `ls --label …` are their own answers; after the TTL they run again and the old
   answers are dropped; `send`, `file read` and `exec` always pass through; an error is not kept; eight askers at
   once share one call.
2. `hc.Cache(r Runner, ttl) Runner`: keeps `ls …` and `get …` by their argument line; one entry per line with a
   `done` channel, so askers of a call that is still out wait for it instead of starting another.
3. `runServe`: `rc := hc.Client{R: hc.Cache(c.R, 5*time.Second)}` for `status.Build`, `crew.Build`, `extraFor`,
   `status.For` and `bridge.NewSource`. The relay keeps `c`: it acts and then looks.

### Task 2: striker serve: the Bridge's endpoints with fewer git calls

Files: `striker/internal/bridge/bridge.go` (+ `memo_test.go`, `bridge_test.go`).

1. Test first, with a git runner that counts: three `Doc` calls for a clean file ask `rev-parse` once, `ls-files`
   once, `diff` three times and `show` never, and `Base` equals `Text`; an untracked file is refused each time and
   not remembered; after 60 s the checks are asked again; a failed guard is not remembered and the same path on
   another machine is asked on its own; `Live` twice asks for the main checkout once; without a memo every call asks.
2. `memo` (positive answers for `memoTTL` = 60 s, at most 1,024 entries): `real.top` (the worktree-top guard),
   `real.main` (the main checkout), `real.tracked` (a file git knows). `NewSource` makes one; a `real{}` without it
   behaves as before.
3. `Doc`: ask the hunks first; none means `Base = Text` and no `git show HEAD:<file>`.
4. `/space`: `specHeadings` keeps the spec's headings per place for 60 s (test: `/space` again after 11 s reads no
   document, after 60 s it does).

### Task 3: Mod: every colour from the shown theme

Files: new `lcars/themes/lcars.js`, `lcars/themes/index.js`; `lcars/palette.js`, `main.js`, `striker.js`,
`bridge.js`, `overview.js`, `tree.js`, `prompt.js`, `bridge.check.mjs`.

1. `themes/lcars.js`: the hues, `role` (the fourteen roles and the new `frame2`, `frame3`), `spaces`, `herdr`,
   `fonts`. `themes/index.js`: `THEMES`, `DEFAULT_THEME`, `ROLES`.
2. `palette.js`: `ROLE`, `STATUS`, `SPACE_COLORS` as live objects; `setTheme(name)` (unknown name: the default; a
   role or `spaces` left out: the default's; true when it changed), `themeName()`, `themeFor(pick, layoutName)`,
   `alpha(color, a)`. `C` is no longer exported.
3. No colour kept at load: `STATUS_COLOR` (overview.js) and `LANE_COLOR` (tree.js) hold role names; `OVAL` and
   `COLUMNS` (bridge.js) hold role names; `LINE_IN` becomes `lineIn()`; the two `${ROLE.ink}99` become
   `alpha(ROLE.ink, 0.6)`; bridge.js uses palette's `alpha`.
4. `C.peach` → `ROLE.frame2`, `C.tan` → `ROLE.frame3` in `main.js` (arms, pseudo-tabs, plain tabs, MACHINES) and
   `striker.js` (passed phases, TALK TO STRIKER). `prompt.js`: `promptBlock` takes `ROLE.bg` and `ROLE.active`.
5. Checks: every listed theme has exactly the roles of `ROLES` as `#rrggbb`; with a made-up theme `setTheme`
   switches `ROLE`, `STATUS`, `SPACE_COLORS`, `changeColor`, `laneColor`, `planCard`, `ruleColor`, `boardCoords`,
   `barColors`, `promptBlock` and the tree's strokes, and back; a half-made theme falls back per role.
6. Static: no `#rrggbb` and no `C.` outside `lcars/themes/`; the TypeScript check shows no new unknown name.

### Task 4: Mod: which theme is shown, a theme's layout file, the installers copy every layout

Files: `lcars/keys.js`, `lcars/main.js`; new `lcars/themes/layout.js`, `lcars/theme-layout.mjs`; `install.ps1`,
`install.sh`; `bridge.check.mjs`.

1. `keys.js`: `THEME_KEY = "lcars.theme"`. `main.js`: `render` starts with
   `setTheme(themeFor(shared(THEME_KEY), shared("layout")))`; the command loop takes `theme:<name>` and stores it.
   Also here: the status arm counts the agents' states and asks `fleetCounts()` once per draw (it asked three times).
2. `themes/layout.js`: `herdrColors(theme)` (the layout's `colors` a role gives, then the theme's `herdr`),
   `themeLayout(base, theme)` (root background, `colors` in the base's key order, fonts, the panes' background,
   border and focus, the prompt block), `layoutText` (two spaces, LF, a final line end).
3. `theme-layout.mjs <name>`: reads `layouts/lcars.json`, writes `layouts/<name>.json`.
4. Checks: `layoutText(themeLayout(lcars.json, THEMES.lcars))` equals the file; a made-up theme changes the colours
   and the font it names and nothing else (same keys, same blocks); every key of `colors` is given by the theme.
5. Installers: copy every `layouts/*.json`.

### Task 5: Docs: themes

Files: `docs/lcars-colors.md`, new `docs-site/content/docs/reference/themes.mdx`, `reference/meta.json`.

1. `docs/lcars-colors.md`: the intro (colours come from the shown theme), the roles `frame2` and `frame3`, rule 6
   (nothing outside `lcars/themes/` names or keeps a colour), a section "Themes" (which theme is shown, what a theme
   holds, adding one in five steps, what a theme does not change).
2. `reference/themes.mdx`: the same for readers of the site, with a whole theme as an example.
3. Every page of the site parses and compiles (frontmatter with the site's YAML parser, body with its MDX compiler).

### Task 6: Review findings: the Go data path

The reviewer's findings for `serve`, `bridge`, `overview`, `repoview`, `gitrepo`, `openspec`, `plans`, `graph`,
`issues`. Each was traced in the code first; this section lists them with what was done, or why nothing was.
`design.md` ("What the review changed in the Go data path") gives the reasons.

| # | Finding | What was done |
| --- | --- | --- |
| 6.1 | Striker runs git as the person inside repos an agent can write, and git starts what a repo's config names: filters, diff drivers and textconv with `git diff`, the fsmonitor hook with every read of the index, gpg under `log.showSignature`, a pager | every git call carries `--no-pager -c core.fsmonitor=false -c log.showSignature=false -c core.quotePath=false`; `/doc` runs no `git diff` any more: `gitrepo.Diff` lines the HEAD version up with the working file |
| 6.2 | a cached repo view answers however old it is (a night, a closed window) | beyond three minutes the ask waits for a new read (`cache`, `staleMax`) |
| 6.3 | a line starting with `#` inside a code block ends a task's text (`openspec.planBodies`, `plans.ParsePlan`): the Bridge and `striker dispatch` got the task cut off at the first shell comment | `md.Fence`: a fenced line is no heading, step, task or requirement |
| 6.4 | each worktree of a repo builds its own copy of the repo view, the parts and the lead's state | kept once per repo, under the main checkout (`Source.Place`) |
| 6.5 | `Gather` reads the legacy docs of every branch and every branch's merge and commits, though `Build` ignores the first and most of the second for a repo with OpenSpec | with a store: no legacy docs; of the branches only those a change names (merge only for archived changes) |
| 6.6 | the whole store of every branch is read to take one change's tasks from it | `openspec.ReadChange`: the change's folder, three files |
| 6.7 | `/overview` reads the default branch's store a second time | the capabilities come with the read of the view (`RepoRead`) |
| 6.8 | git quotes file names beyond ASCII in its listings; such files were never found | `core.quotePath=false` |
| 6.9 | a store that cannot be read shows the repo as a legacy repo without a word | a warning names it |
| 6.10 | a branch whose name starts with `-` reaches git as an option (`git log --output=<file>` writes a file) | `okRef`: such a name is no branch |
| 6.11 | `/doc` reads a tracked symlink as the file it points at | only index modes 100644 and 100755 pass |
| 6.12 | `/space` and `/overview` parse the whole `/repo` answer to get the view back | the view is kept beside the bytes |
| 6.13 | the task texts of archived changes travel with every `/repo` | left: the PLAN of a finished change shows its steps, and the answer stays on the loopback |
| 6.14 | asks for a repo that is being read each start their own read; a repo that fails is read by every ask | one read per key at a time; a failure answers for 5 s |
| 6.15 | GitHub is asked for closed issues every minute, with or without issues | asked only when an unarchived task carries one |
| 6.16 | cache keys are the request's own spelling, and no key is ever dropped | `key` (`local` is this machine, `normTop`); keys nobody asks for go once there are 256 |
| 6.17 | a `/space` answer counts as new from the moment it is stored, after a slow read | a value is as old as the start of its read |
| 6.18 | the space's branch is looked up in `git worktree list` by the spelling of the path | `git branch --show-current` in the worktree |
| 6.19 | the repo tree mixes up an archived and an active change of the same name | a commit's owner is the plan, not its name; the unarchived change stands for the name |
| 6.20 | a byte order mark hides a heading or task in line one | `md.Lines` drops it; `SetIssue` keeps it in the file |
| 6.21 | `.openspec.yaml`: a block list under `x-depends_on` is not read, a comment becomes part of the branch | `ParseMeta` reads both |
| 6.22 | `ParseSpec` takes title, headings and `Branch:` from code blocks | `md.Fence` |
| 6.23 | a `\|` in a REGISTER table splits the cell | `cells` keeps it |
| 6.24 | the main checkout: the first line of git's answer was taken, a relative path accepted | the last line, absolute paths only |
| 6.25 | `ShowAll`: sizes and contents can come from two commits when the ref moves between its two calls | the blobs are shown by the ids of the listing |
| 6.26 | a web page can make serve start git and hc (an image pointed at the loopback port carries the right Host); the guard refuses loopback addresses other than 127.0.0.1 | `hostGuard`: `Sec-Fetch-Site`, and the address serve listens on |
| 6.27 | the reports are rebuilt every 20 s whether anyone reads them or not | rebuilt only while they are asked for (`serve`) |
| 6.28 | a panic in a background read ends serve | cache and reports count it as a failed read |

Files: `striker/internal/gitrepo/` (`gitrepo.go`, new `diff.go`), new `striker/internal/md/`,
`striker/internal/openspec/openspec.go`, `plans/plans.go`, `issues/issues.go`, `overview/overview.go`,
`repoview/gather.go`, `graph/graph.go`, `bridge/` (`bridge.go`, new `cache.go`, new `handler.go`),
`serve/serve.go`, `cmd/striker/main.go`; tests beside each.

1. Tests first for each row: the git argv, `Diff` against real `git diff -U0`, `md.Fence`, the parsers, `ReadChange`
   (what it reads), `Gather` (which git calls it makes and which not), the cache (ages, failures, one shared read, a
   panic, pruning), the handler (worktrees share a repo, one key per place, old views, failures), `serve` (builds
   only while asked), the guard.
2. Checked on real repos: the new serve on a second port (`striker serve --addr 127.0.0.1:7601 --no-relay`) gives
   byte-identical `/repo`, `/overview` and `/space` answers to the old one for a local repo with a worktree and for
   a repo on another machine. A first read of this repo's view took 2.8 s instead of 5.1 s; a worktree of it then
   needs no read of its own (0.25 s for its two checks instead of another 5 s).

### Task 7: Review findings: fleet, relay, setup scripts and installers

The reviewer's findings for `cmd/striker`, `coord`, `lead`, `dispatch`, `relay`, `status`, `crew`, `statusline`,
`fleet`, `hc`, `striker/setup/`, `install.ps1` and `install.sh`. Listed here as in Task 6; `design.md` ("What the
review changed in fleet and relay") gives the reasons, `BUGS.md` what stays open (B8 to B12).

| # | Finding | What was done |
| --- | --- | --- |
| 7.1 | serve runs the person's git inside repos the fleet user can write | closed with 6.1 (git starts no program of the repo); running it as the fleet user was weighed and left |
| 7.2 | `awayteam.sh`, as root: the pattern `<repo>-*` and `setfacl -R` follow a link an agent put beside the repo, and take in a folder it renamed | no pattern: only the folders named as arguments; `setfacl -R -P`; a link is refused |
| 7.3 | `awayteam.sh` gives the agents `rwx` on the parent folder of every repo: they can rename or replace anything in it | sticky bit on the parent (adding stays, renaming and removing what others own does not); repo paths must be absolute and not directly under `/`; what is left is B8 |
| 7.4 | `awayteam.sh`, as root: `chown` and `chmod` over `status/*.json` follow a link in a folder the agents write | only the files copied in this run get owner and mode, as they are created (`install -T`), and no link is touched |
| 7.5 | `send` and the watcher trust a terminal address for ever, though hc gives addresses out again: text for an agent can land in a shell, and a shell's screen go to a coordinator | `same`: before a send and before a screen is read, the terminal must carry the agent's labels and (where noted) its time of creation; else the agent counts as ended |
| 7.6 | an id refused as invalid is still the ledger key and is typed back in full; task and `to` are echoed raw | a hash as key; ids, tasks and names quoted and cut in answers; in an agent's answer passed on, a line starting with `[Striker]` is quoted |
| 7.7 | status and agents folders are read without telling files from links and pipes, into buffers without end | `find -type f` with a size limit; `hc.Exec` stops a call at 64 MB of output |
| 7.8 | nothing bounds what one status file makes serve start | at most twelve running task agents per change; the 90 s wait in the loop is B9 |
| 7.9 | a result that cannot be delivered once ends its watch for good | a coordinator that is gone is told from a delivery that failed; the latter is tried again with growing pauses, for a day |
| 7.10 | a failure of hc itself uses up the request id, and the answer is sent once without looking at the result | hc failing before anything was started: nothing recorded, tried again next tick; an answer stays in the ledger until it has arrived (an hour at most) |
| 7.11 | two serves run two relays on one ledger; the relay starts before the port is bound | `relay.lock`, and the port first (done with Task 6's serve changes) |
| 7.12 | a status file not changed for a day is no longer read, with its open requests | every file counts; only changed ones are read again. Once per machine the files older than a day are looked through first and their unknown requests recorded as not carried out (`Baseline`): what the old relay never saw is not started weeks late |
| 7.13 | an hc error prints the whole command line: a failed `hc run` hands the task prompt to whoever is told | `argLine`: each argument to its first line and 80 characters; the 32,767 character limit of Windows is B11 |
| 7.14 | the LaunchAgent's PATH names `/srv/homebrew/bin` | `/opt/homebrew/bin` |
| 7.15 | after `Stop-ScheduledTask` serve lives on without its console; every hc and git it starts fails with 0xC0000142 | reproduced with a test serve; serve ends when the console host that started it ends (B5) |
| 7.16 | a coordinator that starts in front of a dialog is reported to the relayed lead as refused, with command lines it cannot run; a retry is refused too | the request counts as carried out; the brief is owed and sent once the coordinator is ready |
| 7.17 | the ledger is written after the action: a serve killed in between carries the request out again; SIGTERM is not handled | `pending` entry before the action, `Resume` tells the requester of a request cut short; SIGTERM ends serve |
| 7.18 | a relayed dispatch reads the whole OpenSpec store of the worktree through `sudo cat`, file by file | `openspec.ReadChange`: three files |
| 7.19 | every tick reads every status file; `status.Build` reads them again and asks hc once per repo | the relay reads changed files only; `status.Build` left as it is (design, "Not done") |
| 7.20 | a watch never ends for a machine hc no longer reaches; `notFound` wants hc's JSON to be all of stderr | pauses grow to five minutes, the watch is given up after a day; hc's line is found among others |
| 7.21 | `install-statusline` writes the program's path without quotes | quoted when it holds a space |
| 7.22 | `install.ps1` writes the user PATH back with its `%VAR%` entries expanded | read and written as stored |
| 7.23 | `awayteam.sh` gives default ACLs to the agents only: the owner cannot write what they create | the owner gets the same ACLs |
| 7.24 | the guard lets a cross-site GET through and refuses other loopback addresses | closed with 6.26 |
| 7.25 | two fleet entries of one name: a request checked for one is carried out for the other | `fleet.Load` refuses the file |
| 7.26 | a dispatch reads the change's metadata in the lead's main checkout, which may have another branch checked out | the change's own worktree is found by its branch when the main checkout does not hold the change |
| 7.27 | a role may begin with `-` and reads as an option of `hc run` | words joined by single hyphens |
| 7.28 | (found while reproducing 7.15) `/crew` answers with an empty crew when hc fails | the answer carries `error`; the mod keeps what it showed (Task 8) |
| 7.29 | (B1) `start-lead` for a local repo builds a broken status file path | `lead.StatusFile`, worked out before any space is opened |

Files: `striker/internal/hc/hc.go`, `relay/` (`requests.go`, `act.go`, `watch.go`, `relay.go`, `ledger.go`),
`coord/coord.go`, `coord/agents-relayed.md`, `dispatch/dispatch.go`, `fleet/fleet.go`, `crew/crew.go`,
`lead/lead.go`, `cmd/striker/` (`main.go`, new `console_windows.go`, `console_other.go`),
`striker/setup/awayteam.sh`, `striker/launchd/…plist`, `install.ps1`, the docs pages on the relay, security, the
CLI, the status file, install and the remote machine, `docs-site/demo/README.md`, `BUGS.md`; tests beside the Go
files.

1. Tests first for each row that is Go: the error text of a failed call and the output limit (a helper process
   that prints without end), ids and keys, the reader's memory, `pending` and `Resume`, answers repeated until
   they arrive, a request kept open while hc fails, the limit of agents, a send refused for every kind of other
   terminal at the address, a watch that reports such a terminal as ended without reading its screen, results
   told again until they arrive, quoted lines, growing pauses, the brief that follows, the worktree found by its
   branch, duplicate names, roles, the status line command, the crew's `error`.
2. 7.15 on this computer: a test serve under `conhost.exe --headless` on another port, the console host
   stopped. Before the fix the serve lived on and its git calls failed; after it the serve ends within a
   second, and a serve started directly keeps running after its shell is gone.
3. Not run here: `awayteam.sh` (it needs root on a remote machine) and `install.ps1`'s PATH handling (it writes
   the person's environment). Both are read through line by line instead; the person runs them.

### Task 8: Review findings: the mod

The reviewer's findings for `lcars/`. Listed here as in Task 6; `design.md` ("What the review changed in the mod")
gives the reasons. Known before the review: `toplevel` in `bridge.js` keeps the folder it fell back to after a
failed `git rev-parse` until the app ends (now asked again after 30 s).

| # | Finding | What was done |
| --- | --- | --- |
| 8.1 | `striker.js` takes the lead's status file as it comes: `needs_you` that is no list blanks the sidebar, the status row and the board; a task or progress of the wrong kind blanks the board | every field is taken only in the shape it should have (`view`, `words`, the progress row's own test) |
| 8.2 | `fixStrikerPrompt` writes the layout with the stack's shown child: the layout file then names the board or the Bridge, and after the next start a click no longer brings the terminals back | `setLayout`, the one writer of the layout (the file keeps `main`, the shown child is selected again); `toTerminals` always selects `main` |
| 8.3 | a deletion that cuts the end of a block leaves the block "same" and puts its old version after it; one that cuts the start leaves it unmarked | `blocks.js`: such a block is "added", its old version comes in before it |
| 8.4 | a place is the raw folder of the space's first terminal: a `cd docs` there is "another place" (pick and mode lost, all four endpoints asked again) | a place is the worktree's top: `whereRaw` for the poll, `knownTop`/`topOf` for the draw |
| 8.5 | `strikerSelf` takes the first terminal with the label, also one that has ended | ended terminals are skipped, one that runs an agent is preferred |
| 8.6 | the fleet is written to shared state with every poll (the scan text holds the second of the scan): every part redraws every 20 s | the scan text counts only while the board is shown; opening the board asks at once |
| 8.7 | the crew is written whenever a byte of `/crew` differs (tokens, context, last seen move all the time) | compared by what the rows show |
| 8.8 | another place under a shown Bridge keeps the bottom field's terminal of the place before | the terminal is kept with its place and goes when the place changes |
| 8.9 | a space on this computer named like a remote repo's space shows the remote checkout | another machine's fleet entry counts only for a remote space |
| 8.10 | the tree joins two tasks on a sub-lane that no edge joins: a dependency that does not exist | the "lane runs on" line only on a change's own (labelled) lane |
| 8.11 | an archive folder without a date ("unknown") sorts above every date and shows as the newest | `isArchiveDate` in `newestFirst` and `doneSummary` |
| 8.12 | card lines with empty parts (`COORD ·  · WORKING`, `TASK ? · WORKING`, `TASK  · WORKING`) | the lines are joined from the parts there are |
| 8.13 | `UPDATED NULL` for a time that cannot be read; an empty line for an empty task | `updated()`; `NO TASK` |
| 8.14 | with an archived and an active plan of one name the tree colours and counts by the archived one | the unarchived plan stands for the name; a lane of a finished change's commits stays gold |
| 8.15 | `docHeadings` and `taskSteps` toggle on any fence line, whatever its mark and length | `fences()`, the rule of Striker's `internal/md` |
| 8.16 | `repoRelative` takes `\docs\x.md` for relative and returns `/docs/x.md` | judged on the normalised path |
| 8.17 | `lcars.coordinator` swaps the bottom block also while the Bridge is hidden (two writes of the layout file for nothing) | only under a shown Bridge |
| 8.18 | after a failed ask `/repo` and the table of contents wait a whole minute | the next ask comes ten seconds later |
| 8.19 | `mainCheckout` answers "no" when git cannot be asked, and the mode is decided once on that | null on failure; the next tick decides |
| 8.20 | a poll that was given up on clears the guard of the poll that runs now | each poll clears only its own mark (`bridge.js`, `striker.js` twice) |
| 8.21 | the sidebar keeps calling the person with counts from before `striker serve` stopped; crew names stay on addresses for ever | `STALE`, neutral and still; the crew is dropped after nine failed polls |
| 8.22 | the board's columns are cut off when more repos than fit | taken back after the check in the app (task 10): a scrolling row lays its columns out at the width of their longest line, so one repo's long task filled the board and the other cards were out of sight. The columns share the width again |
| 8.23 | a crew row of an agent without a pane reads `CLAUDE CODE · UNDEFINED` | the lines are built from the parts there are |
| 8.24 | the reading area keeps its scroll position into another place's document | reset when the place changes |
| 8.25 | `checkBottom` runs in a check run of the mod and can rewrite the person's layout | no layout write and no bottom check while `checking()` |
| 8.26 | one command that throws ends the command loop for good | the handling is caught, the loop goes on |
| 8.27 | SPEC works out the block diff of the whole document with every draw | kept while the answer is the same (`partsOf`) |
| 8.28 | OVERVIEW builds every row's body and draws one | bodies are functions, called for the open row |
| 8.29 | the tree paints every mark as its own path; `treeLayout` runs with every draw | left: with 8.6, 8.7 and 8.30 the bottom field is drawn far less often |
| 8.30 | every part redraws every 15 s though only three show a time; nothing looks at whether the window is shown | a timer for `top`, `board` and `bridge` only; timers and polls rest while the window is not presented |
| 8.31 | `specList` and `placeFile` are exported and checked, and nothing uses them | removed with their checks |
| 8.32 | (from 7.28) `/crew` with `error` is an empty crew | the mod keeps the crew it has |
| 8.33 | (the reviewer's note) a WORKING card of an OpenSpec task always reads `STEP 1/1` | `stepProgress`: the ticks of the task's section in `plan.md` |

Files: `lcars/` (`striker.js`, `bridge.js`, `main.js`, `space.js`, `addr.js`, `blocks.js`, `overview.js`, `tree.js`,
`nav.js`, `bridge.check.mjs`), `docs-site/content/docs/bridge/` (`fleet-operations.mdx`, `plan.mdx`).

1. Checks first in `bridge.check.mjs` for everything that is pure: the block diff of cut blocks, `fences`,
   `taskSteps`, `docHeadings`, `stepProgress`, undated archives, `repoRelative`, `topOf`, `strikerSelf`,
   `repoPathFor`, `crewLines`, the tree's lanes and same-named plans. The checks of the two removed functions go.
2. After the changes: `node lcars/bridge.check.mjs` prints `ok`; the TypeScript check shows no unknown name (six
   new "property on unknown" lines from `shared()`); `herdr-app check` with its output captured says
   `check passed`.
3. What only the running app shows is Task 10: that the sidebar, the tab bar and the status row still follow
   Herdr's state at once without their 15 s timer, and that the frame catches up after the window was hidden.

### Task 9: Second review: what two independent reviewers found in tasks 6 to 8

Tasks 6 to 8 changed a lot of code on one reader's word. Two reviewers who had not seen that work read the diff
of those tasks (`8b16f71..76870ff`), one the Go side, one the mod, each with the brief to find what the changes
broke or left half done, and to prove it with a run where they could. Their findings are listed here as in Task
6; `design.md` ("What the second review changed") gives the reasons.

The Go side:

| # | Finding | What was done |
| --- | --- | --- |
| 9.1 | hc gives addresses out again, and the watch counted the turns an earlier agent at the address had delivered: a new agent's first result looked delivered and was waited on for ever | `lastTurn` counts only the agent's own life (from its newest start entry on, the same time of creation); while a watch waits for a new turn it asks once a minute whether the terminal still is the agent |
| 9.2 | `Resume` kept the time the request was begun: the answer "cut short by serve's end" was given up at the first try that failed, a night later | the answer's hour starts when the answer is written |
| 9.3 | a notice "waits for an input" that did not reach the coordinator was never sent again: agent and coordinator wait for each other | sent again with growing pauses, for a day; with no coordinator left the watch ends |
| 9.4 | hc failing right after the coordinator was started and labelled was a refusal: the coordinator runs without its brief, and a second request for it is refused | `coord.BriefError`: the request counts as carried out and the brief is owed, as in 7.16 |
| 9.5 | the relay loop and a watcher write the same ledger entry, each from a copy it read before hc calls that take seconds: the later one undid the other's fields (a result told twice) | `Ledger.Update`: each changes its own fields under the lock |
| 9.6 | `Baseline`: one old status file that cannot be read keeps every request of the machine waiting for good, and nothing says so | a file hc reached and could not read is named in the log and skipped; why a machine waits is logged (once an hour, `Relay.say`) |
| 9.7 | hc lists none of the terminals of a machine it has no line to (hc's schema says so: `ListResult`, `MachineView.state`). The empty list was taken for "none runs": answers dropped, watches closed, a dispatch refused for "no coordinator" or counted too low, a second lead or coordinator started | `hc.Cut`, `ListLabelOn`, `hc.CutError`: for such a machine "none" is no answer and is asked again; "no such terminal" counts only from an hc that names the machine connected (`gone`); an answer waits a day for a machine without a line |
| 9.8 | `awayteam.sh`, as root: the second pass that sets the ACLs for new files runs over a list of folders made beforehand, and follows a link put in a folder's place meanwhile | one walk sets both (`setfacl -R -P` with the `d:` entries) |
| 9.9 | only three hc calls of a dispatch left a request open when hc failed; the others used up the id | every call before the start does (`hc.Unreached`: no line, or a timeout), also for `start-coordinator` and `send`; a request stays open ten minutes at most (`retryFor`), then the fault is answered |
| 9.10 | a repo kept as a bare `.git` with its worktrees beside it: the folder above `.git` was taken for the main checkout, and every read "by the main checkout" was refused | the folder counts only if it is a checkout; else the worktree stands for itself |
| 9.11 | the tracked check of `/doc` took the name as a pattern (`*.md` and `:(top)x.md` pass once they match anything) and looked at the index only (a working file replaced by a link passed) | `--literal-pathspecs` and the listed name compared; the working tree's type from `git diff-files --raw` |
| 9.12 | a request whose `id` is a number vanished without an answer | `id` is read like `task`; a field that is no text keeps the request, which is refused with the field's name |
| 9.13 | a failed call's error text takes the first line of stderr whole | cut at 300 characters |
| 9.14 | `quoted` missed a `[Striker]` behind a no-break space, a list mark or emphasis | every line that holds it is quoted |
| 9.15 | three tests could not fail for what they name: `TestReadSkipsDeltas` saw only the file-by-file reads, nothing tested that a tick sends what is owed and that `Run` resumes, `TestConsoleHost` had no case with a console host | the batch's list of files is checked; a tick and `Run` are run against a ledger with an owed answer, an owed brief and a pending request; a child under `conhost.exe --headless` sees its host and ends with it |

Files: `striker/internal/hc/hc.go`, `relay/` (`act.go`, `watch.go`, `requests.go`, `relay.go`, `ledger.go`),
`coord/coord.go`, `lead/lead.go`, `bridge/bridge.go`, `striker/setup/awayteam.sh`, the docs pages on the relay, the
CLI, the labels, the status file and security; tests beside the Go files (new `bridge/realgit_test.go`).

1. A test for each row first, built on the reviewers' reproductions. For 9.10 and 9.11 the tests run real git (a
   bare repo with a worktree; names that are patterns; a file swapped for a link under both settings of
   `core.symlinks`).
2. 9.7 rests on hc's own description of its API (`hc schema`), not on a machine that was cut off: no machine
   was disconnected to look. What hc answers to `hc get` for a terminal of such a machine is not known; the
   code takes neither answer for "gone".
3. Checked on real repos again, with the new serve on a second port beside the running one (as in Task 6): for a
   local repo with a worktree and for a repo on another machine `/repo`, `/overview` and `/space` are the same
   byte for byte, and so is `/doc` for six documents. `/doc` for `*.md` is refused as not tracked; the running
   serve let the name pass and failed only at opening a file so named. (The first answers of the running serve
   differed: its repo view was hours old, which is 6.2.)
4. Not run here, as in Task 7: `awayteam.sh`.

The mod:

| # | Finding | What was done |
| --- | --- | --- |
| 9.16 | a jump (a board entry, PLAN ▸ into a change's space) and `lcars.plan:<change>` note their place under the folder the space names; the poll compares with the top git makes of it. Where the two are spelled differently the pick is dropped and the document not shown | a place is noted as the space names it and compared through git's answers (`noted`, `samePlace`) |
| 9.17 | a folder that is no repo is never "decided": `git rev-parse --git-common-dir` runs with every tick, and the jump mark, the bottom field's terminal and the scroll position of the place before stay. An answered "is not a git worktree" is asked again every ten seconds | arriving at a place is done at once; only its mode waits for git. A miss is asked again after half a minute, and not at all where git named no top. An answer that names an error is an answer |
| 9.18 | the block diff's fix for cut blocks (8.3) held only for hunks without new lines: a hunk whose new lines are another block's still leaves the cut block "same" with its old version after it; a blank line put into a paragraph marks nothing; a block deleted after a cut block is struck before it | the rule is one now: a block of the base is still there when all its lines were kept and are a block by themselves; every other old block is struck, every other new block marked, each old one before what holds its first line now (`mapLines`) |
| 9.19 | git's answers about a folder's top were kept in a module variable. Each part of the frame runs its own copy of the mod and only the Bridge's copy polls: the bottom field, the tab bar and the board looked for a place's answers under the folder as the space spells it (on Windows with backslashes, where git writes slashes) | the answers are shared state (`bridge.tops`), published before anything is kept under them |
| 9.20 | a space on another machine takes a fleet entry of this computer that has its name | an entry counts only on its side of the line between this computer and the others |
| 9.21 | when git names a folder's top that it could not name a moment ago, the poll takes it for another place: pick, mode and bottom terminal go | whether the place changed is judged by what git has said by now; a folder git cannot name falls back to the known top it lies in |
| 9.22 | `taskSteps`: a code block that opens right after another closed inherits whether it stands under a step | judged where each block opens (`fences().opens`) |
| 9.23 | the tree, with an archived and an open change of one name: the archived one's lane is labelled with the open one's count and THIS PLAN, and a merge to come is drawn in the past's colour | a past lane has the archived plan's own count; a merge takes the lane of its time |
| 9.24 | CHANGED BY sorts an archive without a date above every date and shows UNKNOWN as its date | last, and no date (as 8.11 did for OVERVIEW) |
| 9.25 | a check compared `crewLabel` with itself | it names the text |
| 9.26 | the board, opened after a quiet hour, shows the old scan time with STALE until its own ask has answered | SCANNING until then (`pending`) |
| 9.27 | with `striker serve` not running when the app starts, the sidebar says SCANNING for good | STALE, as soon as the first ask has failed |
| 9.28 | the fleet counts as changed whenever any field of `/status` differs, also fields only the board draws | left: the real answer was read three times, 20 s apart, with a lead at work, and only the report's `updated` moved, which is left out already. Comparing by field would make every new reader of the fleet a field to forget |
| 9.29 | a part without a timer reads whether the window is presented only while it is paused; if the host draws a part again for what its last draw read, the window coming back draws nothing. The MACHINES count has no timer either | read with every draw; the status row's timer draws when the count of machines is another than the one drawn |
| 9.30 | nothing ran the poll: `bridge.check.mjs` checks what is pure, and 9.16, 9.17, 9.19 and 9.21 are not | `lcars/bridge.sim.mjs` runs `bridge.js` and `striker.js` as they are under node, with stand-ins for the host and gpui (`lcars/sim/`) |

Files: `lcars/` (`bridge.js`, `blocks.js`, `space.js`, `overview.js`, `tree.js`, `nav.js`, `striker.js`, `main.js`,
`bridge.check.mjs`, new `bridge.sim.mjs`, new `sim/herdr.mjs`, `sim/gpui.mjs`).

1. Checks first in `bridge.check.mjs` for what is pure: the reviewer's three block cases and more (a blank line
   put in and taken out, a block deleted after a cut one, hunks that do not fit the texts), 800 random small
   documents against a line diff of their own (what reads as unchanged is exactly what was there and still is),
   back-to-back code blocks, the tree's two plans of one name, CHANGED BY, `repoPathFor` both ways.
2. `node lcars/bridge.sim.mjs` prints `ok` (it needs node 22.15 or newer). Its scenarios, each runnable by name:
   `no-repo`, `arrive`, `mode-waits`, `jump` (five spellings of a folder, from the Bridge and from the board),
   `named-anew`, `cd`, `copies`, `fleet`. Run against the mod as it was before this task, six of the first seven
   fail, each for its finding; `cd` passes there too (it guards 8.4).
3. After the changes: both checks print `ok`; `herdr-app check` says `check passed`; the TypeScript check shows no
   unknown name in the mod's own files.

A third reviewer, who had seen neither the first two reviews nor their fixes, read the diff of this task
(`76870ff..591b39d`) with the same brief; mutations of the fixes were caught, except where listed. What was found:

| # | Finding | What was done |
| --- | --- | --- |
| 9.31 | the tracked check of `/doc` let through a file below a folder replaced by a link (git reports such a file as gone, mode `000000`, which was let pass), and a link behind `--assume-unchanged` or `--skip-worktree` (git does not look at the working file then): `/doc` read outside the repo | `ls-files -v`: only the tags `H` and `M` pass; a file git sees as gone is refused. Real git, real links, both settings of `core.symlinks` |
| 9.32 | a coordinator whose program ended right after the start (hc answers for it as `finished`, finds no terminal, or refuses the brief as `finished`) was reported to the lead as running with its brief to follow, and the brief was tried for a day | refused with the reason (`exited`, …); `hc.Info.State`, `hc.Client.Gone` (also `finished`); `Briefs` drops a brief that can no longer arrive and tells the lead, also after a day not ready. The same check in `lead.Start` |
| 9.33 | requests with a numeric id stood unread in old status files under an older relay, unknown to its ledger and to its baseline: the first tick of this relay would carry them out, weeks late | the baseline mark carries a number (`!baseline2|`): a relay that finds none of its own makes the baseline once more and drops the older mark. None such stood in this fleet's files (read-only dry run before the restart) |
| 9.34 | any error from `/repo` was kept a minute (before 9.17: ten seconds) | asked again after ten seconds, except "no repo here" |
| 9.35 | a worktree inside another checkout that git could not name at the first ask was never arrived at: the poll judged the folder it had noted by what git said later | the poll notes the top it showed; another place is judged against that |
| 9.36 | a board entry with an absolute path in such a worktree was made relative to the outer checkout | git is asked about the space's folder first when it was not yet; the jump follows its answer, else the terminal |
| 9.37 | the tree with two archived changes of one name and none open labelled the newest one's lane with the older one's count | with none open the newest archive stands for the name, in whatever order the plans come |
| 9.38 | an answer that waited out a cut of the requester's machine was given up at the first try after the line came back that found the requester in front of a dialog | the hour counts from when hc last did not reach the machine (`Entry.Unreached`) |
| 9.39 | `retryFor` ran while a request was not tried at all (its machine away, no file of it read) | six tries at least as well (`retryTries`) |
| 9.40 | the board's SCANNING never lapsed when the ask it waited for got no answer | after 30 s what is kept is shown, with STALE |
| 9.41 | the notice about a turn that does not begin learned that the coordinator was gone and the watch went on | the watch ends, as for a blocked agent (9.3) |
| 9.42 | half of `TestResumedAnswerOutlivesAFailedTry` could not fail: it used a cut machine, which waits a day anyway | the lead is listed and takes no message |

Files: `striker/internal/` (`hc/hc.go`, `relay/act.go`, `relay/watch.go`, `relay/requests.go`, `relay/ledger.go`,
`coord/coord.go`, `lead/lead.go`, `bridge/bridge.go`) with their tests; `lcars/` (`bridge.js`, `tree.js`,
`striker.js`, `bridge.check.mjs`, `bridge.sim.mjs`); the docs pages on the relay and security.

1. The reviewer's reproductions as tests: Go tests beside the files (real git for 9.31), the scenarios
   `repo-error`, `nested-silent`, `board-absolute` and the hang in `fleet` in `bridge.sim.mjs`, the two archives in
   `bridge.check.mjs`. Run against the mod as it was before, the four scenarios fail, each for its finding.
2. All Go tests, ten times for the relay, hc and coord; `go vet` for Linux, macOS and Windows; gofmt; both mod
   checks, `herdr-app check`, the TypeScript check.
3. `striker serve` rebuilt from this branch and restarted; it made the baseline anew (`!baseline2|<machine>`).

### Task 10: Check in the app after a Herdr restart, format the Go files left unformatted, validate

1. `gofmt -w` for `internal/hc/hc.go`, `internal/relay/act_test.go`, `internal/status/status_test.go` (unformatted
   since before this change).
2. `openspec validate review-and-themes --strict`.
3. After the person restarted Herdr on this branch: screenshots of the frame, the board, OVERVIEW, SPEC and PLAN,
   compared with those of bridge-navigation; `herdr-app status` shows no error.

Done so: `herdr-app status` without error; the person checked the Bridge's views. The board had lost its cards:
the sideways scroll of 8.22 laid the columns out at the width of their longest line. Taken back (8.22), and after
one more restart the person found the board right. `openspec validate` warned of a requirement over 500
characters; the part on an ended coordinator is a requirement of its own now.
