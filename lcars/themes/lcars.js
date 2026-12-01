// The LCARS theme: its hues, and what each one means (docs/lcars-colors.md has the rules). A theme is one object
// like this one; lcars/themes/index.js lists the themes, and palette.js hands the shown one to everything that draws.

// the hues, named as LCARS names them; another theme names its own and gives every role one of them
const C = {
  black: "#000000", orange: "#ff9900", peach: "#ff9966", gold: "#ffcc66", tan: "#ffcc99", lilac: "#cc99cc",
  violet: "#9999ff", purple: "#aa77cc", blue: "#99ccff", red: "#ff5544", gray: "#666688", dark: "#333344",
};

export default {
  // Every role as "#rrggbb" (six digits: the Bridge adds an alpha byte to some). Anything that tells the person
  // something is drawn in a role, never in a hue of its own.
  role: {
    bg: C.black, // background and the gaps between blocks
    ink: C.black, // text set on a block of colour
    frame: C.orange, // the elbows, the title bar, the space name
    frame2: C.peach, // the frame's second hue: arm segments, a pseudo-tab that is not shown
    frame3: C.tan, // the frame's third hue: arm segments, plain tabs and buttons, the phases already passed
    active: C.orange, // what is selected: the active space or tab, the focused agent, the current phase
    alert: C.red, // waits on the person: blocked, needs you, asks you
    done: C.gold, // finished: done, ready to merge
    working: C.blue, // busy: working, progress made
    idle: C.gray, // standing by: nothing to report, so it reads as neutral
    hover: C.tan, // a grey button under the pointer lights up
    text: C.tan, // content text: names, tasks, rows
    section: C.peach, // a section heading: text on black, never a filled block
    label: C.peach, // small field labels on Striker's board
    neutral: C.gray, // inactive, offline, zero, plain buttons
    track: C.dark, // the empty part of a phase row or progress bar
  },
  // spaces tell their machines apart by colour: a family nothing else uses (here the purple one)
  spaces: [C.lilac, C.violet, C.purple],
  // What Herdr draws itself in this theme's layout (terminals, menus): the keys of the layout's `colors` that no
  // role gives (themes/layout.js has the ones a role gives). A theme that leaves one out keeps LCARS's.
  herdr: {
    ansi0: "#000000", ansi1: "#ff5544", ansi2: "#99cc66", ansi3: "#ffcc66", ansi4: "#5599ff", ansi5: "#cc99cc",
    ansi6: "#99ccff", ansi7: "#ffcc99", ansi8: "#666688", ansi9: "#ff7766", ansi10: "#bbdd88", ansi11: "#ffdd88",
    ansi12: "#99bbff", ansi13: "#ddaadd", ansi14: "#bbddff", ansi15: "#ffffff",
    dim: "#b08a6a", input: "#14141f", muted: "#cc9966", popover: "#0a0a12", raised: "#14141f", selection: "#5a3a00",
  },
  // the layout's fonts: the terminals', and the frame's own
  fonts: { terminal: "Victor Mono", ui: "Antonio" },
};
