@echo off
rem Makes dist\Lufas-Setup.exe. Run install.cmd once before this.
rem The first time, npx downloads electron-builder, which makes the setup file.
setlocal
cd /d "%~dp0.."
node desktop\stage.js
if errorlevel 1 goto failed
cd desktop
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
if not defined BUILDER set "BUILDER=npx --yes electron-builder@26.8.1"
call %BUILDER% --win nsis --x64 --config ..\installer\build.yml --publish never
if errorlevel 1 goto failed
echo.
echo Ready: dist\Lufas-Setup.exe
exit /b 0

:failed
echo The setup file was not made.
exit /b 1
