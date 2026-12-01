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
- `bridge.check.mjs`: every theme has every role as `#rrggbb`; `themeFor`; `setTheme` with made-up themes;
  `layouts/lcars.json` equals the generated layout; another theme changes colours only.
- Static: the TypeScript check before and after; no hex colour outside `lcars/themes/`.
- Load: `herdr-app check` with its output captured.
- By hand after a Herdr restart: the frame, the board and the three Bridge modes look as before (screenshots).
