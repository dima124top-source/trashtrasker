const fs = require('node:fs');
const path = require('node:path');
const binary = '/usr/sbin/sendmail';
const dir = process.env.TRACKER_SECRETS || path.join(require('node:os').homedir(),'tracker-secure','keys');
const config = path.join(dir,'smtp.json');
const valid = address => typeof address==='string' && /^[a-z0-9_+%][a-z0-9._%+-]*@[a-z0-9.-]+\.[a-z]{2,}$/i.test(address);

function transport({host,port,user,password}) {
  if (!valid(user) || !/^[a-z0-9.-]+$/i.test(host) || ![465,587].includes(port) || !password)
    throw Error('Invalid SMTP settings');
  return require('nodemailer').createTransport({
    host,port,secure:port===465,requireTLS:true,auth:{user,pass:password},
    connectionTimeout:5000,greetingTimeout:5000,socketTimeout:8000,
    disableFileAccess:true,disableUrlAccess:true
  });
}

function message(email,purpose,code) {
  if (!valid(email) || !/^\d{6}$/.test(code)) throw Error('Invalid email or code');
  const title = purpose==='reset' ? 'Сброс пароля' : 'Подтверждение почты';
  return {to:email,subject:'TrashTracker · '+title,
    text:title+' в TrashTracker\n\nВаш код: '+code+'\n\nКод действует 10 минут. Никому его не сообщайте. Если вы не запрашивали код, проигнорируйте это письмо.'};
}

exports.ready = () => fs.existsSync(config) || fs.existsSync(binary);
exports.send = async (email,purpose,code) => {
  const data = message(email,purpose,code);
  if (fs.existsSync(config)) {
    const settings = JSON.parse(fs.readFileSync(config,'utf8'));
    const result = await transport(settings).sendMail({...data,from:{name:'TrashTracker',address:settings.user}});
    if (!result.accepted.length) throw Error('Recipient rejected');
    return;
  }
  if (!fs.existsSync(binary)) throw Error('Mail not configured');
  return require('nodemailer').createTransport({sendmail:true,path:binary}).sendMail({
    ...data,from:'TrashTracker <noreply@'+require('node:os').hostname()+'>'
  });
};
exports.message = message;
exports.transport = transport;

if (require.main===module) {
  // The setup script passes the app password over stdin, never as a command argument.
  const [host,port,user] = process.argv.slice(2);
  const settings = {host,port:Number(port),user,password:fs.readFileSync(0,'utf8').trim()};
  (async()=>{
    await transport(settings).verify();
    const tmp = config+'.'+require('node:crypto').randomUUID();
    fs.writeFileSync(tmp,JSON.stringify(settings),{mode:0o600,flag:'wx'});
    fs.renameSync(tmp,config);
    console.log('SMTP authentication OK. Request a code in TrashTracker.');
  })().catch(err=>{
    console.error('SMTP setup failed:',err.code||'check settings',err.responseCode||'');
    process.exitCode=1;
  });
}
