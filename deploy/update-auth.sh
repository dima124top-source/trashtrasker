#!/usr/bin/env bash
set -eu
base="$HOME/tracker-secure"
target="$base/current/server"
panel="$base/current/admin"
test -f "$target/server.js"
test -s "$base/keys/admin.key"
node -e "require('node:sqlite')"
NODE_PATH="$target/node_modules:$panel/node_modules" node --test server/server.test.js admin/admin.test.js
node --check admin/public/app.js
node -e 'require("./server/node_modules/nodemailer")'
bash -n deploy/yandex-mail.sh
backup=$(mktemp -d "$base/backups/auth.XXXXXXXX")
mkdir "$backup/panel"
cp "$target"/package*.json "$backup/"
if test -d "$target/node_modules/nodemailer"; then cp -R "$target/node_modules/nodemailer" "$backup/"; fi
cp "$panel/index.js" "$panel/public/app.js" "$panel/public/style.css" "$backup/panel/"
cp "$target/"*.js "$backup/"
if test -f "$target/accounts.js"; then cp "$target/accounts.js" "$backup/"; fi
echo "Backup: $backup"
database="$base/data/points.json.sqlite"
ready=0
rollback() {
  trap - ERR
  if test "$ready" = 1; then
    systemctl --user stop tracker-api tracker-panel
    mkdir "$backup/failed"
    for data in "$database"{,-wal,-shm,-journal}; do
      if test -f "$data"; then mv "$data" "$backup/failed/"; fi
    done
    if test -f "$backup/points.json.sqlite"; then
      cp -p "$backup/points.json.sqlite" "$database"
    fi
  fi
  cp "$backup/"*.js "$backup/"package*.json "$target/"
  if test -d "$backup/nodemailer"; then cp -R "$backup/nodemailer" "$target/node_modules/"; fi
  cp "$backup/panel/index.js" "$panel/"
  cp "$backup/panel/"{app.js,style.css} "$panel/public/"
  systemctl --user restart tracker-api tracker-panel
}
trap rollback ERR
systemctl --user stop tracker-api tracker-panel
for data in "$base/data/points.json"{,.accounts}; do
  if test -f "$data"; then cp -p "$data" "$backup/"; fi
done
if test -f "$database"; then
  node server/backup.js "$database" "$backup/points.json.sqlite"
fi
ready=1
cp -R server/node_modules/nodemailer "$target/node_modules/"
cp server/package*.json deploy/yandex-mail.sh "$target/"
cp server/accounts.js server/database.js server/sites.js server/backup.js server/trust.js server/residents.js server/review.js server/mail.js server/server.js "$target/"
cp admin/index.js "$panel/"
cp admin/public/{app.js,style.css} "$panel/public/"
systemctl --user restart tracker-api tracker-panel
node - <<'JS'
const url = 'http://127.0.0.1:5000/admin/trust?tab=flags';
const key=require('node:fs').readFileSync(require('node:os').homedir()+'/tracker-secure/keys/admin.key','utf8').trim();
(async () => {
  for (let i=0; i<15; i++) {
    const response = await fetch(url,{headers:{Authorization:'Bearer '+key}}).catch(()=>null);
    const panel = await fetch('http://127.0.0.1:5179/api/trust').catch(()=>null);
    if (response?.ok && panel?.status === 401) return;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw Error('Auth API unavailable');
})();
JS
trap - ERR
if ! test -s "$base/keys/smtp.json" && ! test -x /usr/sbin/sendmail; then echo 'SMTP setup required.'; fi
