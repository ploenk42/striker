# Proposal

## Why

The person wants to move freely ("querbeet") between the vision, the specs and the plans of a repo, and from an
ABNAHME on the Striker board straight to the document it is about. Today the way is bumpy: PLAN shows the vision on
a main checkout, SPEC shows one file per change, capabilities are plain text, SPEC and PLAN of the same change do not
point at each other, and a board click only focuses the lead's terminal. A first attempt (change abnahme-spec-tab,
not merged) opened a tab per spec; that would show a spec in two places. The person's rule: one way of navigating.

## What Changes

- The Bridge is the only navigation through a repo's documents: OVERVIEW → SPEC → PLAN, with clickable breadcrumbs
  and cross links (vision ↔ capability specs ↔ changes ↔ plans). Tabs stay for terminals and agents.
- SPEC reads three kinds of context: the vision, a capability, a change (proposal, design, spec deltas).
- PLAN shows a change's tasks and its plan.md; on a main checkout without a change it lists the changes to pick from.
- The vision links its capability specs; the Bridge follows those links and lists capabilities the vision does not link.
- `striker serve` reports which capabilities each change (open and archived) touches and which links the vision holds.
- `needs_you[].spec` (path to the document, required on `abnahme`): a click on the board opens the asker's space and
  shows the Bridge at that document.
- Change abnahme-spec-tab is dropped; its `spec` field and path helper move into this change.

## Capabilities

- `bridge/navigation` (new)
- `striker/overview-endpoint` (modified: capabilities per change, vision links)

## Impact

`lcars/bridge.js`, `lcars/overview.js`, `lcars/board.js`, `lcars/striker.js`, `lcars/bridge.check.mjs`,
`striker/internal/overview`, briefs (`lead.md`, `coordinator.md`), docs-site (status file, bridge pages).
Each lead adds links from its vision to its capability specs (Striker asks them after the merge).
