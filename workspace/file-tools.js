// The AI's file tools, offered to opencode over MCP (JSON messages, one per line), like artifact-tools.js.
// download: many files at once. The AI downloaded photos one command at a time, which took most of a long build, and
// it saved error pages and the same photo twice without noticing. Only Node built-ins. Nothing but MCP messages may
// be written to stdout.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const AT_ONCE = 4, MOST = 40; // downloads at the same time, and in one call
const MAX_SIZE = 300 * 1024 * 1024;
const WAIT = 60000; // for one file
const AGENT = 'Lufas/0.1 (Windows desktop app; downloads files that the user asked for)'; // some sites refuse an empty one
const PICTURE = /\.(?:jpe?g|png|webp|gif)$/i;

const TOOLS = [{
  name: 'download',
  description: 'Download several files from the web at once, such as photos for a page. Give all of them in one call instead of one command per file. '
    + 'Each file is checked: a picture must really be a picture, and the same file twice is saved only once. Failed files are listed, so you only look for those again.',
  inputSchema: {
    type: 'object',
    properties: {
      files: {
        type: 'array',
        description: `Up to ${MOST} files`,
        items: {
          type: 'object',
          properties: { url: { type: 'string', description: 'The web address of the file itself, not of a page about it' }, file: { type: 'string', description: 'Where to save it: the full path on this PC, such as C:/projects/trip/photos/osaka.jpg' } },
          required: ['url', 'file'],
        },
      },
    },
    required: ['files'],
  },
}];

function pictureType(bytes) {
  if (bytes.length < 12) return '';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg';
  if (bytes.readUInt32BE(0) === 0x89504e47) return 'png';
  if (bytes.toString('latin1', 0, 4) === 'GIF8') return 'gif';
  return bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : '';
}
const sleep = ms => new Promise(done => setTimeout(done, ms));
const kb = n => n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`;

// One file. Returns its bytes, or throws a short reason. A site that says "too many requests" gets a pause.
async function fetchOne(url) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try { res = await fetch(url, { headers: { 'User-Agent': AGENT, Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(WAIT) }); }
    catch (error) { if (attempt < 3) { await sleep(2000 * attempt); continue; } throw new Error(error.name === 'TimeoutError' ? 'took longer than a minute' : 'the site could not be reached'); }
    if ((res.status === 429 || res.status === 503) && attempt < 4) {
      const asked = Number(res.headers.get('retry-after'));
      await sleep(Math.min(asked > 0 ? asked * 1000 : 3000 * 2 ** (attempt - 1), 30000));
      continue;
    }
    if (!res.ok) throw new Error(`the site answered ${res.status}${res.status === 429 ? ', too many requests. Try again later or use another site' : res.status === 404 ? ', not found' : res.status === 403 ? ', not allowed' : ''}`);
    if (Number(res.headers.get('content-length')) > MAX_SIZE) throw new Error('it is larger than 300 MB');
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_SIZE) throw new Error('it is larger than 300 MB');
    return { bytes, type: res.headers.get('content-type') || '' };
  }
}

// Wikimedia Commons, where most free photos come from, makes copies only in some widths and refuses others, such as
// 800. A full-size original is often many MB and more often refused with "too many requests". So an address there is
// first tried as the nearest allowed width, and then as it was given. A File: page becomes the address of its picture.
const WIDTHS = [250, 330, 500, 960, 1280];
const nearest = w => WIDTHS.reduce((a, b) => Math.abs(b - w) < Math.abs(a - w) ? b : a);
function betterAddress(url) {
  let u;
  try { u = new URL(url); } catch { return url; }
  if (/^(?:upload|thumb)\.wikimedia\.org$/.test(u.hostname)) {
    const thumb = u.pathname.match(/^(\/wikipedia\/[\w-]+\/thumb\/\w\/\w\w\/[^/]+\/)(\d+)px-(.+)$/);
    if (thumb) { u.pathname = `${thumb[1]}${nearest(+thumb[2])}px-${thumb[3]}`; return u.href; }
    const original = u.pathname.match(/^\/wikipedia\/([\w-]+)\/(\w\/\w\w)\/([^/]+\.(?:jpe?g|png|webp))$/i);
    if (original) return `https://upload.wikimedia.org/wikipedia/${original[1]}/thumb/${original[2]}/${original[3]}/1280px-${original[3]}`;
  }
  if (u.hostname === 'commons.wikimedia.org') {
    const page = u.pathname.match(/^\/wiki\/(?:File|Special:FilePath)[:/](.+)$/);
    if (page) return `https://commons.wikimedia.org/wiki/Special:FilePath/${page[1]}?width=${nearest(Number(u.searchParams.get('width')) || 1280)}`;
  }
  return url;
}
const onCommons = url => /^https?:\/\/commons\.wikimedia\.org\/wiki\/(?:File|Special:FilePath)/i.test(url);

async function download(input) {
  let list = input.files;
  if (typeof list === 'string') { try { list = JSON.parse(list); } catch {} } // small models sometimes send the list as text
  if (!Array.isArray(list) || !list.length) throw new Error('"files" must be a list of { url, file }.');
  if (list.length > MOST) throw new Error(`Give at most ${MOST} files in one call. Nothing was downloaded.`);
  const jobs = list.map(item => ({ url: String(item?.url || '').trim(), file: String(item?.file || '').trim() }));
  for (const job of jobs) {
    if (!/^https?:\/\//i.test(job.url)) throw new Error(`"${job.url}" is not a web address. Nothing was downloaded.`);
    if (!job.file) throw new Error(`Say where to save ${job.url}. Nothing was downloaded.`);
    if (!path.isAbsolute(job.file)) throw new Error(`Give the full path for ${job.file}, such as C:/projects/trip/photos/${path.basename(job.file)} . Nothing was downloaded.`);
    job.file = path.resolve(job.file);
  }
  const twice = jobs.map(j => j.file.toLowerCase()).find((f, n, all) => all.indexOf(f) !== n);
  if (twice) throw new Error(`${twice} is in the list twice. Give each file its own name. Nothing was downloaded.`);

  const started = Date.now(), saved = [], failed = [], same = [], seen = new Map(); // content -> file
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const job = jobs[next++];
      try {
        const tries = [...new Set([betterAddress(job.url), job.url])], last = tries[tries.length - 1];
        let got;
        for (const url of tries) {
          try {
            got = await fetchOne(url);
            if (!PICTURE.test(job.file) || pictureType(got.bytes) || url === last) break;
          } catch (error) {
            if (url !== last) continue;
            throw / 404/.test(error.message) && onCommons(job.url) ? new Error('Wikimedia Commons has no file with this name. Search Commons for the real name of a photo first, then use that') : error;
          }
        }
        const { bytes, type } = got;
        if (PICTURE.test(job.file) && !pictureType(bytes)) {
          throw new Error(/html/i.test(type) ? 'the address gives a web page, not the picture itself. Use the address of the image file' : 'it is not a picture');
        }
        const hash = crypto.createHash('sha256').update(bytes).digest('hex');
        if (seen.has(hash)) { same.push(`${job.file} (same as ${seen.get(hash)}, not saved)`); continue; }
        seen.set(hash, job.file);
        fs.mkdirSync(path.dirname(job.file), { recursive: true });
        const part = `${job.file}.part`;
        fs.writeFileSync(part, bytes);
        fs.renameSync(part, job.file);
        saved.push(`${job.file} (${kb(bytes.length)}${PICTURE.test(job.file) && bytes.length > 4 * 1024 * 1024 ? ', too large for an artifact: save a copy at most 1600 pixels wide' : ''})`);
      } catch (error) { failed.push(`${job.url} -> ${error.message}`); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, jobs.length) }, worker));
  const seconds = Math.round((Date.now() - started) / 1000);
  return [`Saved ${saved.length} of ${jobs.length} files in ${seconds} s.`,
    saved.length ? `Saved:\n${saved.join('\n')}` : '',
    same.length ? `The same file as another one in this list, so it shows the same thing. Find another for each:\n${same.join('\n')}` : '',
    failed.length ? `Failed. Look for another address for these, and download only them again:\n${failed.join('\n')}` : ''].filter(Boolean).join('\n\n');
}

async function handle({ method, params = {} }) {
  if (method === 'initialize') return { protocolVersion: params.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'lufas-files', version: '1.0.0' } };
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: TOOLS };
  if (method === 'tools/call') {
    try {
      if (params.name !== 'download') throw new Error(`Unknown tool: ${params.name}`);
      return { content: [{ type: 'text', text: await download(params.arguments || {}) }] };
    } catch (error) { return { isError: true, content: [{ type: 'text', text: error.message }] }; }
  }
  return null;
}

if (require.main === module) {
  readline.createInterface({ input: process.stdin }).on('line', async line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.id === undefined || !message.method) return; // a notification needs no answer
    const result = await handle(message);
    const reply = result ? { result } : { error: { code: -32601, message: `Unknown method: ${message.method}` } };
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, ...reply })}\n`);
  });
}

module.exports = { download };
