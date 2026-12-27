const net = require('node:net');
const {execFile, execFileSync} = require('node:child_process');
const adb = process.argv[2] || require('node:path').join(process.env.ANDROID_HOME ||
  require('node:path').join(process.env.LOCALAPPDATA, 'Android', 'Sdk'), 'platform-tools', 'adb.exe');
const reverse = ['-d','reverse'];
const list = execFileSync(adb, [...reverse, '--list'], {encoding:'utf8'});
if (!list.includes('tcp:15051 tcp:15051')) {
  execFileSync(adb, [...reverse, '--no-rebind', 'tcp:15051', 'tcp:15051']);
}
net.createServer(phone => {
  const rig = net.connect(5000, '192.168.137.121');
  phone.on('error', () => rig.destroy());
  rig.on('error', () => phone.destroy());
  phone.pipe(rig).pipe(phone);
}).listen(15051, '127.0.0.1', () => console.log('TrashTracker USB connected. Keep this window open.'));
setInterval(() => execFile(adb, ['-d','reverse','--list'], {windowsHide:true,timeout:8000}, (err,out) => {
  if (err || !out.includes('tcp:15051 tcp:15051')) process.exit();
}), 15000);
