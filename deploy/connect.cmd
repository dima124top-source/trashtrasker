@echo off
setlocal
set "RIG=192.168.31.138"
if /I "%~1"=="ethernet" set "RIG=192.168.137.121"
cd /d "%~dp0.."
set "ADB=%USERPROFILE%\AppData\Local\Android\Sdk\platform-tools\adb.exe"
"%ADB%" -s RZ8M7044GDK get-state >nul 2>nul
if not errorlevel 1 (
  "%ADB%" -s RZ8M7044GDK reverse --remove tcp:15051 2>nul
  "%ADB%" -s RZ8M7044GDK reverse tcp:15052 tcp:15052
  "%ADB%" -s RZ8M7044GDK install -r app\build\outputs\apk\debug\app-debug.apk
)
echo Enter your SSH password. Keep this window open.
echo Panel URL: http://127.0.0.1:5179
ssh.exe -o HostKeyAlias=192.168.137.121 -o StrictHostKeyChecking=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -L 127.0.0.1:5179:127.0.0.1:5179 -L 127.0.0.1:15052:127.0.0.1:5000 -N dima@%RIG%
pause
