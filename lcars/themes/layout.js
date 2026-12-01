// A theme's Herdr layout, made from the LCARS layout (layouts/lcars.json): the same blocks, with the theme's
// colours wherever the layout names one. The frame takes its colours from the theme while it draws (palette.js);
// what Herdr draws itself (terminals, menus, pane borders) takes them from the layout file, so both must say the
// same. lcars/theme-layout.mjs writes the file; bridge.check.mjs checks that layouts/lcars.json is what this makes
// of the LCARS theme. No gpui imports, so node can run it.
import { PROMPT_ID } from "../prompt.js";

// the layout's `colors` that a role gives; a theme's `herdr` holds the rest (the terminal's sixteen, and Herdr's
// surfaces) and may override any of these
export function herdrColors(theme) {
  const r = theme.role;
  return {
    accent: r.frame, accent_foreground: r.ink, solid: r.frame, solid_foreground: r.ink,
    background: r.bg, canvas: r.bg, chrome: r.bg, surface: r.bg,
    foreground: r.text, border: r.track,
    working: r.working, blocked: r.alert, done: r.done, idle: r.idle, unknown: r.idle,
    hover: `${r.frame}22`, selected: `${r.frame}33`,
    ...(theme.herdr ?? {}),
  };
}

// The layout for `theme`, from the layout `base` (the parsed layouts/lcars.json). `base` is not changed, and its
// key order is kept (Herdr writes layout files in its own order; a layout.set back to the file must match it).
export function themeLayout(base, theme) {
  const r = theme.role;
  const out = JSON.parse(JSON.stringify(base));
  out.background = r.bg;
  const colors = herdrColors(theme);
  for (const k of Object.keys(out.colors ?? {})) if (typeof colors[k] === "string") out.colors[k] = colors[k];
  if (theme.fonts?.terminal) out.font = theme.fonts.terminal;
  if (theme.fonts?.ui) out.ui_font = theme.fonts.ui;
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    // the terminals' panes: black behind, a neutral border, the active colour around the focused one
    const pane = node.content?.pane;
    if (pane) {
      if ("background" in pane) pane.background = r.bg;
      if (pane.border?.color) pane.border.color = r.neutral;
      if (pane.focus?.color) pane.focus.color = r.active;
    }
    // Striker's prompt under his board (prompt.js promptBlock makes the same block when Herdr dropped it)
    if (node.id === PROMPT_ID) {
      if ("background" in node) node.background = r.bg;
      if (node.border?.color) node.border.color = r.active;
    }
    for (const c of Array.isArray(node.children) ? node.children : []) walk(c);
  };
  walk(out);
  return out;
}

// a layout as Herdr stores it: two spaces, LF, a line end at the end
export const layoutText = (layout) => `${JSON.stringify(layout, null, 2)}\n`;
