# Striker

Striker runs a fleet of Claude Code agents across repos and machines, and keeps every decision with you. You talk
to Striker; Striker passes your orders to one lead per repo, a lead starts one coordinator per change, and a
coordinator dispatches the task agents that write the code, review it and tick the task off. What needs a decision
comes back up the same chain to you.

It all runs in Herdr, a terminal app for agents, inside an LCARS-style frame: the board **Fleet Operations** shows
the whole fleet, and the **Bridge** shows one repo's vision, specs, changes and plans.

**Documentation:** https://ploenk42.github.io/striker/ (Striker, the fleet, the bridge, setup and reference).

## Before you install

Striker needs Git, Go, Herdr with herdr-core (`hc`), Claude Code and the OpenSpec CLI
([Prerequisites](https://ploenk42.github.io/striker/docs/setup/prerequisites) explains each). On Windows:

```powershell
winget install Git.Git
winget install GoLang.Go
powershell -c "irm https://releases.herdr.dev/app/install.ps1 | iex"   # Herdr with herdr-core
winget install Anthropic.ClaudeCode
winget install OpenJS.NodeJS.LTS                                        # needs admin rights
```

Then open a new terminal (so all of them are in `PATH`) and:

```powershell
herdr-app                                    # start Herdr once
claude                                       # log in once
npm install --global @fission-ai/openspec
git config --global user.name "<your name>"  # if not set yet; agents commit as you
git config --global user.email "<your email>"
```

The winget package `hdosys.herdr-win` is not the official Herdr; use the install script above.

## Install

Clone the repository into your home folder and run the installer for your system from its root:

```sh
git clone https://github.com/ploenk42/striker.git ~/striker
cd ~/striker
./install.sh          # macOS
```

```powershell
git clone https://github.com/ploenk42/striker.git $HOME\striker
cd $HOME\striker
Unblock-File .\install.ps1                                    # downloaded scripts are blocked
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass    # this shell only
.\install.ps1         # Windows
```

- macOS: `./install.sh` symlinks each mod into `~/.config/herdr-app/mods/`, copies the layouts there, builds
  `striker/bin/striker` and installs the LaunchAgent `io.github.ploenk42.striker` (log:
  `~/Library/Logs/striker.log`).
- Windows: `.\install.ps1` does the same with junctions and registers a hidden scheduled task `Striker`
  that runs at logon.

Both start `striker serve`, which answers on `127.0.0.1:7522/status`. Every mod has to keep working on
both macOS and Windows.

After the first install, `striker/fleet.json` holds the demo fleet (`remote1`, `/srv/alpha`, …): replace it with
your repos ([The fleet file](https://ploenk42.github.io/striker/docs/setup/fleet)). For a Linux machine, add it
with `hc machine add <host>` as your own account, not as the agents' user `awayteam` (herdr-core logs in as you,
`awayteam` has no SSH login); `ssh <host>` has to work without a password first
([A second machine](https://ploenk42.github.io/striker/docs/setup/remote-machine)).

## What is in the repo

| Folder | What it is | Origin |
|---|---|---|
| `striker/` | Striker as a Go program: the `striker` CLI, `striker serve` (the board's and the Bridge's data, the relay), the briefs for leads and coordinators | this repo |
| `lcars/` | The LCARS frame, extended with Striker's fleet board (`striker.js`, the STRIKER slab in the sidebar, the count in the status arm); Shepherdr removed from the sidebar | [jkuepker/herdr-layouts](https://github.com/jkuepker/herdr-layouts) `lcars/`, MIT (`lcars/LICENSE`) |
| `blueprint/` | Diagrams of what an agent builds, beside it | [chappse6/herdr-blueprint-app](https://github.com/chappse6/herdr-blueprint-app), MIT, unchanged |
| `layouts/lcars.json` | A copy of the LCARS layout, with the `work-view` stack (terminals or Striker's board) and Victor Mono as the terminal font | from jkuepker's `lcars/layouts/lcars.json` |
| `lcars/fonts/VictorMono-*.ttf` | Terminal font of the LCARS layout, loaded when the window starts | [Victor Mono](https://rubjo.github.io/victor-mono/) v1.5.6, SIL OFL 1.1 (`lcars/fonts/VictorMono-LICENSE.txt`) |
| `docs-site/` | The documentation site | this repo |

`layouts/` is a copy: Herdr reads `~/.config/herdr-app/layouts/lcars.json`. Copy it back there to restore it.

The board reads Striker's state from `http://127.0.0.1:7522/status`, served by `striker serve` (`striker/`).
Besides the repos in `striker/fleet.json`, it discovers local leads (hc label `striker.lead`) by itself.

## Specs and changes

Specs and work live in `openspec/`: living capability specs in `openspec/specs/`, each piece of work as a change in `openspec/changes/<name>/` (`proposal.md`, `design.md`, `tasks.md`, `plan.md`), finished changes in `openspec/changes/archive/<date>-<name>/`. The superpowers skills write into it; the workflow is in `AGENTS.md`.

The capabilities, each with its living spec:

- [Bridge: repo overview](openspec/specs/bridge/repo-overview/spec.md): OVERVIEW, one level above a change's plan.
- [Bridge: space mapping](openspec/specs/bridge/space-mapping/spec.md): which repo and worktree a space shows.
- [Bridge: navigation](openspec/specs/bridge/navigation/spec.md): one way from the vision to the specs, the changes and their plans.
- [LCARS: themes](openspec/specs/lcars/themes/spec.md): every colour of the frame from a theme; a further theme is one more file.
- [Striker: overview endpoint](openspec/specs/striker/overview-endpoint/spec.md): what `striker serve` answers for OVERVIEW.
- [Striker: relay](openspec/specs/striker/relay/spec.md): how the requests in status files are carried out and their answers delivered.
- [Striker: repo reading](openspec/specs/striker/repo-reading/spec.md): how Striker reads a repo without running its programs or reading outside it.
- [Striker: serve](openspec/specs/striker/serve/spec.md): whom `striker serve` answers, when it builds its reports, one relay per user.

## Bridge

One LCARS view per worktree (`lcars/bridge.js`, data from `striker serve`), with three modes: **PLAN** (the change's
tasks with WORKING, NEEDS YOU and DONE cards), **SPEC** (the spec with its deltas marked) and **OVERVIEW** (all
changes of the repo with their headings and tasks); the bottom field shows
the repo tree or an agent's terminal. The full description is on the documentation site.

The terminal swap uses `layout.set`, so `layouts/lcars.json` is stored in Herdr's own key order with LF line ends
(`.gitattributes`); keep that form when you edit it. Colours and shapes: `docs/lcars-colors.md`. Every colour comes
from a theme (`lcars/themes/`); how to add one is on the documentation site under Reference, Themes.

## After a change

The mods are linked, so a change to `lcars/` is in Herdr once its window is restarted; Herdr does not reload a
linked mod reliably by itself. The layouts are copies and `striker` is built, so run `./install.sh` (macOS) or
`.\install.ps1` (Windows) again after a pull.
