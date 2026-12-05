#!/bin/sh
# macOS: link each mod into Herdr's mods/, copy the layouts, build Striker and start it at login.
set -e
HOME_DIR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
REPO="$(cd "$(dirname "$0")" && pwd)"

# Prerequisites, checked before anything changes (see README, "Before you install").
missing=""
for tool in git go hc claude node openspec; do
  command -v "$tool" >/dev/null 2>&1 || missing="$missing $tool"
done
if [ -n "$missing" ]; then
  for tool in $missing; do
    case "$tool" in
      git) hint="xcode-select --install (or brew install git)" ;;
      go) hint="https://go.dev/dl/ (or brew install go)" ;;
      hc) hint="install Herdr with herdr-core from https://herdr.dev, then start it once" ;;
      claude) hint="https://claude.com/claude-code, then run claude once to log in" ;;
      node) hint="https://nodejs.org (or brew install node)" ;;
      openspec) hint="npm install --global @fission-ai/openspec" ;;
    esac
    echo "missing: $tool  ->  $hint" >&2
  done
  echo "prerequisites missing:$missing. Install them, open a new shell and rerun." >&2
  exit 1
fi
echo "prerequisites found: git go hc claude node openspec"

# a fresh Herdr has neither folder yet
mkdir -p "$HOME_DIR/mods" "$HOME_DIR/layouts"
for mod in lcars blueprint; do
  target="$HOME_DIR/mods/$mod"
  if [ -e "$target" ] && [ ! -L "$target" ]; then
    echo "skip $mod: $target exists and is not a link" >&2
    continue
  fi
  ln -sfn "$REPO/$mod" "$target"
  echo "linked $target -> $REPO/$mod"
done
# every layout of the repo: the LCARS one, and one per further theme (lcars/themes, written by lcars/theme-layout.mjs)
for layout in "$REPO"/layouts/*.json; do
  cp "$layout" "$HOME_DIR/layouts/"
  echo "copied layouts/$(basename "$layout")"
done

# Striker: build the Go program and run `striker serve` as a LaunchAgent.
mkdir -p "$REPO/striker/bin"
(cd "$REPO/striker" && go build -o bin/striker ./cmd/striker)
echo "built $REPO/striker/bin/striker"
# fleet.json is the person's own and untracked: start from the demo fleet when there is none
if [ ! -e "$REPO/striker/fleet.json" ]; then
  cp "$REPO/striker/fleet.example.json" "$REPO/striker/fleet.json"
  echo "copied striker/fleet.example.json to $REPO/striker/fleet.json; enter your repos there"
fi
mkdir -p "$HOME/.local/bin"
ln -sfn "$REPO/striker/bin/striker" "$HOME/.local/bin/striker"
echo "linked $HOME/.local/bin/striker -> $REPO/striker/bin/striker"
# Claude's status line stores model and tokens per terminal for Striker's crew (only if none is set yet)
"$REPO/striker/bin/striker" install-statusline || echo "striker install-statusline failed: no model and tokens for local agents" >&2

LABEL=io.github.ploenk42.striker
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
sed -e "s|@REPO@|$REPO|g" -e "s|@HOME@|$HOME|g" "$REPO/striker/launchd/$LABEL.plist" > "$PLIST"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
# bootout is asynchronous; bootstrap can fail until the old job is gone
n=0
until err=$(launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>&1); do
  n=$((n + 1))
  if [ "$n" -ge 5 ]; then
    echo "launchctl bootstrap failed after $n attempts: $err" >&2
    exit 1
  fi
  sleep 1
done
echo "started $LABEL (log: ~/Library/Logs/striker.log)"
