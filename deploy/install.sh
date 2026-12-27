#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
trap 'echo "Installation failed at line $LINENO. Keep the old service stopped. Check journalctl --user -u tracker-api -u tracker-panel -n 30" >&2' ERR
stage=$PWD
base="$HOME/tracker-secure"
old="$HOME/trashtrasker-server"
units="$HOME/.config/systemd/user"
node=$(command -v node)
[[ $(id -u) != 0 ]]
[[ -f "$old/points.json" && -f "$old/server.js" ]]
command -v systemctl >/dev/null
systemctl --user show-environment >/dev/null
if [[ -e "$base/current" || -e "$units/tracker-api.service" || -e "$units/tracker-panel.service" ]]; then
  echo "Existing installation found. No files replaced."
  exit 1
fi
"$node" -e 'require("node:sqlite"); if (+process.versions.node.split(".")[0]<22) throw Error("Install supported Node.js 22 or 24 LTS first")'
"$node" --test server/server.test.js admin/admin.test.js
"$node" -e 'const n=require("net");for(const port of [5000,5179]){const s=n.createServer();s.listen(port,"127.0.0.1",()=>s.close())}'
mkdir -p "$base"/{backups,data,keys,panel,releases} "$units"
chmod 700 "$base" "$base"/{backups,data,keys,panel,releases}
rev=$(date -u +%Y%m%dT%H%M%SZ)
release="$base/releases/$rev"
backup="$base/backups/$rev"
mkdir "$release" "$backup"
cp "$old/points.json" "$old/server.js" "$backup/"
cp admin/private/{users,state}.json "$backup/"
cp "$old/points.json" "$base/data/points.json"
cp admin/private/{users,state}.json "$base/panel/"
chmod 600 "$backup"/* "$base/panel"/* "$base/data/points.json"
"$node" - "$base" <<'JS'
const fs=require('node:fs'),crypto=require('node:crypto')
const root=process.argv[2]
for(const name of ['admin']){
  const path=root+'/keys/'+name+'.key'
  if(!fs.existsSync(path))fs.writeFileSync(path,crypto.randomBytes(32).toString('base64url')+'\n',{mode:0o600,flag:'wx'})
}
const users=JSON.parse(fs.readFileSync(root+'/panel/users.json'))
if(!users.some(u=>u.name==='admin' && u.hash?.length===128))throw Error('Invalid admin archive')
const file=root+'/data/points.json'
const pts=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))
if(!Array.isArray(pts)||!pts.length)throw Error('Expected existing points')
require('./server/server').createTracker(file,['temporary-validation-only']).close()
console.log('Backed up '+pts.length+' points')
JS
mkdir "$release/admin"
cp -R admin/{public,index.js,node_modules,package.json,package-lock.json} "$release/admin/"
cp -R server "$release/"
ln -s "$release" "$base/current"
for svc in api panel; do
  entry=server/server.js
  port=5000
  if [[ $svc == panel ]]; then entry=admin/index.js; port=5179; fi
  cat > "$units/tracker-$svc.service" <<UNIT
[Unit]
Description=TrashTracker $svc
After=network.target

[Service]
Type=simple
WorkingDirectory=%h/tracker-secure/current
Environment=NODE_ENV=production
Environment=PORT=$port
Environment=TRACKER_SECRETS=%h/tracker-secure/keys
Environment=POINTS_FILE=%h/tracker-secure/data/points.json
Environment=ADMIN_DIR=%h/tracker-secure/panel
Environment=TRACKER_URL=http://127.0.0.1:5000
ExecStart="$node" %h/tracker-secure/current/$entry
Restart=on-failure
RestartSec=5
NoNewPrivileges=yes
UMask=0077

[Install]
WantedBy=default.target
UNIT
done
systemctl --user daemon-reload
systemctl --user enable --now tracker-api.service tracker-panel.service
"$node" - "$base" <<'JS'
const root=process.argv[2],fs=require('node:fs')
const key=fs.readFileSync(root+'/keys/admin.key','utf8').trim()
async function check(){
 const base='http://127.0.0.1:5000/get_points'
 if((await fetch(base)).status!==401)throw Error('API access check failed')
 if((await fetch('http://127.0.0.1:5179/api/state')).status!==401)throw Error('Admin access check failed')
 const data=await (await fetch(base,{headers:{Authorization:'Bearer '+key}})).json()
 const saved=JSON.parse(fs.readFileSync(root+'/data/points.json','utf8').replace(/^\uFEFF/,''))
 if(JSON.stringify(saved)!==JSON.stringify(data))throw Error('Point verification failed')
 console.log('Protection OK. Verified points: '+data.length)
}
;(async()=>{for(let i=0;i<15;i++){try{await check();return}catch(e){if(i===14)throw e;await new Promise(r=>setTimeout(r,1000))}}})()
JS
echo "Backup: $backup"
loginctl show-user "$(id -un)" -p Linger || true
echo "To enable startup before SSH login if Linger=no: sudo loginctl enable-linger $(id -un)"
