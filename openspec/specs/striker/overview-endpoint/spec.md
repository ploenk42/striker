# striker/overview-endpoint Specification

## Purpose

Defines the data contract Striker serves for the repo overview, so the Bridge only draws and never reads repos itself.

## Requirements

### Requirement: Overview endpoint
Striker SHALL serve `GET /overview?machine=<m>&path=<repo>` returning `briefing`, `context`, `inventory`, `open_items` and `warnings`, behind the same Host and worktree-top guards as `/doc`.

#### Scenario: Good request
- **WHEN** the Bridge asks for a main checkout on 127.0.0.1
- **THEN** it gets 200 with all five keys, arrays never null

#### Scenario: Unreadable part
- **WHEN** `docs/REGISTER.md` exists but cannot be read
- **THEN** `open_items` holds no register entries (lead and coordinator entries stay) and `warnings` names the REGISTER

#### Scenario: No REGISTER
- **WHEN** the repo has no `docs/REGISTER.md`
- **THEN** `open_items` holds no register entries and `warnings` does not mention the REGISTER

### Requirement: Separate freshness
Striker SHALL refresh the lead status at least every 10 seconds and the repo parts at least every 60 seconds while they are asked for. Repo parts older than 60 seconds MAY answer once more while they are read anew, but never when they are older than three minutes. What belongs to the repo (its view, its parts, its lead) SHALL be read once for all worktrees of the repo, and a repo that cannot be read SHALL answer with that error for five seconds before it is read again.

#### Scenario: Lead updates status
- **WHEN** the lead rewrites its status file
- **THEN** the next overview within 10 seconds shows the new note

#### Scenario: After a pause
- **WHEN** nobody asked for a repo for an hour and the Bridge asks again
- **THEN** the answer is read then, not the one from an hour before

#### Scenario: A lead's space and a coordinator's space
- **WHEN** the Bridge of the main checkout and the Bridge of a change's worktree ask for the same repo within a minute
- **THEN** Striker reads the repo once

#### Scenario: A repo that cannot be read
- **WHEN** reading a repo fails and three requests for it arrive within five seconds
- **THEN** all three get the error and the repo is read once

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
