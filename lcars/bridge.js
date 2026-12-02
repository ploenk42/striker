// The Bridge for the LCARS frame: one view per space (= worktree), and the one way through a repo's documents
// (nav.js: a place is { mode, ctx, file }). OVERVIEW mode (the default on a main checkout) shows the repo: Vision,
// its changes, Register, Capabilities and Done on the elbow, the coordinators as cards. SPEC mode shows a context —
// the vision, a capability, or a change (proposal, design, spec deltas) — as a narrower elbow listing its files, the
// open one's `##` headings and the cross links (LINKED SPECS, NOT IN VISION, CHANGED BY), and a reading area with
// the file's markdown, changes against HEAD marked per block (blocks.js); links in the text move the Bridge. PLAN
// mode shows a change's tasks as an LCARS elbow with one row per task, and three status columns (WORKING, NEEDS
// YOU, DONE) whose cards sit on their task's row, or the change's plan.md in their place. SPEC and PLAN carry
// breadcrumbs (REPO › CONTEXT › FILE) and a pill to their counterpart. Under it the bottom field:
// a rule, and the REPO tree (tree.js) or a live terminal (the coordinator's, or a WORKING card's agent). The data comes from
// `striker serve` (127.0.0.1:7522/space, /repo, /doc and /overview); this file only draws.
// Answers are kept in shared state, keyed by the space's place, and written only when they changed.
import { div, PathBuilder } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { agents, checking, exec, layout, panes, run, settings, setShared, shared, spaces, terminals, window as hostWindow } from "herdr";
import { ROLE, TEXT_MIN, TEXT_BODY, TOUCH, alpha } from "./palette.js";
import { VIEW_KEY, FLEET_KEY } from "./keys.js";
import { diffBlocks } from "./blocks.js";
import { treeLayout, DOTS, LABEL_H, LABEL_TEXT, NOW_H } from "./tree.js";
import { terminalState, cardBottom, ruleColor } from "./addr.js";
import { repoPathFor, spaceTerminals, repoNotice } from "./space.js";
import { overviewRows, coordCard, changeColor, changeStatus, interruptedText, nowTask, afterText, briefingLine, itemLabel,
  registerSummary, isMainCheckout, defaultMode, changeSpace, repoName, docHeadings, newestFirst, doneSummary, defaultOpen, tocLine,
  barColors, firstMode, commitsLine, planCard, taskSteps, stepProgress, READY_TEXT } from "./overview.js";
import { placeFor, contextFiles, firstFile, changedBy, visionSpecs, crumbs, switchMode, linkTarget, normPath, sameCtx,
  repoRelative, planFile, isArchiveDate, topOf } from "./nav.js";

export const BRIDGE_KEY = "bridge.view"; // "overview" | "plan" | "spec" while the Bridge is shown, else null
export const OVERVIEW_KEY = "bridge.overview"; // the /overview answer for the shown place
// where the person went in this place (nav.js place without its mode, which is BRIDGE_KEY): { machine, cwd, ctx,
// file }; null: the place's default (a linked worktree's own change, else the vision in SPEC and no change in PLAN)
export const PICK_KEY = "bridge.pick";
// { machine, cwd } of a place that a jump opened at a document (openPlace: a board entry, a PLAN ▸ into a change's
// worktree space). The poll that arrives there keeps the pick; any other change of place drops the pick.
export const JUMP_KEY = "bridge.jump";
export const OV_OPEN_KEY = "bridge.ovopen"; // OVERVIEW's expanded row: { machine, cwd, key } (key null: all collapsed)
// the open change row's table of contents: { machine, cwd, change, parts: [{ label, heads }] } (from /doc, so each
// heading keeps its file's label; /repo's view.plans[].toc has the same headings flat and is the fallback)
export const TOC_KEY = "bridge.toc";
export const CHOSEN_KEY = "bridge.chosen"; // { mode } while the shown mode is the person's choice, else null
export const SPACE_KEY = "bridge.space"; // the /space answer for the shown place
export const REPO_KEY = "bridge.repo"; // the /repo answer for the shown place
export const DOC_KEY = "bridge.doc"; // the /doc answer for the plan's spec (SPEC mode), with its `file`
export const AT_KEY = "bridge.at"; // SPEC mode's heading last clicked: { file, i }
export const OPEN_KEY = "bridge.open"; // the expanded task: { topic, n } (n null: all collapsed)
export const BOTTOM_KEY = "bridge.bottom"; // { kind: "repo" } | { kind: "terminal", address, label }
export const TICK = 2000; // how often the poller looks whether an answer is due (cheap: no fetch, no redraw)
const SPACE_POLL = 10000;
const REPO_POLL = 60000;
const DOC_POLL = 10000;
const OVERVIEW_POLL = 10000;
const TOC_POLL = 60000;
const BASE = "http://127.0.0.1:7522";

// sizes: no text under TEXT_MIN, rows TEXT_BODY, every clickable thing at least TOUCH high (palette.js)
const TITLE = 22; // the arm's title
const HEAD = 18; // the column headings' words
const GAP = 10; // black between the elbow and the columns, and between columns
const ARM = 52; // the height of the elbow's arm (clickable: the coordinator) and of the column headings
const OUTER = 44; // the elbow's outer top-left radius
const INNER = 24; // the elbow's concave inner corner radius
const NECK = 30; // the width (and height) of the concave corner piece
const ROW = 60; // a closed task row (≥ TOUCH; its card holds a title, a status line and the step bar)
const ROW_OV = 64; // a closed OVERVIEW row: its card holds three lines and the tick bar
const ARM_OV = 84; // OVERVIEW: the arm carries the repo name, the briefing line and the last commits; the column headings match it
const LEFT = "52%"; // the elbow's share of the width, arm included
const lineIn = () => alpha(ROLE.ink, 0.2); // row lines inside the elbow: ink at 20 % over the frame
const SPEC_W = 330; // SPEC mode: the width of the elbow's vertical part (files, headings, cross links)

const up = (s) => String(s ?? "").toUpperCase();
const press = (el, fn) => el.cursor_pointer().hover((s) => s.opacity(0.85)).on_click(() => fn());

// --- where -----------------------------------------------------------------------------------------

// Where the shown space's repo is (space.js): its fleet entry (Striker's /status, polled by the sidebar), else a
// coordinator's worktree, else a local lead's folder, else where the space was made.
// A place is the top folder of the repo's worktree, not the folder a terminal happens to stand in: for a space
// outside the fleet the path comes from its first terminal's cwd, and a `cd docs` there is still the same place
// (the pick, the mode and the answers kept for it stay). `where` gives that top as far as git has named it
// (knownTop) and the folder the space itself named (`raw`); the poll asks git for the raw folder (toplevel).
function where() {
  return whereOf(spaces().find((x) => x.active));
}
function whereOf(s) {
  const r = whereRaw(s);
  return r ? { ...r, raw: r.cwd, cwd: knownTop(r.machine, r.cwd) } : null;
}
function whereRaw(s) {
  if (!s) return null;
  const terms = spaceTerminals(s, panes(), terminals());
  const leads = s.machine ? [] : terms.filter((t) => t.labels["striker.lead"]);
  const r = repoPathFor(s, shared(FLEET_KEY)?.repos ?? [], leads, terms);
  return r ? { machine: r.machine ?? null, cwd: r.path, branch: s.branch ?? null } : null;
}
// Two folders are the same place when they have the same worktree top. Both sides go through what git has said
// (knownTop), so it does not matter which spelling either was noted in: the folder a space named (`C:\Users\p\repo`,
// `/repo/docs`) or the top git made of it (`C:/Users/p/repo`, `/repo`).
const samePlace = (v, w) => !!v && !!w && (v.machine ?? null) === (w.machine ?? null) && v.cwd != null && w.cwd != null
  && knownTop(v.machine ?? null, v.cwd) === knownTop(w.machine ?? null, w.cwd);
// A place noted for later (a pick, a jump, the bottom field's terminal): the folder as the space named it. What
// git makes of it may not be known yet when it is noted (a jump into a space the Bridge was never shown in), and a
// guess noted now would stay a guess; samePlace finds the top once git has said it.
const noted = (w) => ({ machine: w?.machine ?? null, cwd: w?.raw ?? w?.cwd ?? null });

// A terminal may sit in a subfolder, and a folder may be spelled another way than git spells it: Striker wants the
// worktree's top folder as git names it. Git's answers are kept in shared state, so every copy of this mod (the
// Bridge's, the bottom field's, the tab bar's, the board's) knows the same tops; only the Bridge's copy polls, and a
// copy that knew less would look for a place's answers under another name than they are kept. An answer is
// published before anything is kept under it.
export const TOPS_KEY = "bridge.tops"; // { "<machine>|<folder>": top }, git's answers only
const TOPS_MAX = 256;
const topKey = (machine, cwd) => `${machine ?? ""}|${cwd}`;
function publishTop(machine, cwd, top) {
  const next = { ...(shared(TOPS_KEY) ?? {}), [topKey(machine, cwd)]: top, [topKey(machine, top)]: top };
  const keys = Object.keys(next);
  for (const k of keys.slice(0, Math.max(0, keys.length - TOPS_MAX))) delete next[k]; // the oldest go; they are asked again
  setShared(TOPS_KEY, next);
}

// A failed ask (no repo there, the machine unreachable, the repo not readable yet) falls back to what is known
// without git and is asked again after TOP_RETRY: kept for good, one bad moment would hold until the app ends; not
// kept at all, a folder without a repo would start git with every tick.
const TOP_RETRY = 30000;
const topRetry = new Map(); // key → when a failed ask is repeated
async function toplevel(machine, cwd) {
  const key = topKey(machine, cwd);
  const known = shared(TOPS_KEY)?.[key];
  if (known) return known;
  if ((topRetry.get(key) ?? 0) > Date.now()) return knownTop(machine, cwd);
  try {
    const r = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on: machine, timeout: 10000 });
    if (r.code === 0 && r.stdout.trim()) {
      const top = r.stdout.trim();
      topRetry.delete(key);
      publishTop(machine, cwd, top);
      return top;
    }
  } catch { /* not git, or unreachable */ }
  topRetry.set(key, Date.now() + TOP_RETRY);
  return knownTop(machine, cwd);
}
// whether git itself named the top of this folder (else toplevel fell back)
const gitNamed = (machine, cwd) => !!shared(TOPS_KEY)?.[topKey(machine, cwd)];

// The worktree top of a folder as far as it is known without asking git: what git answered for this very folder,
// else the top git named that the folder lies in (the deepest one), else the folder itself. The middle case is a
// guess for a folder git was not asked about yet: right for a subfolder, wrong for a worktree that lies inside
// another checkout, until the poll has asked (within a tick).
function knownTop(machine, cwd) {
  const all = shared(TOPS_KEY) ?? {};
  const exact = all[topKey(machine, cwd)];
  if (exact) return exact;
  const prefix = `${machine ?? ""}|`;
  return topOf(cwd, Object.keys(all).filter((k) => k.startsWith(prefix)).map((k) => all[k]));
}

// Whether the worktree at `path` is the repo's main checkout (OVERVIEW is its default mode). null: git gave no
// answer (it could not be asked, or it says there is no repo): nothing is decided on a guess, and the ask is
// repeated after TOP_RETRY, not with every tick.
const mains = new Map(); // key → true | false, git's answers
const mainRetry = new Map(); // key → when a failed ask is repeated
async function mainCheckout(machine, path) {
  const key = topKey(machine, path);
  if (mains.has(key)) return mains.get(key);
  if ((mainRetry.get(key) ?? 0) > Date.now()) return null;
  try {
    const r = await exec("git", ["rev-parse", "--git-common-dir"], { cwd: path, on: machine, timeout: 10000 });
    if (r.code === 0) {
      const main = isMainCheckout(path, r.stdout);
      mains.set(key, main);
      mainRetry.delete(key);
      return main;
    }
  } catch { /* not git, or unreachable */ }
  mainRetry.set(key, Date.now() + TOP_RETRY);
  return null;
}

// the person's pick for this place (PICK_KEY), and a change's plan from /repo's view (read from the main checkout;
// an archived change by its date)
const pickFor = (w) => { const p = shared(PICK_KEY); return samePlace(p, w) ? p : null; };
function viewPlan(w, topic, archived = null) {
  const r = shared(REPO_KEY);
  if (!samePlace(r, w)) return null;
  const plans = r.data?.view?.plans ?? [];
  if (archived) return plans.find((p) => p.topic === topic && p.archived === archived) ?? null;
  return plans.find((p) => p.topic === topic && !p.archived) ?? plans.find((p) => p.topic === topic) ?? null;
}

// the /overview answer for this place, its rows, and the row that is open (the person's pick, else the default)
function overviewHere(w) {
  const o = shared(OVERVIEW_KEY);
  return samePlace(o, w) ? o : null;
}

// the worktree's own plan (/space), null on a main checkout or before /space answered
function ownPlan(w) {
  const st = shared(SPACE_KEY);
  return samePlace(st, w) ? st.data?.plan ?? null : null;
}

// The place the Bridge shows here in `mode` (nav.js): the person's pick, else the worktree's own change, else (a
// main checkout) the vision in SPEC and no change in PLAN.
function placeHere(w, mode) {
  if (mode === "overview" || !w) return { mode: mode ?? "overview", ctx: null, file: null };
  const pick = pickFor(w);
  if (pick) return { mode, ctx: pick.ctx ?? null, file: pick.file ?? null };
  const own = ownPlan(w);
  if (own?.topic && !own.legacy) return { mode, ctx: { kind: "change", name: own.topic }, file: null };
  return { mode, ctx: mode === "spec" ? { kind: "vision" } : null, file: null };
}

// a change's plan for a context: the worktree's own (live: cards and coordinator), else /repo's (read-only)
function planFor(w, ctx) {
  if (ctx?.kind !== "change") return { plan: null, own: false };
  const own = ownPlan(w);
  if (!ctx.archived && own?.topic === ctx.name) return { plan: own, own: true };
  return { plan: viewPlan(w, ctx.name, ctx.archived ?? null), own: false };
}

// the file the Bridge reads for a place: SPEC the place's file, PLAN the change's plan.md when picked
function placeDoc(w, place) {
  const ctx = place.ctx;
  if (place.mode === "plan") return ctx?.kind === "change" && place.file ? place.file : null;
  if (place.mode !== "spec") return null;
  return place.file ?? firstFile(ctx, overviewHere(w)?.data ?? null, planFor(w, ctx).plan);
}

function openRow(w, rows) {
  const o = shared(OV_OPEN_KEY);
  return samePlace(o, w) ? o.key ?? null : defaultOpen(rows);
}

// The files whose `##` headings make a change's table of contents: proposal.md and design.md next to its spec
// (an OpenSpec change), else the spec itself (a legacy plan).
function tocFiles(w, name) {
  const spec = viewPlan(w, name)?.spec ?? "";
  const dir = spec.includes("/") ? spec.replace(/\/[^/]*$/, "") : `openspec/changes/${name}`;
  if (!/(^|\/)openspec\/changes\//.test(`${dir}/`)) return spec ? [["spec", spec]] : [];
  return [["proposal", `${dir}/proposal.md`], ["design", `${dir}/design.md`]];
}

// true: striker serve answered for every file (a file a change does not have is an answer too)
async function askToc(w, q, name) {
  const parts = [];
  let answered = true;
  for (const [label, file] of tocFiles(w, name)) {
    let heads = [];
    try {
      const r = await fetch(`${BASE}/doc?${q}&file=${encodeURIComponent(file)}`);
      const body = r.ok ? await r.json() : null;
      if (body && !body.error) heads = docHeadings(body.text);
      if (!r.ok) answered = false;
    } catch { answered = false; /* not running: no headings */ }
    parts.push({ label, heads });
  }
  const next = { machine: w.machine, cwd: w.cwd, change: name, parts };
  if (JSON.stringify(next) !== JSON.stringify(shared(TOC_KEY) ?? null)) setShared(TOC_KEY, next);
  return answered;
}

// --- data ------------------------------------------------------------------------------------------

let asking = 0; // when the running poll started; one at a time across this mod's copies
const due = { space: { key: "", at: 0 }, repo: { key: "", at: 0 }, doc: { key: "", at: 0 }, overview: { key: "", at: 0 },
  toc: { key: "", at: 0 } };
let lastMode = null; // the mode the last poll saw: SPEC asks /doc at once when it opens
let lastSeen = null; // where the last poll saw the Bridge: { machine, cwd } with the top it showed
// The place's mode is still to be set, once git says what kind of checkout it is: "default" (the Bridge came to
// another place) or "first" (the first poll of a shown Bridge). null: set, or not this poll's to set.
let modeDue = null;

// Called every TICK by the Bridge's copy: does nothing while the Bridge is hidden; asks /space every 10 s and
// /repo every 60 s, and at once when the shown place changed; in OVERVIEW mode also /overview every 10 s; in SPEC
// mode also /doc for the plan's spec (or OVERVIEW's pick), at once when SPEC opens and every 10 s while it is open.
// When the place changes under a shown Bridge, its mode goes to the place's default: OVERVIEW on a main checkout,
// PLAN in a linked worktree; OVERVIEW's pick is dropped. On the first poll of a shown Bridge the same default
// applies on a main checkout, unless the person chose the mode (CHOSEN_KEY, set by a pseudo-tab or command).
export async function pollBridge() {
  try {
    // only a poll that ran to its end clears the error: one that found nothing to do (hidden, or another still out)
    // says nothing about the last failure
    if (await pollOnce() && shared(POLL_ERROR_KEY)) setShared(POLL_ERROR_KEY, null);
  } catch (e) {
    // a poll that throws would leave the Bridge at SCANNING without a word: say what broke
    const msg = `${e?.message ?? e} ${String(e?.stack ?? "").split("\n").slice(0, 3).join(" | ")}`.slice(0, 300);
    if (shared(POLL_ERROR_KEY) !== msg) setShared(POLL_ERROR_KEY, msg);
  }
}
const POLL_ERROR_KEY = "bridge.poll_error";

// true when it polled (to the end, or it throws); false when there was nothing to do
async function pollOnce() {
  let mode = shared(BRIDGE_KEY);
  if (!mode) { lastMode = null; lastSeen = null; modeDue = null; return false; }
  const raw = whereRaw(spaces().find((x) => x.active));
  if (!raw) return false;
  if (asking && Date.now() - asking < 30000) return false;
  // the guard is this poll's own: one that was given up on (a fetch that hangs) must not clear a later poll's
  const mine = asking = Date.now();
  try {
    // the place is the worktree's top, whatever folder of it the space's terminal stands in
    const path = await toplevel(raw.machine, raw.cwd);
    const w = { ...raw, raw: raw.cwd, cwd: path };
    const key = topKey(w.machine, path);
    const jump = shared(JUMP_KEY);
    const jumpedHere = samePlace(jump, w);
    // Whether this is another place than the last poll showed is judged by what git has said by now about the top
    // shown then: a folder git could not name a moment ago and names now (another spelling of it) is the same place,
    // and its answers move to the name git gave it. A worktree inside another checkout that was shown as that
    // checkout while git was silent is another place once git names it: its arrival is made then.
    if (lastSeen !== null && !samePlace(lastSeen, w)) {
      // Another place: a pick belongs to the place it was made in, so it goes, and the mode becomes this place's
      // default. The exception is a jump (openPlace: a board entry or a PLAN ▸ opened this space at a document):
      // its pick and its mode stay. The jump's mark is used up either way.
      const keep = jumpedHere && pickFor(w);
      if (jump) setShared(JUMP_KEY, null);
      // a terminal the bottom field shows belongs to the place it was opened in (an agent of that place's plan),
      // and so does the reading area's scroll position
      const b = shared(BOTTOM_KEY);
      if (b?.kind === "terminal" && !samePlace(b, w)) restoreBottom();
      try { readerScroll?.scroll_to_item?.(0); } catch { /* no reading area in this copy */ }
      modeDue = null;
      if (!keep) {
        if (shared(PICK_KEY)) setShared(PICK_KEY, null);
        if (shared(CHOSEN_KEY)) setShared(CHOSEN_KEY, null);
        modeDue = "default";
      }
    } else if (jumpedHere) {
      setShared(JUMP_KEY, null); // arrived without a change of place (the Bridge was hidden, or it is this space)
    } else if (lastSeen === null && !pickFor(w)) {
      modeDue = "first";
    }
    lastSeen = { machine: w.machine, cwd: path };
    // The mode waits for git's word on the checkout (nothing is decided on a guess); all that belongs to arriving
    // at a place is done above without it. Where git named no top there is no repo to ask about, and mainCheckout
    // itself repeats a failed ask only after TOP_RETRY: a folder without a repo costs no git call per tick.
    if (modeDue) {
      const main = gitNamed(raw.machine, raw.cwd) ? await mainCheckout(w.machine, path) : null;
      if (main !== null) {
        // a mode the person chose here while git was silent stays
        const want = modeDue === "first" ? firstMode(mode, main, !!shared(CHOSEN_KEY)) : shared(CHOSEN_KEY) ? mode : defaultMode(main);
        modeDue = null;
        if (shared(BRIDGE_KEY) === mode && want !== mode) { setShared(BRIDGE_KEY, want); mode = want; }
      }
    }
    const q = `machine=${encodeURIComponent(w.machine ?? "")}&path=${encodeURIComponent(path)}`;
    const now = Date.now();
    if (due.space.key !== key || now - due.space.at >= SPACE_POLL) {
      due.space = { key, at: now };
      await ask(SPACE_KEY, `${BASE}/space?${q}`, w, path);
    }
    if (due.repo.key !== key || now - due.repo.at >= REPO_POLL) {
      due.repo = { key, at: now };
      // An ask that got no answer (striker serve restarting) is repeated soon, not a whole minute later, and so is
      // one answered with an error (a git call through hc that timed out once). Only "no repo here" holds: a folder
      // without one does not become a repo from one moment to the next.
      const answered = await ask(REPO_KEY, `${BASE}/repo?${q}`, w, path);
      const err = shared(REPO_KEY)?.error;
      if (!answered || (err && repoNotice(err) !== "NO REPO FOR THIS SPACE")) due.repo.at = now - REPO_POLL + SPACE_POLL;
    }
    // /overview in every mode: OVERVIEW's rows, and for SPEC and PLAN the vision, its links and the capabilities
    // each change touches
    if (lastMode !== mode || due.overview.key !== key || now - due.overview.at >= OVERVIEW_POLL) {
      due.overview = { key, at: now };
      await ask(OVERVIEW_KEY, `${BASE}/overview?${q}`, w, path);
    }
    // the open change row's table of contents: at once when another row opens, else every 60 s
    if (mode === "overview") {
      const ov = overviewHere(w);
      const open = ov?.data ? openRow(w, overviewRows(ov.data)) : null;
      if (typeof open === "string" && open.startsWith("change:")) {
        const name = open.slice("change:".length);
        const tkey = `${key}|${name}`;
        if (due.toc.key !== tkey || now - due.toc.at >= TOC_POLL) {
          due.toc = { key: tkey, at: now };
          if (!await askToc(w, q, name)) due.toc.at = now - TOC_POLL + SPACE_POLL;
        }
      }
    }
    // the document of the place: SPEC's file, PLAN's plan.md when picked; a legacy plan (no openspec/) its spec
    const own = ownPlan(w);
    const spec = own?.legacy && !pickFor(w) ? (mode === "spec" ? own.spec || null : null) : placeDoc(w, placeHere(w, mode));
    if ((mode === "spec" || mode === "plan") && spec) {
      const dkey = `${key}|${spec}`;
      if (lastMode !== mode || due.doc.key !== dkey || now - due.doc.at >= DOC_POLL) {
        due.doc = { key: dkey, at: now };
        await ask(DOC_KEY, `${BASE}/doc?${q}&file=${encodeURIComponent(spec)}`, w, path, { file: spec });
      }
    }
    lastMode = mode;
    return true;
  } finally {
    if (asking === mine) asking = 0;
  }
}

// One endpoint into shared state: { data, error, machine, cwd, path }. An error keeps the last good data
// of the same place (and file), so the view can say "unreadable" over what it showed before. true: striker serve
// answered, with data or with what is wrong with the place ("is not a git worktree" is an answer, as it is for
// askToc); false: it did not answer, and asking again soon may.
async function ask(key, url, w, path, extra = {}) {
  const prev = shared(key);
  const mine = samePlace(prev, w) && prev.file === extra.file ? { data: prev.data ?? null } : { data: null };
  let next, answered = false;
  try {
    const r = await fetch(url);
    let body = null;
    try { body = await r.json(); } catch { /* unparsable body, handled below */ }
    if (!r.ok) next = { ...mine, error: `STRIKER SERVE ANSWERED ${r.status}` };
    else if (!body || typeof body !== "object") next = { ...mine, error: "STRIKER SERVE BAD ANSWER" };
    else {
      answered = true;
      next = body.error ? { ...mine, error: String(body.error) } : { data: body, error: null };
    }
  } catch {
    next = { ...mine, error: "STRIKER SERVE NOT RUNNING" };
  }
  next = { ...next, machine: w.machine, cwd: w.cwd, path, ...extra };
  if (JSON.stringify(next) !== JSON.stringify(prev ?? null)) setShared(key, next);
  return answered;
}

// --- actions ---------------------------------------------------------------------------------------

// The Bridge and Striker's board share the work area: showing the Bridge hides the board. A mode from a pseudo-tab
// or command moves from the shown place (nav.js switchMode): a change stays between SPEC and PLAN.
export function showBridge(mode) {
  if (!mode) { restoreBottom(); showMode(null); return; }
  const w = where();
  // nothing picked in this place: its default in that mode (the worktree's own change, else the vision or the list
  // of changes), also when /space has not answered for it yet. Storing that default as a pick would hide the own
  // change behind it.
  if (!w || (mode !== "overview" && !pickFor(w))) { showMode(mode); return; }
  goPlace(w, switchMode(placeHere(w, shared(BRIDGE_KEY) || mode), mode));
}

function showMode(mode) {
  // a mode shown here is the person's choice (pseudo-tab, command, a click): the first poll keeps it
  setShared(CHOSEN_KEY, mode ? { mode } : null);
  setShared(BRIDGE_KEY, mode || null);
  if (mode) setShared(VIEW_KEY, null);
  run("layout.select", { stack: "work-view", child: mode ? "bridge" : "main" });
}

// Go to a place in the shown space (w): SPEC and PLAN of a context keep it as this place's pick. OVERVIEW, and a
// place without a context (the place's default in that mode), drop the pick.
function goPlace(w, place) {
  if (!place) return;
  if (place.mode === "overview" || !w || !place.ctx) {
    if (shared(PICK_KEY)) setShared(PICK_KEY, null);
    showMode(place.mode);
    return;
  }
  const was = pickFor(w);
  const moved = !was || !sameCtx(was.ctx ?? null, place.ctx) || (was.file ?? null) !== (place.file ?? null);
  setShared(PICK_KEY, { ...noted(w), ctx: place.ctx, file: place.file ?? null });
  // another document starts at its top (the reading area keeps one scroll position for all of them)
  if (moved) { try { readerScroll?.scroll_to_item?.(0); } catch { /* no reading area in this copy */ } }
  showMode(place.mode);
}

// SPEC's and PLAN.MD's reading area scrolls with one handle (main.js makes it for the Bridge's part and hands it to
// bridge()); kept here so a move to another document can put it back to the top.
let readerScroll = null;
export function setReaderScroll(handle) { readerScroll = handle ?? null; }

// A jump: select a space and show its Bridge at a place (Striker's board for a needs_you entry's document, PLAN ▸
// for a change with a worktree of its own). false: no place for that space.
export function openPlace(spaceId, place) {
  const s = spaces().find((x) => x.id === spaceId);
  const w = whereOf(s);
  if (!s || !w || !place) return false;
  // the poll that sees the place change keeps a jump's pick and mode (pollOnce)
  setShared(JUMP_KEY, noted(w));
  run("space.select", { id: spaceId });
  goPlace(w, place);
  return true;
}

// Striker's board: the document a needs_you entry names (`spec`, as the agent wrote it: relative to its repo, or an
// absolute path inside it), shown in the asking agent's space. false: no such space, or no Markdown file of its
// repo (the board then focuses the terminal). An absolute path is made relative to the worktree's top as git names
// it. Where git was not asked about the space's folder yet, the top known now is a guess (for a worktree kept inside
// another checkout, that checkout): git is asked first and the jump follows its answer; `otherwise` runs when that
// answer shows no Markdown file of the repo after all.
export function openSpec(spaceId, spec, otherwise = () => {}) {
  const w = whereOf(spaces().find((x) => x.id === spaceId));
  if (!w) return false;
  if (repoRelative(spec, "") !== null || gitNamed(w.machine, w.raw)) {
    const rel = repoRelative(spec, w.cwd);
    return rel ? openPlace(spaceId, placeFor(rel)) : false;
  }
  if (!repoRelative(spec, w.cwd)) return false; // not even inside the folder known now
  toplevel(w.machine, w.raw).then((top) => {
    const rel = repoRelative(spec, top);
    if (!rel || !openPlace(spaceId, placeFor(rel))) otherwise();
  }).catch(() => otherwise());
  return true;
}

// A web or mail link (nav.js lets nothing else out): the system's opener, errors ignored. Windows without a shell:
// `cmd /c start` would read an "&" in the address as the start of another command.
const OPENER = { macos: ["open"], windows: ["rundll32", "url.dll,FileProtocolHandler"], linux: ["xdg-open"] };
function openOutside(url) {
  const [cmd, ...args] = OPENER[hostWindow()?.platform] ?? OPENER.linux;
  exec(cmd, [...args, url]).catch(() => {});
}

// A link clicked in a shown file: a place in this repo, else the system's opener. TextView may hand a link
// resolved to a file URL: inside this repo (its top folder, as Striker was asked) it is taken as repo-relative.
function followLink(w, file, url, ov) {
  let href = String(url ?? "");
  const m = /^file:\/\/\/?(.*)$/i.exec(href);
  if (m) {
    let path = m[1];
    try { path = decodeURIComponent(path); } catch { /* a stray %: taken as written */ }
    const abs = normPath(path).replace(/^\//, "");
    const top = normPath(overviewHere(w)?.path ?? w.cwd).replace(/^\//, "").replace(/\/+$/, "");
    if (top && abs.toLowerCase().startsWith(`${top.toLowerCase()}/`)) href = `/${abs.slice(top.length + 1)}`;
  }
  const t = linkTarget(file, href, ov?.context?.file ?? null);
  if (!t) return;
  if (t.outside) { openOutside(t.outside); return; }
  goChange(w, t);
}

// Go to a place of a change: in the space of the change's own worktree when it has one (its files and live cards
// are there; the main checkout holds the default branch's copy), else in this space. Any other place: here.
function goChange(w, place) {
  const ctx = place?.ctx;
  if (ctx?.kind === "change" && !ctx.archived) {
    const o = overviewHere(w);
    const c = (o?.data?.inventory?.changes ?? []).find((x) => x?.name === ctx.name);
    const sp = c ? changeSpace(c, spaces(), repoName(shared(FLEET_KEY)?.repos ?? [], w.machine, o?.path ?? w.cwd), w.machine) : null;
    if (sp && !sp.active && openPlace(sp.id, place)) return;
  }
  goPlace(w, place);
}

// The bottom field is the layout block `bridge-bottom` under the rule block `bridge-rule`. Showing a terminal
// rewrites that block's content in the shown layout (layout.set) to { terminal }, and back to this mod for the
// tree; nothing else in the tree changes, so swapping back leaves the layout file as it was.
const BOTTOM_ID = "bridge-bottom";
const BOTTOM_MOD = { mod: "lcars", props: { part: "bridge-bottom" } };
const FIELD_ID = "bridge-field";
const RULE_ID = "bridge-rule";
const STACK_ID = "work-view";
const STACK_DEFAULT = "main";
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const c of Array.isArray(node.children) ? node.children : []) {
    const hit = findNode(c, id);
    if (hit) return hit;
  }
  return null;
}

// what the bottom block holds in the shown layout now (null: the layout has no such block)
function bottomContent() {
  return findNode(layout(), BOTTOM_ID)?.content ?? null;
}

// When a terminal block's terminal ends, Herdr drops the whole block from the layout (and the file): then the
// block is put back under the rule, as the repo layout has it.
function swapBottom(content) {
  const tree = layout();
  if (!findNode(tree, BOTTOM_ID) && !findNode(tree, FIELD_ID)) return false;
  const next = JSON.parse(JSON.stringify(tree));
  let node = findNode(next, BOTTOM_ID);
  if (!node) {
    const field = findNode(next, FIELD_ID);
    if (!Array.isArray(field.children)) return false;
    node = { id: BOTTOM_ID, type: "block", content, size: { weight: 1 } };
    const rule = field.children.findIndex((c) => c?.id === RULE_ID);
    field.children.splice(rule + 1, 0, node);
  } else if (same(node.content, content)) return true;
  node.content = content;
  // repo layouts/lcars.json is kept in Herdr's own key order/LF so a swap back is byte-identical
  setLayout(next);
  return true;
}

// Write a changed layout tree (a copy of layout(), which this may change). layout() carries the stack's shown
// child, and layout.set would write it into the layout file: after the next start the app would open on the board
// or the Bridge with nothing behind it. So the file keeps the shipped "main", and the shown child is selected again
// right after (layout.select does not write the file). Every writer of the layout goes through here.
export function setLayout(next) {
  if (checking()) return; // a check run of the mod (herdr-app check) must not write the person's layout
  const stack = findNode(next, STACK_ID);
  const shown = stack?.active ?? null;
  if (stack) stack.active = STACK_DEFAULT;
  run("layout.set", { layout: next });
  if (shown && shown !== STACK_DEFAULT) run("layout.select", { stack: STACK_ID, child: shown });
}

// What the bottom field shows: { kind: "repo" } or { kind: "terminal", address, label }. A terminal is kept with
// the place it was opened in, so that it goes when the Bridge moves to another place.
export function setBottom(next) {
  const b = next?.kind === "terminal" && next.address ? { ...noted(where()), ...next } : { kind: "repo" };
  setShared(BOTTOM_KEY, b);
  swapBottom(b.kind === "terminal" ? { terminal: b.address } : BOTTOM_MOD);
}

// Back to the tree, also in the layout file, whenever the Bridge goes away or the shown terminal is gone.
export function restoreBottom() {
  if (shared(BOTTOM_KEY)?.kind === "terminal") setShared(BOTTOM_KEY, { kind: "repo" });
  if (!same(bottomContent(), BOTTOM_MOD)) swapBottom(BOTTOM_MOD);
}

// Called every TICK by the rule's copy: the layout file must not keep a terminal the Bridge no longer means to
// show (after an app restart, when the terminal ended, or when the Bridge was left another way).
export function checkBottom() {
  // not in a check run: that copy of the mod sees the person's layout with a terminal its own state does not
  // explain, and would swap it away
  if (checking()) return;
  const c = bottomContent();
  if (!c) {
    // the shown terminal ended and Herdr dropped its block: the tree comes back
    if (findNode(layout(), FIELD_ID)) restoreBottom();
    return;
  }
  const b = shared(BOTTOM_KEY);
  if (b?.kind === "terminal" && shared(BRIDGE_KEY)) {
    // only a terminal positively known gone; a remote one may be listed as "machine/tN" while Striker said "tN"
    if (terminalState(b.address, terminals(), b.machine ?? null) === "gone") restoreBottom();
    return;
  }
  if (b?.kind === "terminal") setShared(BOTTOM_KEY, { kind: "repo" });
  if (!same(c, BOTTOM_MOD)) swapBottom(BOTTOM_MOD);
}

// lcars.plan:<change> (herdr-app do): PLAN of that change read from this place, as OVERVIEW's PLAN ▸ shows a change
// without a worktree
export function pickChange(name) {
  const w = where();
  if (!w || !name) return;
  goPlace(w, { mode: "plan", ctx: { kind: "change", name }, file: null });
}

// lcars.coordinator / lcars.repo (keys.json, herdr-app do): what a click on COORD ▸ or ◂ REPO does
export function bottomCommand(c) {
  if (c === "repo") { setBottom({ kind: "repo" }); return; }
  if (c !== "coordinator") return;
  // only under a shown Bridge: without it the bottom field is not on screen, and the swap would be two writes of
  // the layout file (there and back at the next check) for nothing
  if (!shared(BRIDGE_KEY)) return;
  const w = where();
  if (!w) return;
  const st = shared(SPACE_KEY);
  const data = samePlace(st, w) ? st.data : null;
  const plan = data?.plan;
  // a legacy plan with nothing picked: its own coordinator, as its COORD ▸ pill says
  if (plan?.legacy && !pickFor(w)) {
    const coord = plan.coordinator || data.coordinator || null;
    if (coord) setBottom({ kind: "terminal", address: coord, label: `COORDINATOR · ${up(plan.title || plan.topic)}` });
    return;
  }
  // else the shown change's, found as the COORD ▸ pill finds it (the worktree's own, or the one /overview lists)
  coordPill(w, placeHere(w, shared(BRIDGE_KEY) || "plan").ctx)?.fn();
}

// --- drawing ---------------------------------------------------------------------------------------

// Roles by name (the colour is the shown theme's when it is drawn). An open task's oval is the row's own frame
// colour, so only its ink outline shows.
const OVAL = { todo: "frame", interrupted: "neutral", working: "working", needs_you: "alert", done: "done" };
// the status columns: a task's or change's state, the heading's word and its role
const COLUMNS = [["working", "WORKING", "working"], ["needs_you", "NEEDS YOU", "alert"], ["done", "DONE", "done"]];
const short = (t) => (t.issue != null ? `#${t.issue}` : `TASK ${t.id || t.n}`);

// the task the person is most likely on: working, else waiting on them, else interrupted, else the first not started
const current = (tasks) => nowTask(tasks)?.n ?? null;

function oval(t) {
  return div().w(24).h(14).flex_none().rounded(7).bg(ROLE[OVAL[t.state] ?? "frame"]).border(t.state === "todo" || !OVAL[t.state] ? 2 : 1)
    .border_color(ROLE.ink)
    .when(t.state === "needs_you", (el) => el.loop("opacity", { from: 0.4, to: 1, period: 700 }));
}

function stepList(t) {
  const list = taskSteps(t.body);
  if (!list.length) return div().px(12).py(6).text_size(TEXT_MIN).font_weight(700).text_color(ROLE.ink).child("NO STEPS");
  const at = t.state === "done" ? -1 : list.findIndex((s) => s.done === false);
  return v_flex().w_full().px(12).pt(4).pb(8).gap(2).children(list.map((s, j) => {
    const lines = plain(s.md);
    if (j === at) lines[0] += "  ◂ NOW";
    return v_flex().id(`bridge-step-${t.n}-${j}`).w_full().px(6).py(1).text_size(TEXT_BODY)
      .when(j === at, (el) => el.bg(ROLE.bg).text_color(ROLE.active).font_weight(700).rounded(4))
      .when(j !== at, (el) => el.text_color(ROLE.ink))
      .children(lines.map((l, k) => div().w_full().when(k > 0, (e) => e.pl(18)).child(l)));
  }));
}

// TextView.markdown draws in the theme's foreground whatever text_color says, which cannot be read on orange,
// so a step is set as plain text: checkbox glyph, emphasis and code marks dropped, sub-items one line each.
function plain(md) {
  return md.split("\n").map((l, i) => {
    let s = l.replace(/\*\*|__|`/g, "");
    if (i === 0) return s.replace(/^- \[ \]\s*/, "☐ ").replace(/^- \[[xX]\]\s*/, "☑ ");
    return s.trim().replace(/^[-*]\s+/, "· ");
  });
}

// a step/tick bar; `color` paints the done segments (and the next one unless it is `working`: barColors)
function stepBar(t, color = ROLE.working) {
  const total = Math.max(0, Math.min(24, Number(t.steps_total) || 0));
  const done = Math.max(0, Math.min(total, Number(t.steps_done) || 0));
  if (!total) return null;
  return h_flex().w_full().h(4).flex_none().gap(2).mt(3).children(barColors(done, total, color).map((c) =>
    div().flex_1().h_full().bg(c)));
}

// A task's card (overview.js planCard): a status strip on the left and its text on black — WORKING, NEEDS YOU,
// INTERRUPTED (neutral), DONE (gold) — or OPEN, a neutral outline without fill. A WORKING or NEEDS YOU card with an
// agent is clickable, except in a read-only plan.
function card(t, live, readOnly) {
  const pc = planCard(t);
  const color = pc.color;
  const agent = (t.agents ?? [])[0];
  const tab = agent ? up(live.get(agent.address)?.tab_name ?? agent.role ?? agent.address) : "NO AGENT";
  // the step it is on, from the ticks in its plan text; a task without ticked steps shows no count
  const steps = stepProgress(t);
  const step = Math.min(steps.done + 1, steps.total);
  const bar = pc.kind === "working" && steps.total > 1 ? stepBar({ steps_done: steps.done, steps_total: steps.total }) : null;
  const sub = { working: steps.total > 1 ? `${tab} · STEP ${step}/${steps.total}` : tab, needs_you: `${tab} · NEEDS YOU`,
    interrupted: "INTERRUPTED · NOBODY ON IT", open: "OPEN", done: "DONE" }[pc.kind];
  const text = pc.outline ? ROLE.neutral : ROLE.text;
  const el = h_flex().id(`bridge-card-${t.n}`).size_full().gap(8).items_stretch()
    .when(pc.outline, (e) => e.border(2).border_color(color).pl(8))
    .when(!pc.outline, (e) => e.child(div().w(8).flex_none().bg(color)
      .when(pc.kind === "needs_you", (e) => e.loop("opacity", { from: 0.4, to: 1, period: 700 }))))
    .child(v_flex().flex_1().min_w(0).justify_center().py(3)
      .child(div().text_size(TEXT_BODY).font_weight(700).text_color(text).truncate().child(up(`${short(t)} ${t.title}`)))
      .child(div().text_size(TEXT_MIN).font_weight(700).text_color(color).truncate().child(sub))
      .when(!!bar, (e) => e.child(bar)));
  const target = readOnly ? null : cardBottom(t.state, agent, `${short(t)} · ${tab} · LIVE`);
  return target ? press(el, () => setBottom(target)) : el;
}

// the elbow's part of one row: the frame cell and the black gutter under the concave corner
const elbowCell = (child) => h_flex().w(LEFT).flex_none().items_stretch()
  .child(child)
  .child(div().w(NECK).flex_none());
// the same inside a column that is already the elbow's width (PLAN with plan.md beside the tasks)
const fullCell = (child) => h_flex().w_full().flex_none().items_stretch()
  .child(child)
  .child(div().w(NECK).flex_none());

// every task has its card on its row; a read-only plan (a change without a worktree, read from the main
// checkout) shows the same cards, none clickable. The card is as tall as the row.
function row(t, openN, live, readOnly = false, cols = true) {
  const open = openN === t.n;
  const head = h_flex().id(`bridge-task-${t.n}`).w_full().h(ROW).flex_none().gap(10).items_center().px(12)
    .bg(open ? ROLE.bg : ROLE.frame).text_color(open ? ROLE.active : ROLE.ink).cursor_pointer()
    .on_click(() => setShared(OPEN_KEY, { topic: t.topic, n: open ? null : t.n }))
    .child(oval(t))
    .child(div().flex_1().min_w(0).truncate().text_size(TEXT_BODY).font_weight(700).child(up(`${short(t)} · ${t.title}`)))
    .child(div().flex_none().text_size(TEXT_BODY).font_weight(700).child(open ? "▾" : "▸"));
  const frame = v_flex().flex_1().min_w(0).bg(ROLE.frame).child(head).when(open, (el) => el.child(stepList(t)));
  const col = planCard(t).col;
  if (!cols) return h_flex().id(`bridge-row-${t.n}`).w_full().flex_none().items_stretch().child(fullCell(frame));
  return h_flex().id(`bridge-row-${t.n}`).w_full().flex_none().items_stretch()
    .child(elbowCell(frame))
    .child(div().w(GAP).flex_none())
    .child(h_flex().flex_1().min_w(0).gap(GAP).items_stretch().children(COLUMNS.map(([st]) =>
      v_flex().flex_1().min_w(0).child(col === st ? card(t, live, readOnly) : div()))));
}

// rows are separated by 2 px lines: darker orange inside the elbow, dark gray under the columns
const line = (i, cols = true) => cols
  ? h_flex().id(`bridge-line-${i}`).w_full().h(2).flex_none()
    .child(elbowCell(div().flex_1().h_full().bg(ROLE.frame).child(div().size_full().bg(lineIn()))))
    .child(div().w(GAP).flex_none())
    .child(div().flex_1().h_full().bg(ROLE.track))
  : h_flex().id(`bridge-line-${i}`).w_full().h(2).flex_none()
    .child(fullCell(div().flex_1().h_full().bg(ROLE.frame).child(div().size_full().bg(lineIn()))));

// the three square column headings
const columnHeads = () => h_flex().flex_1().min_w(0).h_full().gap(GAP).children(COLUMNS.map(([st, word, role]) =>
  div().id(`bridge-col-${st}`).flex_1().min_w(0).h_full().bg(ROLE[role]).flex().items_end().justify_end().px(10).pb(4)
    .text_color(ROLE.ink).text_size(HEAD).font_weight(700).child(word)));

// the elbow's arm with a title (breadcrumbs) and its pills, and on the right the three square column headings (or
// what stands in their place)
function header(titleEl, pills = [], right = null) {
  const arm = h_flex().id("bridge-title").w(LEFT).h_full().flex_none().bg(ROLE.frame).rounded_tl(OUTER)
    .items_center().gap(8).pl(OUTER).pr(8).text_color(ROLE.ink).text_size(TITLE).font_weight(700)
    .child(titleEl)
    .child(armPills(pills));
  return h_flex().w_full().h(ARM).flex_none().gap(GAP)
    .child(arm)
    .child(right ?? columnHeads());
}

// under the arm: the elbow goes on down, and the concave corner turns into the black of the rows
const neck = () => h_flex().w_full().h(NECK).flex_none()
  .child(h_flex().w(LEFT).flex_none().h_full()
    .child(div().flex_1().h_full().bg(ROLE.frame))
    .child(div().w(NECK).h_full().flex_none().bg(ROLE.frame).child(div().size_full().bg(ROLE.bg).rounded_tl(INNER))));

// the elbow's foot: it runs down to the bottom and ends in a rounded corner
const foot = () => h_flex().id("bridge-foot").w_full().flex_1().min_h(INNER).items_stretch()
  .child(elbowCell(div().flex_1().bg(ROLE.frame).rounded_bl(INNER)));

// a whole-view message (no plan, unreadable, scanning): the elbow's arm carries it
function notice(text, color, sub) {
  return v_flex().id("bridge").size_full().bg(ROLE.bg).gap(10)
    .child(div().id("bridge-notice").w_full().h(ARM).flex_none().bg(color).rounded_tl(OUTER).flex().items_center()
      .pl(OUTER).pr(12).text_color(ROLE.ink).text_size(TITLE).font_weight(700).child(div().truncate().child(up(text))))
    .when(!!sub, (el) => el.child(div().pl(OUTER).text_size(TEXT_MIN).font_weight(700).text_color(ROLE.alert).child(up(sub))));
}

// --- SPEC mode -------------------------------------------------------------------------------------

const H2 = /^ {0,3}##\s+/;
const headingText = (md) => md.replace(H2, "").replace(/\s+#+\s*$/, "").trim();

// The reading area's direct children: runs of unchanged blocks joined into one markdown text, each changed block
// on its own, and a new child at every `##` heading so a heading click can scroll to it. Hunks are counted per
// section (the section holding the hunk's first line) for the elbow's `+a −r`.
function specParts(doc) {
  const blocks = diffBlocks(doc.base, doc.text, doc.hunks);
  const parts = [];
  const heads = []; // per section: { title, child, line, a, r }
  for (const b of blocks) {
    const h2 = b.kind !== "removed" && H2.test(b.md);
    if (h2) heads.push({ title: headingText(b.md), child: parts.length, line: b.line, a: 0, r: 0 });
    const last = parts[parts.length - 1];
    if (b.kind === "same" && !h2 && last?.kind === "same") last.md += `\n\n${b.md}`;
    else parts.push({ kind: b.kind, md: b.md });
  }
  let a = 0, r = 0;
  for (const h of Array.isArray(doc.hunks) ? doc.hunks : []) {
    const add = Number(h.new_lines) || 0, rem = Number(h.old_lines) || 0;
    a += add; r += rem;
    let s = null;
    for (const x of heads) if (x.line <= (Number(h.new_start) || 0)) s = x;
    if (s) { s.a += add; s.r += rem; }
  }
  return { parts, heads, a, r };
}

// a removed block is plain text, its markdown marks dropped, struck through in neutral: a code block keeps its
// lines, a list one line per item, anything else wraps as one paragraph
function struck(md) {
  const ls = md.split("\n");
  if (/^ {0,3}(```|~~~)/.test(ls[0])) return ls.map((l) => l || " ");
  const out = [];
  for (const raw of ls) {
    const l = raw.replace(/\*\*|__|`/g, "").replace(/^ {0,3}#{1,6}\s+/, "");
    const item = /^\s*([-*+]|\d{1,9}[.)])\s+/.exec(l);
    if (item || !out.length) out.push(item ? l.replace(/^(\s*)[-*+]\s+/, "$1· ") : l.trim());
    else out[out.length - 1] += ` ${l.trim()}`;
  }
  return out;
}

function part(p, j, onLink) {
  const md = () => {
    const t = TextView.markdown(`bridge-spec-md-${j}`, p.md);
    return onLink ? t.on_link_click((url) => onLink(url)) : t;
  };
  if (p.kind === "added") {
    return h_flex().id(`bridge-spec-${j}`).w_full().flex_none().items_stretch()
      .child(div().w(4).flex_none().bg(ROLE.working))
      .child(div().flex_1().min_w(0).pl(12).child(md()));
  }
  if (p.kind === "removed") {
    return v_flex().id(`bridge-spec-${j}`).w_full().flex_none().pl(16).text_size(16).text_color(ROLE.neutral).line_through()
      .children(struck(p.md).map((l) => div().w_full().line_through().child(l)));
  }
  return div().id(`bridge-spec-${j}`).w_full().flex_none().child(md());
}

const pill = (a, r) => div().flex_none().px(6).rounded(4).bg(ROLE.bg).text_size(TEXT_MIN).font_weight(700)
  .text_color(ROLE.working).child(`+${a} −${r}`);

// a file of the context: like a heading row, in bold, open (black) while it is the one shown; a delta's file
// carries a pill to its capability
function fileRow(f, k, on, onClick) {
  return h_flex().id(`bridge-file-${k}`).w_full().h(TOUCH).flex_none().gap(6).items_center().pl(12).pr(4)
    .bg(on ? ROLE.bg : ROLE.frame).text_color(on ? ROLE.frame : ROLE.ink).cursor_pointer()
    .on_click(() => onClick())
    .child(div().flex_1().min_w(0).truncate().text_size(TEXT_BODY).font_weight(700).child(up(`${on ? "▾ " : "▸ "}${f.label}`)))
    .when(!!f.pill, (el) => el.child(ovButton(`bridge-file-pill-${k}`, f.pill.word, f.pill.fn, on)));
}

// a cross link section's label: small black words on the elbow, a gap above
const secRow = (id, word) => div().id(id).w_full().flex_none().bg(ROLE.frame).px(12).pt(12).pb(2).text_size(TEXT_MIN)
  .font_weight(700).text_color(ROLE.ink).child(up(word));

// a cross link: "→ LABEL" on the elbow, pressable; dim (archived), warn (not in the vision: red mark), a pill
function linkRow(id, x) {
  const el = h_flex().id(id).w_full().h(TOUCH).flex_none().gap(6).items_center().pl(12).pr(4).bg(ROLE.frame)
    .text_color(x.dim ? alpha(ROLE.ink, 0.6) : ROLE.ink)
    .when(!!x.warn, (e) => e.child(div().w(10).h(10).flex_none().rounded(5).bg(ROLE.alert)))
    .child(div().flex_1().min_w(0).truncate().text_size(TEXT_BODY).font_weight(700).child(up(`${x.note ? "" : "→ "}${x.label}`)))
    .when(!!x.meta, (e) => e.child(div().flex_none().text_size(TEXT_MIN).child(up(x.meta))))
    .when(!!x.pill, (e) => e.child(ovButton(`${id}-pill`, x.pill.word, x.pill.fn)));
  return x.onClick ? press(el, x.onClick) : el;
}

// the breadcrumbs in an arm: REPO › CONTEXT › FILE, the segments with a place pressable
function crumbBar(cs, onGo) {
  const kids = [];
  cs.forEach((c, k) => {
    if (k) kids.push(div().flex_none().opacity(0.6).child("›"));
    const seg = div().id(`bridge-crumb-${k}`).flex_none().when(k === cs.length - 1, (e) => e.flex_shrink(1).min_w(0).truncate())
      .child(c.text);
    kids.push(c.to ? press(seg.underline(), () => onGo(c.to)) : seg);
  });
  return h_flex().flex_1().min_w(0).gap(8).items_center().overflow_hidden().text_size(TITLE).font_weight(700).children(kids);
}

// the arm's pills (counterpart, coordinator, plan.md): black with orange words on the orange arm
const armPills = (pills) => h_flex().flex_none().gap(2).items_center()
  .children((pills ?? []).map((p, k) => ovButton(`bridge-arm-pill-${k}`, p.word, p.fn)));

function headRow(h, i, on, onClick, indent = false) {
  return h_flex().id(`bridge-head-${i}`).w_full().h(TOUCH).flex_none().gap(6).items_center().px(12).when(indent, (el) => el.pl(28))
    .bg(on ? ROLE.bg : ROLE.frame).text_color(on ? ROLE.frame : ROLE.ink).cursor_pointer()
    .on_click((_e, cx) => onClick(cx))
    .child(div().flex_1().min_w(0).truncate().text_size(TEXT_BODY).font_weight(700).child(up(`${on ? "▸ " : ""}${h.title}`)))
    .when(!!(h.a || h.r), (el) => el.child(pill(h.a, h.r)));
}

const headLine = (i) => div().id(`bridge-headline-${i}`).w_full().h(2).flex_none().bg(ROLE.frame)
  .child(div().size_full().bg(lineIn()));

// specParts of the document shown last, kept for as long as the answer is the same: the block diff of a long file
// is not worked out again with every draw (the Bridge redraws with every change of shared state and every tick).
let partsKept = null; // { text, base, hunks, out }
function partsOf(doc) {
  const hunks = JSON.stringify(doc.hunks ?? null);
  if (partsKept && partsKept.text === doc.text && partsKept.base === doc.base && partsKept.hunks === hunks) return partsKept.out;
  const out = specParts(doc);
  partsKept = { text: doc.text, base: doc.base, hunks, out };
  return out;
}

// The document /doc read for `file` in this place: { mine (the answer), doc (its data), parts, heads, a, r }.
function docFor(w, file) {
  const d = shared(DOC_KEY);
  const mine = samePlace(d, w) && d.file === file ? d : null;
  const doc = mine?.data ?? null;
  return { mine, doc, ...(doc ? partsOf(doc) : { parts: [], heads: [], a: 0, r: 0 }) };
}

// the reading area: the file's parts, or what keeps it from showing
function readerEl(id, d, scroll, onLink) {
  return v_flex().id(id).flex_1().min_w(0).h_full().overflow_y_scrollbar()
    .when(!!scroll, (el) => el.track_scroll(scroll)).pt(10).pr(16).pb(16).gap(10)
    .when(!d.doc, (el) => el.child(div().text_size(TEXT_BODY).font_weight(700).text_color(d.mine?.error ? ROLE.alert : ROLE.neutral)
      .child(d.mine?.error ? up(`UNREADABLE: ${d.mine.error}`) : "READING …")))
    .when(!!d.doc && !d.parts.length, (el) => el.child(div().text_size(TEXT_BODY).font_weight(700).text_color(ROLE.neutral).child("FILE IS EMPTY")))
    .children(d.parts.map((p, j) => part(p, j, onLink)));
}

// SPEC: `spec` is { file, title | crumbs (with onGo), files: [{ label, file, onClick, pill }], cross: [{ section } |
// link rows], pills: [{ word, fn }], onLink, headings (before /doc answers) }.
function specView(spec, w, scroll) {
  const file = spec.file;
  if (!file) return notice(`NO FILE FOR ${spec.title ?? "THIS PLACE"}`, ROLE.frame);
  const dd = docFor(w, file);
  const { mine, doc, parts, heads, a, r } = dd;
  // before /doc answers: the headings the caller knows (the branch plan's from /space), else none
  const early = spec.headings ?? [];
  const listed = doc ? heads : early.map((t) => ({ title: t, child: null, a: 0, r: 0 }));
  const at = shared(AT_KEY);
  const cur = at && at.file === file && at.i < listed.length ? at.i : 0;
  const last = Math.max(0, parts.length - 1);

  // a heading click marks it and scrolls its section to the top: scroll_to_item only moves as far as needed,
  // so it first goes to the end, and a moment later back up to the heading
  const go = (i, cx) => {
    setShared(AT_KEY, { file, i });
    const child = listed[i]?.child;
    if (!scroll || child == null) return;
    if (child === 0 || !cx?.timer?.after) { scroll.scroll_to_item(child); return; }
    scroll.scroll_to_item(last);
    cx.timer.after(80, (cx) => { scroll.scroll_to_item(child); cx.notify(); });
  };

  const rows = [];
  if (spec.files?.length) {
    // the context's files: one row per file, the shown one open with its headings under it
    spec.files.forEach((f, k) => {
      if (k > 0) rows.push(headLine(`f${k}`));
      const on = f.file === file;
      rows.push(fileRow(f, k, on, f.onClick));
      if (on) listed.forEach((h, i) => {
        rows.push(headLine(`f${k}-${i}`));
        rows.push(headRow(h, i, i === cur, (cx) => go(i, cx), true));
      });
    });
  } else {
    listed.forEach((h, i) => {
      if (i > 0) rows.push(headLine(i));
      rows.push(headRow(h, i, i === cur, (cx) => go(i, cx)));
    });
  }
  // the cross links under the files
  (spec.cross ?? []).forEach((x, k) => {
    rows.push(x.section ? secRow(`bridge-sec-${k}`, x.section) : linkRow(`bridge-link-${k}`, x));
  });

  const dirty = a + r > 0;
  const arm = h_flex().id("bridge-title").w_full().h(ARM).flex_none().bg(ROLE.frame).rounded_tl(OUTER)
    .items_center().pl(OUTER).pr(16).gap(12).text_color(ROLE.ink)
    .child(spec.crumbs ? crumbBar(spec.crumbs, spec.onGo)
      : div().flex_1().min_w(0).truncate().text_size(TITLE).font_weight(700).child(up(`SPEC · ${spec.title ?? file}`)))
    .child(armPills(spec.pills))
    .child(v_flex().flex_none().items_end()
      .child(div().text_size(TEXT_MIN).child(file))
      .child(h_flex().gap(4).items_center().text_size(TEXT_MIN).font_weight(700)
        .child(dirty ? "WORKTREE DIRTY ·" : "NO CHANGES VS HEAD")
        .when(dirty, (el) => el.child(pill(a, r)).child("VS HEAD"))));

  const reader = readerEl("bridge-spec", dd, scroll, spec.onLink);

  return v_flex().id("bridge").size_full().bg(ROLE.bg)
    .when(!!(doc && mine.error), (el) => el.child(div().w_full().pb(4).text_size(TEXT_MIN).font_weight(700).text_color(ROLE.alert)
      .truncate().child(up(`UNREADABLE: ${mine.error}`))))
    .child(arm)
    .child(h_flex().w_full().flex_1().min_h(0).items_stretch()
      .child(v_flex().id("bridge-heads").w(SPEC_W).flex_none().h_full().overflow_y_scrollbar()
        .when(!rows.length, (el) => el.child(div().w_full().h(TOUCH).flex_none().bg(ROLE.frame).flex().items_center().px(12)
          .text_size(TEXT_BODY).font_weight(700).text_color(ROLE.ink).child("NO HEADINGS")))
        .children(rows)
        .child(div().id("bridge-foot").w_full().flex_1().min_h(INNER).bg(ROLE.frame).rounded_bl(INNER)))
      .child(div().w(NECK).flex_none().h_full()
        .child(div().w(NECK).h(NECK).bg(ROLE.frame).child(div().size_full().bg(ROLE.bg).rounded_tl(INNER))))
      .child(div().w(GAP).flex_none())
      .child(reader));
}

export function bridge(now, scroll) {
  const w = where();
  if (!w) return notice("NO FOLDER FOR THIS SPACE", ROLE.neutral);
  const mode = shared(BRIDGE_KEY);
  if (mode === "overview") return overviewView(w, now);
  const st = shared(SPACE_KEY);
  if (!samePlace(st, w)) {
    const err = shared(POLL_ERROR_KEY);
    return notice(err ? `POLL FAILED: ${err}` : "SCANNING …", err ? ROLE.alert : ROLE.neutral);
  }
  const data = st.data;
  if (!data) {
    const text = repoNotice(st.error);
    return notice(text, text === "NO REPO FOR THIS SPACE" ? ROLE.neutral : ROLE.alert);
  }
  const plan = data.plan;
  // a legacy plan (docs/superpowers, no openspec/) with nothing picked: its spec and tasks as before
  if (plan?.legacy && !pickFor(w)) {
    const coord = plan.coordinator || data.coordinator || null;
    const pills = coord ? [{ word: "COORD ▸", fn: () => setBottom({ kind: "terminal", address: coord, label: `COORDINATOR · ${up(plan.title || plan.topic)}` }) }] : [];
    if (mode === "spec") return specView({ file: plan.spec, title: plan.title || plan.topic, headings: data.spec_headings ?? [], pills }, w, scroll);
    return planView(plan, { title: plan.title || plan.topic, pills, error: st.error, warnings: data.warnings });
  }
  const place = placeHere(w, mode);
  if (mode === "spec") return contextView(place, w, scroll);
  return planPlace(place, w, scroll);
}

// the repo's name for the breadcrumbs
const repoHere = (w) => repoName(shared(FLEET_KEY)?.repos ?? [], w.machine, overviewHere(w)?.path ?? w.cwd);

// a change's coordinator terminal as a COORD ▸ pill: the worktree's own, else the one /overview lists
function coordPill(w, ctx) {
  if (ctx?.kind !== "change" || ctx.archived) return null;
  const { plan, own } = planFor(w, ctx);
  const data = samePlace(shared(SPACE_KEY), w) ? shared(SPACE_KEY).data : null;
  const fromOv = (overviewHere(w)?.data?.inventory?.changes ?? []).find((c) => c?.name === ctx.name)?.agent ?? null;
  const coord = (own ? plan?.coordinator || data?.coordinator : plan?.coordinator) || fromOv || null;
  if (!coord) return null;
  return { word: "COORD ▸", fn: () => setBottom({ kind: "terminal", address: coord, label: `COORDINATOR · ${up(ctx.name)}` }) };
}

// SPEC of a place: the context's files, the open file's headings, the cross links; breadcrumbs and pills on the arm
function contextView(place, w, scroll) {
  const o = overviewHere(w);
  const ov = o?.data ?? null;
  const ctx = place.ctx;
  const { plan, own } = planFor(w, ctx);
  if (!ov && ctx?.kind !== "change") {
    if (!o) return notice("SCANNING …", ROLE.neutral);
    const text = repoNotice(o.error);
    return notice(text, text === "NO REPO FOR THIS SPACE" ? ROLE.neutral : ROLE.alert);
  }
  const files = contextFiles(ctx, ov, plan);
  const file = place.file ?? firstFile(ctx, ov, plan);
  // a document of the context that is none of its listed files (reached by a link or a board entry) gets a row of
  // its own, so its headings and its name in the breadcrumbs show
  if (file && !files.some((f) => f.file === file)) files.push({ label: up(file.split("/").pop()), file });
  if (!files.length) {
    return notice(ctx?.kind === "vision" ? "NO VISION FOUND (README OR CONTEXT FILE)" : "NOTHING TO SHOW HERE", ROLE.frame);
  }
  const go = (p) => goChange(w, p);
  const toCap = (path) => ({ mode: "spec", ctx: { kind: "capability", path }, file: null });
  const rows = files.map((f) => ({ ...f, onClick: () => go({ mode: "spec", ctx, file: f.file }),
    pill: f.cap ? { word: "SPEC ▸", fn: () => go(toCap(f.cap)) } : null }));
  const cross = [];
  if (ctx?.kind === "vision") {
    const v = visionSpecs(ov);
    cross.push({ section: "LINKED SPECS" });
    if (v.linked.length) v.linked.forEach((l) => cross.push({ label: l.title, meta: l.title.toLowerCase() === l.path.toLowerCase() ? "" : l.path, onClick: () => go(toCap(l.path)) }));
    else cross.push({ label: "THE VISION LINKS NO SPEC", note: true });
    if (v.missing.length) {
      cross.push({ section: "NOT IN VISION" });
      v.missing.forEach((p) => cross.push({ label: p, warn: true, onClick: () => go(toCap(p)) }));
    }
  } else if (ctx?.kind === "capability") {
    // every change from /repo once it answered; until then /overview's (its archived list is cut to the newest)
    const r = shared(REPO_KEY);
    const cb = changedBy(ctx.path, ov, samePlace(r, w) ? r.data?.view?.plans ?? null : null);
    cross.push({ section: "CHANGED BY" });
    cb.open.forEach((name) => {
      const c = { kind: "change", name };
      cross.push({ label: name, onClick: () => go({ mode: "spec", ctx: c, file: null }), pill: { word: "PLAN ▸", fn: () => go({ mode: "plan", ctx: c, file: null }) } });
    });
    // an archive folder without a date has no path to read and no date to show: listed, not pressable
    cb.archived.forEach((a) => cross.push({ label: a.name, meta: isArchiveDate(a.date) ? a.date : "", dim: true, onClick: isArchiveDate(a.date)
      ? () => go({ mode: "spec", ctx: { kind: "change", name: a.name, archived: a.date }, file: null }) : null }));
    if (!cb.open.length && !cb.archived.length) cross.push({ label: "NO CHANGE TOUCHES IT", note: true });
  } else if (ctx?.kind === "change" && ctx.archived) {
    cross.push({ section: `ARCHIVED ${ctx.archived}` });
  }
  const label = files.find((f) => f.file === file)?.label ?? null;
  const pills = [];
  if (ctx?.kind === "change") pills.push({ word: "PLAN ▸", fn: () => go({ mode: "plan", ctx, file: null }) });
  const cp = coordPill(w, ctx);
  if (cp) pills.push(cp);
  return specView({ file, files: rows, cross, crumbs: crumbs(place, repoHere(w), label), onGo: go, pills,
    headings: own && file === plan?.spec ? shared(SPACE_KEY)?.data?.spec_headings ?? [] : [],
    onLink: (url) => followLink(w, file, url, ov) }, w, scroll);
}

// PLAN of a place: a change's tasks (live in its own worktree, else read-only from /repo) or its plan.md; without a
// change the list of open changes to pick from
function planPlace(place, w, scroll) {
  const ctx = place.ctx;
  const go = (p) => goChange(w, p);
  const repo = repoHere(w);
  if (ctx?.kind !== "change") return pickList(w, place, go, repo);
  const { plan, own } = planFor(w, ctx);
  const r = shared(REPO_KEY);
  if (!plan) {
    if (!own && !samePlace(r, w)) return notice("SCANNING …", ROLE.neutral);
    return notice(r?.error ? repoNotice(r.error) : `NO CHANGE ${ctx.name}`, r?.error ? ROLE.alert : ROLE.frame);
  }
  // a legacy plan (docs/superpowers) has no change folder: its own spec and plan file, when it names them
  const planMd = planFile(ctx, plan);
  const showMd = !!place.file;
  const pills = [];
  if (!plan.legacy || plan.spec) pills.push({ word: "SPEC ▸", fn: () => go({ mode: "spec", ctx, file: null }) });
  if (showMd) pills.push({ word: "CARDS ▸", fn: () => go({ mode: "plan", ctx, file: null }) });
  else if (planMd) pills.push({ word: "PLAN.MD ▸", fn: () => go({ mode: "plan", ctx, file: planMd }) });
  const cp = coordPill(w, ctx);
  if (cp) pills.push(cp);
  const st = shared(SPACE_KEY);
  const cs = crumbs(place, repo, null);
  if (showMd) cs[cs.length - 1] = { text: "PLAN.MD", to: null };
  else if (!own) cs[cs.length - 1] = { text: "PLAN · READ-ONLY", to: null };
  return planView({ ...plan, title: plan.title || plan.topic }, { crumbs: cs, onGo: go, pills,
    error: own ? st?.error : r?.error, warnings: own ? st?.data?.warnings : [], readOnly: !own,
    reader: showMd ? { file: place.file, d: docFor(w, place.file), scroll, onLink: (url) => followLink(w, place.file, url, overviewHere(w)?.data) } : null });
}

// PLAN without a change (a main checkout): PICK A CHANGE, one row per open change with its ticks
function pickList(w, place, go, repo) {
  const o = overviewHere(w);
  if (!o) return notice("SCANNING …", ROLE.neutral);
  // the changes OVERVIEW lists: the open ones, and in a repo without openspec/ its legacy plans that are not done
  const changes = o.data ? overviewRows(o.data).filter((r) => r.kind === "change").map((r) => r.change) : [];
  const rows = [];
  changes.forEach((c, i) => {
    if (i > 0) rows.push(line(`pick-${i}`));
    const head = h_flex().id(`bridge-pick-${i}`).w_full().h(ROW).flex_none().gap(10).items_center().px(12).bg(ROLE.frame)
      .text_color(ROLE.ink)
      .child(ovOval(changeColor(c), c.state === "needs_you"))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT_BODY).font_weight(700)
        .child(up(`${c.name} · ${Number(c.done) || 0}/${Number(c.total) || 0}`)))
      .child(div().flex_none().text_size(TEXT_BODY).font_weight(700).child("▸"));
    rows.push(elbowCell(press(div().flex_1().min_w(0).child(head), () => go({ mode: "plan", ctx: { kind: "change", name: c.name }, file: null }))));
  });
  return v_flex().id("bridge").size_full().bg(ROLE.bg)
    .child(header(crumbBar(crumbs(place, repo), go), []))
    .child(neck())
    .child(v_flex().id("bridge-rows").w_full().flex_1().min_h(0).overflow_y_scrollbar()
      .when(!changes.length, (el) => el.child(elbowCell(div().flex_1().h(ROW).bg(ROLE.frame).flex().items_center().px(12)
        .text_size(TEXT_BODY).font_weight(700).text_color(ROLE.ink).child(o.data ? "NO OPEN CHANGES" : up(repoNotice(o.error))))))
      .children(rows)
      .child(foot()));
}

function planView(plan, { title = null, crumbs: cs = null, onGo = null, pills = [], error = null, warnings = [], readOnly = false,
  reader = null } = {}) {
  const tasks = (plan.tasks ?? []).map((t) => ({ ...t, topic: plan.topic }));
  const live = new Map(agents().map((a) => [a.address, a]));
  const chosen = shared(OPEN_KEY);
  const openN = chosen && chosen.topic === plan.topic ? chosen.n : current(tasks);

  const warn = (warnings ?? []).filter(Boolean).map(String);
  const cols = !reader;
  const rows = [];
  tasks.forEach((t, i) => {
    if (i > 0) rows.push(line(i, cols));
    rows.push(row(t, openN, live, readOnly, cols));
  });
  const titleEl = cs ? crumbBar(cs, onGo)
    : div().min_w(0).flex_1().truncate().child(up(`${title ?? plan.title ?? plan.topic}${readOnly ? " · READ-ONLY" : ""}`));
  const empty = (cell) => cell(div().flex_1().h(ROW).bg(ROLE.frame).flex().items_center().px(12)
    .text_size(TEXT_BODY).font_weight(700).text_color(ROLE.ink).child("NO TASKS IN PLAN"));
  const list = (cell) => v_flex().id("bridge-rows").w_full().flex_1().min_h(0).overflow_y_scrollbar()
    .when(!tasks.length, (el) => el.child(empty(cell)))
    .children(rows)
    .child(cols ? foot() : h_flex().id("bridge-foot").w_full().flex_1().min_h(INNER).items_stretch()
      .child(fullCell(div().flex_1().bg(ROLE.frame).rounded_bl(INNER))));
  const right = reader
    ? div().id("bridge-col-md").flex_1().min_w(0).h_full().bg(ROLE.neutral).flex().items_end().justify_end().px(10).pb(4)
      .text_color(ROLE.ink).text_size(HEAD).font_weight(700).child(div().truncate().child(`PLAN.MD · ${reader.file}`))
    : columnHeads();
  return v_flex().id("bridge").size_full().bg(ROLE.bg)
    .when(!!error, (el) => el.child(div().w_full().pb(4).text_size(TEXT_MIN).font_weight(700).text_color(ROLE.alert).truncate()
      .child(up(`REPO UNREADABLE: ${error}`))))
    .when(warn.length > 0, (el) => el.child(div().w_full().pb(4).text_size(TEXT_MIN).font_weight(700).text_color(ROLE.alert).truncate()
      .child(up(warn.join(" · ")))))
    .child(header(titleEl, pills, right))
    .child(neck())
    .when(cols, (el) => el.child(list(elbowCell)))
    .when(!cols, (el) => el.child(h_flex().w_full().flex_1().min_h(0).items_stretch()
      .child(v_flex().w(LEFT).flex_none().h_full().child(list(fullCell)))
      .child(div().w(GAP).flex_none())
      .child(readerEl("bridge-plan-md", reader.d, reader.scroll, reader.onLink))));
}

// --- OVERVIEW mode ---------------------------------------------------------------------------------
// PLAN one level up (mockup overview-layout-v2): the arm carries the repo and the briefing; the elbow's rows are
// Vision, the changes, Register and Done, then the capabilities; the cards are the coordinators.

// an oval: filled with `color`, or only outlined (a planned change)
const ovOval = (color, blink = false) => div().w(24).h(14).flex_none().rounded(7).border(color ? 1 : 2).border_color(ROLE.ink)
  .when(!!color, (el) => el.bg(color)).when(blink, (el) => el.loop("opacity", { from: 0.4, to: 1, period: 700 }));

// a small button on the elbow (round ends: "click me"): black with orange text on the orange elbow, orange with
// black text on an open (black) row so it stays visible. The pill sits in a TOUCH × TOUCH (at least) hit box, whose
// press does not reach the row under it.
const ovButton = (id, word, fn, onBlack = false) => h_flex().id(id).h(TOUCH).min_w(TOUCH).flex_none().items_center()
  .justify_center().cursor_pointer().hover((s) => s.opacity(0.85))
  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
  .on_click((_e, cx) => { cx?.stop_propagation?.(); fn(); })
  .child(h_flex().h(32).flex_none().px(14).rounded(16).items_center().bg(onBlack ? ROLE.frame : ROLE.bg)
    .text_size(TEXT_MIN).font_weight(700).text_color(onBlack ? ROLE.ink : ROLE.frame).child(word));

// a card on a row: status strip, then its lines on black; clickable when it opens a terminal
function ovCard(id, color, lines, { blink = false, bar = null, onClick = null } = {}) {
  const el = h_flex().id(id).size_full().gap(8).items_stretch()
    .child(div().w(8).flex_none().bg(color).when(blink, (e) => e.loop("opacity", { from: 0.4, to: 1, period: 700 })))
    .child(v_flex().flex_1().min_w(0).justify_center().py(3)
      .children(lines.map(([text, c, big], k) => div().id(`${id}-l${k}`).text_size(big ? TEXT_BODY : TEXT_MIN).font_weight(700)
        .text_color(c).truncate().child(text)))
      .when(!!bar, (e) => e.child(bar)));
  return onClick ? press(el, onClick) : el;
}

const tickBar = (done, total, color = ROLE.working) => stepBar({ steps_done: done, steps_total: total }, color);

// the coordinator's status (Striker's /status, polled by the sidebar): by its terminal, else by change in this repo
function coordStatus(change, path) {
  let byName = null;
  for (const r of shared(FLEET_KEY)?.repos ?? []) {
    for (const c of r.coordinators ?? []) {
      if (change.agent && c.address === change.agent) return c.status ?? null;
      if (c.change === change.name && (r.path === path || r.space_path === path)) byName = c.status ?? null;
    }
  }
  return byName;
}

// a change's card: NEEDS YOU (the coordinator's question), WORKING (coordinator, its task, the ticks; or a task
// agent or the lead on it, no click), INTERRUPTED (neutral, the last ticked task, no click), READY TO ARCHIVE (gold,
// every task ticked, nobody on it)
function changeCard(c, items, vp, path, i) {
  const cc = coordCard(c, items);
  if (!cc) return null;
  const name = up(c.name);
  const id = `bridge-ov-card-${i}`;
  const coord = c.agent ? (alert) => setBottom({ kind: "terminal", address: c.agent, label: `COORDINATOR · ${name}`, alert }) : null;
  const total = Number(c.total) || 0, done = Number(c.done) || 0;
  if (cc.col === "needs_you") {
    const ask = cc.asks[0]?.title ?? "NEEDS YOU";
    return { col: cc.col, el: ovCard(id, ROLE.alert, [[name, ROLE.text, true], ["COORD ASKS:", ROLE.alert], [ask, ROLE.text]],
      { blink: true, onClick: coord ? () => coord(true) : null }) };
  }
  if (cc.kind === "interrupted") {
    return { col: cc.col, el: ovCard(id, ROLE.neutral, [[name, ROLE.text, true], [interruptedText(c, vp) ?? "INTERRUPTED", ROLE.neutral],
      [`${done}/${total} TICKED · NO COORDINATOR`, ROLE.neutral]], { bar: tickBar(done, total, ROLE.neutral) }) };
  }
  // the task the change is on, for the card's second line (a legacy task has no id: its number); the line is
  // made of the parts there are
  const at = vp ? nowTask(vp.tasks) : null;
  const onTask = at ? `TASK ${at.id || at.n}` : "";
  if (cc.kind === "live") {
    return { col: cc.col, el: ovCard(id, ROLE.working, [[name, ROLE.text, true], [[onTask, "WORKING"].filter(Boolean).join(" · "), ROLE.working],
      [`${done}/${total} TICKED · NO COORDINATOR`, ROLE.neutral]], { bar: tickBar(done, total) }) };
  }
  if (cc.col === "working") {
    const st = coordStatus(c, path);
    const task = typeof st?.task === "string" && st.task.trim() ? up(st.task.trim()) : onTask;
    return { col: cc.col, el: ovCard(id, ROLE.working, [[name, ROLE.text, true], [["COORD", task, "WORKING"].filter(Boolean).join(" · "), ROLE.working],
      ["CLICK: COORDINATOR BELOW", ROLE.neutral]], { bar: tickBar(done, total), onClick: coord ? () => coord(false) : null }) };
  }
  return { col: cc.col, el: ovCard(id, ROLE.done, [[name, ROLE.text, true], [READY_TEXT, ROLE.done],
    [`ALL ${total} TASKS TICKED`, ROLE.done]]) };
}

// one row: the elbow part (head + open body) and its card in one of the three columns; `extra(open)` draws a
// button on the head (it knows whether the head is black). `body` is a function: only the open row's is built.
function ovRow(i, { open, onToggle, oval, label, extra = null, body = null, card = null }) {
  const head = h_flex().id(`bridge-ov-head-${i}`).w_full().h(ROW_OV).flex_none().gap(10).items_center().px(12)
    .bg(open ? ROLE.bg : ROLE.frame).text_color(open ? ROLE.active : ROLE.ink).cursor_pointer()
    .on_click(() => onToggle())
    .child(oval)
    .child(div().flex_1().min_w(0).truncate().text_size(TEXT_BODY).font_weight(700).child(up(label)))
    .when(!!extra, (el) => el.child(extra(open)))
    .child(div().flex_none().text_size(TEXT_BODY).font_weight(700).child(open ? "▾" : "▸"));
  const frame = v_flex().flex_1().min_w(0).bg(ROLE.frame).child(head).when(open && !!body, (el) => el.child(body()));
  return h_flex().id(`bridge-ov-row-${i}`).w_full().flex_none().items_stretch()
    .child(elbowCell(frame))
    .child(div().w(GAP).flex_none())
    .child(h_flex().flex_1().min_w(0).gap(GAP).items_stretch().children(COLUMNS.map(([st]) =>
      v_flex().flex_1().min_w(0).child(card && card.col === st ? card.el : div()))));
}

// an open row's lines: plain black text on the elbow
const ovBody = (i, kids) => v_flex().id(`bridge-ov-body-${i}`).w_full().px(12).pt(4).pb(8).gap(2).text_color(ROLE.ink).children(kids);
const ovLine = (id, text, { now = false, dim = false, size = TEXT_BODY } = {}) => div().id(id).w_full().px(6).py(1).text_size(size)
  .when(now, (el) => el.bg(ROLE.bg).text_color(ROLE.active).font_weight(700).rounded(4))
  .when(dim && !now, (el) => el.text_color(alpha(ROLE.ink, 0.6)))
  .child(text);

// an open change: its table of contents (proposal/design headings), then its tasks with ticks and ◂ NOW
function changeBody(i, c, vp, w) {
  const toc = shared(TOC_KEY);
  const mine = samePlace(toc, w) && toc.change === c.name ? toc : null;
  const kids = [];
  const t = tocLine(mine, vp); // /doc's labelled headings, else /repo's flat toc while /doc loads or fails
  kids.push(ovLine(`bridge-ov-toc-${i}`, t || (mine ? "NO HEADINGS" : "READING CONTENTS …"), { size: TEXT_MIN, dim: true }));
  const tasks = vp?.tasks ?? [];
  const at = nowTask(tasks);
  tasks.forEach((x, k) => {
    const mark = x.state === "done" ? "☑" : "☐";
    kids.push(ovLine(`bridge-ov-task-${i}-${k}`, `${mark} ${x.id} ${x.title}${x === at ? "  ◂ NOW" : ""}`,
      { now: x === at, dim: x.state === "done" }));
  });
  if (!vp) kids.push(ovLine(`bridge-ov-notasks-${i}`, "TASKS: SCANNING REPO …", { size: TEXT_MIN }));
  else if (!tasks.length) kids.push(ovLine(`bridge-ov-notasks-${i}`, "NO TASKS", { size: TEXT_MIN }));
  return ovBody(i, kids);
}

// two pills on a row's head (SPEC ▸ and PLAN ▸)
const ovButtons = (list, onBlack) => h_flex().flex_none().gap(0).items_center()
  .children(list.filter(Boolean).map(([id, word, fn]) => ovButton(id, word, fn, onBlack)));

function overviewView(w, now) {
  const o = overviewHere(w);
  if (!o) return notice("SCANNING …", ROLE.neutral);
  const ov = o.data;
  if (!ov) {
    const text = repoNotice(o.error);
    return notice(text, text === "NO REPO FOR THIS SPACE" ? ROLE.neutral : ROLE.alert);
  }
  const repo = repoName(shared(FLEET_KEY)?.repos ?? [], w.machine, o.path ?? w.cwd);
  const rows = overviewRows(ov);
  const open = openRow(w, rows);
  const toggle = (key) => () => setShared(OV_OPEN_KEY, { machine: w.machine, cwd: w.cwd, key: open === key ? null : key });
  const items = ov.open_items ?? [];

  const els = [];
  rows.forEach((r, i) => {
    if (i > 0) els.push(line(`ov-${i}`));
    const isOpen = open === r.key;
    if (r.kind === "vision") {
      const ctx = r.context;
      const body = () => ovBody(i, [
        ovLine("bridge-ov-lead", ctx?.lead || "NO VISION FOUND (README OR CONTEXT FILE)"),
        ...(ctx?.file ? [ovLine("bridge-ov-vision-file", ctx.file, { size: TEXT_MIN, dim: true })] : []),
      ]);
      els.push(ovRow(i, { open: isOpen, onToggle: toggle(r.key), oval: ovOval(ROLE.ink), label: `VISION · ${ctx?.title || "—"}`, body,
        extra: ctx?.file ? (onBlack) => ovButton("bridge-ov-spec", "SPEC ▸",
          () => goPlace(w, { mode: "spec", ctx: { kind: "vision" }, file: null }), onBlack) : null }));
    } else if (r.kind === "change") {
      const c = r.change;
      const vp = viewPlan(w, c.name);
      const after = afterText(c, vp);
      const ready = changeStatus(c) === "ready" ? READY_TEXT : null;
      const label = [c.name, `${Number(c.done) || 0}/${Number(c.total) || 0}`, after, ready].filter(Boolean).join(" · ");
      els.push(ovRow(i, { open: isOpen, onToggle: toggle(r.key), oval: ovOval(changeColor(c), c.state === "needs_you"), label,
        // SPEC ▸ and PLAN ▸ of a change with a worktree of its own go to that worktree's space (goChange); any
        // other change, and a legacy plan, is read from here
        extra: (onBlack) => ovButtons([
          r.legacy ? null : [`bridge-ov-spec-${i}`, "SPEC ▸", () => goChange(w, { mode: "spec", ctx: { kind: "change", name: c.name }, file: null })],
          [`bridge-ov-plan-${i}`, "PLAN ▸", () => goChange(w, { mode: "plan", ctx: { kind: "change", name: c.name }, file: null })]], onBlack),
        body: () => changeBody(i, c, vp, w), card: changeCard(c, items, vp, o.path ?? w.cwd, i) }));
    } else if (r.kind === "register") {
      const n = r.items.length;
      const body = () => ovBody(i, n ? r.items.map((it, k) => ovLine(`bridge-ov-item-${k}`, itemLabel(it))) : [ovLine("bridge-ov-noitems", "NO OPEN ITEMS")]);
      const card = n ? { col: "needs_you", el: ovCard(`bridge-ov-card-${i}`, ROLE.alert, [[registerSummary(r.items), ROLE.text, true]], { blink: true }) } : null;
      els.push(ovRow(i, { open: isOpen, onToggle: toggle(r.key), oval: ovOval(n ? ROLE.alert : ROLE.neutral, n > 0),
        label: `REGISTER · ${n ? `${n} OPEN ITEM${n > 1 ? "S" : ""}` : "NO OPEN ITEMS"}`, body, card }));
    } else if (r.kind === "capabilities") {
      const miss = new Set(r.missing);
      const body = () => ovBody(i, r.list.map((c, k) => press(ovLine(`bridge-ov-cap-${k}`,
        `→ ${c.path}${Number(c.requirements) ? ` · ${c.requirements} REQ` : ""}${miss.has(c.path) ? " · NOT IN VISION" : ""}`),
      () => goPlace(w, { mode: "spec", ctx: { kind: "capability", path: c.path }, file: null }))));
      const n = r.list.length, m = r.missing.length;
      // neutral; outlined red while the vision does not link every capability
      const oval = div().w(24).h(14).flex_none().rounded(7).bg(ROLE.neutral).border(2).border_color(m ? ROLE.alert : ROLE.ink);
      els.push(ovRow(i, { open: isOpen, onToggle: toggle(r.key), oval,
        label: `CAPABILITIES · ${n}${m ? ` · ${m} NOT IN VISION` : ""}`, body }));
    } else if (r.kind === "done") {
      const list = newestFirst(r.archived);
      const body = () => ovBody(i, list.length ? list.map((a, k) => {
        const el = ovLine(`bridge-ov-arch-${k}`, `☑ ${a.name}${isArchiveDate(a.date) ? ` · ${a.date}` : ""}`);
        // an archive folder without a date has no path to read: listed, not pressable
        return isArchiveDate(a.date) ? press(el, () => goPlace(w, { mode: "spec", ctx: { kind: "change", name: a.name, archived: a.date }, file: null })) : el;
      })
        : [ovLine("bridge-ov-noarch", "NOTHING ARCHIVED YET")]);
      const sum = doneSummary(list);
      const card = sum ? { col: "done", el: ovCard(`bridge-ov-card-${i}`, ROLE.done, [[sum, ROLE.text, true]]) } : null;
      els.push(ovRow(i, { open: isOpen, onToggle: toggle(r.key), oval: ovOval(list.length ? ROLE.done : ROLE.neutral),
        label: `DONE · ${list.length ? list.map((a) => a.name).join(" · ") : "NONE"}`, body, card }));
    }
  });

  const warn = [...(ov.warnings ?? []).filter(Boolean).map(String)];
  const arm = v_flex().id("bridge-title").w(LEFT).h_full().flex_none().bg(ROLE.frame).rounded_tl(OUTER)
    .justify_center().pl(OUTER).pr(12).text_color(ROLE.ink)
    .child(div().min_w(0).truncate().text_size(TITLE).font_weight(700).child(up(repo)))
    .child(div().min_w(0).truncate().text_size(TEXT_BODY).child(briefingLine(ov.briefing, now ?? Date.now())))
    .child(div().id("bridge-ov-commits").min_w(0).truncate().text_size(TEXT_MIN).child(commitsLine(ov.briefing)));
  return v_flex().id("bridge").size_full().bg(ROLE.bg)
    .when(!!o.error, (el) => el.child(div().w_full().pb(4).text_size(TEXT_MIN).font_weight(700).text_color(ROLE.alert).truncate()
      .child(up(`OVERVIEW UNREADABLE: ${o.error}`))))
    .when(warn.length > 0, (el) => el.child(div().w_full().pb(4).text_size(TEXT_MIN).font_weight(700).text_color(ROLE.alert).truncate()
      .child(up(warn.join(" · ")))))
    .child(h_flex().w_full().h(ARM_OV).flex_none().gap(GAP)
      .child(arm)
      .child(columnHeads()))
    .child(neck())
    .child(v_flex().id("bridge-rows").w_full().flex_1().min_h(0).overflow_y_scrollbar()
      .children(els)
      .child(foot()));
}

// The bottom field's rule (its own layout block, so it stays while the block under it shows a terminal): its
// label, and a round ◂ REPO button while a terminal is shown.
export function bridgeRule(_now) {
  const b = shared(BOTTOM_KEY);
  const term = b?.kind === "terminal";
  const color = ruleColor(b);
  return h_flex().id("bridge-rule").size_full().bg(ROLE.bg).gap(6).items_center()
    .child(div().w(18).h(2).flex_none().bg(color))
    .child(div().flex_none().text_size(TEXT_MIN).font_weight(700).text_color(color).child(term ? up(b.label) : "REPO"))
    .child(div().flex_1().h(2).bg(color))
    .when(term, (el) => el.child(press(h_flex().id("bridge-back").h(TOUCH).min_w(TOUCH).flex_none().px(16).rounded(TOUCH / 2)
      .bg(ROLE.frame).items_center().justify_center().text_size(TEXT_MIN).font_weight(700).text_color(ROLE.ink).child("◂ REPO"),
    () => setBottom({ kind: "repo" }))));
}

// --- the REPO tree --------------------------------------------------------------------------------

// Herdr's zoom scales element px but not path geometry nor on_size_change sizes (as blueprint found): the tree
// is laid out in layout px and its paths scaled by the zoom.
const zoomOf = () => { const z = Number(settings()?.zoom); return z > 0 ? z : 1; };

function circle(b, x, y, r) {
  return b.move_to(x + r, y).arc_to(r, r, 0, false, true, x - r, y).arc_to(r, r, 0, false, true, x + r, y).close();
}

// The tree for a /repo graph in a box `width` × `height` (layout px).
export function drawTree(graph, width, height = 132, opts = {}) {
  const k = zoomOf();
  const t = treeLayout(graph, { width, height, plans: opts.plans ?? [], topic: opts.topic ?? null });
  const layer = (path, color) => div().absolute().left(0).top(0).w(width).h(height).child(window.paint_path(path, color));
  const kids = [];
  // NOW: a dotted rule and its tag
  const nowRule = PathBuilder.stroke(1 * k).dash_array(DOTS.map((v) => v * k)).move_to(t.nowX * k, NOW_H * k).line_to(t.nowX * k, height * k);
  kids.push(layer(nowRule.build(), ROLE.frame));
  for (const s of t.strokes) {
    let b = PathBuilder.stroke(s.width * k);
    if (s.dash) b = b.dash_array(s.dash.map((v) => v * k));
    for (const g of s.segs) {
      const [[x1, y1], [x2, y2]] = g.pts;
      b = b.move_to(x1 * k, y1 * k);
      if (g.kind === "curve") {
        const mx = (x1 + x2) / 2;
        b = b.cubic_bezier_to(x2 * k, y2 * k, mx * k, y1 * k, mx * k, y2 * k);
      } else b = b.line_to(x2 * k, y2 * k);
    }
    kids.push(layer(b.build(), alpha(s.color, s.alpha)));
  }
  for (const m of t.marks) {
    if (m.fill) { kids.push(layer(circle(PathBuilder.fill(), m.x * k, m.y * k, m.r * k).build(), alpha(m.fill, m.alpha))); continue; }
    kids.push(layer(circle(PathBuilder.fill(), m.x * k, m.y * k, m.r * k).build(), ROLE.bg));
    let b = PathBuilder.stroke((m.dash ? 1.5 : 2.5) * k);
    if (m.dash) b = b.dash_array([2 * k, 2 * k]);
    kids.push(layer(circle(b, m.x * k, m.y * k, m.r * k).build(), alpha(m.ring, m.alpha)));
  }
  // the lane labels: MAIN left of the trunk, a change's label where its branch starts (right-aligned)
  for (const l of t.labels) {
    kids.push(div().absolute().left(l.x).top(l.y).w(l.w).h(LABEL_H).overflow_hidden().flex().items_center()
      .when(l.align === "right", (el) => el.justify_end())
      .text_size(LABEL_TEXT).font_weight(700).text_color(alpha(l.color, l.alpha))
      .child(div().min_w(0).truncate().whitespace_nowrap().child(l.text)));
  }
  if (t.hidden) {
    kids.push(div().absolute().right(4).bottom(2).px(8).rounded(9).bg(ROLE.neutral).text_size(TEXT_MIN).font_weight(700)
      .text_color(ROLE.ink).child(`+${t.hidden} LANE${t.hidden > 1 ? "S" : ""}`));
  }
  kids.push(div().absolute().left(t.nowX - 22).top(0).w(44).h(NOW_H).bg(ROLE.frame).flex().items_center().justify_center()
    .text_size(TEXT_MIN).font_weight(700).text_color(ROLE.ink).child("NOW"));
  return div().id("bridge-tree").relative().w(width).h(height).overflow_hidden().children(kids);
}

// The bottom block while it shows the tree. `box` is the copy's own { w, h } (real px from on_size_change).
export function bridgeBottom(_now, box = {}) {
  const k = zoomOf();
  const w = (box.w ?? 0) / k, h = (box.h ?? 0) / k;
  const where_ = where();
  const r = shared(REPO_KEY);
  const mine = where_ && samePlace(r, where_) ? r : null;
  const graph = mine?.data?.graph ?? mine?.data?.view?.graph ?? null;
  const msg = (text, color) => div().size_full().flex().items_center().justify_center().text_size(TEXT_BODY).font_weight(700)
    .text_color(color).child(text);
  let body;
  if (!where_) body = msg("NO FOLDER FOR THIS SPACE", ROLE.neutral);
  else if (!mine) body = msg("SCANNING REPO …", ROLE.neutral);
  else if (!graph && mine.error && repoNotice(mine.error) === "NO REPO FOR THIS SPACE") body = msg("NO REPO FOR THIS SPACE", ROLE.neutral);
  else if (!graph) body = msg(up(`REPO UNREADABLE: ${mine.error ?? "NO TREE IN ANSWER"}`), ROLE.alert);
  else if (w > 0 && h > 0) {
    const st = shared(SPACE_KEY);
    const topic = samePlace(st, where_) ? st.data?.plan?.topic ?? st.data?.topic ?? null : null;
    body = drawTree(graph, w, h, { plans: mine.data?.view?.plans ?? [], topic });
  } else body = div();
  return div().id("bridge-bottom").size_full().bg(ROLE.bg).relative()
    .on_size_change((size, cx) => {
      if (size.width !== box.w || size.height !== box.h) { box.w = size.width; box.h = size.height; cx.notify(); }
    })
    .child(body)
    .when(!!(graph && mine?.error), (el) => el.child(div().absolute().right(0).bottom(0).px(4).bg(ROLE.bg).text_size(TEXT_MIN)
      .font_weight(700).text_color(ROLE.alert).child(up(`REPO UNREADABLE: ${mine.error}`))));
}
