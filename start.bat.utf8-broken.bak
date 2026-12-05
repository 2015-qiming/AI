@echo off
set "PATH=%SystemRoot%\System32;%SystemRoot%;%PATH%"
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "PORT=8099"
set "NODE="

rem 1) 优先使用 PATH 中的 node
where node >nul 2>nul && set "NODE=node"

rem 2) 备选：WorkBuddy 自带的 Node（双击运行时不在系统 PATH 中）
rem    位于 versions\<版本号>\node.exe；选择版本号最新的目录。
if not defined NODE (
  for /f "delims=" %%D in ('dir /b /ad /o-n "%USERPROFILE%\.workbuddy\binaries\node\versions" 2^>nul') do (
    if not defined NODE if exist "%USERPROFILE%\.workbuddy\binaries\node\versions\%%D\node.exe" set "NODE=%USERPROFILE%\.workbuddy\binaries\node\versions\%%D\node.exe"
  )
)
rem 2b) WorkBuddy 终端里，自带 Node 也可能直接位于 PATH 中
if not defined NODE (
  for /f "delims=" %%F in ('dir /b /s "%USERPROFILE%\.workbuddy\binaries\node\node.exe" 2^>nul') do if not defined NODE set "NODE=%%F"
)

rem 3) 备选：豆包沙盒运行时自带的 node
if not defined NODE (
  for /f "delims=" %%F in ('dir /b /s "%LOCALAPPDATA%\Doubao\User Data\sandbox_runtime\bases\*\node\node.exe" 2^>nul') do if not defined NODE set "NODE=%%F"
)

rem 4) 备选：常见的系统 Node.js 安装位置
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

rem 给服务器一点监听时间后打开浏览器
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:%PORT%/"

"%NODE%" serve.mjs %PORT%

echo.
echo Server stopped.
pause
