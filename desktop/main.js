// Lufas in its own window. It starts the two programs Lufas is made of (the opencode engine and the
// page), shows the page, and stops them again when the window closes. start.cmd does the same without a window.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const browser = require('./browser.js');
const update = require('./update.js');
const { print } = require('./print.js');
const watching = require('./watch.js');
const useApps = require('./use-apps.js');
const { HOME, USER, NODE, prepare } = require('./folders.js');

const DATA = path.join(USER, '.opencode-home');
const PAGE = 'http://127.0.0.1:5161';
const ENGINE = 'http://127.0.0.1:5160';
const BROWSER_PORT = 5163; // also in opencode.json and workspace/browser.js
const ICON = path.join(HOME, 'assets', 'icon.ico');
const ID = 'lufas.desktop'; // ties the window and the shortcut together in the taskbar
const ENGINE_LOG = path.join(DATA, 'engine.log');
const PAGE_LOG = path.join(DATA, 'page.log');
const SIZE_FILE = path.join(DATA, 'window.json');

const wait = ms => new Promise(done => setTimeout(done, ms));
const answers = url => fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => r.ok, () => false);

let win = null;
let engine = null; // only what this window started
let page = null;
let closing = false;
let web = null; // the real browser of the Browser tab
let hasWeb = false;
let using = null; // the border around a Windows app that Lufas uses

const news = update.create({ log: path.join(DATA, 'update.log'), onReady: version => win?.webContents.send('update:ready', version) });

/* The two programs */

// The same settings as start.cmd, so an opencode the user already has is not touched.
function settings() {
  const env = {
    ...process.env,
    TINKERDECK_HOME: HOME.replace(/\\/g, '/'), // for opencode.json, which needs forward slashes
    LUFAS_DATA: USER,
    ARTIFACTS_DIR: path.join(USER, 'artifacts'),
    MODELS3D_DIR: path.join(USER, 'models3d'),
    FOLDERS_FILE: path.join(USER, 'workspace', 'folders.json'),
    LUFAS_CONFIG: path.join(USER, 'config', 'opencode', 'opencode.json'),
    XDG_CONFIG_HOME: path.join(USER, 'config'),
    XDG_DATA_HOME: path.join(DATA, 'data'),
    XDG_STATE_HOME: path.join(DATA, 'state'),
    XDG_CACHE_HOME: path.join(DATA, 'cache'),
    OPENCODE_DISABLE_AUTOUPDATE: '1',
    ...(hasWeb && { LUFAS_BROWSER: 'window' }), // the page then starts no Chrome of its own
  };
  delete env.SHELL; // from Git Bash. The AI writes PowerShell commands.
  // Last in the list, so Node.js is used when the PC has it. Otherwise the AI's apps run with the one inside Lufas.
  const list = Object.keys(env).find(name => name.toLowerCase() === 'path') || 'Path';
  if (app.isPackaged) env[list] = `${env[list] || ''};${path.join(HOME, 'node')}`;
  return env;
}

function run(exe, args, log, stdin) {
  const env = settings();
  if (exe === process.execPath) env.ELECTRON_RUN_AS_NODE = '1'; // server.js takes it out again
  const out = fs.openSync(log, 'w');
  const child = spawn(exe, args, { cwd: HOME, env, windowsHide: true, stdio: stdin ? ['ignore', out, out, 'ipc'] : ['ignore', out, out] });
  fs.closeSync(out);
  child.ended = false;
  child.on('error', error => { child.ended = true; child.problem = error; });
  child.on('exit', () => { child.ended = true; if (child === page) using.close(); if (!closing && win?.isVisible() && child.ready) stopped(); });
  return child;
}

async function until(url, child, log, name) {
  for (let i = 0; i < 120; i++) {
    if (await answers(url)) { if (child) child.ready = true; return; }
    if (child?.ended) break;
    await wait(500);
  }
  if (child?.problem?.code === 'ENOENT') throw new Error(name === 'page' ? 'Node.js was not found. Get it from nodejs.org, then open Lufas again.' : app.isPackaged ? 'A part of Lufas is missing. Run Lufas-Setup.exe again. Your chats stay.' : 'Lufas is not installed yet. Run install.cmd first.');
  throw new Error(`Lufas could not start its ${name}. The reason is in ${log}`);
}

async function startAll() {
  fs.mkdirSync(DATA, { recursive: true });
  prepare();
  try { require(path.join(HOME, 'workspace', 'strata.js')).addToMenu(settings().LUFAS_CONFIG); } catch (error) { console.error(error); } // the other models still work
  // When Lufas already runs, for example from start.cmd, this window only shows it.
  const [hasEngine, hasPage] = await Promise.all([answers(`${ENGINE}/session`), answers(`${PAGE}/`)]);
  if (!hasEngine) {
    engine = run(path.join(HOME, 'opencode-app', 'node_modules', 'opencode-windows-x64', 'bin', 'opencode.exe'), ['serve', '--port', new URL(ENGINE).port], ENGINE_LOG);
  }
  if (!hasPage) {
    const own = page = run(NODE, [path.join(HOME, 'workspace', 'server.js')], PAGE_LOG, true);
    // The page asks for a PDF: see workspace/pdf.js.
    own.on('message', async ask => {
      if (ask && 'apps' in ask) { if (page === own && !closing) using.show(ask.apps); return; }
      if (ask?.watch) { // a video for the AI: see workspace/video.js
        const error = await watching.watch(ask).then(() => '', problem => problem.message);
        if (error && own.connected) own.send({ watch: ask.watch, error });
        return;
      }
      if (!ask?.pdf) return;
      const error = await print(ask).then(() => '', problem => problem.message);
      if (own.connected) own.send({ pdf: ask.pdf, error });
    });
  }
  await Promise.all([until(`${ENGINE}/session`, engine, ENGINE_LOG, 'engine'), until(`${PAGE}/`, page, PAGE_LOG, 'page')]);
}

const ended = async (child, ms) => { for (let t = 0; child && !child.ended && t < ms; t += 100) await wait(100); };

async function stopAll() {
  using.close();
  watching.closeAll();
  // The page stops its own programs first: the AI's browser, and Qwen 4 if it is loaded.
  if (page && !page.ended) { try { page.disconnect(); } catch {} }
  if (engine && !engine.ended) spawn('taskkill', ['/PID', String(engine.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => engine.kill());
  await Promise.all([ended(page, 25000), ended(engine, 5000)]);
  if (page && !page.ended) page.kill();
  engine = page = null;
}

async function chatWorking() {
  try {
    for (const folder of JSON.parse(fs.readFileSync(path.join(USER, 'workspace', 'folders.json'), 'utf8'))) {
      const res = await fetch(`${ENGINE}/session/status?directory=${encodeURIComponent(folder)}`, { signal: AbortSignal.timeout(3000) });
      if (Object.values(await res.json()).some(s => s.type !== 'idle')) return true;
    }
  } catch {}
  return false;
}

/* The window */

const savedSize = () => { try { return JSON.parse(fs.readFileSync(SIZE_FILE, 'utf8')); } catch { return {}; } };
const saveSize = () => { try { fs.writeFileSync(SIZE_FILE, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch {} };
const ours = url => { try { return new URL(url).origin === PAGE; } catch { return false; } };
const outside = url => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); };

async function open() {
  const { width = 1440, height = 900, maximized = true } = savedSize();
  win = new BrowserWindow({
    width, height, minWidth: 900, minHeight: 600, show: false, title: 'Lufas', icon: ICON, backgroundColor: '#0e0e16', autoHideMenuBar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, spellcheck: false, preload: path.join(__dirname, 'preload.js') },
  });
  win.once('ready-to-show', () => { if (maximized) win.maximize(); win.show(); });
  win.on('close', onClose);
  win.on('closed', () => { win = null; using.close(); });

  // Only Lufas opens in this window. Other sites open in the user's own browser.
  win.webContents.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event, url) => { if (!ours(url)) { event.preventDefault(); outside(url); } });
  win.webContents.session.setPermissionRequestHandler((contents, permission, answer, details) => {
    answer(ours(details.requestingUrl) && ['clipboard-sanitized-write', 'fullscreen'].includes(permission));
  });
  win.webContents.on('did-start-navigation', details => { if (details.isMainFrame && !details.isSameDocument) web.place(null); });
  hasWeb = !await answers(`${PAGE}/`) && await web.start(win); // when Lufas already runs, it has a Chrome
  await show();
}

// Only the page of Lufas may move the browser, not an artifact or app inside it.
const fromPage = event => Boolean(win) && event.senderFrame === win.webContents.mainFrame && ours(event.senderFrame.url);
ipcMain.handle('browser:ready', event => fromPage(event) && hasWeb);
ipcMain.handle('browser:picture', (event, id) => fromPage(event) && hasWeb ? web.picture(String(id)) : '');
ipcMain.on('browser:place', (event, where) => {
  if (!fromPage(event) || !hasWeb) return;
  const zoom = win.webContents.getZoomFactor();
  const [x, y, width, height] = [where?.x, where?.y, where?.width, where?.height].map(n => Math.round(Number(n) * zoom));
  web.place(where && width > 0 && height > 0 && x >= 0 && y >= 0 ? { id: String(where.id), x, y, width, height } : null);
});

ipcMain.handle('update:ready', event => fromPage(event) ? news.ready() : '');
ipcMain.on('update:install', event => { if (fromPage(event)) installUpdate(); });

async function show() {
  await win.loadFile(path.join(__dirname, 'starting.html'));
  try {
    await startAll();
    if (win) await win.loadURL(`${PAGE}/`);
  } catch (error) {
    if (closing || !win) return;
    const { response } = await dialog.showMessageBox(win, { type: 'error', title: 'Lufas', message: 'Lufas did not start', detail: error.message, buttons: ['Try again', 'Close'], cancelId: 1 });
    await stopAll();
    if (response === 0) return show();
    closing = true;
    app.quit();
  }
}

async function restart() {
  if (!page || !engine) { win.webContents.reloadIgnoringCache(); return; } // it belongs to another program
  if (await chatWorking() && !await sure('Restart anyway')) return;
  closing = true;
  await win.loadFile(path.join(__dirname, 'starting.html'));
  await stopAll();
  closing = false;
  await show();
}

async function installUpdate() {
  if (closing || asking || !news.ready()) return;
  asking = true;
  const stay = engine && await chatWorking() && !await sure('Update anyway');
  asking = false;
  if (stay || closing) return;
  closing = true;
  saveSize();
  win.hide();
  await stopAll(); // the setup file cannot replace programs that still run
  news.install();
}

async function stopped() {
  closing = true;
  const { response } = await dialog.showMessageBox(win, { type: 'warning', title: 'Lufas', message: 'A part of Lufas stopped', detail: `Your chats are saved. The reason may be in ${ENGINE_LOG} or ${PAGE_LOG}`, buttons: ['Start it again', 'Close Lufas'], cancelId: 1 });
  await stopAll();
  closing = false;
  if (response === 0) return show();
  closing = true;
  app.quit();
}

async function sure(yes) {
  const { response } = await dialog.showMessageBox(win, { type: 'question', title: 'Lufas', message: 'The AI is still working', detail: 'If you go on, it stops in the middle of its answer.', buttons: ['Keep it open', yes], defaultId: 0, cancelId: 0 });
  return response === 1;
}

let asking = false;
async function onClose(event) {
  if (closing) return;
  event.preventDefault();
  if (asking) return;
  asking = true;
  const stay = engine && await chatWorking() && !await sure('Close anyway');
  asking = false;
  if (stay) return;
  closing = true;
  saveSize();
  win.hide(); // the programs need a few seconds to stop
  await stopAll();
  app.quit();
}

const menu = () => Menu.buildFromTemplate([
  { label: 'Lufas', submenu: [{ label: 'Restart Lufas', click: restart }, { label: 'Check for updates', click: () => news.ask(win) }, { type: 'separator' }, { role: 'quit', label: 'Close' }] },
  { role: 'editMenu', label: 'Edit' },
  { label: 'View', submenu: [
    { label: 'Reload', accelerator: 'F5', click: () => win.webContents.reloadIgnoringCache() },
    { label: 'Reload', accelerator: 'Ctrl+F5', visible: false, click: () => win.webContents.reloadIgnoringCache() },
    { role: 'zoomIn', label: 'Bigger' }, { role: 'zoomOut', label: 'Smaller' }, { role: 'resetZoom', label: 'Normal size' },
    { role: 'togglefullscreen', label: 'Full screen' }, { role: 'toggleDevTools', label: 'Developer tools' },
  ] },
]);

function makeShortcut() {
  const file = path.join(app.getPath('desktop'), 'Lufas.lnk');
  const made = shell.writeShortcutLink(file, { target: process.execPath, args: `"${__dirname}"`, cwd: HOME, icon: ICON, iconIndex: 0, description: 'Lufas', appUserModelId: ID });
  console.log(made ? `Shortcut: ${file}` : 'The shortcut could not be made.');
  app.exit(made ? 0 : 1);
}

/* Start */

app.setAppUserModelId(ID);
app.setPath('userData', path.join(DATA, 'desktop'));
// Chromium picks a free port. Only browser.js uses it: see there.
app.commandLine.appendSwitch('remote-debugging-port', '0');
app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1');
// The debugging port alone makes navigator.webdriver true, which some sites block.
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
if (process.argv.includes('--make-shortcut')) app.whenReady().then(makeShortcut);
else if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
  app.on('window-all-closed', async () => {
    if (!closing) { closing = true; await stopAll(); } // the page closed itself, so onClose did not run
    app.quit();
  });
  web = browser.create({
    port: BROWSER_PORT, partition: 'lufas-browser', blockedPorts: [PAGE, ENGINE].map(url => Number(new URL(url).port)),
    onUser: () => win?.webContents.send('browser:user'),
  });
  using = useApps.create({ answer: what => { if (page && !page.ended && page.connected) page.send({ apps: what }); } });
  app.whenReady().then(() => { Menu.setApplicationMenu(menu()); news.start(); return open(); }); // the updates first, so they can repair a version that does not open
}
