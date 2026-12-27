const express = require('express')
const {io} = require('socket.io-client')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const app = express()
const port = Number(process.env.PORT || 5178)
const rig = process.env.TRACKER_URL || 'http://127.0.0.1:5000'
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(rig)) throw Error('Loopback API required')
const secret=fs.readFileSync(path.join(process.env.TRACKER_SECRETS,'admin.key'),'utf8').trim()
if (secret.length<22) throw Error('Invalid key')
const headers={Authorization:'Bearer '+secret}
app.disable('x-powered-by')
const dir = process.env.ADMIN_DIR || path.join(__dirname,'private')
fs.mkdirSync(dir,{recursive:true,mode:0o700})
const file = name => path.join(dir,name)
function read(name,fallback) {
  return fs.existsSync(file(name)) ? JSON.parse(fs.readFileSync(file(name),'utf8')) : fallback
}
function write(name,data) {
  fs.writeFileSync(file(name+'.tmp'),JSON.stringify(data),{mode:0o600})
  fs.renameSync(file(name+'.tmp'),file(name))
}
const random = () => crypto.randomBytes(24).toString('base64url')
const password = (key,salt=random()) => ({salt,hash:crypto.scryptSync(key,salt,64).toString('hex')})
let users = read('users.json',[])
if(!users.length){
  const initial = random()
  fs.writeFileSync(file('first-login.txt'),initial,{mode:0o600})
  users=[{name:'admin',...password(initial)}]
  write('users.json',users)
}
const sessions = new Map()
setInterval(()=>{for(const [k,v] of sessions)if(v.expires<Date.now())sessions.delete(k)},60000)
const events = new Set()
let {points=[],history=[]} = read('state.json',{})
let online = false
let last = null
let running
function siteSnapshot({confidence,support,updatedAt,validUntil,freshnessPercent,report_count,last_report_at,...site}){
  return JSON.stringify(site)
}
async function sync(){
  if(running) return running
  running=(async()=>{
    const was=online
    let changed=false
    try {
      const response=await fetch(rig+'/admin/trust/dispatch',{headers,redirect:'error',signal:AbortSignal.timeout(5000)})
      if(!response.ok) throw Error()
      const next=await response.json()
      if(!Array.isArray(next)) throw Error()
      changed=JSON.stringify(points)!==JSON.stringify(next)
      if(changed){
        const previous=new Map(points.map(p=>[p.id,siteSnapshot(p)]))
        const records=next.filter(p=>siteSnapshot(p)!==previous.get(p.id))
          .map(p=>({...p,time:Date.now(),action:!points.length?'Загрузка':p.missing?'Отсутствует':points.some(q=>q.id===p.id)?'Изменение':'Добавление'}))
        const log=[...records,...history].slice(0,1000)
        write('state.json',{points:next,history:log})
        points=next
        history=log
      }
      online=true
      last=Date.now()
    }catch{online=false}
    if(changed || was!==online) for(const res of events) res.write('data: sync\n\n')
  })().finally(()=>{running=null})
  return running
}
const socket=io(rig,{extraHeaders:headers,transports:['websocket','polling']})
socket.on('points_updated',()=>setTimeout(sync,150))
socket.on('connect',sync)
setInterval(sync,15000)
sync()
app.use((req,res,next)=>{
  if(!['localhost:'+port,'127.0.0.1:'+port].includes(req.headers.host))return res.sendStatus(403)
  res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'no-store'})
  res.set('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'")
  if(req.method==='POST' && (req.headers.origin!=='http://'+req.headers.host || !req.is('application/json')))return res.sendStatus(403)
  next()
})
app.use(express.json({limit:'4kb'}))
app.use('/leaflet',express.static(path.join(__dirname,'node_modules/leaflet/dist')))
app.get('/icons.js',(_,res)=>res.sendFile(path.join(__dirname,'node_modules/lucide/dist/umd/lucide.min.js')))
app.use(express.static(path.join(__dirname,'public')))
let failures=[]
app.post('/api/login',(req,res)=>{
  failures=failures.filter(time=>Date.now()-time<60000)
  if(failures.length>=10)return res.sendStatus(429)
  const {name,key}=req.body ?? {}
  const user=users.find(u=>u.name===name) || {}
  if(typeof key!=='string' || !crypto.timingSafeEqual(Buffer.from(password(key,user.salt).hash),Buffer.from(user.hash || '0'.repeat(128))) || !user.name){
    failures.push(Date.now());return res.sendStatus(401)
  }
  const token=random()
  sessions.set(token,{name,expires:Date.now()+8*3600000})
  res.cookie('tracker',token,{sameSite:'strict',httpOnly:true,maxAge:8*3600000}).sendStatus(204)
})
app.use('/api',(req,res,next)=>{
  res.set('Cache-Control','no-store')
  req.token=req.headers.cookie?.match(/(?:^|; *)tracker=([\w-]+)/)?.[1]
  const session=sessions.get(req.token)
  if(!session || session.expires<Date.now())return res.sendStatus(401)
  req.user=session.name
  next()
})
app.post('/api/logout',(req,res)=>{sessions.delete(req.token);res.clearCookie('tracker').sendStatus(204)})
app.get('/api/events',(req,res)=>{
  res.set({'Content-Type':'text/event-stream','Connection':'keep-alive'})
  res.flushHeaders()
  events.add(res)
  const timer=setInterval(()=>{if(!sessions.has(req.token)||sessions.get(req.token).expires<Date.now())res.end();else res.write(': keepalive\n\n')},20000)
  res.on('close',()=>{clearInterval(timer);events.delete(res)})
})
const betaFile=process.env.BETA_DB || path.resolve(dir,'../beta/points.json.sqlite')
app.use('/api/beta',(req,res,next)=>{
  if(req.user!=='admin'||req.method!=='GET')return res.sendStatus(403)
  let db
  try {
    db=new (require('node:sqlite').DatabaseSync)(betaFile,{readOnly:true})
    db.exec('PRAGMA query_only=ON; BEGIN')
    if(req.path==='/state'){
      const trust=require('../server/trust')
      const steps=trust.aging(db), now=Date.now()
      const points=JSON.parse(db.prepare('SELECT points FROM tracker WHERE id=1').get().points)
        .map(p=>trust.inspect(db,p,now,undefined,steps))
      const byId=new Map(points.map(p=>[p.id,p]))
      const history=db.prepare('SELECT site,time,afterCount FROM reports ORDER BY id DESC LIMIT 1000').all()
        .filter(r=>byId.has(r.site)).map(r=>({...byId.get(r.site),full_count:r.afterCount,fuel_count:r.afterCount,time:r.time,action:'Отметка жителя'}))
      return res.json({points,history,name:req.user,betaAvailable:true,last:Date.now()})
    }
    if(req.path!=='/admin/trust/residents')return res.sendStatus(404)
    const router=express.Router()
    require('../server/residents').routes(router,{db})
    return router(req,res,next)
  }catch(err){
    console.error('Beta database unavailable',err.message)
    res.sendStatus(503)
  }finally{db?.close()}
})
app.get('/api/state',async(req,res)=>{
  if(req.query.refresh)await sync()
  res.json({points,history,online,last,name:req.user,betaAvailable:req.user==='admin'&&fs.existsSync(betaFile),users:req.user==='admin'?users.map(u=>u.name):[req.user]})
})
app.post('/api/account',(req,res)=>{
  const {name,key,remove}=req.body
  if (req.user!=='admin' && (remove || name!==req.user))return res.sendStatus(403)
  if(typeof name!=='string'||!/^[-а-яА-ЯёЁ\w]{3,32}$/.test(name))return res.sendStatus(400)
  if(remove){
    if(name===req.user||name==='admin')return res.sendStatus(403)
    users=users.filter(u=>u.name!==name)
  }else{
    if(typeof key!=='string'||key.length<12)return res.sendStatus(400)
    if(name!==req.user&&users.some(u=>u.name===name))return res.sendStatus(409)
    users=[...users.filter(u=>u.name!==name),{name,...password(key)}]
  }
  write('users.json',users)
  if(name==='admin')fs.rmSync(file('first-login.txt'),{force:true})
  for(const [token,s] of sessions)if(s.name===name&&token!==req.token)sessions.delete(token)
  res.sendStatus(204)
})
app.all(['/api/trust','/api/residents','/api/collection','/api/aging'],async(req,res)=>{
  if(req.user!=='admin' || !['GET','POST'].includes(req.method))return res.sendStatus(403)
  const post=req.method==='POST'
  try{
    const query=post?'':'?'+new URLSearchParams(req.query)
    const r=await fetch(rig+'/admin/trust'+(req.path==='/api/trust'?'':req.path.slice(4))+query,{
      method:req.method,redirect:'error',headers:{...headers,'Content-Type':'application/json'},
      body:post?JSON.stringify(req.body):undefined,signal:AbortSignal.timeout(6000)
    })
    if(!r.ok)return res.sendStatus(r.status===401?502:r.status)
    if(!post)return res.json(await r.json())
    await running
    await sync()
    res.sendStatus(204)
  }catch{res.sendStatus(502)}
})
app.post('/api/site',async(req,res)=>{
  try{
    const r=await fetch(rig+'/save_site',{method:'POST',redirect:'error',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(req.body),signal:AbortSignal.timeout(6000)})
    if(r.ok||r.status===409){await running;await sync()}
    res.sendStatus(r.status)
  }catch{res.sendStatus(502)}
})
app.listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port))
