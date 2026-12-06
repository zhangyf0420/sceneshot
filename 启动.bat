@echo off
cd /d "%~dp0"
title Jihua T2I Demo

rem Prefer the bundled runtime (portable edition), fall back to system node
set "NODE_BIN=node"
if exist "%~dp0runtime\node.exe" set "NODE_BIN=%~dp0runtime\node.exe"

"%NODE_BIN%" -v >nul 2>nul
if errorlevel 1 goto NONODE

if not exist ".env" if exist ".env.example" goto MAKEENV
goto RUN

:MAKEENV
copy ".env.example" ".env" >nul
echo [SETUP] .env created.
echo Fill in DEEPSEEK_API_KEY and ZHIPU_API_KEY, save, then run this file again.
notepad ".env"
pause
exit /b 0

:RUN
echo.
echo   Starting... browser will open in 3 seconds.
echo   Close this window to stop the server.
echo.
start "" /min cmd /c "timeout /t 3 >nul & start http://127.0.0.1:3000"
"%NODE_BIN%" server.mjs
pause
exit /b 0

:NONODE
echo.
echo   [ERROR] Node.js not found.
echo   This is the LIGHT edition - please install Node.js 18+ from https://nodejs.org
echo   Or use the PORTABLE edition which has node bundled.
echo.
pause
exit /b 1
