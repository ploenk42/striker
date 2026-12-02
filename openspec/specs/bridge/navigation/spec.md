# bridge/navigation Specification

## Purpose

How the person moves through a repo's documents in the Bridge: from the vision to the specs to a change's plan, by breadcrumbs, links and board entries, always in the space and worktree the document belongs to.

## Requirements

### Requirement: One way through the documents
The Bridge SHALL be the only place that shows a repo's vision, capability specs, change documents and plans; SPEC SHALL show a context (the vision, a capability, or a change with proposal, design and spec deltas) and PLAN a change's tasks with its plan.md; no document SHALL appear in both.

#### Scenario: PLAN on a main checkout
- **WHEN** the person opens PLAN on a main checkout with nothing picked
- **THEN** the Bridge lists the open changes to pick from and does not show the vision

#### Scenario: Switching mode keeps the change
- **WHEN** SPEC shows the change `room-sensors` and the person picks PLAN
- **THEN** PLAN shows the tasks of `room-sensors`

### Requirement: Vision to spec to plan
SPEC of the vision SHALL list the capabilities the vision links and, apart, those it does not link; SPEC of a capability SHALL list the changes whose deltas touch it (open first, then archived), each leading to that change, open ones also to its plan.

#### Scenario: From the vision to a plan
- **WHEN** the vision links `room` and the open change `room-sensors` has a delta for `room`
- **THEN** the person gets from SPEC vision to SPEC capability `room` to PLAN `room-sensors` with one click each

#### Scenario: Capability not in the vision
- **WHEN** the capability `heating` exists but the vision does not link it
- **THEN** SPEC vision lists `heating` under NOT IN VISION

### Requirement: Breadcrumbs
SPEC and PLAN SHALL show the place as `REPO › CONTEXT › FILE`; the repo segment SHALL lead to OVERVIEW and the context segment to SPEC of that context.

#### Scenario: Back to the overview
- **WHEN** the person clicks `ALPHA` in `ALPHA › ROOM-SENSORS › DESIGN`
- **THEN** the Bridge shows OVERVIEW of alpha

### Requirement: Board entry lands in the Bridge
A click on a `needs_you` entry with `spec` on the Striker board SHALL select the asking agent's space and show the Bridge at the place for that path; an entry without `spec`, or whose `spec` is no Markdown file of the asker's repo, SHALL focus the agent's terminal.

#### Scenario: Plan acceptance
- **WHEN** the lead of alpha lists `{ "kind": "abnahme", "spec": "openspec/changes/room-sensors/plan.md" }` and the person clicks it
- **THEN** the space alpha is shown with the Bridge in PLAN of `room-sensors`

#### Scenario: Design acceptance
- **WHEN** the entry's spec is `openspec/changes/add-greeting/design.md`
- **THEN** the Bridge shows SPEC of the change `add-greeting` with DESIGN open

#### Scenario: An absolute path inside the repo
- **WHEN** the entry's spec is `/srv/alpha/openspec/changes/add-greeting/design.md` and alpha's repo is `/srv/alpha`
- **THEN** the Bridge shows SPEC of the change `add-greeting` with DESIGN open

#### Scenario: A path the Bridge cannot show
- **WHEN** the entry's spec is `lcars/bridge.js`, a path outside the repo, or a path with `..`
- **THEN** the click focuses the agent's terminal

### Requirement: A change is shown where its worktree is
SPEC and PLAN of a change that has a worktree of its own SHALL be shown in that worktree's space, from wherever the person asks for them; a change without a worktree SHALL be read from the shown checkout, its PLAN read-only.

#### Scenario: A change with a worktree
- **WHEN** the person presses `PLAN ▸` of `room-sensors` on the main checkout and `room-sensors` has a worktree with a space
- **THEN** that space is selected and shows PLAN of `room-sensors` with its live cards

#### Scenario: A change without a worktree
- **WHEN** the person presses `PLAN ▸` of `add-greeting`, which has no worktree
- **THEN** PLAN shows its tasks here, and the last breadcrumb reads `PLAN · READ-ONLY`

### Requirement: A pick belongs to its space
What the person picked in SPEC or PLAN SHALL hold only in the space it was picked in; a space with nothing picked SHALL show its default: OVERVIEW on a main checkout, the worktree's own change in a linked worktree.

#### Scenario: A pseudo-tab in a worktree
- **WHEN** the person presses PLAN in the space of the worktree of `room-sensors` with nothing picked there
- **THEN** PLAN shows the tasks of `room-sensors`, also when the Bridge showed OVERVIEW before

#### Scenario: Another space
- **WHEN** the person picked a capability in space A and then selects space B by hand
- **THEN** the Bridge shows the default of space B, and coming back to A the default of A

### Requirement: Links in a document
A click on a link in a shown document SHALL move the Bridge when the link names a Markdown file of the repo, SHALL open the system's browser or mail program when it is an `http`, `https` or `mailto` link, and SHALL do nothing otherwise; the opener SHALL be started without a shell.

#### Scenario: A link to a capability spec
- **WHEN** the README links `openspec/specs/room/spec.md` and the person clicks the link
- **THEN** the Bridge shows SPEC of the capability `room`

#### Scenario: A link that would start a program
- **WHEN** a document links `file:///C:/Windows/System32/calc.exe` or `scripts/run.bat` and the person clicks it
- **THEN** nothing happens

#### Scenario: A web address with an ampersand
- **WHEN** a document links `https://example.com/?a=1&b=2` and the person clicks it
- **THEN** the browser opens that whole address and nothing else runs
