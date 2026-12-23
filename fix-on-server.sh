#!/bin/sh
# Ghost Lens — v3 installer (admin panel: user detail, photo gallery, bulk actions)
# Run on the server as root:
#   sh fix-on-server.sh                  (default APP=/opt/ghost-lens, SVC=ghost-lens)
#   APP=/root/ghost-lens sh fix-on-server.sh
set -e

APP="${APP:-/opt/ghost-lens}"
SVC="${SVC:-ghost-lens}"
HERE="$(cd "$(dirname "$0")" && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"

say() { printf '\n== %s\n' "$*"; }

if [ ! -d "$APP" ]; then
  echo "!! folder not found: $APP"
  echo "   pass the real path:  APP=/your/path sh fix-on-server.sh"
  exit 1
fi

# Where does the app serve public/ from?
PUB="$APP/public"
if [ -f "/etc/systemd/system/$SVC.service" ]; then
  UNIT_PUB="$( (grep -ho 'Environment=GHOST_PUBLIC=[^ ]*' "/etc/systemd/system/$SVC.service" 2>/dev/null || true) | head -1 | cut -d= -f3- )"
  [ -n "$UNIT_PUB" ] && PUB="$UNIT_PUB"
fi
if [ ! -d "$PUB" ]; then
  echo "!! public folder not found: $PUB"
  echo "   check GHOST_PUBLIC in:  systemctl cat $SVC"
  echo "   then run:  APP=$APP PUBLIC=/your/public sh fix-on-server.sh"
  exit 1
fi

say "1/7  current state"
ARCH="$(uname -m)"
echo "arch: $ARCH | app: $APP | public: $PUB"
if command -v systemctl >/dev/null 2>&1; then
  systemctl is-active "$SVC" >/dev/null 2>&1 && echo "service $SVC: running" || echo "service $SVC: not running"
fi
[ -f "$APP/users.json" ] && echo "users: $(grep -c '"username"' "$APP/users.json" 2>/dev/null || true)" || echo "users.json: not in $APP (data may live elsewhere — harmless, nothing in data/ is touched)"

say "2/7  stopping $SVC"
if command -v systemctl >/dev/null 2>&1; then
  systemctl stop "$SVC" || true
  sleep 1
fi

say "3/7  backup (old files kept as *.bak-$STAMP)"
for f in "$APP/ghost-lens" "$APP/main.rs" \
         "$PUB/admin.html" "$PUB/assets/admin.js" "$PUB/assets/app.css" \
         "$PUB/app.html" "$PUB/index.html" "$PUB/g.html"; do
  [ -f "$f" ] && cp -a "$f" "$f.bak-$STAMP" && echo "saved $(basename "$f").bak-$STAMP"
done

say "4/7  installing new files"
if [ "$ARCH" = "x86_64" ]; then
  cp -f "$HERE/ghost-lens" "$APP/ghost-lens"
  chmod 755 "$APP/ghost-lens"
  echo "binary -> $APP/ghost-lens"
else
  echo "!! $ARCH is not x86_64 — binary skipped. Rebuild from source (Way B in README-FIX.md)."
fi
cp -f "$HERE/main.rs" "$APP/main.rs"
echo "main.rs -> $APP/main.rs"

mkdir -p "$PUB/assets"
cp -f "$HERE/public/admin.html"   "$PUB/admin.html"
cp -f "$HERE/public/assets/admin.js" "$PUB/assets/admin.js"
cp -f "$HERE/public/assets/app.css"  "$PUB/assets/app.css"
if [ -f "$HERE/public/app.html" ]; then cp -f "$HERE/public/app.html" "$PUB/app.html"; fi
echo "admin.html + admin.js + app.css -> $PUB"

say "5/7  starting $SVC"
if command -v systemctl >/dev/null 2>&1; then
  systemctl start "$SVC" || echo "!! systemctl start failed — check: journalctl -u $SVC -n 40 --no-pager"
  sleep 2
  systemctl is-active "$SVC" >/dev/null 2>&1 && echo "service is up" || echo "!! service is not active — check: journalctl -u $SVC -n 40 --no-pager"
fi

PORT="$( (grep -ho 'Environment=PORT=[0-9]*' /etc/systemd/system/$SVC.service 2>/dev/null || true) | head -1 | cut -d= -f3 )"
PORT="${PORT:-8080}"
echo
echo "--- last log lines ---"
( journalctl -u "$SVC" -n 12 --no-pager 2>/dev/null || true ) | sed 's/^/  /'

say "6/7  check"
echo "/        -> $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$PORT/ || echo fail)"
echo "/admin   -> $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$PORT/admin || echo fail)   (302 = not logged in, 200 = OK)"
echo "/health  -> $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$PORT/health || echo fail)"
echo "admin.js -> $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$PORT/assets/admin.js || echo fail)"
echo "(v3 check: the admin.js response must contain 'openLightbox')"
if curl -s "http://127.0.0.1:$PORT/assets/admin.js" 2>/dev/null | grep -q openLightbox; then
  echo "v3 frontend: OK"
else
  echo "v3 frontend: NOT loaded (browser cache? try hard refresh Ctrl+F5; or check GHOST_PUBLIC path)"
fi

say "7/7  done"
echo "Open https://<your-domain>/admin  →  hard refresh (Ctrl+F5)  →  click any account name"
echo "Old files kept as *.bak-$STAMP — rollback: restore them and restart $SVC"
