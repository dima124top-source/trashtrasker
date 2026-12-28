const fs = require('node:fs');
const {join} = require('node:path');
const {randomUUID} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');

function snapshot(db,target) {
  if (fs.existsSync(target)) throw Error('Backup already exists');
  db.prepare('VACUUM INTO ?').run(target);
  fs.chmodSync(target,0o600);
  const copy=new DatabaseSync(target,{readOnly:true});
  try {
    if (copy.prepare('PRAGMA quick_check').get().quick_check!=='ok')
      throw Error('Backup failed SQLite verification');
  } finally { copy.close(); }
}

function beforeMigration(db,file) {
  const dir=file+'.backups';
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  snapshot(db,join(dir,'pre-v10-'+Date.now()+'-'+randomUUID()+'.sqlite'));
}

function daily(db,dir,now=new Date()) {
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const target=join(dir,'tracker-'+now.toISOString().slice(0,10)+'.sqlite');
  if (fs.existsSync(target)) return;
  const temp=target+'.'+randomUUID()+'.tmp';
  try {
    snapshot(db,temp);
    fs.renameSync(temp,target);
  } finally { fs.rmSync(temp,{force:true}); }
  const files=fs.readdirSync(dir).filter(f=>/^tracker-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f)).sort();
  for (const file of files.slice(0,-7)) fs.unlinkSync(join(dir,file));
}

function schedule(db,dir,server) {
  function run() {
    try { daily(db,dir); }
    catch (error) { console.error('SQLite backup failed:',error.message); }
  }
  run();
  const timer=setInterval(run,3600000);
  timer.unref();
  server.once('close',()=>clearInterval(timer));
}

if (require.main===module) {
  const [source,target]=process.argv.slice(2);
  if (!source || !target) throw Error('Usage: node backup.js source.sqlite new.sqlite');
  const db=new DatabaseSync(source,{readOnly:true});
  try { snapshot(db,target); } finally { db.close(); }
}
module.exports={beforeMigration,daily,schedule};
