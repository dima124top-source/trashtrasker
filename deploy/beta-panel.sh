#!/bin/bash
set -euo pipefail
base="$HOME/tracker-secure"
panel="$base/current/admin"
node --check admin/index.js
node --check admin/public/app.js
node - "$base" <<'JS'
const base=process.argv[2]
const db=new (require('node:sqlite').DatabaseSync)(base+'/beta/points.json.sqlite',{readOnly:true})
const users=db.prepare('SELECT count(*) n FROM users').get()
console.log('Beta registrations:',users.n)
console.log('Beta reports:',db.prepare('SELECT count(*) n FROM reports').get().n)
const pts=db.prepare('PRAGMA user_version').get().user_version>=8 ? require(base+'/current/server/sites').list(db) : JSON.parse(db.prepare('SELECT points FROM tracker WHERE id=1').get().points)
for(const p of pts)require(base+'/current/server/trust').inspect(db,p)
require(base+'/current/server/residents').routes({get(_,fn){fn({query:{}},{json(data){if(data.users.length!==users.n)throw Error('Directory mismatch')}})},post(){}},{db})
db.close()
JS
backup=$(mktemp -d "$base/backups/beta-panel.XXXXXXXX")
cp "$panel/index.js" "$panel/public/app.js" "$backup/"
rollback(){
  cp "$backup/index.js" "$panel/"
  cp "$backup/app.js" "$panel/public/"
  systemctl --user restart tracker-panel
}
trap rollback ERR
cp admin/index.js "$panel/"
cp admin/public/app.js "$panel/public/"
systemctl --user restart tracker-panel
sleep 2
test "$(curl -s --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:5179/api/beta/state)" = 401
curl -fsS --max-time 5 http://127.0.0.1:5179/app.js | grep 'betaAvailable' >/dev/null
echo PANEL_READY
