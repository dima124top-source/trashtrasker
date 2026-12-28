const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const {createTracker}=require('../server/server')
test('admin login, creation, revision conflicts, soft removal, sign out',async t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'trash-admin-'))
  const key=require('node:crypto').randomBytes(32).toString('hex')
  fs.writeFileSync(path.join(dir,'admin.key'),key)
  const rig=createTracker(path.join(dir,'points.json'),[key])
  const betaFile=path.join(dir,'beta.json')
  fs.writeFileSync(betaFile,JSON.stringify([{id:12,lat:58,lon:97,total_capacity:3,fuel_count:1}]))
  const beta=createTracker(betaFile,[key])
  beta.listen(0,'127.0.0.1')
  await once(beta,'listening')
  const signup=await fetch('http://127.0.0.1:'+beta.address().port+'/api/auth/register',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'tester@example.org',password:key})})
  assert.equal(signup.status,200)
  await new Promise(resolve=>beta.close(resolve))
  rig.listen(0,'127.0.0.1')
  await once(rig,'listening')
  const origin='http://127.0.0.1:15178'
  const child=spawn(process.execPath,[path.join(__dirname,'index.js')],{windowsHide:true,env:{...process.env,BETA_DB:betaFile+'.sqlite',TRACKER_SECRETS:dir,PORT:'15178',ADMIN_DIR:dir,TRACKER_URL:'http://127.0.0.1:'+rig.address().port}})
  t.after(async()=>{
    if(child.exitCode===null){child.kill(); await once(child,'exit')}
    await new Promise(resolve=>rig.close(resolve))
    for(const f of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,f))
    fs.rmdirSync(dir)
  })
  await once(child.stdout,'data')
  let cookie=''
  function call(route,data){
    return fetch(origin+'/api/'+route,{headers:{cookie,origin,'content-type':'application/json'},method:data?'POST':'GET',body:JSON.stringify(data)})
  }
  assert.equal((await call('state')).status,401)
  assert.equal((await call('site',{})).status,401)
  const response=await call('login',{name:'admin',key:fs.readFileSync(path.join(dir,'first-login.txt'),'utf8')})
  assert.equal(response.status,204)
  cookie=response.headers.get('set-cookie').split(';')[0]
  const otherPassword=require('node:crypto').randomBytes(24).toString('hex')
  assert.equal((await call('account',{name:'operator',key:otherPassword})).status,204)
  const adminCookie=cookie
  const [preview]=(await (await call('beta/state')).json()).points
  assert.deepEqual([preview.id,preview.full_count,preview.confidence],[12,1,'stale'])
  const residents='beta/admin/trust/residents'
  const people=await (await call(residents)).json()
  assert.equal(people.users[0].email,'tester@example.org')
  assert.equal((await call(residents+'?uid='+people.users[0].uid)).status,200)
  assert.equal((await call(residents,{})).status,403)
  assert.equal((await (await call('residents')).json()).users.length,0)
  assert.equal((await call('trust')).status,200)
  const defaults=(await (await call('aging')).json()).steps
  assert.deepEqual(defaults,[[30,100],[60,90],[120,75],[240,50],[360,30],[720,10]])
  const custom=[[10,100],[20,85],[30,75],[60,50],[90,25],[120,5]]
  assert.equal((await call('aging',{steps:custom})).status,204)
  for(const steps of [null,[],[[0,100],...custom.slice(1)],[[21,90],...custom.slice(1)],
      [[10,80],...custom.slice(1)],[[10,101],...custom.slice(1)],[[10.5,100],...custom.slice(1)]])
    assert.equal((await call('aging',{steps})).status,400)
  assert.deepEqual((await (await call('aging')).json()).steps,custom)
  const login=await call('login',{name:'operator',key:otherPassword})
  cookie=login.headers.get('set-cookie').split(';')[0]
  const otherCookie=cookie
  assert.equal((await call('beta/state')).status,403)
  assert.equal((await call(residents)).status,403)
  assert.equal((await call('residents')).status,403)
  assert.equal((await call('residents',{action:'block'})).status,403)
  assert.equal((await call('trust')).status,403)
  assert.equal((await call('trust',{id:1,decision:'staff'})).status,403)
  assert.equal((await call('collection',{id:1,revision:1})).status,403)
  assert.equal((await call('trust?tab=issues')).status,403)
  assert.equal((await call('aging')).status,403)
  assert.equal((await call('aging',{steps:defaults})).status,403)
  assert.equal((await call('account',{name:'another',key:otherPassword})).status,403)
  cookie=adminCookie
  assert.equal((await call('account',{name:'operator',remove:true})).status,204)
  cookie=otherCookie
  assert.equal((await call('state')).status,401)
  cookie=adminCookie
  const point={lat:58,lon:97,total_capacity:5,fuel_count:1,missing:false}
  assert.equal((await call('site',point)).status,204)
  const base='http://127.0.0.1:'+rig.address().port
  const register=await fetch(base+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({email:'example@example.org',password:'example-test-pass'})})
  const headers={Authorization:'Bearer '+(await register.json()).token,'Content-Type':'application/json'}
  assert.equal((await fetch(base+'/admin/trust',{headers})).status,403)
  assert.equal((await fetch(base+'/admin/trust/dispatch',{headers})).status,403)
  assert.equal((await fetch(base+'/admin/trust',{headers,method:'POST',body:JSON.stringify({id:1,decision:'staff'})})).status,403)
  assert.equal((await fetch(base+'/update_fuel',{headers,method:'POST',body:JSON.stringify({id:1,user_lat:58,user_lon:97,fuel_count:1})})).status,204)
  await t.test('panel fetches the changed site and streams only the public update',async()=>{
    await call('state?refresh=1')
    const requests=[]
    const observe=req=>{if(req.url.startsWith('/admin/trust/dispatch'))requests.push(req.url)}
    rig.prependListener('request',observe)
    const controller=new AbortController()
    try{
      const stream=await fetch(origin+'/api/events',{headers:{cookie},signal:controller.signal})
      assert.equal(stream.status,200)
      const reader=stream.body.getReader()
      const timeout=setTimeout(()=>controller.abort(),5000)
      try{
        const result=await fetch(base+'/save_site',{headers,method:'POST',
          body:JSON.stringify({...point,lon:97.02})})
        assert.equal(result.status,204)
        assert.equal(result.headers.get('X-Site-Id'),'2')
        let received=''
        const decoder=new TextDecoder()
        while(!received.includes('\n\n')){
          const chunk=await reader.read()
          assert.ok(!chunk.done)
          received+=decoder.decode(chunk.value,{stream:true})
        }
        const event=JSON.parse(received.split('\n')[0].slice(6))
        assert.equal(event.point.id,2)
        assert.equal(event.point.ownCount,undefined)
        assert.equal(event.points,undefined)
        assert.ok(requests.includes('/admin/trust/dispatch?id=2'))
        const state=await (await call('state')).json()
        assert.deepEqual(state.points.map(p=>p.id),[1,2])
        assert.equal(state.sequence,event.sequence)
      }finally{clearTimeout(timeout)}
    }finally{
      controller.abort()
      rig.off('request',observe)
    }
  })
  const issue=async(id,reason)=>(await fetch(base+'/api/site-issues',{headers,method:'POST',
    body:JSON.stringify({id,reason})})).status
  assert.equal(await issue(1,'bad'),400)
  assert.equal(await issue(88,'access'),404)
  assert.equal(await issue(1,'damage'),204)
  assert.equal(await issue(1,'damage'),204)
  const issues=await (await call('trust?tab=issues')).json()
  assert.deepEqual(issues.rows.map(r=>[r.site,r.reason,r.trust]),[[1,'damage',30]])
  const record=(await (await call('trust?tab=pending&q=example')).json()).rows[0]
  assert.equal(record.trust,30)
  assert.equal((await call('trust',{id:record.id,decision:'extra'})).status,400)
  assert.equal((await call('trust',{id:record.id,decision:'staff'})).status,204)
  assert.equal((await call('trust',{id:record.id,decision:'abuse'})).status,409)
  assert.equal((await (await call('trust')).json()).rows.length,0)
  assert.equal((await (await call('trust?tab=all')).json()).rows[0].trust,35)
  assert.equal((await (await call('trust?tab=events')).json()).rows[0].delta,5)
  assert.equal((await (await call('trust?tab=flags')).json()).rows.length,0)
  await t.test('resident directory, audit, permissions and revocation',async()=>{
    assert.equal((await fetch(base+'/admin/trust/residents',{headers})).status,403)
    const directory=async()=> (await (await call('residents')).json()).users[0]
    const u=await directory()
    assert.ok(u.registered && u.seen && u.uid)
    assert.equal(u.sessions,undefined)
    assert.equal(u.hash,undefined)
    assert.deepEqual([u.total,u.rating,u.confirmed,u.rejected],[1,1,1,0])
    const list=async tab=>(await (await call('residents?tab='+tab+'&uid='+u.uid)).json()).rows
    assert.equal((await list('reports'))[0].id,record.id)
    const change=async(action,version,args={})=>(await call('residents',{uid:u.uid,action,version,reason:'test',...args})).status
    assert.equal(await change('adjust',0,{reason:'  ',delta:1}),400)
    assert.equal(await change('adjust',0,{delta:80}),400)
    assert.equal(await change('adjust',0,{delta:-5}),204)
    assert.equal(await change('adjust',0,{delta:-5}),409)
    assert.equal((await list('events'))[0].delta,-5)
    assert.equal((await directory()).trust,30)
    assert.equal(await change('revoke',1),204)
    assert.equal((await fetch(base+'/get_points',{headers})).status,401)
    const signIn=()=>fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:u.email,password:'example-test-pass'})})
    const newToken=(await (await signIn()).json()).token
    const me=async()=> (await fetch(base+'/api/auth/me',{headers:{Authorization:'Bearer '+newToken}})).status
    assert.equal(await me(),200)
    assert.equal(await change('block',2,{days:2}),400)
    assert.equal(await change('block',2,{days:7}),204)
    assert.ok((await directory()).blocked>Date.now())
    assert.equal(await me(),401)
    assert.equal((await signIn()).status,403)
    assert.equal(await change('unblock',3),204)
    assert.equal(await me(),401)
    assert.equal((await signIn()).status,200)
    assert.equal(await change('block',4,{days:-1}),204)
    assert.equal((await directory()).blocked,-1)
    assert.equal((await signIn()).status,403)
    const audit=await list('audit')
    assert.deepEqual(audit.map(r=>r.action),['block','unblock','block','revoke','adjust','staff'])
    assert.equal(audit[0].actor,'admin')
    assert.equal(audit[0].reason,'test')
    assert.equal(await change('role',5,{role:'driver'}),204)
    assert.equal((await directory()).role,'driver')
    assert.equal((await signIn()).status,403)
    assert.equal((await list('audit'))[0].previous,'resident')
  })
  const current=(await (await call('state?refresh=1')).json()).points[0]
  assert.equal(current.confidence,'pending')
  assert.equal(current.support,1)
  assert.equal(current.validUntil-current.updatedAt,120*60000)
  assert.equal((await call('aging',{steps:defaults})).status,204)
  const recalculated=(await (await call('state')).json()).points[0]
  assert.equal(recalculated.validUntil-current.updatedAt,720*60000)
  assert.ok(current.updatedAt>0)
  assert.equal(current.fuel_count,1)
  const confirmation={id:current.id,revision:current.revision}
  for(const before_count of [-1,6,1.2,'1'])
    assert.equal((await call('collection',{...confirmation,before_count})).status,400)
  assert.equal((await call('collection',{...confirmation,before_count:1})).status,204)
  assert.equal((await call('collection',{...confirmation,before_count:1})).status,409)
  const events=(await (await call('trust?tab=events')).json()).rows
  assert.deepEqual(events.filter(r=>r.reason==='driver').map(r=>r.delta),[3])
  const collected=(await (await call('state')).json()).points[0]
  assert.equal(collected.confidence,'collected')
  assert.equal(collected.full_count,0)
  assert.equal((await call('site',{...collected,missing:true})).status,204)
  assert.equal((await call('site',current)).status,409)
  assert.equal((await (await call('state')).json()).points[0].missing,true)
  assert.equal((await call('logout',{})).status,204)
  assert.equal((await call('state')).status,401)
})
