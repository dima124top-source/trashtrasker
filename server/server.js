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
function createTracker(file, keys, mailer) {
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
  const session = require('./accounts')(app, storage.db, mailer, storage.transaction);
  app.use((req,res,next)=>{
    if (!authorized(req)) return res.sendStatus(401);
    next();
  });
  // Only the panel's private credential may access resident records.
  app.use('/admin/trust',(req,res,next)=>{
    const header=Buffer.from(req.headers.authorization || '');
    if (header.length!==allowed[0].length || !timingSafeEqual(header,allowed[0])) return res.sendStatus(403);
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
    storage.transaction(()=>trust.review(storage.db,id,decision,'admin'));
    points = JSON.parse(storage.db.prepare('SELECT points FROM tracker WHERE id=1').get().points);
    changedSite(res,report.site);
  });
  const snapshot = storage.db.prepare('SELECT points FROM tracker WHERE id=1').get();
  let points;
  try {
    points = JSON.parse(snapshot?.points ?? readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    points = [];
  }
  const ids = new Set();
  for (const p of points) {
    if (!Number.isSafeInteger(p.id) || ids.has(p.id) || !coordinates(p.lat, p.lon) ||
        !Number.isSafeInteger(p.total_capacity) || p.total_capacity < (p.missing ? 0 : 1) ||
        p.fuel_count !== null && (!Number.isSafeInteger(p.fuel_count) || p.fuel_count < 0 || p.fuel_count > p.total_capacity)) {
      throw new Error('Invalid point in ' + file);
    }
    ids.add(p.id);
  }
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
    const selected=id===undefined ? points : points.filter(p=>p.id===Number(id));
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
  if (!snapshot) storage.commit(points);
  function commit(next, res, point, count, resetSite) {
    storage.commit(next, session(res.req)?.email, point, count, resetSite);
    points = next;
    changedSite(res,point?.id ?? res.req.body.id ?? next.at(-1).id);
  }

  // The private panel records a driver's confirmation. Residents cannot close a cycle.
  app.post('/admin/trust/collection',(req,res)=>{
    const {id,revision,before_count=null}=req.body??{};
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(revision)) return res.sendStatus(400);
    const site=points.find(p=>p.id===id);
    if (!site) return res.sendStatus(404);
    if (site.missing || revision!==(site.revision??0)) return res.sendStatus(409);
    if (before_count!==null && (!Number.isSafeInteger(before_count) ||
        before_count<0 || before_count>site.total_capacity)) return res.sendStatus(400);
    points=storage.collect(points,site,Date.now(),'admin',before_count);
    changedSite(res,id);
  });

  app.post('/api/site-issues',(req,res)=>{
    const user=session(req);
    if (!user) return res.sendStatus(403);
    const {id,reason}=req.body??{};
    if (!Number.isSafeInteger(id) || !['damage','overflow','access','position','capacity','missing'].includes(reason))
      return res.sendStatus(400);
    if (!points.some(p=>p.id===id)) return res.sendStatus(404);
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
    const { id, lat, lon, total_capacity, fuel_count=null, missing, revision } = req.body ?? {};
    if (!coordinates(lat, lon) || typeof missing !== 'boolean' ||
        !Number.isInteger(total_capacity) || total_capacity < (missing ? 0 : 1) ||
        total_capacity > 2147483647 || (fuel_count!==null && (!Number.isInteger(fuel_count) ||
        fuel_count < 0 || fuel_count > total_capacity))) return res.sendStatus(400);
    if (id == null) {
      if (points.some(p => p.lat === lat && p.lon === lon)) return res.sendStatus(409);
      const nextId = points.reduce((max, p) => Math.max(max, p.id), 0) + 1;
      if (nextId > 2147483647) return res.sendStatus(409);
      const initial = missing || session(req) ? null : fuel_count;
      return commit([...points, {id: nextId, lat, lon, total_capacity, fuel_count:initial,
        data_source:initial===null?'unknown':'manual',missing, revision: 1}], res);
    }
    const old = points.find(p => p.id === id);
    if (!old) return res.sendStatus(404);
    if ((old.revision ?? 0) !== revision || lat !== old.lat || lon !== old.lon)
      return res.sendStatus(409);
    // Existing counts change only through the location-checked endpoint.
    if (old.total_capacity && (fuel_count !== current(old).fuel_count || total_capacity < 1))
      return res.sendStatus(409);
    if (old.total_capacity===total_capacity && !!old.missing===missing) return res.sendStatus(204);
    const reset = !!old.missing!==missing || total_capacity<old.total_capacity;
    const changed = {...old, total_capacity, missing, revision: revision + 1};
    if (!old.total_capacity || (reset && ['resident','collection'].includes(old.data_source))) {
      changed.fuel_count = old.total_capacity || session(req) || missing ? null : fuel_count;
      changed.collection_valid = false;
      changed.data_source = changed.fuel_count===null?'unknown':'manual';
    }
    commit(points.map(p => p === old ? changed : p), res, null, null, reset?old:null);
  });

  app.post('/update_fuel', (req, res) => {
    const { id, fuel_count, user_lat, user_lon, previous_count } = req.body ?? {};
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(fuel_count) ||
        !coordinates(user_lat, user_lon)) return res.sendStatus(400);
    const stored = points.find(p => p.id === id);
    const point = stored && current(stored);
    if (!point) return res.sendStatus(404);
    if (point.missing) return res.sendStatus(409);
    if (fuel_count < 0 || fuel_count > point.total_capacity) return res.sendStatus(400);
    if (distance(point, user_lat, user_lon) > 100) return res.sendStatus(403);
    if ((req.body.cycle_id??0)!==point.cycle_id) return res.sendStatus(409);
    if (req.body.previous_unknown===true && point.full_count!==null) return res.sendStatus(409);
    if (previous_count !== undefined && previous_count !== point.fuel_count) return res.sendStatus(409);
    const user = session(req);
    if (user) {
      const status = trust.check(storage.db,user.email,id,fuel_count);
      if (status) return res.sendStatus(status);
    } else if (fuel_count === point.fuel_count) return res.sendStatus(204);
    commit(points.map(p => p === stored ?
      { ...p, fuel_count, data_source:user?'resident':'manual', revision: (p.revision ?? 0) + 1 } : p), res, point, fuel_count, user ? null : stored);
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
  const server = createTracker(process.env.POINTS_FILE || join(__dirname, 'points.json'),keys);
  server.listen(port, host, () => console.log('TrashTracker listening on', host, port));
}
