@echo off
rem Runs JavaScript programs with the Node.js inside Lufas, for PCs without their own Node.js.
setlocal
set "ELECTRON_RUN_AS_NODE=1"
for %%i in ("%~dp0..\..\..\Lufas.exe") do "%%~fi" %*
