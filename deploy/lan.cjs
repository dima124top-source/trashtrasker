const tls = require('node:tls')
const net = require('node:net')
const fs = require('node:fs')
const path = require('node:path')

function gateway(dir,host,target,allow) {
  const server=tls.createServer({
    key:fs.readFileSync(path.join(dir,'lan.key')),
    cert:fs.readFileSync(path.join(dir,'lan.crt')),
    minVersion:'TLSv1.2', handshakeTimeout:8000
  },client=>{
    if(!allow(client.remoteAddress))return client.destroy()
    const api=net.connect(target,'127.0.0.1')
    client.on('error',()=>api.destroy())
    api.on('error',()=>client.destroy())
    client.on('close',()=>api.destroy())
    api.on('close',()=>client.end())
    client.setTimeout(90000,()=>client.destroy())
    client.pipe(api).pipe(client)
  })
  server.maxConnections=48
  server.on('connection',socket=>{if(!allow(socket.remoteAddress))socket.destroy()})
  return server
}
module.exports=gateway
if(require.main===module) {
  const host='192.168.31.138'
  gateway(__dirname,host,5000,ip=>ip?.startsWith('192.168.31.')).listen(8443,host)
}
