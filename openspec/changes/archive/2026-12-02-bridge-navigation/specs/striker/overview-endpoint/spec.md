## ADDED Requirements

### Requirement: Capabilities per change
`/overview` SHALL list for every open and every archived change in `capabilities` the capability paths of its spec deltas (`specs/<capability>/spec.md` inside the change folder), sorted, an empty array when it has none.

#### Scenario: Change with deltas
- **WHEN** `openspec/changes/room-sensors/specs/room/spec.md` and `…/specs/heating/spec.md` exist
- **THEN** the change `room-sensors` has `capabilities: ["heating", "room"]`

#### Scenario: Archived change
- **WHEN** `openspec/changes/archive/2026-11-20-x/specs/bridge/repo-overview/spec.md` exists
- **THEN** the archived change `x` has `capabilities: ["bridge/repo-overview"]`

#### Scenario: A delta on only one branch
- **WHEN** the branch of the open change `room-sensors` holds a delta for `room` and the default branch's copy of the change one for `heating`
- **THEN** the change `room-sensors` has `capabilities: ["heating", "room"]`

### Requirement: Vision links
`/overview` SHALL list in `context.links` every relative Markdown link of the vision file that points at a capability spec (`openspec/specs/<capability>/spec.md`), as `{ title, path }` with the capability path, once per capability, in the order of the file.

#### Scenario: Linked capability
- **WHEN** the README contains `[Room](./openspec/specs/room/spec.md#purpose)`
- **THEN** `context.links` holds `{ "title": "Room", "path": "room" }`

#### Scenario: Other links
- **WHEN** the README links `https://example.com` and `docs/x.md`
- **THEN** neither appears in `context.links`

#### Scenario: A link with a title, in angle brackets or from the repo's top
- **WHEN** the vision file contains `[Room](openspec/specs/room/spec.md "The room")`, `[Heat](<openspec/specs/heating/spec.md>)` or `[Nav](/openspec/specs/bridge/nav/spec.md)`
- **THEN** `context.links` holds the capability of each
