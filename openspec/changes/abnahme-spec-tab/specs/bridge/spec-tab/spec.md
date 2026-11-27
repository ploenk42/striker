## ADDED Requirements

### Requirement: Needs entry opens its spec
A click on a `needs_you` entry on the Striker board that has a `spec` field SHALL open a tab named `SPEC <name>` in the space of the agent that asks (lead or coordinator), showing that file rendered as Markdown; when such a tab already exists in that space, the board SHALL select it instead of opening another.

#### Scenario: Abnahme with spec on a remote lead
- **WHEN** the lead of `alpha` on machine remote1 lists `{ "kind": "abnahme", "spec": "openspec/changes/room-sensors/plan.md" }` and the person clicks it
- **THEN** the space of that lead gets a tab `SPEC ROOM-SENSORS` showing `/srv/alpha/openspec/changes/room-sensors/plan.md` read on remote1

#### Scenario: Tab already open
- **WHEN** the person clicks the same entry again
- **THEN** the existing tab is selected and no second tab is opened

#### Scenario: Entry without spec
- **WHEN** the clicked entry has no `spec`
- **THEN** the board focuses the asking agent's terminal as before

### Requirement: Spec pane shows errors
The spec pane SHALL show the path and the error in alert colour when the file cannot be read, and SHALL read the file again on RELOAD.

#### Scenario: Missing file
- **WHEN** `spec` names a file that does not exist
- **THEN** the pane shows the path and the error instead of content
