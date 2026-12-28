const trust = require('./trust');
const DAY = 86400000;

function migrate(db) {
  if (db.prepare('PRAGMA user_version').get().user_version >= 3) return;
  db.exec(`
    ALTER TABLE users ADD COLUMN registered INTEGER;
    ALTER TABLE users ADD COLUMN seen INTEGER;
    ALTER TABLE users ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE users ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE users ADD COLUMN uid TEXT;
    UPDATE users SET uid=lower(hex(randomblob(16))),
      seen=nullif(max(
        coalesce((SELECT max(time) FROM reports WHERE reports.email=users.email),0),
        coalesce((SELECT max(json_extract(value,'$.until')) FROM json_each(users.sessions))-2592000000,0)
      ),0);
    CREATE UNIQUE INDEX users_uid ON users(uid);
    CREATE TABLE resident_audit(
      id INTEGER PRIMARY KEY, time INTEGER, actor TEXT, email TEXT, action TEXT,
      reason TEXT, previous INTEGER, result INTEGER, report INTEGER
    );
    PRAGMA user_version=3;
  `);
}

function audit(db,actor,email,action,reason,previous,result,report=null) {
  db.prepare('INSERT INTO resident_audit(time,actor,email,action,reason,previous,result,report) VALUES(?,?,?,?,?,?,?,?)')
    .run(Date.now(),actor,email,action,reason,previous,result,report);
}

function routes(app,{db,transaction},io) {
  const path='/admin/trust/residents';
  const role=db.prepare('PRAGMA user_version').get().user_version>=8 ? 'u.role' : "'resident'";
  const summary=`SELECT uid,${role} AS role,u.email,name,avatar,verified,registered,seen,blocked,version,trust,
    count(r.id) total,coalesce(sum(score),0) rating,count(CASE WHEN verdict='staff' THEN 1 END) confirmed,
    count(CASE WHEN verdict IN ('false_report','abuse') THEN 1 END) rejected
    FROM users u LEFT JOIN reports r ON r.email=u.email`;
  app.get(path,(req,res)=>{
    const {uid,tab='reports',offset='0'}=req.query;
    if(typeof offset!=='string'||!/^\d{1,8}$/.test(offset) || (uid!==undefined && typeof uid!=='string'))
      return res.sendStatus(400);
    const now=Date.now();
    if (!uid && tab!=='audit') {
      const users=db.prepare(summary+' GROUP BY u.email ORDER BY seen DESC').all();
      return res.json({now,users});
    }
    const user=uid?db.prepare(summary+' WHERE uid=? GROUP BY u.email').get(uid):null;
    if(uid&&!user)return res.sendStatus(404);
    const sources={
      reports:'SELECT id,time,site,beforeCount,afterCount,verdict,score FROM reports',
      events:'SELECT id,time,site,reason,delta,report FROM trust_events',
      audit:'SELECT * FROM resident_audit'
    };
    if(typeof tab!=='string'||!Object.hasOwn(sources,tab))return res.sendStatus(400);
    const sql=sources[tab]+(user?' WHERE email=?':'')+' ORDER BY id DESC LIMIT 26 OFFSET ?';
    const rows=db.prepare(sql).all(...(user?[user.email]:[]),Number(offset));
    res.json({now,user,rows:rows.slice(0,25),more:rows.length>25});
  });
  app.post(path,(req,res)=>{
    const {uid,action,days,reason,delta,version,role}=req.body||{};
    if(typeof uid!=='string'||typeof reason!=='string'||!reason.trim()||reason.length>400 ||
       !['block','unblock','revoke','adjust','role'].includes(action))return res.sendStatus(400);
    const user=db.prepare('SELECT email,role,trust,blocked,version FROM users WHERE uid=?').get(uid);
    if(!user)return res.sendStatus(404);
    if(action==='role'){
      if(!['resident','driver','dispatcher','admin'].includes(role))return res.sendStatus(400);
      if(role===user.role)return res.sendStatus(409);
    }
    const revoke=['block','revoke','role'].includes(action);
    const now=Date.now();
    const blocked=user.blocked===-1 || user.blocked>now;
    if(version!==user.version || (action==='block'&&blocked) || (action==='unblock'&&!blocked))
      return res.sendStatus(409);
    if(action==='block' && ![1,7,30,-1].includes(days))return res.sendStatus(400);
    if(action==='adjust' && (!Number.isInteger(delta)||!delta||user.trust+delta<0||user.trust+delta>100))
      return res.sendStatus(400);
    const email=user.email;
    transaction(()=>{
      let previous=null,result=null;
      if(action==='adjust'){
        previous=user.trust;
        result=previous+delta;
        trust.adjust(db,email,'manual',delta);
      }
      if(action==='block'||action==='unblock'){
        previous=user.blocked;
        result=action==='unblock'?0:days===-1?-1:now+days*DAY;
        db.prepare('UPDATE users SET blocked=? WHERE uid=?').run(result,uid);
      }
      if(action==='role'){
        previous=user.role;
        result=role;
        db.prepare('UPDATE users SET role=? WHERE uid=?').run(role,uid);
      }
      if(revoke){
        db.prepare("UPDATE users SET sessions='[]' WHERE uid=?").run(uid);
        db.prepare('DELETE FROM codes WHERE email=?').run(email);
      }
      db.prepare('UPDATE users SET version=version+1 WHERE uid=?').run(uid);
      audit(db,req.actor,email,action,reason.trim(),previous,result);
    });
    if(revoke){
      for(const socket of io.sockets.sockets.values())
        if(socket.data.email===email) socket.disconnect(true);
    }
    res.sendStatus(204);
  });
}
module.exports={migrate,audit,routes};
