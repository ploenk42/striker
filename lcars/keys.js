// Shared-state keys used by more than one file. They live here, not in striker.js, so bridge.js can read them
// without importing striker.js: striker.js imports bridge.js (openPlace), and Herdr's module loader does not
// resolve an import cycle (the second file sees the first one's exports as undefined).

export const FLEET_KEY = "striker.fleet";
export const VIEW_KEY = "striker.view"; // "board" while the board is shown, else terminals
// the theme the person picked for this session (`lcars.theme:<name>`); unset: the theme named like the shown layout
export const THEME_KEY = "lcars.theme";
