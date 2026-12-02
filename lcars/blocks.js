// Markdown blocks and a block diff for the Bridge's SPEC mode. TextView takes no CSS, so a diff is drawn per
// block: the document is split into headings, paragraphs, lists and fenced code, and each block of the working
// text is "same" or "added" (with `line`, where it starts in the text); the HEAD blocks that are no longer there
// as they were come in as "removed" just before what took their place.
// Plain JS without gpui, so lcars/bridge.check.mjs can test it under node.

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEAD = /^ {0,3}#{1,6}(\s|$)/;
const ITEM = /^ {0,3}([-*+]|\d{1,9}[.)])(\s|$)/;

const lines = (s) => String(s ?? "").replace(/\r\n?/g, "\n").split("\n");

// The blocks of a text with their 1-based line ranges: { start, end, md }.
function blocksOf(s) {
  const ls = lines(s);
  const out = [];
  let cur = null;
  const close = () => { if (cur) out.push({ start: cur.start, end: cur.end, md: cur.md.join("\n") }); cur = null; };
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i];
    const n = i + 1;
    const f = FENCE.exec(l);
    if (f) {
      close();
      cur = { start: n, end: n, md: [l] };
      const mark = f[1][0];
      const len = f[1].length;
      while (++i < ls.length) {
        cur.md.push(ls[i]);
        cur.end = i + 1;
        const g = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(ls[i]);
        if (g && g[1][0] === mark && g[1].length >= len) break;
      }
      close();
    } else if (!l.trim()) {
      close();
    } else if (HEAD.test(l)) {
      close();
      out.push({ start: n, end: n, md: l });
    } else {
      const item = ITEM.test(l);
      if (cur && item && cur.kind !== "list") close();
      if (!cur) cur = { kind: item ? "list" : "para", start: n, end: n, md: [] };
      cur.md.push(l);
      cur.end = n;
    }
  }
  close();
  return out;
}

export function splitBlocks(text) {
  return blocksOf(text).map((b) => b.md);
}

// Where each line of the base stands in the working text, from the hunks (git -U0 numbering: a hunk without old
// lines inserts after old line os, one without new lines deletes after new line ns). to[o] is the line's number
// there, 0 for a line a hunk removed; near[o] then says where that hunk sits in the working text: on its first new
// line, or between two lines (ns + 0.5) when it added none.
function mapLines(n, hs) {
  const to = new Array(n + 2).fill(0);
  const near = new Array(n + 2).fill(0);
  let shift = 0, k = 0;
  for (let o = 1; o <= n; o++) {
    // the hunks that lie wholly before this line have moved it
    while (k < hs.length && (hs[k].ol > 0 ? hs[k].os + hs[k].ol - 1 < o : hs[k].os < o)) { shift += hs[k].nl - hs[k].ol; k++; }
    const h = hs[k];
    if (h && h.ol > 0 && h.os <= o) near[o] = h.nl > 0 ? h.ns : h.ns + 0.5;
    else to[o] = o + shift;
  }
  return { to, near };
}

// The working text's blocks, each "same" or "added", and the base's blocks that are gone as "removed".
//
// A block of the base is still there when every line of it was kept and those lines are a block of the working
// text by themselves: the same lines, nothing between them, nothing joined to them. Such a pair is "same". Every
// other block of the base is "removed" and every other block of the working text "added". So a block counts as
// changed whenever its lines changed or its limits did: a line of it was rewritten, its end or its start was cut
// off (also by a hunk whose new lines belong to another block), a blank line split it, or the blank line that
// parted it from its neighbour went. What reads as unchanged is exactly what was there before and still is.
//
// A removed block comes in before the block of the working text that holds its first line now, or, when that line
// is gone too, where its hunk sits: before the hunk's new lines, or between the two lines a pure deletion lies
// between. So the old version of a changed block stands right before the new one, and a block deleted after it
// stays after it.
//
// Without hunks nothing is known to have changed (a file read without its base, a diff too large to make) and
// every block is "same".
export function diffBlocks(base, text, hunks) {
  const now = blocksOf(text);
  const hs = (Array.isArray(hunks) ? hunks : []).map((h) => ({
    os: Number(h.old_start) || 0, ol: Number(h.old_lines) || 0, ns: Number(h.new_start) || 0, nl: Number(h.new_lines) || 0,
  })).sort((a, b) => a.os - b.os || a.ns - b.ns);
  if (!hs.length) return now.map((b) => ({ kind: "same", md: b.md, line: b.start }));
  const before = blocksOf(base);
  const { to, near } = mapLines(lines(base).length, hs);
  const byStart = new Map(now.map((b) => [b.start, b]));
  const same = new Set(); // the working text's blocks that a block of the base still is
  const removed = []; // { at, md } in the base's order, which is the order of `at` too
  for (const b of before) {
    let kept = true;
    for (let o = b.start; o <= b.end && kept; o++) kept = to[o] > 0;
    const twin = kept && to[b.end] - to[b.start] === b.end - b.start ? byStart.get(to[b.start]) : null;
    if (twin && twin.end === to[b.end] && twin.md === b.md) same.add(twin);
    else removed.push({ at: to[b.start] || near[b.start], md: b.md });
  }
  const out = [];
  let k = 0;
  for (const b of now) {
    while (k < removed.length && removed[k].at <= b.end) out.push({ kind: "removed", md: removed[k++].md });
    out.push({ kind: same.has(b) ? "same" : "added", md: b.md, line: b.start });
  }
  while (k < removed.length) out.push({ kind: "removed", md: removed[k++].md });
  return out;
}
