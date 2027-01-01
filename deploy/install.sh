#!/bin/sh
# Install or update the planner on this VM: sh deploy/install.sh
# First time only: write ~/.config/yoons-todo/config.json (see README) and run
#   sudo tailscale serve --bg --https=8775 http://127.0.0.1:8775
set -eu
SRC=$(cd "$(dirname "$0")/.." && pwd)
APP=$HOME/.local/share/yoons-todo/app
[ -f "$HOME/.config/yoons-todo/config.json" ] || { echo "config.json is missing; see README" >&2; exit 1; }
mkdir -p "$APP" "$HOME/.config/systemd/user"
rm -rf "$APP.new"; mkdir "$APP.new"
cp -r "$SRC"/server.py "$SRC"/*.html "$SRC"/js "$SRC"/css "$APP.new"/
rm -rf "$APP.old"; mv "$APP" "$APP.old"; mv "$APP.new" "$APP"      # app.old is the rollback
cp "$SRC/deploy/yoons-todo.service" "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user enable yoons-todo.service
systemctl --user restart yoons-todo.service
