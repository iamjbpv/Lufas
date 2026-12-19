// Turns an artifact page into a PDF file, in a window that nobody sees. workspace/pdf.js asks for it.
const fs = require('fs');
const { BrowserWindow, session } = require('electron');

const PAGE = /^http:\/\/127\.0\.0\.1:5162\/print\/[a-z0-9-]+\/\d{1,6}$/;
const OWN = /^(?:http:\/\/127\.0\.0\.1:5162\/|data:|blob:|about:)/;

async function print({ url, file, width, margin, ready }) {
  if (!PAGE.test(url)) throw new Error('This page cannot be saved as PDF.');
  const own = session.fromPartition('lufas-print');
  own.webRequest.onBeforeRequest((details, answer) => answer({ cancel: !OWN.test(details.url) }));
  own.setPermissionRequestHandler((contents, permission, answer) => answer(false));
  const win = new BrowserWindow({ show: false, width, height: 1000, useContentSize: true, webPreferences: { session: own, nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    await win.loadURL(url);
    let layout = null;
    for (let i = 0; !layout && i < 100; i++) {
      layout = await win.webContents.executeJavaScript(ready);
      if (!layout) await new Promise(done => setTimeout(done, 200));
    }
    if (!layout) throw new Error('The page did not load.');
    const scale = Math.min(1, Math.max(0.4, width / (Number(layout.width) || width)));
    fs.writeFileSync(file, await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, pageSize: 'A4', scale, margins: { top: margin, bottom: margin, left: margin, right: margin } }));
  } finally { win.destroy(); }
}

module.exports = { print };
