// Three-column workspace: sessions | chat | app browser.
// Serves the page and a small local API on http://127.0.0.1:5161.
// Only Node built-ins. Listens on this PC only.
delete process.env.ELECTRON_RUN_AS_NODE; // from the installed Lufas. Programs started from here must not get it.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const artifacts = require('./artifacts.js');
const browser = require('./browser.js');
const pdf = require('./pdf.js');
const files = require('./files.js');
const models3d = require('./models3d.js');
const strata = require('./strata.js');
const userApps = require('./apps.js');
const chatModels = require('./chatmodels.js');
const online = require('./online.js');
const helperChats = require('./helpers.js');
const undoStore = require('./undo-store.js');
const notesStore = require('./notes-store.js');
const changes = require('./changes.js');
const useApps = require('./use-apps.js');
const hearing = require('./hearing.js');
const video = require('./video.js');
const videoMaker = require('./video-maker.js');
const musicMaker = require('./music-maker.js');
const references = require('./references.js');

const PORT = Number(process.env.PORT) || 5161;
const ARTIFACT_PORT = Number(process.env.ARTIFACT_PORT) || 5162; // a separate address, so artifacts stay apart from this page
const OPENCODE = process.env.OPENCODE_URL || 'http://127.0.0.1:5160';
const OLLAMA = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
// New projects go here, apart from Lufas's own code. Before the new name, the folder was called TinkerDeck.
const HOME_FOLDER = [path.join(os.homedir(), 'TinkerDeck')].find(old => fs.existsSync(old)) || path.join(os.homedir(), 'Lufas');
const FOLDERS_FILE = process.env.FOLDERS_FILE || path.join(__dirname, 'folders.json');
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
// Ports that count as "an app you are building".
const COMMON_PORTS = new Set([3000, 3001, 4173, 5000, 8080]);
const isAppPort = p => COMMON_PORTS.has(p) || (p >= 5170 && p <= 5299 && p !== strata.PORT);

const names = new Map(); // session id -> first message

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/icon.svg': ['../assets/icon.svg', 'image/svg+xml'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/blocks.css': ['blocks.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/markdown.js': ['markdown.js', 'text/javascript; charset=utf-8'],
  '/chat.js': ['chat.js', 'text/javascript; charset=utf-8'],
  '/sidebar.js': ['sidebar.js', 'text/javascript; charset=utf-8'],
  '/attach.js': ['attach.js', 'text/javascript; charset=utf-8'],
  '/helpers-view.js': ['helpers-view.js', 'text/javascript; charset=utf-8'],
  '/undo-view.js': ['undo-view.js', 'text/javascript; charset=utf-8'],
  '/video-view.js': ['video-view.js', 'text/javascript; charset=utf-8'],
  '/page-news.js': ['page-news.js', 'text/javascript; charset=utf-8'],
  '/references-view.js': ['references-view.js', 'text/javascript; charset=utf-8'],
  '/make-music.js': ['make-music.js', 'text/javascript; charset=utf-8'],
  '/make-video.js': ['make-video.js', 'text/javascript; charset=utf-8'],
  '/apps-view.js': ['apps-view.js', 'text/javascript; charset=utf-8'],
  '/changes-view.js': ['changes-view.js', 'text/javascript; charset=utf-8'],
  '/notes-view.js': ['notes-view.js', 'text/javascript; charset=utf-8'],
  '/auto.js': ['auto.js', 'text/javascript; charset=utf-8'],
  '/make3d.js': ['make3d.js', 'text/javascript; charset=utf-8'],
  '/add-model.js': ['add-model.js', 'text/javascript; charset=utf-8'],
  '/browser-view.js': ['browser-view.js', 'text/javascript; charset=utf-8'],
};
const CSP = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; frame-src http: https:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'";

// The only opencode actions the page may use, under /oc/.
const ID = '[A-Za-z0-9_]+';
const OC_ROUTES = {
  GET: new RegExp(`^/(event|permission|question|config|config/providers|session/status|session/${ID}|session/${ID}/message)$`),
  POST: new RegExp(`^/(session|session/${ID}/(prompt_async|abort)|permission/${ID}/reply|question/${ID}/(reply|reject))$`),
};
const MAX_BODY = 40 * 1024 * 1024; // room for attached pictures
function readFolders() {
  try {
    const list = JSON.parse(fs.readFileSync(FOLDERS_FILE, 'utf8'));
    if (Array.isArray(list) && list.length) return list;
  } catch {}
  fs.mkdirSync(HOME_FOLDER, { recursive: true });
  return [HOME_FOLDER];
}

async function opencode(route, dir, body, method = body ? 'POST' : 'GET') {
  const url = `${OPENCODE}${route}?directory=${encodeURIComponent(dir)}`;
  const res = await fetch(url, { method, signal: AbortSignal.timeout(body ? 30000 : 8000), ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  if (!res.ok) throw new Error(`opencode answered ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}
const helpers = helperChats.create({ call: opencode, folders: readFolders, listening: () => userApps.listening(), isAppPort: port => isAppPort(port), artifactPort: ARTIFACT_PORT });

// opencode's automatic naming is off, so use the first message as the name.
async function nameOf(session, dir) {
  if (names.has(session.id)) return names.get(session.id);
  if (!/^New session/.test(session.title || '')) return session.title;
  try {
    const messages = await opencode(`/session/${session.id}/message`, dir);
    const first = messages.find(m => m.info.role === 'user');
    const part = first && first.parts.find(p => p.type === 'text' && !p.synthetic && p.text.trim());
    if (part) {
      const text = part.text.trim().replace(/^\/research\s+/i, '').replace(/\s+/g, ' ').slice(0, 80);
      names.set(session.id, text);
      return text;
    }
  } catch {}
  return 'New session';
}

async function listSessions() {
  return Promise.all(readFolders().map(async dir => {
    try {
      const [all, status, permissions, questions] = await Promise.all(
        ['/session', '/session/status', '/permission', '/question'].map(route => opencode(route, dir)));
      const waiting = new Set([...permissions, ...questions].map(r => r.sessionID));
      const working = helpers.newest(all, status, dir);
      const recent = all
        .filter(s => !helpers.kindOf(s) && s.directory.toLowerCase() === dir.toLowerCase())
        .sort((a, b) => b.time.updated - a.time.updated)
        .slice(0, 30);
      const sessions = await Promise.all(recent.map(async s => ({
        id: s.id,
        name: await nameOf(s, dir),
        updated: s.time.updated,
        busy: Boolean(status[s.id] && status[s.id].type !== 'idle'),
        waiting: waiting.has(s.id) || useApps.waits(s.id),
        helper: working.get(s.id),
      })));
      return { dir, sessions };
    } catch (error) {
      return { dir, sessions: [], error: error.message };
    }
  }));
}

// Ask Windows which ports are listening, then keep the app ports.
const listApps = async () => [...(await userApps.listening()).keys()].filter(isAppPort).sort((x, y) => x - y);

// The name an app gives its page, so its tab can say "Tank game" instead of a port number.
// A helper is a program with no home page, such as a small server for photos.
const appNames = new Map(); // port -> { name, helper, at }
async function lookAtApp(port) {
  const known = appNames.get(port);
  if (known && Date.now() - known.at < (known.name ? 60000 : 6000)) return known;
  const entry = { name: known?.name || '', helper: Boolean(known?.helper), at: Date.now() };
  appNames.set(port, entry);
  for (const host of ['127.0.0.1', '[::1]']) {
    try {
      const res = await fetch(`http://${host}:${port}/`, { redirect: 'manual', signal: AbortSignal.timeout(2000), headers: { accept: 'text/html' } });
      entry.helper = res.status === 404;
      if (entry.helper || !/text\/html/.test(res.headers.get('content-type') || '')) { res.body?.cancel(); return entry; }
      let html = '';
      const decoder = new TextDecoder();
      for await (const chunk of res.body) { html += decoder.decode(chunk, { stream: true }); if (html.length > 65536 || /<\/title>/i.test(html)) break; }
      const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] || '';
      const plain = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
      entry.name = title.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, n) => plain[n]).replace(/\s+/g, ' ').trim().slice(0, 60);
      return entry;
    } catch {}
  }
  return entry;
}
// The running apps, and the names of those the page asks about.
async function runningApps(asked) {
  const ports = await listApps();
  for (const port of appNames.keys()) if (!ports.includes(port)) appNames.delete(port);
  const wanted = asked.split(',').map(Number).filter(p => ports.includes(p)).slice(0, 20);
  const looks = await Promise.all(wanted.map(lookAtApp));
  return { ports, names: Object.fromEntries(wanted.map((p, n) => [p, looks[n].name])), helpers: wanted.filter((p, n) => looks[n].helper) };
}

// Which chat's AI is opening this address? All chats share one browser, so ask opencode who is using it now.
async function whoOpened(url) {
  let best = { score: 0 };
  for (const dir of readFolders()) {
    const status = await opencode('/session/status', dir).catch(() => ({}));
    for (const id of Object.keys(status)) {
      if (status[id].type === 'idle') continue;
      const res = await fetch(`${OPENCODE}/session/${id}/message?directory=${encodeURIComponent(dir)}&limit=3`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
      const messages = res?.ok ? await res.json() : [];
      for (const { tool, state } of messages.flatMap(m => m.parts).filter(p => p.type === 'tool' && /^browser_/.test(p.tool))) {
        const recent = state.status === 'running' ? 2 : Date.now() - (state.time?.end || 0) < 10000 ? 1 : 0;
        const same = state.input?.url && url.startsWith(state.input.url.replace(/\/$/, '')) ? 2 : 0;
        if (recent && recent + same > best.score) best = { score: recent + same, id, dir, tool };
      }
    }
  }
  // A helper keeps its pages in its own chat, where the user can watch it.
  if (best.id && helpers.kindOf(await opencode(`/session/${best.id}`, best.dir).catch(() => null))) return { id: best.id, asked: true };
  return { id: best.id || '', asked: Boolean(best.id) && browser.asksToSee(await lastWish(best.id, best.dir)) };
}
// The user's newest message in a chat.
async function lastWish(id, dir) {
  const res = await fetch(`${OPENCODE}/session/${id}/message?directory=${encodeURIComponent(dir)}&limit=60`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
  const said = (res?.ok ? await res.json() : []).filter(m => m.info.role === 'user')
    .map(m => m.parts.filter(p => p.type === 'text' && !p.synthetic).map(p => p.text).join('\n')).filter(Boolean);
  return said[said.length - 1] || '';
}
browser.useChats(whoOpened);

// Names of the models Ollama has on this PC.
async function listModels() {
  const res = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
  return (await res.json()).models.map(m => m.name.replace(/:latest$/, ''));
}

// Artifacts are written by the AI, so they run locked in: no internet, no files,
// no access to this page. The outer page also stops them from opening other sites.
const ARTIFACT_CSP = "sandbox allow-scripts allow-forms allow-modals; default-src 'none'; script-src 'unsafe-inline' blob: "
  + `http://127.0.0.1:${ARTIFACT_PORT}/lib/; `
  + "style-src 'unsafe-inline'; img-src data: blob: "
  + `http://127.0.0.1:${ARTIFACT_PORT}/media/; font-src data:; media-src data: blob: http://127.0.0.1:${ARTIFACT_PORT}/media/; `
  + " frame-src about: blob:; form-action 'none'; base-uri 'none'; "
  + `frame-ancestors http://127.0.0.1:${ARTIFACT_PORT} http://127.0.0.1:${PORT} http://localhost:${PORT}`;
const VIEWER_CSP = `default-src 'none'; script-src http://127.0.0.1:${ARTIFACT_PORT}/viewer.js; style-src 'unsafe-inline'; frame-src http://127.0.0.1:${ARTIFACT_PORT}/page/; connect-src http://127.0.0.1:${ARTIFACT_PORT}/board/; `
  + `base-uri 'none'; frame-ancestors http://127.0.0.1:${PORT} http://localhost:${PORT}`;

// page-helper.js goes at the end of every artifact, so canvas gestures work over the page too.
// A short script before the page's own ones notes which elements listen for scrolling.
const WHEEL_NOTE = `<script>(() => {
  const targets = window.__wheelTargets = new WeakSet(), add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, ...rest) {
    if (type === 'wheel' || type === 'mousewheel') targets.add(this || window);
    return add.call(this || window, type, ...rest);
  };
})()</script>\n`;
function withHelper(html) {
  const at = html.search(/<script\b/i);
  if (at >= 0) html = html.slice(0, at) + WHEEL_NOTE + html.slice(at);
  return `${html}\n<script>${fs.readFileSync(path.join(__dirname, 'page-helper.js'), 'utf8')}</script>`;
}

const THREE_FILE = path.join(__dirname, 'lib', 'three.js'); // built from lib/stage.source.js
const GLB_FILE = path.join(__dirname, 'lib', 'glb.js');

const ARTIFACT_HOST = `127.0.0.1:${ARTIFACT_PORT}`;

// Reads a board for the viewer, or saves what the user moved, wrote or drew.
async function boardRequest(req, res, id, version) {
  if (req.method === 'GET') {
    const data = artifacts.readBoard(id, version);
    return data ? sendJson(res, 200, data) : sendJson(res, 404, { error: 'Artifact not found' });
  }
  // Only the viewer itself may save: artifacts and other sites have a different origin.
  if (req.method !== 'POST' || req.headers.origin !== `http://${ARTIFACT_HOST}` || !/^application\/json/.test(req.headers['content-type'] || '')) {
    return sendJson(res, 403, { error: 'Not allowed' });
  }
  try {
    const { items } = JSON.parse(await readBody(req, 4 * 1024 * 1024));
    const saved = artifacts.saveBoard(id, version, items);
    sendJson(res, saved ? 200 : 409, saved ? { saved } : { error: 'A newer version exists' });
  } catch { if (!res.headersSent) sendJson(res, 400, { error: 'Not saved' }); }
}

// A video or sound in an artifact. The player asks for parts, so the user can jump to any moment.
function sendMedia(req, res, found) {
  if (!found) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('File not found'); }
  const size = fs.statSync(found.file).size;
  const asked = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let from = 0, to = size - 1;
  if (asked && (asked[1] || asked[2])) {
    from = asked[1] ? Number(asked[1]) : Math.max(0, size - Number(asked[2]));
    if (asked[1] && asked[2]) to = Math.min(to, Number(asked[2]));
    if (from > to) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
  }
  const part = from > 0 || to < size - 1 || Boolean(asked);
  res.writeHead(part ? 206 : 200, {
    'Content-Type': found.type,
    'Content-Length': to - from + 1,
    'Accept-Ranges': 'bytes',
    ...part && { 'Content-Range': `bytes ${from}-${to}/${size}` },
    ...found.saveAs && { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(found.saveAs).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}` },
    'Cache-Control': 'max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  const file = fs.createReadStream(found.file, { start: from, end: to });
  file.on('error', () => res.destroy());
  res.on('close', () => file.destroy());
  file.pipe(res);
}

const artifactServer = http.createServer((req, res) => {
  const boardMatch = /^\/board\/([a-z0-9-]+)\/(\d{1,6})$/.exec(req.url);
  if (boardMatch && req.headers.host === ARTIFACT_HOST) return boardRequest(req, res, boardMatch[1], Number(boardMatch[2]));
  const media = /^\/media\/([0-9a-f]{12}\.[a-z0-9]{3,4})$/.exec(req.url);
  if (media && req.method === 'GET' && req.headers.host === ARTIFACT_HOST) return sendMedia(req, res, artifacts.mediaFile(media[1]));
  const inFolder = /^\/media\/([0-9a-f]{12})\/([^?#]+)/.exec(req.url);
  if (inFolder && req.method === 'GET' && req.headers.host === ARTIFACT_HOST) {
    let name = '';
    try { name = decodeURIComponent(inFolder[2]); } catch {}
    return sendMedia(req, res, artifacts.folderFile(inFolder[1], name));
  }
  if (req.method === 'GET' && req.headers.host === `127.0.0.1:${ARTIFACT_PORT}` && req.url === '/viewer.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(fs.readFileSync(path.join(__dirname, 'viewer.js')));
  }
  if (req.method === 'GET' && req.headers.host === `127.0.0.1:${ARTIFACT_PORT}` && req.url === '/lib/three.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'max-age=3600', 'X-Content-Type-Options': 'nosniff' });
    return res.end(fs.readFileSync(THREE_FILE));
  }
  if (req.method === 'GET' && req.headers.host === ARTIFACT_HOST && req.url === '/lib/glb.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(fs.readFileSync(GLB_FILE));
  }
  const match = /^\/(view|page|save|photos|print)\/([a-z0-9-]+)\/(\d{1,6})(?:\/([a-z0-9-]{1,40}))?(?:(?<=^\/photos\/.*)\?(?:from=\d{1,4}|only=[^&#\s]{1,120}(?:&from=\d{1,4})?))?$/.exec(req.url);
  const html = req.method === 'GET' && req.headers.host === `127.0.0.1:${ARTIFACT_PORT}` && match
    ? (match[1] === 'view' ? artifacts.readMeta(match[2]) : artifacts.readFrame(match[2], Number(match[3]), match[4])) : null;
  if (html === null) {
    // A board has no page of its own, only its frames have one. An AI that opens the board gets their addresses.
    const board = req.headers.host === ARTIFACT_HOST && ['page', 'photos'].includes(match?.[1]) && artifacts.readMeta(match[2])?.kind === 'board' && artifacts.readBoard(match[2], Number(match[3]));
    const frames = board ? board.items.filter(i => i.type === 'frame' && i.filled) : [];
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
    return res.end(frames.length ? `This is a board. Each screen on it has its own address:\n${frames.map(f => `${f.title}: http://${ARTIFACT_HOST}/${match[1]}/${match[2]}/${match[3]}/${f.id}`).join('\n')}` : 'Artifact not found');
  }
  if (match[1] === 'save') return sendPage(res, artifacts.withModel(match[2], html), `${match[2]}${match[4] && match[4] !== 'main' ? `-${match[4]}` : ''}-v${match[3]}.html`);
  const view = match[1] === 'view';
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': view ? VIEWER_CSP : ARTIFACT_CSP,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  if (match[1] === 'photos') return res.end(`${artifacts.withMedia(artifacts.withModel(match[2], html), `http://${ARTIFACT_HOST}/media/`)}\n<script>${fs.readFileSync(path.join(__dirname, 'photo-sheet.js'), 'utf8')}</script>`); // for the photo checker
  if (match[1] === 'print') return res.end(`${artifacts.withMedia(artifacts.withModel(match[2], html), `http://${ARTIFACT_HOST}/media/`)}\n<script>${fs.readFileSync(path.join(__dirname, 'print-page.js'), 'utf8')}</script>`); // for pdf.js
  res.end(view ? fs.readFileSync(path.join(__dirname, 'viewer.html')) : withHelper(artifacts.withMedia(artifacts.withModel(match[2], html), `http://${ARTIFACT_HOST}/media/`)));
});

// A video or song that Lufas made is downloaded as the file itself, with its own name.
function madeFile(id, version) {
  const meta = artifacts.readMeta(id), [, kind, title] = (!meta?.kind && /^(Video|Song): (.*)$/.exec(meta?.title || '')) || [];
  const name = kind && /<(?:video|audio)\b[^>]*? src="media:([0-9a-f]{12}\.[a-z0-9]{3,4})"/.exec(artifacts.readHtml(id, version) || '')?.[1], found = name && artifacts.mediaFile(name);
  return found ? { ...found, saveAs: `${title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/[. ]+$/, '') || kind}.${name.split('.')[1]}` } : null;
}

// A downloaded page carries its own copy of three.js and the 3D file reader, so it works anywhere.
function sendPage(res, html, name) {
  html = artifacts.withMediaInside(html);
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${name}"`,
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(html.replace(artifacts.THREE_TAG, () => `<script>${fs.readFileSync(THREE_FILE, 'utf8')}</script>`)
    .replace(artifacts.GLB_TAG, () => `<script>${fs.readFileSync(GLB_FILE, 'utf8')}</script>`));
}

function downloadArtifact(res, id, version) {
  const plan = artifacts.readPlan(id, version);
  if (plan) {
    res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': `attachment; filename="${id}-v${version}.md"`, 'X-Content-Type-Options': 'nosniff' });
    return res.end(artifacts.planText(plan));
  }
  const html = artifacts.readHtml(id, version);
  if (html === null) return sendJson(res, 404, { error: 'Artifact not found' });
  sendPage(res, artifacts.withModel(id, html), `${id}-v${version}.html`);
}

async function makePdf(id, version) {
  const meta = artifacts.readMeta(id), at = version || meta?.version;
  if (!meta) throw new Error(`There is no artifact with id "${id}".`);
  if (meta.kind && meta.kind !== 'page') throw new Error('Only a page can be saved as PDF, not a board, a plan or a 3D model.');
  if (artifacts.readHtml(id, at) === null) throw new Error(`There is no version ${at} of this artifact.`);
  return { bytes: await pdf.make(`http://${ARTIFACT_HOST}/print/${id}/${at}`), name: pdf.nameFor(meta.title, at) };
}
async function downloadPdf(res, id, version) {
  let made;
  try { made = await makePdf(id, version); } catch (error) { return sendJson(res, 400, { error: error.message }); }
  res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(made.name)}`, 'X-Content-Type-Options': 'nosniff' });
  res.end(made.bytes);
}
// The AI's artifact_pdf tool. It cannot show a save window, so the file goes into Downloads.
async function savePdf(req, res) {
  if (req.headers.origin || !/^application\/json/.test(req.headers['content-type'] || '')) return sendJson(res, 403, { error: 'Not allowed' });
  try {
    const { id, version } = JSON.parse(await readBody(req));
    const made = await makePdf(String(id), Number(version) || 0);
    sendJson(res, 200, { file: pdf.keep(made.bytes, made.name) });
  } catch (error) { sendJson(res, 400, { error: error.message }); }
}

function downloadModel(res, id, version) {
  const file = artifacts.modelFile(id, version);
  if (!file) return sendJson(res, 404, { error: '3D file not found' });
  res.writeHead(200, {
    'Content-Type': 'model/gltf-binary',
    'Content-Disposition': `attachment; filename="${id}-v${version}.glb"`,
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(fs.readFileSync(file));
}

function readBody(req, limit = 10000) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => {
      body += chunk;
      if (body.length > limit) { reject(new Error('Request too large')); req.destroy(); }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function sendJson(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

const saveFolders = list => fs.writeFileSync(FOLDERS_FILE, JSON.stringify(list, null, 2));

async function addFolder(req, res) {
  const folder = files.projectFolder(JSON.parse(await readBody(req)).folder);
  const list = readFolders();
  if (!list.some(f => f.toLowerCase() === folder.toLowerCase())) saveFolders([...list, folder]);
  sendJson(res, 200, { folder });
}

// Takes a folder off the list. Its files and chats stay.
async function removeFolder(req, res) {
  const { folder } = JSON.parse(await readBody(req));
  const list = readFolders();
  const rest = list.filter(f => f !== folder);
  if (rest.length === list.length) throw new Error('That folder is not on the list.');
  if (!rest.length) throw new Error('Add another folder first. The list needs at least one.');
  const status = await opencode('/session/status', folder).catch(() => ({}));
  if (Object.values(status).some(s => s.type !== 'idle')) throw new Error('The AI is working in that folder. Wait until it finishes, or press Stop.');
  saveFolders(rest);
  sendJson(res, 200, {});
}

// What the folder menu and the folder picker use. Only this page may send these.
async function folderRequest(req, res, action) {
  if (!fromUser(req)) return sendJson(res, 403, { error: "The AI's browser has Lufas open. Close that tab in the Browser column and try again." });
  try {
    if (action === 'add') return await addFolder(req, res);
    if (action === 'remove') return await removeFolder(req, res);
    const body = JSON.parse(await readBody(req));
    sendJson(res, 200, action === 'browse' ? files.browse(body.path) : { folder: files.newFolder(body.parent, body.name) });
  } catch (error) { if (!res.headersSent) sendJson(res, 400, { error: error.message }); }
}

// The text of a script that the AI wants to run, so Auto can check it. Only scripts inside a project folder.
function readScript(res, dir, name) {
  try {
    if (!readFolders().includes(dir) || !/\.ps1$/i.test(name)) throw new Error();
    const home = fs.realpathSync(dir);
    const file = fs.realpathSync(path.resolve(dir, name)); // follows links, so it cannot point somewhere else
    if (!file.toLowerCase().startsWith(`${home.toLowerCase()}${path.sep}`.replace(/\\\\$/, '\\')) || fs.statSync(file).size > 100000) throw new Error();
    const bytes = fs.readFileSync(file);
    if (bytes.includes(0)) throw new Error(); // not plain text
    sendJson(res, 200, { text: bytes.toString('utf8') });
  } catch { sendJson(res, 404, { error: 'This script cannot be read' }); }
}

// Saves an attached file in the project folder of the chat.
async function attachFile(req, res, url) {
  const project = readFolders().find(f => f.toLowerCase() === (url.searchParams.get('directory') || '').toLowerCase());
  if (!req.headers.origin || req.headers['content-type'] !== 'application/octet-stream' || !project) return sendJson(res, 403, { error: 'Not allowed' });
  try { sendJson(res, 200, { file: await files.saveAttachment(project, url.searchParams.get('name'), req) }); } catch (error) {
    if (!res.headersSent && !res.destroyed) sendJson(res, 400, { error: error.message });
  }
}

// Pass an allowed request through to opencode, streaming both ways.
function proxy(req, res, url) {
  const route = url.pathname.slice(3);
  const dir = (url.searchParams.get('directory') || '').toLowerCase();
  const allowed = OC_ROUTES[req.method] && OC_ROUTES[req.method].test(route);
  if (!allowed || !readFolders().some(f => f.toLowerCase() === dir)) {
    return sendJson(res, 403, { error: 'Not allowed' });
  }
  if (Number(req.headers['content-length'] || 0) > MAX_BODY) {
    return sendJson(res, 413, { error: 'The attached pictures are too large' });
  }
  const headers = { accept: req.headers.accept || '*/*' };
  for (const name of ['content-type', 'content-length']) if (req.headers[name]) headers[name] = req.headers[name];
  const upstream = http.request(`${OPENCODE}${route}${url.search}`, { method: req.method, headers }, reply => {
    res.writeHead(reply.statusCode, {
      'Content-Type': reply.headers['content-type'] || 'application/json',
      'Cache-Control': 'no-store',
    });
    res.flushHeaders();
    reply.on('error', () => res.destroy());
    reply.pipe(res);
  });
  upstream.on('error', () => {
    if (res.headersSent) res.destroy();
    else sendJson(res, 502, { error: 'Lufas is not responding. Close it and open it again.' });
  });
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

// Is a chat being answered by this provider now?
async function busyWith(provider) {
  for (const folder of readFolders()) {
    const status = await opencode('/session/status', folder).catch(() => ({}));
    for (const id of Object.keys(status)) {
      if (status[id].type === 'idle') continue;
      const messages = await opencode(`/session/${id}/message`, folder).catch(() => null);
      // When it cannot be told, count it as busy: stopping a running answer is worse than waiting.
      if (!Array.isArray(messages)) return true;
      const last = messages.filter(m => m.info.role === 'user').pop();
      if (!last || last.info.model?.providerID === provider) return true;
    }
  }
  return false;
}
const qwen4 = strata.create({ ollama: OLLAMA, busyWith });
models3d.useChatModel(qwen4);
// A 3D model, a video or a song has the graphics card, so a local chat AI must wait.
const cardTaken = () => models3d.cardTaken() || videoMaker.cardTaken() || musicMaker.cardTaken();

// True while any chat is working or about to. When it cannot be told, count it as busy.
async function anyBusy() {
  if (qwen4.starting()) return true;
  for (const folder of readFolders()) {
    const status = await opencode('/session/status', folder).catch(() => null);
    if (!status || Object.values(status).some(s => s.type !== 'idle')) return true;
  }
  return false;
}
const addModel = chatModels.create({
  port: PORT,
  ollama: OLLAMA, opencode: OPENCODE, readGpu: models3d.readGpu, anyBusy, prepare: qwen4.prepare, unloadStrata: qwen4.unload, cardTaken,
  builtIn: () => strata.list().map(({ id, name, pictures, most, spills }) => ({ id, name, most, spills, tools: true, pictures, rating: 'good', menuId: id, mine: false, builtIn: true })),
});

// The "Add a model" window. Only this page may send it.
async function changeModels(req, res, action) {
  if (!fromUser(req)) return sendJson(res, 403, { error: 'Not allowed' });
  let body;
  try { body = JSON.parse(await readBody(req, 4096)); } catch {}
  try { sendJson(res, 200, await addModel.act(action, body)); } catch (error) { sendJson(res, 400, { error: error.message }); }
}

// The page asks for this before each message to a local model.
async function prepareModel(req, res) {
  if (!req.headers.origin || !/^application\/json/.test(req.headers['content-type'] || '')) return sendJson(res, 403, { error: 'Not allowed' });
  let provider, model;
  try { ({ provider, model } = JSON.parse(await readBody(req))); } catch {}
  if (provider !== 'strata' && provider !== 'ollama') return sendJson(res, 400, { error: 'Unknown model' });
  if (cardTaken()) return sendJson(res, 409, { error: `${videoMaker.cardTaken() ? 'A video is being made on' : musicMaker.cardTaken() ? 'A song is being made on' : 'The 3D AI is using'} the graphics card. Wait until it is ready, or press Cancel.` });
  if (addModel.testing()) return sendJson(res, 409, { error: 'A new model is being tested. Wait about a minute, or cancel it in Add a model.' });
  if (provider === 'ollama') {
    await addModel.wake();
    if (model && !(await listModels()).includes(model)) return sendJson(res, 409, { error: 'Ollama does not have this model anymore. Choose another one, or get it back with Add a model.' });
  }
  await qwen4.prepare(provider, model);
  sendJson(res, 200, {});
}

// When the program behind a local model stops in the middle of a chat, the engine keeps trying to reach it.
// This starts the program again, and the chat then goes on by itself.
const LOST = /cannot connect to api|unable to connect|econnrefused|econnreset|fetch failed/i;
const revived = { ollama: [], strata: [] }; // when each was started again
const reviving = new Set();
async function revive(chat, dir) {
  const messages = await opencode(`/session/${chat}/message`, dir);
  const { providerID: provider, modelID } = messages.filter(m => m.info.role === 'user').pop()?.info.model || {};
  if (!revived[provider] || reviving.has(provider) || cardTaken()) return;
  // Something is really wrong when it keeps stopping. Then the user decides.
  revived[provider] = revived[provider].filter(time => Date.now() - time < 10 * 60000);
  if (revived[provider].length >= 3) return;
  reviving.add(provider);
  try {
    if (provider === 'ollama') {
      if (await listModels().then(() => true, () => false)) return; // it is already back
      revived.ollama.push(Date.now());
      await addModel.wake();
    } else {
      revived.strata.push(Date.now());
      await qwen4.prepare('strata', modelID);
    }
  } finally { reviving.delete(provider); }
}
// The Browser tab shows which page the AI is using.
function browserStep(part) {
  if (part?.type !== 'tool' || !/^browser_/.test(part.tool || '') || !['running', 'completed', 'error'].includes(part.state?.status)) return;
  const { status, input, output } = part.state;
  browser.aiStep(part.sessionID, status === 'running', /Page URL: (\S+)/.exec(output || '')?.[1] || (status === 'running' && input?.url) || '');
}
// After each step of an AI in the browser: does the website first want to know if a person is there?
async function humanCheck(req, res) {
  if (req.headers.origin || !/^application\/json/.test(req.headers['content-type'] || '')) return sendJson(res, 403, { error: 'Not allowed' });
  const { chat, dir, url, wait, opens } = JSON.parse(await readBody(req));
  if (Array.isArray(opens)) return sendJson(res, 200, browser.mayOpen(String(chat), opens.slice(0, 20).map(String)));
  if (wait) return sendJson(res, 200, await browser.waitCheck(String(wait)));
  const session = await opencode(`/session/${encodeURIComponent(chat)}`, dir).catch(() => null), asker = session?.metadata?.of || session?.parentID;
  sendJson(res, 200, await browser.findCheck(String(chat), [String(chat), ...(asker ? [asker] : [])], String(url || '')).catch(() => ({ state: 'none' })));
}
// The user did the check, or goes on without this website.
async function humanAnswer(req, res) {
  if (!fromUser(req)) return sendJson(res, 403, { error: 'Not allowed' });
  const { id, pass } = JSON.parse(await readBody(req));
  sendJson(res, 200, await browser.answerCheck(String(id), Boolean(pass)));
}
async function watchChats() {
  try {
    const res = await fetch(`${OPENCODE}/global/event`);
    const text = new TextDecoder();
    let rest = '';
    for await (const part of res.body) {
      rest += text.decode(part, { stream: true });
      const lines = rest.split('\n');
      rest = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const step = line.includes('"message.part.updated"') && line.includes('"browser_');
        if (!step && !line.includes('"session.status"')) continue;
        let event;
        try { event = JSON.parse(line.slice(5)); } catch { continue; }
        const { type, properties } = event.payload || {};
        if (step && type === 'message.part.updated') browserStep(properties.part);
        if (type === 'session.status' && properties.status?.type === 'idle') { browser.aiEnded(properties.sessionID); useApps.ended(properties.sessionID); }
        if (type === 'session.status' && properties.status?.type === 'idle') helpers.ended(properties.sessionID, event.directory).catch(() => {});
        if (type === 'session.status' && properties.status?.type === 'retry' && LOST.test(properties.status.message)) revive(properties.sessionID, event.directory).catch(() => {});
      }
    }
  } catch {}
  setTimeout(watchChats, 3000); // the engine was restarted, or is still starting
}
watchChats();

// Clicks and keys for the AI's browser. Only this page may send them.
async function browserInput(req, res) {
  if (!req.headers.origin || !/^application\/json/.test(req.headers['content-type'] || '')) return sendJson(res, 403, { error: 'Not allowed' });
  let events;
  try { ({ events } = JSON.parse(await readBody(req, 1024 * 1024))); } catch {}
  if (!Array.isArray(events)) return res.headersSent || sendJson(res, 400, { error: 'Not understood' });
  for (const event of events) if (event && typeof event === 'object') browser.input(event);
  sendJson(res, 200, {});
}

// True only for a request from this page itself, not from the AI's browser or tools.
function fromUser(req) {
  const page = new RegExp(`^https?://(?:127\\.0\\.0\\.1|localhost):${PORT}(?:/|$)`);
  if (!req.headers.origin || !/^application\/json/.test(req.headers['content-type'] || '')) return false;
  if (/HeadlessChrome/.test(req.headers['user-agent'] || '')) return false;
  return !browser.state().tabs.some(tab => page.test(tab.url));
}

// Undo and Redo of the files that the AI changed (undo-store.js). The engine folds the undone messages away, and
// deletes them when the user sends the next message.
async function undoRequest(req, res, url, kind) {
  const post = req.method === 'POST';
  if (post && !fromUser(req)) return sendJson(res, 403, { error: "The AI's browser has Lufas open. Close that tab in the Browser column and try again." });
  let ask;
  try { ask = post ? JSON.parse(await readBody(req)) : Object.fromEntries(url.searchParams); } catch { return sendJson(res, 400, { error: 'Not understood' }); }
  const dir = readFolders().find(f => f.toLowerCase() === String(ask.dir || '').toLowerCase()), chat = /^ses_\w+$/.test(ask.chat || '') ? ask.chat : '';
  if (!dir || !chat) return sendJson(res, 400, { error: 'Unknown chat' });
  try {
    const session = await opencode(`/session/${chat}`, dir);
    let redo = undoStore.redoOf(chat);
    if (redo && session.revert?.messageID !== redo.from) { undoStore.forget(chat); redo = null; } // a new message came after the undo
    if (!post) return sendJson(res, 200, { turns: undoStore.turns(chat).map(t => ({ turn: t.turn, files: t.files.length })), redo: redo && { from: redo.from, files: redo.files.length } });
    const status = await opencode('/session/status', dir);
    if (status[chat] && status[chat].type !== 'idle') return sendJson(res, 409, { error: 'The AI is still working. Wait until it is done, or press Stop.' });
    if (kind === 'redo') {
      const done = undoStore.redo(chat);
      await opencode(`/session/${chat}/unrevert`, dir, {});
      return sendJson(res, 200, done);
    }
    if (!/^msg_\w+$/.test(ask.from || '')) return sendJson(res, 400, { error: 'Unknown message' });
    if (!ask.go) { const plan = undoStore.plan(chat, ask.from); return sendJson(res, 200, { ...plan, back: plan.back.map(e => e.file) }); }
    const done = undoStore.undo(chat, ask.from);
    try { await opencode(`/session/${chat}/revert`, dir, { messageID: ask.from }); } catch (error) { undoStore.redo(chat); throw error; } // all or nothing
    sendJson(res, 200, done);
  } catch (error) { if (!res.headersSent) sendJson(res, 500, { error: error.message }); }
}

// Full Dive Mode (chat.js) ends when Lufas closes. The page knows by this number that it is still the same run.
const RUN = require('crypto').randomUUID();
// Another text when a file of the page was changed. page-news.js then offers to load the page again.
function pageMark() {
  const mark = require('crypto').createHash('sha256');
  for (const [file] of Object.values(FILES)) { try { mark.update(file).update(fs.readFileSync(path.join(__dirname, file))); } catch {} }
  return mark.digest('hex').slice(0, 16);
}

// Windows apps (use-apps.js). The page reads what is going on and sends the user's answers.
async function useAppsRequest(req, res, url) {
  if (req.method === 'GET') return sendJson(res, 200, useApps.state(url.searchParams.get('chat') || ''));
  if (!fromUser(req)) return sendJson(res, 403, { error: "The AI's browser has Lufas open. Close that tab in the Browser column and try again." });
  let ask;
  try { ask = JSON.parse(await readBody(req)); } catch { return sendJson(res, 400, { error: 'Not understood' }); }
  useApps.act(String(ask?.chat || ''), ask || {});
  sendJson(res, 200, {});
}
// One step in an app. The AI's tool calls this, so the request carries no Origin.
async function useAppsStep(req, res) {
  if (req.headers.origin) return sendJson(res, 403, { error: 'Not allowed' });
  let body;
  try { body = JSON.parse(await readBody(req, 1024 * 1024)); } catch { return res.headersSent || sendJson(res, 400, { error: 'Not understood' }); }
  sendJson(res, 200, await useApps.step(body));
}

// The Changes window: what changed since the last save, the lines of one file, and with POST a save (changes.js).
async function changesRequest(req, res, url) {
  const post = req.method === 'POST';
  if (post && !fromUser(req)) return sendJson(res, 403, { error: "The AI's browser has Lufas open. Close that tab in the Browser column and try again." });
  let ask;
  try { ask = post ? JSON.parse(await readBody(req, 200000)) : Object.fromEntries(url.searchParams); } catch { return sendJson(res, 400, { error: 'Not understood' }); }
  const dir = readFolders().find(f => f.toLowerCase() === String(ask?.dir || '').toLowerCase()), chat = /^ses_\w+$/.test(ask?.chat || '') ? ask.chat : '';
  const root = typeof ask?.root === 'string' ? ask.root : '';
  if (!dir || !chat) return sendJson(res, 400, { error: 'Unknown chat' });
  try {
    if (!post && typeof ask.file === 'string') return sendJson(res, 200, { lines: await changes.file(dir, chat, root, ask.file) });
    if (post) {
      const status = await opencode('/session/status', dir);
      if (status[chat] && status[chat].type !== 'idle') return sendJson(res, 409, { error: 'Lufas is still working in this chat. Wait until it is done, or press Stop.' });
      if (ask.begin === true) await changes.begin(dir, chat, root);
      else return sendJson(res, 200, { saved: await changes.save(dir, chat, ask) });
    }
    const [now, check] = await Promise.all([changes.state(dir, chat, root), helpers.lastCheck(chat, dir)]);
    sendJson(res, 200, { ...now, check });
  } catch (error) { if (!res.headersSent) sendJson(res, 400, { error: error.message }); }
}

// The project notes of a folder: reading them, and saving what the user changed.
async function notesRequest(req, res, url) {
  const post = req.method === 'POST';
  if (post && !fromUser(req)) return sendJson(res, 403, { error: "The AI's browser has Lufas open. Close that tab in the Browser column and try again." });
  let ask;
  try { ask = post ? JSON.parse(await readBody(req, 100000)) : Object.fromEntries(url.searchParams); } catch { return sendJson(res, 400, { error: 'Not understood' }); }
  const dir = readFolders().find(f => f.toLowerCase() === String(ask?.dir || '').toLowerCase());
  if (!dir) return sendJson(res, 400, { error: 'Unknown folder' });
  try {
    if (post) {
      if (typeof ask.text !== 'string' || typeof ask.off !== 'boolean') return sendJson(res, 400, { error: 'Not understood' });
      notesStore.save(dir, ask.text, 'user');
      if (notesStore.get(dir).off !== ask.off) notesStore.turn(dir, ask.off);
    }
    sendJson(res, 200, notesStore.get(dir));
  } catch (error) { sendJson(res, 500, { error: error.message }); }
}

// Starts a helper for a chat: /test or /research. Only this page may send it.
async function startHelper(req, res) {
  if (!fromUser(req)) return sendJson(res, 403, { error: "The AI's browser has Lufas open. Close that tab in the Browser column and try again." });
  try { sendJson(res, 200, await helpers.start(JSON.parse(await readBody(req, 100000)) || {})); } catch (error) { if (!res.headersSent) sendJson(res, 400, { error: error.message }); }
}

// Choose which 3D model the page uses. Only this page may send it.
async function pick3d(req, res) {
  if (!fromUser(req)) return sendJson(res, 403, { error: 'Not allowed' });
  let id;
  try { ({ id } = JSON.parse(await readBody(req, 1024))); } catch {}
  try { models3d.pick(id); } catch { return sendJson(res, 400, { error: 'Pick a 3D model or off' }); }
  sendJson(res, 200, await models3d.state());
}

// Answer the region question. Only this page may send it.
async function pickRegion(req, res) {
  if (!fromUser(req)) return sendJson(res, 403, { error: 'Not allowed' });
  let region;
  try { ({ region } = JSON.parse(await readBody(req, 1024))); } catch {}
  try { models3d.setRegion(region); } catch { return sendJson(res, 400, { error: 'Answer with limited or other' }); }
  sendJson(res, 200, await models3d.state());
}

// Start or resume the download the user asked for. Only this page may send it.
// accepted is true when the user ticked the licence box.
async function download3d(req, res) {
  if (!fromUser(req)) return sendJson(res, 403, { error: 'Not allowed' });
  let id, accepted;
  try { ({ id, accepted } = JSON.parse(await readBody(req, 1024))); } catch {}
  try { if (accepted === true) models3d.accept(id); models3d.startDownload(id); } catch (error) { return sendJson(res, 400, { error: error.message }); }
  sendJson(res, 200, await models3d.state());
}

// Pause the download that is running. Only this page may send it.
async function pause3d(req, res) {
  if (!fromUser(req)) return sendJson(res, 403, { error: 'Not allowed' });
  models3d.pause();
  sendJson(res, 200, await models3d.state());
}

// Delete a model's folder. Only this page may send it.
async function delete3d(req, res) {
  if (!fromUser(req)) return sendJson(res, 403, { error: 'Not allowed' });
  let id;
  try { ({ id } = JSON.parse(await readBody(req, 1024))); } catch {}
  try { models3d.remove(id); } catch (error) { return sendJson(res, 400, { error: error.message }); }
  sendJson(res, 200, await models3d.state());
}

// Save an attached picture so the AI can queue a 3D job with it. Only this page may send it.
async function savePicture3d(req, res) {
  if (!fromUser(req)) return sendJson(res, 403, { error: 'Not allowed' });
  let url;
  try { ({ url } = JSON.parse(await readBody(req, 30 * 1024 * 1024))); } catch {}
  try { sendJson(res, 200, { id: await models3d.savePicture(url) }); } catch (error) { return sendJson(res, 400, { error: error.message }); }
}

// The Tripo key and the Yes button. Only this page may send them.
async function tripo3d(req, res, action) {
  if (!fromUser(req)) return sendJson(res, 403, { error: 'Not allowed' });
  let body = {};
  try { body = JSON.parse(await readBody(req, 2048)) || {}; } catch {}
  try {
    if (action === 'key') await models3d.saveKey(body.key);
    if (action === 'forget-key') models3d.forgetKey();
    if (action === 'confirm') models3d.confirmJob(body.id);
  } catch (error) { return sendJson(res, 400, { error: error.message }); }
  sendJson(res, 200, await models3d.state());
}

// Queue a 3D job. The AI's tool calls this, so the request carries no Origin.
async function make3d(req, res) {
  if (req.headers.origin) return sendJson(res, 403, { error: 'Not allowed' });
  if (addModel.testing()) return sendJson(res, 400, { error: 'A new chat model is being tested on the graphics card. Try again in a minute.' });
  if (videoMaker.active()) return sendJson(res, 400, { error: 'A video is being made on the graphics card. Tell the user to wait until it is ready.' });
  if (musicMaker.active()) return sendJson(res, 400, { error: 'A song is being made on the graphics card. Tell the user to wait until it is ready.' });
  let body;
  try { body = JSON.parse(await readBody(req, 4096)) || {}; } catch {}
  try { sendJson(res, 200, { job: (await models3d.make(body, readFolders())).job }); } catch (error) { return sendJson(res, 400, { error: error.message }); }
}

// Cancel the running job. Only this page may send it.
async function cancel3d(req, res) {
  if (!fromUser(req)) return sendJson(res, 403, { error: 'Not allowed' });
  try { await readBody(req, 1024); } catch {}
  models3d.cancelJob();
  sendJson(res, 200, await models3d.state());
}

// Forget a finished or cancelled job. Only this page may send it.
async function dismiss3d(req, res) {
  if (!fromUser(req)) return sendJson(res, 403, { error: 'Not allowed' });
  try { await readBody(req, 1024); } catch {}
  models3d.dismissJob();
  sendJson(res, 200, await models3d.state());
}

// The Make video card. Only this page may send it.
async function makeVideo(req, res, action) {
  if (!fromUser(req)) return sendJson(res, 403, { error: "The AI's browser has Lufas open. Close that tab in the Browser column and try again." });
  try {
    const body = JSON.parse(await readBody(req, 40000)) || {};
    if (action === 'make' || action === 'animate') {
      if (addModel.testing()) throw new Error('A new chat model is being tested on the graphics card. Try again in a minute.');
      if (musicMaker.active()) throw new Error('A song is being made. Wait until it is ready.');
      await videoMaker[action](body, readFolders());
    }
    if (action === 'join') return sendJson(res, 200, { ...videoMaker.state(readFolders()), joined: await videoMaker.join(body, readFolders()), joining: false });
    if (action === 'trim') return sendJson(res, 200, { ...videoMaker.state(readFolders()), trimmed: await videoMaker.trim(body, readFolders()), joining: false });
    if (action === 'sort') videoMaker.sort(body);
    if (action === 'folder') videoMaker.setFolder(body.folder);
    if (action === 'cancel') videoMaker.cancel();
    if (action === 'dismiss') videoMaker.dismiss();
    sendJson(res, 200, videoMaker.state(readFolders()));
  } catch (error) { if (!res.headersSent) sendJson(res, 400, { error: error.message }); }
}

// The user's references. Only this page may change them.
async function changeReferences(req, res, action) {
  if (!fromUser(req)) return sendJson(res, 403, { error: "The AI's browser has Lufas open. Close that tab in the Browser column and try again." });
  try {
    const body = JSON.parse(await readBody(req, 700000)) || {}, id = references[action](body);
    sendJson(res, 200, { references: references.list(), id });
  } catch (error) { if (!res.headersSent) sendJson(res, 400, { error: error.message }); }
}

// The Make music card. Only this page may send it.
async function makeMusic(req, res, action) {
  if (!fromUser(req)) return sendJson(res, 403, { error: "The AI's browser has Lufas open. Close that tab in the Browser column and try again." });
  try {
    const body = JSON.parse(await readBody(req, action === 'song' ? 36 * 1024 * 1024 : 60000)) || {};
    if (action === 'song') return sendJson(res, 200, { ...musicMaker.state(readFolders()), song: await musicMaker.useSong(body, readFolders()) });
    if (action === 'make') {
      if (addModel.testing()) throw new Error('A new chat model is being tested on the graphics card. Try again in a minute.');
      musicMaker.make(body, readFolders());
    }
    if (action === 'get' || action === 'pause') musicMaker.getModel(body, readFolders(), action === 'pause');
    if (action === 'cancel') musicMaker.cancel();
    if (action === 'dismiss') musicMaker.dismiss();
    sendJson(res, 200, musicMaker.state(readFolders()));
  } catch (error) { if (!res.headersSent) sendJson(res, 400, { error: error.message }); }
}

// One app: is it running, and what did it say? With POST: start, stop or restart it.
const APP_ACTIONS = ['start', 'stop', 'restart'];
async function appRequest(req, res, url) {
  const post = req.method === 'POST';
  if (post && !fromUser(req)) return sendJson(res, 403, { error: "The AI's browser has Lufas open. Close that tab in the Browser column and try again." });
  let ask;
  try { ask = post ? JSON.parse(await readBody(req)) : Object.fromEntries(url.searchParams); } catch { return sendJson(res, 400, { error: 'Not understood' }); }
  const port = Number(ask?.port), dir = ask?.dir;
  if (!isAppPort(port) || !readFolders().includes(dir) || (post && !APP_ACTIONS.includes(ask.action))) return sendJson(res, 400, { error: 'Not an app of this folder' });
  let error = '';
  if (post) try { await userApps.act(ask.action, port, dir); } catch (problem) { error = problem.message; }
  const state = await userApps.state(port, dir);
  sendJson(res, 200, { ...state, helper: state.running && (await lookAtApp(port)).helper, error });
}

// The AI's video_look tool. When its step is stopped, the watching stops too.
async function lookAtVideo(req, res) {
  if (req.headers.origin || !/^application\/json/.test(req.headers['content-type'] || '')) return sendJson(res, 403, { error: 'Not allowed' });
  const gone = new AbortController();
  res.on('close', () => { if (!res.writableFinished) gone.abort(); });
  try {
    const found = await video.look(JSON.parse(await readBody(req)), { folders: readFolders(), signal: gone.signal });
    if (!res.destroyed) sendJson(res, 200, found);
  } catch (error) { if (!res.headersSent && !res.destroyed) sendJson(res, 400, { error: error.message }); }
}
// The user starts or pauses the download with which Lufas can hear. Only this page may send it.
async function changeHearing(req, res) {
  if (!fromUser(req)) return sendJson(res, 403, { error: "The AI's browser has Lufas open. Close that tab in the Browser column and try again." });
  const { action } = JSON.parse(await readBody(req));
  if (action === 'download') hearing.download(); else if (action === 'pause') hearing.pause();
  sendJson(res, 200, hearing.state());
}

const server = http.createServer(async (req, res) => {
  // Refuse other sites that try to reach this page through the browser.
  const origin = req.headers.origin;
  if (!ALLOWED_HOSTS.has(req.headers.host) || (origin && !ALLOWED_HOSTS.has(origin.replace(/^http:\/\//, '')))) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const route = url.pathname;
    if (route.startsWith('/oc/')) return proxy(req, res, url);
    if (route.startsWith('/online/')) return await online.pass(req, res, url, chatModels.inMenu);
    if (req.method === 'GET' && Object.hasOwn(FILES, route)) {
      const [file, type] = FILES[route];
      res.writeHead(200, {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'Content-Security-Policy': CSP,
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(fs.readFileSync(path.join(__dirname, file)));
    }
    if (req.method === 'GET' && route === '/api/sessions') return sendJson(res, 200, await listSessions());
    if (req.method === 'GET' && route === '/api/apps') return sendJson(res, 200, await listApps());
    if (req.method === 'GET' && route === '/api/running') return sendJson(res, 200, await runningApps(url.searchParams.get('names') || ''));
    if (['GET', 'POST'].includes(req.method) && route === '/api/app') return await appRequest(req, res, url);
    if (req.method === 'GET' && route === '/api/models') {
      // Without Ollama, the other models still work. The menu then says why its models cannot run.
      let names = [], off = '';
      try { names = await listModels(); } catch {
        names = addModel.namesWhileClosed(); // they can be chosen: Ollama is started with the next message
        if (!names.length) off = addModel.whyOff();
      }
      return sendJson(res, 200, { names: [...names, ...strata.models()], off });
    }
    if (req.method === 'GET' && route === '/api/add-model') return sendJson(res, 200, await addModel.state());
    const change = /^\/api\/add-model\/([a-z]+)$/.exec(route);
    if (req.method === 'POST' && change && chatModels.ACTIONS.includes(change[1])) return await changeModels(req, res, change[1]);
    if (req.method === 'GET' && route === '/api/artifacts') return sendJson(res, 200, artifacts.list());
    const code = /^\/api\/artifacts\/([a-z0-9-]+)\/(\d{1,6})\/code$/.exec(route);
    if (req.method === 'GET' && code) {
      const html = artifacts.readHtml(code[1], Number(code[2]));
      return html === null ? sendJson(res, 404, { error: 'Artifact not found' }) : sendJson(res, 200, { code: html });
    }
    if (req.method === 'GET' && route === '/api/script') return readScript(res, url.searchParams.get('dir'), url.searchParams.get('file') || '');
    const plan = /^\/api\/artifacts\/([a-z0-9-]+)\/(\d{1,6})\/plan$/.exec(route);
    if (req.method === 'GET' && plan) {
      const found = artifacts.readPlan(plan[1], Number(plan[2]));
      return found ? sendJson(res, 200, found) : sendJson(res, 404, { error: 'Plan not found' });
    }
    const download = /^\/api\/artifacts\/([a-z0-9-]+)\/(\d{1,6})$/.exec(route);
    if (req.method === 'GET' && download) {
      const made = madeFile(download[1], Number(download[2]));
      if (made) return sendMedia(req, res, made);
      return downloadArtifact(res, download[1], Number(download[2]));
    }
    const printed = /^\/api\/artifacts\/([a-z0-9-]+)\/(\d{1,6})\/pdf$/.exec(route);
    if (req.method === 'GET' && printed) return await downloadPdf(res, printed[1], Number(printed[2]));
    if (req.method === 'POST' && route === '/api/artifacts/pdf') return await savePdf(req, res);
    const model = /^\/api\/artifacts\/([a-z0-9-]+)\/(\d{1,6})\/3d$/.exec(route);
    if (req.method === 'GET' && model) return downloadModel(res, model[1], Number(model[2]));
    if (req.method === 'GET' && route === '/api/browser') return sendJson(res, 200, browser.state());
    if (req.method === 'GET' && route === '/api/browser/stream') return browser.watch(res, (url.searchParams.get('chat') || '').slice(0, 80), url.searchParams.has('real'));
    if (req.method === 'POST' && route === '/api/browser/check') return await humanCheck(req, res);
    if (req.method === 'POST' && route === '/api/browser/human') return await humanAnswer(req, res);
    if (req.method === 'POST' && route === '/api/browser/input') return await browserInput(req, res);
    if (req.method === 'GET' && route === '/api/3d') return sendJson(res, 200, await models3d.state());
    if (req.method === 'POST' && route === '/api/3d/pick') return await pick3d(req, res);
    if (req.method === 'POST' && route === '/api/3d/region') return await pickRegion(req, res);
    if (req.method === 'POST' && route === '/api/3d/download') return await download3d(req, res);
    if (req.method === 'POST' && route === '/api/3d/pause') return await pause3d(req, res);
    if (req.method === 'POST' && route === '/api/3d/delete') return await delete3d(req, res);
    if (req.method === 'POST' && route === '/api/3d/picture') return await savePicture3d(req, res);
    if (req.method === 'POST' && route === '/api/3d/make') return await make3d(req, res);
    if (req.method === 'POST' && route === '/api/3d/cancel') return await cancel3d(req, res);
    if (req.method === 'POST' && route === '/api/3d/dismiss') return await dismiss3d(req, res);
    const action = /^\/api\/3d\/(key|forget-key|confirm)$/.exec(route);
    if (req.method === 'POST' && action) return await tripo3d(req, res, action[1]);
    if (req.method === 'GET' && route === '/api/make-video') return sendJson(res, 200, videoMaker.state(readFolders()));
    const madeVideo = /^\/api\/make-video\/file\/([0-9a-f]{12}\.mp4)$/.exec(route);
    if (req.method === 'GET' && madeVideo) return sendMedia(req, res, artifacts.mediaFile(madeVideo[1]));
    const oneClip = /^\/api\/make-video\/clip\/([a-z0-9-]+)$/.exec(route);
    if (req.method === 'GET' && oneClip) return sendMedia(req, res, videoMaker.clip(oneClip[1]));
    const watched = /^\/api\/make-video\/original\/([a-z0-9-]+)$/.exec(route);
    if (req.method === 'GET' && watched) return await videoMaker.original(watched[1], readFolders()).then(facts => sendJson(res, 200, facts), error => sendJson(res, 400, { error: error.message }));
    const videoAction = /^\/api\/make-video\/(make|animate|join|trim|sort|folder|cancel|dismiss)$/.exec(route);
    if (req.method === 'POST' && videoAction) return await makeVideo(req, res, videoAction[1]);
    if (req.method === 'GET' && route === '/api/references') return sendJson(res, 200, { references: references.list() });
    const refPicture = /^\/api\/references\/picture\/([0-9a-f]{8})$/.exec(route), refFile = refPicture && references.pictureFile(refPicture[1]);
    if (req.method === 'GET' && refPicture) return sendMedia(req, res, refFile ? { file: refFile, type: 'image/jpeg' } : null);
    const refAction = /^\/api\/references\/(save|remove)$/.exec(route);
    if (req.method === 'POST' && refAction) return await changeReferences(req, res, refAction[1]);
    const askedFor = /^\/api\/asked\/([a-z0-9-]+)$/.exec(route);
    if (req.method === 'GET' && askedFor) return sendJson(res, 200, { asked: references.asked(askedFor[1]) });
    if (req.method === 'GET' && route === '/api/make-music') return sendJson(res, 200, musicMaker.state(readFolders()));
    const madeSong = /^\/api\/make-music\/file\/([0-9a-f]{12}\.mp3)$/.exec(route);
    if (req.method === 'GET' && madeSong) return sendMedia(req, res, artifacts.mediaFile(madeSong[1]));
    const musicAction = /^\/api\/make-music\/(song|make|get|pause|cancel|dismiss)$/.exec(route);
    if (req.method === 'POST' && musicAction) return await makeMusic(req, res, musicAction[1]);
    if (req.method === 'GET' && route === '/api/video') return sendJson(res, 200, { hearing: hearing.state(), now: video.now() });
    if (req.method === 'POST' && route === '/api/video/look') return await lookAtVideo(req, res);
    if (req.method === 'POST' && route === '/api/video/hearing') return await changeHearing(req, res);
    if (req.method === 'POST' && route === '/api/helper') return await startHelper(req, res);
    if (req.method === 'GET' && route === '/api/run') return sendJson(res, 200, { run: RUN, page: pageMark() });
    if (route === '/api/use-apps' && ['GET', 'POST'].includes(req.method)) return await useAppsRequest(req, res, url);
    if (req.method === 'POST' && route === '/api/use-apps/step') return await useAppsStep(req, res);
    if (route === '/api/changes' && ['GET', 'POST'].includes(req.method)) return await changesRequest(req, res, url);
    if (route === '/api/notes' && ['GET', 'POST'].includes(req.method)) return await notesRequest(req, res, url);
    if (route === '/api/undo' || route === '/api/redo') return await undoRequest(req, res, url, route.slice(5));
    if (req.method === 'POST' && route === '/api/prepare') return await prepareModel(req, res);
    const folderAction = { '/api/folders': 'add', '/api/folders/remove': 'remove', '/api/folders/new': 'new', '/api/browse': 'browse' }[route];
    if (req.method === 'POST' && folderAction) return await folderRequest(req, res, folderAction);
    if (req.method === 'POST' && route === '/api/attach') return await attachFile(req, res, url);
    res.writeHead(404);
    res.end('Not found');
  } catch (error) {
    if (!res.headersSent) sendJson(res, 500, { error: error.message });
  }
});

// The desktop window started this program. When the window closes, the graphics card is freed too.
if (process.send) process.on('disconnect', async () => {
  musicMaker.cancel();
  videoMaker.cancel();
  videoMaker.stop();
  await Promise.race([qwen4.unload(), new Promise(done => setTimeout(done, 20000))]).catch(() => {});
  process.exit();
});

artifactServer.listen(ARTIFACT_PORT, '127.0.0.1');
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Lufas: http://127.0.0.1:${PORT}`);
  if (!process.env.NO_BROWSER) browser.start();
});
