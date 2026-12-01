// The themes of the frame, by name. The layout named like a theme shows it (layouts/<name>.json); any other layout
// shows DEFAULT_THEME. To add one: a file beside lcars.js with the same keys, an entry in THEMES, and
// `node lcars/theme-layout.mjs <name>` for its layout (docs/lcars-colors.md, "Themes"). bridge.check.mjs refuses a
// theme that lacks a role. No gpui imports, so node can check it.
import lcars from "./lcars.js";

export const DEFAULT_THEME = "lcars";
export const THEMES = { lcars };

// the roles every theme gives: those of the default theme
export const ROLES = Object.keys(lcars.role);
