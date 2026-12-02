# lcars/themes Specification

## Purpose

How the LCARS frame takes its colours from a theme, so that a further theme is one more file and its layout, without changes to the frame's code.

## Requirements

### Requirement: Every colour comes from the shown theme
The frame, Striker's board and the Bridge SHALL draw every colour from the roles of the shown theme; no file outside `lcars/themes/` SHALL name a colour, and none SHALL keep a colour from one draw to the next.

#### Scenario: Another theme is shown
- **WHEN** the shown theme changes from `lcars` to a theme whose `alert` is another colour
- **THEN** everything drawn in alert (a NEEDS YOU column head, a blocked agent's strip, a needs-you node of the tree, the rule over a waiting agent's terminal) is drawn in that colour at the next draw

#### Scenario: A status colour
- **WHEN** a part draws an agent with the status `working`
- **THEN** it uses the shown theme's `working` role, also when the theme was shown after the mod was loaded

### Requirement: A theme is one file
A theme SHALL be one file in `lcars/themes/`, listed in `lcars/themes/index.js`, that gives every role as `#rrggbb` and the colours that tell machines apart; it MAY give the colours Herdr draws itself and the layout's fonts. `node lcars/bridge.check.mjs` SHALL fail for a listed theme that lacks a role, names a role the frame does not know, or gives a value that is no `#rrggbb`.

#### Scenario: A theme lacks a role
- **WHEN** a listed theme has no `track` role
- **THEN** the check fails and names the theme
- **AND** the frame, should the theme be shown anyway, draws `track` in the LCARS colour

### Requirement: The layout names the theme
The frame SHALL show the theme named like the shown layout, and the LCARS theme under any other layout. `lcars.theme:<name>` SHALL show that theme until the app ends; with a name that is no theme it SHALL go back to the layout's own.

#### Scenario: The LCARS layout
- **WHEN** the layout `lcars` is shown and no theme was picked
- **THEN** the frame is drawn in the LCARS theme

#### Scenario: A cloned layout
- **WHEN** the layout `lcars-copy` is shown and no theme of that name exists
- **THEN** the frame is drawn in the LCARS theme

#### Scenario: Trying a theme
- **WHEN** the person runs `herdr-app do lcars.theme:nemesis` and a theme `nemesis` is listed
- **THEN** every part of the frame is drawn in `nemesis` until the app ends or another theme is picked

### Requirement: A theme's layout file
`node lcars/theme-layout.mjs <name>` SHALL write `layouts/<name>.json`: the LCARS layout with the theme's colours wherever the layout names one (Herdr's `colors`, the terminals' panes, Striker's prompt block) and the theme's fonts, and nothing else changed. `layouts/lcars.json` SHALL be exactly what this makes of the LCARS theme, and the check SHALL fail when it is not. The installers SHALL copy every layout of `layouts/`.

#### Scenario: The LCARS theme and its layout disagree
- **WHEN** `frame` in `lcars/themes/lcars.js` is changed and `layouts/lcars.json` is not written again
- **THEN** `node lcars/bridge.check.mjs` fails

#### Scenario: A new theme's layout
- **WHEN** `node lcars/theme-layout.mjs nemesis` runs for a listed theme `nemesis`
- **THEN** `layouts/nemesis.json` holds the same blocks as `layouts/lcars.json`, with `colors.accent` the theme's `frame`, `colors.blocked` its `alert`, and the terminal panes' focus border its `active`
