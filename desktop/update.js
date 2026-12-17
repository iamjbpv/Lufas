// Gets new versions of Lufas from its GitHub releases. A release needs three files from dist: Lufas-Setup.exe,
// Lufas-Setup.exe.blockmap and latest.yml. Only Lufas from the setup file updates itself.
const fs = require('fs');
const { app, dialog } = require('electron');

const FIRST = 15000; // after Lufas opened, so it does not slow the start down
const EVERY = 4 * 60 * 60 * 1000;

// onReady(version) is called when a new version is downloaded and checked.
function create({ log, onReady }) {
  let updater = null;
  let asked = null; // the window to answer in, when the user pressed Check for updates
  let busy = false;
  let ready = '';

  const note = text => { try { fs.appendFileSync(log, `${new Date().toISOString()} ${text}\n`); } catch {} };
  const say = (win, message, detail, type = 'info') => { if (win && !win.isDestroyed()) dialog.showMessageBox(win, { type, title: 'Lufas', message, detail, buttons: ['OK'] }); };
  function answer(message, detail, type) { const win = asked; asked = null; say(win, message, detail, type); }

  function start() {
    if (!app.isPackaged || updater) return;
    try { fs.rmSync(log, { force: true }); } catch {}
    updater = require('electron-updater').autoUpdater;
    updater.logger = { info: note, warn: note, error: note, debug: () => {} };
    updater.allowPrerelease = true; // the betas are marked as pre-releases on GitHub
    updater.disableWebInstaller = true;
    updater.autoInstallOnAppQuit = true; // who never presses Restart gets it when Lufas closes
    updater.requestHeaders = { 'x-user-staging-id': 'none' }; // otherwise it sends a number that is different for each PC
    updater.on('update-not-available', () => { busy = false; answer('Lufas is up to date', `You have version ${app.getVersion()}.`); });
    updater.on('update-available', info => answer(`Lufas ${info.version} is downloading`, 'You can go on working. Lufas tells you when it is ready.'));
    updater.on('update-downloaded', info => { busy = false; ready = info.version; onReady(ready); });
    updater.on('error', () => { busy = false; answer('Could not check for updates', `Lufas still works. Check the internet connection and try again later. The reason is in ${log}`, 'warning'); });
    setTimeout(check, FIRST);
    setInterval(check, EVERY);
  }

  function check() {
    if (!updater || busy || ready) return;
    busy = true;
    updater.checkForUpdates().then(found => found?.downloadPromise).catch(() => { busy = false; }); // the error event above tells the user
  }

  // From the menu.
  function ask(win) {
    if (!app.isPackaged) return say(win, 'This Lufas runs from its source folder', 'It does not update itself. Get the new files with git pull.');
    if (ready) return say(win, `Lufas ${ready} is ready`, 'Press Restart at the bottom of the chat list. It also installs when you close Lufas.');
    if (busy) return say(win, 'Lufas is already looking for a new version', 'If there is one, Lufas tells you when it is ready.');
    asked = win;
    check();
  }

  // Everything else must be stopped before this. The setup file replaces the program and opens Lufas again.
  function install() {
    updater.quitAndInstall(false, true);
    setTimeout(() => { app.relaunch(); app.exit(); }, 15000); // only when the setup file could not start
  }

  return { start, ask, install, ready: () => ready };
}

module.exports = { create };
