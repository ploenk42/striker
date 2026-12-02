# Plan: one way from the vision to the plan

Design: `design.md`. Branch `bridge-navigation` from main. Commits `Task <id>: …`; `tasks.md` ticked in the
commit that ends the task. Checks after every task: `go test ./...` in `striker/` and
`node lcars/bridge.check.mjs`. Test first wherever the code is pure (Go, `nav.js`, `overview.js`, `board.js`).
UI parts (`bridge.js`, `striker.js`) are checked with `herdr-app check lcars` and by hand in Task 11.

### Task 1: striker serve: capabilities per change in /overview

Files: `striker/internal/openspec/openspec.go` (+ test), `striker/internal/repoview/repoview.go`,
`striker/internal/overview/overview.go` (+ test).

1. Test `TestChangeCapabilities` (openspec): fake tree with `openspec/changes/a/specs/room/spec.md`,
   `…/a/specs/bridge/nav/spec.md`, `openspec/changes/archive/2026-11-20-b/specs/x/spec.md`, a change `c` without
   deltas → `a: ["bridge/nav", "room"]`, `b: ["x"]`, `c: []`.
2. `Change.Capabilities []string`: in `Read`, for each change dir `d`, every file `d + "/specs/<path>/spec.md"`
   gives `<path>`; sorted; never nil.
3. `PlanView.Capabilities []string json:"capabilities"` filled where PlanView is built from a Change (also
   archived); `Merge` keeps the branch's value like the other fields.
4. `overview.Change.Capabilities` and `overview.Archived.Capabilities` (`json:"capabilities"`, never null) from
   `pv.Capabilities`. Test in overview_test: both present, empty array when none.
5. Commit `Task 1: capabilities per change in /overview`.

### Task 2: striker serve: vision links

Files: `striker/internal/overview/overview.go` (+ test).

1. Test `TestContextLinks`: README with `[Room](./openspec/specs/room/spec.md#purpose)`,
   `[Nav](openspec/specs/bridge/nav/spec.md)`, again `[Room 2](openspec/specs/room/spec.md)`, `[x](https://e.com)`,
   `[d](docs/x.md)`, a link inside a fenced code block → `links: [{Room, room}, {Nav, bridge/nav}]`.
   A context file in a subfolder (e.g. `docs/VISION.md` linking `../openspec/specs/room/spec.md`) → `room`.
2. `Context.Links []Link json:"links"` (`Link{Title, Path}`), never null; in `ContextFrom`: regex
   `\[([^\]]+)\]\(([^)\s]+)\)` outside fenced code; drop `#…`/`?…`; skip schemes; resolve against the context
   file's folder (`path.Join(path.Dir(file), href)`, `path.Clean`); keep `openspec/specs/<p>/spec.md` → `<p>`;
   first title wins.
3. Commit `Task 2: vision links in /overview`.

### Task 3: nav.js: the pure navigation model

Files: new `lcars/nav.js`, `lcars/bridge.check.mjs`. Bring `joinPath` and `dirname` over from branch
abnahme-spec-tab (`lcars/board.js` there, commit 143a669) into `nav.js`, with their checks.

A place: `{ mode: "overview" | "spec" | "plan", ctx: null | { kind: "vision" } | { kind: "capability", path }
| { kind: "change", name } | { kind: "file", file }, file: string | null }`.

Tests first, then code:
1. `placeFor(path, visionFile)`: `openspec/changes/c/plan.md` and `…/tasks.md` → plan/change c;
   `openspec/changes/c/design.md` → spec/change c/that file; `openspec/changes/c/specs/room/spec.md` →
   spec/change c/that file; `openspec/specs/bridge/nav/spec.md` → spec/capability `bridge/nav`; the vision file →
   spec/vision; `docs/x.md` → spec/file; leading `./` and backslashes normalised; `null`/URL → `null`.
2. `contextFiles(ctx, ov, view)` → `[{ label, file, cap? }]`: vision → `[{ VISION, context.file }]`;
   capability → `[{ <PATH>, openspec/specs/<p>/spec.md }]`; change → PROPOSAL, DESIGN (when /repo's plan has them;
   else the default paths), one `DELTA · <CAP>` per `capabilities` entry with `cap` (no PLAN.MD: it lives in PLAN); file → that file.
3. `firstFile(ctx, ov, view)`: change → DESIGN if present else PROPOSAL; others the only file.
4. `changedBy(cap, ov)` → `{ open: [names], archived: [{ name, date }] }` from `inventory.changes[].capabilities`
   and `archived[].capabilities`, archived newest first.
5. `visionSpecs(ov)` → `{ linked: [{ title, path }], missing: [paths] }`: linked from `context.links` that exist in
   `inventory.capabilities`; missing = capabilities not linked.
6. `crumbs(place, repo, fileLabel)` → `[{ text, to }]`: `REPO` → overview place; context segment
   (`VISION`, capability path, change name, file name) → spec place of that context, file null; file label
   last, `to: null`.
7. `switchMode(place, mode)`: keeps a change ctx between spec and plan; plan of a capability/vision/file → plan with
   ctx null; overview → ctx null.
8. `linkTarget(currentFile, href, visionFile)`: no scheme → `placeFor(joinPath(dirname(currentFile), href))` with
   `#…` dropped; scheme → `{ outside: href }`.
9. Commit `Task 3: nav.js navigation model`.

### Task 4: Bridge SPEC: the three contexts

Files: `lcars/bridge.js`.

1. `PICK_KEY` holds a place for this spot: `{ machine, cwd, mode, ctx, file }` (replaces `{change, file, title}`
   and `MAINSPEC_KEY`; remove that key and its uses). `pickFor(w)` unchanged in spirit (same place).
2. `pollBridge`: the file to read for SPEC is `pick.file ?? firstFile(pick.ctx, ov, view)`; read /overview also
   when a pick exists (vision links, capabilities per change); /repo as today.
3. `specView` gets the left column from `contextFiles` (file rows as today, open file with headings) plus the
   cross-link rows under a section label:
   - vision: LINKED SPECS (rows → place capability), NOT IN VISION (neutral rows, same jump)
   - capability: CHANGED BY: open (row → spec/change, `PLAN ▸` pill → plan/change), archived (dim, row →
     spec/change read from the archive folder: ctx `{ kind: "change", name, archived: "<date>" }`, files under
     `openspec/changes/archive/<date>-<name>/`; extend `contextFiles` and its checks for that)
   - change: each DELTA row has a `▸` pill → place capability
4. A linked worktree without pick keeps showing its own change: ctx defaults to `{ kind: "change", name: plan.topic }`.
5. `herdr-app check lcars`, checks green. Commit `Task 4: SPEC contexts in the Bridge`.

### Task 5: breadcrumbs, counterpart, mode switch, PLAN on main

Files: `lcars/bridge.js`, `lcars/main.js` (pseudo-tab commands), `lcars/overview.js` (+ checks if touched).

1. The SPEC and PLAN title arm draws `crumbs(...)`: segments as text with ` › ` between, each with `to` pressable
   (sets the pick or `showBridge("overview")`); on the right the counterpart pill: SPEC of a change → `PLAN ▸`,
   PLAN → `SPEC ▸` (switchMode). The coordinator click on the title moves onto a `COORD ▸` pill (it must not be
   lost).
2. `showBridge(mode)` and the pseudo-tabs / `lcars.plan` / `lcars.spec` commands go through `switchMode` on the
   current pick instead of dropping it.
3. PLAN on a main checkout without a change: `PICK A CHANGE` and one row per open change (name, ticks) → plan of
   that change. Drop `mainDoc(w, "plan")` (vision in PLAN) and the "NO VISION FOUND" PLAN notice.
   PLAN of a change shows the task cards and beside them the change's `plan.md` (read via `/doc`, Markdown with
   headings); stacked on a narrow pane. Layout as click dummy A.
4. Commit `Task 5: breadcrumbs and mode switch`.

### Task 6: OVERVIEW rows

Files: `lcars/bridge.js`, `lcars/overview.js` (+ checks).

1. `overviewRows` adds `{ kind: "capabilities", key: "capabilities", list, missing }` before Done (test first:
   order, missing from `visionSpecs`).
2. VISION row: the button becomes `SPEC ▸` → place spec/vision (replaces `<FILE> IN SPEC ▸`).
3. Change rows: `SPEC ▸` next to `PLAN ▸` → spec/change (worktree space like `openChange` when it has one).
4. CAPABILITIES row: oval neutral, outlined red when `missing` is not empty; open: one line per capability
   (requirements count), each pressable → spec/capability; drop the old CAPABILITIES text line.
5. Commit `Task 6: OVERVIEW rows lead into SPEC`.

### Task 7: links inside Markdown text

Files: `lcars/bridge.js`.

1. Every `TextView.markdown` in SPEC gets `.on_link_click((url) => …)`: `linkTarget(file, url, visionFile)` →
   a place → set pick (same spot) and mode; `{ outside }` → system opener (`exec` explorer / open / xdg-open by
   `os.platform()`, errors ignored).
2. Commit `Task 7: Markdown links navigate`.

### Task 8: Striker board → Bridge place

Files: `lcars/striker.js`, `lcars/bridge.js` (export a small `openPlace(spaceId, spot, place)`).

1. `openPlace`: `space.select`, set `PICK_KEY` `{ machine, cwd, ...place }`, `showBridge(place.mode)`.
2. Need rows (lead and coordinator): entry with `spec` → `placeFor(spec, visionFile?)` (vision file unknown on the
   board: pass null; a vision ABNAHME then opens as a file place, acceptable) and the asker's space
   (`agents()` → `space`); spot = lead: `{ machine: repo.machine, cwd: repo.path }`; coordinator: its worktree
   (`space.folder`, local: pane cwd). No place or no space → `focusLead(address)` as today.
3. `herdr-app check lcars`. Commit `Task 8: board entries open their Bridge place`.

### Task 9: briefs and docs

Files: `striker/briefs/lead.md`, `striker/briefs/coordinator.md`, `docs-site/content/docs/reference/status-file.mdx`,
`docs-site/content/docs/bridge/*` (the Bridge pages: navigation, OVERVIEW/SPEC/PLAN), vision-link convention in
the lead brief.

1. Take over the `spec` texts from abnahme-spec-tab commit 310f63d, with "öffnet es in der Bridge" instead of "als
   Tab". Lead brief also: the vision (README or context file) links every capability spec of the repo.
2. Bridge docs: the place model, breadcrumbs, how vision, capability and change link up, board entries.
3. Commit `Task 9: briefs and docs for spec and navigation`.

### Task 10: drop abnahme-spec-tab

1. On main: `git rm -r openspec/changes/abnahme-spec-tab`, commit `openspec: drop abnahme-spec-tab (superseded by
   bridge-navigation)` (with the person's go for main commits, as for change folders).
2. After this branch holds `joinPath`/`dirname` and the spec texts: `git branch -D abnahme-spec-tab` (local only,
   never pushed).

### Task 11: check by hand

1. striker's own README links its capability specs (this repo's vision) — commit on the branch.
2. Rebuild striker (`install.ps1` steps for the binary only, restart the `Striker` task), mods are live by junction.
3. Walk: OVERVIEW → VISION SPEC ▸ → a linked capability → CHANGED BY → PLAN ▸ → SPEC ▸ → crumbs back; CAPABILITIES
   row; a Markdown link; my own ABNAHME (design) on the board; LE FERGE's plan ABNAHME once it has `spec`.
4. Screenshots to the person (`herdr-app shot`), `openspec validate bridge-navigation --strict`.
5. After the merge (person's go): ask every lead to link its vision to its specs and to put `spec` on ABNAHMEs.
