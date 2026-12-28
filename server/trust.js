const sites = require('./sites');
const countOf = p => Object.hasOwn(p,'full_count') ? p.full_count : p.fuel_count;
const DAY = 86400000;
const MINUTE = 60000;
// Exclusive upper age in minutes, then percent of the original vote weight.
const DEFAULT_AGING = [[30,100],[60,90],[120,75],[240,50],[360,30],[720,10]];

function validAging(steps) {
  return Array.isArray(steps) && steps.length===DEFAULT_AGING.length &&
    steps.every((step,i)=>Array.isArray(step) && step.length===2 &&
      Number.isSafeInteger(step[0]) && step[0]>(i?steps[i-1][0]:0) && step[0]<=10080 &&
      Number.isInteger(step[1]) && step[1]>0 && step[1]<=(i?steps[i-1][1]:100));
}

function aging(db) {
  // Read-only beta snapshots may predate the settings table.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='settings'").get())
    return DEFAULT_AGING;
  const row=db.prepare("SELECT value FROM settings WHERE name='aging'").get();
  return row ? JSON.parse(row.value) : DEFAULT_AGING;
}

function freshness(steps,age) {
  if (age<0) return 0;
  return steps.find(([minutes])=>age<minutes*MINUTE)?.[1]??0;
}

function weight(score) {
  return [0.5,1,1.3,1.6,2][Math.min(4,Math.floor(score/20))];
}

function legacyWeight(value) {
  const level=[2,5,10,15,20].indexOf(value);
  if (level<0) throw Error('Unknown legacy report weight');
  return weight(20*level);
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings(name TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS trust_events(
      id INTEGER PRIMARY KEY, email TEXT REFERENCES users(email), time INTEGER,
      reason TEXT, delta INTEGER, report INTEGER REFERENCES reports(id), peer TEXT, site INTEGER
    );
    CREATE INDEX IF NOT EXISTS trust_user ON trust_events(email,time);
    CREATE TABLE IF NOT EXISTS flags(
      id INTEGER PRIMARY KEY, email TEXT, site INTEGER, time INTEGER, reason TEXT
    );
    CREATE INDEX IF NOT EXISTS reports_site ON reports(site,time);
    CREATE INDEX IF NOT EXISTS reports_time ON reports(email,time);
  `);
  if (db.prepare('PRAGMA user_version').get().user_version < 2) {
    db.exec(`
      ALTER TABLE users ADD COLUMN trust INTEGER NOT NULL DEFAULT 30;
      ALTER TABLE reports ADD COLUMN weight INTEGER;
      ALTER TABLE reports ADD COLUMN verdict TEXT;
      ALTER TABLE reports ADD COLUMN active INTEGER NOT NULL DEFAULT 0;
      PRAGMA user_version=2;
    `);
    for (const u of db.prepare('SELECT email FROM users WHERE verified=1').all())
      adjust(db,u.email,'verified',3);
  }
}

function adjust(db,email,reason,amount,report=null,peer=null,now=Date.now()) {
  const old = db.prepare('SELECT trust FROM users WHERE email=?').get(email).trust;
  const delta = Math.max(-old,Math.min(100-old,amount));
  db.prepare('UPDATE users SET trust=trust+? WHERE email=?').run(delta,email);
  db.prepare('INSERT INTO trust_events(email,time,reason,delta,report,peer,site) VALUES(?,?,?,?,?,?,?)')
    .run(email,now,reason,delta,report?.id??null,peer,report?.site??null);
}

function votes(db,site,now,steps=aging(db)) {
  const lifetime=steps.at(-1)[0]*MINUTE;
  const rows=db.prepare(`SELECT * FROM reports WHERE site=? AND active=1 AND time>? AND time<=?
    ORDER BY afterCount,id`).all(site,now-lifetime,now);
  // Read-only beta databases can still use the pre-v7 weight scale.
  const legacy=rows.length && db.prepare('PRAGMA user_version').get().user_version<7;
  for (const row of rows) {
    const base=legacy ? legacyWeight(row.weight) : row.weight;
    // Thousandths keep ties exact, including fractional weights and percent aging.
    row.weight=Math.round(base*10)*freshness(steps,now-row.time);
  }
  return rows;
}

function consensus(rows,previous) {
  if (!rows.length) return {fuel_count:previous,confidence:'stale',support:0};
  const total = rows.reduce((n,r)=>n+r.weight,0);
  let sum = 0, value;
  for (const [i,row] of rows.entries()) {
    sum += row.weight;
    if (2*sum < total) continue;
    value = row.afterCount;
    if (2*sum===total && rows[i+1].afterCount===previous) value=previous;
    break;
  }
  const matches = rows.filter(r=>r.afterCount===value);
  const majority = matches.reduce((n,r)=>n+r.weight,0)*2>total;
  return {fuel_count:value, support:matches.length,
    confidence:matches.length>=2 && matches.length*2>rows.length && majority ? 'high' : rows.length>1 ? 'conflict' : 'pending'};
}

// Agreement and age are independent. Two old votes can still agree.
function dispatch({confidence,full_count,total_capacity,freshnessPercent:age}) {
  if (confidence==='conflict') return 'clarify';
  if (!Number.isFinite(age) || age<=0 || age>100 || full_count==null) return 'recheck';
  if (confidence==='pending' || confidence==='partial') return 'clarify';
  if (confidence!=='high' && confidence!=='collected') return 'recheck';
  if (age<50) return 'refresh';
  if (full_count<total_capacity) return 'space';
  if (confidence!=='high' || full_count!==total_capacity || total_capacity<=0) return 'recheck';
  return age>=75 ? 'route' : 'consider';
}

function inspect(db,point,now=Date.now(),email,steps=aging(db)) {
  const rows = votes(db,point.id,now,steps);
  const lifetime = steps.at(-1)[0]*MINUTE;
  const repeatAfter = steps[0][0]*MINUTE;
  const nextChange = time => time + steps.find(([end])=>now-time<end*MINUTE)[0]*MINUTE;
  const state = {...point,cycle_id:point.cycle_id??0,last_collection_at:point.last_collection_at??null,
    last_report_at:null,report_count:rows.length,support:0,validUntil:0,updatedAt:0};
  function result(count,source,confidence,fields={}) {
    const site={...state,full_count:count,fuel_count:count,data_source:source,confidence,...fields};
    return {...site,dispatch:site.collection_issue?'clarify':dispatch(site)};
  }
  if (!rows.length) {
    const last = db.prepare(`SELECT afterCount,time FROM reports WHERE site=? AND active=1
      AND time<=? ORDER BY time DESC,id DESC LIMIT 1`).get(point.id,now);
    if (last) return result(null,'resident','stale',{
      last_report_at:last.time,updatedAt:last.time,freshnessPercent:0
    });
    if (point.collection_valid && state.last_collection_at!=null && ['resident','collection'].includes(point.data_source)) {
      const time=state.last_collection_at;
      const percent=freshness(steps,now-time);
      const left=point.remaining??0;
      return result(percent?left:null,'collection',percent?(left?'partial':'collected'):'stale',{
        updatedAt:time,validUntil:time+lifetime,freshnessPercent:percent,nextChangeAt:percent?nextChange(time):0
      });
    }
    if (countOf(point)!=null && point.data_source!=='resident')
      return result(countOf(point),point.data_source??'legacy','stale');
    return result(null,'unknown','unknown');
  }
  const vote = consensus(rows,countOf(point));
  const matching = rows.filter(r=>r.afterCount===vote.fuel_count);
  const updatedAt=Math.max(...matching.map(r=>r.time));
  const lastReport=Math.max(...rows.map(r=>r.time));
  return result(vote.fuel_count,'resident',vote.confidence,{
    support:vote.support,last_report_at:lastReport,updatedAt,
    freshnessPercent:freshness(steps,now-updatedAt),
    validUntil:updatedAt+lifetime,nextChangeAt:Math.min(...rows.map(r=>nextChange(r.time))),
    ownCount:rows.find(r=>r.email===email && r.time>now-repeatAfter)?.afterCount});
}

function check(db,email,site,count,now=Date.now()) {
  const latest = db.prepare('SELECT * FROM reports WHERE email=? AND site=? AND active=1').get(email,site);
  if (latest && latest.afterCount===count && latest.time>now-aging(db)[0][0]*MINUTE) return 204;
  const recent = db.prepare('SELECT count(*) n FROM reports WHERE email=? AND time>?').get(email,now-60000);
  if (recent.n<6) return 0;
  db.prepare(`INSERT INTO flags(email,site,time,reason) SELECT ?,?,?,'rate'
    WHERE NOT EXISTS(SELECT 1 FROM flags WHERE email=? AND time>?)`).run(email,site,now,email,now-60000);
  return 429;
}

// Automatic rewards share a rolling 24-hour limit. Staff decisions are independent.
function reward(db,report,reason,amount,now,peer=null) {
  const recent=db.prepare(`SELECT 1 FROM trust_events WHERE email=? AND reason=?
    AND (report=? OR (time>? AND (site=? OR peer=?)))`)
    .get(report.email,reason,report.id,now-DAY,report.site,peer);
  if (recent) return;
  const gain=db.prepare(`SELECT coalesce(sum(delta),0) n FROM trust_events
    WHERE email=? AND time>? AND reason IN ('peer','driver')`).get(report.email,now-DAY).n;
  if (gain<10) adjust(db,report.email,reason,Math.min(amount,10-gain),report,peer,now);
}

function confirmCollection(db,site,count,now) {
  if (count==null) return;
  for (const report of votes(db,site.id,now)) {
    if (report.cycle_id===(site.cycle_id??0) && report.afterCount===count)
      reward(db,report,'driver',3,now);
  }
}

function record(db,email,point,count,now=Date.now()) {
  const recent = db.prepare('SELECT 1 FROM reports WHERE email=? AND site=? AND time>? AND score=1')
    .get(email,point.id,now-DAY);
  const user = db.prepare('SELECT trust FROM users WHERE email=?').get(email);
  db.prepare('UPDATE reports SET active=0 WHERE email=? AND site=? AND active=1').run(email,point.id);
  db.prepare(`INSERT INTO reports(email,site,beforeCount,afterCount,time,score,weight,active,cycle_id)
    VALUES(?,?,?,?,?,?,?,1,?)`).run(email,point.id,countOf(point),count,now,recent?0:1,weight(user.trust),point.cycle_id??0);
  const rows = votes(db,point.id,now);
  const result = consensus(rows,countOf(point));
  if (result.confidence==='high' && count===result.fuel_count) {
    const matching = rows.filter(r=>r.afterCount===count);
    for (const report of matching) {
      const peer = matching.find(r=>r.email!==report.email &&
        (r.email===email || report.email===email));
      if (peer) reward(db,report,'peer',1,now,peer.email);
    }
  }
  return result.fuel_count;
}

function review(db,id,reason,actor='CLI') {
  const amount = {staff:5,false_report:-5,abuse:-20}[reason];
  if (!Number.isInteger(amount)) throw Error('Invalid decision');
  const row = db.prepare('SELECT * FROM reports WHERE id=? AND verdict IS NULL').get(id);
  if (!row) throw Error('Unknown or already reviewed report');
  db.prepare('UPDATE reports SET verdict=?,active=CASE WHEN ?<0 THEN 0 ELSE active END WHERE id=?')
    .run(reason,amount,id);
  if (amount<0) {
    db.prepare('UPDATE reports SET score=0 WHERE id=?').run(id);
    const point = row.active && sites.get(db,row.site);
    if (point) {
      const state = inspect(db,point);
      sites.write(db,{...point,full_count:state.full_count,data_source:state.data_source,
        revision:point.revision+1},reason,actor);
    }
  }
  const before=db.prepare('SELECT trust FROM users WHERE email=?').get(row.email).trust;
  adjust(db,row.email,reason,amount,row);
  require('./residents').audit(db,actor,row.email,reason,reason,before,Math.max(0,Math.min(100,before+amount)),id);
}

module.exports = {dispatch,legacyWeight,confirmCollection,aging,validAging,freshness,migrate,adjust,inspect,check,record,review,consensus,weight};
