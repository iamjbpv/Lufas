// The real browser of the Browser tab. Each page is a view inside this window, run by Electron's own Chromium.
// The AI's browser tool and workspace/browser.js control the pages through one address on this PC, the same way as
// Chrome. This file stands in between, so they reach only these pages and never the window of Lufas itself.
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { app, session, WebContentsView, BrowserWindow } = require('electron');

const PARKED = { x: 0, y: 0, width: 1280, height: 720 }; // on screen in the hidden window, so the page keeps animating
const PORT_OF = /^\w+:\/\/[^/?#]*:(\d+)(?:[/?#]|$)/;

// partition: the name of a separate store for cookies and logins. Without "persist:" it is empty at every start.
function create({ port, partition, blockedPorts, onUser }) {
  const portFile = path.join(app.getPath('userData'), 'DevToolsActivePort');
  fs.rmSync(portFile, { force: true }); // from the last time
  const views = new Map(); // target id -> view
  const openers = new Map(); // target id -> the page that opened it
  const clients = new Set();
  let holder = null; // the window the pages are in
  let park = null; // an invisible on-screen window for pages that are not shown
  let place = null; // where the Browser tab is: { id, x, y, width, height }, or null when it cannot be seen
  let injected = 0; // when a program last clicked or typed

  /* Pages */

  function pages() {
    const own = session.fromPartition(partition);
    if (own.ready) return own;
    own.ready = true;
    own.setUserAgent(own.getUserAgent().replace(/ (?:Electron|lufas-desktop|Lufas)\/\S+/g, ''));
    own.setPermissionRequestHandler((contents, permission, answer) => answer(['fullscreen', 'clipboard-sanitized-write'].includes(permission)));
    own.setPermissionCheckHandler((contents, permission) => ['fullscreen', 'clipboard-sanitized-write'].includes(permission));
    // No page here may reach Lufas itself, the engine or the control address, whatever name it uses for this PC.
    own.webRequest.onBeforeRequest((details, answer) => {
      const at = PORT_OF.exec(details.url)?.[1];
      answer({ cancel: Boolean(at) && [port, chromePort(), ...blockedPorts].includes(Number(at)) });
    });
    // Only the user can save a file, and only from the page being shown.
    own.on('will-download', (event, item, contents) => { if (views.get(place?.id)?.webContents !== contents || Date.now() - injected < 2000) event.preventDefault(); });
    return own;
  }

  const idOf = async contents => {
    contents.debugger.attach('1.3');
    try { return (await contents.debugger.sendCommand('Target.getTargetInfo')).targetInfo.targetId; } finally { contents.debugger.detach(); }
  };

  function adopt(view) {
    view.setBackgroundColor('#ffffff');
    mount(view, parked(), PARKED);
    const { webContents: contents } = view;
    contents.setBackgroundThrottling(false);
    contents.setWindowOpenHandler(() => ({ action: 'allow', createWindow: options => {
      const next = new WebContentsView({ ...options, webPreferences: preferences() });
      openView(next, view);
      return next.webContents;
    } }));
    // Keys for the page. Without this, F5 would reload Lufas.
    contents.on('before-input-event', (event, key) => {
      if (key.type !== 'keyDown') return;
      const history = contents.navigationHistory;
      if (key.key === 'F5' || key.control && key.key.toLowerCase() === 'r') contents.reload();
      else if (key.alt && key.key === 'ArrowLeft') history.goBack();
      else if (key.alt && key.key === 'ArrowRight') history.goForward();
      else if (key.shift && key.key === 'Escape') holder.webContents.focus();
      else return;
      event.preventDefault();
    });
    // Tells clicks and keys of the user from those of the AI.
    contents.on('input-event', (event, input) => {
      if (['mouseDown', 'rawKeyDown', 'keyDown'].includes(input.type) && Date.now() - injected > 400) onUser();
    });
    // A page's question is answered in the Browser tab or by the AI, so Electron must not open its own box as well.
    // This event has no public name: check it again after an Electron update.
    if (contents.listenerCount('-run-dialog')) {
      contents.removeAllListeners('-run-dialog');
      contents.on('-run-dialog', (info, answer) => { contents.question = answer; }); // kept, or the page would stop waiting
    }
    contents.on('will-prevent-unload', event => event.preventDefault()); // a page cannot refuse to close
    contents.once('destroyed', () => {
      for (const [id, v] of views) if (v === view) { views.delete(id); openers.delete(id); }
      try { view.host?.contentView.removeChildView(view); } catch {}
    });
  }
  const preferences = () => ({ session: pages(), nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false, focusOnNavigation: false });

  async function openView(view, opener) {
    adopt(view);
    const id = await idOf(view.webContents);
    const from = [...views].find(([, v]) => v === opener)?.[0];
    if (from) openers.set(id, from);
    views.set(id, view);
    await Promise.all([...clients].map(client => client.added(id)));
    return id;
  }
  async function newPage(url) {
    const view = new WebContentsView({ webPreferences: preferences() });
    view.webContents.loadURL('about:blank').catch(() => {});
    const id = await openView(view);
    if (url && url !== 'about:blank') view.webContents.loadURL(url).catch(() => {});
    return id;
  }
  function closePage(id) {
    const view = views.get(id);
    if (!view) return false;
    view.webContents.close();
    return true;
  }

  // A page parked off screen does not paint, and websites can tell. An invisible window that is still shown
  // keeps every page in it running like a normal visible tab, without putting it over Lufas.
  function parked() {
    if (park && !park.isDestroyed()) return park;
    park = new BrowserWindow({
      show: false, width: PARKED.width, height: PARKED.height, x: 0, y: 0,
      skipTaskbar: true, focusable: false, hasShadow: false, opacity: 0, title: 'Lufas',
    });
    park.setIgnoreMouseEvents(true);
    park.on('closed', () => { park = null; });
    park.showInactive();
    return park;
  }

  function mount(view, target, bounds) {
    if (view.host !== target) {
      try { view.host?.contentView.removeChildView(view); } catch {}
      target.contentView.addChildView(view);
      view.host = target;
    }
    view.setBounds(bounds);
  }

  function arrange() {
    const away = parked();
    for (const [id, view] of views) {
      const on = Boolean(place) && place.id === id;
      view.setBorderRadius(on ? 10 : 0);
      if (on) mount(view, holder, { x: place.x, y: place.y, width: place.width, height: place.height });
      else mount(view, away, PARKED);
    }
  }

  /* The control address */

  let chromeAt = null;
  function chromePort() {
    if (chromeAt) return chromeAt;
    try { chromeAt = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]) || null; } catch {}
    return chromeAt;
  }
  const chromeSocket = async () => (await (await fetch(`http://127.0.0.1:${chromePort()}/json/version`)).json());

  function clean(info) {
    return openers.has(info.targetId) ? { ...info, openerId: openers.get(info.targetId) } : info;
  }

  // One connected program. Messages for a page pass through. Messages about pages are checked first.
  function serve(link, url) {
    const up = new WebSocket(url);
    const early = [];
    const mine = new Map(); // ids of this file's own calls -> what to do with the answer
    const asked = new Map(); // ids of calls whose answer needs a change
    let own = -1, attachAll = false;
    const toChrome = message => { const text = JSON.stringify(message); if (up.readyState === 1) up.send(text); else early.push(text); };
    const call = (method, params) => new Promise(done => { const id = own--; mine.set(id, done); toChrome({ id, method, params }); });
    const join = targetId => call('Target.attachToTarget', { targetId, flatten: true });
    const client = {
      discover: false,
      async added(id) {
        if (client.discover) {
          const { result } = await call('Target.getTargetInfo', { targetId: id });
          if (result) link.send(JSON.stringify({ method: 'Target.targetCreated', params: { targetInfo: clean(result.targetInfo) } }));
        }
        if (attachAll) await join(id);
      },
    };
    clients.add(client);
    up.onopen = () => { for (const text of early.splice(0)) up.send(text); };
    up.onclose = () => link.close();
    up.onerror = () => link.close();
    link.onclose = () => { clients.delete(client); up.close(); };

    link.onmessage = async text => {
      const message = JSON.parse(text);
      const { id, method, params = {}, sessionId } = message;
      const answer = result => link.send(JSON.stringify({ id, result, ...(sessionId && { sessionId }) }));
      const refuse = why => link.send(JSON.stringify({ id, error: { code: -32000, message: why }, ...(sessionId && { sessionId }) }));
      if (params.targetId && !views.has(params.targetId) && /^Target\./.test(method)) return refuse('No target with given id found');
      if (method === 'Target.createTarget') return answer({ targetId: await newPage(params.url) });
      if (method === 'Target.closeTarget') return answer({ success: closePage(params.targetId) });
      if (method === 'Target.exposeDevToolsProtocol') return refuse('Not allowed');
      if (method === 'Page.bringToFront') return answer({}); // it would pull Lufas in front of the user's other programs
      if (/^Input\./.test(method)) injected = Date.now();
      if (sessionId) return toChrome(message);
      if (method === 'Target.setAutoAttach') {
        attachAll = params.autoAttach;
        if (attachAll) await Promise.all([...views.keys()].map(join));
        return answer({});
      }
      if (method === 'Target.setDiscoverTargets') {
        client.discover = params.discover;
        toChrome(message);
        return;
      }
      if (method === 'Target.getTargets') { asked.set(id, result => ({ targetInfos: result.targetInfos.filter(t => views.has(t.targetId)).map(clean) })); return toChrome(message); }
      if (method === 'Target.activateTarget' || method === 'Browser.setDownloadBehavior') return answer({});
      if (['Browser.getVersion', 'Target.attachToTarget', 'Target.detachFromTarget', 'Target.getTargetInfo'].includes(method)) return toChrome(message);
      refuse(`${method} is not available here`);
    };

    up.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.id < 0) { mine.get(message.id)?.(message); mine.delete(message.id); return; }
      if (message.id !== undefined && asked.has(message.id) && !message.sessionId) {
        const change = asked.get(message.id);
        asked.delete(message.id);
        return link.send(JSON.stringify(message.result ? { ...message, result: change(message.result) } : message));
      }
      if (!message.sessionId && /^Target\./.test(message.method || '')) {
        const { targetInfo } = message.params;
        if (['Target.targetCreated', 'Target.targetInfoChanged', 'Target.attachedToTarget'].includes(message.method) && !views.has(targetInfo.targetId)) return;
        if (targetInfo) message.params.targetInfo = clean(targetInfo);
        return link.send(JSON.stringify(message));
      }
      link.send(data);
    };
  }

  const server = http.createServer(async (req, res) => {
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || '') || req.headers.origin) { res.writeHead(403); return res.end(); }
    if (!/^\/json\/version\/?$/.test(req.url)) { res.writeHead(404); return res.end(); }
    try {
      const { Browser, 'User-Agent': agent, 'Protocol-Version': protocol } = await chromeSocket();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ Browser, 'User-Agent': agent, 'Protocol-Version': protocol, webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/lufas` }));
    } catch { res.writeHead(503); res.end(); }
  });
  server.on('upgrade', async (req, socket) => {
    // Websites always send an origin, programs on this PC do not.
    if (req.headers.origin || req.url !== '/devtools/browser/lufas' || !req.headers['sec-websocket-key']) return socket.destroy();
    let url;
    try { url = (await chromeSocket()).webSocketDebuggerUrl; } catch { return socket.destroy(); }
    const key = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
    serve(talk(socket), url);
  });

  return {
    // False when another program already uses the address, such as the Chrome of start.cmd.
    async start(window) {
      holder = window;
      window.once('closed', () => { try { park?.destroy(); } catch {} });
      parked();
      try { await new Promise((done, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', done); }); } catch { return false; }
      await newPage();
      return true;
    },
    place(next) {
      const left = place?.id !== next?.id && views.get(place?.id)?.webContents.isFocused();
      place = next;
      arrange();
      if (left) holder.webContents.focus();
    },
    // A still picture, for when a menu of Lufas lies over the page.
    picture: async id => { const image = await views.get(id)?.webContents.capturePage(); return image && !image.isEmpty() ? image.toDataURL() : ''; },
    views,
  };
}

// The few parts of the WebSocket protocol that are needed here.
function talk(socket) {
  const link = { onmessage: null, onclose: null, send, close };
  let rest = Buffer.alloc(0), parts = [], closed = false;
  function frame(code, body) {
    const n = body.length;
    const head = n < 126 ? Buffer.from([0x80 | code, n]) : n < 65536 ? Buffer.from([0x80 | code, 126, n >> 8, n & 255]) : Buffer.alloc(10);
    if (n >= 65536) { head[0] = 0x80 | code; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
    if (!closed) socket.write(Buffer.concat([head, body]));
  }
  function send(text) { frame(1, Buffer.from(text)); }
  function close() { if (closed) return; frame(8, Buffer.alloc(0)); socket.end(); over(); }
  function over() { if (closed) return; closed = true; link.onclose?.(); }
  socket.setNoDelay(true);
  socket.on('error', over);
  socket.on('close', over);
  socket.on('data', data => {
    rest = rest.length ? Buffer.concat([rest, data]) : data;
    while (rest.length >= 2) {
      let n = rest[1] & 127, at = 2;
      if (n === 126) { if (rest.length < 4) return; n = rest.readUInt16BE(2); at = 4; }
      else if (n === 127) { if (rest.length < 10) return; n = Number(rest.readBigUInt64BE(2)); at = 10; }
      if (!(rest[1] & 128) || n > 1e8) return socket.destroy();
      if (rest.length < at + 4 + n) return;
      const mask = rest.subarray(at, at + 4), body = Buffer.from(rest.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) body[i] ^= mask[i & 3];
      const code = rest[0] & 15, last = rest[0] & 128;
      rest = rest.subarray(at + 4 + n);
      if (code === 8) return close();
      if (code === 9) { frame(10, body); continue; }
      if (code > 2) continue;
      parts.push(body);
      if (last) { const text = Buffer.concat(parts).toString(); parts = []; link.onmessage?.(text); }
    }
  });
  return link;
}

module.exports = { create };
