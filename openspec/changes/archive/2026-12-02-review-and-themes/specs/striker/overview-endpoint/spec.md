## MODIFIED Requirements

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
