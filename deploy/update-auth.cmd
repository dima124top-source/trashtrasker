@echo off
setlocal
cd /d "%~dp0.."
set "RIG=192.168.31.138"
if /I "%~1"=="ethernet" set "RIG=192.168.137.121"
tar.exe -czf - server/server.js server/accounts.js server/database.js server/sites.js server/backup.js server/trust.js server/residents.js server/review.js server/mail.js server/package.json server/package-lock.json server/node_modules/nodemailer deploy/yandex-mail.sh server/server.test.js admin/index.js admin/admin.test.js admin/public/app.js admin/public/style.css deploy/update-auth.sh | ssh.exe -o HostKeyAlias=192.168.137.121 -o StrictHostKeyChecking=yes -o ConnectTimeout=10 dima@%RIG% "set -e; umask 077; stage=$(mktemp -d $HOME/tracker-auth.XXXXXXXX); cd $stage; tar -xzf -; bash deploy/update-auth.sh"
if errorlevel 1 (
  echo Update failed. Check the SSH output.
  pause
  exit /b 1
)
if defined SETUP_TRACKER_MAIL (
  ssh.exe -t -o HostKeyAlias=192.168.137.121 -o StrictHostKeyChecking=yes -o ConnectTimeout=10 dima@%RIG% "bash ~/tracker-secure/current/server/yandex-mail.sh"
  if errorlevel 1 exit /b 1
  exit /b 0
)
call deploy\connect.cmd %1
