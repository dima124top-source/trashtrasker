const fs = require('node:fs')
const { randomBytes } = require('node:crypto')
const { createTracker } = require('./server')
const key = fs.readFileSync('invite','utf8').trim()
if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Invalid invite')
const server = createTracker('points.json', [randomBytes(32).toString('hex')])
const routes = new Set([
  'GET /health','POST /api/site-issues','GET /get_points','POST /save_site','POST /update_fuel','POST /api/reports',
  'GET /api/profile','POST /api/profile','GET /api/auth/me','POST /api/driver/collection','POST /api/driver/visit',
  'POST /api/auth/login','POST /api/auth/register','POST /api/auth/logout',
  'POST /api/auth/code','POST /api/auth/confirm',
  'GET /socket.io/','POST /socket.io/'
])
// Gate both Express and Engine.IO, including WebSocket upgrades.
for (const event of ['request','upgrade']) {
  const handlers = server.rawListeners(event)
  server.removeAllListeners(event)
  server.on(event, (req, out, head) => {
    const path = req.url.split('?')[0]
    if (req.headers['x-tracker-test'] !== key || req.headers.origin ||
        !routes.has(req.method+' '+path) || (event==='upgrade' && path!=='/socket.io/')) {
      if (event==='upgrade') return out.destroy()
      return out.writeHead(404).end()
    }
    if (path === '/health') {
      return out.writeHead(200, {'Content-Type':'application/json','Cache-Control':'no-store'}).end('{"status":"ok"}')
    }
    for (const handler of handlers) handler.call(server, req, out, head)
  })
}
server.listen(15083,'127.0.0.1')
