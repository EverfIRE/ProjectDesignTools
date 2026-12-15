@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0"
chcp 65001 >nul
set "NODE=node.exe"
if exist "%ProgramFiles%\LuojianWorkspaceService\node.exe" set "NODE=%ProgramFiles%\LuojianWorkspaceService\node.exe"
"%NODE%" scripts\repair-lan.mjs %*
set "RESULT=%ERRORLEVEL%"
if /i not "%~1"=="--check" pause
exit /b %RESULT%
