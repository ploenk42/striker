# striker/repo-reading Specification

## Purpose

How Striker reads a repo for the Bridge (its changes against HEAD, its worktrees, its tasks) without starting any program of the repo and without reading outside it.

## Requirements

### Requirement: Reading a repo starts none of its programs
Striker SHALL read repos only with git commands that do not write, each with the pager, the fsmonitor hook and signature checks switched off on its command line, and SHALL NOT run `git diff`: a file's changes against HEAD are worked out by Striker itself. A branch whose name begins with `-` SHALL count as no branch.

#### Scenario: A repo names a diff driver
- **WHEN** a repo's config sets `diff.external` and the Bridge opens a changed document of it
- **THEN** the document shows with its changes and the program is not started

#### Scenario: A branch named like an option
- **WHEN** `origin/HEAD` points at a branch named `--output=notes.md`
- **THEN** Striker takes `main` as the default branch and writes no file

### Requirement: Changes against HEAD as git numbers them
`/doc` SHALL return the hunks between a tracked file's HEAD version and its working text numbered as `git diff -U0` numbers them, comparing line ends as LF. It SHALL take the file's name as it is, not as a pattern, and SHALL refuse a file that is a symbolic link, in the index or in the working tree, a file below a folder that is one, and a file git is told not to look at in the working tree.

#### Scenario: A file checked out with CRLF
- **WHEN** a working file differs from its HEAD version only in its line ends
- **THEN** `/doc` returns no hunk

#### Scenario: A new file
- **WHEN** a tracked file has no HEAD version
- **THEN** `/doc` returns one hunk that adds all its lines

#### Scenario: A tracked link
- **WHEN** `docs/link.md` is tracked as a symbolic link
- **THEN** `/doc` refuses it and reads nothing

#### Scenario: A name that is a pattern
- **WHEN** `/doc` is asked for `*.md` in a repo with tracked Markdown files and an untracked file of that very name
- **THEN** `/doc` refuses it

#### Scenario: A working file replaced by a link
- **WHEN** a file that is tracked as a plain file was replaced by a symbolic link in the working tree
- **THEN** `/doc` refuses it

#### Scenario: A folder replaced by a link
- **WHEN** the folder `docs` of a tracked `docs/a.md` was replaced by a symbolic link to a folder outside the repo
- **THEN** `/doc` refuses `docs/a.md` and gives out nothing from outside the repo

#### Scenario: A link behind an index bit
- **WHEN** a tracked file is marked assume-unchanged or skip-worktree and was replaced by a symbolic link
- **THEN** `/doc` refuses it

### Requirement: A worktree without a main checkout stands for itself
For a worktree of a repo that has no main checkout (a bare `.git` folder with its worktrees beside it) Striker SHALL read the repo's view, its parts and its lead's state by the worktree itself.

#### Scenario: A bare repo with worktrees
- **WHEN** `proj/wt` is a worktree of the bare repo `proj/.git`
- **THEN** `/repo` for `proj/wt` answers with the repo's view

### Requirement: A task's text runs through its code blocks
Striker SHALL read a task's section of `plan.md` up to the next heading outside a fenced code block; a line inside a code block SHALL be no heading, step, task or requirement. A code block is fenced by three or more backticks or tildes at any indentation and closed by at least as many of the same mark.

#### Scenario: A shell comment in a step
- **WHEN** a task's section holds a fenced shell snippet with the line `# build first`
- **THEN** the task's text for the Bridge and for a dispatched agent holds the whole section

#### Scenario: A quoted file with a shorter fence
- **WHEN** a section quotes Markdown inside four backticks and the quote holds a block fenced by three
- **THEN** the quote ends at the four backticks

### Requirement: The repo view reads what it shows
For a repo with an OpenSpec store on its default branch Striker SHALL read no legacy plan documents, and of the branches only those a change names; GitHub SHALL be asked for closed issues only when a task of a change that is not archived carries an issue.

#### Scenario: A repo with many branches
- **WHEN** a repo has thirty branches and its two active changes name two of them
- **THEN** reading its view asks git about those two branches only

#### Scenario: No task has an issue
- **WHEN** no task of an active change carries an issue number
- **THEN** `gh` is not started
