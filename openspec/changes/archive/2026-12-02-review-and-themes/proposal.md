# Proposal

## Why

The person asked for a full code review, for the code to be made more efficient and effective without asking back,
and for the frame to take further themes easily later. Until now every review looked at one change's diff; the older
code (relay, coordinators, status, crew, the installers, most of the mod) was never read as a whole. `striker serve`
starts `hc` and `git` far more often than its answers change, on this computer and, for remote repos, on the machine
that hosts them. And the frame's colours are LCARS's by construction: the hues are constants that other files copy
when they load, and the layout file repeats them by hand.

## What Changes

- A review of the whole repo (the Go program, the mod, the installers and setup scripts), in four parts by separate
  reviewers; every finding is checked against the code before it is fixed. The findings that belong to the open
  change bridge-navigation were fixed on its branch.
- `striker serve` does the same work with fewer process starts: its reports share `hc`'s terminal listings for a few
  seconds, and the Bridge's endpoints stop repeating checks whose answer holds for a minute.
- The frame draws every colour from a theme. A theme is one file; the layout named like it shows it; a command shows
  another for a session. A script writes a theme's layout file, and a check keeps the LCARS layout and the LCARS
  theme saying the same.
- The mod's load check is read properly: `herdr-app check` reports on a stream that a direct call loses.
- What the review found is fixed: 90 findings in three parts (the Go data path, fleet and relay with the setup
  scripts and installers, the mod), listed in `plan.md` with what was done. The larger ones: git can no longer
  start a program a repo names; a repo is read once for all its worktrees; a task's text is no longer cut off at a
  code block; the relay carries a request out once also across a kill, repeats answers until they arrive, and
  sends text only to the terminal that still is the agent; `striker serve` ends with its task on Windows; the
  frame redraws when something changed and rests while the window is not shown.

## Capabilities

- `lcars/themes` (new)
- `striker/serve` (new): who is answered, reports that rest, one relay, the end of serve with its task
- `striker/relay` (new): once only, answers that arrive, the agent and not its address, agent text marked
- `striker/repo-reading` (new): git starts no program of the repo, changes against HEAD, a task's text
- `striker/overview-endpoint` (changed): freshness, one read per repo
- `bridge/space-mapping` (changed): a place is the worktree's top; a local space is no remote repo of its name

## Impact

All of `striker/internal/` and `striker/cmd/striker` (new packages `md`; new files in `bridge`, `gitrepo`, `relay`);
all of `lcars/`; `striker/setup/awayteam.sh`, `striker/launchd/`, `install.ps1`, `install.sh`;
`docs/lcars-colors.md`, the docs site (themes, relay, security, CLI, status file, install, remote machine, fleet
operations, plan), `BUGS.md`. `fleet.json`: a repo name may stand in it only once. The status files' format is
unchanged; the ledger (`~/.striker/relay.json`) gains fields, old entries stay valid. The coordinator's brief for
relayed coordinators gains one sentence.
