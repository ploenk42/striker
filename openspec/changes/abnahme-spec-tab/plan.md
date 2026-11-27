# Plan: ABNAHME opens the spec in the lead's space

Design: `design.md`. Branch `abnahme-spec-tab`. Commits `Task <id>: …`, `tasks.md` ticked in the commit that ends the
task. Checks: `node lcars/bridge.check.mjs` (must stay green after every task).

### Task 1: board.js: specTarget(entry, base) with checks

Files: `lcars/board.js`, `lcars/bridge.check.mjs`.

1. Test first in `bridge.check.mjs` (new block next to the `boardCoords` checks), import `specTarget`:
   - `specTarget({ kind: "abnahme", text: "x" }, "/srv/alpha")` → `null` (no spec)
   - `specTarget({ spec: "" }, "/srv/alpha")` → `null`; `spec` not a string → `null`
   - `specTarget({ spec: "openspec/changes/room-sensors/plan.md" }, "/srv/alpha")`
     → `{ path: "/srv/alpha/openspec/changes/room-sensors/plan.md", name: "SPEC ROOM-SENSORS" }`
   - base with trailing slash `"/srv/alpha/"` gives the same path (no `//`)
   - `"./docs/design.md"` relative → `/srv/alpha/docs/design.md`, name `SPEC DESIGN`
   - absolute `/var/lib/x/notes.md` → path unchanged, name `SPEC NOTES`
   - Windows base `C:\\Users\\you\\striker` + `openspec/changes/a-b/design.md`
     → `C:\\Users\\you\\striker\\openspec\\changes\\a-b\\design.md` (base's separator), name `SPEC A-B`
   - Windows absolute `C:\\x\\y.md` → unchanged
   - base `null` and relative spec → `null`
   - URL `https://…` → `null`
2. Run the check, see it fail.
3. Implement in `board.js` (pure, no imports beyond what it has):
   `export function specTarget(entry, base)`; absolute = starts with `/` or matches `^[A-Za-z]:[\\/]`; URL =
   `^[a-z]+://`; separator = `\\` when base contains `\\` and no `/`, else `/`; strip leading `./`; join; name from
   `/openspec[\/\\]changes[\/\\]([^/\\]+)[\/\\]/` (change) else the file stem without `.md`, `SPEC ` + upper case.
   Export the two building blocks too: `joinPath(base, rel)` (separator rule, `./` and `../` segments) and
   `dirname(path)`; add checks for `../` and for `dirname` on both separators.
4. Check green. Commit `Task 1: specTarget for needs_you spec paths`.

### Task 2: Spec pane: lcars part "spec"

Files: new `lcars/spec.js`, `lcars/main.js` (header comment, init, render).

1. `spec.js` exports `specPane(state)` (render) and `loadSpec(state, cx)` (reading). `state`:
   `{ path, machine, text, error, loading }`, kept on the view (`this.spec`).
2. Reading: `machine` null/"" → `fs.readFile(path, "utf8")`; else `exec("cat", [path], { on: machine, timeout: 15000 })`,
   non-zero `code` → error `stderr.trim() || "exit <code>"`. Exceptions → their message. `cx.notify()` after.
3. Pane: `v_flex().size_full().bg(ROLE.bg)`; header row (h 44, LCARS slab `ROLE.frame`, rounded left) with
   `SPEC · <path>` truncated and a RELOAD pill (TOUCH height, `press` → `loadSpec`); below
   `TextView.markdown("spec-text", text).scrollable(true).selectable(true)` in a `flex_1 min_h(0)` box with padding.
   Loading → `LOADING …` in `ROLE.neutral`; error → path + error, `ROLE.alert`, TEXT_BODY.
4. Links: `.on_link_click((url) => …)` replaces TextView's default, so it handles both cases:
   - no scheme and ending in `.md` (optionally `#…`, dropped): `joinPath(dirname(state.path), url)` (both from
     `board.js`, Task 1), set `state.path`, reload;
   - anything else: open it on this computer with the system opener (`exec("explorer", [url])` on Windows,
     `xdg-open` / `open` by `os.platform()`), errors ignored.
5. `main.js`: in `init`, `part === "spec"` → `this.spec = { path: props().path, machine: props().machine ?? null }`,
   `cx.spawn(() => loadSpec(this.spec, cx))`; in `render`, `if (part === "spec") return specPane(this.spec, cx)`;
   mention `"spec"` (a tab of its own) in the header comment.
6. Check: `node lcars/bridge.check.mjs` green (imports unaffected). Commit `Task 2: lcars spec pane`.

### Task 3: Board click opens or selects the SPEC tab

Files: `lcars/striker.js`.

1. Helper `openSpec(address, entry, base)`:
   - `t = specTarget(entry, base)`; `agent = agents().find(a => a.address === address)` (compare via
     `parseAddress` like `strikerAgent`, since remote addresses carry `machine/`); `space = spaces().find(s => s.id === agent?.space)`.
   - Missing `t` or `space` → `focusLead(address)`; return.
   - Existing tab in `space.tabs` with `name === t.name` → `run("tab.select", { id })`, `run("space.select", { id: space.id })` first.
   - Else `run("tab.new", { space: space.id, name: t.name, mod: "lcars", props: { part: "spec", path: t.path, machine: space.machine } })`.
   - `showBoard(false)` before running.
2. Bases: lead entries → `repo.path` (from `/status`); coordinator entries → the coordinator's space `folder`
   (look up via its agent's space), falling back to `repo.path`.
3. Replace the two `press(e, () => focusLead(...))` on need rows (lead needs, coordinator needs) with
   `press(e, () => openSpec(addr, n, base))`. Header and lead line unchanged.
4. Check green. Commit `Task 3: needs entry opens its spec tab`.

### Task 4: Briefs and status-file reference

Files: `striker/briefs/lead.md`, `striker/briefs/coordinator.md`, `docs-site/content/docs/reference/status-file.mdx`.

1. `lead.md` format line 25: `{ "kind": …, "text": …, "spec": "<Pfad relativ zum Repo, Pflicht bei abnahme>" }`;
   one sentence after the format: bei `abnahme` steht in `spec` der Pfad des abzunehmenden Dokuments (z. B.
   `openspec/changes/<change>/design.md`), relativ zum Repo; das Board öffnet es per Klick. Keine URL.
2. `coordinator.md`: same sentence where its needs_you format is described (relative to the worktree).
3. `status-file.mdx`: lead example gets `"spec": "openspec/changes/add-greeting/design.md"`; table row
   `needs_you[].spec` — optional, required for `abnahme`; path relative to the repo (coordinator: worktree) or
   absolute; a click on the board opens it as a SPEC tab in the agent's space.
4. Commit `Task 4: spec field in briefs and status-file reference`.

### Task 5: Check by hand

1. Install the mod as usual (`install.ps1`), reload Herdr's mods (no Herdr restart without asking the person).
2. Ask LE FERGE (via Striker) to add `"spec": "openspec/changes/room-sensors/plan.md"` to his plan ABNAHME.
   Click it: tab `SPEC ROOM-SENSORS` opens in space alpha, renders, RELOAD works; second click selects it.
3. Local: a temporary `needs_you` entry in `~/.striker/status/striker.json` with `spec` pointing at this change's
   `design.md`; click, check, then remove the entry. An entry without `spec` still focuses the terminal; a wrong
   path shows the error.
4. Screenshot for the person, tick task 5, `openspec validate abnahme-spec-tab --strict`.
