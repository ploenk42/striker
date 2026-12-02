## ADDED Requirements

### Requirement: A fleet entry belongs to its machine
Of the `fleet.json` entries whose `space` equals a space's name the Bridge SHALL take the one on the space's machine. An entry on another machine SHALL count only for a space that is itself on another machine (hc may name that machine differently than the fleet does), never for a space on this computer; and an entry of this computer SHALL never count for a space on another machine.

#### Scenario: A local space with the name of a remote repo's space
- **WHEN** a space `alpha` on this computer was made in `C:/src/alpha` and `fleet.json` has an entry with `space: alpha` only on remote1
- **THEN** the Bridge uses `C:/src/alpha` on this computer, not the remote checkout

#### Scenario: A remote space under another machine name
- **WHEN** a space `alpha` is on a machine hc calls `r1` and `fleet.json` has an entry with `space: alpha` on `remote1` only
- **THEN** the Bridge uses that entry's path on `remote1`

#### Scenario: A remote space with the name of a local repo's space
- **WHEN** a space `beta` is on another machine and `fleet.json` has an entry with `space: beta` only on this computer
- **THEN** the Bridge uses the space's own folder on its machine, not this computer's checkout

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
- **THEN** the Bridge takes the known top the folder lies in, else the folder as it is, and asks git again after 30 seconds
- **AND** when git then names the top, the picked document and the mode stay

#### Scenario: A folder without a repo
- **WHEN** the person selects a space whose folder is no repo while the bottom field shows another place's terminal
- **THEN** the bottom field goes back to the tree and the other place's pick goes
- **AND** git is asked about that folder once in 30 seconds, not with every tick

### Requirement: A place is the same however it is spelled
What the Bridge keeps for a place SHALL be found again whatever spelling the place was noted in: the folder as the space names it (with backslashes, with a slash at the end, a subfolder) or the top as git names it. Every part of the frame SHALL find it, not only the part that asked git.

#### Scenario: A jump into a space git spells differently
- **WHEN** a board entry opens a document in a space whose folder is `C:\Users\p\repo-x` and git names its top `C:/Users/p/repo-x`
- **THEN** the Bridge shows that document in SPEC

#### Scenario: The bottom field of such a space
- **WHEN** the Bridge shows a repo whose folder git spells differently than the space does
- **THEN** the bottom field shows the repo's tree
