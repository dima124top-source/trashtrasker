const trust = require('./trust');
const fs = require('node:fs');
const {DatabaseSync} = require('node:sqlite');

module.exports = function open(file, server) {
  const db = new DatabaseSync(file + '.sqlite');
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
  transaction(() => {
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
      CREATE TABLE IF NOT EXISTS tracker (id INTEGER PRIMARY KEY, points TEXT);
    `);
    if (!db.prepare('PRAGMA user_version').get().user_version) {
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
        save(points);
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
  });
  function save(points) {
    db.prepare('INSERT OR REPLACE INTO tracker VALUES(1,?)').run(JSON.stringify(points));
  }
  function collect(points, site, now, actor, beforeCount=null) {
    const cycle = (site.cycle_id??0)+1;
    const next = points.map(p=>p===site ? {...p,cycle_id:cycle,last_collection_at:now,collection_valid:true,
      data_source:'collection',fuel_count:0,revision:(p.revision??0)+1} : p);
    transaction(()=>{
      db.prepare('INSERT INTO collections(site,cycle_id,time,actor,before_count) VALUES(?,?,?,?,?)')
        .run(site.id,cycle,now,actor,beforeCount);
      trust.confirmCollection(db,site,beforeCount,now);
      db.prepare('UPDATE reports SET active=0 WHERE site=?').run(site.id);
      save(next);
    });
    return next;
  }
  function commit(points, email, point, count, resetSite) {
    transaction(() => {
      if (resetSite) db.prepare('UPDATE reports SET active=0 WHERE site=?').run(resetSite.id);
      if (email && point) {
        const updated = points.find(p=>p.id===point.id);
        updated.fuel_count = trust.record(db,email,point,count);
        updated.data_source='resident';
      }
      save(points);
    });
  }
  return {db,commit,transaction,collect};
};
