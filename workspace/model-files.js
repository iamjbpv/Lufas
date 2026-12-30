// Gets the files of a video or music AI for ComfyUI, over several connections, and goes on where a stopped download left off.
// A file only gets its real name when its checksum is right, so ComfyUI never sees half a file.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { setTimeout: wait } = require('timers/promises');

const PIECE = 32 * 1024 * 1024, LINES = 8, TRIES = 6;
const OTHER = 5 * 60 * 1000; // a list of pieces that changed this lately belongs to a download outside this Lufas
const jobs = new Map(); // full path -> { phase: 'downloading' | 'paused' | 'error', error, stop, began, got }

const read = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const lately = file => { try { return Date.now() - fs.statSync(file).mtimeMs < OTHER; } catch { return false; } };
const places = (comfy, file) => { const to = path.join(comfy, 'models', file); return { to, part: `${to}.part`, pieces: `${to}.pieces.json` }; };

// file: { file: the place in "models", bytes, sha256, url }
function state(comfy, { file, bytes }) {
  const { to, pieces } = places(comfy, file), job = jobs.get(to);
  if (fs.existsSync(to)) return null; // it is here
  const todo = read(pieces), done = todo ? bytes - todo.reduce((sum, [from, end]) => sum + end - from + 1, 0) : 0;
  const elsewhere = !job && todo !== null && lately(pieces);
  const speed = job?.phase === 'downloading' && job.got ? job.got / (Date.now() - job.began) * 1000 : 0;
  return { bytes, done, phase: job?.phase || (elsewhere ? 'downloading' : done ? 'paused' : ''), elsewhere, error: job?.error || '', checking: Boolean(todo && !todo.length), left: speed ? Math.round((bytes - done) / speed) : null };
}

async function piece(url, [from, end], signal) {
  for (let tries = 1; ; tries++) {
    try {
      const res = await fetch(url, { headers: { Range: `bytes=${from}-${end}` }, signal });
      if (res.status !== 206) { await res.body?.cancel(); throw new Error(`${new URL(url).hostname} answered ${res.status}. Try again later.`); }
      const data = Buffer.from(await res.arrayBuffer());
      if (data.length !== end - from + 1) throw new Error('A piece was too short.');
      return data;
    } catch (error) {
      if (signal.aborted) throw error;
      if (tries >= TRIES) throw / answered \d+\. /.test(error.message) ? error : new Error('The connection was lost. Press Continue to go on from here.');
      await wait(1500 * tries, null, { signal });
    }
  }
}

function get(comfy, given) {
  const { file, bytes, sha256, url } = given, { to, part, pieces } = places(comfy, file), now = state(comfy, given);
  if (!now || now.phase === 'downloading') return;
  const stop = new AbortController(), mine = { phase: 'downloading', error: '', stop, began: Date.now(), got: 0 };
  const before = jobs.get(to)?.ended;
  jobs.set(to, mine);
  mine.ended = (async () => {
    await before; // a download that was just stopped still closes its file
    fs.mkdirSync(path.dirname(to), { recursive: true });
    const { bavail, bsize } = fs.statfsSync(path.dirname(to));
    if (bavail * bsize < bytes - now.done + 2e9) throw new Error(`There is not enough free space. This needs ${Math.ceil((bytes - now.done + 2e9) / 1e9)} GB.`);
    let todo = fs.existsSync(part) ? read(pieces) : null;
    if (!todo) {
      todo = [];
      for (let at = 0; at < bytes; at += PIECE) todo.push([at, Math.min(at + PIECE, bytes) - 1]);
    }
    const save = () => fs.writeFileSync(pieces, JSON.stringify(todo));
    const out = await fs.promises.open(part, fs.existsSync(part) ? 'r+' : 'w+');
    try {
      save();
      const queue = [...todo];
      const line = async () => {
        for (let next; (next = queue.shift());) {
          const data = await piece(url, next, stop.signal);
          await out.write(data, 0, data.length, next[0]);
          mine.got += data.length;
          todo = todo.filter(p => p !== next);
          save();
        }
      };
      const ends = await Promise.allSettled(Array.from({ length: LINES }, () => line().catch(error => { queue.length = 0; throw error; })));
      const bad = ends.find(end => end.status === 'rejected');
      if (bad) throw bad.reason;
    } finally { await out.close(); }
    const hash = crypto.createHash('sha256');
    for await (const data of fs.createReadStream(part, { highWaterMark: 4 * 1024 * 1024, signal: stop.signal })) hash.update(data);
    if (fs.statSync(part).size !== bytes || hash.digest('hex') !== sha256) {
      fs.rmSync(part, { force: true });
      fs.rmSync(pieces, { force: true });
      throw new Error('The downloaded file was damaged, so it was deleted. Press Download to get it again.');
    }
    fs.renameSync(part, to);
    fs.rmSync(pieces, { force: true });
    jobs.delete(to);
  })().catch(error => Object.assign(mine, stop.signal.aborted ? { phase: 'paused' } : { phase: 'error', error: error.message }));
}
function pause(comfy, { file }) {
  const job = jobs.get(places(comfy, file).to);
  if (job?.phase !== 'downloading') return;
  job.phase = 'paused';
  job.stop.abort();
}

// Files the user put there: they show up in the list without a restart.
function find(comfy, folder, looks) {
  try { return fs.readdirSync(path.join(comfy, 'models', folder)).filter(name => /\.safetensors$/i.test(name) && looks.test(name)); } catch { return []; }
}

module.exports = { state, get, pause, find };
