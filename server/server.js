const sites = require('./sites');
const trust = require('./trust');
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const express = require('express');
const { Server } = require('socket.io');

function coordinates(lat, lon) {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 &&
    Number.isFinite(lon) && Math.abs(lon) <= 180;
}

function distance(point, lat, lon) {
  const rad = Math.PI / 180;
  const a = Math.sin((point.lat - lat) * rad / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(point.lat * rad) *
    Math.sin((point.lon - lon) * rad / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

const { timingSafeEqual } = require('node:crypto');
function createTracker(file, keys, mailer, backupDir) {
  if (!Array.isArray(keys) || !keys.length || keys.some(k=>typeof k!=='string' || k.length<22))
    throw Error('Missing tracker credentials');
  const allowed = keys.map(k => Buffer.from('Bearer '+k));
  function authorized(req) {
    if (req.headers.origin) return false;
    const header = Buffer.from(req.headers.authorization || '');
    return allowed.some(key => key.length===header.length && timingSafeEqual(key,header)) || !!session(req);
  }
  const app = express();
  const server = createServer(app);
  app.disable('x-powered-by');
  const io = new Server(server, {serveClient:false, maxHttpBufferSize:16384,
    allowRequest: (req, done) => done(null, authorized(req))});
  app.use((req,res,next)=>{
    res.set('Cache-Control','no-store');
    if (req.headers.origin) return res.sendStatus(401);
    next();
  });
  app.use(express.json({ limit: '4kb' }));
  const storage = require('./database')(file, server);
  if (backupDir) require('./backup').schedule(storage.db,backupDir,server);
  const session = require('./accounts')(app, storage.db, mailer, storage.transaction);
  app.use((req,res,next)=>{
    if (!authorized(req)) return res.sendStatus(401);
    next();
  });
  // The first private key belongs to the panel. Other keys confer no staff rights.
  app.use('/admin/trust',(req,res,next)=>{
    const header=Buffer.from(req.headers.authorization || '');
    const panel=header.length===allowed[0].length && timingSafeEqual(header,allowed[0]);
    const user=panel ? null : session(req);
    const role=panel ? 'admin' : user?.role;
    const dispatch=req.method==='GET' && req.path==='/dispatch';
    const collect=req.method==='POST' && req.path==='/collection';
    if (role!=='admin' && !(role==='dispatcher' && (dispatch || collect)) &&
        !(role==='driver' && collect)) return res.sendStatus(403);
    req.actor=panel ? 'admin' : user.uid;
    req.actorRole=role;
    next();
  });
  require('./residents').routes(app,storage,io);
  io.use((socket,next)=>{
    const user=session(socket.request);
    if (!user && !authorized(socket.request)) return next(Error('Unauthorized'));
    socket.data.email=user?.email;
    next();
  });
  app.get('/admin/trust',(req,res)=>{
    const {tab='pending',q='',offset='0'}=req.query;
    if (!['pending','all','flags','events','issues'].includes(tab) || typeof q!=='string' ||
        q.length>254 || typeof offset!=='string' || !/^\d{1,8}$/.test(offset)) return res.sendStatus(400);
    const source = tab==='issues' ? 'site_issues' : tab==='flags' ? 'flags' : tab==='events' ? 'trust_events' : 'reports';
    const fields = source==='reports' ? 'r.beforeCount,r.afterCount,r.verdict,r.weight' :
      ['flags','site_issues'].includes(source) ? 'r.reason' : 'r.reason,r.delta,r.report';
    const search=q.trim().replace(/^#/,'').replace(/^№/,'').toLowerCase();
    const rows=storage.db.prepare(`SELECT r.id,r.site,r.email,r.time,u.name,u.trust,${fields}
      FROM ${source} r JOIN users u ON r.email=u.email
      WHERE (instr(lower(r.email),?) OR instr(lower(u.name),?) OR CAST(r.site AS TEXT)=?)
      ${tab==='pending'?'AND r.verdict IS NULL':''}
      ORDER BY r.id DESC LIMIT 26 OFFSET ?`).all(search,search,search,Number(offset));
    res.json({rows:rows.slice(0,25),more:rows.length>25});
  });
  app.post('/admin/trust',(req,res)=>{
    const {id,decision}=req.body || {};
    if (!Number.isSafeInteger(id) || id<1 || !['staff','false_report','abuse'].includes(decision))
      return res.sendStatus(400);
    const report=storage.db.prepare('SELECT site,verdict FROM reports WHERE id=?').get(id);
    if (!report) return res.sendStatus(404);
    if (report.verdict!==null) return res.sendStatus(409);
    storage.transaction(()=>trust.review(storage.db,id,decision,req.actor));
    changedSite(res,report.site);
  });
  app.get('/health', (_, res) => res.json({ status: 'ok' }));
  function current(p) { return trust.inspect(storage.db,p); }
  app.get('/admin/trust/aging',(_,res)=>res.json({steps:trust.aging(storage.db)}));
  app.post('/admin/trust/aging',(req,res)=>{
    const steps=req.body?.steps;
    if (!trust.validAging(steps)) return res.sendStatus(400);
    storage.db.prepare("INSERT OR REPLACE INTO settings(name,value) VALUES('aging',?)")
      .run(JSON.stringify(steps));
    io.emit('points_updated');
    res.sendStatus(204);
  });
  // Socket events carry only an ID. Resolve ownCount for the authenticated reader.
  function readPoints(req,res) {
    const {id}=req.query;
    if (id!==undefined && (typeof id!=='string' || !/^[1-9][0-9]{0,9}$/.test(id)))
      return res.sendStatus(400);
    const selected=id===undefined ? sites.list(storage.db) : [sites.get(storage.db,Number(id))].filter(Boolean);
    if (id!==undefined && !selected.length) return res.sendStatus(404);
    const email=session(req)?.email;
    const now=Date.now(), steps=trust.aging(storage.db);
    res.json(selected.map(p=>trust.inspect(storage.db,p,now,email,steps)));
  }
  app.get('/admin/trust/dispatch',readPoints);
  app.get('/get_points',readPoints);

  function changedSite(res,id) {
    io.emit('points_updated',{id});
    res.set('X-Site-Id',String(id)).sendStatus(204);
  }
  function commit(next,res,action,point,count,reset) {
    storage.commit(next,session(res.req),action,point,count,reset);
    changedSite(res,next.id);
  }

  // The authenticated actor is recorded with the collection.
  app.post(['/api/driver/collection','/api/driver/visit'],(req,res,next)=>{
    const user=session(req);
    if (user?.role!=='driver') return res.sendStatus(403);
    req.actor=user.uid;
    req.actorRole=user.role;
    next();
  },collect);
  app.post('/admin/trust/collection',collect);
  function collect(req,res) {
    const {id,revision,before_count=null}=req.body??{};
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(revision)) return res.sendStatus(400);
    const site=sites.get(storage.db,id);
    if (!site) return res.sendStatus(404);
    if (site.missing || revision!==(site.revision??0)) return res.sendStatus(409);
    // Both mobile and legacy driver requests must pass the same location checks.
    if (req.actorRole==='driver') {
      const {user_lat,user_lon,accuracy_m,fix_age_ms}=req.body;
      if (!coordinates(user_lat,user_lon) || !Number.isFinite(accuracy_m) ||
          accuracy_m<0 || accuracy_m>50 || !Number.isSafeInteger(fix_age_ms) ||
          fix_age_ms<0 || fix_age_ms>30000) return res.sendStatus(422);
      if (distance(site,user_lat,user_lon)>100) return res.sendStatus(422);
    }
    if (before_count!==null && (!Number.isSafeInteger(before_count) ||
        before_count<0 || before_count>site.total_capacity)) return res.sendStatus(400);
    const {outcome=req.path==='/api/driver/visit'?null:'full',emptied=before_count,reason=null}=req.body;
    if(!['full','partial','failed'].includes(outcome) ||
       (outcome==='partial' && (!Number.isSafeInteger(emptied)||emptied<1||emptied>=before_count)) ||
       (outcome==='full' && emptied!==before_count) ||
       (outcome==='failed' && (emptied!==0 || !['access','damage','truck','other'].includes(reason))) ||
       (outcome!=='failed' && reason!==null)) return res.sendStatus(400);
    storage.collect(site,Date.now(),req.actor,before_count,{
      outcome,emptied,reason,fix:req.actorRole==='driver'?req.body:undefined
    });
    changedSite(res,id);
  }

  app.post('/api/site-issues',(req,res)=>{
    const user=session(req);
    if (!user) return res.sendStatus(403);
    const {id,reason}=req.body??{};
    if (!Number.isSafeInteger(id) || !['damage','overflow','access','position','capacity','missing'].includes(reason))
      return res.sendStatus(400);
    if (!sites.get(storage.db,id)) return res.sendStatus(404);
    const now=Date.now();
    const recent=storage.db.prepare('SELECT site,reason FROM site_issues WHERE email=? AND time>?')
      .all(user.email,now-3600000);
    if (recent.some(r=>r.site===id && r.reason===reason)) return res.sendStatus(204);
    if (recent.length>=6) return res.sendStatus(429);
    storage.db.prepare('INSERT INTO site_issues(email,site,time,reason) VALUES(?,?,?,?)')
      .run(user.email,id,now,reason);
    res.sendStatus(204);
  });

  app.post('/save_site', (req, res) => {
    const { id, lat, lon, total_capacity, missing, revision } = req.body ?? {};
    const full_count = Object.hasOwn(req.body??{},'full_count') ? req.body.full_count : req.body?.fuel_count??null;
    if (id!=null && !Number.isSafeInteger(id)) return res.sendStatus(400);
    if (!coordinates(lat, lon) || typeof missing !== 'boolean' ||
        !Number.isInteger(total_capacity) || total_capacity < (missing ? 0 : 1) ||
        total_capacity > 2147483647 || (full_count!==null && (!Number.isInteger(full_count) ||
        full_count < 0 || full_count > total_capacity))) return res.sendStatus(400);
    if (id == null) {
      if (storage.db.prepare('SELECT 1 FROM sites WHERE lat=? AND lon=?').get(lat,lon)) return res.sendStatus(409);
      const nextId = storage.db.prepare('SELECT coalesce(max(id),0)+1 id FROM sites').get().id;
      if (nextId > 2147483647) return res.sendStatus(409);
      const initial = missing || session(req) ? null : full_count;
      return commit({id: nextId, lat, lon, total_capacity, full_count:initial,
        data_source:initial===null?'unknown':'manual',missing, revision: 1}, res,'create');
    }
    const old = sites.get(storage.db,id);
    if (!old) return res.sendStatus(404);
    if ((old.revision ?? 0) !== revision || lat !== old.lat || lon !== old.lon)
      return res.sendStatus(409);
    // Existing counts change only through the location-checked endpoint.
    if (old.total_capacity && Object.hasOwn(req.body,'fuel_count') && req.body.fuel_count!==full_count)
      return res.sendStatus(409);
    if (old.total_capacity && (full_count !== current(old).full_count || total_capacity < 1))
      return res.sendStatus(409);
    if (old.total_capacity===total_capacity && !!old.missing===missing) return res.sendStatus(204);
    const reset = !!old.missing!==missing || total_capacity<old.total_capacity;
    const changed = {...old, total_capacity, missing, revision: revision + 1};
    if (!old.total_capacity || (reset && ['resident','collection'].includes(old.data_source))) {
      changed.full_count = old.total_capacity || session(req) || missing ? null : full_count;
      changed.collection_valid = false;
      changed.data_source = changed.full_count===null?'unknown':'manual';
    }
    commit(changed,res,'edit',null,null,reset);
  });

  app.post(['/api/reports','/update_fuel'], (req, res) => {
    const { id, full_count=req.body?.fuel_count, user_lat, user_lon, previous_count } = req.body ?? {};
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(full_count) ||
        !coordinates(user_lat, user_lon)) return res.sendStatus(400);
    const stored = sites.get(storage.db,id);
    const point = stored && current(stored);
    if (!point) return res.sendStatus(404);
    if (point.missing) return res.sendStatus(409);
    if (full_count < 0 || full_count > point.total_capacity) return res.sendStatus(400);
    if (distance(point, user_lat, user_lon) > 100) return res.sendStatus(403);
    if ((req.body.cycle_id??0)!==point.cycle_id) return res.sendStatus(409);
    const user = session(req);
    const stale = (req.body.previous_unknown===true && point.full_count!==null) ||
      (previous_count !== undefined && previous_count !== point.full_count);
    // Another resident's observation changes the aggregate, but cannot
    // invalidate an independent vote from the same collection cycle.
    if (stale && (!user || point.data_source!=='resident' || !point.report_count ||
        storage.db.prepare('SELECT 1 FROM reports WHERE site=? AND email=? AND active=1').get(id,user.email)))
      return res.sendStatus(409);
    if (user) {
      const status = trust.check(storage.db,user.email,id,full_count);
      if (status) return res.sendStatus(status);
    } else if (full_count === point.full_count) return res.sendStatus(204);
    commit({...stored,full_count,data_source:user?'resident':'manual',revision:stored.revision+1},
      res,user?'report':'manual',point,full_count,!user);
  });
  return server;
}

module.exports = { createTracker };
if (require.main === module) {
  const port = Number(process.env.PORT ?? 5000);
  const host = '127.0.0.1';
  const secrets = process.env.TRACKER_SECRETS;
  if (!secrets) throw Error('Set TRACKER_SECRETS to the private key directory');
  const keys = [readFileSync(join(secrets,'admin.key'),'utf8').trim()];
  const server = createTracker(process.env.POINTS_FILE || join(__dirname, 'points.json'),keys,undefined,
    join(secrets,'..','backups','daily'));
  server.listen(port, host, () => console.log('TrashTracker listening on', host, port));
}
