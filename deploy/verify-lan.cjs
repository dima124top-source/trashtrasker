const fs=require('node:fs')
const https=require('node:https')
const {X509Certificate}=require('node:crypto')
const cert=new X509Certificate(fs.readFileSync('app/build/rig.tmp'))
const host='192.168.31.138'
if(!cert.checkIP(host)||!cert.verify(cert.publicKey))throw Error('Unexpected certificate')
const req=https.get({host,port:8443,path:'/get_points',ca:cert.toString(),timeout:7000},res=>{
  res.resume()
  if(res.statusCode!==401)throw Error('Expected 401 without a token')
  fs.mkdirSync('app/src/lan/res/raw',{recursive:true})
  fs.writeFileSync('app/src/lan/res/raw/rig.crt',cert.toString())
  console.log('LAN HTTPS OK. Anonymous access denied. Certificate expires',cert.validTo)
})
req.on('timeout',()=>req.destroy(Error('Check Wi-Fi, VPN routing and firewall')))
