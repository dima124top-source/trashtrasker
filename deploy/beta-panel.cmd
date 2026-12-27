@echo off
setlocal
title TrashTracker - Beta panel
cd /d "%~dp0.."
if not exist build mkdir build
echo Press Enter when ready, then type your rig SSH password.
pause >nul
tar.exe -czf - admin/index.js admin/public/app.js deploy/beta-panel.sh | ssh.exe -T -o HostKeyAlias=192.168.137.121 -o StrictHostKeyChecking=yes -o ConnectTimeout=10 dima@192.168.31.138 "set -e; umask 077; cd $(mktemp -d); tar -xzf -; sed -i 's/\r$//' deploy/beta-panel.sh; bash deploy/beta-panel.sh 2>&1" > build\beta-panel.log
if errorlevel 1 (
 type build\beta-panel.log
 echo Panel update failed
 pause
 exit /b 1
)
type build\beta-panel.log
echo Open http://127.0.0.1:5179/?beta
curl.exe -fsS -o NUL --max-time 3 http://127.0.0.1:5179/
if errorlevel 1 (
 echo Enter SSH password for the panel tunnel. Keep this window open.
 ssh.exe -o HostKeyAlias=192.168.137.121 -o StrictHostKeyChecking=yes -o ExitOnForwardFailure=yes -L 127.0.0.1:5179:127.0.0.1:5179 -N dima@192.168.31.138
)
pause
