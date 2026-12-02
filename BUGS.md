# Bugs

Known bugs, until there is a real tracker. One entry per bug: id, found, where, what, status. A fix names the
id in its commit (`Fixes B<n>`) and moves the entry to "Fixed".

## Open

- **B2** (2026-11-24, docs coordinator) `striker dispatch` names task terminals `<role>-<task>` only, so two
  coordinators of different changes both get e.g. `implementer-1`; they cannot be told apart (seen in a fleet
  repo: four `<repo>-relay-probe-*` sessions, the lead could not find its coordinator). Names should carry the
  change.
- **B4** (2026-11-25, striker coordinator, cut-over) `striker/setup/awayteam.sh` does not take over a previous
  state directory under `/var/lib/` (status and agents files), keeps awayteam's existing `settings.json` with its
  old paths (it installs the settings only when there is no `statusLine`), and leaves an old sudoers file beside
  the new one. A renamed state directory needed hand-made `cp`, `sed` and `rm` on the remote machine. The script
  should migrate the old directory, rewrite the paths in the settings and remove the old sudoers file.
- **B7** (2026-11-25, moving the working copy) Running `install.ps1` from a new folder leaves the old one's
  `striker\bin` in the user PATH and keeps an existing Claude status line in `~/.claude/settings.json` that
  points at the old binary. The installer should replace its own earlier PATH entry and status line.
- **B8** (2026-12-01, review of review-and-themes) On a remote machine the agents' user may add entries to the
  parent folder of every fleet repo: change worktrees are made there (`<repo>-<change>`). `awayteam.sh` now sets
  the sticky bit on that folder, so the agents can no longer rename or replace what others own in it, but they
  can still create new entries. In a folder where a new entry alone does harm (a home folder: a new
  `.bash_profile` is read at the owner's next login) that is a way out of the agents' account. Worktrees should
  live in a folder of the agents' own (one per machine, named in `fleet.json`), and the script should refuse
  repos whose parent is a home folder.
- **B9** (2026-12-01, review of review-and-themes) The relay carries requests out one after the other, for all
  machines. Starting a coordinator waits up to 100 s for it to become ready; during that time no other request
  is carried out and no answer is sent. The wait should happen outside the loop.
- **B10** (2026-12-01, review of review-and-themes) All agents of a remote machine are one user and share one
  writable status folder: which file an agent may write (and with it what it may ask the relay for) is a
  convention between them, not something the system enforces. An agent can write a request into another repo's
  status file. Striker's checks then see a valid request of that repo's lead or coordinator.
- **B11** (2026-12-01, review of review-and-themes) A long task prompt or brief is passed to `hc run` and
  `hc send` as one command line argument. On Windows a command line above 32,767 characters cannot be started
  at all, so a very long `plan.md` section makes a dispatch fail. Long texts should go through a file.
- **B12** (2026-12-01, review of review-and-themes) On Windows what `striker serve` writes to stderr (`relay
  off`, a fleet file that cannot be read, a ledger that cannot be saved) ends in the headless console and is
  seen by nobody. serve should write a log file, as the LaunchAgent does on macOS.

## Fixed

- **B1** (2026-11-24, docs coordinator) `striker start-lead` for a local repo (no `machine`) built a broken
  status-file path unless `status_dir` in `fleet.json` had an entry with an empty key. Fixed in
  review-and-themes: a local repo's status file is `~/.striker/status/<repo>.json` (`lead.StatusFile`), and the
  path is worked out before any space is opened.
- **B3** (2026-11-24, docs coordinator) Bridge OVERVIEW in a worktree space (`<repo>-<change>`) showed
  "NO LEAD" instead of the repo's lead. Fixed before review-and-themes: the lead and the fleet entry are looked
  up for the repo's main checkout (`TestSpaceWorktreeLeadFromMainCheckout`).
- **B5** (2026-11-25, striker coordinator, screenshots) On Windows `Stop-ScheduledTask -TaskName Striker` ended
  only the `conhost.exe --headless` wrapper; `striker serve` kept running and held port 7522, and every hc and
  git it started failed with exit status 0xC0000142 (their console was gone). Fixed in review-and-themes: serve
  ends when the console host that started it ends, and a serve that cannot bind its port ends before it starts
  anything.
- **B6** (2026-11-25, striker coordinator, screenshots) Crew names of ended terminals stayed taken in
  `~/.striker/crew.json`. Fixed before review-and-themes: the names of terminals that are gone are freed with
  every build of the crew (`TestNamesKeptAndFreed`).
