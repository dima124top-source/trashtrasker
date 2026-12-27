@echo off
setlocal
cd /d "%~dp0.."
set "JAVA_HOME=C:\Program Files\Android\Android Studio\jbr"
set "ADB=%USERPROFILE%\AppData\Local\Android\Sdk\platform-tools\adb.exe"
if not exist "app\build" mkdir "app\build"
echo Enter SSH password for dima on the rig.
tar.exe -czf - deploy/lan.sh deploy/lan.cjs | ssh.exe -T -o ConnectTimeout=8 -o HostKeyAlias=192.168.137.121 -o StrictHostKeyChecking=yes dima@192.168.31.138 "set -e; umask 077; cd $(mktemp -d); tar -xzf -; bash deploy/lan.sh" > "app\build\rig.tmp"
if errorlevel 1 goto fail
node deploy\verify-lan.cjs
if errorlevel 1 goto fail
call gradlew.bat :app:assembleDebug --offline
if errorlevel 1 goto fail
"%ADB%" -s RZ8M7044GDK install -r app\build\outputs\apk\debug\app-debug.apk
if errorlevel 1 goto fail
"%ADB%" -s RZ8M7044GDK shell am start -S -n com.example.trashtrasker/.MainActivity
echo LAN setup complete. You may unplug USB.
pause
exit /b 0
:fail
echo Setup incomplete. Check the error above.
pause
exit /b 1
