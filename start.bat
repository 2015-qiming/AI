@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

rem ===============================================================
rem  IMPORTANT: this file is ASCII-only ON PURPOSE.
rem  Saving it as UTF-8 (with or without BOM) breaks cmd.exe:
rem  the parser desyncs after chcp and mangles every later line.
rem  Do NOT add Chinese text and do NOT add chcp to this file.
rem ===============================================================

set "PORT=8099"
if not "%~1"=="" set "PORT=%~1"

if not exist "serve.mjs" goto :no_serve

set "NODE="

rem --- 1) node already on PATH -----------------------------------
for /f "delims=" %%I in ('where node 2^>nul') do if not defined NODE set "NODE=%%I"

rem --- 2) Doubao sandbox runtime (node.exe in a hashed folder) ----
if not defined NODE (
  for /d %%B in ("%LOCALAPPDATA%\Doubao\User Data\sandbox_runtime\bases\*") do (
    if not defined NODE if exist "%%~fB\node\node.exe" set "NODE=%%~fB\node\node.exe"
  )
)

rem --- 3) WorkBuddy bundled node --------------------------------
if not defined NODE (
  for /d %%B in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do (
    if not defined NODE if exist "%%~fB\node.exe" set "NODE=%%~fB\node.exe"
  )
)
if not defined NODE if exist "%USERPROFILE%\.workbuddy\binaries\node\node.exe" set "NODE=%USERPROFILE%\.workbuddy\binaries\node\node.exe"

rem --- 4) standard install locations ----------------------------
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE if exist "%APPDATA%\npm\node.exe" set "NODE=%APPDATA%\npm\node.exe"
if not defined NODE if exist "%ProgramFiles%\nodejs\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\nodejs\node.exe"

if not defined NODE goto :no_node

for /f "usebackq delims=" %%V in (`"%NODE%" -v 2^>nul`) do set "NODEVER=%%V"
if not defined NODEVER goto :bad_node

echo ===============================================================
echo   NEON DISTRICT - local dev server
echo ===============================================================
echo   Node    : %NODE%
echo   Version : %NODEVER%
echo   Folder  : %~dp0
echo   Port    : %PORT%
echo ---------------------------------------------------------------
echo   Local : http://127.0.0.1:%PORT%/
echo   LAN   : see the "LAN join" line printed below
echo   Stop  : press Ctrl+C
echo ===============================================================
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:%PORT%/"

"%NODE%" serve.mjs %PORT%
set "EXITCODE=%ERRORLEVEL%"

echo.
if not "%EXITCODE%"=="0" echo Exit code: %EXITCODE%
echo Server stopped.
pause
exit /b %EXITCODE%

:no_serve
echo [ERROR] serve.mjs not found in:
echo         %~dp0
echo Put start.bat in the project root (next to serve.mjs).
echo.
pause
exit /b 1

:no_node
echo [ERROR] Node.js not found.
echo.
echo Tried: PATH, Doubao sandbox runtime, WorkBuddy, standard folders.
echo Install Node.js 20+ from https://nodejs.org/ and run again.
echo.
pause
exit /b 1

:bad_node
echo [ERROR] This file cannot be executed:
echo         %NODE%
echo Node.js may be corrupted or blocked. Install Node.js 20+ from https://nodejs.org/
echo.
pause
exit /b 1