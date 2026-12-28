@echo off
setlocal
cd /d "%~dp0.."
if not exist admin\private\users.json goto fail
if not exist admin\private\state.json goto fail
if not exist app\build\outputs\apk\debug\app-debug.apk goto fail
echo Uploading code, administrator hashes and history over SSH.
echo Enter your rig password in the SSH prompt only.
tar.exe -czf - deploy/install.sh server/server.js server/accounts.js server/database.js server/sites.js server/backup.js server/trust.js server/residents.js server/review.js server/mail.js server/server.test.js server/node_modules server/package.json server/package-lock.json admin/index.js admin/admin.test.js admin/package.json admin/package-lock.json admin/public admin/node_modules admin/private/users.json admin/private/state.json | ssh.exe -o StrictHostKeyChecking=yes -o ConnectTimeout=10 dima@192.168.137.121 "set -e; umask 077; stage=$(mktemp -d $HOME/tracker-upload.XXXXXXXX); cd $stage; tar -xzf -; bash deploy/install.sh"
if errorlevel 1 goto fail
echo Installation completed.
pause
call "%~dp0connect.cmd"
exit /b
:fail
echo Setup stopped. Read the error above before retrying.
pause
exit /b 1
