# Design: ABNAHME opens the spec in the lead's space

## Decision

The person chose "a tab in the lead's space" over a browser page. The tab does not run a terminal viewer (none is
installed on the machines, and terminal text is not rendered); it is a mod tab (`tab.new {space, name, mod, props}`)
that renders the file with `TextView.markdown`. That keeps everything inside Herdr and still shows headings, tables
and code blocks properly.

## Status file

`needs_you[]` gets an optional `spec`:

```json
{ "kind": "abnahme", "text": "Plan room-sensors freigeben?", "spec": "openspec/changes/room-sensors/plan.md" }
```

- A path relative to the repo root (the lead's `path` in `fleet.json`; for a coordinator its worktree, the space
  folder). An absolute path is used as is.
- Allowed on every kind; required by the briefs on `abnahme`. A URL or anything that is not a readable file shows an
  error in the tab instead of content.
- `striker serve` passes it through untouched.

## Click

`board.js` gets a pure helper `specTarget(entry, base)` → `{ path, name }` or `null`:

- `path`: `spec` joined to `base` (repo path or worktree) unless absolute; forward slashes kept for remote machines.
- `name`: tab name `SPEC <change or file stem>`: for `openspec/changes/<change>/…` the change, else the file name
  without `.md`, upper case.

In `striker.js` a click on a needs row:

1. `specTarget` gives a target → find the space of the asking agent (lead or coordinator terminal, from Herdr's live
   agents); if a tab with that name already exists there, `tab.select` it, else
   `tab.new {space, name, mod: "lcars", props: {part: "spec", machine, path}}`. Hide the board (`showBoard(false)`).
2. No target, or the agent's space is unknown → as today, `focusLead(address)`.

The header and lead-line clicks are unchanged.

## Spec pane

A new part `spec` of the lcars mod:

- Reads the file once when it opens: locally with `fs/promises.readFile`, on a remote machine with
  `exec("cat", [path], { on: machine })`.
- Shows a thin LCARS header (`SPEC · <path>`, a RELOAD pill that reads again) and below a scrollable, selectable
  `TextView.markdown`.
- Errors (missing file, unreachable machine, non-zero exit) show one line in alert colour with the path.
- Relative links to other `.md` files open in the same pane (path resolved against the current file); other links
  open with this computer's system opener.

## Not in scope

Accepting from the tab (buttons that answer for the person): answers still go through Striker verbatim. Browser
rendering. Watching the file for changes (RELOAD is enough).

## Testing

`board.check.mjs` / `bridge.check.mjs`: `specTarget` for relative, absolute, Windows and openspec-change paths, and
for missing `spec`. The pane and the click are checked by hand on the board with an entry on remote1 (LE FERGE's
plan) and a local one.
