#!/usr/bin/env bash
# One-time setup on a remote machine, run as root: the user awayteam runs every agent (leads, coordinators,
# task agents) instead of root. The owner (the account Striker reaches the machine as) may become awayteam
# without a password, awayteam may not become root.
# Idempotent: running it again changes nothing that is already in place.
#   sudo bash awayteam.sh <owner> <repo path>...
#   e.g. sudo bash awayteam.sh you /srv/alpha /srv/beta
# A worktree the owner made (not the agents, whose worktrees are theirs anyway) is named like a repo:
#   sudo bash awayteam.sh you /srv/alpha /srv/alpha-rb
#
# The script runs as root over folders the agents can write. It therefore never follows a link there and never
# acts on a name it did not get from its arguments: an agent could put a link or a renamed folder where a
# pattern would find it.
set -euo pipefail

AGENT=awayteam
usage="usage: sudo bash $0 <owner> <repo path>..."
[ "$#" -ge 2 ] || { echo "$usage" >&2; exit 1; }
OWNER=$1
shift
REPOS=("$@")
[ "$OWNER" != root ] && [ "$OWNER" != "$AGENT" ] || { echo "the owner must be a normal user: $usage" >&2; exit 1; }
id "$OWNER" >/dev/null 2>&1 || { echo "owner $OWNER does not exist" >&2; exit 1; }
for repo in "${REPOS[@]}"; do
  case "$repo" in
    /*/*) ;;
    *) echo "not a repo path: $repo (give the full path, like /srv/alpha)" >&2; exit 1 ;;
  esac
  [ -d "$repo" ] && [ ! -L "$repo" ] || { echo "not a folder (or a link): $repo" >&2; exit 1; }
done
STATUS=/var/lib/striker/status
AGENTS=/var/lib/striker/agents
OLD_STATUS=/home/$OWNER/.striker/status
SUDOERS=/etc/sudoers.d/striker

[ "$(id -u)" -eq 0 ] || { echo "run as root: sudo bash $0" >&2; exit 1; }
command -v setfacl >/dev/null || { echo "setfacl missing: apt install acl" >&2; exit 1; }

# user and group; docker access if the machine has docker (a lead may run containers), no sudo group
if ! id "$AGENT" >/dev/null 2>&1; then
  useradd --create-home --shell /bin/bash --user-group "$AGENT"
  echo "created user $AGENT"
fi
if getent group docker >/dev/null; then usermod -aG docker "$AGENT"; fi
if id -nG "$AGENT" | tr ' ' '\n' | grep -qx sudo; then gpasswd -d "$AGENT" sudo; fi

# the repos (and the worktrees named like repos): rwX for awayteam and for the owner, now and for new files, so
# each can work on what the other made (the owner's git pull writes into folders an agent's commit created);
# owners stay. -P: no link is followed, neither the folder itself nor one inside it. The entries for new files
# (d:) go in the same walk: setfacl sets them on the folders it meets and leaves them out for files. A second
# pass over a list of folders made beforehand would follow a link an agent put in a folder's place meanwhile.
for repo in "${REPOS[@]}"; do
  setfacl -R -P -m "u:$AGENT:rwX,d:u:$AGENT:rwX,u:$OWNER:rwX,d:u:$OWNER:rwX" "$repo"
  echo "acl $repo"
done
# New worktrees are made next to the repos (<repo>-<change>), so the agents may add entries to the parent
# folders. The sticky bit keeps that to adding: what others own there (another tool under /opt, another repo)
# they can neither rename nor remove.
for repo in "${REPOS[@]}"; do
  parent=$(dirname "$repo")
  setfacl -m "u:$AGENT:rwx" "$parent"
  chmod +t "$parent"
  echo "parent $parent: $AGENT may add worktrees (sticky: nothing else there can be renamed or removed by it)"
done

# git refuses repos owned by someone else unless they are safe
sudo -u "$AGENT" -H git config --global --get-all safe.directory 2>/dev/null | grep -qx '\*' \
  || sudo -u "$AGENT" -H git config --global --add safe.directory '*'

# commits by the agents carry the owner's git identity (awayteam has none of its own, so git refuses to commit)
for key in user.name user.email; do
  value=$(sudo -u "$OWNER" -H git config --global --get "$key" || true)
  [ -n "$value" ] && sudo -u "$AGENT" -H git config --global "$key" "$value"
done

# status files: one directory both the owner (Striker reads through hc) and awayteam (the agents write) can use
install -d -o "$OWNER" -g "$AGENT" -m 2775 "$STATUS"
setfacl -m "d:g:$AGENT:rwX" -m "d:u:$OWNER:rwX" "$STATUS"
if [ -d "$OLD_STATUS" ]; then
  # Only the files copied now get their owner and mode set, each as it is created. The folder is writable for
  # the agents: a chown or chmod over everything in it would follow a link one of them put there.
  for f in "$OLD_STATUS"/*.json; do
    [ -f "$f" ] && [ ! -L "$f" ] || continue
    t=$STATUS/$(basename "$f")
    [ -e "$t" ] || [ -L "$t" ] || install -o "$OWNER" -g "$AGENT" -m 0664 -T "$f" "$t"
  done
  echo "status files copied to $STATUS (the old ones stay in $OLD_STATUS)"
fi

# status line files (model and tokens per terminal, for Striker's crew): shared the same way
install -d -o "$OWNER" -g "$AGENT" -m 2775 "$AGENTS"
setfacl -m "d:g:$AGENT:rwX" -m "d:u:$OWNER:rwX" "$AGENTS"

# sudoers, built from the owner: "<owner> ALL=(awayteam) NOPASSWD: ALL", the owner becomes awayteam without a
# password, nothing more
tmp=$(mktemp)
echo "$OWNER ALL=($AGENT) NOPASSWD: ALL" > "$tmp"
visudo -cf "$tmp" >/dev/null
install -o root -g root -m 0440 "$tmp" "$SUDOERS"
rm -f "$tmp"
echo "sudoers $SUDOERS"

# Claude Code for awayteam, and root's project memory so the leads keep it
if [ ! -x "/home/$AGENT/.local/bin/claude" ]; then
  sudo -u "$AGENT" -i bash -c 'curl -fsSL https://claude.ai/install.sh | bash'
fi
if [ -d /root/.claude/projects ]; then
  install -d -o "$AGENT" -g "$AGENT" "/home/$AGENT/.claude/projects"
  cp -rn /root/.claude/projects/. "/home/$AGENT/.claude/projects/"
  chown -R "$AGENT:$AGENT" "/home/$AGENT/.claude"
  echo "copied /root/.claude/projects (existing files kept)"
fi

# Claude settings for awayteam (language, plugins, the status dir as a working directory, the status line),
# from awayteam-settings.json beside this script; a settings file that already has a statusLine stays. The
# status line script beside this one is always installed, so a rerun brings its latest version.
here=$(dirname "$0")
settings=$here/awayteam-settings.json
target=/home/$AGENT/.claude/settings.json
if [ -f "$settings" ] && ! grep -qs '"statusLine"' "$target"; then
  install -D -o "$AGENT" -g "$AGENT" -m 0644 "$settings" "$target"
  echo "settings $target"
fi
if [ -f "$here/statusline.sh" ]; then
  install -D -o "$AGENT" -g "$AGENT" -m 0755 "$here/statusline.sh" "/home/$AGENT/.claude/statusline.sh"
  echo "status line /home/$AGENT/.claude/statusline.sh"
fi

echo
echo "left to do: log awayteam in to Claude once:  sudo -u $AGENT -i claude"
