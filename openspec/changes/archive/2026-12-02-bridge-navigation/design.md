# Design: one way from the vision to the plan

## Requirements (from the person)

1. From the vision one can always get to the spec (the design) behind it.
2. From a spec one gets to the plan(s) that carry it out, and the connection is visible.
3. Work happens "querbeet", not in order: every entry point (the Bridge, an ABNAHME coming back on the Striker
   board) lands at the same place.
4. One way of navigating, no duplicates: a spec is never reachable in two different places.

## Decisions

- **The Bridge is the only navigation** (person, 2026-11-29). Tabs stay for terminals and agents; no tab per spec.
- **The vision links its specs** (person, 2026-11-29): the vision file (README or context file) links capability
  specs with ordinary Markdown links (`[Room](openspec/specs/room/spec.md)`). The Bridge turns them into
  jumps and lists capabilities the vision does not link.
- The link spec ↔ plan comes from OpenSpec itself: a change touches a capability when it has a delta
  `openspec/changes/<change>/specs/<capability>/spec.md` (archived changes the same under `archive/<date>-<change>/`).

## Model

A **place** in the Bridge is `{ mode, context, file }`:

| mode | context | what it shows |
| --- | --- | --- |
| OVERVIEW | repo | the rows (vision, changes, register, done, capabilities) |
| SPEC | `vision` | the vision file; under it LINKED SPECS and NOT IN VISION |
| SPEC | `capability:<path>` | the capability's `spec.md`; under it CHANGED BY (open changes, then archived, dim) |
| SPEC | `change:<name>` | the change's documents: PROPOSAL, DESIGN, one row per delta |
| PLAN | `change:<name>` | the change's tasks (cards, as today) and beside them its `plan.md` |
| PLAN | none, on main | "PICK A CHANGE" and the list of open changes |

The OVERVIEW / PLAN / SPEC pseudo-tabs switch the mode and keep the context: SPEC of a change → PLAN shows that
change's tasks and back. A worktree's own plan stays the default context in a linked worktree (as today).
`plan.md` lives only in PLAN, so no document has two places; a plan ABNAHME lands next to the tasks. The UI follows
click dummy A (breadcrumbs, files of the context on the left with cross links under them), chosen by the person
over a tree and a capability × change map.

## Breadcrumbs and cross links

The SPEC and PLAN title arm becomes a breadcrumb: `ALPHA › ROOM-SENSORS › DESIGN` (repo › context › file).

- the repo segment → OVERVIEW
- the context segment → SPEC of the context with its first file
- on the right one pill to the counterpart: in SPEC of a change `PLAN ▸`, in PLAN `SPEC ▸`

Cross links in the left column of SPEC (rows like today's file rows, the open file with its headings under it):

- vision: each linked capability → SPEC `capability:<path>`; unlinked capabilities under NOT IN VISION (neutral)
- capability: each change in CHANGED BY → SPEC `change:<name>`, with a `PLAN ▸` pill on open changes
- change: each delta row names its capability; a `▸` on it → SPEC `capability:<path>` (the living spec)

Links inside a Markdown text (`TextView.on_link_click`): a relative link to `openspec/specs/<cap>/spec.md` →
capability context; to a file in `openspec/changes/<c>/` → that change's context and file; another `.md` → SPEC with
that file as a plain file context; a web or mail link (`http`, `https`, `mailto`) → the system opener. Nothing else
is followed (changed in review, 2026-12-01: first "anything else → the system opener"): a repo file that is no
Markdown has no place, and a `file:` link or a program's own scheme must not start a program from a click in a
document an agent wrote. The opener is called without a shell, so an address is never read as a command.

A change with a worktree of its own is shown in that worktree's space (review, 2026-12-01): `SPEC ▸` and `PLAN ▸`
of a change, from OVERVIEW, from CHANGED BY, from the arm's pills or from a link, select that space, as OVERVIEW's
`PLAN ▸` already did. There the files are the branch's and the cards are live; the main checkout holds the default
branch's copy, where a delta added on the branch does not exist. A pick belongs to the space it was made in: going
to another space by hand drops it and shows that space's default.

## OVERVIEW

- VISION row → SPEC `vision` (replaces "<file> IN SPEC ▸").
- change rows: `SPEC ▸` next to `PLAN ▸`; the headings line stays.
- CAPABILITIES becomes a row like the others: open, it lists the capabilities, each a click to SPEC
  `capability:<path>`; the oval is neutral, red-outlined when the vision misses some.
- PLAN no longer shows the vision on a main checkout (the vision lives only in SPEC `vision`).

## The board: ABNAHME → Bridge

`needs_you[].spec`: path of the document, relative to the repo (coordinator: its worktree), required on `abnahme`,
never a URL (briefs and status-file reference). A click on an entry with `spec`:

1. select the space of the asking agent (lead or coordinator, from Herdr's live agents),
2. map the path to a place (`board.js placeFor(path)`, pure):
   - `openspec/changes/<c>/plan.md` or `tasks.md` → PLAN `change:<c>`
   - `openspec/changes/<c>/<other>` → SPEC `change:<c>`, that file
   - `openspec/specs/<cap>/spec.md` → SPEC `capability:<cap>`
   - the vision file → SPEC `vision`; any other `.md` → SPEC with that file
3. set the Bridge's pick for that space and show the Bridge (`showBridge(mode)`).

Without `spec`, or when the space is not found: focus the agent's terminal as today. Header and lead line unchanged.

## striker serve (/overview)

- `inventory.changes[].capabilities`: capability paths of the change's deltas (sorted); same for `archived[]`.
- `context.links`: `[{ title, path }]` for every relative link in the vision file into `openspec/specs/…/spec.md`
  (path normalised to the capability path, as in `inventory.capabilities[].path`); duplicates once.
- Read the same way as the rest of the inventory (git tree of the main checkout); no new endpoint. `/doc` already
  serves every file.

## Dropped

Change abnahme-spec-tab is removed unmerged: the SPEC tab pane (`lcars/spec.js`) and the tab click are not taken
over. Its path helper (`joinPath`, `dirname`) and the `spec` field in briefs and docs move into this change.

## Testing

- Go: `/overview` for capabilities per change (open, archived, none) and vision links (relative, `./`, anchors,
  outside openspec ignored, duplicates).
- `bridge.check.mjs`: `placeFor` for all path kinds; breadcrumb segments; place transitions of the pseudo-tabs
  (SPEC change → PLAN same change); CAPABILITIES row; CHANGED BY ordering; NOT IN VISION.
- By hand: a repo with linked vision (striker itself), LE FERGE's ABNAHME (plan) and a design ABNAHME; screenshots.
