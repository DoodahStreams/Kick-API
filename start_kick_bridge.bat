@echo off
title Voodoo Cats - Kick Chat Bridge
cd /d "%~dp0"

if not exist "node_modules\ws" (
    echo [Setup] Installing ws package...
    call npm install ws
)

:loop
echo [Starting] Launching kick_bridge.js on ws://127.0.0.1:8787 ...
node kick_bridge.js
echo [Warning] Bridge stopped. Restarting in 5 seconds... (Press Ctrl+C to close)
timeout /t 5 /nobreak >nul
goto loop