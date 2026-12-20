// The page in which a video is watched for the AI, in a window that nobody sees. workspace/video.js asks for it.
const { BrowserWindow, session } = require('electron');

const PAGE = /^http:\/\/127\.0\.0\.1:\d{2,5}\/[0-9a-f]{32}\/$/;
const open = new Map(); // the number that video.js gave -> { win, url }

async function watch({ watch: n, url, close }) {
  if (close) { open.get(n)?.win.destroy(); return; }
  if (!PAGE.test(url)) throw new Error('This page cannot be opened.');
  const own = session.fromPartition('lufas-video');
  own.webRequest.onBeforeRequest((details, answer) => answer({ cancel: !/^(?:data|blob):/.test(details.url) && ![...open.values()].some(page => details.url.startsWith(page.url)) }));
  own.setPermissionRequestHandler((contents, permission, answer) => answer(false));
  const win = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { session: own, nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  open.set(n, { win, url });
  win.on('closed', () => open.delete(n));
  win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  await win.loadURL(url);
}
const closeAll = () => { for (const { win } of [...open.values()]) win.destroy(); };

module.exports = { watch, closeAll };
