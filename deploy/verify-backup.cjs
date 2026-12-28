// Run on the rig. Only the temporary restored database is writable.
const {DatabaseSync}=require('node:sqlite')
const fs=require('node:fs')
const {join}=require('node:path')
const {homedir}=require('node:os')
const assert=require('node:assert/strict')
const base=join(homedir(),'tracker-secure')
const daily=join(base,'backups','daily')
const name='tracker-'+new Date().toISOString().slice(0,10)+'.sqlite'
const source=join(daily,name)
assert.ok(fs.statSync(source).isFile(),'Missing daily snapshot')
assert.equal(fs.statSync(source).mode & 0o077,0,'Snapshot must be private')
const temp=fs.mkdtempSync(join(base,'backups','restore-test-'))
const target=join(temp,'restored.sqlite')
try {
  require('node:child_process').execFileSync(process.execPath,
    [join(base,'current','server','backup.js'),source,target])
  const copy=new DatabaseSync(target,{readOnly:true})
  try {
    // The daily snapshot may predate today's upgrade.
    assert.ok([8,9,10].includes(copy.prepare('PRAGMA user_version').get().user_version))
    assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    assert.equal(copy.prepare('PRAGMA foreign_key_check').get(),undefined)
    for(const table of ['users','sites','reports','collections','site_history','settings','trust_events'])
      copy.prepare('SELECT count(*) FROM '+table).get()
    assert.equal(copy.prepare(`SELECT count(*) n FROM sites s WHERE NOT EXISTS
      (SELECT 1 FROM site_history h WHERE h.site=s.id AND h.revision=s.revision)`).get().n,0)
    console.log('Verified daily backup and isolated restore:',name)
  } finally {copy.close()}
} finally {fs.rmSync(temp,{recursive:true,force:true})}
