// Checks the Bridge's block diff (lcars/blocks.js) the REPO tree's geometry (lcars/tree.js), terminal addresses (lcars/addr.js),
// a space's repo (lcars/space.js) and the OVERVIEW's pure parts (lcars/overview.js). Run: node lcars/bridge.check.mjs → prints "ok".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { splitBlocks, diffBlocks } from "./blocks.js";
import { treeLayout, columnXs, laneColor, laneState, labelWidth, fitLabel, progressText, TOP, LANE, FUTURE, LABEL_H,
  LABEL_MAX, LABEL_MIN, LABEL_CHAR, LABEL_GAP, LABEL_TEXT, NOW_H, MAX_STEP, FUTURE_STEP } from "./tree.js";
import { overviewRows, coordCard, changeColor, changeStatus, changeLive, planCard, READY_TEXT, interruptedText, nowTask, afterText,
  briefingLine, itemLabel, registerSummary, isMainCheckout, defaultMode, changeSpace, repoName, docHeadings, tocText, newestFirst,
  doneSummary, defaultOpen, tocLine, barColors, firstMode, commitsLine, taskSteps, stepProgress, fences } from "./overview.js";
import { boardCoords, asker, headLine } from "./board.js";
import { joinPath, dirname, normPath, placeFor, sameCtx, contextFiles, firstFile, changedBy, visionSpecs, crumbs,
  switchMode, linkTarget, changeCaps, repoRelative, planFile, isArchiveDate, topOf } from "./nav.js";
import { terminalState, parseAddress, cardBottom, ruleColor } from "./addr.js";
import { repoPathFor, spaceTerminals, repoNotice, crewLabel, crewLines, crewEntry, shortTokens, strikerSelf } from "./space.js";
import { ROLE, STATUS, SPACE_COLORS, TEXT_MIN, TEXT_BODY, TOUCH, themeFor, setTheme, themeName, alpha } from "./palette.js";
import { THEMES, DEFAULT_THEME, ROLES } from "./themes/index.js";
import { themeLayout, layoutText, herdrColors } from "./themes/layout.js";
import { withPromptTerminal, promptBlock } from "./prompt.js";
import { crossing } from "./tree.js";
import { stardate } from "./stardate.js";

const kinds = (d) => d.map((b) => `${b.kind}:${b.md.split("\n")[0]}`);

// a hunk replacing one paragraph: removed then added; the untouched heading stays same
{
  const base = "# Title\n\nFirst para.\n\n## Data\n\nOld para\nsecond line.\n\nLast para.\n";
  const text = "# Title\n\nFirst para.\n\n## Data\n\nNew para\nsecond line.\n\nLast para.\n";
  const hunks = [{ old_start: 7, old_lines: 1, new_start: 7, new_lines: 1, removed: ["Old para"], added: ["New para"] }];
  assert.deepEqual(kinds(diffBlocks(base, text, hunks)), [
    "same:# Title", "same:First para.", "same:## Data", "removed:Old para", "added:New para", "same:Last para.",
  ]);
}

// CRLF text splits like LF, and no \r is left in a block
{
  const lf = "# A\n\npara one\nstill one\n\n- item\n- item two\n\n```js\nx\n\ny\n```\n\n## B\n";
  const crlf = lf.replace(/\n/g, "\r\n");
  assert.deepEqual(splitBlocks(crlf), splitBlocks(lf));
  assert.deepEqual(splitBlocks(lf), ["# A", "para one\nstill one", "- item\n- item two", "```js\nx\n\ny\n```", "## B"]);
  const d = diffBlocks(crlf, crlf.replace("para one", "para 1"), [{ old_start: 3, old_lines: 1, new_start: 3, new_lines: 1 }]);
  assert.ok(d.every((b) => !b.md.includes("\r")));
  assert.deepEqual(kinds(d), ["same:# A", "removed:para one", "added:para 1", "same:- item", "same:```js", "same:## B"]);
}

// a heading directly followed by a paragraph is two blocks; a paragraph followed by a list is two blocks
assert.deepEqual(splitBlocks("## H\ntext\n- a\n- b"), ["## H", "text", "- a\n- b"]);

// a pure deletion (new_lines 0): one removed block, nothing added
{
  const base = "## H\n\nkeep\n\ngone\n\nend\n";
  const text = "## H\n\nkeep\n\nend\n";
  const d = diffBlocks(base, text, [{ old_start: 4, old_lines: 2, new_start: 3, new_lines: 0 }]);
  assert.deepEqual(kinds(d), ["same:## H", "same:keep", "removed:gone", "same:end"]);
}

// a pure insertion (old_lines 0) of a new paragraph: added, nothing removed
{
  const base = "## H\n\nkeep\n";
  const text = "## H\n\nkeep\n\nnew one\n";
  const d = diffBlocks(base, text, [{ old_start: 3, old_lines: 0, new_start: 4, new_lines: 2 }]);
  assert.deepEqual(kinds(d), ["same:## H", "same:keep", "added:new one"]);
}

// a hunk touching only blank lines: no crash, every block same
{
  const base = "a\n\n\nb\n";
  const text = "a\n\nb\n";
  const d = diffBlocks(base, text, [{ old_start: 3, old_lines: 1, new_start: 2, new_lines: 0 }]);
  assert.deepEqual(kinds(d), ["same:a", "same:b"]);
}

// no hunks: everything same; a missing base (new file) with no hunks too
assert.deepEqual(kinds(diffBlocks("x\n\ny", "x\n\ny", [])), ["same:x", "same:y"]);
assert.deepEqual(kinds(diffBlocks(undefined, "x", undefined)), ["same:x"]);

// --- the REPO tree's geometry (tree.js) ---
{
  const graph = {
    cols: 7, now: 2,
    lanes: [{ index: 0, plan: "", label: "main", blocked_by: [] }, { index: 1, plan: "a", label: "A", blocked_by: [] },
      { index: 2, plan: "b", label: "B", blocked_by: ["a"] }, { index: 3, plan: "c", label: "C", blocked_by: [] }],
    nodes: [
      { id: "c0", col: 0, lane: 0, kind: "commit", future: false }, { id: "c1", col: 1, lane: 0, kind: "commit", future: false },
      { id: "c2", col: 2, lane: 0, kind: "commit", future: false },
      // c: two done tasks with no edge between them (dependency-less neighbours)
      { id: "tc1", col: 1, lane: 3, kind: "task", plan: "c", state: "done", future: false },
      { id: "tc2", col: 2, lane: 3, kind: "task", plan: "c", state: "done", future: false },
      { id: "ta1", col: 3, lane: 1, kind: "task", plan: "a", state: "todo", future: true },
      { id: "ta2", col: 4, lane: 1, kind: "task", plan: "a", state: "todo", future: true },
      { id: "ma", col: 5, lane: 0, kind: "merge", plan: "a", future: true },
      { id: "tb1", col: 6, lane: 2, kind: "task", plan: "b", state: "todo", future: true },
    ],
    edges: [{ from: "c2", to: "ta1", future: true }, { from: "ta1", to: "ta2", future: true }, { from: "ta2", to: "ma", future: true },
      { from: "ma", to: "tb1", future: true }],
  };
  const plans = [{ topic: "a", state: "active" }, { topic: "b", state: "blocked" }, { topic: "c", state: "merged" }];
  const t = treeLayout(graph, { width: 400, height: 104, plans, topic: "a" });
  const solid = t.strokes.filter((s) => !s.dash);
  // nothing solid right of NOW
  for (const s of solid) for (const [x] of s.segs.flatMap((g) => g.pts)) assert.ok(x <= t.nowX + 0.001, `solid at ${x} > ${t.nowX}`);
  // the done strand of c runs on between its tasks, solid, in done gold
  const cY = TOP + 3 * LANE;
  assert.ok(solid.some((s) => s.color === ROLE.done && s.segs.some((g) => g.pts.every(([, y]) => y === cY))));
  // a's lane is blue and dashed (future), b's gray
  assert.ok(t.strokes.some((s) => s.color === ROLE.working && s.dash && s.alpha === FUTURE));
  assert.ok(t.strokes.some((s) => s.color === ROLE.neutral && s.dash));
  // the trunk: solid then dashed
  assert.ok(t.strokes.some((s) => s.color === ROLE.frame && s.width === 3 && !s.dash));
  assert.ok(t.strokes.some((s) => s.color === ROLE.frame && s.width === 3 && s.dash));
  // labels
  const texts = t.labels.map((l) => l.text);
  assert.ok(texts.includes("A · THIS PLAN"), texts.join("|"));
  assert.ok(texts.includes("B · AFTER A"), texts.join("|"));
  // marks: done filled, todo dashed ring
  assert.ok(t.marks.some((m) => m.fill === ROLE.done));
  assert.ok(t.marks.some((m) => m.ring === ROLE.neutral && m.dash));
  // an empty graph does not throw
  assert.equal(treeLayout({}, { width: 100, height: 100 }).marks.length, 0);
  // MAIN left of the trunk; a change's label on its lane, right-aligned, ending before the fork and its first node
  assert.deepEqual([t.labels[0].text, t.labels[0].x, t.labels[0].w], ["MAIN", 0, t.labelW]);
  const forkOf = { 1: "c2", 2: "ma" }; // a's entry from the trunk head, b's from a's merge
  for (const l of t.labels.slice(1)) {
    const lane = (l.y + LABEL_H / 2 - TOP) / LANE;
    assert.ok(Number.isInteger(lane), `label ${l.text} not centred on a lane`);
    assert.equal(l.align, "right");
    const first = Math.min(...graph.nodes.filter((n) => n.lane === lane).map((n) => t.xs[n.col]));
    const fork = forkOf[lane] ? t.xs[graph.nodes.find((n) => n.id === forkOf[lane]).col] : Infinity;
    assert.ok(Math.abs(l.x + l.w - (Math.min(first, fork) - LABEL_GAP)) < 0.001, `label ${l.text} ends at ${l.x + l.w}`);
    assert.ok(l.x >= 0 && l.text.length * LABEL_CHAR <= l.w + 0.001, `label ${l.text} does not fit its box`);
  }
  for (const s of t.strokes) for (const [x] of s.segs.flatMap((g) => g.pts)) assert.ok(x >= t.x0 - 0.001, `stroke at ${x} < ${t.x0}`);
  for (const m of t.marks) assert.ok(m.x - m.r >= t.x0, `mark at ${m.x} left of the trunk start`);
  // a sub-lane (parallel tasks, label "") gets no label of its own; progress from the plan's tasks
  const g2 = { ...graph, lanes: [...graph.lanes, { index: 4, plan: "a", label: "", blocked_by: [] }],
    nodes: [...graph.nodes, { id: "ta3", col: 4, lane: 4, kind: "task", plan: "a", state: "todo", future: true }],
    edges: [...graph.edges, { from: "ta1", to: "ta3", future: true }] };
  const plans2 = [{ topic: "a", state: "active", tasks: [{ state: "done" }, { state: "todo" }, { state: "todo" }] }, ...plans.slice(1)];
  const t2 = treeLayout(g2, { width: 400, height: 200, plans: plans2, topic: "a" });
  const t2a = t2.labels.filter((l) => l.text.startsWith("A"));
  assert.deepEqual(t2a.map((l) => l.text), ["A 1/3 · THIS PLAN"]);
  assert.equal(t2a[0].y, TOP + LANE - LABEL_H / 2);
}

// the label column: as wide as the longest label, between LABEL_MIN and LABEL_MAX; long names are cut, the suffix first
{
  assert.equal(labelWidth(["MAIN"]), LABEL_MIN);
  assert.equal(labelWidth(["MAIN", "STRIKER-GO-BUNDLE"]), 17 * LABEL_CHAR);
  assert.equal(labelWidth(["MAIN", "X".repeat(80)]), LABEL_MAX);
  assert.equal(fitLabel("REPO-OVERVIEW", "THIS PLAN", 25), "REPO-OVERVIEW · THIS PLAN");
  assert.equal(fitLabel("STRIKER-GO-BUNDLE", "AFTER REPO-OVERVIEW", 25), "STRIKER-GO-BUNDLE");
  assert.equal(fitLabel("A-VERY-LONG-CHANGE-NAME-INDEED", "", 10), "A-VERY-LO…");
  // progress stays with the name before the suffix does; the name alone before it is cut
  assert.equal(fitLabel("LCARS-TOUCH-ROLLOUT", "THIS PLAN", 40, "5/7"), "LCARS-TOUCH-ROLLOUT 5/7 · THIS PLAN");
  assert.equal(fitLabel("LCARS-TOUCH-ROLLOUT", "THIS PLAN", 25, "5/7"), "LCARS-TOUCH-ROLLOUT 5/7");
  assert.equal(fitLabel("LCARS-TOUCH-ROLLOUT", "THIS PLAN", 20, "5/7"), "LCARS-TOUCH-ROLLOUT");
  assert.equal(progressText({ tasks: [{ state: "done" }, { state: "todo" }] }), "1/2");
  assert.equal(progressText({ tasks: [] }), "");
  assert.equal(progressText(undefined), "");
  assert.equal(LABEL_TEXT >= TEXT_MIN, true);
  // labels never overlap, at any lane count: one per lane, LABEL_H ≤ LANE, each inside its own box
  for (const n of [1, 2, 5, 8, 12]) {
    const lanes = [{ index: 0, plan: "" }, ...Array.from({ length: n }, (_, i) => ({ index: i + 1,
      plan: i % 3 ? `c${i}` : `a-rather-long-change-name-${i}`, label: "x", blocked_by: i % 2 ? ["other-change"] : [] }))];
    const nodes = lanes.slice(1).map((l) => ({ id: `n${l.index}`, col: 1, lane: l.index, kind: "task", plan: l.plan, state: "todo", future: true }));
    const t = treeLayout({ cols: 3, now: 0, lanes, nodes, edges: [] }, { width: 600, height: 400, topic: "c1" });
    assert.equal(t.labelW, LABEL_MIN);
    assert.equal(t.x0, t.labelW + LABEL_GAP);
    assert.equal(t.labels.length, n + 1);
    const boxes = t.labels.map((l) => [l.y, l.y + LABEL_H]).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i][0] >= boxes[i - 1][1], `labels overlap at ${n} lanes`);
    for (const l of t.labels) assert.ok(l.text.length * LABEL_CHAR <= l.w + 0.001, `label ${l.text} wider than its box`);
    assert.ok(t.xs.every((x) => x >= t.x0));
  }
  // the NOW tag above the trunk, clear of it
  assert.ok(NOW_H < TOP - 5);
}

// 30 trunk commits and one plan of 8 open tasks after NOW: the gap after NOW keeps room for the tag, the other future
// gaps are at most FUTURE_STEP; commits show as ticks
{
  const nodes = [];
  const edges = [];
  for (let c = 0; c < 30; c++) nodes.push({ id: `c${c}`, col: c, lane: 0, kind: "commit", future: false });
  for (let i = 0; i < 8; i++) nodes.push({ id: `t${i}`, col: 30 + i, lane: 1, kind: "task", plan: "p", state: "todo", future: true });
  nodes.push({ id: "m", col: 38, lane: 0, kind: "merge", plan: "p", future: true });
  const graph = { cols: 39, now: 29, lanes: [{ index: 0, plan: "" }, { index: 1, plan: "p", blocked_by: [] }], nodes, edges };
  const width = 1000;
  const t = treeLayout(graph, { width, height: 104, plans: [{ topic: "p", state: "active" }], topic: "p" });
  assert.ok(t.xs[30] - t.xs[29] >= 44, `gap after NOW ${t.xs[30] - t.xs[29]}`);
  for (let c = 31; c <= 38; c++) assert.ok(t.xs[c] - t.xs[c - 1] <= FUTURE_STEP + 0.001, `future gap into ${c}`);
  // past plan columns keep up to MAX_STEP: 3 past plan columns and 10 future ones in a wide box
  const mixed = columnXs(14, Array.from({ length: 13 }, (_, c) => ({ col: c + 1, lane: 1, kind: "task" })), 2000, 3);
  assert.equal(mixed[2] - mixed[1], MAX_STEP);
  for (let c = 5; c < 14; c++) assert.equal(mixed[c] - mixed[c - 1], FUTURE_STEP);
  // NOW stays between its column and the next
  assert.ok(t.nowX > t.xs[29] && t.nowX < t.xs[30]);
  // the trunk commits are drawn as ticks (short frame strokes across the trunk)
  const ticks = t.strokes.filter((s) => s.color === ROLE.frame && s.width === 1.5).flatMap((s) => s.segs);
  assert.equal(ticks.length, 30);
  // the whole drawing fits the width
  assert.ok(t.xs[38] <= width);
  // many plan columns in a narrow box: every gap shrinks, still in order and inside
  const xs = columnXs(80, Array.from({ length: 80 }, (_, c) => ({ col: c, lane: 1, kind: "task" })), 300);
  assert.ok(xs.every((x, i) => i === 0 || x > xs[i - 1]) && xs[79] <= 300);
}

// lanes below the field are counted, not drawn
{
  const lanes = Array.from({ length: 8 }, (_, i) => ({ index: i, plan: i ? `p${i}` : "", blocked_by: [] }));
  const nodes = lanes.slice(1).map((l) => ({ id: `n${l.index}`, col: 1, lane: l.index, kind: "task", plan: l.plan, state: "todo", future: true }));
  const t = treeLayout({ cols: 2, now: 0, lanes, nodes, edges: [] }, { width: 300, height: 104 });
  // a lane fits while its label does: TOP + i·LANE + LABEL_H/2 ≤ 104 → 30 + 20i + 9 ≤ 104 → lanes 1..3; 4..7 do not
  assert.equal(TOP + 3 * LANE + LABEL_H / 2 <= 104 && TOP + 4 * LANE + LABEL_H / 2 > 104, true);
  assert.equal(t.hidden, 4);
}

// --- terminal addresses (addr.js) ---
{
  const list = [{ address: "t5", state: "live" }, { address: "remote1/t7", state: "live" }, { address: "t9", state: "finished" }];
  assert.equal(terminalState("t5", list), "live");
  assert.equal(terminalState("t7", list, "remote1"), "live"); // Striker's bare address for a remote space
  assert.equal(terminalState("remote1/t7", list), "live");
  assert.equal(terminalState("t9", list), "gone"); // listed as finished
  assert.equal(terminalState("t6", list), "gone"); // this computer listed, t6 not among them
  assert.equal(terminalState("beta/t3", list), "unknown"); // nothing of beta listed: not known gone
  assert.equal(terminalState("t5", []), "unknown");
  assert.equal(terminalState("t5", list, "local"), "live");
  assert.deepEqual(parseAddress("remote1/t7"), { machine: "remote1", id: "t7" });
}

// --- cards open the agent's terminal (addr.js): WORKING and NEEDS YOU, with an agent ---
{
  const agent = { address: "t5" };
  assert.deepEqual(cardBottom("working", agent, "#7 · IMPL · LIVE"), { kind: "terminal", address: "t5", label: "#7 · IMPL · LIVE", alert: false });
  assert.deepEqual(cardBottom("needs_you", agent, "#7 · IMPL · LIVE"), { kind: "terminal", address: "t5", label: "#7 · IMPL · LIVE", alert: true });
  assert.equal(cardBottom("needs_you", undefined, "x"), null);
  assert.equal(cardBottom("done", agent, "x"), null);
  assert.equal(cardBottom("todo", agent, "x"), null);
  // the rule's colour: NEEDS YOU alert, coordinator frame, other terminals working, the tree section
  assert.equal(ruleColor({ kind: "terminal", label: "#7 · IMPL · LIVE", alert: true }), ROLE.alert);
  assert.equal(ruleColor({ kind: "terminal", label: "COORDINATOR · X" }), ROLE.frame);
  assert.equal(ruleColor({ kind: "terminal", label: "#7 · IMPL · LIVE" }), ROLE.working);
  assert.equal(ruleColor({ kind: "repo" }), ROLE.section);
  assert.equal(ruleColor(null), ROLE.section);
}

// --- a space's repo (space.js) ---
{
  const fleet = [
    { name: "alpha", machine: "remote1", path: "/srv/alpha", space: "alpha-space", space_path: "/srv/alpha", coordinators: [] },
    { name: "herdr-mods", machine: null, path: "/Users/p/herdr-mods", space: "herdr-mods", space_path: "/Users/p/herdr-mods",
      coordinators: [{ change: "repo-overview", address: "t4", state: "working", status: {} }] },
  ];
  // a remote space whose terminal sits in the home folder (sudo -i): the fleet entry named like the space wins
  const coex = { id: "remote1/s1", name: "alpha-space", machine: "remote1", folder: "/home/you" };
  assert.deepEqual(repoPathFor(coex, fleet, [], [{ address: "remote1/t2", cwd: "/home/you", labels: {} }]),
    { path: "/srv/alpha", machine: "remote1" });
  // no fleet match, a local lead in the space: its cwd
  const mine = { id: "s2", name: "scratch", machine: null, folder: "/Users/p" };
  assert.deepEqual(repoPathFor(mine, fleet, [{ address: "t7", cwd: "/Users/p/beta", labels: { "striker.lead": "beta" } }], []),
    { path: "/Users/p/beta", machine: null });
  // neither: the space's folder (Review Focus 5)
  assert.deepEqual(repoPathFor(mine, fleet, [], []), { path: "/Users/p", machine: null });
  // Ruling 16: no fleet match, no lead: a local space's first terminal's live cwd, before the folder it was made in
  const madeElsewhere = { id: "s6", name: "work", machine: null, folder: "/home/you/gamma" };
  assert.deepEqual(repoPathFor(madeElsewhere, fleet, [], [{ address: "t2", cwd: null, labels: {} }, { address: "t3", cwd: "/Users/p/herdr-mods", labels: {} }]),
    { path: "/Users/p/herdr-mods", machine: null });
  // a remote space's terminal cwd is home behind sudo -i: skipped, the folder stays
  const remote = { id: "remote1/s7", name: "elsewhere", machine: "remote1", folder: "/srv/x" };
  assert.deepEqual(repoPathFor(remote, fleet, [], [{ address: "remote1/t5", cwd: "/root", labels: {} }]), { path: "/srv/x", machine: "remote1" });
  // no folder either: nothing
  assert.equal(repoPathFor({ id: "s3", name: "x", machine: null, folder: "" }, fleet, [], []), null);
  // Ruling 11: a coordinator's terminal (striker.repo + striker.coordinator) maps its space to the worktree, before a local lead
  const coordSpace = { id: "s4", name: "herdr-mods-repo-overview", machine: null, folder: "/Users/p/herdr-mods-repo-overview" };
  const coordTerms = [
    { address: "t9", cwd: "/Users/p", labels: { "striker.lead": "other" } },
    { address: "t4", cwd: "/Users/p/herdr-mods-repo-overview/lcars", labels: { "striker.repo": "herdr-mods", "striker.coordinator": "repo-overview" } },
  ];
  assert.deepEqual(repoPathFor(coordSpace, fleet, [coordTerms[0]], coordTerms),
    { path: "/Users/p/herdr-mods-repo-overview", machine: null });
  // a remote coordinator behind sudo -i (cwd home): still its space's folder, on the coordinator's machine
  const remoteCoord = { id: "remote1/s5", name: "alpha-omega", machine: "remote1", folder: "/srv/alpha-omega" };
  const fleet2 = [{ ...fleet[0], coordinators: [{ change: "omega", address: "remote1/t3", state: "idle", status: {} }] }];
  assert.deepEqual(repoPathFor(remoteCoord, fleet2, [], [{ address: "remote1/t3", cwd: "/root", labels: { "striker.repo": "alpha", "striker.coordinator": "omega" } }]),
    { path: "/srv/alpha-omega", machine: "remote1" });
  // the space's terminals with their labels: panes of its tabs, matched to terminals() across address forms
  const space = { id: "remote1/s1", machine: "remote1", tabs: [{ id: "remote1/tab1" }] };
  const panes = [{ pane: "p1", tab: "remote1/tab1", terminal: "remote1/t2", cwd: "/home/you" },
    { pane: "p2", tab: "remote1/tab9", terminal: "remote1/t5", cwd: "/x" }, { pane: "p3", tab: "remote1/tab1", terminal: null }];
  const terms = [{ address: "remote1/t2", labels: { "striker.lead": "alpha" } }, { address: "remote1/t5", labels: {} }];
  assert.deepEqual(spaceTerminals(space, panes, terms), [{ address: "remote1/t2", cwd: "/home/you", labels: { "striker.lead": "alpha" } }]);
  // labels as "k=v" strings are read too; a terminal not in terminals() has no labels
  assert.deepEqual(spaceTerminals({ id: "s2", machine: null, tabs: [{ id: "tab2" }] },
    [{ pane: "p", tab: "tab2", terminal: "t7", cwd: "/a" }, { pane: "q", tab: "tab2", terminal: "t8", cwd: "/b" }],
    [{ address: "t7", labels: ["striker.lead=beta"] }]),
  [{ address: "t7", cwd: "/a", labels: { "striker.lead": "beta" } }, { address: "t8", cwd: "/b", labels: {} }]);
  // Review Focus 5: a folder that is not a repo says so; other errors stay errors
  assert.equal(repoNotice("/Users/p is not a git worktree"), "NO REPO FOR THIS SPACE");
  assert.equal(repoNotice("STRIKER SERVE NOT RUNNING"), "REPO UNREADABLE: STRIKER SERVE NOT RUNNING");
  assert.equal(repoNotice(null), "REPO UNREADABLE: NO ANSWER");
  // crew entries: <SPACE> · <STATE WORD>
  assert.equal(crewLabel({ status: "working" }, "alpha-space"), "ALPHA-SPACE · WORKING");
  assert.equal(crewLabel({ status: "blocked" }, "beta"), "BETA · NEEDS YOU");
  assert.equal(crewLabel({ status: "odd" }, "x"), "X · ODD");
  // crew rows from Striker's /crew: <RANK> <NAME>, then <REPO> · <STATE> · <MODEL> · <TOKENS>
  const a = { address: "remote1/t18", status: "working", app: "claude-code", tab_name: "claude", space_name: "alpha-space" };
  const entry = { address: "remote1/t18", name: "PATA", rank: "LCDR", repo: "alpha", model: "Opus 5.5", tokens: 1234567 };
  assert.deepEqual(crewLines(a, entry), ["LCDR PATA", "ALPHA · WORKING · OPUS 5.5 · 1.2M"]);
  assert.deepEqual(crewLines(a, { ...entry, model: "", tokens: 0 }), ["LCDR PATA", "ALPHA · WORKING"]);
  assert.deepEqual(crewLines(a, { ...entry, repo: "", tokens: 812345 }), ["LCDR PATA", "ALPHA-SPACE · WORKING · OPUS 5.5 · 812K"]);
  // no entry: today's two lines
  assert.deepEqual(crewLines(a, null), ["CLAUDE-CODE · CLAUDE", "ALPHA-SPACE · WORKING"]);
  assert.deepEqual(crewLines({ ...a, program: { name: "Claude Code" } }, undefined), ["CLAUDE CODE · CLAUDE", "ALPHA-SPACE · WORKING"]);
  assert.deepEqual([shortTokens(999), shortTokens(1000), shortTokens(812345), shortTokens(1000000), shortTokens(25000000)],
    ["999", "1K", "812K", "1.0M", "25M"]);
  // /crew entries found by address across forms (a bare address on its machine, "local")
  const crew = { agents: [entry, { address: "t3", name: "MARYNA" }] };
  assert.equal(crewEntry(crew, { address: "t18", machine: "remote1" })?.name, "PATA");
  assert.equal(crewEntry(crew, { address: "remote1/t18" })?.name, "PATA");
  assert.equal(crewEntry(crew, { address: "local/t3" })?.name, "MARYNA");
  assert.equal(crewEntry(crew, { address: "t9" }), null);
  assert.equal(crewEntry(null, { address: "t3" }), null);
}

// --- edges between lanes (tree.js crossing) ---
{
  const X = (c) => c * 10, Y = (l) => l * 100;
  // one column: one curve
  assert.deepEqual(crossing({ col: 1, lane: 2 }, { col: 2, lane: 0 }, X, Y), [{ kind: "curve", pts: [[10, 200], [20, 0]] }]);
  // a merge over three columns: along its lane, then the bend in the last gap
  assert.deepEqual(crossing({ col: 29, lane: 2 }, { col: 32, lane: 0 }, X, Y),
    [{ kind: "line", pts: [[290, 200], [310, 200]] }, { kind: "curve", pts: [[310, 200], [320, 0]] }]);
  // a fork over three columns: the bend in the first gap, then along the new lane
  assert.deepEqual(crossing({ col: 3, lane: 0 }, { col: 6, lane: 1 }, X, Y),
    [{ kind: "curve", pts: [[30, 0], [40, 100]] }, { kind: "line", pts: [[40, 100], [60, 100]] }]);
}

// --- Striker's prompt block (prompt.js) ---
{
  const tree = { type: "row", children: [{ id: "side", type: "block", content: { mod: "lcars" } },
    { id: "work-view", type: "stack", children: [{ type: "column", children: [
      { id: "board", type: "block", content: { mod: "lcars", props: { part: "board" } } },
      { id: "striker-prompt", type: "block", content: { terminal: "t12" }, size: { weight: 2 } }] }] }] };
  const before = JSON.stringify(tree);
  const next = withPromptTerminal(tree, "t14");
  const prompt = next.children[1].children[0].children[1];
  assert.deepEqual(prompt, { id: "striker-prompt", type: "block", content: { terminal: "t14" }, size: { weight: 2 } });
  assert.equal(JSON.stringify(tree), before); // the given tree is left alone
  assert.deepEqual(next.children[0], tree.children[0]);
  assert.equal(withPromptTerminal(next, "t14"), null); // already right: nothing to set
  assert.equal(withPromptTerminal({ type: "row", children: [] }, "t14"), null); // no prompt block, no board
  // Herdr dropped the block (its terminal ended): it comes back as the board column's last child
  const dropped = { type: "row", children: [{ id: "striker-board", type: "column", gap: 8, children: [
    { id: "striker-board-view", type: "block", content: { mod: "lcars", props: { part: "board" } } }] }] };
  const back = withPromptTerminal(dropped, "t16");
  assert.equal(back.children[0].children.length, 2);
  assert.deepEqual(back.children[0].children[1], promptBlock("t16"));
  // the block put back is the one in layouts/lcars.json, tall enough for Claude's prompt (300 px)
  const file = JSON.parse(readFileSync(new URL("../layouts/lcars.json", import.meta.url), "utf8"));
  const find = (n) => !n || typeof n !== "object" ? null : n.id === "striker-prompt" ? n
    : Object.values(n).reduce((hit, v) => hit ?? find(v), null);
  const inFile = find(file);
  assert.deepEqual({ ...inFile, content: null }, { ...promptBlock("x"), content: null });
  assert.deepEqual(promptBlock("x").size, { px: 300 });
  assert.equal(back.children[0].gap, 8);
  assert.equal(dropped.children[0].children.length, 1);
  assert.equal(withPromptTerminal(back, "t16"), null);
  assert.equal(withPromptTerminal(tree, ""), null);
  assert.equal(withPromptTerminal(null, "t14"), null);
}

// --- themes (palette.js, themes/) ---
{
  const HEX = /^#[0-9a-f]{6}$/;
  // every theme gives every role as #rrggbb (the Bridge adds an alpha byte), its space colours, and no role the
  // frame does not know
  for (const [name, t] of Object.entries(THEMES)) {
    assert.deepEqual(Object.keys(t.role).sort(), [...ROLES].sort(), `theme ${name}: its roles`);
    for (const [k, v] of Object.entries(t.role)) assert.match(v, HEX, `theme ${name}: role ${k}`);
    assert.ok(Array.isArray(t.spaces) && t.spaces.length > 0 && t.spaces.every((c) => HEX.test(c)), `theme ${name}: spaces`);
    for (const [k, v] of Object.entries(t.herdr ?? {})) assert.match(v, /^#[0-9a-f]{6}([0-9a-f]{2})?$/, `theme ${name}: herdr.${k}`);
  }
  assert.ok(Object.hasOwn(THEMES, DEFAULT_THEME));
  assert.equal(themeName(), DEFAULT_THEME);

  // which theme a window shows: the person's pick, else the one named like the layout, else the default
  assert.equal(themeFor(null, "lcars"), "lcars");
  assert.equal(themeFor(undefined, undefined), DEFAULT_THEME);
  assert.equal(themeFor("nope", "lcars-copy"), DEFAULT_THEME);
  assert.equal(themeFor("constructor", "toString"), DEFAULT_THEME); // no name out of Object.prototype
  assert.equal(themeFor({ name: "lcars" }, 7), DEFAULT_THEME);

  // switching: the live objects follow, and with them everything that asks for a colour while it draws
  const lcarsRole = { ...ROLE };
  THEMES.checktheme = { role: Object.fromEntries(ROLES.map((k, i) => [k, `#0000${10 + i}`])), spaces: ["#111111"] };
  THEMES.half = { role: { alert: "#123456" }, spaces: [] };
  try {
    assert.equal(themeFor("checktheme", "lcars"), "checktheme"); // the pick wins over the layout's
    assert.equal(themeFor(null, "checktheme"), "checktheme"); // a layout named like a theme shows it
    assert.equal(setTheme("checktheme"), true);
    assert.equal(setTheme("checktheme"), false); // already shown: nothing to do
    assert.equal(themeName(), "checktheme");
    const t = THEMES.checktheme.role;
    assert.deepEqual({ ...ROLE }, t);
    assert.deepEqual({ ...STATUS }, { working: t.working, blocked: t.alert, done: t.done, idle: t.idle });
    assert.deepEqual([...SPACE_COLORS], ["#111111"]);
    assert.equal(changeColor({ state: "needs_you" }), t.alert);
    assert.equal(changeColor({ state: "planned" }), null); // an outline has no colour in any theme
    assert.equal(laneColor({ index: 1, plan: "r" }, new Map([["r", "ready"]])), t.done);
    assert.equal(laneColor({ index: 1, plan: "x" }, new Map()), t.neutral);
    assert.equal(laneColor({ index: 0 }, new Map()), t.frame);
    assert.equal(planCard({ state: "working" }).color, t.working);
    assert.equal(ruleColor(null), t.section);
    assert.equal(boardCoords({ coordinators: [{ change: "c", address: "t1", state: "blocked" }] }, new Map())[0].color, t.alert);
    assert.deepEqual(barColors(1, 3), [t.working, t.active, t.track]);
    assert.equal(promptBlock("t1").border.color, t.active);
    assert.equal(promptBlock("t1").background, t.bg);
    assert.equal(alpha(ROLE.ink, 0.2), `${t.ink}33`);
    // the tree's strokes and marks carry the theme's colours, not ones kept from when the file was loaded
    const tree = treeLayout({ cols: 2, now: 1, lanes: [{ index: 0 }], nodes: [], edges: [] }, { width: 400, height: 100 });
    assert.ok(tree.strokes.every((s) => s.color === t.frame));
    // a theme that leaves a role or its space colours out falls back to the default theme's
    assert.equal(setTheme("half"), true);
    assert.equal(ROLE.alert, "#123456");
    assert.equal(ROLE.frame, lcarsRole.frame);
    assert.deepEqual(Object.keys(ROLE).sort(), [...ROLES].sort());
    assert.deepEqual([...SPACE_COLORS], THEMES[DEFAULT_THEME].spaces);
    assert.equal(setTheme("no such theme"), true); // an unknown name: the default
    assert.equal(themeName(), DEFAULT_THEME);
  } finally {
    delete THEMES.checktheme;
    delete THEMES.half;
    setTheme(DEFAULT_THEME);
  }
  assert.deepEqual({ ...ROLE }, lcarsRole);
  assert.equal(alpha("#102030", 1), "#102030");
  assert.equal(alpha("#102030", 0.6), "#10203099");
  assert.equal(alpha("#102030", 0), "#10203000");

  // The LCARS layout file is what the LCARS theme makes of it: change a colour in the theme and
  // `node lcars/theme-layout.mjs lcars` writes it into the file (Herdr draws terminals and panes from the file).
  const file = readFileSync(new URL("../layouts/lcars.json", import.meta.url), "utf8");
  const base = JSON.parse(file);
  assert.equal(layoutText(themeLayout(base, THEMES.lcars)), file);
  // another theme changes every colour the layout names and nothing else: the same blocks, in the same order
  const other = { role: Object.fromEntries(ROLES.map((k, i) => [k, `#00ff${10 + i}`])), spaces: ["#111111"],
    herdr: { ansi1: "#aa0000" }, fonts: { ui: "Other Sans" } };
  const made = themeLayout(base, other);
  assert.equal(JSON.stringify(base), JSON.stringify(JSON.parse(file))); // the base is left alone
  assert.equal(made.colors.accent, other.role.frame);
  assert.equal(made.colors.blocked, other.role.alert);
  assert.equal(made.colors.hover, `${other.role.frame}22`);
  assert.equal(made.colors.ansi1, "#aa0000");
  assert.equal(made.colors.ansi2, base.colors.ansi2); // what the theme does not name stays LCARS's
  assert.equal(made.ui_font, "Other Sans");
  assert.equal(made.font, base.font);
  assert.equal(made.background, other.role.bg);
  assert.deepEqual(Object.keys(made), Object.keys(base));
  assert.deepEqual(Object.keys(made.colors), Object.keys(base.colors));
  // with every colour blanked and the font put back, the two layouts are the same text
  const blank = (n) => JSON.stringify(n, (k, v) => (typeof v === "string" && /^#[0-9a-f]{6,8}$/.test(v) ? "#" : v));
  assert.equal(blank({ ...made, ui_font: base.ui_font }), blank(base));
  const pane = made.children[1].children[1].children[1].children[0].content.pane;
  assert.deepEqual([pane.background, pane.border.color, pane.focus.color], [other.role.bg, other.role.neutral, other.role.active]);
  const prompt = made.children[1].children[1].children[1].children[1].children[1];
  assert.deepEqual([prompt.id, prompt.background, prompt.border.color], ["striker-prompt", other.role.bg, other.role.active]);
  // every colour the layout's `colors` names is one the theme gives: a role, or its own `herdr` entry
  assert.deepEqual(Object.keys(base.colors).filter((k) => typeof herdrColors(THEMES.lcars)[k] !== "string"), []);
}

// --- the OVERVIEW (overview.js) ---
{
  const ov = {
    briefing: { address: "t3", state: "idle", task: "Omega Aufgabe 5", phase: "betrieb", progress: { done: 4, total: 6 },
      note: "", updated: "2026-11-22T08:00:00Z", commits: [] },
    context: { file: "README.md", title: "herdr-mods", lead: "My mods.", links: [] }, // a vision that links no spec
    inventory: {
      capabilities: [{ path: "openspec/specs/retro", requirements: 3 }],
      changes: [
        { name: "repo-overview", state: "in progress", done: 6, total: 7, worktree: null, agent: null, interrupted_at: "7", depends_on: ["lcars-bridge"], branch: "repo-overview" },
        { name: "rohdaten", state: "blocked", done: 0, total: 5, worktree: null, agent: null, interrupted_at: "", depends_on: ["repo-overview"], branch: "rohdaten" },
      ],
      archived: [{ name: "lcars-bridge", date: "2026-11-21" }],
      legacy: [],
    },
    // a coordinator item belongs to its change row; a lead item has no id; a register item may carry a kind
    open_items: [{ source: "lead", title: "Decide A", kind: "entscheidung" }, { source: "coordinator", id: "repo-overview", title: "Go on?" },
      { source: "register", id: "OI-1", title: "Ears", anchor: "OI-1" }],
    warnings: [],
  };
  // rows: Vision, the active changes in order, Register, Capabilities (when the repo has any), Done
  const rows = overviewRows(ov);
  assert.deepEqual(rows.map((r) => r.kind), ["vision", "change", "change", "register", "capabilities", "done"]);
  assert.deepEqual(rows.filter((r) => r.kind === "change").map((r) => r.change.name), ["repo-overview", "rohdaten"]);
  assert.deepEqual(rows[3].items.map((i) => i.title), ["Decide A", "Ears"]);
  assert.deepEqual(rows[4], { kind: "capabilities", key: "capabilities", list: [{ path: "openspec/specs/retro", requirements: 3 }],
    missing: ["openspec/specs/retro"] });
  assert.deepEqual(rows[5].archived.map((a) => a.name), ["lcars-bridge"]);
  const linkedOv = { context: { file: "README.md", links: [{ title: "Retro", path: "retro" }] }, inventory: { capabilities: [{ path: "retro" }, { path: "x" }] } };
  assert.deepEqual(overviewRows(linkedOv).find((r) => r.kind === "capabilities").missing, ["x"]);
  // empty or missing answer parts: still the frame rows, no throw
  assert.deepEqual(overviewRows({}).map((r) => r.kind), ["vision", "register", "done"]);
  // legacy plans (no openspec/): open ones as change rows, merged ones under Done
  const leg = overviewRows({ inventory: { legacy: [{ name: "a", title: "A", state: "active", done: 1, total: 2 },
    { name: "b", title: "B", state: "merged", done: 2, total: 2 }, { name: "c", title: "C", state: "planned", done: 0, total: 3 }] } });
  assert.deepEqual(leg.filter((r) => r.kind === "change").map((r) => `${r.change.name}:${r.change.state}`), ["a:in progress", "c:planned"]);
  assert.ok(leg.every((r) => r.kind !== "change" || r.legacy));
  assert.deepEqual(leg.find((r) => r.kind === "done").archived.map((a) => a.name), ["b"]);

  // a change's card column: needs_you > working > done
  const items = ov.open_items;
  assert.equal(coordCard({ name: "x", state: "needs_you", agent: "t4", done: 1, total: 2 }, items).col, "needs_you");
  assert.equal(coordCard({ name: "repo-overview", state: "in progress", agent: "t4", done: 1, total: 2 }, items).col, "needs_you"); // listed in needs_you
  assert.deepEqual(coordCard({ name: "repo-overview", state: "in progress", agent: "t4" }, items).asks.map((i) => i.title), ["Go on?"]);
  assert.equal(coordCard({ name: "x", state: "in progress", agent: "t4", done: 1, total: 2 }, items).col, "working");
  assert.equal(coordCard({ name: "x", state: "in progress", agent: "t4", done: 2, total: 2 }, items).col, "working");
  assert.equal(coordCard({ name: "x", state: "in progress", agent: null, done: 2, total: 2 }, items).col, "done");
  assert.equal(coordCard({ name: "x", state: "planned", agent: null, done: 0, total: 2 }, items), null);
  // INTERRUPTED: a neutral card in WORKING, never alert unless listed in needs_you
  const intr = coordCard({ name: "x", state: "in progress", agent: null, interrupted_at: "3", done: 2, total: 4 }, items);
  assert.deepEqual([intr.col, intr.kind], ["working", "interrupted"]);
  assert.equal(coordCard({ name: "repo-overview", state: "in progress", agent: null, interrupted_at: "7", done: 6, total: 7 }, items).col, "needs_you");
  assert.equal(changeColor({ state: "in progress", interrupted_at: "3" }), ROLE.neutral);
  assert.equal(changeColor({ state: "needs_you", interrupted_at: "3" }), ROLE.alert);
  assert.equal(changeColor({ state: "in progress", live: true, done: 1, total: 3 }), ROLE.working);
  assert.equal(changeColor({ state: "done" }), ROLE.done);
  assert.equal(changeColor({ state: "blocked" }), ROLE.neutral);
  assert.equal(changeColor({ state: "planned" }), null); // an outline only

  // the colour says what is happening: blue only while someone is on it
  const st = (c) => [changeStatus(c), changeColor(c)];
  // every task ticked, not archived, nobody on it: READY TO ARCHIVE, gold (herdr-mods' repo-overview at 7/7)
  assert.deepEqual(st({ state: "in progress", done: 7, total: 7, agent: null, live: false }), ["ready", ROLE.done]);
  assert.deepEqual(st({ state: "in progress", done: 7, total: 7, agent: null, interrupted_at: "" }), ["ready", ROLE.done]); // no `live`: older serve
  const ready = coordCard({ name: "x", state: "in progress", done: 7, total: 7, agent: null, live: false }, []);
  assert.deepEqual([ready.col, ready.kind], ["done", "ready"]);
  assert.equal(READY_TEXT, "READY TO ARCHIVE");
  // live: coordinator, or Striker's live (task agent, lead): blue, also with everything ticked
  assert.deepEqual(st({ state: "in progress", done: 7, total: 7, agent: "t4" }), ["working", ROLE.working]);
  assert.deepEqual(st({ state: "in progress", done: 0, total: 3, agent: null, live: true }), ["working", ROLE.working]);
  assert.deepEqual(coordCard({ name: "x", state: "in progress", done: 1, total: 3, agent: null, live: true }, []).kind, "live");
  // ticked and open, nobody on it: INTERRUPTED, neutral (striker-go-bundle at 7/8)
  assert.deepEqual(st({ state: "in progress", done: 7, total: 8, agent: null, live: false, interrupted_at: "7.2" }), ["interrupted", ROLE.neutral]);
  assert.deepEqual(st({ state: "in progress", done: 2, total: 4, agent: null, live: false, interrupted_at: "" }), ["interrupted", ROLE.neutral]);
  // no ticks, nobody on it (a worktree only): planned, an outline; blocked and needs_you as before
  assert.deepEqual(st({ state: "in progress", done: 0, total: 4, agent: null, live: false }), ["planned", null]);
  assert.equal(coordCard({ name: "x", state: "in progress", done: 0, total: 4, agent: null, live: false }, []), null);
  assert.deepEqual(st({ state: "blocked", done: 0, total: 4, live: false }), ["blocked", ROLE.neutral]);
  assert.deepEqual(st({ state: "needs_you", done: 7, total: 7, live: false }), ["needs_you", ROLE.alert]);
  // without `live` (older serve): a working task counts, an interrupted one does not
  assert.equal(changeLive({ state: "in progress", tasks: [{ state: "done" }, { state: "working" }] }), true);
  assert.equal(changeLive({ state: "in progress", done: 1, total: 2, tasks: [{ state: "done" }, { state: "interrupted" }] }), false);
  assert.equal(changeLive({ state: "in progress", coordinator: "t9" }), true);

  // PLAN: every task's card by its state, on its row
  const pc = (state) => { const c = planCard({ state }); return [c.col, c.kind, c.color, c.outline]; };
  assert.deepEqual(pc("working"), ["working", "working", ROLE.working, false]);
  assert.deepEqual(pc("needs_you"), ["needs_you", "needs_you", ROLE.alert, false]);
  assert.deepEqual(pc("interrupted"), ["working", "interrupted", ROLE.neutral, false]); // striker-go-bundle 7.2
  assert.deepEqual(pc("todo"), [null, "open", ROLE.neutral, true]); // no card: an open task stays in the list
  assert.deepEqual(pc("done"), ["done", "done", ROLE.done, false]);
  assert.deepEqual(pc(undefined), [null, "open", ROLE.neutral, true]);
  // only WORKING and NEEDS YOU with an agent open a terminal; INTERRUPTED, OPEN and DONE do not
  assert.equal(cardBottom("interrupted", { address: "t5" }, "x"), null);

  // sizes: no text under 14 px, body 16, touch targets 44
  assert.deepEqual([TEXT_MIN, TEXT_BODY, TOUCH], [14, 16, 44]);

  // the interrupted text: the last ticked task before the interrupted one
  const plan = { tasks: [{ id: "1", state: "done", title: "One" }, { id: "2", state: "done", title: "Two" }, { id: "3", state: "interrupted", title: "Three" }] };
  assert.equal(interruptedText({ interrupted_at: "3" }, plan), "INTERRUPTED · LAST DONE 2 TWO");
  assert.equal(interruptedText({ interrupted_at: "3" }, null), "INTERRUPTED AT TASK 3");
  assert.equal(interruptedText({ interrupted_at: "" }, plan), null);
  // ◂ NOW: working, else needs_you, else interrupted, else the first todo
  assert.equal(nowTask(plan.tasks).id, "3");
  assert.equal(nowTask([{ id: "1", state: "todo" }, { id: "2", state: "working" }]).id, "2");
  assert.equal(nowTask([{ id: "1", state: "done" }]), null);
  // "after X" only while blocked: the plan's blocked_by, else depends_on
  assert.equal(afterText({ state: "blocked", depends_on: ["a"] }, { blocked_by: ["b"] }), "AFTER B");
  assert.equal(afterText({ state: "blocked", depends_on: ["a"] }, null), "AFTER A");
  assert.equal(afterText({ state: "in progress", depends_on: ["a"] }, null), null);

  // the briefing line: phase, next step, progress, the lead and its age
  const now = Date.parse("2026-11-22T10:00:00Z");
  assert.equal(briefingLine(ov.briefing, now), "Phase betrieb · Omega Aufgabe 5 · 4/6 · lead t3 standing by · 2 h ago");
  assert.equal(briefingLine({ address: null, commits: [{ subject: "lcars: x" }] }, now), "NO LEAD STATUS · no lead");
  assert.equal(briefingLine({}, now), "NO LEAD STATUS · no lead");
  // open items without id or with a kind
  assert.equal(itemLabel({ source: "lead", title: "Decide A", kind: "entscheidung" }), "LEAD · ENTSCHEIDUNG · Decide A");
  assert.equal(itemLabel({ source: "register", id: "OI-1", title: "Ears" }), "OI-1 · Ears");
  assert.equal(registerSummary(rows[3].items), "OI-1 · 1 LEAD");
  assert.equal(registerSummary([]), "");

  // OVERVIEW is the default on a main checkout: --git-common-dir is <path>/.git (relative ".git" at the top)
  assert.equal(isMainCheckout("/Users/p/herdr-mods", ".git"), true);
  assert.equal(isMainCheckout("/Users/p/herdr-mods/", "/Users/p/herdr-mods/.git"), true);
  assert.equal(isMainCheckout("/Users/p/herdr-mods-x", "/Users/p/herdr-mods/.git"), false); // a linked worktree
  assert.equal(isMainCheckout("/Users/p/x", ""), false);
  assert.equal(defaultMode(true), "overview");
  assert.equal(defaultMode(false), "plan");

  // a change's worktree space: by folder, else named <repo>-<change>, on the same machine
  const spacesList = [{ id: "s1", name: "herdr-mods", folder: "/Users/p/herdr-mods", machine: null },
    { id: "s2", name: "whatever", folder: "/Users/p/herdr-mods-repo-overview", machine: null },
    { id: "o/s3", name: "alpha-retro", folder: "/srv/alpha-retro", machine: "remote1" }];
  assert.equal(changeSpace({ name: "repo-overview", worktree: "/Users/p/herdr-mods-repo-overview/" }, spacesList, "herdr-mods", null).id, "s2");
  assert.equal(changeSpace({ name: "retro", worktree: "/elsewhere" }, spacesList, "alpha", "remote1").id, "o/s3");
  assert.equal(changeSpace({ name: "retro", worktree: "/srv/alpha-retro" }, spacesList, "alpha", null), null); // other machine
  assert.equal(changeSpace({ name: "repo-overview", worktree: null }, spacesList, "herdr-mods", null), null);
  // the repo's name: its fleet entry, else the folder's name
  assert.equal(repoName([{ name: "alpha", machine: "remote1", path: "/srv/alpha", space_path: "/srv/alpha" }], "remote1", "/srv/alpha"), "alpha");
  assert.equal(repoName([], null, "/Users/p/herdr-mods"), "herdr-mods");

  // an open change row's table of contents: proposal/design `##` headings, code fences skipped
  assert.deepEqual(docHeadings("# P\n\n## Why\ntext\n```\n## not\n```\n## What Changes ##\n### sub\n## Impact {#imp}\n"), ["Why", "What Changes", "Impact"]);
  assert.deepEqual(docHeadings(null), []);
  assert.equal(tocText({ parts: [{ label: "proposal", heads: ["Why", "Impact"] }, { label: "design", heads: [] }, { label: "x", heads: ["A"] }] }),
    "proposal: Why · Impact  |  x: A");
  assert.equal(tocText(null), "");
  // Done: newest first, its card says how many and the newest date
  assert.deepEqual(newestFirst([{ name: "a", date: "2026-01-02" }, { name: "b", date: "" }, { name: "c", date: "2026-03-01" }]).map((a) => a.name), ["c", "a", "b"]);
  assert.equal(doneSummary([{ name: "a", date: "2026-01-02" }, { name: "c", date: "2026-03-01" }]), "2 DONE · 2026-03-01");
  assert.equal(doneSummary([]), "");
  // the row open by default: the first change in progress or needing the person
  assert.equal(defaultOpen(rows), "change:repo-overview");
  assert.equal(defaultOpen(overviewRows({})), null);

  // a coordinator item with no matching change row (no id, or an unknown change) stays in Register
  const orphan = overviewRows({ inventory: { changes: [{ name: "a", state: "in progress" }] },
    open_items: [{ source: "coordinator", id: "a", title: "on a" }, { source: "coordinator", id: "gone", title: "lost" },
      { source: "coordinator", title: "no id" }] });
  assert.deepEqual(orphan.find((r) => r.kind === "register").items.map((i) => i.title), ["lost", "no id"]);

  // the TOC line: /doc's headings, else /repo's toc while /doc loads or when it fails
  assert.equal(tocLine({ parts: [{ label: "proposal", heads: ["Why"] }] }, { toc: ["X"] }), "proposal: Why");
  assert.equal(tocLine(null, { toc: ["Why", "Goals"] }), "Why · Goals");
  assert.equal(tocLine({ parts: [{ label: "proposal", heads: [] }] }, { toc: ["Why"] }), "Why");
  assert.equal(tocLine(null, null), "");

  // the tick bar: ticked and next segments in the card's colour family (neutral for INTERRUPTED)
  assert.deepEqual(barColors(2, 4, ROLE.neutral), [ROLE.neutral, ROLE.neutral, ROLE.neutral, ROLE.track]);
  assert.deepEqual(barColors(1, 3), [ROLE.working, ROLE.active, ROLE.track]);
  assert.ok(barColors(2, 4, ROLE.neutral).every((c) => c !== ROLE.working && c !== ROLE.active));

  // first open: OVERVIEW on a main checkout unless the person chose a mode
  assert.equal(firstMode("plan", true, false), "overview");
  assert.equal(firstMode("plan", true, true), "plan");
  assert.equal(firstMode("spec", false, false), "spec");
}

// --- the briefing's NO LEAD STATUS, note and last commits (overview.js) ---
{
  const now = Date.parse("2026-11-22T10:00:00Z");
  // a lead without a status file: NO LEAD STATUS, then the lead
  assert.equal(briefingLine({ address: "t3", state: "working", task: "", phase: "", progress: null, note: "", updated: "", commits: [] }, now),
    "NO LEAD STATUS · lead t3 working");
  assert.equal(briefingLine({ address: null, commits: [{ subject: "x" }] }, now), "NO LEAD STATUS · no lead");
  // the note is part of the briefing
  assert.equal(briefingLine({ address: "t3", state: "idle", task: "T", note: "waiting for CI", updated: "2026-11-22T09:00:00Z" }, now),
    "T · waiting for CI · lead t3 standing by · 1 h ago");
  // the last commits, up to five, newest first
  const cs = ["a", "b", "c", "d", "e", "f"].map((s) => ({ subject: s }));
  assert.equal(commitsLine({ commits: cs }), "Last commits: a · b · c · d · e");
  assert.equal(commitsLine({ commits: [{ subject: "only" }, { subject: "" }] }), "Last commits: only");
  assert.equal(commitsLine({ commits: [] }), "NO COMMITS");
  assert.equal(commitsLine(null), "NO COMMITS");
}

// --- the Striker board's coordinators (board.js) ---
{
  const repo = { name: "alpha", title: "Alpha", coordinators: [
    { change: "omega", address: "remote1/t3", state: "working",
      status: { task: "Task 2.1", needs_you: [{ kind: "frage", text: "Which API?", task: "2.1" }, { text: "" }] } },
    { change: "retro", address: "remote1/t4", state: "idle", status: { error: "keine Statusdatei alpha--retro.json" } },
    { change: "zzz", address: "remote1/t5", state: "blocked", status: {} },
  ] };
  // live state from herdr wins over the polled one
  const live = new Map([["remote1/t4", { status: "working" }]]);
  const cs = boardCoords(repo, live);
  assert.deepEqual(cs.map((c) => c.label), ["COORD OMEGA · NEEDS YOU", "COORD RETRO · WORKING", "COORD ZZZ · NEEDS YOU"]);
  assert.deepEqual(cs.map((c) => c.color), [ROLE.alert, ROLE.working, ROLE.alert]);
  assert.deepEqual(cs[0].needs, [{ kind: "frage", text: "Which API?", task: "2.1" }]);
  assert.equal(cs[0].task, "Task 2.1");
  // a status error: the coordinator is still listed, the error is not an alert
  assert.equal(cs[1].error, "keine Statusdatei alpha--retro.json");
  assert.deepEqual(cs[1].needs, []);
  assert.ok(cs.every((c) => c.color !== ROLE.alert || c.needy));
  // no coordinators, or a missing list: none
  assert.deepEqual(boardCoords({ name: "x" }, new Map()), []);
  // idle without live state: standing by, neutral-ish idle colour
  assert.equal(boardCoords({ coordinators: [{ change: "a", address: "t1", state: "idle", status: null }] }, new Map())[0].label, "COORD A · STANDING BY");
  // a click on the head goes to whoever asks: the lead, else the first asking coordinator, else the lead
  const L = { address: "remote1/t1" };
  assert.equal(asker({ lead: L, leadNeedy: true, coords: cs }), "remote1/t1");
  assert.equal(asker({ lead: L, coords: cs }), "remote1/t3");
  assert.equal(asker({ lead: L, coords: [cs[1]] }), "remote1/t1");
  assert.equal(asker({ lead: null, coords: [] }), null);

  // crew names: the coordinator's line, its worktree folder, the NEXT MOVE lines and the header's small line
  const names = { "remote1/t3": { label: "LT WERF", short: "WERF" } };
  const live2 = new Map([["remote1/t3", { status: "working", cwd: "/srv/alpha-omega" }]]);
  const named = boardCoords(repo, live2, (a) => names[a] ?? null);
  assert.equal(named[0].label, "LT WERF · OMEGA · NEEDS YOU");
  assert.equal(named[0].worktree, "ALPHA-OMEGA");
  assert.equal(named[1].label, "COORD RETRO · STANDING BY"); // no name: as before
  assert.equal(named[1].worktree, null);
  assert.equal(named[0].who, "WERF");
  const data = { name: "LCDR PATA" };
  assert.equal(headLine({ lead: data, leadNeedy: true, word: "WORKING", coords: named }), "LCDR PATA · NEEDS YOU");
  assert.equal(headLine({ lead: data, word: "WORKING", coords: named }), "LT WERF · OMEGA · NEEDS YOU · +1");
  assert.equal(headLine({ lead: data, word: "WORKING", coords: [] }), "LCDR PATA · WORKING");
  assert.equal(headLine({ lead: null, coords: [] }), "NO LEAD");
  assert.equal(headLine({ lead: { name: null }, leadNeedy: true }), "LEAD · NEEDS YOU");
  assert.equal(headLine({ lead: { name: null }, coords: [cs[2]] }), "COORD ZZZ · NEEDS YOU");
}

// --- tree lanes and marks for the OpenSpec states (Ruling 6) ---
{
  const states = new Map([["a", "in progress"], ["b", "needs_you"], ["c", "done"], ["d", "planned"], ["e", "blocked"], ["f", "active"], ["g", "merged"]]);
  const lc = (plan) => laneColor({ index: 1, plan }, states);
  assert.deepEqual(["a", "b", "c", "d", "e", "f", "g"].map(lc),
    [ROLE.working, ROLE.alert, ROLE.done, ROLE.neutral, ROLE.neutral, ROLE.working, ROLE.done]);
  // a change's own lane carries its label (Striker sets it on the first lane of every plan)
  const graph = { cols: 3, now: 1, lanes: [{ index: 0, plan: "" }, { index: 1, plan: "a", label: "a", blocked_by: [] }],
    nodes: [{ id: "t1", col: 1, lane: 1, kind: "task", plan: "a", state: "done", future: false },
      { id: "t2", col: 2, lane: 1, kind: "task", plan: "a", state: "interrupted", future: true }], edges: [] };
  const t = treeLayout(graph, { width: 300, height: 104, plans: [{ topic: "a", state: "in progress" }] });
  const m = t.marks.find((k) => k.x === t.xs[2]);
  assert.equal(m.ring, ROLE.neutral); // interrupted: neutral, a solid ring, not alert
  assert.ok(!m.dash);
  // an interrupted change (in progress, an interrupted task or interrupted_at): a neutral lane, not a working one
  assert.equal(laneState({ state: "in progress", tasks: [{ state: "done" }, { state: "interrupted" }] }), "interrupted");
  assert.equal(laneState({ state: "in progress", interrupted_at: "3", tasks: [] }), "interrupted");
  assert.equal(laneState({ state: "in progress", tasks: [{ state: "working" }] }), "in progress");
  assert.equal(laneState({ state: "needs_you", interrupted_at: "3" }), "needs_you");
  assert.equal(laneColor({ index: 1, plan: "i" }, new Map([["i", "interrupted"]])), ROLE.neutral);
  const ti = treeLayout(graph, { width: 300, height: 104, plans: [{ topic: "a", state: "in progress", tasks: graph.nodes }] });
  assert.ok(ti.strokes.every((s) => s.color !== ROLE.working)); // no blue lane for it
  // the OVERVIEW's rule for an OpenSpec lane: blue only while live, gold when every task is ticked, else neutral
  const done2 = [{ state: "done" }, { state: "done" }];
  assert.equal(laneState({ state: "in progress", live: false, tasks: done2 }), "ready");
  assert.equal(laneColor({ index: 1, plan: "r" }, new Map([["r", "ready"]])), ROLE.done);
  assert.equal(laneState({ state: "in progress", live: true, tasks: done2 }), "in progress");
  assert.equal(laneState({ state: "in progress", live: false, tasks: [{ state: "done" }, { state: "todo" }] }), "interrupted");
  assert.equal(laneState({ state: "in progress", live: false, tasks: [{ state: "todo" }] }), "planned");
  assert.equal(laneState({ state: "in progress", coordinator: "t9", tasks: [{ state: "todo" }] }), "in progress");
  assert.equal(laneState({ state: "done", tasks: done2 }), "done");
  // legacy plans keep their own states
  assert.equal(laneState({ state: "active", legacy: true, tasks: [] }), "active");
  assert.equal(laneState({ state: "planned", legacy: true, tasks: [{ state: "done" }] }), "planned");
  const tr = treeLayout(graph, { width: 300, height: 104, plans: [{ topic: "a", state: "in progress", live: false, tasks: done2 }] });
  assert.ok(tr.strokes.some((s) => s.color === ROLE.done) && tr.strokes.every((s) => s.color !== ROLE.working));
}

// --- Striker by his label striker.self ---
{
  assert.equal(strikerSelf([{ address: "t13", labels: {} }, { address: "t16", labels: { "striker.self": "1", "striker.lead": "herdr-mods" } }]), "t16");
  assert.equal(strikerSelf([{ address: "t16", labels: ["striker.self=1"] }]), "t16");
  assert.equal(strikerSelf([{ address: "t13" }]), null);
  assert.equal(strikerSelf(null), null);
}

// --- the stardate is the local clock as one number ---
{
  assert.equal(stardate(new Date(2026, 10, 24, 15, 30, 42).getTime()), "20261124.153042");
  assert.equal(stardate(new Date(2026, 0, 2, 3, 4, 5).getTime()), "20260102.030405");
  assert.equal(stardate(new Date(2026, 11, 31, 23, 59, 59).getTime()), "20261231.235959");
}

// --- the Bridge's navigation model (nav.js) ---
{
  // paths
  assert.equal(joinPath("/srv/alpha/openspec/changes/x", "../y/design.md"), "/srv/alpha/openspec/changes/y/design.md");
  assert.equal(joinPath("/srv/alpha", "./a/./b.md"), "/srv/alpha/a/b.md");
  assert.equal(joinPath("C:\\r\\docs", "..\\a.md"), "C:\\r\\a.md");
  assert.equal(joinPath("C:\\r\\docs", "/abs.md"), "/abs.md");
  assert.equal(joinPath("openspec/changes/c", "../../specs/room/spec.md"), "openspec/specs/room/spec.md");
  assert.equal(joinPath("", "docs/x.md"), "docs/x.md");
  assert.equal(dirname("/srv/alpha/a/b.md"), "/srv/alpha/a");
  assert.equal(dirname("C:\\r\\docs\\a.md"), "C:\\r\\docs");
  assert.equal(dirname("README.md"), "");
  assert.equal(normPath(".\\openspec\\specs\\room\\spec.md#purpose"), "openspec/specs/room/spec.md");

  // placeFor
  const ch = (name, archived) => (archived ? { kind: "change", name, archived } : { kind: "change", name });
  assert.deepEqual(placeFor("openspec/changes/c/plan.md"), { mode: "plan", ctx: ch("c"), file: "openspec/changes/c/plan.md" });
  assert.deepEqual(placeFor("openspec/changes/c/tasks.md"), { mode: "plan", ctx: ch("c"), file: null });
  assert.deepEqual(placeFor("openspec/changes/c/design.md"), { mode: "spec", ctx: ch("c"), file: "openspec/changes/c/design.md" });
  assert.deepEqual(placeFor("./openspec/changes/c/specs/room/spec.md"),
    { mode: "spec", ctx: ch("c"), file: "openspec/changes/c/specs/room/spec.md" });
  assert.deepEqual(placeFor("openspec\\specs\\bridge\\nav\\spec.md"), { mode: "spec", ctx: { kind: "capability", path: "bridge/nav" }, file: null });
  assert.deepEqual(placeFor("README.md", "README.md"), { mode: "spec", ctx: { kind: "vision" }, file: null });
  assert.deepEqual(placeFor("docs/VISION.md", "docs/VISION.md"), { mode: "spec", ctx: { kind: "vision" }, file: null });
  assert.deepEqual(placeFor("docs/x.md", "README.md"), { mode: "spec", ctx: { kind: "file", file: "docs/x.md" }, file: "docs/x.md" });
  assert.deepEqual(placeFor("openspec/changes/archive/2026-11-20-b/design.md"),
    { mode: "spec", ctx: ch("b", "2026-11-20"), file: "openspec/changes/archive/2026-11-20-b/design.md" });
  assert.deepEqual(placeFor("openspec/changes/archive/2026-11-20-b/plan.md"),
    { mode: "plan", ctx: ch("b", "2026-11-20"), file: "openspec/changes/archive/2026-11-20-b/plan.md" });
  assert.equal(placeFor(null), null);
  assert.equal(placeFor(""), null);
  assert.equal(placeFor("https://e.com/x.md"), null);
  assert.ok(sameCtx(ch("c"), ch("c")) && !sameCtx(ch("c"), ch("c", "2026-11-20")) && sameCtx(null, null) && !sameCtx(null, ch("c")));

  // an /overview answer
  const ov = {
    context: { file: "README.md", title: "R", links: [{ title: "Room", path: "room" }, { title: "Gone", path: "gone" }] },
    inventory: {
      capabilities: [{ path: "room" }, { path: "heating" }, { path: "bridge/nav" }],
      changes: [{ name: "sat", capabilities: ["heating", "room"] }, { name: "host", capabilities: [] }],
      archived: [{ name: "old", date: "2026-10-01", capabilities: ["room"] }, { name: "new", date: "2026-11-20", capabilities: ["room"] }],
    },
  };

  // contextFiles, firstFile
  assert.deepEqual(contextFiles({ kind: "vision" }, ov), [{ label: "VISION", file: "README.md" }]);
  assert.deepEqual(contextFiles({ kind: "vision" }, {}), []);
  assert.deepEqual(contextFiles({ kind: "capability", path: "bridge/nav" }, ov), [{ label: "BRIDGE/NAV", file: "openspec/specs/bridge/nav/spec.md" }]);
  assert.deepEqual(contextFiles(ch("sat"), ov), [
    { label: "PROPOSAL", file: "openspec/changes/sat/proposal.md" },
    { label: "DESIGN", file: "openspec/changes/sat/design.md" },
    { label: "DELTA · HEATING", file: "openspec/changes/sat/specs/heating/spec.md", cap: "heating" },
    { label: "DELTA · ROOM", file: "openspec/changes/sat/specs/room/spec.md", cap: "room" },
  ]);
  // /repo's plan: no design, its own capabilities
  assert.deepEqual(contextFiles(ch("sat"), ov, { spec: "", capabilities: ["x"] }).map((f) => f.label), ["PROPOSAL", "DELTA · X"]);
  assert.deepEqual(contextFiles(ch("new", "2026-11-20"), ov).map((f) => f.file), [
    "openspec/changes/archive/2026-11-20-new/proposal.md", "openspec/changes/archive/2026-11-20-new/design.md",
    "openspec/changes/archive/2026-11-20-new/specs/room/spec.md"]);
  assert.deepEqual(changeCaps(ch("old", "2026-10-01"), ov), ["room"]);
  assert.deepEqual(contextFiles({ kind: "file", file: "docs/x.md" }, ov), [{ label: "X.MD", file: "docs/x.md" }]);
  assert.deepEqual(contextFiles(null, ov), []);
  assert.equal(firstFile(ch("sat"), ov), "openspec/changes/sat/design.md");
  assert.equal(firstFile(ch("sat"), ov, { spec: "" }), "openspec/changes/sat/proposal.md");
  assert.equal(firstFile({ kind: "vision" }, ov), "README.md");

  // CHANGED BY, NOT IN VISION
  assert.deepEqual(changedBy("room", ov), { open: ["sat"], archived: [{ name: "new", date: "2026-11-20" }, { name: "old", date: "2026-10-01" }] });
  assert.deepEqual(changedBy("bridge/nav", ov), { open: [], archived: [] });
  assert.deepEqual(visionSpecs(ov), { linked: [{ title: "Room", path: "room" }], missing: ["heating", "bridge/nav"] });
  assert.deepEqual(visionSpecs({}), { linked: [], missing: [] });

  // crumbs
  const OV = { mode: "overview", ctx: null, file: null };
  assert.deepEqual(crumbs(OV, "alpha"), [{ text: "ALPHA", to: OV }]);
  assert.deepEqual(crumbs({ mode: "spec", ctx: ch("sat"), file: null }, "alpha", "Design"),
    [{ text: "ALPHA", to: OV }, { text: "SAT", to: { mode: "spec", ctx: ch("sat"), file: null } }, { text: "DESIGN", to: null }]);
  assert.deepEqual(crumbs({ mode: "plan", ctx: ch("sat"), file: null }, "alpha").map((c) => c.text), ["ALPHA", "SAT", "PLAN"]);
  assert.deepEqual(crumbs({ mode: "plan", ctx: null, file: null }, "alpha"), [{ text: "ALPHA", to: OV }, { text: "PICK A CHANGE", to: null }]);
  assert.deepEqual(crumbs({ mode: "spec", ctx: { kind: "capability", path: "room" }, file: null }, "alpha"),
    [{ text: "ALPHA", to: OV }, { text: "ROOM", to: null }]);
  assert.deepEqual(crumbs({ mode: "spec", ctx: ch("b", "2026-11-20"), file: null }, "o", "proposal")[1].text, "B · 2026-11-20");

  // switchMode
  assert.deepEqual(switchMode({ mode: "spec", ctx: ch("sat"), file: "x" }, "plan"), { mode: "plan", ctx: ch("sat"), file: null });
  assert.deepEqual(switchMode({ mode: "plan", ctx: ch("sat"), file: null }, "spec"), { mode: "spec", ctx: ch("sat"), file: null });
  assert.deepEqual(switchMode({ mode: "spec", ctx: { kind: "capability", path: "room" }, file: null }, "plan"), { mode: "plan", ctx: null, file: null });
  assert.deepEqual(switchMode({ mode: "plan", ctx: null, file: null }, "spec"), { mode: "spec", ctx: { kind: "vision" }, file: null });
  assert.deepEqual(switchMode({ mode: "spec", ctx: { kind: "vision" }, file: null }, "overview"), OV);
  assert.deepEqual(switchMode(null, "spec"), { mode: "spec", ctx: { kind: "vision" }, file: null });

  // linkTarget
  assert.deepEqual(linkTarget("openspec/changes/sat/design.md", "../../specs/room/spec.md#purpose"),
    { mode: "spec", ctx: { kind: "capability", path: "room" }, file: null });
  assert.deepEqual(linkTarget("openspec/changes/sat/design.md", "plan.md"), { mode: "plan", ctx: ch("sat"), file: "openspec/changes/sat/plan.md" });
  assert.deepEqual(linkTarget("README.md", "./openspec/specs/room/spec.md"), { mode: "spec", ctx: { kind: "capability", path: "room" }, file: null });
  assert.deepEqual(linkTarget("docs/VISION.md", "../README.md", "README.md"), { mode: "spec", ctx: { kind: "vision" }, file: null });
  assert.deepEqual(linkTarget("README.md", "https://example.com"), { outside: "https://example.com" });
  assert.deepEqual(linkTarget("README.md", "mailto:x@y"), { outside: "mailto:x@y" });
  assert.equal(linkTarget("README.md", "#purpose"), null);
  assert.equal(linkTarget("README.md", ""), null);
  // only a web page or a mail leaves for the system's opener: no file, no program's own scheme
  assert.deepEqual(linkTarget("README.md", "HTTPS://example.com/?a=1&b=2"), { outside: "HTTPS://example.com/?a=1&b=2" });
  for (const href of ["file:///C:/Windows/System32/calc.exe", "file://server/share/x.md", "vscode://file/x", "javascript:alert(1)", "ms-settings:"]) {
    assert.equal(linkTarget("README.md", href), null, href);
  }
  // a repo file that is no Markdown is not a place (the Bridge reads only Markdown) and is not opened either
  for (const href of ["lcars/bridge.js", "LICENSE", "./scripts/run.bat", "docs/", "../striker"]) {
    assert.equal(linkTarget("README.md", href), null, href);
  }
  assert.deepEqual(linkTarget("README.md", "docs/Notes.MD"), { mode: "spec", ctx: { kind: "file", file: "docs/Notes.MD" }, file: "docs/Notes.MD" });

  // repoRelative: a needs_you entry's `spec` as an agent wrote it, against its repo's folder
  assert.equal(repoRelative("openspec/changes/c/design.md", "/srv/alpha"), "openspec/changes/c/design.md");
  assert.equal(repoRelative("./docs/x.md", "/srv/alpha"), "docs/x.md");
  assert.equal(repoRelative("/srv/alpha/openspec/changes/c/design.md", "/srv/alpha"), "openspec/changes/c/design.md");
  assert.equal(repoRelative("/srv/alpha/openspec/changes/c/design.md", "/srv/alpha/"), "openspec/changes/c/design.md");
  assert.equal(repoRelative("C:\\r\\Striker\\docs\\x.md", "c:/r/striker"), "docs/x.md");
  assert.equal(repoRelative("/srv/alpha-other/docs/x.md", "/srv/alpha"), null); // a folder that only starts alike
  assert.equal(repoRelative("/srv/Alpha/docs/x.md", "/srv/alpha"), null); // case counts off Windows
  assert.equal(repoRelative("/etc/passwd.md", "/srv/alpha"), null);
  assert.equal(repoRelative("/srv/alpha/docs/x.md", ""), null); // no repo folder known
  assert.equal(repoRelative("../outside/x.md", "/srv/alpha"), null);
  assert.equal(repoRelative("docs/../../x.md", "/srv/alpha"), null);
  assert.equal(repoRelative("lcars/bridge.js", "/srv/alpha"), null);
  assert.equal(repoRelative("https://e.com/x.md", "/srv/alpha"), null);
  assert.equal(repoRelative("", "/srv/alpha"), null);
  assert.equal(repoRelative(null, "/srv/alpha"), null);

  // a legacy plan (docs/superpowers) has no change folder: its spec alone, its own plan file
  const legacy = { legacy: true, spec: "docs/superpowers/specs/2026-01-01-x-design.md", plan: "docs/superpowers/plans/2026-01-01-x.md" };
  assert.deepEqual(contextFiles(ch("x"), ov, legacy), [{ label: "SPEC", file: "docs/superpowers/specs/2026-01-01-x-design.md" }]);
  assert.deepEqual(contextFiles(ch("x"), ov, { legacy: true, spec: "" }), []);
  assert.equal(firstFile(ch("x"), ov, legacy), "docs/superpowers/specs/2026-01-01-x-design.md");
  assert.equal(planFile(ch("x"), legacy), "docs/superpowers/plans/2026-01-01-x.md");
  assert.equal(planFile(ch("x"), { legacy: true, plan: "" }), null);
  assert.equal(planFile(ch("sat"), { spec: "openspec/changes/sat/design.md" }), "openspec/changes/sat/plan.md");
  assert.equal(planFile(ch("new", "2026-11-20")), "openspec/changes/archive/2026-11-20-new/plan.md");
  assert.equal(planFile({ kind: "capability", path: "room" }), null);

  // CHANGED BY from /repo's plans: every archived change, not only the newest /overview lists
  const plans = [
    { topic: "sat", archived: "", capabilities: ["heating", "room"] },
    { topic: "host", archived: "", capabilities: [] },
    { topic: "ancient", archived: "2025-01-05", capabilities: ["room"] },
    { topic: "new", archived: "2026-11-20", capabilities: ["room"] },
    { topic: "undated", archived: "unknown", capabilities: ["room"] },
    { topic: "oldplan", legacy: true, capabilities: ["room"] },
  ];
  // newest first; an archive folder without a date has none to sort by and comes last
  assert.deepEqual(changedBy("room", ov, plans), { open: ["sat"],
    archived: [{ name: "new", date: "2026-11-20" }, { name: "ancient", date: "2025-01-05" }, { name: "undated", date: "unknown" }] });
  assert.deepEqual(changedBy("room", { inventory: { changes: [], archived: [{ name: "u", date: "unknown", capabilities: ["room"] },
    { name: "d", date: "2026-01-02", capabilities: ["room"] }, { name: "n", capabilities: ["room"] }] } }).archived.map((a) => a.name), ["d", "u", "n"]);
  assert.deepEqual(changedBy("heating", ov, plans), { open: ["sat"], archived: [] });
  assert.deepEqual(changedBy("room", ov, null), changedBy("room", ov)); // /repo not answered yet: /overview's list
  assert.ok(isArchiveDate("2026-11-20") && !isArchiveDate("unknown") && !isArchiveDate("") && !isArchiveDate(null));

  // a vision from a striker serve older than the mod has no `links`: nothing is known to be missing
  assert.deepEqual(visionSpecs({ context: { file: "README.md" }, inventory: ov.inventory }), { linked: [], missing: [] });
  // no vision at all: every capability is missing from it
  assert.deepEqual(visionSpecs({ context: null, inventory: ov.inventory }).missing, ["room", "heating", "bridge/nav"]);
  assert.deepEqual(visionSpecs({ context: { file: "README.md", links: [] }, inventory: ov.inventory }).missing, ["room", "heating", "bridge/nav"]);
}

// --- a task's steps (overview.js taskSteps) ---
{
  const md = (body) => taskSteps(body).map((s) => [s.done, s.md]);
  assert.deepEqual(md("- [x] one\n- [ ] two\n  more\n- [X] three"), [[true, "- [x] one"], [false, "- [ ] two\n  more"], [true, "- [X] three"]]);
  assert.deepEqual(md("Files: a.js\n\n1. first\n   on two lines\n2. second\n\nafter"), [[null, "1. first\n   on two lines"], [null, "2. second"]]);
  // what a code block at the margin holds is text, not steps; the list goes on after it
  assert.deepEqual(md("1. real\n\n```\n1. Install\n2. Run\n- [ ] not a step\n```\n\n2. also real"), [[null, "1. real"], [null, "2. also real"]]);
  assert.deepEqual(md("~~~~md\n1. quoted\n~~~\nstill inside\n~~~~\n1. after"), [[null, "1. after"]]);
  // an indented code block belongs to its step
  assert.deepEqual(md("1. step\n   ```\n   1. inside\n   ```"), [[null, "1. step\n   ```\n   1. inside\n   ```"]]);
  assert.deepEqual(md(""), []);
  assert.deepEqual(md(null), []);
}

// --- what the review of the mod found (change review-and-themes, task 8) ---

// blocks.js: a deletion that cuts a block's end or start changes that block; its old version comes in before it
{
  const all = (d) => d.map((b) => `${b.kind}:${b.md}`);
  let d = diffBlocks("a1\na2\na3\n\nnext\n", "a1\na2\n\nnext\n", [{ old_start: 3, old_lines: 1, new_start: 2, new_lines: 0 }]);
  assert.deepEqual(all(d), ["removed:a1\na2\na3", "added:a1\na2", "same:next"]);
  d = diffBlocks("a1\na2\na3\n\nnext\n", "a2\na3\n\nnext\n", [{ old_start: 1, old_lines: 1, new_start: 0, new_lines: 0 }]);
  assert.deepEqual(all(d), ["removed:a1\na2\na3", "added:a2\na3", "same:next"]);
  // the last item of a list, with a block before it
  d = diffBlocks("intro\n\n- a\n- b\n- c\n\nend\n", "intro\n\n- a\n- b\n\nend\n", [{ old_start: 5, old_lines: 1, new_start: 4, new_lines: 0 }]);
  assert.deepEqual(all(d), ["same:intro", "removed:- a\n- b\n- c", "added:- a\n- b", "same:end"]);
  // a line dropped from the middle of a block (the change splits it) was marked before and still is
  d = diffBlocks("a1\na2\na3\n", "a1\na3\n", [{ old_start: 2, old_lines: 1, new_start: 1, new_lines: 0 }]);
  assert.deepEqual(all(d), ["removed:a1\na2\na3", "added:a1\na3"]);
}

// overview.js: code fences by mark and length, at any indentation; a task's progress from its ticks
{
  assert.deepEqual(docHeadings("````md\n```js\n## not\n```\n````\n## Real\n"), ["Real"]);
  assert.deepEqual(docHeadings("```js\n## not\n``` text after the fence closes nothing\n## still not\n```\n## Real"), ["Real"]);
  assert.deepEqual(docHeadings("- step\n    ```sh\n## inside an indented block\n    ```\n## Real"), ["Real"]);
  const inBlock = fences();
  assert.deepEqual(["a", "~~~", "```", "~~~", "b", "```x``` inline", "c"].map((l) => inBlock(l)), [false, true, true, true, false, false, false]);
  const md = (body) => taskSteps(body).map((s) => [s.done, s.md]);
  assert.deepEqual(md("- [ ] one\n\n```sh\n- [ ] quoted\n``` not the end\n- [x] still quoted\n```\n\n- [x] two"), [[false, "- [ ] one"], [true, "- [x] two"]]);
  assert.deepEqual(stepProgress({ body: "- [x] a\n- [x] b\n- [ ] c", steps_done: 0, steps_total: 1 }), { done: 2, total: 3 });
  assert.deepEqual(stepProgress({ body: "1. a\n2. b", steps_done: 0, steps_total: 1 }), { done: 0, total: 1 });
  assert.deepEqual(stepProgress({ steps_done: 2, steps_total: 5 }), { done: 2, total: 5 });
  assert.deepEqual(stepProgress(null), { done: 0, total: 0 });
  // an archive folder without a date ("unknown") sorts last and gives no date
  const arch = [{ name: "a", date: "unknown" }, { name: "b", date: "2026-11-20" }];
  assert.deepEqual(newestFirst(arch).map((a) => a.name), ["b", "a"]);
  assert.equal(doneSummary(arch), "2 DONE · 2026-11-20");
  assert.equal(doneSummary([{ name: "a", date: "unknown" }]), "1 DONE");
}

// nav.js: a path that starts with a backslash is absolute; the worktree top a folder lies in
{
  assert.equal(repoRelative("\\docs\\x.md", "/srv/alpha"), null);
  assert.equal(repoRelative("docs\\x.md", "/srv/alpha"), "docs/x.md");
  assert.equal(topOf("/srv/alpha/docs", ["/srv/alpha", "/srv"]), "/srv/alpha");
  assert.equal(topOf("/srv/alpha", ["/srv/alpha"]), "/srv/alpha");
  assert.equal(topOf("/srv/alpha-other/x", ["/srv/alpha"]), "/srv/alpha-other/x"); // a folder that only starts alike
  assert.equal(topOf("C:\\Users\\X\\Repo\\docs", ["c:/users/x/repo"]), "c:/users/x/repo"); // a drive: no case
  assert.equal(topOf("/srv/Alpha/docs", ["/srv/alpha"]), "/srv/Alpha/docs"); // elsewhere case counts
  assert.equal(topOf("/srv/alpha/sub/inner/x", ["/srv/alpha", "/srv/alpha/sub/inner"]), "/srv/alpha/sub/inner"); // the deepest
  assert.equal(topOf("/x", []), "/x");
  assert.equal(topOf("/x", null), "/x");
}

// space.js: an ended terminal is not Striker; a local space is not a remote repo of its name; rows without a pane
{
  const ended = { address: "t12", state: "exited", labels: { "striker.self": "1" } };
  const runs = { address: "t16", labels: { "striker.self": "1" } };
  assert.equal(strikerSelf([ended, runs]), "t16");
  assert.equal(strikerSelf([ended]), null);
  assert.equal(strikerSelf([{ address: "t3", labels: { "striker.self": "1" } }, runs], ["t16"]), "t16"); // the one that runs an agent
  assert.equal(strikerSelf([{ address: "t3", labels: { "striker.self": "1" } }, runs], []), "t3");
  const fleet = [{ name: "alpha", machine: "remote1", path: "/srv/alpha", space: "alpha", space_path: "/srv/alpha", coordinators: [] }];
  assert.deepEqual(repoPathFor({ name: "alpha", machine: null, folder: "C:/src/alpha" }, fleet, [], []), { path: "C:/src/alpha", machine: null });
  assert.deepEqual(repoPathFor({ name: "alpha", machine: "r1", folder: "/home/x" }, fleet, [], []), { path: "/srv/alpha", machine: "remote1" });
  // and the other way round: a clone on another machine is not this computer's repo of that name
  const here = { name: "beta", machine: null, path: "/Users/p/beta", space: "beta", space_path: "/Users/p/beta", coordinators: [] };
  const clone = { name: "beta", machine: "r1", folder: "/home/x/beta" };
  assert.deepEqual(repoPathFor(clone, [here], [], []), { path: "/home/x/beta", machine: "r1" });
  // with an entry of another machine behind the local one, that is the one (hc's name for the machine may differ)
  const there = { ...here, machine: "remote1", path: "/srv/beta", space_path: "/srv/beta" };
  assert.deepEqual(repoPathFor(clone, [here, there], [], []), { path: "/srv/beta", machine: "remote1" });
  assert.deepEqual(repoPathFor({ name: "beta", machine: null, folder: "/x" }, [there, here], [], []), { path: "/Users/p/beta", machine: null });
  assert.deepEqual(crewLines({ status: "working", program: { name: "Claude Code" } }, null), ["CLAUDE CODE", "WORKING"]);
  // without a space the label is the state alone, no " · " in front of it
  assert.equal(crewLabel({ status: "idle" }, ""), "STANDING BY");
  assert.equal(crewLabel({ status: "idle" }, null), "STANDING BY");
  assert.equal(crewLabel({ status: "idle" }, "alpha"), "ALPHA · STANDING BY");
}

// tree.js: parallel tasks on a lane beside the change's own are not joined where no edge joins them; of two plans
// with one name the unarchived one stands for it; a finished change's commits keep their colour
{
  const y = (lane) => TOP + lane * LANE;
  const along = (t, lane) => t.strokes.flatMap((s) => s.segs).filter((s) => s.kind === "line" && s.pts[0][1] === y(lane) && s.pts[1][1] === y(lane));
  const lanes = [{ index: 0 }, { index: 1, plan: "p", label: "P" }, { index: 2, plan: "p", label: "" }];
  const nodes = [{ id: "t1", col: 1, lane: 1, kind: "task", state: "done" }, { id: "t2", col: 3, lane: 1, kind: "task", state: "done" },
    { id: "t3", col: 1, lane: 2, kind: "task", state: "todo" }, { id: "t6", col: 3, lane: 2, kind: "task", state: "todo" }];
  const t = treeLayout({ cols: 4, now: 3, lanes, nodes, edges: [] }, { width: 600, height: 200, plans: [{ topic: "p", state: "in progress" }] });
  assert.equal(along(t, 1).length, 1);
  assert.equal(along(t, 2).length, 0);

  const plans = [{ topic: "x", state: "in progress", live: true, tasks: [{ state: "todo" }, { state: "todo" }] },
    { topic: "x", state: "done", archived: "2026-10-01", tasks: [{ state: "done" }] }];
  const lanes2 = [{ index: 0 }, { index: 1, plan: "x", label: "X" }, { index: 2, plan: "x", label: "X" }];
  const nodes2 = [{ id: "c:1", col: 1, lane: 1, kind: "commit", state: "done", plan: "x" },
    { id: "t:x:1", col: 6, lane: 2, kind: "task", state: "todo", future: true }, { id: "t:x:2", col: 7, lane: 2, kind: "task", state: "todo", future: true }];
  for (const order of [plans, [...plans].reverse()]) {
    const t2 = treeLayout({ cols: 8, now: 4, lanes: lanes2, nodes: nodes2, edges: [] }, { width: 900, height: 200, plans: order });
    const now = t2.labels.find((l) => l.y === y(2) - LABEL_H / 2);
    assert.equal(now?.text, "X 0/2");
    assert.equal(now?.color, ROLE.working);
    assert.equal(t2.marks.find((m) => m.y === y(1))?.fill, ROLE.done); // the archived change's commit on its own lane
  }
}

// --- what the second review found (change review-and-themes, task 9) ---

// tree.js: an archived change and a new one of the same name each keep their own lane's label and merge
{
  const y = (lane) => TOP + lane * LANE;
  const plans = [{ topic: "x", state: "in progress", live: true, tasks: [{ state: "todo" }, { state: "todo" }] },
    { topic: "x", state: "done", archived: "2026-10-01", tasks: [{ state: "done" }, { state: "done" }, { state: "done" }] },
    { topic: "x", state: "done", archived: "2025-01-01", tasks: [{ state: "done" }] }];
  const lanes = [{ index: 0 }, { index: 1, plan: "x", label: "X" }, { index: 2, plan: "x", label: "X" }];
  const nodes = [{ id: "c:1", col: 2, lane: 1, kind: "commit", state: "done", plan: "x" },
    { id: "m:old", col: 3, lane: 0, kind: "merge", plan: "x" },
    { id: "t:x:1", col: 6, lane: 2, kind: "task", state: "todo", future: true },
    { id: "m:new", col: 8, lane: 0, kind: "merge", plan: "x", future: true }];
  for (const order of [plans, [...plans].reverse()]) {
    const t = treeLayout({ cols: 9, now: 4, lanes, nodes, edges: [] }, { width: 1200, height: 200, plans: order, topic: "x" });
    const label = (lane) => t.labels.find((l) => l.y === y(lane) - LABEL_H / 2);
    // the past lane: the archived change's own count (the newest archive), gold, and not the plan worked on here
    assert.equal(label(1)?.text, "X 3/3");
    assert.equal(label(1)?.color, ROLE.done);
    assert.equal(label(2)?.text, "X 0/2 · THIS PLAN");
    assert.equal(label(2)?.color, ROLE.working);
    const merge = (id) => t.marks.find((m) => m.x === t.xs[nodes.find((n) => n.id === id).col] && m.y === y(0));
    assert.equal(merge("m:old")?.fill, ROLE.done); // the merge that happened: the archived change's
    assert.equal(merge("m:new")?.ring, ROLE.working); // the merge to come: the new change's, not the past's gold
  }
  // one plan of a name: nothing changes for it, also on a lane that is all commits
  const one = treeLayout({ cols: 9, now: 8, lanes: [{ index: 0 }, { index: 1, plan: "y", label: "Y" }],
    nodes: [{ id: "c:9", col: 6, lane: 1, kind: "commit", state: "done", plan: "y" }], edges: [] },
  { width: 1200, height: 200, plans: [{ topic: "y", state: "done", archived: "2026-01-01", tasks: [{ state: "done" }] }], topic: "y" });
  assert.equal(one.labels.find((l) => l.y === y(1) - LABEL_H / 2)?.text, "Y 1/1 · THIS PLAN");
  // two archived changes of a name and no open one: the newest archive stands for the name, its past lane too
  const two = [{ topic: "x", state: "done", archived: "2026-10-01", tasks: [{ state: "done" }, { state: "done" }, { state: "done" }] },
    { topic: "x", state: "done", archived: "2025-01-01", tasks: [{ state: "done" }] }];
  for (const order of [two, [...two].reverse()]) {
    const t = treeLayout({ cols: 5, now: 4, lanes: [{ index: 0 }, { index: 1, plan: "x", label: "X" }],
      nodes: [{ id: "c:1", col: 2, lane: 1, kind: "commit", state: "done", plan: "x" }, { id: "m:x", col: 3, lane: 0, kind: "merge", plan: "x" }], edges: [] },
    { width: 1200, height: 200, plans: order, topic: null });
    assert.equal(t.labels.find((l) => l.y === y(1) - LABEL_H / 2)?.text, "X 3/3");
  }
}

// overview.js: a code block that opens right after another closed is a block of its own, at its own indentation
{
  const md = (body) => taskSteps(body).map((s) => [s.done, s.md]);
  assert.deepEqual(md("- [ ] one\n  ```\n  a\n  ```\n```\n- [ ] quoted\n```\n- [x] two"),
    [[false, "- [ ] one\n  ```\n  a\n  ```"], [true, "- [x] two"]]);
  // and the other way round: a block at the margin, then one under the step that follows it
  assert.deepEqual(md("```\nx\n```\n- [ ] one\n  ```\n  a\n  ```\n  ~~~\n  b\n  ~~~"), [[false, "- [ ] one\n  ```\n  a\n  ```\n  ~~~\n  b\n  ~~~"]]);
  const f = fences();
  assert.deepEqual(["a", "```", "x", "```", "~~~", "y", "~~~", "b"].map((l) => [f(l), f.opens]),
    [[false, false], [true, true], [true, false], [true, false], [true, true], [true, false], [true, false], [false, false]]);
}

// blocks.js: a block is changed when its limits changed, whatever kind of hunk did it
{
  const all = (d) => d.map((b) => `${b.kind}:${b.md}`);
  // a hunk with new lines that cuts a block's end off: the new lines are another block's
  let d = diffBlocks("p1\np2\n\nnext\n", "p1\n\nnew para\n\nnext\n", [{ old_start: 2, old_lines: 1, new_start: 2, new_lines: 2 }]);
  assert.deepEqual(all(d), ["removed:p1\np2", "added:p1", "added:new para", "same:next"]);
  // the same at a block's start
  d = diffBlocks("prev\n\nb1\nb2\n", "prev\n\nNEW\n\nb2\n", [{ old_start: 3, old_lines: 1, new_start: 3, new_lines: 2 }]);
  assert.deepEqual(all(d), ["same:prev", "removed:b1\nb2", "added:NEW", "added:b2"]);
  // a blank line put into a paragraph makes two of it
  d = diffBlocks("p0\np1\n", "p0\n\np1\n", [{ old_start: 1, old_lines: 0, new_start: 2, new_lines: 1 }]);
  assert.deepEqual(all(d), ["removed:p0\np1", "added:p0", "added:p1"]);
  // and the blank line between two paragraphs taken out makes one of them
  d = diffBlocks("p0\n\np1\n\nend\n", "p0\np1\n\nend\n", [{ old_start: 2, old_lines: 1, new_start: 1, new_lines: 0 }]);
  assert.deepEqual(all(d), ["removed:p0", "removed:p1", "added:p0\np1", "same:end"]);
  // a deletion that cuts a block's end off and takes the next block with it: that block stays after it
  d = diffBlocks("p0\np1\n\np2\n", "p0\n", [{ old_start: 2, old_lines: 3, new_start: 1, new_lines: 0 }]);
  assert.deepEqual(all(d), ["removed:p0\np1", "added:p0", "removed:p2"]);
  d = diffBlocks("p0\np1\n\np2\n\nend\n", "p0\n\nX\n\nend\n", [{ old_start: 2, old_lines: 3, new_start: 2, new_lines: 2 }]);
  assert.deepEqual(all(d), ["removed:p0\np1", "added:p0", "removed:p2", "added:X", "same:end"]);
  // hunks that do not fit the texts (an answer put together from two reads) mark more, never less
  d = diffBlocks("one\n\ntwo\n", "one\n\nTWO\n\nthree\n", [{ old_start: 5, old_lines: 0, new_start: 5, new_lines: 1 }]);
  assert.deepEqual(all(d), ["same:one", "removed:two", "added:TWO", "added:three"]);

  // Random small documents against a line diff of their own: what reads as unchanged is exactly what was there
  // before and still is, every other old block is struck once, and the working text's blocks all stand in order.
  const hunksOf = (a, b) => { // the lines' longest common part, as git -U0 numbers what lies between
    const n = a.length, m = b.length;
    const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = [];
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[i] === b[j]) { i++; j++; continue; }
      const i0 = i, j0 = j;
      while (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1]) && !(j < m && a[i] === b[j])) i++;
      while (j < m && !(i < n && a[i] === b[j])) j++;
      out.push({ old_start: i > i0 ? i0 + 1 : i0, old_lines: i - i0, new_start: j > j0 ? j0 + 1 : j0, new_lines: j - j0 });
    }
    return out;
  };
  const merges = (x, y, z) => { // is z made of x and y, each in its own order?
    if (x.length + y.length !== z.length) return false;
    let used = new Set([0]); // how many of x the first i of z can have taken
    for (let i = 0; i < z.length; i++) {
      const next = new Set();
      for (const u of used) { if (x[u] === z[i]) next.add(u + 1); if (y[i - u] === z[i]) next.add(u); }
      used = next;
    }
    return used.has(x.length);
  };
  let seed = 20261202;
  const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % k; };
  const words = ["", "", "a", "b", "c d", "- x", "- y", "1. z", "# H", "## I", "```", "~~~"];
  const doc = () => Array.from({ length: rnd(9) }, () => words[rnd(words.length)]);
  let mixed = 0; // rounds with unchanged and struck blocks side by side: the case the rules are for
  for (let round = 0; round < 800; round++) {
    const a = doc();
    const b = rnd(4) ? a.flatMap((l) => (rnd(5) === 0 ? [] : rnd(6) === 0 ? [l, words[rnd(words.length)]] : rnd(8) === 0 ? [words[rnd(words.length)]] : [l])) : doc();
    const base = a.join("\n"), text = b.join("\n");
    const hunks = hunksOf(a, b);
    const got = diffBlocks(base, text, hunks);
    const where = `base ${JSON.stringify(base)} text ${JSON.stringify(text)}`;
    // the hunks are a diff of the two: the base with them applied is the text
    const built = [];
    let o = 1;
    for (const h of hunks) {
      for (const stop = h.old_lines ? h.old_start : h.old_start + 1; o < stop; o++) built.push(a[o - 1]);
      const from = h.new_lines ? h.new_start - 1 : h.new_start;
      built.push(...b.slice(from, from + h.new_lines));
      o += h.old_lines;
    }
    for (; o <= a.length; o++) built.push(a[o - 1]);
    assert.deepEqual(built, b, where);
    if (hunks.length && got.some((x) => x.kind === "same") && got.some((x) => x.kind === "removed")) mixed++;
    assert.deepEqual(got.filter((x) => x.kind !== "removed").map((x) => x.md), splitBlocks(text), where);
    if (!hunks.length) { assert.ok(got.every((x) => x.kind === "same"), where); continue; }
    // the base's blocks are the unchanged ones and the struck ones, each kind in its order, and no other
    const struck = got.filter((x) => x.kind === "removed").map((x) => x.md);
    const kept = got.filter((x) => x.kind === "same").map((x) => x.md);
    assert.ok(merges(kept, struck, splitBlocks(base)), `kept ${JSON.stringify(kept)} struck ${JSON.stringify(struck)}: ${where}`);
    // a block that reads as unchanged holds no line the diff added
    const added = new Set(hunks.flatMap((h) => Array.from({ length: h.new_lines }, (_, q) => h.new_start + q)));
    for (const x of got) if (x.kind === "same") for (let q = 0; q < x.md.split("\n").length; q++) assert.ok(!added.has(x.line + q), where);
  }
  assert.ok(mixed > 150, `only ${mixed} of 800 rounds had unchanged and struck blocks together`);
}

console.log("ok");
