@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
node scripts/lan-client.mjs --interactive --mcp %*
set "RESULT=%ERRORLEVEL%"
pause
exit /b %RESULT%
