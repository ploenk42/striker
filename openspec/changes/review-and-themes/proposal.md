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

## Capabilities

- `lcars/themes` (new)

## Impact

`striker/internal/hc`, `striker/internal/bridge`, `striker/cmd/striker`; `lcars/palette.js`, `lcars/themes/`,
`lcars/main.js`, `lcars/striker.js`, `lcars/bridge.js`, `lcars/overview.js`, `lcars/tree.js`, `lcars/prompt.js`,
`lcars/bridge.check.mjs`; `install.ps1`, `install.sh`; `docs/lcars-colors.md`, the docs site (reference: themes);
whatever the review's findings touch. No change to `fleet.json`, the status files or the briefs' format.
