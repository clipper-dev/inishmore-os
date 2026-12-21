@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Inishmore OS
set "APP_SCRIPT=%~dp0app\server.js"
set "SCRIPTS_DIR=%~dp0app\launcher"
set "PS_SCRIPT=%SCRIPTS_DIR%\Start-Inishmore.ps1"
set "PS_EXE=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
set "INISHMORE_LAUNCHER_NODE=%~dp0runtime\node.exe"
if defined INISHMORE_NODE set "INISHMORE_LAUNCHER_NODE=%INISHMORE_NODE%"
set "CONSOLE_MODE="
:options
if /i "%~1"=="--console" (
  set "CONSOLE_MODE=1"
  shift
  goto options
)
if /i "%~1"=="--skip-update" (
  set "INISHMORE_SKIP_UPDATE=1"
  shift
  goto options
)
if /i "%~1"=="--backup" goto backup
if not "%~2"=="" goto usage
if not "%~1"=="" (
  if not exist "%~1" goto usage
  set "INISHMORE_LAUNCHER_NODE=%~f1"
)
:run
if not exist "%PS_EXE%" (
  echo Inishmore OS requires Windows PowerShell.
  goto failed
)
if not exist "%PS_SCRIPT%" goto missing_scripts
if not exist "%~dp0scripts\Launcher-Git.ps1" goto missing_scripts
if not exist "%SCRIPTS_DIR%\Launcher-Tray.ps1" goto missing_scripts
if defined CONSOLE_MODE goto console
if not exist "%INISHMORE_LAUNCHER_NODE%" goto missing_scripts
"%INISHMORE_LAUNCHER_NODE%" "%SCRIPTS_DIR%\start-tray.cjs"
if errorlevel 1 goto failed
exit /b 0
:console
(
  "%PS_EXE%" -NoLogo -NoProfile -STA -ExecutionPolicy Bypass -File "%PS_SCRIPT%" -ConsoleMode
  if errorlevel 1 exit /b 1
  exit /b 0
)
:backup
if "%~2"=="" goto usage
if not "%~3"=="" goto usage
if not exist "%APP_SCRIPT%" (
  echo Inishmore OS could not find app\server.js.
  echo Keep this launcher, the app folder and the runtime folder together.
  goto failed
)
if not exist "%INISHMORE_LAUNCHER_NODE%" (
  echo Inishmore OS could not find its portable node.exe.
  echo Keep runtime\node.exe in the Inishmore OS folder.
  goto failed
)
"%INISHMORE_LAUNCHER_NODE%" "%APP_SCRIPT%" --backup "%~2"
if errorlevel 1 goto failed
exit /b 0
:usage
echo Double-click Start-Inishmore.cmd to open the app.
echo Run Start-Inishmore.cmd --console for the terminal display.
echo Add --skip-update to start the installed version right away.
echo To make a backup, run Start-Inishmore.cmd --backup "path-to-new-backup.db"
goto failed
:missing_scripts
echo Inishmore OS could not find its launcher scripts.
echo Keep the scripts folder beside this launcher.
:failed
echo.
pause
exit /b 1
