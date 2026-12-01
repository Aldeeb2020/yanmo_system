@echo off
setlocal
cd /d "%~dp0"
title Yanmu LAN
where node >nul 2>&1
if errorlevel 1 (
    echo Node.js 24 or newer is required.
    pause
    exit /b 1
)

if not exist "data\yanmu.db" (
    echo Set the administrator password for the network version. Use at least 12 characters.
    echo Type the password in this window. Each character appears as *.
    if exist "data\yanmu-demo.db" (
        node app.mjs promote-demo --from "data\yanmu-demo.db" --db "data\yanmu.db" --login admin
    ) else (
        node app.mjs init-admin --db "data\yanmu.db" --login admin
    )
    if errorlevel 1 (
        pause
        exit /b 1
    )
)

echo Open the network address shown below from devices on the same network.
echo Keep this window open while the system is in use.
node app.mjs serve --lan %*
if errorlevel 1 pause
