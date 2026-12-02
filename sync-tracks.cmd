@echo off
setlocal
chcp 65001 >nul

where.exe node.exe >nul 2>&1
if not errorlevel 1 (
    set "SYNC_NODE=node.exe"
) else (
    for /f "usebackq delims=" %%I in (`powershell.exe -NoProfile -Command "Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' -ErrorAction SilentlyContinue | Sort-Object Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'dependencies/node/bin/node.exe' } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1"`) do set "SYNC_NODE=%%I"
)

if not defined SYNC_NODE (
    echo Node.js was not found. Install Node.js and run this file again.
    pause
    exit /b 1
)

"%SYNC_NODE%" "%~dp0sync-tracks.mjs"
set "SYNC_RESULT=%ERRORLEVEL%"
echo.
pause
exit /b %SYNC_RESULT%
