// Writes a theme's Herdr layout: node lcars/theme-layout.mjs <theme>
// Reads layouts/lcars.json and lcars/themes/<theme> (as listed in themes/index.js) and writes layouts/<theme>.json:
// the LCARS layout with that theme's colours and fonts (themes/layout.js). Run it after adding a theme or changing
// a theme's colours; the installers copy every layout into Herdr's layouts/ folder, where the layout named like a
// theme shows that theme. `node lcars/theme-layout.mjs lcars` rewrites layouts/lcars.json and must change nothing.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { THEMES } from "./themes/index.js";
import { themeLayout, layoutText } from "./themes/layout.js";

const name = process.argv[2];
if (!name || !Object.hasOwn(THEMES, name)) {
  console.error(`usage: node lcars/theme-layout.mjs <theme>\nthemes: ${Object.keys(THEMES).join(", ")}`);
  process.exit(2);
}
const layouts = join(dirname(fileURLToPath(import.meta.url)), "..", "layouts");
const base = JSON.parse(readFileSync(join(layouts, "lcars.json"), "utf8"));
const file = join(layouts, `${name}.json`);
writeFileSync(file, layoutText(themeLayout(base, THEMES[name])));
console.log(`wrote ${file}`);
