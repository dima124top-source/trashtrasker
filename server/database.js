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
  });
  function commit(points, email, point, count, resetSite) {
    transaction(() => {
      if (resetSite) db.prepare('DELETE FROM site_baselines WHERE site=?').run(resetSite.id);
      if (resetSite) db.prepare('UPDATE reports SET active=0 WHERE site=?').run(resetSite.id);
      if (email && point) {
        const updated = points.find(p=>p.id===point.id);
        updated.fuel_count = trust.record(db,email,point,count);
      }
      db.prepare('INSERT OR REPLACE INTO tracker VALUES(1,?)').run(JSON.stringify(points));
    });
  }
  return {db,commit,transaction};
};
