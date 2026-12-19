// Saves an artifact as PDF. The Lufas window prints the page itself (desktop/print.js), because its browser cannot do
// that for programs. Opened with start.cmd, the Chrome of browser.js does it.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const browser = require('./browser.js');

const WIDTH = 718; // page pixels between the margins of an A4 page
const MARGIN = 0.4; // inch
const READY = 'window.lufasPrint ? window.lufasPrint() : null'; // print-page.js
const scaleFor = layout => Math.min(1, Math.max(0.4, WIDTH / (Number(layout?.width) || WIDTH)));

const waiting = new Map(); // number of a question to the window -> { done, fail }
let last = 0;
if (process.send) process.on('message', ({ pdf, error } = {}) => {
  const ask = waiting.get(pdf);
  waiting.delete(pdf);
  if (error) ask?.fail(new Error(error)); else ask?.done();
});

async function byWindow(url) {
  const file = path.join(os.tmpdir(), `lufas-${process.pid}-${++last}.pdf`), n = last;
  let timer;
  try {
    await new Promise((done, fail) => {
      waiting.set(n, { done, fail });
      timer = setTimeout(() => { waiting.delete(n); fail(new Error('It took too long.')); }, 60000);
      process.send({ pdf: n, url, file, width: WIDTH, margin: MARGIN, ready: READY });
    });
    return fs.readFileSync(file);
  } finally { clearTimeout(timer); fs.rmSync(file, { force: true }); }
}
const byChrome = url => browser.printPage(url, { width: WIDTH, ready: READY, options: layout => ({
  printBackground: true, preferCSSPageSize: true, paperWidth: 8.27, paperHeight: 11.69, scale: scaleFor(layout),
  marginTop: MARGIN, marginBottom: MARGIN, marginLeft: MARGIN, marginRight: MARGIN,
}) });

let queue = Promise.resolve(); // one at a time
function make(url) {
  const job = queue.then(() => (browser.IN_WINDOW && process.send ? byWindow(url) : byChrome(url)));
  queue = job.catch(() => {});
  return job;
}

const nameFor = (title, version) => `${String(title).replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '') || 'Artifact'} (version ${version}).pdf`;

// For the AI: into Downloads, next to what is there, never over it.
function keep(bytes, name, folder = process.env.LUFAS_DOWNLOADS || path.join(os.homedir(), 'Downloads')) {
  const to = fs.existsSync(folder) ? folder : os.homedir();
  for (let n = 1; ; n++) {
    const file = path.join(to, n === 1 ? name : name.replace(/\.pdf$/, ` ${n}.pdf`));
    try { fs.writeFileSync(file, bytes, { flag: 'wx' }); return file; } catch (error) { if (error.code !== 'EEXIST' || n > 200) throw error; }
  }
}

module.exports = { make, nameFor, keep };
