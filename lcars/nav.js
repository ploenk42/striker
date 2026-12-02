// The Bridge's navigation model, pure (no gpui imports, so node can check it: bridge.check.mjs). bridge.js draws.
// A place is where the Bridge stands in a repo: { mode, ctx, file }.
//   mode: "overview" | "spec" | "plan"
//   ctx:  null | { kind: "vision" } | { kind: "capability", path } | { kind: "change", name, archived? }
//         | { kind: "file", file }      (archived: the archive date YYYY-MM-DD of an archived change)
//   file: the repo-relative file SPEC shows, null: the context's first file
// SPEC shows a context (the vision, a capability, a change's proposal, design and deltas); PLAN a change's tasks
// with its plan.md. No document has two places. In: Striker's /overview answer (`ov`) and /repo's plan of a change.

const arr = (x) => (Array.isArray(x) ? x : []);
const up = (s) => String(s ?? "").toUpperCase();

// --- paths ---

const isAbsolute = (p) => p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p);
// a base path's separator: backslash only for a Windows path without forward slashes
const sepOf = (base) => (base.includes("\\") && !base.includes("/") ? "\\" : "/");

// rel joined to base with base's separator; "." and ".." segments resolved; an absolute rel is returned as is
export function joinPath(base, rel) {
  if (isAbsolute(rel)) return rel;
  const sep = sepOf(base);
  const drive = /^[A-Za-z]:/.exec(base)?.[0] ?? "";
  const lead = base.slice(drive.length).match(/^[\\/]/) ? sep : "";
  const parts = base.slice(drive.length).split(/[\\/]+/).filter(Boolean);
  for (const s of rel.split(/[\\/]+/)) {
    if (!s || s === ".") continue;
    if (s === "..") parts.pop();
    else parts.push(s);
  }
  return drive + lead + parts.join(sep);
}

// the folder of a path, with its own separator; a bare file name has the folder "" (the repo's top)
export function dirname(p) {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i > 0 ? p.slice(0, i) : i === 0 ? p.slice(0, 1) : "";
}

const hasScheme = (s) => /^[A-Za-z][A-Za-z0-9+.-]*:/.test(s) && !/^[A-Za-z]:[\\/]/.test(s);

// a repo-relative path as the Bridge compares it: forward slashes, no "./", no "#…" or "?…"
export function normPath(p) {
  return String(p ?? "").trim().replace(/[#?].*$/, "").replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+/g, "/");
}

const baseName = (p) => String(p ?? "").split("/").pop();
const isMarkdown = (p) => /\.md$/i.test(String(p ?? ""));

// an archive date as Striker reports it for a dated archive folder (an undated one is "unknown" and has no path)
export const isArchiveDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d ?? ""));

// A document path as an agent wrote it (a needs_you entry's `spec`), made relative to the repo at `top`: an
// absolute path inside the repo loses the repo's folder (compared without case on a Windows drive). null: no
// Markdown file, a URL, a path outside the repo, or one that climbs out with "..".
export function repoRelative(path, top = "") {
  if (typeof path !== "string" || !path.trim() || hasScheme(path.trim())) return null;
  let p = normPath(path);
  // judged as it will be used: `\docs\x.md` is "/docs/x.md" once its slashes are turned, and that is absolute
  if (isAbsolute(p)) {
    const t = normPath(top).replace(/\/+$/, "");
    if (!t) return null;
    const drive = /^[A-Za-z]:/.test(t);
    const inside = drive ? p.toLowerCase().startsWith(`${t.toLowerCase()}/`) : p.startsWith(`${t}/`);
    if (!inside) return null;
    p = p.slice(t.length + 1);
  }
  if (!p || !isMarkdown(p) || p.split("/").includes("..")) return null;
  return p;
}

// The worktree top a folder lies in: the deepest of `tops` that is the folder itself or holds it, else the folder
// as it is. A space's terminal that stands in a subfolder is still in the same place. Paths with a drive letter
// are compared without case.
export function topOf(cwd, tops) {
  const norm = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  const fold = (p) => (/^[A-Za-z]:/.test(p) ? p.toLowerCase() : p);
  const c = fold(norm(cwd));
  let best = null, bestLen = -1;
  for (const t of arr(tops)) {
    const n = fold(norm(t));
    if (n && (c === n || c.startsWith(`${n}/`)) && n.length > bestLen) { best = t; bestLen = n.length; }
  }
  return best ?? cwd;
}

// --- places ---

// The place for a repo-relative path. null: no path, or a URL.
//   openspec/changes/<c>/plan.md                     → PLAN of change c with plan.md open (file)
//   openspec/changes/<c>/tasks.md                    → PLAN of change c (the task cards)
//   openspec/changes/<c>/<other>                     → SPEC of change c, that file
//   openspec/changes/archive/<date>-<c>/…            → the same for the archived change
//   openspec/specs/<p>/spec.md                       → SPEC of capability p
//   the vision file                                  → SPEC of the vision
//   anything else                                    → SPEC of that file
export function placeFor(path, visionFile = null) {
  if (path == null || typeof path !== "string" || !path.trim() || hasScheme(path.trim())) return null;
  const p = normPath(path);
  if (!p) return null;
  if (visionFile && p === normPath(visionFile)) return { mode: "spec", ctx: { kind: "vision" }, file: null };
  let m = /^openspec\/changes\/archive\/(\d{4}-\d{2}-\d{2})-([^/]+)\/(.+)$/.exec(p);
  if (m) {
    const ctx = { kind: "change", name: m[2], archived: m[1] };
    if (m[3] === "plan.md") return { mode: "plan", ctx, file: p };
    if (m[3] === "tasks.md") return { mode: "plan", ctx, file: null };
    return { mode: "spec", ctx, file: p };
  }
  m = /^openspec\/changes\/([^/]+)\/(.+)$/.exec(p);
  if (m && m[1] !== "archive") {
    const ctx = { kind: "change", name: m[1] };
    if (m[2] === "plan.md") return { mode: "plan", ctx, file: p };
    if (m[2] === "tasks.md") return { mode: "plan", ctx, file: null };
    return { mode: "spec", ctx, file: p };
  }
  m = /^openspec\/specs\/(.+)\/spec\.md$/.exec(p);
  if (m) return { mode: "spec", ctx: { kind: "capability", path: m[1] }, file: null };
  return { mode: "spec", ctx: { kind: "file", file: p }, file: p };
}

export function sameCtx(a, b) {
  if (!a || !b || a.kind !== b.kind) return !a && !b;
  return (a.name ?? null) === (b.name ?? null) && (a.path ?? null) === (b.path ?? null)
    && (a.archived ?? null) === (b.archived ?? null) && (a.file ?? null) === (b.file ?? null);
}

// a change's folder
export const changeDir = (ctx) => ctx.archived ? `openspec/changes/archive/${ctx.archived}-${ctx.name}` : `openspec/changes/${ctx.name}`;

// the capability paths a change's deltas touch: /repo's plan, else /overview's inventory
export function changeCaps(ctx, ov, plan = null) {
  if (Array.isArray(plan?.capabilities)) return plan.capabilities.filter(Boolean);
  const inv = ov?.inventory ?? {};
  const list = ctx?.archived ? arr(inv.archived).filter((a) => a?.date === ctx.archived) : arr(inv.changes);
  return arr(list.find((c) => c?.name === ctx?.name)?.capabilities).filter(Boolean);
}

// The files SPEC lists for a context: [{ label, file, cap? }]. A change: PROPOSAL, DESIGN (unless /repo's plan
// says it has none), one DELTA per capability its deltas touch. plan.md is not here: it lives in PLAN. A legacy
// plan (docs/superpowers, `plan.legacy`) has no change folder: its spec alone, when it has one.
export function contextFiles(ctx, ov, plan = null) {
  if (!ctx) return [];
  if (ctx.kind === "vision") return ov?.context?.file ? [{ label: "VISION", file: ov.context.file }] : [];
  if (ctx.kind === "capability") return [{ label: up(ctx.path), file: `openspec/specs/${ctx.path}/spec.md` }];
  if (ctx.kind === "change") {
    if (plan?.legacy) return plan.spec ? [{ label: "SPEC", file: normPath(plan.spec) }] : [];
    const dir = changeDir(ctx);
    const out = [{ label: "PROPOSAL", file: `${dir}/proposal.md` }];
    if (!plan || plan.spec) out.push({ label: "DESIGN", file: plan?.spec ? normPath(plan.spec) : `${dir}/design.md` });
    for (const c of changeCaps(ctx, ov, plan)) out.push({ label: `DELTA · ${up(c)}`, file: `${dir}/specs/${c}/spec.md`, cap: c });
    return out;
  }
  if (ctx.kind === "file") return [{ label: up(baseName(ctx.file)), file: ctx.file }];
  return [];
}

// The file SPEC opens for a context when none is picked: a change's DESIGN (else PROPOSAL), else the only file.
export function firstFile(ctx, ov, plan = null) {
  const files = contextFiles(ctx, ov, plan);
  if (ctx?.kind === "change") return (files.find((f) => f.label === "DESIGN") ?? files[0])?.file ?? null;
  return files[0]?.file ?? null;
}

// The plan text PLAN shows beside the tasks: an OpenSpec change's plan.md, a legacy plan's own file (/repo's
// `plan.plan`); null when a legacy plan names none.
export function planFile(ctx, plan = null) {
  if (ctx?.kind !== "change") return null;
  if (plan?.legacy) return plan.plan ? normPath(plan.plan) : null;
  return `${changeDir(ctx)}/plan.md`;
}

// The changes whose deltas touch a capability: open ones by name, archived ones newest first. `plans` (/repo's
// view.plans, every change with its capabilities) is the whole list; without it /overview's inventory, which
// holds only the newest archived changes. An archive folder without a date ("unknown") has none to sort by and
// comes last, as in OVERVIEW's list (overview.js newestFirst).
export function changedBy(cap, ov, plans = null) {
  const touches = (c) => arr(c?.capabilities).includes(cap);
  const byDate = (a, b) => (Number(isArchiveDate(b.date)) - Number(isArchiveDate(a.date))) || String(b.date).localeCompare(String(a.date));
  if (Array.isArray(plans)) {
    const mine = plans.filter((p) => p?.topic && !p.legacy && touches(p));
    return { open: mine.filter((p) => !p.archived).map((p) => p.topic),
      archived: mine.filter((p) => p.archived).map((p) => ({ name: p.topic, date: p.archived })).sort(byDate) };
  }
  const inv = ov?.inventory ?? {};
  const open = arr(inv.changes).filter((c) => c?.name && touches(c)).map((c) => c.name);
  const archived = arr(inv.archived).filter((c) => c?.name && touches(c)).map((c) => ({ name: c.name, date: c.date ?? "" })).sort(byDate);
  return { open, archived };
}

// The vision's links to capability specs that exist (linked), and the capabilities it does not link (missing). A
// vision without `links` comes from a striker serve older than this mod: then nothing is known to be missing.
export function visionSpecs(ov) {
  const caps = arr(ov?.inventory?.capabilities).map((c) => c?.path).filter(Boolean);
  const have = new Set(caps);
  const linked = arr(ov?.context?.links).filter((l) => l?.path && have.has(l.path)).map((l) => ({ title: l.title || l.path, path: l.path }));
  const seen = new Set(linked.map((l) => l.path));
  const unknown = !!ov?.context && !Array.isArray(ov.context.links);
  return { linked, missing: unknown ? [] : caps.filter((p) => !seen.has(p)) };
}

const ctxLabel = (ctx) => {
  switch (ctx?.kind) {
    case "vision": return "VISION";
    case "capability": return up(ctx.path);
    case "change": return up(ctx.name) + (ctx.archived ? ` · ${ctx.archived}` : "");
    case "file": return up(baseName(ctx.file));
    default: return "";
  }
};

// The breadcrumbs: [{ text, to }] with `to` a place (null: not pressable). REPO leads to OVERVIEW, the context to
// SPEC of that context; then the open file's label (a change's) or PLAN. PLAN without a change: PICK A CHANGE.
export function crumbs(place, repo, fileLabel = null) {
  const out = [{ text: up(repo || "REPO"), to: { mode: "overview", ctx: null, file: null } }];
  if (!place || place.mode === "overview") return out;
  if (!place.ctx) { out.push({ text: "PICK A CHANGE", to: null }); return out; }
  const home = { mode: "spec", ctx: place.ctx, file: null };
  const atHome = place.mode === "spec" && !place.file;
  const hasFiles = place.ctx.kind === "change";
  out.push({ text: ctxLabel(place.ctx), to: atHome && !hasFiles ? null : home });
  if (place.mode === "plan") out.push({ text: "PLAN", to: null });
  else if (hasFiles && fileLabel) out.push({ text: up(fileLabel), to: null });
  return out;
}

// Another mode from a place: a change stays between SPEC and PLAN (an archived one too); SPEC of anything else keeps
// its context; PLAN of a non-change has no change (PICK A CHANGE); OVERVIEW has no context.
export function switchMode(place, mode) {
  if (mode === "overview") return { mode, ctx: null, file: null };
  const ctx = place?.ctx ?? null;
  if (ctx?.kind === "change") return { mode, ctx, file: null };
  if (mode === "spec") return { mode, ctx: ctx ?? { kind: "vision" }, file: place?.mode === "spec" ? place.file ?? null : null };
  return { mode, ctx: null, file: null };
}

// The links that may leave the Bridge for the system's opener: a web page or a mail. Nothing else does: a click in a
// document an agent wrote must not start a program (file:, a program's own scheme).
const OUTSIDE = /^(https?|mailto):/i;

// Where a link inside a shown file goes: a place in this repo for a Markdown file (relative to the file's folder),
// or { outside } for a web or mail link. null (the click does nothing): an anchor, an empty link, any other
// scheme, or a repo file that is no Markdown (the Bridge reads only Markdown).
export function linkTarget(currentFile, href, visionFile = null) {
  const h = String(href ?? "").trim();
  if (!h || h.startsWith("#")) return null;
  if (hasScheme(h)) return OUTSIDE.test(h) ? { outside: h } : null;
  const rel = h.replace(/[#?].*$/, "");
  if (!rel) return null;
  const target = rel.startsWith("/") ? rel.slice(1) : joinPath(dirname(normPath(currentFile ?? "")), rel);
  return isMarkdown(normPath(target)) ? placeFor(target, visionFile) : null;
}
