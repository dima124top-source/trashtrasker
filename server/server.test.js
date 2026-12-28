const legacySchema=`
  DROP TABLE site_history;
  DROP TABLE sites;
  ALTER TABLE users DROP COLUMN role;
  CREATE TABLE tracker(id INTEGER PRIMARY KEY,points TEXT);`;
const sites=require('./sites');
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
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.unlinkSync(file+".sqlite");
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
  assert.equal(await count(), 8);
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
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.unlinkSync(file+".sqlite");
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
  for (const endpoint of ['get_points','admin/trust/dispatch']) {
    const selected=await request(url()+'/'+endpoint+'?id=2');
    assert.deepEqual((await selected.json()).map(p=>p.id),[2]);
    assert.equal((await request(url()+'/'+endpoint+'?id=999')).status,404);
    assert.equal((await request(url()+'/'+endpoint+'?id=1&id=2')).status,400);
    assert.equal((await fetch(url()+'/'+endpoint+'?id=2')).status,401);
  }
  await new Promise(resolve => server.close(resolve));
  await start();
  const [missing, unknown] = await read();
  assert.equal(missing.missing,true);
  assert.equal(missing.fuel_count,2);
  assert.equal(await post({...missing, missing:false}),204);
  assert.equal(await post({...unknown, full_count:undefined, missing:false, total_capacity:3, fuel_count:1}),204);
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
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.unlinkSync(file+".sqlite");fs.unlinkSync(file);fs.rmdirSync(dir)});
  const url='http://127.0.0.1:'+server.address().port+'/get_points';
  const read=(k)=>fetch(url,{headers:{Authorization:'Bearer '+k}});
  assert.equal((await read(current)).status,401);
  for(const k of [key,replacement]) {
    const [p]=await (await read(k)).json();
    for (const [field,value] of Object.entries(sample[0])) assert.equal(p[field],value);
    assert.equal(p.data_source,'legacy');
  }
  assert.equal((await request(url,{headers:{Origin:'https://example.org'}})).status,401);
});

test('email registration, password login and revocation', async t => {
  const dir = fs.mkdtempSync(join(require('node:os').tmpdir(), 'tracker-auth-'));
  const file = join(dir, 'points.json');
  const server = createTracker(file,[key]);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.unlinkSync(file+".sqlite");
    fs.rmSync(file+'.accounts',{force:true});
    fs.rmdirSync(dir);
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (action,password='sample password') => fetch(base+'/api/auth/'+action,{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({email:action==='register'?' Test@Example.org ':'test@example.org',password})
  });
  assert.equal((await post('register','short')).status,400);
  const {token,email} = await (await post('register')).json();
  assert.equal(email,'test@example.org');
  assert.equal((await post('register')).status,409);
  assert.equal((await post('login','wrong password')).status,401);
  assert.equal((await post('login')).status,200);
  const headers = {Authorization:'Bearer '+token};
  assert.equal((await fetch(base+'/get_points',{headers})).status,200);
  assert.equal((await fetch(base+'/api/auth/me',{headers})).status,200);
  const saved = fs.readFileSync(file+'.sqlite','latin1');
  assert.ok(!saved.includes(token) && !saved.includes('sample password'));
  assert.equal((await fetch(base+'/api/auth/logout',{method:'POST',headers})).status,204);
  assert.equal((await fetch(base+'/get_points',{headers})).status,401);
});

test('legacy migration, profile, reports, restart and mail', async t=>{
  const file=join(fs.mkdtempSync(join(require('node:os').tmpdir(),'tracker-db-')),'points.json');
  const email='test@example.org', token='tt_'+key;
  const hash=require('node:crypto').createHash('sha256').update(token).digest('hex');
  fs.writeFileSync(file,JSON.stringify([{id:1,lat:58,lon:97,total_capacity:5,fuel_count:1}]));
  fs.writeFileSync(file+'.accounts',JSON.stringify([{email,salt:'abc',hash:'00'.repeat(64),
    sessions:[{hash,until:Date.now()+600000}]}]));
  let server, code;
  async function start(){
    server=createTracker(file,[key],{ready:()=>true,send:async(to,kind,value)=>{
      assert.equal(to,email);
      code=value;
    }});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  }
  const stop=()=>new Promise(resolve=>server.close(resolve));
  await start();
  t.after(async()=>{
    await stop();
    for(const suffix of ['', '.accounts','.sqlite']) fs.unlinkSync(file+suffix);
    fs.rmdirSync(require('node:path').dirname(file));
  });
  const api=(path,data,access=token)=>fetch('http://127.0.0.1:'+server.address().port+'/'+path,{
    method:data?'POST':'GET',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},
    body:JSON.stringify(data)
  });
  assert.equal((await api('api/profile',{name:'Дима',avatar:3,role:'dispatcher'})).status,204);
  const report=full_count=>api('api/reports',{id:1,user_lat:58,user_lon:97,full_count});
  for(const count of [2,2,4]) assert.equal((await report(count)).status,204);
  assert.equal((await report(8)).status,400);
  await stop();
  await start();
  const p=await (await api('api/profile')).json();
  assert.deepEqual([p.name,p.avatar,p.total,p.rating],['Дима',3,2,1]);
  assert.deepEqual(p.history.map(h=>[h.beforeCount,h.afterCount]),[[2,4],[1,2]]);
  assert.equal((await (await api('get_points')).json())[0].fuel_count,4);
  assert.equal(p.role,'resident');
  assert.equal(p.trust,30);
  assert.equal(p.trustWeight,1);
  const password='new-example-pass';
  const other=await (await api('api/auth/register',{email:'b@example.org',password})).json();
  const mine=(await (await api('get_points?id=1')).json())[0];
  const theirs=(await (await api('get_points?id=1',undefined,other.token)).json())[0];
  assert.equal(mine.ownCount,4);
  assert.equal(theirs.ownCount,undefined);
  assert.equal(mine.nextChangeAt,mine.updatedAt+1800000);
  assert.equal((await (await api('api/profile',undefined,other.token)).json()).total,0);
  const confirm=()=>api('update_fuel',{id:1,user_lat:58,user_lon:97,fuel_count:4},other.token);
  assert.equal((await confirm()).status,204);
  assert.equal((await confirm()).status,204);
  const status=(await (await api('get_points')).json())[0];
  assert.deepEqual([status.confidence,status.support,status.ownCount],['high',2,4]);
  assert.equal((await (await api('api/profile',undefined,other.token)).json()).total,1);
  assert.equal((await (await api('api/profile')).json()).trust,31);
  const db=new (require('node:sqlite').DatabaseSync)(file+'.sqlite');
  try {
    const verify={purpose:'verify',email};
    assert.equal((await api('api/auth/code',verify)).status,204);
    db.exec('UPDATE codes SET expires=0');
    assert.equal((await api('api/auth/confirm',{...verify,code})).status,400);
    assert.equal((await api('api/auth/code',verify)).status,204);
    for(let i=0;i<5;i++)assert.equal((await api('api/auth/confirm',{...verify,code:'000000'})).status,400);
    assert.equal((await api('api/auth/confirm',{...verify,code})).status,400);
    db.exec('UPDATE codes SET expires=0');
  } finally { db.close(); }
  for(const purpose of ['verify','reset']){
    const access=purpose==='verify'?token:'';
    assert.equal((await api('api/auth/code',{purpose,email},access)).status,204);
    if(purpose==='verify') {
      assert.equal((await api('api/auth/code',{purpose,email},access)).status,429);
      assert.equal((await api('api/auth/code',{purpose,email},'')).status,401);
    }
    const data={purpose,email,password,code};
    assert.equal((await api('api/auth/confirm',{...data,code:'000000'},access)).status,400);
    assert.equal((await api('api/auth/confirm',data,access)).status,204);
    assert.equal((await api('api/auth/confirm',data,access)).status,400);
    if(purpose==='verify') {
      assert.equal((await (await api('api/profile')).json()).verified,true);
      assert.equal((await api('api/auth/code',{purpose,email},access)).status,409);
    }
  }
  assert.equal((await api('api/profile')).status,401);
  const login=await (await api('api/auth/login',{email,password})).json();
  assert.equal((await (await api('api/profile',undefined,login.token)).json()).trust,34);
});

test('trust weights and disagreement',()=>{
  const {weight,consensus}=require('./trust');
  assert.deepEqual([0,19,20,39,40,59,60,79,80,100].map(weight),[0.5,0.5,1,1,1.3,1.3,1.6,1.6,2,2]);
  const vote=(afterCount,score)=>({afterCount,weight:weight(score)});
  assert.deepEqual(consensus([vote(1,30),vote(4,62),vote(4,75)],1),
    {fuel_count:4,support:2,confidence:'high'});
  assert.equal(consensus([vote(1,30),vote(4,30)],4).confidence,'conflict');
  const tied=consensus([vote(1,80),vote(4,30),vote(4,30)],4);
  assert.deepEqual(tied,{fuel_count:4,support:2,confidence:'conflict'});
  assert.equal(consensus([vote(1,80),vote(4,30),vote(4,30),vote(4,30)],1).confidence,'high');
});

test('trust persistence, anti-spam, expiry and operator decisions',t=>{
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'tracker-trust-'));
  const file=join(dir,'points.json');
  const server=new (require('node:events').EventEmitter)();
  const {db,transaction}=require('./database')(file,server);
  const trust=require('./trust');
  t.after(()=>{server.emit('close');fs.unlinkSync(file+'.sqlite');fs.rmdirSync(dir)});
  const now=Date.now();
  const point={id:1,fuel_count:2};
  const score=email=>db.prepare('SELECT trust FROM users WHERE email=?').get(email).trust;
  for(const email of ['a','b','c','d','e','f','g','h','i','j','k','l','m']){
    db.prepare("INSERT INTO users(email,salt,hash,sessions) VALUES(?,'s','h','[]')").run(email);
  }
  const vote=(email,count,site=1)=>trust.record(db,email,{...point,id:site},count,now);
  vote('a',2);
  assert.equal(trust.check(db,'a',1,2,now),204);
  assert.equal(trust.inspect(db,point,now).confidence,'pending');
  vote('a',3);
  assert.equal(score('a'),30);
  vote('b',3);
  assert.equal(score('a'),31);
  assert.equal(score('b'),31);
  trust.record(db,'c',point,1,now+1000);
  const disputed=trust.inspect(db,point,now+1000);
  assert.equal(disputed.updatedAt,now);
  assert.equal(disputed.validUntil,now+43200000);
  assert.equal(trust.inspect(db,point,now+1800000).confidence,'high');
  assert.equal(score('c'),30);
  assert.equal(trust.inspect(db,point,now+1000).support,2);
  assert.equal(trust.inspect(db,point,now+43201000).confidence,'stale');
  vote('a',3,2);vote('b',3,2);
  assert.equal(score('a'),31);
  for(const [i,user] of ['c','d','e','f','g','h','i','j','k','l','m'].entries()){
    vote('a',2,i+3);
    vote(user,2,i+3);
  }
  assert.equal(score('a'),40);
  assert.equal(trust.check(db,'a',1,1,now),429);
  assert.equal(db.prepare('SELECT count(*) n FROM flags').get().n,1);
  transaction(()=>trust.review(db,1,'staff'));
  assert.equal(score('a'),45);
  assert.throws(()=>transaction(()=>trust.review(db,1,'staff')));
  transaction(()=>trust.review(db,2,'false_report'));
  transaction(()=>trust.review(db,3,'abuse'));
  assert.equal(score('a'),40);
  assert.equal(score('b'),11);
});

test('Russian verification email and secure SMTP settings', async()=>{
  const mail=require('./mail');
  const smtp=mail.transport({host:'smtp.yandex.ru',port:465,user:'sender@yandex.ru',password:'mock'});
  assert.equal(smtp.options.secure,true);
  const data=mail.message('resident@example.org','verify','123456');
  assert.match(data.text,/123456/);
  assert.match(data.subject,/Подтверждение почты/);
  assert.throws(()=>mail.message('a@example.org,b@example.org','verify','123456'));
  const out=await require('nodemailer').createTransport({streamTransport:true,buffer:true}).sendMail({
    ...data,from:'sender@yandex.ru'
  });
  assert.deepEqual(out.envelope.to,['resident@example.org']);
  assert.ok(out.message.length>100);
});

test('rejection clears count, keeps history and survives restart and expiry',t=>{
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'tracker-review-'));
  const file=join(dir,'points.json');
  const open=require('./database');
  const trust=require('./trust');
  const server=new (require('node:events').EventEmitter)();
  t.after(()=>{server.emit('close');fs.unlinkSync(file+'.sqlite');fs.rmdirSync(dir)});
  const store=open(file,server);
  const {db}=store;
  db.prepare("INSERT INTO users(email,salt,hash,sessions) VALUES('a','s','h','[]')").run();
  store.commit({id:1,lat:58,lon:97,full_count:1,total_capacity:5},null,'create');
  for (const count of [4,5]) {
    const point=sites.get(db,1);
    store.commit({...point,revision:point.revision+1},{email:'a',uid:'uid-a'},'report',point,count);
  }
  for (const id of [2,1]) store.transaction(()=>trust.review(db,id,'false_report'));
  server.emit('close');
  const reopened=open(file,server).db;
  const [saved]=sites.list(reopened);
  assert.equal(saved.full_count,null);
  assert.equal(reopened.prepare("SELECT count(*) n FROM reports WHERE verdict='false_report' AND score=0 AND active=0").get().n,2);
  const status=trust.inspect(reopened,saved,Date.now()+86400000);
  assert.deepEqual([status.fuel_count,status.updatedAt,status.support],[null,0,0]);
});

test('weighted minority cannot establish high confidence',()=>{
  const {consensus}=require('./trust');
  const rows=[1,1,1,4,4].map(afterCount=>({afterCount,weight:afterCount===4?2:1}));
  assert.equal(consensus(rows,1).confidence,'conflict');
});

test('site lifecycle: unknown, consensus, rejection, collection, new cycle and restart',async t=>{
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'tracker-cycle-'));
  const file=join(dir,'points.json');
  let server,base;
  async function start(){
    server=createTracker(file,[key]);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    base='http://127.0.0.1:'+server.address().port;
  }
  const stop=()=>new Promise(resolve=>server.close(resolve));
  await start();
  t.after(async()=>{
    await stop();
    fs.unlinkSync(file+'.sqlite');
    fs.rmdirSync(dir);
  });
  const api=(path,data,token=key)=>fetch(base+'/'+path,{
    method:data?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify(data)
  });
  const register=async name=>(await (await api('api/auth/register',{
    email:name+'@example.org',password:'example-password'
  })).json()).token;
  const a=await register('first'), b=await register('second');
  assert.ok(a&&b);
  const read=async()=> (await (await api('get_points',undefined,a)).json())[0];
  const report=async (token,count,cycle_id=0)=>(await api('update_fuel',{
    id:1,user_lat:58,user_lon:97,fuel_count:count,cycle_id
  },token)).status;
  const reject=async id=>assert.equal((await api('admin/trust',{id,decision:'false_report'})).status,204);
  const collect=async (revision,token)=>(await api('admin/trust/collection',{id:1,revision},token)).status;
  async function check(count,confidence,source,n,cycle=0){
    const p=await read();
    assert.deepEqual([p.full_count,p.fuel_count,p.confidence,p.data_source,p.report_count,p.cycle_id],
      [count,count,confidence,source,n,cycle]);
    if (!n) assert.equal(p.last_report_at,null);
    else assert.ok(p.last_report_at>0);
    return p;
  }
  assert.equal((await api('save_site',{lat:58,lon:97,total_capacity:5,missing:false},a)).status,204);
  assert.equal((await check(null,'unknown','unknown',0)).last_collection_at,null);
  assert.equal(await report(a,4),204);
  await check(4,'pending','resident',1);
  assert.equal(await report(b,4),204);
  await check(4,'high','resident',2);
  await reject(1);
  await check(4,'pending','resident',1);
  await reject(2);
  await check(null,'unknown','unknown',0);
  assert.equal(await report(a,0),204);
  const empty=await check(0,'pending','resident',1);
  assert.equal(await collect(empty.revision,a),403);
  assert.equal(await collect(empty.revision),204);
  assert.equal(await collect(empty.revision),409);
  const collected=await check(0,'collected','collection',0,1);
  assert.ok(collected.last_collection_at>0);
  assert.equal(await report(b,4,0),409);
  assert.equal(await report(a,3,1),204);
  await reject(3); // a decision on a previous cycle must not alter this one
  await check(3,'pending','resident',1,1);
  await stop();
  await start();
  await check(3,'pending','resident',1,1);
  await reject(4);
  const restored=await check(0,'collected','collection',0,1);
  assert.equal(restored.last_collection_at,collected.last_collection_at);
  assert.equal(await collect(restored.revision),204);
  await check(0,'collected','collection',0,2);
  const db=new (require('node:sqlite').DatabaseSync)(file+'.sqlite',{readOnly:true});
  try {
    assert.deepEqual(db.prepare('SELECT cycle_id FROM reports ORDER BY id').all().map(r=>r.cycle_id),[0,0,0,1]);
    assert.equal(db.prepare('SELECT count(*) n FROM collections').get().n,2);
  } finally { db.close(); }
});

test('v5 migration clears rejected aggregates and preserves valid observations and legacy counts',t=>{
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'tracker-v5-'));
  const file=join(dir,'points.json');
  const server=new (require('node:events').EventEmitter)();
  t.after(()=>{server.emit('close');fs.rmSync(dir,{recursive:true,force:true})});
  const open=require('./database');
  const {db}=open(file,server);
  db.exec(`${legacySchema}
    DROP TABLE collections;
    ALTER TABLE reports DROP COLUMN cycle_id;
    CREATE TABLE site_baselines(site INTEGER PRIMARY KEY, initialCount INTEGER NOT NULL);
    INSERT INTO site_baselines VALUES(1,0),(2,0);
    INSERT INTO users(email,salt,hash,sessions) VALUES('user','s','h','[]');
    PRAGMA user_version=5;
  `);
  const now=Date.now();
  const insert=db.prepare(`INSERT INTO reports(email,site,beforeCount,afterCount,time,score,weight,active,verdict)
    VALUES('user',?,0,4,?,?,5,?,?)`);
  insert.run(1,now,0,0,'false_report');
  insert.run(2,now,1,1,null);
  db.prepare('INSERT INTO tracker VALUES(1,?)').run(JSON.stringify(
    [1,2,3].map(id=>({id,lat:58,lon:97,total_capacity:5,fuel_count:id===3?2:4}))));
  server.emit('close');
  const migrated=open(file,server).db;
  const points=sites.list(migrated);
  const states=points.map(p=>require('./trust').inspect(migrated,p,now));
  assert.deepEqual(states.map(p=>[p.full_count,p.data_source]),[[null,'unknown'],[4,'resident'],[2,'legacy']]);
  assert.equal(migrated.prepare('SELECT count(*) n FROM reports').get().n,2);
  assert.equal(migrated.prepare('PRAGMA user_version').get().user_version,10);
});

test('dispatch distinguishes absolute freshness from agreement and capacity',()=>{
  const {dispatch}=require('./trust');
  const full={confidence:'high',total_capacity:5,full_count:5};
  for (const [freshnessPercent,expected] of [
    [100,'route'],[75,'route'],[74,'consider'],[50,'consider'],[49,'refresh'],
    [10,'refresh'],[1,'refresh'],[0,'recheck'],[undefined,'recheck'],[101,'recheck']
  ]) assert.equal(dispatch({...full,freshnessPercent}),expected);
  for (const confidence of ['conflict','pending'])
    assert.equal(dispatch({...full,confidence,freshnessPercent:100}),'clarify');
  assert.equal(dispatch({...full,full_count:4,freshnessPercent:90}),'space');
  assert.equal(dispatch({...full,full_count:4,freshnessPercent:50}),'space');
  assert.equal(dispatch({...full,full_count:null,freshnessPercent:90}),'recheck');
  assert.equal(dispatch({...full,confidence:'collected',full_count:0,freshnessPercent:10}),'refresh');
});

test('two matching reports still agree at 11h but no longer recommend collection',t=>{
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'tracker-dispatch-'));
  const server=new (require('node:events').EventEmitter)();
  const {db}=require('./database')(join(dir,'points.json'),server);
  t.after(()=>{server.emit('close');fs.rmSync(dir,{recursive:true,force:true})});
  const trust=require('./trust'), now=Date.now();
  const site={id:1,full_count:null,total_capacity:5};
  for(const user of ['a','b']){
    db.prepare("INSERT INTO users(email,salt,hash,sessions) VALUES(?,'s','h','[]')").run(user);
    trust.record(db,user,site,5,now);
  }
  for (const [minutes,percent,expected] of [[0,100,'route'],[119,75,'route'],[120,50,'consider'],
      [240,30,'refresh'],[660,10,'refresh'],[720,0,'recheck']]){
    const p=trust.inspect(db,site,now+minutes*60000);
    assert.deepEqual([p.confidence,p.freshnessPercent,p.dispatch],
      [percent?'high':'stale',percent,expected]);
  }
  const custom=[[1,100],[2,74],[3,49],[4,20],[5,10],[6,5]];
  assert.equal(trust.inspect(db,site,now+60000,undefined,custom).dispatch,'consider');
});

test('aging boundaries, weighted median, renewal, expiry and persistent history',t=>{
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'tracker-aging-'));
  const file=join(dir,'points.json');
  const server=new (require('node:events').EventEmitter)();
  t.after(()=>{server.emit('close');fs.unlinkSync(file+'.sqlite');fs.rmdirSync(dir)});
  const open=require('./database');
  const {db}=open(file,server);
  const trust=require('./trust');
  const site={id:1,fuel_count:null};
  const now=Date.now(),minute=60000;
  db.exec(`INSERT INTO users(email,salt,hash,sessions,trust) VALUES
    ('old','s','h','[]',80),('new','s','h','[]',30)`);
  trust.record(db,'old',site,3,now);
  const at=(age)=>trust.inspect(db,site,now+age,'old');
  for(const [start,end,percent] of [[0,30,100],[30,60,90],[60,120,75],
      [120,240,50],[240,360,30],[360,720,10]]){
    for(const age of [start*minute,end*minute-1]){
      const p=at(age);
      assert.equal(p.freshnessPercent,percent);
      assert.equal(p.full_count,3);
      assert.equal(p.ownCount,age<30*minute?3:undefined);
    }
  }
  assert.equal(trust.check(db,'old',1,3,now+30*minute-1),204);
  assert.equal(trust.check(db,'old',1,3,now+30*minute),0);
  const expired=at(720*minute);
  assert.deepEqual([expired.confidence,expired.full_count,expired.report_count,expired.freshnessPercent],
    ['stale',null,0,0]);
  const collection={id:2,fuel_count:0,collection_valid:true,last_collection_at:now,data_source:'collection'};
  assert.equal(trust.inspect(db,collection,now+720*minute-1).full_count,0);
  assert.equal(trust.inspect(db,collection,now+720*minute).full_count,null);
  // At 4h, the older vote drops to 2 × 30% versus 1 × 90%.
  trust.record(db,'new',site,5,now+210*minute);
  assert.equal(at(240*minute-1).full_count,3);
  assert.equal(at(240*minute).full_count,5);
  assert.equal(at(720*minute).report_count,1);
  assert.equal(at(930*minute).full_count,null);
  trust.record(db,'old',site,3,now+361*minute);
  assert.equal(at(361*minute).report_count,2);
  assert.equal(at(361*minute).full_count,3);
  assert.equal(db.prepare('SELECT count(*) n FROM reports').get().n,3);
  assert.equal(db.prepare('SELECT weight FROM reports WHERE id=1').get().weight,2);
  const custom=[[1,100],[2,80],[3,70],[4,50],[5,20],[6,5]];
  db.prepare("INSERT INTO settings(name,value) VALUES('aging',?)").run(JSON.stringify(custom));
  server.emit('close');
  const reopened=open(file,server).db;
  assert.deepEqual(trust.aging(reopened),custom);
  assert.equal(trust.inspect(reopened,site,now+367*minute).confidence,'stale');
  assert.equal(reopened.prepare('SELECT count(*) n FROM reports').get().n,3);
});

test('driver confirmations distinguish zero, omission, mismatches, expiry and daily limits',t=>{
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'tracker-driver-'));
  const file=join(dir,'points.json');
  const server=new (require('node:events').EventEmitter)();
  t.after(()=>{server.emit('close');fs.unlinkSync(file+'.sqlite');fs.rmdirSync(dir)});
  const {db,collect}=require('./database')(file,server);
  const trust=require('./trust');
  for(const name of ['resident','other'])
    db.prepare("INSERT INTO users(email,salt,hash,sessions) VALUES(?,'s','h','[]')").run(name);
  const score=()=>db.prepare("SELECT trust FROM users WHERE email='resident'").get().trust;
  const now=Date.now();
  const site=id=>{
    if (!sites.get(db,id)) sites.write(db,{id,lat:58,lon:97,full_count:null,total_capacity:5},'create','admin');
    return sites.get(db,id);
  };
  const vote=(p,n,time=now)=>trust.record(db,'resident',p,n,time);
  const confirm=(p,n,time=now)=>collect(p,time,'admin',n);
  vote(site(1),0);
  confirm(site(1),null);
  vote(site(2),3);
  confirm(site(2),4);
  vote(site(3),3,now-43200000);
  confirm(site(3),3);
  vote(site(4),3);
  vote(site(4),2);
  confirm(site(4),3);
  assert.equal(score(),30);
  vote(site(5),0);
  const next=confirm(site(5),0);
  assert.equal(score(),33);
  vote(next,0);
  const later=confirm(next,0);
  assert.equal(score(),33);
  vote(site(6),2);
  trust.record(db,'other',site(6),2,now);
  assert.equal(score(),34);
  confirm(site(6),2);
  assert.equal(score(),37);
  vote(site(7),2);
  confirm(site(7),2);
  vote(site(8),1);
  confirm(site(8),1);
  assert.equal(score(),40);
  vote(later,1,now+86400000);
  confirm(later,1,now+86400000);
  assert.equal(score(),43);
  assert.deepEqual(db.prepare('SELECT before_count FROM collections ORDER BY rowid LIMIT 5')
    .all().map(r=>r.before_count),[null,4,3,3,0]);
});

test('v7 translates all five saved categories only once without changing trust',t=>{
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'tracker-v7-'));
  const file=join(dir,'points.json');
  const server=new (require('node:events').EventEmitter)();
  t.after(()=>{server.emit('close');fs.rmSync(dir,{recursive:true,force:true})});
  const open=require('./database');
  const {db}=open(file,server);
  db.exec(`${legacySchema}
    ALTER TABLE collections DROP COLUMN before_count;
    INSERT INTO users(email,salt,hash,sessions,trust) VALUES('a','s','h','[]',93);
    PRAGMA user_version=6`);
  for (const w of [2,5,10,15,20]) db.prepare(
    "INSERT INTO reports(email,site,weight) VALUES('a',1,?)").run(w);
  for (let i=0;i<2;i++){
    server.emit('close');
    const migrated=open(file,server).db;
    assert.deepEqual(migrated.prepare('SELECT weight FROM reports ORDER BY id').all().map(r=>r.weight),
      [0.5,1,1.3,1.6,2]);
    assert.equal(migrated.prepare('SELECT trust FROM users').get().trust,93);
  }
});

test('concurrent Android reports, corrections, distance, moderation and capacity',async t=>{
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'tracker-parallel-'));
  const file=join(dir,'points.json');
  const server=createTracker(file,[key]);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const api=(path,token,body)=>fetch('http://127.0.0.1:'+server.address().port+'/'+path,{
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    method:body?'POST':'GET',body:JSON.stringify(body)
  });
  const register=async email=>{
    const response=await api('api/auth/register',key,{email,password:'example-password'});
    assert.equal(response.status,200);
    return (await response.json()).token;
  };
  const a=await register('a@example.org'), b=await register('b@example.org');
  const site={lat:58,lon:97,total_capacity:5,missing:false};
  assert.equal((await api('save_site',key,site)).status,204);
  const read=async token=>(await (await api('get_points?id=1',token)).json())[0];
  const report=async (token,full_count,prev,user_lat=58)=>(await api('api/reports',token,{
    id:1,user_lat,user_lon:97,cycle_id:0,full_count,previous_count:prev,previous_unknown:prev==null
  })).status;
  assert.equal(await report(a,5,undefined,59),403);
  assert.deepEqual(await Promise.all([report(a,5),report(b,5)]),[204,204]);
  const confirmed=await read(a);
  assert.deepEqual([confirmed.full_count,confirmed.confidence,confirmed.support,confirmed.report_count],
    [5,'high',2,2]);
  assert.equal(await report(a,1,5),204);
  assert.equal(await report(a,1,(await read(a)).full_count),204);
  assert.equal(await report(a,3),409);
  const conflict=await read(a);
  assert.deepEqual([conflict.confidence,conflict.report_count,conflict.ownCount,(await read(b)).ownCount],
    ['conflict',2,1,5]);
  const profile=async token=>(await api('api/profile',token)).json();
  const resident=await profile(b);
  assert.equal(resident.rating,1);
  assert.equal((await api('admin/trust',key,{id:resident.history[0].id,decision:'false_report'})).status,204);
  assert.equal((await profile(b)).rating,0);
  const remaining=await read(a);
  assert.deepEqual([remaining.full_count,remaining.report_count,remaining.confidence],[1,1,'pending']);
  const resize={...site,id:1,total_capacity:2,full_count:1,revision:remaining.revision};
  assert.equal((await api('save_site',key,resize)).status,204);
  const resized=await read(a);
  assert.deepEqual([resized.total_capacity,resized.full_count,resized.report_count,resized.ownCount],
    [2,null,0,undefined]);
  assert.equal(await report(a,5),400);
  assert.equal((await api('save_site',key,resize)).status,409);
});

test('v8 migration is atomic, preserves records and produces restorable backups',t=>{
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'tracker-v8-'));
  const file=join(dir,'points.json');
  const server=new (require('node:events').EventEmitter)();
  const open=require('./database');
  const {DatabaseSync}=require('node:sqlite');
  t.after(()=>{server.emit('close');fs.rmSync(dir,{recursive:true,force:true})});
  const first=open(file,server).db;
  first.exec(`${legacySchema}
    INSERT INTO users(email,salt,hash,sessions,trust) VALUES('a','s','h','[]',70);
    INSERT INTO reports(email,site,afterCount,time,active) VALUES('a',1,2,123,1);
    INSERT INTO collections(site,cycle_id,time,actor) VALUES(1,2,100,'admin');
    PRAGMA user_version=7;`);
  const point={id:1,lat:58,lon:97,total_capacity:3,fuel_count:2,revision:7,cycle_id:2,label:'test'};
  first.prepare('INSERT INTO tracker VALUES(1,?)').run(JSON.stringify([point,point]));
  server.emit('close');
  assert.throws(()=>open(file,server),/UNIQUE/);
  const old=new DatabaseSync(file+'.sqlite');
  assert.equal(old.prepare('PRAGMA user_version').get().user_version,7);
  assert.deepEqual(sites.list(old),[point,point]);
  old.prepare('UPDATE tracker SET points=?').run(JSON.stringify([point,{...point,id:2,fuel_count:null}]));
  old.close();
  const store=open(file,server);
  const {db}=store;
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='tracker'").get().n,0);
  const original=sites.get(db,1);
  assert.deepEqual([original.label,original.full_count,original.cycle_id],['test',2,2]);
  assert.equal(sites.get(db,2).full_count,null);
  assert.equal(fs.readdirSync(file+'.backups').length,2);
  const edit={...original,total_capacity:5,revision:8};
  store.commit(edit,null,'edit');
  assert.throws(()=>store.commit(edit,null,'edit',null,null,true),{status:409});
  assert.equal(db.prepare('SELECT active FROM reports').get().active,1);
  assert.deepEqual(db.prepare('SELECT action FROM site_history ORDER BY site,revision').all()
    .map(r=>r.action),['import','edit','import']);
  const daily=join(dir,'daily');
  for(let day=1;day<=9;day++) require('./backup').daily(db,daily,new Date(Date.UTC(2026,0,day)));
  assert.equal(fs.readdirSync(daily).length,7);
  const restored=join(dir,'restored');
  require('node:child_process').execFileSync(process.execPath,[join(__dirname,'backup.js'),
    join(daily,'tracker-2026-01-09.sqlite'),restored+'.sqlite']);
  const copy=open(restored,server).db;
  for(const table of ['sites','users','collections','reports','site_history'])
    assert.deepEqual(copy.prepare('SELECT * FROM '+table).all(),db.prepare('SELECT * FROM '+table).all());
  assert.equal(copy.prepare('SELECT role FROM users').get().role,'resident');
  assert.deepEqual(copy.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('role changes revoke sessions and limit staff operations by role',async t=>{
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'tracker-roles-'));
  const file=join(dir,'points.json');
  const server=createTracker(file,[key]);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const api=(path,token,body)=>fetch('http://127.0.0.1:'+server.address().port+'/'+path,{
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    method:body?'POST':'GET',body:JSON.stringify(body)
  });
  const account={email:'staff@example.org',password:'example-password',role:'admin'};
  const people='admin/trust/residents';
  let token=(await (await api('api/auth/register',key,account)).json()).token;
  const [user]=(await (await api(people,key)).json()).users;
  assert.equal(user.role,'resident');
  const change={uid:user.uid,action:'role',version:user.version,reason:'test',role:'admin'};
  assert.equal((await api(people,token,change)).status,403);
  assert.equal((await api(people,key,{...change,role:'invalid'})).status,400);
  assert.equal((await api(people,key,{...change,reason:' '})).status,400);
  await api('save_site',key,{lat:58,lon:97,total_capacity:5,missing:false});
  let revision=1;
  for(const role of ['driver','dispatcher','admin','resident']){
    change.role=role;
    assert.equal((await api(people,key,change)).status,204);
    assert.equal((await api(people,key,change)).status,409);
    change.version++;
    assert.equal((await api('api/auth/me',token)).status,401);
    const signedIn=await (await api('api/auth/login',key,account)).json();
    token=signedIn.token;
    assert.equal(signedIn.role,role);
    assert.equal((await (await api('api/auth/me',token)).json()).role,role);
    assert.equal((await (await api('api/profile',token)).json()).role,role);
    assert.equal((await api(people,token)).status,role==='admin'?200:403);
    assert.equal((await api('admin/trust/dispatch',token)).status,['admin','dispatcher'].includes(role)?200:403);
    if(role!=='admin')assert.equal((await api(people,token,{...change,role:'admin'})).status,403);
    const payload={id:1,revision,actor:'fake',user_lat:58,user_lon:97,accuracy_m:50,fix_age_ms:30000,before_count:0};
    const mobile='api/driver/collection';
    if(role==='driver'){
      for(const path of [mobile,'admin/trust/collection']){
        for(const invalid of [{user_lat:undefined},{user_lat:58.002},{accuracy_m:51},{fix_age_ms:30001}]){
          assert.equal((await api(path,token,{...payload,...invalid})).status,422);
        }
      }
      assert.equal((await api(mobile,token,{...payload,before_count:6})).status,400);
      assert.equal((await api(mobile,token,payload)).status,204);
      assert.equal((await api(mobile,token,payload)).status,409);
      const [site]=await (await api('get_points',token)).json();
      assert.equal(site.full_count,0);
      assert.equal(site.confidence,'collected');
      assert.equal(site.cycle_id,1);
      const visit='api/driver/visit';
      const partial={...payload,revision:++revision,outcome:'partial',before_count:4,emptied:2};
      for(const emptied of [0,4,5,null,1.5])
        assert.equal((await api(visit,token,{...partial,emptied})).status,400);
      assert.equal((await api(visit,token,partial)).status,204);
      assert.equal((await api(visit,token,partial)).status,409);
      const failed={...payload,revision:++revision,outcome:'failed',emptied:0};
      assert.equal((await api(visit,token,failed)).status,400);
      assert.equal((await api(visit,token,{...failed,reason:'access'})).status,204);
      const [left]=await (await api('get_points',token)).json();
      assert.deepEqual([left.full_count,left.confidence,left.cycle_id,left.collection_issue,left.dispatch],
        [2,'partial',2,'access','clarify']);
      revision++;
      continue;
    }
    assert.equal((await api(mobile,token,payload)).status,403);
    const result=await api('admin/trust/collection',token,{id:1,revision,actor:'fake'});
    assert.equal(result.status,role==='resident'?403:204);
    revision++;
  }
  const audit=(await (await api(people+'?tab=audit',key)).json()).rows;
  assert.deepEqual(audit.map(r=>[r.previous,r.result]),[
    ['admin','resident'],['dispatcher','admin'],['driver','dispatcher'],['resident','driver']]);
  const db=new (require('node:sqlite').DatabaseSync)(file+'.sqlite',{readOnly:true});
  try {
    assert.deepEqual(db.prepare('SELECT actor FROM collections').all().map(r=>r.actor),Array(4).fill(user.uid));
    const visits=db.prepare('SELECT * FROM collection_visits ORDER BY revision').all();
    assert.equal(visits.length,5);
    assert.deepEqual(visits.slice(0,3).map(v=>[v.outcome,v.emptied,v.reason,v.lat,v.lon]),
      [['full',0,null,58,97],['partial',2,null,58,97],['failed',0,'access',58,97]]);
    assert.equal(sites.get(db,1).collection_issue,undefined);
  }
  finally {db.close()}
});

test('v8 accounts keep their roles and sessions during v10 migration',t=>{
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'tracker-v9-'));
  const file=join(dir,'points.json');
  const server=new (require('node:events').EventEmitter)();
  t.after(()=>{server.emit('close');fs.rmSync(dir,{recursive:true,force:true})});
  const open=require('./database');
  const db=open(file,server).db;
  db.exec(`ALTER TABLE users DROP COLUMN role;
    ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'resident'
      CHECK(role IN ('resident','driver','dispatcher'));
    INSERT INTO users(email,salt,hash,sessions,role) VALUES('a','s','h','[{}]','driver');
    PRAGMA user_version=8;`);
  server.emit('close');
  const migrated=open(file,server).db;
  const user=migrated.prepare('SELECT role,sessions FROM users').get();
  assert.deepEqual([user.role,user.sessions],['driver','[{}]']);
  assert.equal(migrated.prepare('PRAGMA user_version').get().user_version,10);
  assert.equal(fs.readdirSync(file+'.backups').length,1);
  assert.throws(()=>migrated.exec("UPDATE users SET role='unknown'"),/CHECK/);
});
