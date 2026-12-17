@echo off
rem Sets up Lufas in this folder. Safe to run again.
setlocal
title Lufas setup
cd /d "%~dp0"
set "MISSING="

where node >nul 2>nul
if errorlevel 1 (
    echo Node.js is missing. Get it from https://nodejs.org
    set "MISSING=1"
) else (
    node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)"
    if errorlevel 1 (
        echo Node.js is too old. Get version 22 or newer from https://nodejs.org
        set "MISSING=1"
    )
)
where ollama >nul 2>nul
if errorlevel 1 (
    echo Ollama is missing. Get it from https://ollama.com/download
    set "MISSING=1"
)
set "CHROME="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "CHROME=1"
if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "CHROME=1"
if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" set "CHROME=1"
if not defined CHROME echo Google Chrome was not found. Only start.cmd needs it. The Lufas window has its own browser.

if defined MISSING (
    echo.
    echo Install what is missing, then run install.cmd again.
    pause
    exit /b 1
)

echo Installing opencode...
call npm ci --prefix opencode-app
if errorlevel 1 goto failed
echo Installing the browser tool...
call npm ci --prefix browser-tool
if errorlevel 1 goto failed

echo Installing the window...
call npm ci --prefix desktop
if errorlevel 1 goto failed
node desktop\node_modules\electron\install.js
if errorlevel 1 goto failed
desktop\node_modules\electron\dist\electron.exe desktop --make-shortcut

ollama show qwen3.6-agent >nul 2>nul
if not errorlevel 1 goto done
echo.
echo The default AI model is a download of about 24 GB.
choice /c YN /m "Download it now"
if errorlevel 2 goto skipped
ollama pull qwen3.6
if errorlevel 1 goto failed
ollama create qwen3.6-agent -f Modelfile.qwen36-agent
if errorlevel 1 goto failed

:done
echo.
echo Ready. Open Lufas with its icon on your desktop.
pause
exit /b 0

:skipped
echo.
echo No model was downloaded. Run install.cmd again when you want it,
echo or add another model as the README explains.
pause
exit /b 0

:failed
echo.
echo Setup stopped because of the error above. Fix it, then run install.cmd again.
pause
exit /b 1
