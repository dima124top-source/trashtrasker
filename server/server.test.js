const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const key = require('node:crypto').randomBytes(32).toString('hex');
const request = (url,opts={})=>fetch(url,{...opts,headers:{...opts.headers,Authorization:'Bearer '+key}});
const { createTracker } = require('./server');

test('counts, distance, stale edits and persistence', async t => {
  const dir = fs.mkdtempSync(join(require('node:os').tmpdir(), 'tracker-'));
  const file = join(dir, 'points.json');
  fs.writeFileSync(file, JSON.stringify([{id:1, lat:58, lon:97, total_capacity:20, fuel_count:7}]));
  const server = createTracker(file,[key]);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    fs.unlinkSync(file);
    fs.rmdirSync(dir);
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  for (const route of ['/get_points','/health','/update_fuel','/save_site']) {
    const response=await fetch(base+route,{method:route.includes('save')||route.includes('update')?'POST':'GET'});
    assert.equal(response.status,401);
  }
  assert.equal((await fetch(base+'/socket.io/?EIO=4&transport=polling')).status,403);
  assert.equal((await request(base+'/socket.io/?EIO=4&transport=polling')).status,200);
  const count = async () => (await (await request(base + '/get_points')).json())[0].fuel_count;
  const post = async changes => (await request(base + '/update_fuel', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:1, fuel_count:8, previous_count:7, user_lat:58, user_lon:97, ...changes})
  })).status;
  assert.equal(await count(), 7);
  for (const fuel_count of [-1, 21, 2.5]) assert.equal(await post({fuel_count}), 400);
  assert.equal(await post({user_lat:59}), 403);
  assert.equal(await post({id:2}), 404);
  assert.equal(await post({}), 204);
  assert.equal(await post({fuel_count:10}), 409);
  assert.equal(await count(), 8);
  assert.equal(JSON.parse(fs.readFileSync(file))[0].fuel_count, 8);
  assert.equal(await post({previous_count:8, fuel_count:20}), 204);
  assert.equal(await post({previous_count:20, fuel_count:0}), 204);
});

test('site creation, edit, duplicate, missing, restart and restore', async t => {
  const dir = fs.mkdtempSync(join(require('node:os').tmpdir(), 'tracker-sites-'));
  const file = join(dir, 'points.json');
  let server;
  async function start() {
    server = createTracker(file,[key]);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  }
  await start();
  t.after(() => {
    server.close();
    if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(dir);
  });
  const url = () => 'http://127.0.0.1:' + server.address().port;
  const read = async () => (await request(url() + '/get_points')).json();
  const post = async (data, route = '/save_site') => (await request(url() + route, {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(data)
  })).status;
  const item = {lat:58.38, lon:97.45, total_capacity:5, fuel_count:2, missing:false};
  assert.equal(await post({...item, fuel_count:6}),400);
  assert.equal(await post({...item, lat:100}),400);
  assert.equal(await post(item),204);
  assert.equal(await post(item),409);
  const [first] = await read();
  assert.equal(await post({...first, total_capacity:7}),204);
  assert.equal(await post({...first, missing:true}),409);
  const [edited] = await read();
  assert.equal(edited.total_capacity,7);
  assert.equal(await post({...edited, fuel_count:3}),409);
  assert.equal(await post({...edited, missing:true}),204);
  assert.equal(await post({id:edited.id, user_lat:item.lat, user_lon:item.lon, fuel_count:3}, '/update_fuel'),409);
  assert.equal(await post({...item, lon:97.46, missing:true, total_capacity:0, fuel_count:0}),204);
  await new Promise(resolve => server.close(resolve));
  await start();
  const [missing, unknown] = await read();
  assert.equal(missing.missing,true);
  assert.equal(missing.fuel_count,2);
  assert.equal(await post({...missing, missing:false}),204);
  assert.equal(await post({...unknown, missing:false, total_capacity:3, fuel_count:1}),204);
  assert.deepEqual((await read()).map(p => [p.missing, p.total_capacity,p.fuel_count]), [[false,7,2],[false,3,1]]);
});

test('credential rotation preserves records and revokes the previous device', async t => {
  const dir = fs.mkdtempSync(join(require('node:os').tmpdir(), 'tracker-rotate-'));
  const file = join(dir, 'points.json');
  const sample = [{id:2, lat:58, lon:97, total_capacity:5, fuel_count:3}];
  fs.writeFileSync(file,JSON.stringify(sample));
  const current = require('node:crypto').randomBytes(24).toString('hex');
  const replacement = require('node:crypto').randomBytes(24).toString('hex');
  assert.throws(()=>createTracker(file,[]));
  const server = createTracker(file,[key,replacement]);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.close();fs.unlinkSync(file);fs.rmdirSync(dir)});
  const url='http://127.0.0.1:'+server.address().port+'/get_points';
  const read=(k)=>fetch(url,{headers:{Authorization:'Bearer '+k}});
  assert.equal((await read(current)).status,401);
  for(const k of [key,replacement]) assert.deepEqual(await (await read(k)).json(),sample);
  assert.equal((await request(url,{headers:{Origin:'https://example.org'}})).status,401);
});
