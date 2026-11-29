## ADDED Requirements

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
A click on a `needs_you` entry with `spec` on the Striker board SHALL select the asking agent's space and show the Bridge at the place for that path; an entry without `spec` SHALL focus the agent's terminal.

#### Scenario: Plan acceptance
- **WHEN** the lead of alpha lists `{ "kind": "abnahme", "spec": "openspec/changes/room-sensors/plan.md" }` and the person clicks it
- **THEN** the space alpha is shown with the Bridge in PLAN of `room-sensors`

#### Scenario: Design acceptance
- **WHEN** the entry's spec is `openspec/changes/add-greeting/design.md`
- **THEN** the Bridge shows SPEC of the change `add-greeting` with DESIGN open
