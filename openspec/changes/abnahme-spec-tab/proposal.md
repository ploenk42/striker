# Proposal

## Why

An ABNAHME on the Striker board asks the person to accept a result, usually a design or plan in the lead's repo. A
click on it today only focuses the lead's terminal; the person then has to find the file themselves (PATA puts a URL
into the text, LE FERGE a repo path, others nothing). The person wants a click to land directly on the spec, next to
the lieutenant commander who asks.

## What Changes

- `needs_you` entries get an optional field `spec`: the path of the document to accept, relative to the repo root.
- A click on an entry with `spec` opens (or selects) a tab `SPEC <name>` in the space of the asking lead or
  coordinator; the tab is a mod pane that shows the file rendered as Markdown, read from the agent's machine.
- Without `spec` the click works as before (focus the agent's terminal).
- The lead and coordinator briefs require `spec` on every `abnahme`; the status-file reference documents it.

## Capabilities

- `bridge/spec-tab` (new)

## Impact

`lcars/striker.js`, `lcars/board.js` (+ check), a new mod part for the spec pane in `lcars/`, `striker/briefs/lead.md`,
`striker/briefs/coordinator.md`, `docs-site/content/docs/reference/status-file.mdx`. No change to `striker serve`:
the field passes through `/status` unchanged.
