// The AI's browser, shown in the workspace's Browser tab.
// In the Lufas window, the pages are real ones inside it: see desktop/browser.js. Opened with start.cmd, this
// starts one Chrome with no window and shows live pictures of it. The AI's browser tool connects to the same
// browser (see --cdp-endpoint in opencode.json), so the user and the AI share its pages.
// Only Node built-ins. The browser's control port listens on this PC only.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const human = require('./human-check.js');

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
const using = new Map(); // chat -> { running, url, until }: the AI of this chat works in the browser
const checks = new Map(); // target id -> a "prove you're human" check that waits for the user
const skipped = new Map(); // "chat site" -> 'skipped' by the user, or 'blocked' by the website, until the AI ends its turn
const prints = new Set(); // separate stores for pages that nobody sees: those that become a PDF or watch a video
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
    checks.clear();
    prints.clear();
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
    checks.delete(params.targetId);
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
  if (prints.has(info.browserContextId)) return;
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
    tabs: [...tabs].map(([id, { url, title, owner, quiet }]) => ({ id, url, title, owner, quiet, ai: !checks.has(id) && aiTab(owner) === id, check: shownCheck(id) })),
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

/* What the AI does */

const AI_REST = 15000; // ms after its last step in which the page still counts as used by the AI
// The page that the AI of this chat has in front. Its address comes from the answer of its last step.
function pageOf(chat, url) {
  const mine = [...tabs].filter(([, t]) => t.owner === chat);
  return (mine.filter(([, t]) => t.url === url).pop() || mine.pop())?.[0] || '';
}
function aiTab(chat) {
  const now = using.get(chat);
  return now && (now.running || Date.now() < now.until) ? pageOf(chat, now.url) : '';
}
// A step of the AI in the browser began or ended.
function aiStep(chat, running, url) {
  const before = using.get(chat);
  using.set(chat, { running, url: url || before?.url || '', until: Date.now() + AI_REST });
  if (!running) setTimeout(publish, AI_REST + 50);
  publish();
}
// The AI ended its turn, or the user stopped it.
function aiEnded(chat) {
  for (const key of skipped.keys()) if (key.startsWith(`${chat} `)) skipped.delete(key);
  for (const [id, check] of checks) if (check.chat === chat && check.state !== 'late') endCheck(id);
  if (using.delete(chat)) publish();
}

/* A website that first wants to know if a person is there. Only the user answers that. */

const CHECK_WAIT = Number(process.env.LUFAS_CHECK_WAIT) || 5 * 60000; // ms that the AI waits for the user
const pause = ms => new Promise(done => setTimeout(done, ms));
const shownCheck = id => { const c = checks.get(id); return c && ['waiting', 'late'].includes(c.state) ? { site: c.site, chats: c.chats, still: c.still } : undefined; };

async function lookAt(id) {
  const { sessionId } = await send('Target.attachToTarget', { targetId: id, flatten: true });
  try {
    const { result } = await Promise.race([send('Runtime.evaluate', { expression: human.LOOK, returnByValue: true }, sessionId), pause(5000).then(() => ({}))]);
    return result?.value || { found: false };
  } finally { send('Target.detachFromTarget', { sessionId }).catch(() => {}); }
}
// While the page is loading, it cannot be read. Then this does not know.
const look = id => lookAt(id).catch(() => null);

function endCheck(id) {
  const check = checks.get(id), tab = tabs.get(id);
  checks.delete(id);
  if (tab && check?.quiet) tab.quiet = true;
  publish();
}

// There is nothing to wait for. Trying again only makes such a block last longer.
function refused(chat, site, id) {
  skipped.set(`${chat} ${site}`, 'blocked');
  if (checks.has(id)) endCheck(id);
  return { state: 'blocked', site };
}
// Before a step that opens a website: did it refuse already, or did the user skip it?
function mayOpen(chat, urls) {
  for (const url of urls) {
    if (human.isLocal(url)) continue;
    const site = human.siteOf(url), state = skipped.get(`${chat} ${site}`);
    if (state) return { state, site };
  }
  return { state: 'none' };
}

// After each step in the browser. chats: the chat of the AI, and for a helper also the chat that asked it.
async function findCheck(chat, chats, url) {
  const none = { state: 'none' }, id = socket && pageOf(chat, url), at = tabs.get(id)?.url;
  if (!id || human.isLocal(at)) return none;
  let seen = await look(id);
  if (!seen || (!seen.found && seen.thin)) { await pause(1500); seen = await look(id); }
  for (let i = 0; seen?.soft && i < (seen.auto ? 9 : 6); i++) { await pause(1000); seen = await look(id) || seen; }
  if ((seen?.blocked || seen?.auto) && tabs.has(id)) return refused(chat, human.siteOf(at), id);
  if (!seen?.found || !tabs.has(id)) { if (checks.has(id)) endCheck(id); return none; }
  const site = human.siteOf(at);
  const before = skipped.get(`${chat} ${site}`);
  if (before) return { state: before, site };
  for (const [old, check] of checks) if (check.chat === chat) endCheck(old);
  const tab = tabs.get(id);
  checks.set(id, { chat, chats, site, state: 'waiting', since: Date.now(), heard: Date.now(), quiet: tab.quiet, still: false });
  tab.quiet = false;
  publish();
  return { state: 'waiting', site, id };
}
// The AI's step asks each second if the user is done.
async function waitCheck(id) {
  const check = checks.get(id);
  if (!check) return { state: 'none' };
  check.heard = Date.now();
  const { site } = check;
  // A check can turn into a refusal while the user tries it.
  if (check.state === 'waiting' && Date.now() - (check.looked || 0) > 3000) {
    check.looked = Date.now();
    if ((await look(id))?.blocked) return refused(check.chat, site, id);
  }
  if (check.state === 'waiting' && Date.now() - check.since > CHECK_WAIT) {
    const seen = await look(id);
    if (seen && !seen.found) check.state = 'passed';
    else if (check.chats.length > 1) { endCheck(id); return { state: 'late', site }; } // a helper goes on alone
    else { check.state = 'late'; publish(); }
  }
  if (['passed', 'skipped'].includes(check.state)) {
    if (check.state === 'passed') check.quiet = false;
    endCheck(id);
  }
  return { state: check.state, site, id };
}
// The user pressed Continue or Skip. message: the AI no longer waits, so it needs a message.
async function answerCheck(id, pass) {
  const check = checks.get(id);
  if (!check) return {};
  const message = check.state === 'late';
  if (pass) {
    const seen = await look(id);
    if (seen?.blocked && check.state === 'late') { refused(check.chat, check.site, id); return { blocked: true, site: check.site }; }
    if (!seen || seen.found || seen.blocked) { check.still = true; publish(); return { still: true }; }
  } else skipped.set(`${check.chat} ${check.site}`, 'skipped');
  if (message) { if (pass) check.quiet = false; endCheck(id); } else { check.state = pass ? 'passed' : 'skipped'; publish(); }
  return { site: check.site, message: message && pass };
}
// The step was stopped, or the engine is gone.
setInterval(() => { for (const [id, check] of checks) if (check.state !== 'late' && Date.now() - check.heard > 20000) endCheck(id); }, 5000).unref();

/* A page as PDF, in a store of its own, so it is not among the pages of the Browser tab. Not for the Lufas window: see pdf.js */

async function printPage(url, { width, ready, options }) {
  if (!socket) throw new Error(problem || 'The browser is not ready yet. Try again in a moment.');
  const { browserContextId } = await send('Target.createBrowserContext', { disposeOnDetach: true });
  prints.add(browserContextId);
  try {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);
    await send('Page.navigate', { url }, sessionId);
    let layout;
    for (let i = 0; !layout && i < 100; i++) {
      await pause(200);
      const { result } = await send('Runtime.evaluate', { expression: ready, awaitPromise: true, returnByValue: true }, sessionId).catch(() => ({}));
      layout = result?.value;
    }
    if (!layout) throw new Error('The page did not load.');
    const { data } = await send('Page.printToPDF', options(layout), sessionId);
    return Buffer.from(data, 'base64');
  } finally {
    send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
    setTimeout(() => prints.delete(browserContextId), 5000);
  }
}

// A page that works by itself, such as the one that watches a video. Gives a function that closes it.
async function hiddenPage(url) {
  if (!socket) throw new Error(problem || 'The browser is not ready yet. Try again in a moment.');
  const { browserContextId } = await send('Target.createBrowserContext', { disposeOnDetach: true });
  prints.add(browserContextId);
  const close = () => {
    send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
    setTimeout(() => prints.delete(browserContextId), 5000);
  };
  try { await send('Target.createTarget', { url, browserContextId }); } catch (error) { close(); throw error; }
  return close;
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

module.exports = { IN_WINDOW, aiStep, aiEnded, mayOpen, findCheck, waitCheck, answerCheck, printPage, hiddenPage, asksToSee, start: connect, state, watch, input, useChats: find => { findChat = find; } };
