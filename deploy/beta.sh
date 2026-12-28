#!/bin/bash
set -euo pipefail
umask 077
base="$HOME/tracker-secure"
dir="$base/beta"
if [[ ${1:-} == run ]]; then
  cd "$dir"
  node beta.cjs &
  api=$!
  trap 'kill "$api" 2>/dev/null || true' EXIT
  sleep 1
  kill -0 "$api"
  curl -fsS --max-time 3 -H "X-Tracker-Test: $(cat invite)" http://127.0.0.1:15083/health | grep -q '"status":"ok"'
  ssh -F /dev/null -T -o BatchMode=yes -o IdentitiesOnly=yes -o IdentityFile=none \
    -o IdentityAgent=none -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$dir/tunnel_hosts" \
    -o ConnectTimeout=15 -o ExitOnForwardFailure=yes -o ServerAliveInterval=25 -o ServerAliveCountMax=3 \
    -R 80:127.0.0.1:15083 nokey@localhost.run > tunnel.log 2>&1 &
  wait -n
  exit 1
fi
trap 'echo "Rig setup failed at line $LINENO" >&2' ERR
echo "[1/4] SSH connected. Checking systemd and Node.js..." >&2
if [[ $(loginctl show-user "$(id -un)" -p Linger --value) != yes ]]; then
  loginctl enable-linger "$(id -un)" || { echo "Run on rig: sudo loginctl enable-linger dima" >&2; exit 1; }
fi
if systemctl --user is-active --quiet tracker-beta; then
  echo 'Beta already running. Reusing the same URL.' >&2
else
  mkdir -p "$dir"
  chmod 700 "$dir"
  cp server/*js deploy/beta.sh "$dir/"
  cd "$dir"
  export NODE_PATH="$base/current/server/node_modules"
  node -e 'require("express");require("socket.io")'
  echo "[2/4] Checking SSH for localhost.run..." >&2
  command -v ssh >/dev/null
  node - "$base/data/points.json" <<'JS'
const fs=require('node:fs'), src=process.argv[2]
if (!fs.existsSync('points.json')) {
  const db=new (require('node:sqlite').DatabaseSync)(src+'.sqlite',{readOnly:true})
  const data=db.prepare('PRAGMA user_version').get().user_version>=8 ? JSON.stringify(require('./sites').list(db)) : db.prepare('SELECT points FROM tracker WHERE id=1').get()?.points ?? fs.readFileSync(src,'utf8')
  if (!JSON.parse(data.replace(/^\uFEFF/,'')).length) throw Error('Empty map')
  fs.writeFileSync('points.json',data)
  db.close()
}
fs.writeFileSync('invite',require('node:crypto').randomBytes(32).toString('hex'))
JS
  echo "[3/4] Starting isolated API and tunnel..." >&2
  : > tunnel.log
  systemd-run --user --collect --unit=tracker-beta --property=RuntimeMaxSec=48h --property=UMask=0077 --setenv="NODE_PATH=$NODE_PATH" --setenv="PATH=$PATH" /bin/bash "$dir/beta.sh" run
fi
cd "$dir"
echo "[4/4] Checking local and public API..." >&2
for i in {1..20}; do
  if ! systemctl --user is-active --quiet tracker-beta; then
    journalctl --user -u tracker-beta --no-pager -n 10 >&2
    break
  fi
  if [[ $i == 5 ]]; then
    curl -sS --max-time 3 -o /dev/null -w 'Local health HTTP %{http_code}\n' -H "X-Tracker-Test: $(cat invite)" http://127.0.0.1:15083/health >&2 || true
  fi
  url=$(grep -Eo 'https://[a-z0-9-]+\.((app\.)?lhr\.life|localhost\.run)' tunnel.log | grep -Ev 'https://(admin|www|docs)\.' | tail -1 || true)
  if [[ -z "$url" ]]; then
    host=$(grep -Eo "[a-z0-9-]+[.](app[.])?lhr[.]life" tunnel.log | tail -1 || true)
    if [[ -n "$host" ]]; then url="https://$host"; fi
  fi
  if [[ -n "$url" ]] && curl -fsS --max-time 10 -H "X-Tracker-Test: $(cat invite)" "$url/health" 2>/dev/null | grep -q '"status":"ok"'; then
    printf '%s/\n%s\n' "$url" "$(cat invite)"
    exit 0
  fi
  sleep 2
done
tail -10 tunnel.log >&2
echo "Public API check failed. Use stop-beta.cmd to stop the service." >&2
exit 1
