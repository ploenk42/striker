## ADDED Requirements

### Requirement: A fleet entry belongs to its machine
Of the `fleet.json` entries whose `space` equals a space's name the Bridge SHALL take the one on the space's machine. An entry on another machine SHALL count only for a space that is itself on another machine (hc may name that machine differently than the fleet does), never for a space on this computer.

#### Scenario: A local space with the name of a remote repo's space
- **WHEN** a space `alpha` on this computer was made in `C:/src/alpha` and `fleet.json` has an entry with `space: alpha` only on remote1
- **THEN** the Bridge uses `C:/src/alpha` on this computer, not the remote checkout

#### Scenario: A remote space under another machine name
- **WHEN** a space `alpha` is on a machine hc calls `r1` and `fleet.json` has an entry with `space: alpha` on `remote1` only
- **THEN** the Bridge uses that entry's path on `remote1`

### Requirement: A place is the worktree's top
The Bridge SHALL treat the top folder of the git worktree that a space's path lies in as the space's place: what it keeps for a place (the picked document, the mode, Striker's answers, the terminal in the bottom field) SHALL stay while the path moves inside that worktree, and SHALL go when the place changes.

#### Scenario: A terminal changes into a subfolder
- **WHEN** SPEC shows a capability in a local space outside the fleet and the space's first terminal changes from the repo's top into `docs`
- **THEN** the Bridge still shows that capability and asks Striker for the same repo as before

#### Scenario: Another space
- **WHEN** the bottom field shows an agent's terminal of one space's plan and the person selects a space of another repo
- **THEN** the bottom field shows that repo's tree

#### Scenario: Git cannot be asked
- **WHEN** git cannot name the worktree's top of a folder (no repo there, or the machine does not answer)
- **THEN** the Bridge takes the folder as it is and asks git again after 30 seconds
