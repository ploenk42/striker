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
`fleet`, `hc`, `striker/setup/`, `install.ps1` and `install.sh`. Listed here as in Task 6.

### Task 8: Review findings: the mod

The reviewer's findings for `lcars/`. Listed here as in Task 6. Known before the review: `toplevel` in `bridge.js`
keeps the folder it fell back to after a failed `git rev-parse` until the app ends.

### Task 9: Check in the app after a Herdr restart, format the Go files left unformatted, validate

1. `gofmt -w` for `internal/hc/hc.go`, `internal/relay/act_test.go`, `internal/status/status_test.go` (unformatted
   since before this change).
2. `openspec validate review-and-themes --strict`.
3. After the person restarted Herdr on this branch: screenshots of the frame, the board, OVERVIEW, SPEC and PLAN,
   compared with those of bridge-navigation; `herdr-app status` shows no error.
