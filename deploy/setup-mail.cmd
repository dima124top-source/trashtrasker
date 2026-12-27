@echo off
setlocal
cd /d "%~dp0.."
set "SETUP_TRACKER_MAIL=1"
echo Updating TrashTracker. Enter the rig SSH password when prompted.
call deploy\update-auth.cmd %1
if errorlevel 1 (
  echo Mail setup incomplete. Check the address, Yandex app password and SSH connection.
  pause
  exit /b 1
)
set "ADB=%USERPROFILE%\AppData\Local\Android\Sdk\platform-tools\adb.exe"
"%ADB%" -s RZ8M7044GDK get-state >nul 2>nul
if not errorlevel 1 (
  "%ADB%" -s RZ8M7044GDK install -r app\build\outputs\apk\debug\app-debug.apk
)
echo Open TrashTracker - Profile - Verify email - Request code.
pause
