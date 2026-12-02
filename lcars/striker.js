// Striker's board for the LCARS frame: every repo of Striker's fleet as an LCARS
// column, with its lead's live status, its phase, progress and what waits on the person.
// The data comes from `striker serve` (127.0.0.1:7522/status, the same answer Striker reads), polled by the
// sidebar and kept in shared state "striker.fleet", so every part of the frame shows the same.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, run, shared, setShared, spaces, layout, checking } from "herdr";
import { parseAddress } from "./addr.js";
import { withPromptTerminal } from "./prompt.js";
import { stardate } from "./stardate.js";
import { ROLE, STATUS, WORD, TEXT_MIN, TEXT_BODY, TOUCH } from "./palette.js";
import { KIND, boardCoords, asker, headLine } from "./board.js";
import { crewEntry, strikerSelf, shortTokens } from "./space.js";
import { openSpec, setLayout } from "./bridge.js";

import { FLEET_KEY, VIEW_KEY } from "./keys.js";
export { FLEET_KEY, VIEW_KEY };
export const POLL = 20000;
const STATUS_URL = "http://127.0.0.1:7522/status";

const PHASES = [["design", "DESIGN"], ["plan", "PLAN"], ["implement", "BUILD"], ["review", "REVIEW"], ["push", "PUSH"]];
const GAP = 4;

const up = (s) => String(s ?? "").toUpperCase();
const two = (n) => String(n).padStart(2, "0");

// --- data ---------------------------------------------------------------------------------------

let asking = 0; // when the last poll started; one at a time across this mod's copies
export async function pollFleet() {
  if (asking && Date.now() - asking < 90000) return;
  // the guard is this poll's own: one that was given up on (a fetch that hangs) must not clear a later poll's
  const mine = asking = Date.now();
  try {
    let data = null, error = null;
    try {
      const r = await fetch(STATUS_URL);
      if (r.ok) {
        try { data = await r.json(); } catch { /* unparsable body, handled below */ }
        if (!data || typeof data !== "object") { data = null; error = "STRIKER SERVE BAD ANSWER"; }
      } else {
        error = `STRIKER SERVE ANSWERED ${r.status}`;
      }
    } catch {
      error = "STRIKER SERVE NOT RUNNING";
    }
    // against what is kept now, not what was kept when the ask went out: the board may have been opened meanwhile
    // (showBoard marks the fleet `pending`), and this answer is the one it waits for
    const prev = shared(FLEET_KEY);
    const next = data
      ? { ok: true, at: Date.now(), updated: data.updated ?? null, repos: data.repos ?? [] }
      : { ...(prev ?? {}), ok: false, error, at: Date.now(), pending: false };
    // Only a visible change is written, so a quiet fleet never redraws the window. What is visible: the payload
    // without the volatile `at`/`updated`; and the scan text (the second of `updated`, STALE), which only the
    // board shows, so it counts only while the board is on screen. Every write redraws every part of the frame.
    const core = (s) => JSON.stringify({ ...(s ?? {}), at: 0, updated: 0, pending: !!s?.pending });
    const onBoard = shared(VIEW_KEY) === "board";
    if (!prev || core(next) !== core(prev) || (onBoard && scanText(next, Date.now()) !== scanText(prev, Date.now()))) setShared(FLEET_KEY, next);
  } finally {
    if (asking === mine) asking = 0;
  }
}

// Striker's crew (names, ranks, model, tokens) for the sidebar's CREW rows, from /crew into shared "striker.crew";
// written only when what the rows show changed (the answer also carries each agent's exact tokens, context and
// last sign of life, which move with every poll while an agent works). Striker not answering keeps the last
// answer for a while (the rows fall back per agent); after CREW_KEEP failed polls it is dropped: its names would
// otherwise stay on whatever terminals later carry those addresses.
export const CREW_KEY = "striker.crew";
const CREW_URL = "http://127.0.0.1:7522/crew";
const CREW_KEEP = 9; // failed polls in a row (three minutes) before the last crew is dropped
let askingCrew = 0;
let crewFails = 0;
const crewShown = (crew) => JSON.stringify((crew?.agents ?? []).map((a) =>
  [a?.address, a?.name, a?.rank, a?.role, a?.repo, a?.model, a?.tokens > 0 ? shortTokens(a.tokens) : ""]));
export async function pollCrew() {
  if (askingCrew && Date.now() - askingCrew < 90000) return;
  const mine = askingCrew = Date.now();
  let ok = false;
  try {
    const r = await fetch(CREW_URL);
    if (!r.ok) return;
    const data = await r.json();
    // `error`: striker serve could not list the terminals; its empty list says nothing about the crew
    if (!data || !Array.isArray(data.agents) || data.error) return;
    ok = true;
    if (crewShown(data) !== crewShown(shared(CREW_KEY))) setShared(CREW_KEY, data);
  } catch { /* striker serve not running or an old one without /crew */ } finally {
    crewFails = ok ? 0 : crewFails + 1;
    if (crewFails === CREW_KEEP && shared(CREW_KEY)) setShared(CREW_KEY, null);
    if (askingCrew === mine) askingCrew = 0;
  }
}

// One repo, merged: the lead's live status from Herdr wins over the script's (it is instant); its coordinators
// (one per change) with theirs. A coordinator that needs the person makes the repo need them too. The status file
// is the lead's own writing, passed on as it is: every field is taken only in the shape it should have.
function view(repo, live, nameOf = () => null) {
  const lead = repo.lead;
  const agent = lead ? live.get(lead.address) : null;
  const state = agent?.status ?? (lead?.state || null);
  const st = repo.status && typeof repo.status === "object" && !repo.status.error ? repo.status : null;
  const needs = (Array.isArray(st?.needs_you) ? st.needs_you : []).filter((n) => n && n.text);
  const coords = boardCoords(repo, live, nameOf);
  const leadNeedy = needs.length > 0 || state === "blocked";
  const leadName = lead ? nameOf(lead.address) : null;
  return { repo, lead, leadName, agent, state, st, needs, coords, leadNeedy, needy: leadNeedy || coords.some((c) => c.needy) };
}

// Striker's crew name of a terminal ({ label: "LCDR PATA", short: "PATA" }), or null while Striker has none
function crewNames() {
  const crew = shared(CREW_KEY);
  return (address) => {
    const e = crewEntry(crew, { address });
    return e?.name ? { label: [e.rank, e.name].filter(Boolean).join(" "), short: e.name } : null;
  };
}

// How many repos need the person, work, or exist. `stale`: the last ask of striker serve failed, so the counts
// are from before and nobody knows whether a lead still waits (the sidebar and the status row say STALE instead
// of calling the person).
export function fleetCounts() {
  const f = shared(FLEET_KEY);
  // no fleet yet: nothing to count, unless the asks have failed from the start (striker serve was not running when
  // the app came up). That is known, and it is not "scanning".
  if (!Array.isArray(f?.repos)) return f?.ok === false ? { need: 0, working: 0, repos: 0, stale: true } : null;
  const live = new Map(agents().map((a) => [a.address, a]));
  const all = f.repos.filter((r) => r && typeof r === "object").map((r) => view(r, live));
  return {
    need: all.filter((v) => v.needy).length,
    working: all.filter((v) => !v.needy && v.state === "working").length,
    repos: all.length,
    stale: f.ok === false,
  };
}

// --- actions ------------------------------------------------------------------------------------

export function showBoard(on) {
  setShared(VIEW_KEY, on ? "board" : null);
  run("layout.select", { stack: "work-view", child: on ? "striker-board" : "main" });
  if (!on) return;
  // The board shows the time of the scan, and the fleet that is kept may be from long ago (it is written only when
  // it changes while the board is hidden). So the board says SCANNING, not that old time with STALE, until the ask
  // that goes out now has answered (pollFleet writes the answer over the mark).
  const f = shared(FLEET_KEY);
  if (f && !waiting(f, Date.now())) setShared(FLEET_KEY, { ...f, pending: Date.now() });
  pollFleet();
}
// Whether the board still waits for the ask it started when it was opened (`pending`: when that was). Not for ever:
// an ask that gets no answer at all (striker serve takes the connection and says nothing) is given up on after
// SCAN_WAIT, and the board shows what it has, marked STALE.
const SCAN_WAIT = 30000;
const waiting = (f, now) => typeof f?.pending === "number" && now - f.pending < SCAN_WAIT;
// Striker: the Claude with the label striker.self (e.g. as the lead of herdr-mods), else the one in the space STRIKER
const strikerAgent = () => {
  const self = strikerSelf(terminals(), agents().map((a) => a.address));
  if (self) {
    const want = parseAddress(self);
    return agents().find((a) => { const p = parseAddress(a.address, a.machine); return p.id === want.id && p.machine === want.machine; })
      ?? { address: self };
  }
  return agents().find((a) => up(a.space_name) === "STRIKER");
};

// Point the layout's striker-prompt block at Striker's current terminal (it changes when Striker is restarted).
// Only Striker on this computer: a layout block shows local terminals by their bare id.
export function fixStrikerPrompt() {
  if (checking()) return;
  const a = strikerAgent();
  if (!a) return;
  const { machine, id } = parseAddress(a.address, a.machine);
  if (machine) return;
  const next = withPromptTerminal(layout(), id);
  if (next) setLayout(next); // not layout.set as it is: the file must not keep the board or the Bridge as shown
}
// On the board, Striker's prompt sits under it (the layout's striker-prompt block): give it the keyboard.
// Elsewhere, go to Striker's own pane.
const talkToStriker = () => {
  const a = strikerAgent();
  if (a && shared(VIEW_KEY) === "board") { run("pane.focus", { terminal: a.address }); return; }
  if (a) { showBoard(false); run("agent.focus", { terminal: a.address }); return; }
  const s = spaces().find((s) => up(s.name) === "STRIKER");
  if (s) { showBoard(false); run("space.select", { id: s.id }); }
};
const focusLead = (address) => { showBoard(false); run("agent.focus", { terminal: address }); };

// A needs_you entry: with `spec` (the path of the document to accept) the asker's space with its Bridge at that
// document (bridge.js openSpec, which also hides the board). Without one, with no space for the asker, or with a
// path that is no Markdown file of the asker's repo: the asker's terminal.
function openNeed(address, n) {
  if (typeof n?.spec === "string" && address) {
    const want = parseAddress(address);
    const a = agents().find((x) => { const p = parseAddress(x.address, x.machine); return p.id === want.id && p.machine === want.machine; });
    if (a?.space && openSpec(a.space, n.spec, () => focusLead(address))) return;
  }
  focusLead(address);
}

// --- drawing ------------------------------------------------------------------------------------

function ago(iso, now) {
  const t = Date.parse(iso ?? "");
  if (!t) return null;
  const m = Math.max(0, Math.round((now - t) / 60000));
  if (m < 1) return "JUST NOW";
  if (m < 60) return `${m} MIN AGO`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} H AGO` : `${Math.round(h / 24)} DAYS AGO`;
}

const press = (el, fn) => el.cursor_pointer().hover((s) => s.opacity(0.85)).on_click(() => fn());
const label = (text, color) => div().text_size(TEXT_MIN).font_weight(700).text_color(color ?? ROLE.label).child(up(text));

// a slab with its label bottom-right, the LCARS way
function slab(id, color, text, h, extra) {
  const el = div().id(id).w_full().h(h).flex_none().bg(color).flex().items_end().justify_end().px(10).pb(2)
    .text_color(ROLE.ink).text_size(15).font_weight(700).child(up(text));
  return extra ? extra(el) : el;
}

function phaseRow(id, phase) {
  const at = PHASES.findIndex(([p]) => p === phase);
  return h_flex().w_full().h(24).flex_none().gap(GAP).children(PHASES.map(([p, word], i) => {
    const color = i === at ? ROLE.active : at >= 0 && i < at ? ROLE.frame3 : ROLE.track;
    return div().id(`${id}-phase-${p}`).flex_1().h_full().bg(color).flex().items_center().justify_center()
      .text_size(TEXT_MIN).font_weight(700).text_color(i === at || (at >= 0 && i < at) ? ROLE.ink : ROLE.neutral).child(word);
  }));
}

function progressRow(id, progress) {
  const total = Math.max(0, Math.min(40, Number(progress?.total) || 0));
  const done = Math.max(0, Math.min(total, Number(progress?.done) || 0));
  if (!total) return null;
  return h_flex().w_full().h(16).flex_none().gap(2).items_center()
    .children(Array.from({ length: total }, (_, i) => div().id(`${id}-seg-${i}`).flex_1().h_full()
      .bg(i < done ? ROLE.working : ROLE.track).when(i === 0, (e) => e.rounded_l(8)).when(i === total - 1, (e) => e.rounded_r(8))))
    .child(div().flex_none().pl(6).text_size(TEXT_MIN).font_weight(700).text_color(ROLE.working).child(`${two(done)}/${two(total)}`));
}

// what people read; name stays the key (ids, lead label, status file)
const title = (repo) => repo.title || repo.name;

// a status file's text as text: a string or a number as it is, anything else (an object, a list) not at all
const words = (v) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
// "UPDATED 5 MIN AGO", or nothing for a time that cannot be read
const updated = (iso, now) => { const a = ago(iso, now); return a ? `UPDATED ${a}` : null; };

function column(v, now) {
  const { repo, lead, state, st, needs, needy } = v;
  const id = `striker-${repo.name}`;
  const phase = words(st?.phase) || null;
  const task = words(st?.task);
  // a finished task is done, whatever its lead does now
  const head = needy ? ROLE.alert : phase === "done" ? ROLE.done : STATUS[state] ?? ROLE.neutral;
  const word = phase === "done" ? "COMPLETE" : WORD[state] ?? up(state ?? "UNKNOWN");
  // the small line names who asks (crew name, and the change when a coordinator asks), else the lead and its state
  const who = headLine({ lead: lead ? { name: v.leadName?.label ?? null } : null, leadNeedy: v.leadNeedy, word, coords: v.coords });
  const header = div().id(`${id}-head`).w_full().h(76).flex_none().bg(head).rounded_tl(24).rounded_tr(8)
    .flex().flex_col().justify_end().items_end().gap(2).px(12).pb(4).text_color(ROLE.ink).font_weight(700)
    .when(needy, (e) => e.loop("opacity", { from: 0.55, to: 1, period: 900 }))
    // a click goes to whoever asks, else to the lead
    .when(!!asker({ lead, leadNeedy: v.leadNeedy, coords: v.coords }), (e) =>
      press(e, () => focusLead(asker({ lead, leadNeedy: v.leadNeedy, coords: v.coords }))))
    .child(div().text_size(TEXT_MIN).child(who))
    .child(div().text_size(30).child(up(title(repo))));

  // the body scrolls when a repo has more questions and notes than the column is tall
  const body = v_flex().id(`${id}-body`).w_full().flex_1().min_h(0).overflow_y_scrollbar().gap(10).p(10).border_l(14).border_color(head)
    // what waits on the person comes first
    .when(needs.length > 0, (e) => e.child(v_flex().w_full().gap(GAP).children(needs.map((n, i) =>
      h_flex().id(`${id}-need-${i}`).w_full().gap(8).items_start()
        .when(!!lead?.address, (e) => press(e, () => openNeed(lead.address, n)))
        .child(div().flex_none().w(86).h(24).bg(ROLE.alert).flex().items_center().justify_center()
          .text_size(TEXT_MIN).font_weight(700).text_color(ROLE.ink).child(KIND[n.kind] ?? up(n.kind ?? "FRAGE")))
        .child(div().flex_1().min_w(0).text_size(TEXT_BODY).text_color(ROLE.text).child(String(n.text)))))))
    .when(!!phase && phase !== "idle" && phase !== "done", (e) => e.child(v_flex().w_full().gap(4)
      .child(label("phase", ROLE.label)).child(phaseRow(id, phase))))
    .child(v_flex().w_full().gap(2)
      .child(label("task", ROLE.label))
      .child(div().w_full().text_size(16).text_color(task ? ROLE.text : ROLE.neutral).child(task || "NO TASK")))
    // the row only when there is one to draw (progressRow's own test)
    .when(Number(st?.progress?.total) > 0, (e) => e.child(v_flex().w_full().gap(4).child(label("progress", ROLE.label)).child(progressRow(id, st.progress))))
    .when(!!words(st?.note), (e) => e.child(v_flex().w_full().gap(2).child(label("status", ROLE.label))
      .child(div().w_full().text_size(TEXT_BODY).text_color(ROLE.text).child(words(st.note)))))
    .when(!!repo.status?.error, (e) => e.child(div().w_full().text_size(TEXT_MIN).text_color(ROLE.alert).child(up(`STATUS: ${repo.status.error}`))))
    .when(!st && !repo.status?.error && !!lead, (e) => e.child(div().text_size(TEXT_MIN).text_color(ROLE.neutral).child("NO STATUS FILE YET")));

  const leadLine = lead
    ? h_flex().id(`${id}-lead`).w_full().h(TOUCH).flex_none().gap(6).items_center()
      .child(div().w(14).h_full().bg(STATUS[state] ?? ROLE.neutral).rounded_l(15)
        .when(state === "blocked", (e) => e.loop("opacity", { from: 0.4, to: 1, period: 700 })))
      .child(v_flex().flex_1().min_w(0)
        .child(div().text_size(TEXT_MIN).font_weight(700).text_color(ROLE.text).truncate()
          .child(`${v.leadName?.label ?? "LEAD"} · ${WORD[state] ?? up(state ?? "")}`))
        .child(div().text_size(TEXT_MIN).text_color(ROLE.neutral).truncate()
          .child(up([lead.address, words(lead.msg), updated(st?.updated, now)].filter(Boolean).join(" · ")))))
      .when(true, (e) => press(e, () => focusLead(lead.address)))
    : slab(`${id}-nolead`, ROLE.neutral, "no lead · ask striker", 30);

  // the repo's coordinators, one per change, each with what it asks the person; a status error keeps it listed
  const coordLines = v.coords.map((c, k) => v_flex().id(`${id}-coord-${k}`).w_full().flex_none().gap(GAP)
    .child(h_flex().id(`${id}-coord-${k}-line`).w_full().h(TOUCH).flex_none().gap(6).items_center()
      .child(div().w(14).h_full().bg(c.color).rounded_l(15)
        .when(c.needy, (e) => e.loop("opacity", { from: 0.4, to: 1, period: 700 })))
      .child(v_flex().flex_1().min_w(0)
        .child(div().text_size(TEXT_MIN).font_weight(700).text_color(ROLE.text).truncate().child(c.label))
        .child(div().text_size(TEXT_MIN).text_color(ROLE.neutral).truncate()
          .child(up([c.address, c.worktree, c.task, c.error ? `STATUS: ${c.error}` : null, updated(c.updated, now)]
            .filter(Boolean).join(" · ")))))
      .when(!!c.address, (e) => press(e, () => focusLead(c.address))))
    .children(c.needs.map((n, i) => h_flex().id(`${id}-coord-${k}-need-${i}`).w_full().gap(8).items_start().pl(20)
      .when(!!c.address, (e) => press(e, () => openNeed(c.address, n)))
      .child(div().flex_none().w(86).h(24).bg(ROLE.alert).flex().items_center().justify_center()
        .text_size(TEXT_MIN).font_weight(700).text_color(ROLE.ink).child(KIND[n.kind] ?? up(n.kind ?? "FRAGE")))
      .child(div().flex_1().min_w(0).text_size(TEXT_BODY).text_color(ROLE.text).child(String(n.text))))));

  return v_flex().id(id).flex_1().min_w(220).h_full().gap(GAP)
    .child(header)
    .child(body)
    .child(leadLine)
    .children(coordLines)
    .child(div().w_full().h(18).flex_none().bg(head).rounded_bl(18));
}

// SCAN time comes from the report's own `updated`; old or failed data is marked STALE. While the board waits for
// the ask it started when it was opened (`pending`), it says so, for SCAN_WAIT at most.
function scanText(f, now) {
  if (!f?.at || waiting(f, now)) return "SCANNING";
  const t = Date.parse(f.updated ?? "") || f.at;
  const stale = f.ok === false || now - t > 60000;
  return `SCAN ${stardate(t)}${stale ? " · STALE" : ""}`;
}

export function board(now) {
  const f = shared(FLEET_KEY);
  // live agents with the cwd of their pane (agents() has none): a coordinator line names its worktree folder
  const cwds = new Map(panes().filter((p) => p.terminal).map((p) => [p.terminal, p.cwd ?? null]));
  const live = new Map(agents().map((a) => [a.address, { ...a, cwd: a.cwd ?? cwds.get(a.address) ?? null }]));
  const all = (Array.isArray(f?.repos) ? f.repos : []).filter((r) => r && typeof r === "object").map((r) => view(r, live, crewNames()));
  const header = h_flex().w_full().h(56).flex_none().gap(GAP)
    .child(div().id("striker-title").flex_1().h_full().bg(ROLE.frame).rounded_tl(28).flex().items_end().justify_between()
      .px(14).pb(4).text_color(ROLE.ink).font_weight(700)
      .child(div().text_size(TEXT_MIN).child(scanText(f, now)))
      .child(div().text_size(30).child("STRIKER · FLEET OPERATIONS")))
    .child(slab("striker-talk", ROLE.frame3, "talk to striker", 56, (e) => press(e.w(150).ml(12).rounded(28).pr(28), talkToStriker)))
    .child(slab("striker-terminals", ROLE.neutral, "terminals", 56, (e) => press(e.w(130).rounded(28).pr(28), () => showBoard(false))
      .hover((s) => s.bg(ROLE.hover))));

  const columns = !f
    ? div().flex_1().text_size(16).text_color(ROLE.neutral).child("SCANNING THE FLEET …")
    : all.length
      // the columns share the width. No sideways scroll: a scrolling row lays its columns out at the width of their
      // longest line, and one repo's long task takes the whole board.
      ? h_flex().id("striker-columns").w_full().flex_1().min_h(0).gap(12).children(all.map((v) => column(v, now)))
      : div().flex_1().text_size(16).text_color(ROLE.neutral).child("NO REPOS FROM STRIKER SERVE");

  return v_flex().id("striker-board").size_full().bg(ROLE.bg).gap(10).pt(4)
    .child(header)
    .when(f?.ok === false && !!f?.error, (e) => e.child(div().text_size(TEXT_MIN).text_color(ROLE.alert).truncate().child(up(`SCAN FAILED: ${f.error}`))))
    .child(columns);
}
