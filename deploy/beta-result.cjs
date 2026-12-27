const fs=require('node:fs')
const log=fs.readFileSync('build/beta-setup.log','utf8')
const match=log.match(/^(https:\/\/[a-z0-9-]+\.(?:(?:app\.)?lhr\.life|localhost\.run)\/)\r?\n([a-f0-9]{64})\s*$/m)
fs.writeFileSync('build/beta-setup.log',log.replace(/[a-f0-9]{64}/g,'[hidden]'))
if(!match || process.argv.includes('--failed')){
  console.error(fs.readFileSync('build/beta-setup.log','utf8').slice(-1500))
  process.exit(1)
}
fs.writeFileSync('build/beta-connection.tmp', match[1]+'\r\n'+match[2]+'\r\n')
