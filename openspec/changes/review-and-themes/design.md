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

**`/doc` skips `git show`.** A tracked file without a difference to HEAD is its own base. The diff is asked first;
only a changed file asks for the HEAD version.

**`/space` reads the spec's headings once a minute**, not with every answer: they are only the list the Bridge
shows until `/doc` answered.

Not done: one terminal pass for `status.Build` instead of one `hc ls --label` per repo (it would change how a
vanished lead is reported and rewrite most of the package's tests for five starts per tick), and answering the
Bridge's lead and coordinator state from the last `/status` report (it would tie two endpoints' freshness together).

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
- `bridge.check.mjs`: every theme has every role as `#rrggbb`; `themeFor`; `setTheme` with made-up themes;
  `layouts/lcars.json` equals the generated layout; another theme changes colours only.
- Static: the TypeScript check before and after; no hex colour outside `lcars/themes/`.
- Load: `herdr-app check` with its output captured.
- By hand after a Herdr restart: the frame, the board and the three Bridge modes look as before (screenshots).
