@echo off
setlocal
title TrashTracker Beta - SSH
cd /d "%~dp0.."
set "JAVA_HOME=C:\Program Files\Android\Android Studio\jbr"
set "SSH_OPTS=-T -o ConnectTimeout=10 -o HostKeyAlias=192.168.137.121 -o StrictHostKeyChecking=yes dima@192.168.31.138"
if /i "%1"=="stop" (
  ssh.exe %SSH_OPTS% "systemctl --user stop tracker-beta"
  pause
  exit /b
)
if not exist build mkdir build
:ready
echo Press ENTER when ready to connect. No timeout here.
pause >nul
echo Enter rig SSH password. Setup can take several minutes.
tar.exe -czf - deploy/beta.sh server/beta.cjs server/server.js server/accounts.js server/database.js server/sites.js server/backup.js server/trust.js server/residents.js server/mail.js | ssh.exe %SSH_OPTS% "set -e; umask 077; cd $(mktemp -d); tar -xzf -; sed -i 's/\r$//' deploy/beta.sh; bash deploy/beta.sh 2>&1" > build\beta-setup.log
if errorlevel 1 (
  for %%F in (build\beta-setup.log) do if %%~zF EQU 0 goto ready
  node deploy\beta-result.cjs --failed
  goto fail
)
node deploy\beta-result.cjs
if errorlevel 1 goto fail
set "ORG_GRADLE_PROJECT_betaUrl="
set "ORG_GRADLE_PROJECT_betaKey="
for /f "usebackq delims=" %%A in ("build\beta-connection.tmp") do (
  if defined ORG_GRADLE_PROJECT_betaUrl (
    set "ORG_GRADLE_PROJECT_betaKey=%%A"
  ) else (
    set "ORG_GRADLE_PROJECT_betaUrl=%%A"
  )
)
if not defined ORG_GRADLE_PROJECT_betaUrl goto fail
if not defined ORG_GRADLE_PROJECT_betaKey goto fail
call gradlew.bat --offline --project-cache-dir build/gradle-beta :app:assembleDebug
if errorlevel 1 goto fail
copy /y build\android-beta\outputs\apk\debug\app-debug.apk build\TrashTracker-beta.apk
if errorlevel 1 goto fail
echo READY: build\TrashTracker-beta.apk
explorer.exe /select,"%CD%\build\TrashTracker-beta.apk"
pause
exit /b 0
:fail
echo Setup failed. Do not share an old APK. Check SSH and journalctl --user -u tracker-beta
pause
exit /b 1
