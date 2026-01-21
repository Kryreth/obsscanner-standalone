@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM Keep console open when double-clicked
if "%~1"=="" (
  cmd /k ""%~f0" __KEEP_OPEN__"
  exit /b
)

cd /d "%~dp0"

set "NM_LNK=%~dp0node_modules.lnk"
if not exist "%NM_LNK%" (
  echo ERROR: Required shortcut missing in this folder.
  echo.
  pause
  exit /b 1
)

for /f "usebackq delims=" %%T in (`powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$s=(New-Object -ComObject WScript.Shell).CreateShortcut('%NM_LNK%'); $s.TargetPath" 2^>nul`) do (
  set "NODE_MODULES_DIR=%%T"
)

if "%NODE_MODULES_DIR%"=="" (
  echo ERROR: Could not resolve the shortcut target.
  echo.
  pause
  exit /b 1
)

echo.
echo ==============================================
echo   OBS Scanner Electron Dev Debug
echo ==============================================
echo.
echo ROOT: %CD%
echo PORT: 5200
echo.
echo Running: electron electron-main.cjs
echo (close or crash will NOT close this window)
echo.

call "%NODE_MODULES_DIR%\.bin\electron.cmd" "%~dp0electron-main.cjs"
set EXITCODE=%errorlevel%

echo.
echo ----------------------------------------------
echo  Electron exited with code %EXITCODE%.
echo ----------------------------------------------
echo.
pause
endlocal
exit /b
