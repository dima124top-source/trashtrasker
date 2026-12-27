// Local operator tool. Requires filesystem access to the private database.
const {DatabaseSync} = require('node:sqlite');
const {review} = require('./trust');
const file = require('node:path').join(require('node:os').homedir(),'tracker-secure/data/points.json.sqlite');
if (!require('node:fs').existsSync(file)) throw Error('Missing tracker database');
const db = new DatabaseSync(file);
db.exec('PRAGMA busy_timeout=3000');
const [id,decision] = process.argv.slice(2);
try {
  if (!id) {
    console.table(db.prepare(`SELECT id,site,email,afterCount,datetime(time/1000,'unixepoch') utc,verdict
      FROM reports ORDER BY id DESC LIMIT 30`).all());
    console.table(db.prepare('SELECT * FROM flags ORDER BY id DESC LIMIT 20').all());
  } else {
    db.exec('BEGIN IMMEDIATE');
    review(db,Number(id),decision);
    db.exec('COMMIT');
    console.log('Decision saved');
  }
} finally { db.close(); }
