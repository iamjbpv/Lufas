// The AI's browser, shown in the workspace's Browser tab.
// In the Lufas window, the pages are real ones inside it: see desktop/browser.js. Opened with start.cmd, this
// starts one Chrome with no window and shows live pictures of it. The AI's browser tool connects to the same
// browser (see --cdp-endpoint in opencode.json), so the user and the AI share its pages.
// Only Node built-ins. The browser's control port listens on this PC only.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.LUFAS_BROWSER_PORT) || 5163;
const IN_WINDOW = process.env.LUFAS_BROWSER === 'window';
const PROFILE = path.join(process.env.LUFAS_DATA || path.dirname(__dirname), '.opencode-home', 'browser-profile'); // emptied at every start
const FRAME_GAP = 16; // ms before the next picture. They come only while the page changes
const USER_PAUSE = 3000; // ms after a click or key in which a page change counts as the user's
const ARTIFACT_PAGE = /^http:\/\/127\.0\.0\.1:5162\//;

let chrome = null;
let socket = null;
let problem = '';
let nextId = 0;
const waiting = new Map(); // message id -> { resolve, reject }
const tabs = new Map(); // target id -> { url, title, owner, quiet }. The owner is the chat the tab belongs to. Quiet: the AI uses it for itself, so it is not shown.
const UNKNOWN = '?'; // the owner while it is being looked up, so the tab does not flash in another chat
let findChat = async () => ({ id: '', asked: false }); // set by server.js: which chat's AI is opening this address, and did its user ask to see a page?
const viewers = new Map(); // open live views -> the chat each one shows
const still = new Set(); // views that show the real page, so they need no pictures
let current = ''; // the tab being shown
let session = ''; // its control session
let size = null; // its width and height in page pixels
let room = null; // the width and height of the Browser tab, so the page fills it
let dialog = null; // an open alert or question
let userActed = 0;
let aiMoves = 0; // rises when the AI opens a page the user asked for

/* Starting Chrome and staying connected */

function findChrome() {
  return [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .map(folder => path.join(folder, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    .find(file => fs.existsSync(file));
}

function launch() {
  const file = findChrome();
  if (!file) { problem = 'Google Chrome was not found on this PC.'; return; }
  try { fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  const child = spawn(file, [
    ...(process.env.BROWSER_WINDOW ? [] : ['--headless=new']),
    '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
    '--window-size=1296,815', // leaves about 1280x720 for the page
    '--disable-extensions', '--no-first-run', '--no-default-browser-check', 'about:blank',
  ], { stdio: 'ignore' });
  chrome = child;
  const gone = () => { if (chrome === child) chrome = null; };
  child.on('exit', gone);
  child.on('error', error => { problem = `Chrome did not start: ${error.message}`; gone(); });
}

async function connect() {
  let info = null;
  try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(2000) })).json(); } catch {}
  if (!info?.webSocketDebuggerUrl) {
    if (!chrome && !IN_WINDOW) { launch(); publish(); }
    setTimeout(connect, chrome ? 500 : 5000);
    return;
  }
  const ws = new WebSocket(info.webSocketDebuggerUrl);
  ws.onopen = () => {
    socket = ws;
    problem = '';
    send('Target.setDiscoverTargets', { discover: true }).catch(() => {});
    publish();
  };
  ws.onmessage = event => receive(JSON.parse(event.data));
  ws.onerror = () => {};
  ws.onclose = () => {
    socket = null;
    for (const { reject } of waiting.values()) reject(new Error('Chrome closed'));
    waiting.clear();
    tabs.clear();
    current = session = '';
    size = dialog = null;
    publish();
    setTimeout(connect, 1000);
  };
}

function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    if (!socket) return reject(new Error('Chrome is not ready'));
    const id = ++nextId;
    waiting.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
}
// For actions on the shown page where no answer is needed.
const act = (method, params) => { if (session) send(method, params, session).catch(() => {}); };

function receive({ id, result, error, method, params, sessionId }) {
  if (id) {
    const call = waiting.get(id);
    waiting.delete(id);
    if (error) call?.reject(new Error(error.message)); else call?.resolve(result);
    return;
  }
  if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') return noteTab(params.targetInfo);
  if (method === 'Target.targetDestroyed') {
    const gone = tabs.get(params.targetId);
    if (!tabs.delete(params.targetId)) return;
    // Next comes another page of the same chat, if it has one.
    const same = [...tabs].filter(([, t]) => t.owner === gone.owner).pop();
    if (params.targetId === current) show(same?.[0] || [...tabs.keys()].pop() || '');
    return publish();
  }
  if (!sessionId || sessionId !== session) return;
  if (method === 'Page.screencastFrame') {
    size = { w: params.metadata.deviceWidth, h: params.metadata.deviceHeight };
    for (const view of viewers.keys()) if (!still.has(view) && view.writableLength < 2e6) write(view, 'frame', params.data);
    // Chrome sends the next picture only after this answer.
    setTimeout(() => send('Page.screencastFrameAck', { sessionId: params.sessionId }, sessionId).catch(() => {}), FRAME_GAP);
  } else if (method === 'Page.javascriptDialogOpening') {
    dialog = { type: params.type, message: params.message.slice(0, 1000) };
    publish();
  } else if (method === 'Page.javascriptDialogClosed') {
    dialog = null;
    publish();
  }
}

/* Tabs */

function noteTab(info) {
  if (info.type !== 'page' || /^(devtools|chrome-extension):/.test(info.url)) return;
  const before = tabs.get(info.targetId);
  const byUser = Date.now() - userActed < USER_PAUSE;
  const moved = before?.url !== info.url;
  const real = moved && !byUser && /^https?:/.test(info.url);
  const opener = tabs.get(info.openerId)?.owner || '';
  // A new page the user did not open is the AI's own, until settle() knows better. The first page of all is the empty start page.
  const quiet = before ? before.quiet : !byUser && tabs.size > 0;
  const tab = { url: info.url, title: info.title, owner: before?.owner || opener || (real ? UNKNOWN : ''), quiet };
  tabs.set(info.targetId, tab);
  if (real) settle(info.targetId, info.url);
  // An AI's page comes forward once its chat is known: see settle().
  if (!before && !real && (!quiet || !current)) show(info.targetId);
  publish();
}

// Gives a page the AI opened to the chat of that AI.
async function settle(id, url) {
  const { id: owner, asked } = await findChat(url).catch(() => ({ id: '', asked: false }));
  const tab = tabs.get(id);
  if (!tab) return;
  // An empty page that the AI now uses was not opened by the user either.
  if (asked) tab.quiet = false;
  else if (owner && (!tab.owner || tab.owner === UNKNOWN)) tab.quiet = true;
  if (owner) tab.owner = owner;
  else if (tab.owner === UNKNOWN) tab.owner = '';
  // The AI checks its artifacts here too. Those already have their own tab in the workspace.
  if (owner && asked && !ARTIFACT_PAGE.test(url)) aiMoves++;
  // Do not take the picture away from someone who is looking at another chat.
  const watched = [...viewers.values()].filter(Boolean);
  if (!tab.quiet && (!watched.length || !tab.owner || watched.includes(tab.owner))) show(id);
  publish();
}

async function show(id) {
  if (id === current) return;
  if (session) send('Target.detachFromTarget', { sessionId: session }).catch(() => {});
  current = id;
  session = '';
  size = dialog = null;
  announce(); // before the new tab's first picture, because the view clears the old one
  if (!id) return;
  try {
    const { sessionId } = await send('Target.attachToTarget', { targetId: id, flatten: true });
    if (current !== id) return void send('Target.detachFromTarget', { sessionId }).catch(() => {});
    session = sessionId;
    act('Page.enable');
    act('Page.bringToFront');
    fit();
    film();
  } catch {}
}

/* Live view */

// Gives the shown page the size of the Browser tab. Pictures keep the size from when they were started, so start them again.
async function fit() {
  const on = session;
  if (!room || !on || IN_WINDOW) return; // in the window, the page already has the right size
  try { await send('Emulation.setDeviceMetricsOverride', { width: room.w, height: room.h, deviceScaleFactor: 1, mobile: false }, on); } catch { return; }
  for (const wait of [0, 300]) setTimeout(() => { if (session === on) film(); }, wait); // the second one is for a slow page
}

// Starting again makes Chrome send a picture even when the page is not changing.
function film() {
  act('Page.stopScreencast');
  if (viewers.size > still.size) act('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 2560, maxHeight: 2560 });
}

const write = (view, event, data) => view.write(`event: ${event}\ndata: ${data}\n\n`);

function state() {
  return {
    ready: Boolean(socket), problem, current, dialog, aiMoves,
    tabs: [...tabs].map(([id, { url, title, owner, quiet }]) => ({ id, url, title, owner, quiet })),
  };
}

function announce() {
  const data = JSON.stringify(state());
  for (const view of viewers.keys()) write(view, 'state', data);
}
// Several changes often come together, so send them as one.
let publishing = null;
function publish() {
  publishing ||= setTimeout(() => { publishing = null; announce(); }, 30);
}

function watch(res, chat = '', real = false) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
  viewers.set(res, chat);
  if (real) still.add(res);
  write(res, 'state', JSON.stringify(state()));
  film();
  res.on('close', () => { viewers.delete(res); still.delete(res); if (viewers.size === still.size) film(); });
}

/* What the user does in the tab */

async function newTab(url = 'about:blank', owner = '') {
  const { targetId } = await send('Target.createTarget', { url });
  const tab = tabs.get(targetId);
  if (!tab) return;
  if (owner) tab.owner = owner;
  tab.quiet = false;
  show(targetId);
  publish();
}
const CHAT = /^[\w-]{1,80}$/;
function webAddress(text) {
  try { const url = new URL(text); return /^https?:$/.test(url.protocol) ? url.href : ''; } catch { return ''; }
}
// Always leave one page open, because Chrome can quit with its last one.
async function closeTab(id) {
  if (tabs.size === 1) await newTab();
  await send('Target.closeTarget', { targetId: id });
}

async function dropTabs(owner) {
  const mine = [...tabs].filter(([, t]) => t.owner === owner);
  if (mine.length && mine.length === tabs.size) await newTab();
  for (const [id] of mine) await send('Target.closeTarget', { targetId: id });
}

const number = (value, low, high) => Math.min(high, Math.max(low, Number(value) || 0));
const BUTTONS = { left: 1, middle: 4 };

async function step(by) {
  const { currentIndex, entries } = await send('Page.getNavigationHistory', {}, session);
  const entry = entries[currentIndex + by];
  if (entry) act('Page.navigateToHistoryEntry', { entryId: entry.id });
}

function input(event) {
  const { kind } = event;
  if (kind === 'size') {
    const next = { w: Math.round(number(event.w, 320, 2560)), h: Math.round(number(event.h, 240, 2560)) };
    if (next.w === room?.w && next.h === room?.h) return;
    room = next;
    return fit();
  }
  const owner = CHAT.test(event.owner || '') ? event.owner : '';
  // A new chat got its real id, or was left without sending anything.
  if (kind === 'adopt' && owner && CHAT.test(event.to || '')) {
    for (const tab of tabs.values()) if (tab.owner === owner) tab.owner = event.to;
    for (const [view, chat] of viewers) if (chat === owner) viewers.set(view, event.to);
    return publish();
  }
  // The user wants to see what the AI has open.
  if (kind === 'reveal' && owner) {
    const mine = [...tabs].filter(([, tab]) => tab.owner === owner && tab.quiet);
    for (const [, tab] of mine) tab.quiet = false;
    if (mine.length) show(mine[mine.length - 1][0]);
    return publish();
  }
  if (kind === 'drop' && owner) {
    return void dropTabs(owner).catch(() => {});
  }
  // The user dragged a tab in front of another one, or to the end.
  if (kind === 'order' && tabs.has(event.id)) {
    const all = [...tabs].filter(([id]) => id !== event.id), at = all.findIndex(([id]) => id === event.next);
    all.splice(at < 0 ? all.length : at, 0, [event.id, tabs.get(event.id)]);
    tabs.clear();
    for (const [id, tab] of all) tabs.set(id, tab);
    return publish();
  }
  if (kind !== 'move' && kind !== 'wheel') userActed = Date.now();
  if (['down', 'up', 'move', 'wheel'].includes(kind)) {
    if (!size) return;
    // The page sends positions as a share of the picture, from 0 to 1.
    const at = { x: number(event.x, 0, 1) * size.w, y: number(event.y, 0, 1) * size.h, modifiers: number(event.mods, 0, 15) };
    if (kind === 'wheel') return act('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX: number(event.dx, -5000, 5000), deltaY: number(event.dy, -5000, 5000) });
    const button = Object.hasOwn(BUTTONS, event.button) ? event.button : 'none';
    return act('Input.dispatchMouseEvent', {
      type: { down: 'mousePressed', up: 'mouseReleased', move: 'mouseMoved' }[kind], ...at, button,
      buttons: kind === 'up' ? 0 : BUTTONS[button] || 0, clickCount: kind === 'move' ? 0 : number(event.count, 1, 3),
    });
  }
  if (kind === 'key') {
    const text = event.down && typeof event.text === 'string' ? event.text.slice(0, 4) : '';
    return act('Input.dispatchKeyEvent', {
      type: !event.down ? 'keyUp' : text ? 'keyDown' : 'rawKeyDown', ...(text && { text }),
      key: String(event.key), code: String(event.code), windowsVirtualKeyCode: number(event.keyCode, 0, 255), modifiers: number(event.mods, 0, 15),
    });
  }
  if (kind === 'paste') return act('Input.insertText', { text: String(event.text) });
  if (kind === 'reload') return act('Page.reload');
  if (kind === 'back' || kind === 'forward') return void (session && step(kind === 'back' ? -1 : 1).catch(() => {}));
  if (kind === 'dialog') return act('Page.handleJavaScriptDialog', { accept: Boolean(event.accept) });
  if (kind === 'tab' && tabs.has(event.id)) return void show(event.id);
  if (kind === 'new') return void newTab(webAddress(event.url) || undefined, owner).catch(() => {});
  if (kind === 'close' && tabs.has(event.id)) return void closeTab(event.id).catch(() => {});
  if (kind === 'go') {
    const url = webAddress(event.url);
    if (!url) return;
    if (session) {
      if (tabs.has(current)) Object.assign(tabs.get(current), owner && { owner }, { quiet: false });
      act('Page.navigate', { url });
    } else newTab(url, owner).catch(() => {});
  }
}

// Did this message ask to see a page? Anything else the AI looks up stays in the background.
const SITE = "(?:web ?sites?|web ?pages?|browser|url|links?|tabs?|videos?|you ?tube|google|reddit|facebook|instagram|tiktok|wikipedia|netflix|amazon|maps|localhost\\S*|(?:https?://|www\\.)\\S+|[\\w-]+\\.(?:com|org|net|io|dev|app|ai|co|jp|uk|gov|edu|tv|me)\\b)";
const ASKS = [
  /(?<!\b(?:is|are|be|it|they|stays?|still|not|when|what time)\s)\bopen\s+(?!(?:hours?|now|on|at|until|till|to|from|for|source|air|spaces?|world|today|tomorrow|late|early|daily|every|during|and|or|but)\b)\S/i,
  new RegExp(`\\b(?:show|see|watch|play|launch|visit|browse|go|navigate|take me|pull up|bring up|look at)\\b[^.!?\\n]{0,40}\\b${SITE}`, 'i'),
  /\b(?:use|with|in|on|from|through)\s+(?:the|your|my|ur|a)\s+(?:built.?in\s+)?browser\b(?!\s+(?:game|app|extension))/i,
];
const asksToSee = text => ASKS.some(pattern => pattern.test(text));

process.on('exit', () => chrome?.kill());

module.exports = { asksToSee, start: connect, state, watch, input, useChats: find => { findChat = find; } };
