const { createServer } = require('node:http');
const { readFileSync, writeFileSync, renameSync } = require('node:fs');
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
function createTracker(file, keys) {
  if (!Array.isArray(keys) || !keys.length || keys.some(k=>typeof k!=='string' || k.length<22))
    throw Error('Missing tracker credentials');
  const allowed = keys.map(k => Buffer.from('Bearer '+k));
  function authorized(req) {
    if (req.headers.origin) return false;
    const header = Buffer.from(req.headers.authorization || '');
    return allowed.some(key => key.length===header.length && timingSafeEqual(key,header));
  }
  const app = express();
  const server = createServer(app);
  app.disable('x-powered-by');
  const io = new Server(server, {serveClient:false, maxHttpBufferSize:16384,
    allowRequest: (req, done) => done(null, authorized(req))});
  app.use((req,res,next)=>{
    res.set('Cache-Control','no-store');
    if (!authorized(req)) return res.sendStatus(401);
    next();
  });
  let points;
  try {
    points = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    points = [];
  }
  const ids = new Set();
  for (const p of points) {
    if (!Number.isSafeInteger(p.id) || ids.has(p.id) || !coordinates(p.lat, p.lon) ||
        !Number.isSafeInteger(p.total_capacity) || p.total_capacity < (p.missing ? 0 : 1) ||
        !Number.isSafeInteger(p.fuel_count) || p.fuel_count < 0 || p.fuel_count > p.total_capacity) {
      throw new Error('Invalid point in ' + file);
    }
    ids.add(p.id);
  }
  app.use(express.json({ limit: '4kb' }));
  app.get('/health', (_, res) => res.json({ status: 'ok' }));
  app.get('/get_points', (_, res) => res.json(points));
  function commit(next, res) {
    writeFileSync(file + '.tmp', JSON.stringify(next, null, 2));
    renameSync(file + '.tmp', file);
    points = next;
    io.emit('points_updated');
    res.sendStatus(204);
  }

  app.post('/save_site', (req, res) => {
    const { id, lat, lon, total_capacity, fuel_count, missing, revision } = req.body ?? {};
    if (!coordinates(lat, lon) || typeof missing !== 'boolean' ||
        !Number.isInteger(total_capacity) || total_capacity < (missing ? 0 : 1) ||
        total_capacity > 2147483647 || !Number.isInteger(fuel_count) ||
        fuel_count < 0 || fuel_count > total_capacity) return res.sendStatus(400);
    if (id == null) {
      if (points.some(p => p.lat === lat && p.lon === lon)) return res.sendStatus(409);
      const nextId = points.reduce((max, p) => Math.max(max, p.id), 0) + 1;
      if (nextId > 2147483647) return res.sendStatus(409);
      return commit([...points, {id: nextId, lat, lon, total_capacity, fuel_count,
        missing, revision: 1}], res);
    }
    const old = points.find(p => p.id === id);
    if (!old) return res.sendStatus(404);
    if ((old.revision ?? 0) !== revision || lat !== old.lat || lon !== old.lon)
      return res.sendStatus(409);
    // Existing counts change only through the location-checked endpoint.
    if (old.total_capacity && (fuel_count !== old.fuel_count || total_capacity < 1))
      return res.sendStatus(409);
    const changed = {...old, total_capacity, fuel_count, missing, revision: revision + 1};
    commit(points.map(p => p === old ? changed : p), res);
  });

  app.post('/update_fuel', (req, res) => {
    const { id, fuel_count, user_lat, user_lon, previous_count } = req.body ?? {};
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(fuel_count) ||
        !coordinates(user_lat, user_lon)) return res.sendStatus(400);
    const point = points.find(p => p.id === id);
    if (!point) return res.sendStatus(404);
    if (point.missing) return res.sendStatus(409);
    if (fuel_count < 0 || fuel_count > point.total_capacity) return res.sendStatus(400);
    if (distance(point, user_lat, user_lon) > 100) return res.sendStatus(403);
    if (previous_count !== undefined && previous_count !== point.fuel_count) return res.sendStatus(409);
    if (fuel_count === point.fuel_count) return res.sendStatus(204);
    commit(points.map(p => p === point ?
      { ...p, fuel_count, revision: (p.revision ?? 0) + 1 } : p), res);
  });
  return server;
}

module.exports = { createTracker };
if (require.main === module) {
  const port = Number(process.env.PORT ?? 5000);
  const host = '127.0.0.1';
  const secrets = process.env.TRACKER_SECRETS;
  if (!secrets) throw Error('Set TRACKER_SECRETS to the private key directory');
  const keys = ['admin.key','mobile.key'].map(name=>readFileSync(join(secrets,name),'utf8').trim());
  const server = createTracker(process.env.POINTS_FILE || join(__dirname, 'points.json'),keys);
  server.listen(port, host, () => console.log('TrashTracker listening on', host, port));
}
