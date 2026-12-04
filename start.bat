@echo off
set "PATH=%SystemRoot%\System32;%SystemRoot%;%PATH%"
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "PORT=8099"
set "NODE="

rem 1) Prefer node on PATH
where node >nul 2>nul && set "NODE=node"

rem 2) Fallback: WorkBuddy bundled Node (not on the system PATH when double-clicked)
rem    It lives in versions\<ver>\node.exe; pick the newest version directory.
if not defined NODE (
  for /f "delims=" %%D in ('dir /b /ad /o-n "%USERPROFILE%\.workbuddy\binaries\node\versions" 2^>nul') do (
    if not defined NODE if exist "%USERPROFILE%\.workbuddy\binaries\node\versions\%%D\node.exe" set "NODE=%USERPROFILE%\.workbuddy\binaries\node\versions\%%D\node.exe"
  )
)
rem 2b) WorkBuddy node may also be directly on PATH inside the WorkBuddy shell
if not defined NODE (
  for /f "delims=" %%F in ('dir /b /s "%USERPROFILE%\.workbuddy\binaries\node\node.exe" 2^>nul') do if not defined NODE set "NODE=%%F"
)

rem 3) Fallback: bundled Doubao sandbox runtime node
if not defined NODE (
  for /f "delims=" %%F in ('dir /b /s "%LOCALAPPDATA%\Doubao\User Data\sandbox_runtime\bases\*\node\node.exe" 2^>nul') do if not defined NODE set "NODE=%%F"
)

rem 4) Fallback: common system Node.js installs
if not defined NODE if exist "C:\Program Files\nodejs\node.exe" set "NODE=C:\Program Files\nodejs\node.exe"
if not defined NODE if exist "C:\Program Files (x86)\nodejs\node.exe" set "NODE=C:\Program Files (x86)\nodejs\node.exe"
if not defined NODE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"

if not defined NODE (
  echo [ERROR] Node.js 20+ not found.
  echo Tried: PATH, WorkBuddy bundled node, Doubao sandbox node, and standard install folders.
  echo Install Node.js 20+ from https://nodejs.org/ then run this script again.
  pause
  exit /b 1
)

echo Starting dev server: http://127.0.0.1:%PORT%/
echo Node: %NODE%

rem Open the browser shortly after the server has had time to listen
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:%PORT%/"

"%NODE%" serve.mjs %PORT%

echo.
echo Server stopped.
pause
