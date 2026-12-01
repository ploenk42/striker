# Plan: review, fewer process starts, themes

Design: `design.md`. Branch `review-and-themes`, cut from `bridge-navigation` (this change needs it; the fixes for
that change's own review went onto its branch first). Commits `Task <id>: …`; `tasks.md` ticked in the commit that
ends the task.

Checks after every task:

- `go test ./...` in `striker/`
- `node lcars/bridge.check.mjs`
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
| 7.12 | a status file not changed for a day is no longer read, with its open requests | every file counts; only changed ones are read again |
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

The reviewer's findings for `lcars/`. Listed here as in Task 6. Known before the review: `toplevel` in `bridge.js`
keeps the folder it fell back to after a failed `git rev-parse` until the app ends.

### Task 9: Check in the app after a Herdr restart, format the Go files left unformatted, validate

1. `gofmt -w` for `internal/hc/hc.go`, `internal/relay/act_test.go`, `internal/status/status_test.go` (unformatted
   since before this change).
2. `openspec validate review-and-themes --strict`.
3. After the person restarted Herdr on this branch: screenshots of the frame, the board, OVERVIEW, SPEC and PLAN,
   compared with those of bridge-navigation; `herdr-app status` shows no error.
