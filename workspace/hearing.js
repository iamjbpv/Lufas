// Hearing: what is said in a video, with times. Whisper writes it down on the processor, so the graphics card stays free
// for the chat model. Other sounds, such as clapping, are found by YAMNet inside the page of video-page.js.
// The files are a download that the user starts (hearing.json). Without them, Lufas only sees a video.
'use strict';
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { promisify } = require('util');

const DIR = process.env.HEARING_DIR || path.join(process.env.LUFAS_DATA || path.dirname(__dirname), 'hearing');
const READY = path.join(DIR, 'ready.json');
const { files: FILES } = JSON.parse(fs.readFileSync(path.join(__dirname, 'hearing.json'), 'utf8'));
const TOTAL = FILES.reduce((sum, f) => sum + f.size, 0);
const TRIES = 5;
const at = name => path.join(DIR, ...name.split('/'));
const sizeOf = file => { try { return fs.statSync(file).size; } catch { return 0; } };
const ready = () => fs.existsSync(READY);

/* The download */

let job = null; // { phase: 'downloading' | 'paused' | 'error', error, stop }
const isHere = f => sizeOf(at(f.to)) === f.size || Boolean(f.unpack && fs.existsSync(at(f.unpack)));
const state = () => ({
  ready: ready(), total: TOTAL, phase: ready() ? '' : job?.phase || '', error: job?.error || '',
  done: ready() ? TOTAL : FILES.reduce((sum, f) => sum + (isHere(f) ? f.size : Math.min(f.size, sizeOf(`${at(f.to)}.part`))), 0),
});

async function sha256(file) {
  const hash = crypto.createHash('sha256');
  for await (const part of fs.createReadStream(file)) hash.update(part);
  return hash.digest('hex');
}

// Goes on where a stopped download left off.
async function fetchFile(f, signal) {
  const file = at(f.to), part = `${file}.part`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let tries = 0; sizeOf(part) < f.size;) {
    const have = sizeOf(part);
    try {
      const res = await fetch(f.url, { signal, headers: have ? { Range: `bytes=${have}-` } : {} });
      if (!res.ok) { await res.body?.cancel(); throw new Error(`${new URL(f.url).hostname} answered ${res.status}. Try again later.`); }
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(part, { flags: have && res.status === 206 ? 'a' : 'w' }));
    } catch (error) {
      if (signal.aborted) throw error;
      tries = sizeOf(part) > have ? 1 : tries + 1;
      if (tries >= TRIES) throw / answered \d+\. /.test(error.message) ? error : new Error('The connection was lost. Press Continue to go on from here.');
      await new Promise(done => setTimeout(done, 2000));
    }
  }
  if (sizeOf(part) !== f.size || await sha256(part) !== f.sha256) {
    fs.rmSync(part, { force: true });
    throw new Error('A downloaded file was damaged, so it was deleted. Press Continue to get it again.');
  }
  fs.renameSync(part, file);
}

async function unpack(f) {
  const to = at(f.unpack), temp = `${to}.tmp`;
  fs.rmSync(temp, { recursive: true, force: true });
  fs.mkdirSync(temp, { recursive: true });
  await promisify(execFile)('C:\\Windows\\System32\\tar.exe', ['-xf', at(f.to), '-C', temp], { windowsHide: true });
  fs.renameSync(temp, to);
  fs.rmSync(at(f.to), { force: true });
}

function download() {
  if (ready() || job?.phase === 'downloading') return;
  const stop = new AbortController(), mine = job = { phase: 'downloading', error: '', stop };
  (async () => {
    fs.mkdirSync(DIR, { recursive: true });
    const { bavail, bsize } = fs.statfsSync(DIR), needs = TOTAL - state().done + 1e8;
    if (bavail * bsize < needs) throw new Error(`This needs ${Math.ceil(needs / 1e6)} MB of free space.`);
    for (const f of FILES) {
      if (!isHere(f)) await fetchFile(f, stop.signal);
      if (f.unpack && !fs.existsSync(at(f.unpack))) await unpack(f);
    }
    if (!program()) throw new Error('The speech program is missing in the download.');
    fs.writeFileSync(READY, JSON.stringify({ at: new Date().toISOString() }));
    if (job === mine) job = null;
  })().catch(error => Object.assign(mine, stop.signal.aborted ? { phase: 'paused' } : { phase: 'error', error: error.message }));
}
const pause = () => { if (job?.phase === 'downloading') { job.phase = 'paused'; job.stop.abort(); } };

/* Writing down what is said */

const program = () => ['Release/whisper-cli.exe', 'whisper-cli.exe', 'bin/whisper-cli.exe'].map(name => at(`whisper/${name}`)).find(file => fs.existsSync(file));
const WORD = /^\[(\d+):(\d+):([\d.]+) --> (\d+):(\d+):([\d.]+)\] {0,2}(.*)$/;
const seconds = (h, m, s) => Number(h) * 3600 + Number(m) * 60 + Number(s);
const NOTHING = /^[\s.…♪*-]*$|^[[(][^\])]*[\])]$/; // such as "[BLANK_AUDIO]" or "(music)": the other model tells those

// Whisper gives one word at a time here, because its own lines are sometimes half a minute long. This makes sentences of
// them: a new one after a full stop, after a pause, or when it gets long. A word before a pause
// is said to last until the next one.
const LONG_WORD = 2, LONG_LINE = 12; // seconds
const STOPS = /(?:[.?!]|\xe2\x80\xa6|\xe3\x80\x82|\xef\xbc[\x81\x9f])["')]*$/; // . ? ! and the same in Chinese and Japanese, as bytes
function sentences(onLine) {
  let line = null;
  const end = () => {
    const text = line && Buffer.from(line.text, 'latin1').toString('utf8').trim(); // one letter can be spread over two words
    if (text && !NOTHING.test(text)) onLine({ from: line.from, to: line.to, text });
    line = null;
  };
  return {
    end,
    add({ from, to, text }) {
      if (!text.trim()) return;
      const pause = to - from > LONG_WORD;
      line ??= { from, to, text: '' };
      line.text += text;
      line.to = pause ? from + 0.6 : to;
      if (pause || STOPS.test(line.text) || to - line.from > LONG_LINE) end();
    },
  };
}

// sound: a .wav with one channel and 16,000 values a second. onLine gets each line when it is ready: { from, to, text }.
// Gives { lines, language, cut }. cut: the time was up, so the last part is missing.
function speech(sound, { signal, most, onLine = () => {} } = {}) {
  const wav = path.join(os.tmpdir(), `lufas-sound-${process.pid}-${crypto.randomBytes(4).toString('hex')}.wav`);
  fs.writeFileSync(wav, sound);
  return new Promise((done, fail) => {
    const threads = Math.max(2, Math.min(12, Math.floor(os.cpus().length / 2)));
    const child = spawn(program(), ['-m', at('speech.bin'), '-f', wav, '-l', 'auto', '-t', String(threads), '-ng', '--vad', '-vm', at('voices.bin'),
      '-bs', '1', '-bo', '1', '-ml', '1', '-sow'],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const lines = [], made = sentences(line => { lines.push(line); onLine(line); });
    let rest = '', notes = '', cut = false;
    const stop = () => child.kill(), timer = most && setTimeout(() => { cut = true; stop(); }, most);
    signal?.addEventListener('abort', stop, { once: true });
    child.stdout.setEncoding('latin1').on('data', text => {
      const all = (rest + text).split(/\r?\n/);
      rest = all.pop();
      for (const found of all.map(line => WORD.exec(line)).filter(Boolean)) made.add({ from: seconds(found[1], found[2], found[3]), to: seconds(found[4], found[5], found[6]), text: found[7] });
    });
    child.stderr.setEncoding('utf8').on('data', text => { notes = (notes + text).slice(-20000); });
    child.on('spawn', () => { try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {} });
    const end = act => { clearTimeout(timer); signal?.removeEventListener('abort', stop); fs.rm(wav, { force: true }, () => {}); act(); };
    child.on('error', error => end(() => fail(error)));
    child.on('close', code => end(() => {
      made.end();
      if (signal?.aborted) return fail(new Error('Stopped'));
      if (code !== 0 && !cut) return fail(new Error(`The speech program ended with ${code}. ${notes.trim().split('\n').pop() || ''}`.trim()));
      done({ lines, cut, language: /auto-detected language: (\w+)/.exec(notes)?.[1] || '' });
    }));
  });
}

// The files that the hidden page of video.js needs to find other sounds.
const soundFile = name => FILES.some(f => f.to === `sounds/${name}`) ? at(`sounds/${name}`) : '';

module.exports = { state, ready, download, pause, speech, sentences, soundFile };
