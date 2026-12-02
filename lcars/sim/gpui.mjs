// A stand-in for gpui-kit and gpui-base under node (bridge.sim.mjs): an element takes every call and keeps its
// children, nothing is drawn. `texts` reads back what an element tree would say.
function el() {
  const node = { kids: [] };
  const p = new Proxy(node, {
    get(t, k) {
      if (k === "kids") return t.kids;
      if (k === "then" || typeof k === "symbol") return undefined; // no promise, nothing to iterate
      if (k === "child") return (x) => { t.kids.push(x); return p; };
      if (k === "children") return (xs) => { for (const x of xs ?? []) t.kids.push(x); return p; };
      if (k === "when") return (c, f) => { if (c) f(p); return p; };
      return () => p;
    },
  });
  return p;
}
export const div = el, v_flex = el, h_flex = el, svg = el;
export const TextView = { markdown: (_id, md) => el().child(md) };
export const PathBuilder = { stroke: () => el(), fill: () => el() };
export class View {}
export const ScrollHandle = { new: () => ({ scroll_to_item() {} }) };

// every text an element tree holds, in order
export function texts(x, out = []) {
  if (typeof x === "string") out.push(x);
  else if (x && x.kids) for (const k of x.kids) texts(k, out);
  return out;
}
