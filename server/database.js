const sites = require('./sites');
const trust = require('./trust');
const fs = require('node:fs');
const {DatabaseSync} = require('node:sqlite');

module.exports = function open(file, server) {
  const db = new DatabaseSync(file + '.sqlite');
  const version=db.prepare('PRAGMA user_version').get().user_version;
  try {
    if (version>10) throw Error('Unsupported database version '+version);
    if (version && version<10) require('./backup').beforeMigration(db,file);
    transaction(migrate);
  } catch (error) {
    db.close();
    throw error;
  }
  server.once('close', () => db.close());
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      fn();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function migrate() {
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        email TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL, sessions TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT '', avatar INTEGER NOT NULL DEFAULT 0,
        verified INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS reports (
        id INTEGER PRIMARY KEY, email TEXT REFERENCES users(email), site INTEGER NOT NULL,
        beforeCount INTEGER, afterCount INTEGER, time INTEGER, score INTEGER
      );
      CREATE INDEX IF NOT EXISTS reports_user ON reports(email,id);
      CREATE TABLE IF NOT EXISTS site_issues(
        id INTEGER PRIMARY KEY, email TEXT NOT NULL REFERENCES users(email),
        site INTEGER NOT NULL, time INTEGER NOT NULL, reason TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS issues_user_time ON site_issues(email,time);
      CREATE TABLE IF NOT EXISTS codes (
        email TEXT PRIMARY KEY REFERENCES users(email), purpose TEXT, hash TEXT, expires INTEGER, tries INTEGER
      );
    `);
    if (version<8) db.exec('CREATE TABLE IF NOT EXISTS tracker (id INTEGER PRIMARY KEY, points TEXT)');
    if (!version) {
      const legacy = file + '.accounts';
      if (fs.existsSync(legacy)) {
        for (const u of JSON.parse(fs.readFileSync(legacy,'utf8'))) {
          db.prepare('INSERT INTO users(email,salt,hash,sessions) VALUES(?,?,?,?)')
            .run(u.email,u.salt,u.hash,JSON.stringify(u.sessions));
        }
      }
      db.exec('PRAGMA user_version=1');
    }
    trust.migrate(db);
    require('./residents').migrate(db);
    if (db.prepare('PRAGMA user_version').get().user_version<4) {
      // Verification and password recovery must not replace each other's codes.
      db.exec(`
        DROP TABLE codes;
        CREATE TABLE codes(email TEXT REFERENCES users(email), purpose TEXT, hash TEXT,
          expires INTEGER, tries INTEGER, PRIMARY KEY(email,purpose));
        PRAGMA user_version=4;
      `);
    }
    if (db.prepare('PRAGMA user_version').get().user_version < 5) {
      db.exec(`
        CREATE TABLE site_baselines(site INTEGER PRIMARY KEY, initialCount INTEGER NOT NULL);
        INSERT INTO site_baselines SELECT site,beforeCount FROM reports
          WHERE id IN (SELECT min(id) FROM reports WHERE active=1 GROUP BY site);
        UPDATE reports SET score=0,active=0 WHERE verdict IN ('false_report','abuse');
        PRAGMA user_version=5;
      `);
    }
    if (db.prepare('PRAGMA user_version').get().user_version < 6) {
      db.exec(`
        ALTER TABLE reports ADD COLUMN cycle_id INTEGER NOT NULL DEFAULT 0;
        CREATE TABLE collections(
          site INTEGER NOT NULL, cycle_id INTEGER NOT NULL, time INTEGER NOT NULL,
          actor TEXT NOT NULL, PRIMARY KEY(site,cycle_id)
        );
      `);
      const snapshot = db.prepare('SELECT points FROM tracker WHERE id=1').get();
      if (snapshot) {
        const points = JSON.parse(snapshot.points);
        for (const p of points) {
          const active = db.prepare('SELECT 1 FROM reports WHERE site=? AND active=1').get(p.id);
          const baseline = db.prepare('SELECT 1 FROM site_baselines WHERE site=?').get(p.id);
          const last = db.prepare('SELECT verdict FROM reports WHERE site=? ORDER BY id DESC LIMIT 1').get(p.id);
          if (active) p.data_source='resident';
          else if (baseline || ['abuse','false_report'].includes(last?.verdict)) {
            // A cached aggregate cannot establish a valid observation.
            p.fuel_count=null;
            p.data_source='unknown';
          }
        }
        db.prepare('UPDATE tracker SET points=? WHERE id=1').run(JSON.stringify(points));
      }
      db.exec('DROP TABLE site_baselines; PRAGMA user_version=6');
    }
    if (db.prepare('PRAGMA user_version').get().user_version < 7) {
      // Map the stored category, not the author's current trust. A single CASE
      // prevents the new maximum (2) being remapped as the old minimum (2).
      const cases=[2,5,10,15,20].map(w=>'WHEN '+w+' THEN '+trust.legacyWeight(w)).join(' ');
      db.exec(`
        UPDATE reports SET weight=CASE weight ${cases} ELSE weight END WHERE weight IS NOT NULL;
        ALTER TABLE collections ADD COLUMN before_count INTEGER;
        PRAGMA user_version=7;
      `);
    }
    if (version<8) sites.migrate(db,file);
    if (version<9) db.exec(`
      ALTER TABLE users RENAME COLUMN role TO old_role;
      ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'resident'
        CHECK(role IN ('resident','driver','dispatcher','admin'));
      UPDATE users SET role=old_role;
      ALTER TABLE users DROP COLUMN old_role;
      PRAGMA user_version=9;
    `);
    if(version<10) db.exec(`
      CREATE TABLE IF NOT EXISTS collection_visits(
        site INTEGER, revision INTEGER, time INTEGER NOT NULL, actor TEXT NOT NULL,
        outcome TEXT NOT NULL, before_count INTEGER, emptied INTEGER, reason TEXT,
        lat REAL, lon REAL, accuracy REAL, fix_age INTEGER, PRIMARY KEY(site,revision)
      ) STRICT;
      PRAGMA user_version=10;
    `);
  }
  function collect(site, now, actor, beforeCount=null, visit={}) {
    const {outcome='full',emptied=beforeCount,reason=null,fix={}}=visit;
    const remaining=outcome==='partial'?beforeCount-emptied:0;
    function log(){
      db.prepare(`INSERT INTO collection_visits VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(site.id,site.revision+1,now,actor,outcome,beforeCount,emptied,reason,
          fix.user_lat??null,fix.user_lon??null,fix.accuracy_m??null,fix.fix_age_ms??null);
      if(outcome==='failed'){
        db.prepare("UPDATE sites SET extra=json_set(extra,'$.collection_issue',?) WHERE id=?").run(reason,site.id);
      }else{
        db.prepare("UPDATE sites SET extra=json_set(json_remove(extra,'$.collection_issue'),'$.remaining',?) WHERE id=?").run(remaining,site.id);
      }
    }
    if(outcome==='failed') return transaction(()=>{
      sites.write(db,{...site,revision:site.revision+1},'failed',actor,now);
      log();
    });
    const cycle = (site.cycle_id??0)+1;
    const next = {...site,cycle_id:cycle,last_collection_at:now,collection_valid:true,
      data_source:'collection',full_count:remaining,revision:site.revision+1};
    transaction(()=>{
      db.prepare('INSERT INTO collections(site,cycle_id,time,actor,before_count) VALUES(?,?,?,?,?)')
        .run(site.id,cycle,now,actor,beforeCount);
      trust.confirmCollection(db,site,beforeCount,now);
      db.prepare('UPDATE reports SET active=0 WHERE site=?').run(site.id);
      sites.write(db,next,outcome==='partial'?'partial':'collection',actor,now);
      log();
    });
    return next;
  }
  function commit(next,user,action,point,count,reset) {
    transaction(() => {
      if (reset) db.prepare('UPDATE reports SET active=0 WHERE site=?').run(next.id);
      if (user && point) {
        next.full_count = trust.record(db,user.email,point,count);
        next.data_source='resident';
      }
      sites.write(db,next,action,user?.uid??'admin');
    });
  }
  return {db,commit,transaction,collect};
};
