// Runs lcars/bridge.js as it is under node, against stand-ins for the host ("herdr", sim/herdr.mjs) and for gpui
// (sim/gpui.mjs), and checks what bridge.check.mjs cannot: what the Bridge's poll and its actions do when the shown
// place changes, when git names a folder differently than the space does, and when two copies of the mod (each
// part of the frame runs its own) look at the same place.
// Run: node lcars/bridge.sim.mjs → prints "ok". Needs node 22.15 or newer (module.registerHooks).
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { readFileSync } from "node:fs";

if (typeof nodeModule.registerHooks !== "function") {
  console.error("bridge.sim.mjs needs node 22.15 or newer (module.registerHooks)");
  process.exit(1);
}
const HERE = new URL("./", import.meta.url);
nodeModule.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "herdr") return { url: new URL("sim/herdr.mjs", HERE).href, shortCircuit: true };
    if (specifier === "gpui-kit" || specifier === "gpui-base") return { url: new URL("sim/gpui.mjs", HERE).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { S } = await import(new URL("sim/herdr.mjs", HERE).href);
const { texts } = await import(new URL("sim/gpui.mjs", HERE).href);
const LAYOUT = JSON.parse(readFileSync(new URL("../layouts/lcars.json", HERE), "utf8"));
const BOTTOM_MOD = { mod: "lcars", props: { part: "bridge-bottom" } };
let copies = 0;
// a copy of the mod with its own module state, over the one host state
const load = () => import(new URL(`bridge.js?copy=${++copies}`, HERE).href);

let T = 1.7e12;
Date.now = () => T;
// what git and striker serve know: a folder's top, a top's common dir, the tops that are repos
const TOPS = new Map(), COMMON = new Map(), REPOS = new Set();
let fetches = [];
let statusAnswer = null; // what striker serve does with an ask for /status (a scenario sets it)
let override = null; // (url) → a body striker serve answers instead, or null (a scenario sets it)
const find = (node, id) => {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const c of Array.isArray(node.children) ? node.children : []) { const hit = find(c, id); if (hit) return hit; }
  return null;
};
globalThis.fetch = async (url) => {
  fetches.push(new URL(url));
  const u = new URL(url);
  if (u.pathname === "/status") return statusAnswer();
  const path = u.searchParams.get("path");
  const body = override?.(u) ?? (!REPOS.has(path) ? { error: `${path} is not a git worktree` }
    : u.pathname === "/space" ? { topic: null, branch: "main", plan: null, spec_headings: [], coordinator: null, warnings: [] }
    : u.pathname === "/repo" ? { view: { plans: [] }, graph: { cols: 1, now: 0, lanes: [], nodes: [], edges: [] } }
    : u.pathname === "/overview" ? { briefing: {}, context: null, inventory: { changes: [], archived: [], capabilities: [], legacy: [] }, open_items: [], warnings: [] }
    : { text: "# T\n", base: "# T\n", hunks: [] });
  return { ok: true, status: 200, json: async () => body };
};
function fresh() {
  S.spaces = []; S.panes = []; S.terminals = []; S.agents = []; S.shared = new Map(); S.runs = []; S.execs = []; S.sets = [];
  S.layout = JSON.parse(JSON.stringify(LAYOUT));
  TOPS.clear(); COMMON.clear(); REPOS.clear(); fetches = []; override = null;
  S.exec = async (_cmd, args, opts) => {
    const none = { code: 128, stdout: "", stderr: "fatal: not a git repository" };
    if (args.includes("--show-toplevel")) {
      const t = TOPS.get(opts.cwd);
      if (t === "throw") throw new Error("timed out");
      return t === undefined ? none : { code: 0, stdout: `${t}\n`, stderr: "" };
    }
    if (args.includes("--git-common-dir")) {
      const m = COMMON.get(opts.cwd);
      return m === undefined ? none : { code: 0, stdout: `${m}\n`, stderr: "" };
    }
    return { code: 1, stdout: "", stderr: "" };
  };
  S.onRun = (name, args) => {
    if (name === "space.select") for (const s of S.spaces) s.active = s.id === args.id;
    if (name === "layout.set") S.layout = JSON.parse(JSON.stringify(args.layout));
    if (name === "layout.select") { const st = find(S.layout, args.stack); if (st) st.active = args.child; }
  };
}
// a space on this computer, outside the fleet: its place comes from its first terminal's folder
const space = (id, name, cwd, active) => {
  S.spaces.push({ id, name, folder: cwd, machine: null, branch: null, active, tabs: [{ id: `${id}-tab` }] });
  S.panes.push({ pane: `${id}-pane`, tab: `${id}-tab`, terminal: `t-${id}`, cwd });
};
// a worktree: git names its top as it is, `common` is what --git-common-dir prints there (".git": a main checkout)
const repo = (top, common) => { TOPS.set(top, top); COMMON.set(top, common); REPOS.add(top); };
const sh = (k) => S.shared.get(k) ?? null;
const git = (word, cwd = null) => S.execs.filter(([, args, opts]) => args.includes(word) && (cwd === null || opts.cwd === cwd)).length;
const asked = (path, where = null) => fetches.filter((u) => u.pathname === path && (where === null || u.searchParams.get("path") === where)).length;
const ticks = async (B, k) => { for (let i = 0; i < k; i++) { T += B.TICK; await B.pollBridge(); } };
const MINUTE = 30; // ticks
const select = (id) => S.onRun("space.select", { id });

// The scenarios, each run by its name alone with `node lcars/bridge.sim.mjs <name>`.
const scenarios = [];
const scenario = (name, fn) => scenarios.push([name, fn]);

// --- a space without a repo costs nothing per tick -------------------------------------------------
scenario("no-repo", async () => {
  fresh();
  const B = await load();
  space("s1", "scratch", "/home/p", true);
  B.showBridge("overview");
  await ticks(B, MINUTE);
  // git says once per half minute that there is no top, and is not asked what kind of checkout no repo is
  assert.equal(git("--git-common-dir"), 0);
  assert.ok(git("--show-toplevel") <= 3, `--show-toplevel ${git("--show-toplevel")} times in a minute`);
  // "is not a git worktree" is an answer: /repo keeps its minute, as for a repo
  assert.ok(asked("/repo") <= 2, `/repo asked ${asked("/repo")} times in a minute`);
  assert.equal(sh(B.SPACE_KEY)?.error, "/home/p is not a git worktree");
  assert.equal(sh("bridge.poll_error"), null);

  fresh();
  const C = await load();
  repo("/repo", ".git");
  space("s1", "repo", "/repo", true);
  C.showBridge("overview");
  await ticks(C, MINUTE);
  assert.deepEqual([git("--git-common-dir"), git("--show-toplevel"), asked("/repo")], [1, 1, 1]);
  assert.equal(sh(C.BRIDGE_KEY), "overview");
});

// --- arriving at another place: what belongs to the old one goes, whatever git can say about the new --------
scenario("arrive", async () => { for (const to of ["/home/p", "/other"]) {
  fresh();
  const B = await load();
  repo("/repo", ".git"); repo("/other", ".git");
  space("s1", "repo", "/repo", true);
  space("s2", "next", to, false);
  B.showBridge("plan");
  await ticks(B, 2);
  B.pickChange("x");
  B.setBottom({ kind: "terminal", address: "t9", label: "COORDINATOR · X" });
  assert.deepEqual(find(S.layout, "bridge-bottom")?.content, { terminal: "t9" });
  select("s2");
  await ticks(B, 3);
  assert.deepEqual(sh(B.BOTTOM_KEY), { kind: "repo" }, `to ${to}: the bottom field kept the other place's terminal`);
  assert.deepEqual(find(S.layout, "bridge-bottom")?.content, BOTTOM_MOD);
  assert.equal(sh(B.PICK_KEY), null, `to ${to}: the pick of the other place stayed`);
} });

// The mode of the new place waits for git's word on the checkout, and only the mode: asked once, then again after
// half a minute, not with every tick. A mode the person chose there meanwhile stays.
scenario("mode-waits", async () => { for (const choose of [false, true]) {
  fresh();
  const B = await load();
  repo("/repo", ".git");
  TOPS.set("/wt", "/wt"); REPOS.add("/wt"); // a worktree whose common dir git cannot name yet
  space("s1", "repo", "/repo", true);
  space("s2", "repo-x", "/wt", false);
  B.showBridge("overview");
  await ticks(B, 2);
  B.setBottom({ kind: "terminal", address: "t9", label: "X" });
  select("s2");
  await ticks(B, 5);
  assert.deepEqual(sh(B.BOTTOM_KEY), { kind: "repo" });
  assert.equal(sh(B.BRIDGE_KEY), "overview"); // nothing decided on a guess
  assert.equal(git("--git-common-dir", "/wt"), 1);
  assert.equal(asked("/space", "/wt") > 0, true); // the place is shown meanwhile
  if (choose) B.showBridge("spec");
  COMMON.set("/wt", "/repo/.git");
  await ticks(B, 16);
  assert.equal(git("--git-common-dir", "/wt"), 2);
  assert.equal(sh(B.BRIDGE_KEY), choose ? "spec" : "plan"); // a linked worktree's default is PLAN
} });

// --- a jump into a space keeps its document, however the space spells its folder ------------------------
const SPELLINGS = [["the top as git spells it", "/wt", "/wt"], ["a terminal in a subfolder", "/wt/docs", "/wt"],
  ["a Windows path", "C:\\Users\\p\\repo-x", "C:/Users/p/repo-x"], ["a slash at the end", "/wt/", "/wt"],
  ["a worktree inside the other checkout", "/repo/.wt/x", "/repo/.wt/x"]];
const PLACE = { mode: "spec", ctx: { kind: "change", name: "x" }, file: "openspec/changes/x/proposal.md" };
scenario("jump", async () => { for (const [label, cwd, top] of SPELLINGS) {
  for (const from of ["a PLAN ▸ in the Bridge", "an entry on the board"]) {
    fresh();
    const B = await load();
    repo("/repo", ".git");
    TOPS.set(cwd, top); repo(top, "/repo/.git");
    space("s1", "repo", "/repo", true);
    space("s2", "repo-x", cwd, false);
    const what = `${from}, ${label}`;
    if (from.startsWith("a PLAN")) {
      B.showBridge("overview");
      await ticks(B, 2);
      assert.equal(B.openPlace("s2", PLACE), true, what);
    } else {
      await ticks(B, 2); // the Bridge is hidden: the board shows
      assert.equal(B.openSpec("s2", PLACE.file), true, what);
    }
    await ticks(B, 2);
    assert.equal(sh(B.BRIDGE_KEY), "spec", what); // not the linked worktree's default, PLAN
    assert.deepEqual([sh(B.PICK_KEY)?.ctx, sh(B.PICK_KEY)?.file], [PLACE.ctx, PLACE.file], what);
    assert.equal(sh(B.JUMP_KEY), null, what);
    assert.equal(sh(B.SPACE_KEY)?.cwd, top, what);
    // the pick counts for the place the poll is in: the document asked for is the one the jump named
    assert.ok(fetches.some((u) => u.pathname === "/doc" && u.searchParams.get("path") === top && u.searchParams.get("file") === PLACE.file), what);
  }
} });

// --- the same folder, named anew by git, is the same place ---------------------------------------------
scenario("named-anew", async () => {
  fresh();
  const B = await load();
  repo("/repo", ".git");
  TOPS.set("/repo/docs", "throw"); // git times out for the subfolder
  space("s1", "repo", "/repo/docs", true);
  B.showBridge("spec");
  await ticks(B, 2);
  B.pickChange("x");
  await ticks(B, 2);
  assert.equal(sh(B.PICK_KEY)?.ctx?.name, "x");
  TOPS.set("/repo/docs", "/repo");
  await ticks(B, 16); // past the half minute after which git is asked again
  assert.equal(sh(B.SPACE_KEY)?.cwd, "/repo");
  assert.equal(sh(B.PICK_KEY)?.ctx?.name, "x", "the pick went when git named the folder's top");
  assert.equal(sh(B.BRIDGE_KEY), "plan");
});

// a `cd docs` in the space's terminal is no other place, and costs one question to git and none to striker serve
scenario("cd", async () => {
  fresh();
  const B = await load();
  repo("/repo", ".git");
  TOPS.set("/repo/docs", "/repo");
  space("s1", "repo", "/repo", true);
  B.showBridge("plan");
  await ticks(B, 2);
  B.pickChange("x");
  B.setBottom({ kind: "terminal", address: "t9", label: "X" });
  await ticks(B, 2);
  const before = [asked("/repo"), git("--show-toplevel")];
  S.panes[0].cwd = "/repo/docs";
  await ticks(B, 3);
  assert.equal(sh(B.PICK_KEY)?.ctx?.name, "x");
  assert.equal(sh(B.BRIDGE_KEY), "plan");
  assert.equal(sh(B.BOTTOM_KEY)?.kind, "terminal");
  assert.deepEqual([asked("/repo"), git("--show-toplevel")], [before[0], before[1] + 1]);
  assert.equal(sh(B.SPACE_KEY)?.cwd, "/repo");
});

// --- every copy of the mod sees the same place -------------------------------------------------------
scenario("copies", async () => { for (const [label, cwd, top] of SPELLINGS.slice(0, 3)) {
  fresh();
  const view = await load(), bottom = await load(), tabs = await load();
  TOPS.set(cwd, top); repo(top, ".git");
  space("s1", "repo", cwd, true);
  view.showBridge("overview");
  await ticks(view, 3); // only the Bridge's own copy polls
  const drawn = texts(bottom.bridgeBottom(0, { w: 0, h: 0 }));
  assert.ok(!drawn.some((t) => t.includes("SCANNING")), `${label}: the bottom field's copy does not find the place's answer: ${JSON.stringify(drawn)}`);
  assert.deepEqual(drawn, texts(view.bridgeBottom(0, { w: 0, h: 0 })), label);
  // a pick made in the tab bar's copy is a pick for the place the poll is in
  tabs.pickChange("x");
  await ticks(view, 2);
  assert.equal(sh(view.PICK_KEY)?.ctx?.name, "x", label);
  assert.equal(sh(view.BRIDGE_KEY), "plan", label);
  assert.equal(sh(view.SPACE_KEY)?.cwd, top, label);
} });

// --- a read of /repo that failed is asked again soon; only "no repo here" keeps its minute --------------------
scenario("repo-error", async () => {
  fresh();
  const B = await load();
  repo("/repo", ".git");
  space("s1", "repo", "/repo", true);
  let fails = 1; // git through hc timed out once; the next read is fine
  override = (u) => (u.pathname === "/repo" && fails-- > 0 ? { error: "exec --on remote1 --cwd /repo git: timed out after 30s" } : null);
  B.showBridge("overview");
  await ticks(B, 1);
  assert.match(sh(B.REPO_KEY)?.error ?? "", /timed out/);
  await ticks(B, Math.ceil(10000 / B.TICK) + 1); // the space's ten seconds, not the repo's minute
  assert.equal(asked("/repo"), 2);
  assert.equal(sh(B.REPO_KEY)?.error, null);
  assert.ok(sh(B.REPO_KEY)?.data);
});

// --- a worktree inside another checkout that git is silent about at first is arrived at once git names it -------
scenario("nested-silent", async () => {
  fresh();
  const B = await load();
  repo("/repo", ".git");
  repo("/repo/.wt/x", "/repo/.git");
  TOPS.set("/repo/.wt/x", "throw"); // git times out there for now
  space("s1", "repo", "/repo", true);
  space("s2", "repo-x", "/repo/.wt/x", false);
  B.showBridge("overview");
  await ticks(B, 2);
  B.setBottom({ kind: "terminal", address: "t9", label: "COORDINATOR · Y" }); // a terminal of /repo's plan
  select("s2");
  await ticks(B, 3); // git silent: shown as the checkout the folder lies in, nothing decided
  TOPS.set("/repo/.wt/x", "/repo/.wt/x");
  await ticks(B, 16); // past the half minute after which git is asked again
  assert.equal(sh(B.SPACE_KEY)?.cwd, "/repo/.wt/x");
  assert.deepEqual(find(S.layout, "bridge-bottom")?.content, BOTTOM_MOD, "the bottom field kept the other place's terminal");
  assert.equal(sh(B.BRIDGE_KEY), "plan", "the mode never became the linked worktree's default");
});

// --- a board entry with an absolute path, in a worktree git was not asked about yet ---------------------------
scenario("board-absolute", async () => {
  fresh();
  const view = await load(), board = await load(); // the Bridge's copy polls; the board's copy takes the click
  repo("/repo", ".git");
  repo("/repo/.wt/x", "/repo/.git");
  space("s1", "repo", "/repo", true);
  space("s2", "repo-x", "/repo/.wt/x", false);
  view.showBridge("overview"); // git named /repo, and not yet the worktree inside it
  await ticks(view, 2);
  view.showBridge(null);
  await ticks(view, 1);
  assert.equal(board.openSpec("s2", "/repo/.wt/x/openspec/changes/x/design.md"), true);
  await ticks(view, 3);
  assert.deepEqual(sh(view.PICK_KEY)?.ctx, { kind: "change", name: "x" });
  assert.ok(fetches.some((u) => u.pathname === "/doc" && u.searchParams.get("path") === "/repo/.wt/x"
    && u.searchParams.get("file") === "openspec/changes/x/design.md"));

  // a path git then shows to lie outside the space's repo: the board's own way (the terminal) is taken
  fresh();
  const view2 = await load(), board2 = await load();
  repo("/repo", ".git");
  repo("/repo/.wt/x", "/repo/.git");
  space("s1", "repo", "/repo", true);
  space("s2", "repo-x", "/repo/.wt/x", false);
  view2.showBridge("overview");
  await ticks(view2, 2);
  view2.showBridge(null);
  let fell = false;
  assert.equal(board2.openSpec("s2", "/repo/README.md", () => { fell = true; }), true);
  for (let i = 0; i < 5 && !fell; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(fell, true);
  assert.equal(sh(view2.PICK_KEY), null);
});

// --- Striker's fleet (striker.js): what the sidebar and the board say about the scan ----------------------
scenario("fleet", async () => {
  fresh();
  const St = await import(new URL(`striker.js?copy=${++copies}`, HERE).href);
  // striker serve is not running when the app comes up: after the first ask that is known, and it is not "scanning"
  statusAnswer = async () => { throw new Error("connection refused"); };
  assert.equal(St.fleetCounts(), null);
  await St.pollFleet();
  assert.deepEqual(St.fleetCounts(), { need: 0, working: 0, repos: 0, stale: true });
  assert.equal(sh(St.FLEET_KEY)?.error, "STRIKER SERVE NOT RUNNING");

  // it runs: the counts, and a fleet that does not change is written once however often it is asked
  const answer = () => ({ ok: true, status: 200, json: async () => ({ updated: new Date(T).toISOString(),
    repos: [{ name: "alpha", machine: null, path: "/repo", lead: null, status: null, coordinators: [] }] }) });
  statusAnswer = async () => answer();
  S.sets = [];
  for (let i = 0; i < 4; i++) { T += St.POLL; await St.pollFleet(); }
  assert.equal(S.sets.filter((k) => k === St.FLEET_KEY).length, 1);
  assert.deepEqual(St.fleetCounts(), { need: 0, working: 0, repos: 1, stale: false });

  // An hour later the board is opened. What is kept is an hour old: until the ask the board starts has answered it
  // says SCANNING, not that old time with STALE.
  T += 3600e3;
  let arrive = null;
  statusAnswer = () => new Promise((resolve) => { arrive = () => resolve(answer()); });
  const scan = () => texts(St.board(T)).filter((t) => t.startsWith("SCAN"));
  St.showBoard(true);
  assert.deepEqual(scan(), ["SCANNING"]);
  arrive();
  for (let i = 0; i < 5 && sh(St.FLEET_KEY)?.pending; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(scan().length, 1);
  assert.match(scan()[0], /^SCAN \S+$/); // the scan's time, and neither SCANNING nor STALE behind it

  // the ask the board started fails: the old counts with STALE, not SCANNING for good
  T += 3600e3;
  St.showBoard(false);
  statusAnswer = async () => { throw new Error("connection refused"); };
  St.showBoard(true);
  for (let i = 0; i < 5 && sh(St.FLEET_KEY)?.pending; i++) await new Promise((r) => setTimeout(r, 0));
  assert.match(scan()[0], /^SCAN \S+ · STALE$/);
  assert.equal(St.fleetCounts()?.stale, true);

  // the ask the board started gets no answer at all (striker serve takes the connection and says nothing):
  // SCANNING for half a minute, then what is kept, with STALE
  T += 3600e3;
  St.showBoard(false);
  statusAnswer = () => new Promise(() => {});
  St.showBoard(true);
  assert.equal(scan()[0], "SCANNING"); // (the failed scan before is still named under it)
  T += 31000;
  assert.match(scan()[0], /^SCAN \S+ · STALE$/);
});

const only = process.argv[2] ?? null;
if (only && !scenarios.some(([name]) => name === only)) {
  console.error(`no scenario ${only}; there are: ${scenarios.map(([name]) => name).join(", ")}`);
  process.exit(1);
}
for (const [name, fn] of scenarios) if (!only || only === name) await fn();
console.log("ok");
