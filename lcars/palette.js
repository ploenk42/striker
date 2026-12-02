// The colours the frame draws with: those of the shown theme (lcars/themes/, docs/lcars-colors.md has the rules).
// ROLE holds the meanings, STATUS an agent's states, SPACE_COLORS the machines' identity colours. All three are
// live: setTheme() rewrites them in place, so whoever reads `ROLE.alert` or `STATUS[state]` while drawing follows
// the theme. Do not copy a colour into a module-level constant (keep the role's name and look it up when drawing),
// and draw nothing in a colour that is not a role.
// No gpui imports, so node can check it: bridge.check.mjs.
import { THEMES, DEFAULT_THEME, ROLES } from "./themes/index.js";

export const ROLE = {};
export const STATUS = {};
export const SPACE_COLORS = [];
export const WORD = { working: "WORKING", blocked: "NEEDS YOU", done: "DONE", idle: "STANDING BY" };

// sizes for touch and legibility (docs/lcars-colors.md, "Sizes"): no text under TEXT_MIN, rows and body text
// TEXT_BODY, and every clickable thing at least TOUCH high (and TOUCH wide when it is small). The same in every theme.
export const TEXT_MIN = 14;
export const TEXT_BODY = 16;
export const TOUCH = 44;

const has = (name) => typeof name === "string" && Object.hasOwn(THEMES, name);

// The theme a window shows: the person's pick for this session (`lcars.theme:<name>`), else the theme named like
// the shown layout, else the default.
export function themeFor(pick, layoutName) {
  if (has(pick)) return pick;
  if (has(layoutName)) return layoutName;
  return DEFAULT_THEME;
}

let shown = null;
export const themeName = () => shown;

// Makes `name` the shown theme (an unknown name: the default). Cheap when it already is; true when it changed.
// Every part calls it before it draws, so all of them follow one pick.
export function setTheme(name) {
  const next = has(name) ? name : DEFAULT_THEME;
  if (next === shown) return false;
  const t = THEMES[next];
  for (const k of Object.keys(ROLE)) delete ROLE[k];
  // a role a theme leaves out falls back to the default theme's, so a half-made theme still draws
  for (const k of ROLES) ROLE[k] = t.role?.[k] ?? THEMES[DEFAULT_THEME].role[k];
  Object.assign(STATUS, { working: ROLE.working, blocked: ROLE.alert, done: ROLE.done, idle: ROLE.idle });
  const spaces = Array.isArray(t.spaces) && t.spaces.length ? t.spaces : THEMES[DEFAULT_THEME].spaces;
  SPACE_COLORS.splice(0, SPACE_COLORS.length, ...spaces);
  shown = next;
  return true;
}
setTheme(DEFAULT_THEME);

// `color` with an alpha byte: a role at 20 % is alpha(ROLE.ink, 0.2). 1 and above leaves the colour as it is.
export function alpha(color, a) {
  return a >= 1 ? color : `${color}${Math.round(Math.max(0, a) * 255).toString(16).padStart(2, "0")}`;
}
