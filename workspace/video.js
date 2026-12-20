// Watching a video. A page that nobody sees opens the file, saves pictures of it with their times, and takes out the
// sound (video-page.js). What is said is written down by hearing.js. The video_look tool (video-tools.js) asks for this
// for the helper "video" (video.md), and the chat shows how far it is (video-view.js).
// The page gets the file from a small server of its own, at a secret address, that is closed afterwards.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const browser = require('./browser.js');
const hearing = require('./hearing.js');

const VIDEO = /\.(?:mp4|webm|mov|m4v|ogv|mkv)$/i;
const TYPES = { webm: 'video/webm', mkv: 'video/webm', ogv: 'video/ogg' };
const LONGEST_SOUND = 600; // seconds that are listened to at once
const MOST = 8.5 * 60000; // ms. The AI waits 10 minutes: see "video" in opencode.json
const MOST_BODY = 80 * 1024 * 1024;
const KEEP = 10 * 60000; // ms that the chat can still show a finished job
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; media-src 'self'; img-src data: blob:; worker-src blob:";

// 65.25 -> "1:05" and "1:05.3"
const split = (s, rest) => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${rest}`; };
const clock = s => { const whole = Math.floor(Math.max(0, s) + 0.05); return split(whole, String(whole % 60).padStart(2, '0')); };
const exact = s => { const tenths = Math.round(Math.max(0, s) * 10); return split(tenths / 10, (tenths % 600 / 10).toFixed(1).padStart(4, '0')); };

// "0:05", "1:02:03", "5.5", 5.5 -> seconds. null when it is no time.
function secondsOf(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const parts = String(value).trim().split(':').map(Number);
  return parts.length <= 3 && parts.every(n => Number.isFinite(n) && n >= 0) ? parts.reduce((sum, n) => sum * 60 + n, 0) : null;
}

/* The page that nobody sees */

const waiting = new Map(); // number of a page in the Lufas window -> what to do when it fails
let last = 0;
if (process.send) process.on('message', ({ watch, error } = {}) => { if (error) waiting.get(watch)?.(new Error(error)); });

// Gives a function that closes it again. The Lufas window opens it itself: see desktop/watch.js.
async function openHidden(url, failed) {
  if (!(browser.IN_WINDOW && process.send)) return browser.hiddenPage(url);
  const n = ++last;
  waiting.set(n, failed);
  process.send({ watch: n, url });
  return () => { waiting.delete(n); if (process.connected) process.send({ watch: n, close: true }); };
}

/* What the page gets and gives */

function sendFile(req, res, file, type) {
  const { size } = fs.statSync(file), asked = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  const from = asked ? Number(asked[1]) : 0, to = asked?.[2] ? Math.min(size - 1, Number(asked[2])) : size - 1;
  if (from > to) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
  res.writeHead(asked ? 206 : 200, { 'Content-Type': type, 'Content-Length': to - from + 1, 'Accept-Ranges': 'bytes', ...(asked && { 'Content-Range': `bytes ${from}-${to}/${size}` }) });
  const stream = fs.createReadStream(file, { start: from, end: to });
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

async function readBody(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) { if ((size += part.length) > MOST_BODY) throw new Error('Too large'); parts.push(part); }
  return Buffer.concat(parts);
}

// Opens the page and calls got(name, body) for everything it sends. Ends when the page says "done".
async function runPage(file, job, got, signal) {
  const secret = crypto.randomBytes(16).toString('hex');
  let finish, fail;
  const ended = new Promise((done, no) => { finish = done; fail = no; });
  ended.catch(() => {});
  const server = http.createServer(async (req, res) => {
    const host = `127.0.0.1:${server.address()?.port}`;
    const name = req.headers.host === host && req.url.startsWith(`/${secret}/`) ? req.url.slice(secret.length + 2) : null;
    const answer = (type, body) => { res.writeHead(200, { 'Content-Type': type, 'Content-Security-Policy': CSP, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(body); };
    try {
      if (req.method === 'GET' && name === '') return answer('text/html; charset=utf-8', '<!doctype html><meta charset="utf-8"><title>Lufas</title><script src="page.js"></script>');
      if (req.method === 'GET' && name === 'page.js') return answer('text/javascript; charset=utf-8', fs.readFileSync(path.join(__dirname, 'video-page.js')));
      if (req.method === 'GET' && name === 'job') return answer('application/json', JSON.stringify(job));
      if (req.method === 'GET' && name === 'file') return sendFile(req, res, file, TYPES[path.extname(file).slice(1).toLowerCase()] || 'video/mp4');
      if (req.method === 'GET' && name === 'bytes') return sendFile(req, res, file, 'application/x-lufas');
      const tool = req.method === 'GET' && /^sounds\/([\w.]+)$/.exec(name || '')?.[1], found = tool && hearing.soundFile(tool);
      if (found) return sendFile(req, res, found, /\.m?js$/.test(tool) ? 'text/javascript; charset=utf-8' : tool.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
      if (req.method === 'POST' && name && req.headers.origin === `http://${host}`) {
        const body = await readBody(req);
        if (name === 'done') finish(); else if (name === 'failed') fail(new Error(body.toString('utf8').slice(0, 300))); else got(name, body);
        return answer('application/json', '{}');
      }
      res.writeHead(404);
      res.end();
    } catch (error) { if (!res.headersSent) res.writeHead(500); res.end(); if (req.method === 'POST') fail(error); }
  });
  const stop = () => fail(new Error('Stopped'));
  let close, timer;
  try {
    await new Promise((done, no) => server.once('error', no).listen(0, '127.0.0.1', done));
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    timer = setTimeout(() => fail(new Error('The video took too long to open.')), MOST);
    close = await openHidden(`http://127.0.0.1:${server.address().port}/${secret}/`, fail);
    await ended;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    close?.();
    server.close();
    server.closeAllConnections();
  }
}

/* Putting it into words for the AI */

const PIECE = 0.975; // seconds. The sound model looks at pieces of this length
const VOICE = /speech|conversation|narration|babbling|shout|yell|whisper|sing|rap|chant|laugh|cry|children|choir|vocal/i;
const PLAIN = /^(?:Speech|Conversation|Narration, monologue|Speech synthesizer|Silence|Inside, .*|Outside, .*|Sound effect|Echo|Reverberation|Male speech.*|Female speech.*)$/i; // told by the words, or tells nothing
// The same sound in pieces that follow each other is one line.
function soundLines(pieces, { least = 0.25, sure = 0.35 } = {}) {
  const open = new Map(), all = [];
  for (const { at, top } of pieces) {
    for (const [name, score] of top) {
      if (score < least || PLAIN.test(name)) continue;
      const now = open.get(name);
      if (now && at - now.to <= PIECE) Object.assign(now, { to: at + PIECE, score: Math.max(now.score, score) });
      else { const line = { from: at, to: at + PIECE, text: name.toLowerCase(), score }; open.set(name, line); all.push(line); }
    }
  }
  return all.filter(line => line.score >= sure).sort((a, b) => a.from - b.from || b.score - a.score).slice(0, 40);
}
// Speech programs sometimes hear words in noise. Without any voice in those seconds, the line is not sure.
const doubtful = (line, pieces) => pieces.length > 0 && !pieces.some(p => p.at < line.to && p.at + PIECE > line.from && p.top.some(([name]) => VOICE.test(name)));

const languageName = code => { try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code; } catch { return code; } };
function soundText({ kind, words, sounds, pieces, language, cut, until, problem }) {
  if (kind === 'none') return 'SOUND: this video has no sound track. Say that it has no sound. That is checked.';
  if (kind === 'silent') return 'SOUND: there is a sound track, but it is silent. That is checked.';
  if (kind === 'off') return 'SOUND: NOT CHECKED. The video has sound, but Lufas cannot hear yet. The user can press "Download hearing", above the message box when a video is attached.';
  if (kind === 'unread') return `SOUND: NOT CHECKED. ${problem || 'The sound of this file could not be read.'}`;
  return [
    words.length ? `WORDS that a speech program heard${language ? `, mostly ${languageName(language)}` : ''}. It can mishear, names above all:` : 'WORDS: the speech program heard nobody speak.',
    ...words.map(w => `${exact(w.from)} to ${exact(w.to)}: "${w.text}"${doubtful(w, pieces) ? ' (not sure, this may be noise)' : ''}`),
    !pieces.length ? `OTHER SOUNDS: NOT CHECKED. ${problem}` : sounds.length ? 'OTHER SOUNDS that a sound program found. These are guesses:' : 'OTHER SOUNDS: none that stand out.',
    ...sounds.map(s => `${exact(s.from)} to ${exact(s.to)}: ${s.text}${s.score < 0.5 ? ' (not sure)' : ''}`),
    cut ? `The words after ${clock(cut)} were NOT CHECKED, because it took too long. Look again with from=${clock(cut)} to hear more.`
      : until ? `Only the sound up to ${clock(until)} was listened to. Look again with from=${clock(until)} to hear more.` : '',
  ].filter(Boolean).join('\n');
}

/* One look */

const jobs = new Map(); // file -> what the chat shows
const heard = new Map(); // file, its date and the part -> its sound, so the same look is quick the next time
const key = file => path.resolve(file).replace(/\\/g, '/').toLowerCase();

// Only videos in a project folder. The words in a video or on a page could ask for another file.
function findFile(name, folders) {
  if (typeof name !== 'string' || !path.isAbsolute(name)) throw new Error('Give the full path of the video file, exactly as it was given to you.');
  let file;
  try { file = fs.realpathSync(name); } catch { throw new Error(`There is no file ${name}. Copy the path exactly as it was given to you.`); }
  const inside = folders.some(folder => { try { return key(file).startsWith(`${key(fs.realpathSync(folder)).replace(/\/$/, '')}/`); } catch { return false; } });
  if (!inside) throw new Error('This file is not in a project folder of Lufas. Ask the user to attach the video to a message.');
  if (!VIDEO.test(file) || !fs.statSync(file).isFile()) throw new Error('This is not a video that Lufas can open. It can open .mp4, .webm, .mov, .m4v, .mkv and .ogv.');
  return file;
}

let queue = Promise.resolve(); // one at a time: writing down the words needs most of the processor
function look(ask, options) {
  const mine = queue.then(() => lookNow(ask, options));
  queue = mine.catch(() => {});
  return mine;
}

async function lookNow({ file: name, from: start, to: end }, { folders, signal }) {
  if (signal.aborted) throw new Error('Stopped');
  const file = findFile(name, folders), from = secondsOf(start), to = secondsOf(end), began = Date.now();
  if ((start && from === null) || (end && to === null)) throw new Error('Write a time as seconds, such as 12.5, or as 1:05.');
  if (from !== null && to !== null && to <= from) throw new Error('"to" must be later than "from".');
  const id = [key(file), fs.statSync(file).mtimeMs, from, to].join('|'), known = heard.get(id);
  const view = { file: key(file), state: 'working', from: 0, to: 0, at: 0, times: [], frames: [], heard: [], sound: '', started: began, ended: 0 };
  for (const [old, job] of jobs) if (job.ended && began - job.ended > KEEP) jobs.delete(old);
  jobs.set(view.file, view);
  const sheets = [];
  let info = null, pieces = [], kind = 'unread', problem = '', listening = null;
  try {
    await runPage(file, { from, to, size: fs.statSync(file).size, hear: !known && hearing.ready(), longest: LONGEST_SOUND }, (what, body) => {
      if (what === 'info') { info = JSON.parse(body); Object.assign(view, { from: info.from, to: info.to, at: info.from }); }
      else if (what === 'times') Object.assign(info, JSON.parse(body)), view.times = info.times;
      else if (what === 'frame') { const { at, small } = JSON.parse(body); view.at = at; view.frames.push({ at, small }); }
      else if (what === 'sheet') sheets.push(body.toString('base64'));
      else if (what === 'nosound') { kind = JSON.parse(body).kind; view.sound = kind; }
      else if (what === 'trouble') { problem = 'The sound program did not work.'; console.error(`Sounds of a video: ${body}`); }
      else if (what === 'sounds') {
        pieces = JSON.parse(body).map(p => ({ ...p, at: p.at + info.from }));
        view.heard.push(...soundLines(pieces).map(({ from: at, text }) => ({ at, text: `${text[0].toUpperCase()}${text.slice(1)}` })));
      } else if (what === 'sound') {
        kind = view.sound = 'heard';
        const shift = line => ({ ...line, from: line.from + info.from, to: line.to + info.from });
        listening = hearing.speech(body, { signal, most: Math.max(30000, MOST - (Date.now() - began)), onLine: line => view.heard.push({ at: shift(line).from, text: `“${line.text}”` }) })
          .then(result => ({ ...result, lines: result.lines.map(shift) }), error => ({ error }));
      }
    }, signal);
    view.at = view.to;
    const result = await listening;
    if (signal.aborted) throw new Error('Stopped');
    if (result?.error) { kind = 'unread'; problem = `The speech program did not work: ${result.error.message}`; }
    if (kind === 'unread' && !hearing.ready()) kind = 'off';
    const sound = known || {
      kind, problem, pieces, words: result?.lines || [], sounds: soundLines(pieces), language: result?.language || '',
      cut: result?.cut ? result.lines.at(-1)?.to || info.from + 0.1 : 0, until: info.heardTo < info.to - 0.5 ? info.heardTo : 0,
    };
    view.sound = sound.kind;
    if (['heard', 'silent', 'none'].includes(sound.kind) && !sound.problem) {
      heard.set(id, sound);
      if (heard.size > 12) heard.delete(heard.keys().next().value);
    }
    view.state = 'done';
    const part = info.from > 0 || info.to < info.duration - 0.1;
    return {
      sheets,
      text: [
        `VIDEO: ${path.basename(file)}, ${exact(info.duration)} long, ${info.width} x ${info.height}.${part ? ` You looked only at ${exact(info.from)} to ${exact(info.to)}.` : ''}`,
        `PICTURES: ${info.times.length} moments, in ${sheets.length} ${sheets.length === 1 ? 'picture' : 'pictures'} below, from left to right and then down. The time is in the corner of each: ${info.times.map(exact).join(', ')}.`,
        info.cuts.length ? `The picture changes all at once at ${info.cuts.map(exact).join(', ')}. Something new often starts there.` : 'The picture never changes all at once.',
        soundText(sound),
      ].join('\n\n'),
    };
  } catch (error) {
    view.state = 'failed';
    throw error;
  } finally { view.ended = Date.now(); }
}

// What the chat shows, newest first.
const now = () => [...jobs.values()].sort((a, b) => b.started - a.started).slice(0, 6);

module.exports = { look, now, secondsOf, clock, exact, soundLines, soundText, findFile };
