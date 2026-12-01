@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if not errorlevel 1 (
    echo Open http://127.0.0.1:8765 in your browser after the app starts.
    node app.mjs serve --demo
    if errorlevel 1 pause
    exit /b
)
echo Node.js 24 or newer is required. Install it and try again.
pause
exit /b 1
