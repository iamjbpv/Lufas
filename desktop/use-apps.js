// Shows around a Windows app that Lufas is using it: a coloured border, and a bar with Pause and Stop. Both are windows
// of their own that lie directly on the app, and not on top of everything: what covers the app covers them too. So the
// border marks the app wherever it can be seen, also behind other windows. The border lets every click through. workspace/use-apps.js says where the app is,
// and gets the answers: 'pause', 'resume', 'stop', 'mouse' when the user moves the mouse over the app, and 'shown' when the
// border is on the screen. Lufas does nothing in the app before that.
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
  let state = null; // { window, name, state, why, front, top, over, spot, x, y, width, height } in real pixels. spot: the part in use
  let box = null; // the app, in the units of Electron
  const loaded = new WeakSet(); // the windows whose page is drawn. Shown before that, a see-through window stays empty for good
  const painted = new WeakSet(); // the windows that said that they drew the state while they were on the screen
  let timer = null, since = 0, mouse = null, escape = false, told = false, came = false; // came: the mouse came from outside. An app that opens under the mouse does not pause

  const make = kind => {
    const win = new BrowserWindow({
      show: false, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true, hasShadow: false, title: 'Lufas',
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'use-apps-preload.js'), backgroundThrottling: false },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.once('ready-to-show', () => { loaded.add(win); if (state) show(state); });
    if (kind === 'border') win.setIgnoreMouseEvents(true);
    win.loadFile(PAGE, { hash: kind });
    return win;
  };
  const alive = win => Boolean(win) && !win.isDestroyed();
  const real = r => screen.screenToDipRect(null, { x: r.x, y: r.y, width: r.width, height: r.height });
  // The part in use, seen from the corner of the border window.
  function forPage() {
    const spot = state.spot && real(state.spot);
    return { ...state, spot: spot && { x: spot.x - box.x + EDGE, y: spot.y - box.y + EDGE, width: spot.width, height: spot.height } };
  }
  function ready() {
    if (told || !state || ![border, bar].every(win => alive(win) && win.isVisible() && painted.has(win))) return;
    told = true;
    answer('shown');
  }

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
    const over = state.over && at.x >= box.x && at.x < box.x + box.width && at.y >= box.y && at.y < box.y + box.height;
    mouse = over ? at : null;
    if (!over) came = true;
    if (over && came && before && state.state === 'working' && Date.now() - since > CALM && Math.hypot(at.x - before.x, at.y - before.y) > MOVED) answer('mouse');
  }
  // Esc only belongs to Lufas while the app is in front. Behind it, Esc is for the work of the user.
  function useEscape(on) {
    if (on === escape) return;
    if (on) escape = globalShortcut.register('Escape', () => answer('stop')); else { globalShortcut.unregister('Escape'); escape = false; }
  }

  function show(next) {
    if (!next) return hide();
    if (!state || state.state !== 'working') since = next.state === 'working' ? Date.now() : since;
    if (next.front && !state?.front || next.state === 'working' && state?.state !== 'working') came = false;
    state = next;
    box = real(next);
    if (!alive(border)) border = make('border');
    if (!alive(bar)) bar = make('bar');
    border.setBounds({ x: box.x - EDGE, y: box.y - EDGE, width: box.width + 2 * EDGE, height: box.height + 2 * EDGE });
    bar.setBounds(barPlace());
    for (const win of [border, bar]) {
      if (!loaded.has(win)) continue; // ready-to-show comes back here
      if (!win.isVisible()) win.showInactive();
      win.webContents.send('apps:state', forPage());
      // With the app on top, each of these two sometimes does nothing, and the border stays below it. Together they work.
      if (state.top) win.moveTop();
      try { win.moveAbove(`window:${state.window}:0`); } catch {} // closed in the meantime
    }
    ready();
    useEscape(state.state !== 'paused' && state.front); // while it is paused, the app and Esc are the user's
    timer ||= setInterval(watchMouse, 150);
  }
  function hide() {
    clearInterval(timer);
    timer = mouse = state = null;
    told = came = false;
    useEscape(false);
    for (const win of [border, bar]) if (alive(win)) { win.hide(); painted.delete(win); }
  }
  function close() {
    hide();
    for (const win of [border, bar]) if (alive(win)) win.destroy();
    border = bar = null;
  }

  ipcMain.on('apps:answer', (event, what) => {
    const from = [border, bar].find(win => alive(win) && win.webContents === event.sender);
    if (what === 'painted' && from?.isVisible()) { painted.add(from); ready(); }
    if (alive(bar) && event.sender === bar.webContents && ['pause', 'resume', 'stop'].includes(what)) answer(what);
  });
  return { show, close };
}

module.exports = { create };
