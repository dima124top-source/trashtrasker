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
  rig.listen(0,'127.0.0.1')
  await once(rig,'listening')
  const origin='http://127.0.0.1:15178'
  const child=spawn(process.execPath,[path.join(__dirname,'index.js')],{windowsHide:true,env:{...process.env,TRACKER_SECRETS:dir,PORT:'15178',ADMIN_DIR:dir,TRACKER_URL:'http://127.0.0.1:'+rig.address().port}})
  t.after(async()=>{
    if(child.exitCode===null){child.kill(); await once(child,'exit')}
    rig.close()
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
  const login=await call('login',{name:'operator',key:otherPassword})
  cookie=login.headers.get('set-cookie').split(';')[0]
  const otherCookie=cookie
  assert.equal((await call('account',{name:'another',key:otherPassword})).status,403)
  cookie=adminCookie
  assert.equal((await call('account',{name:'operator',remove:true})).status,204)
  cookie=otherCookie
  assert.equal((await call('state')).status,401)
  cookie=adminCookie
  const point={lat:58,lon:97,total_capacity:5,fuel_count:1,missing:false}
  assert.equal((await call('site',point)).status,204)
  const current=(await (await call('state')).json()).points[0]
  assert.equal(current.fuel_count,1)
  assert.equal((await call('site',{...current,missing:true})).status,204)
  assert.equal((await call('site',current)).status,409)
  assert.equal((await (await call('state')).json()).points[0].missing,true)
  assert.equal((await call('logout',{})).status,204)
  assert.equal((await call('state')).status,401)
})
