@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0"
chcp 65001 >nul
if exist "%~dp0lan-client-url.txt" goto client
set "NODE=node.exe"
if exist "%ProgramFiles%\LuojianWorkspaceService\node.exe" set "NODE=%ProgramFiles%\LuojianWorkspaceService\node.exe"
"%NODE%" scripts\repair-lan.mjs --diagnose %*
goto done
:client
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0scripts\diagnose-lan.ps1" %*
:done
set "RESULT=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %RESULT%
