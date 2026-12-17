@echo off
rem Starts Lufas in your own browser. The Lufas icon on the desktop opens it in its own window instead.
rem No arguments: opens the page. With arguments: passes them to opencode.
rem Uses its own opencode. Settings are in config, and chats are in .opencode-home,
rem so an opencode you already have is not touched.
setlocal
title Lufas
rem Some sites refuse a browser with no window. To give the AI's browser a normal
rem window again, remove "rem" from the next line and restart.
rem set "BROWSER_WINDOW=1"
cd /d "%~dp0"
rem config\opencode\opencode.json uses this path. It needs forward slashes.
set "TINKERDECK_HOME=%~dp0"
set "TINKERDECK_HOME=%TINKERDECK_HOME:~0,-1%"
set "TINKERDECK_HOME=%TINKERDECK_HOME:\=/%"
set "XDG_CONFIG_HOME=%~dp0config"
set "XDG_DATA_HOME=%~dp0.opencode-home\data"
set "XDG_STATE_HOME=%~dp0.opencode-home\state"
set "XDG_CACHE_HOME=%~dp0.opencode-home\cache"
set "OPENCODE_DISABLE_AUTOUPDATE=1"
set "APP=%~dp0opencode-app\node_modules\opencode-windows-x64\bin\opencode.exe"
if not exist "%APP%" (
    echo Lufas is not installed yet. Run install.cmd first.
    pause
    exit /b 1
)
if not "%~1"=="" (
    "%APP%" %*
    exit /b
)

set "PAGE=http://127.0.0.1:5161/"
set "HAVE_PAGE="
set "HAVE_CHAT="
curl.exe -s -o nul --max-time 3 http://127.0.0.1:5161/ && set "HAVE_PAGE=1"
curl.exe -s -o nul --max-time 3 http://127.0.0.1:5160/ && set "HAVE_CHAT=1"

if defined HAVE_PAGE if defined HAVE_CHAT (
    start "" "%PAGE%"
    exit /b
)

curl.exe -s -o nul --max-time 3 http://127.0.0.1:11434/ || echo Ollama is closed. Lufas starts it when a chat needs it.
echo Keep this window open while you use the workspace. Close it to stop.
start "" /b cmd /c "ping -n 5 127.0.0.1 >nul & start "" "%PAGE%""
if defined HAVE_CHAT (
    node "%~dp0workspace\server.js"
    exit /b
)
rem Puts the models that Strata has in the menu.
node "%~dp0workspace\strata.js"
if not defined HAVE_PAGE start "" /b node "%~dp0workspace\server.js"
"%APP%" serve --port 5160
