// Shows around a Windows app that Lufas is using it: a coloured border, and a bar with Pause and Stop. Both are windows
// of their own that lie over the app. The border lets every click through. workspace/use-apps.js says where the app is,
// and gets the answers: 'pause', 'resume', 'stop', and 'mouse' when the user moves the mouse over the app.
const path = require('path');
const { BrowserWindow, globalShortcut, ipcMain, screen } = require('electron');

const PAGE = path.join(__dirname, 'use-apps.html');
const EDGE = 12; // room for the glow around the app
const BAR = { width: 560, height: 60, gap: 18 };
const MOVED = 8; // pixels, so a mouse that only shakes does not pause
const CALM = 1500; // ms. Right after Allow the mouse is still moving

// answer(what): tells the page of Lufas what the user did.
function create({ answer }) {
  let border = null, bar = null;
  let state = null; // { name, state, why, x, y, width, height } in real pixels
  let box = null; // the app, in the units of Electron
  let timer = null, since = 0, mouse = null, escape = false;

  const make = kind => {
    const win = new BrowserWindow({
      show: false, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, title: 'Lufas',
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'use-apps-preload.js') },
    });
    win.setAlwaysOnTop(true, 'floating');
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.on('did-finish-load', () => { if (state && !win.isDestroyed()) win.webContents.send('apps:state', state); });
    if (kind === 'border') win.setIgnoreMouseEvents(true);
    win.loadFile(PAGE, { hash: kind });
    return win;
  };
  const alive = win => Boolean(win) && !win.isDestroyed();

  // Above the app, or below it, or inside its lower edge when it fills the screen.
  function barPlace() {
    const area = screen.getDisplayMatching(box).workArea, width = Math.min(BAR.width, area.width);
    const x = Math.round(Math.max(area.x, Math.min(area.x + area.width - width, box.x + (box.width - width) / 2)));
    const above = box.y - BAR.height - BAR.gap, below = box.y + box.height + BAR.gap;
    const y = above >= area.y ? above : below + BAR.height <= area.y + area.height ? below : Math.min(area.y + area.height, box.y + box.height) - BAR.height - 40;
    return { x, y: Math.round(y), width, height: BAR.height };
  }

  function watchMouse() {
    const at = screen.getCursorScreenPoint(), before = mouse;
    const over = at.x >= box.x && at.x < box.x + box.width && at.y >= box.y && at.y < box.y + box.height;
    mouse = over ? at : null;
    if (over && before && state.state === 'working' && Date.now() - since > CALM && Math.hypot(at.x - before.x, at.y - before.y) > MOVED) answer('mouse');
  }
  // Esc stops from everywhere, but it only belongs to Lufas while an app is in use.
  function useEscape(on) {
    if (on === escape) return;
    if (on) escape = globalShortcut.register('Escape', () => answer('stop')); else { globalShortcut.unregister('Escape'); escape = false; }
  }

  function show(next) {
    if (!next) return hide();
    if (!state || state.state !== 'working') since = next.state === 'working' ? Date.now() : since;
    state = next;
    box = screen.screenToDipRect(null, { x: next.x, y: next.y, width: next.width, height: next.height });
    if (!alive(border)) border = make('border');
    if (!alive(bar)) bar = make('bar');
    border.setBounds({ x: box.x - EDGE, y: box.y - EDGE, width: box.width + 2 * EDGE, height: box.height + 2 * EDGE });
    bar.setBounds(barPlace());
    for (const win of [border, bar]) {
      if (!win.webContents.isLoading()) win.webContents.send('apps:state', state);
      if (!win.isVisible()) win.showInactive();
    }
    useEscape(state.state !== 'paused'); // while it is paused, the app and Esc are the user's
    timer ||= setInterval(watchMouse, 150);
  }
  function hide() {
    clearInterval(timer);
    timer = mouse = state = null;
    useEscape(false);
    for (const win of [border, bar]) if (alive(win)) win.hide();
  }
  function close() {
    hide();
    for (const win of [border, bar]) if (alive(win)) win.destroy();
    border = bar = null;
  }

  ipcMain.on('apps:answer', (event, what) => {
    if (alive(bar) && event.sender === bar.webContents && ['pause', 'resume', 'stop'].includes(what)) answer(what);
  });
  return { show, close };
}

module.exports = { create };
