// 3D models. Reads the model list, remembers what the user chose, asks the PC
// which graphics card it has, and downloads a model when the user asks.
'use strict';
const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable, Writable } = require('stream');
const { pipeline } = require('stream/promises');
const { promisify } = require('util');
const artifacts = require('./artifacts.js');
const tripo = require('./tripo.js');

const execFileAsync = promisify(execFile);

const DIR = process.env.MODELS3D_DIR || path.join(__dirname, '..', 'models3d');
const LIST_FILE = process.env.MODELS3D_LIST || path.join(__dirname, 'models3d.json');
const SETTINGS_FILE = path.join(DIR, 'settings.json');
const GPU_CACHE_MS = 5 * 60 * 1000;
const OPENCODE_URL = process.env.OPENCODE_URL || 'http://127.0.0.1:5160';
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
const FOLDERS_FILE = process.env.FOLDERS_FILE || path.join(__dirname, 'folders.json');

const DEFAULT_SETTINGS = { picked: 'off', region: '', accepted: {} };

function readList() {
  return JSON.parse(fs.readFileSync(LIST_FILE, 'utf8')).models;
}

function readSettings() {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) }; } catch {}
  return { ...DEFAULT_SETTINGS };
}

function writeSettings(settings) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

const settings = readSettings();

let gpuCache;
let gpuAt = 0;
let gpuQuery = null;

function queryGpu() {
  return new Promise(resolve => {
    execFile('nvidia-smi', ['--query-gpu=name,memory.total,memory.free,driver_version', '--format=csv,noheader,nounits'],
      { windowsHide: true, timeout: 5000 }, (error, out) => {
        if (error) return resolve(null);
        const line = (out || '').split('\n').map(l => l.trim()).find(Boolean);
        if (!line) return resolve(null);
        const [name, total, free, driver] = line.split(',').map(s => s.trim());
        resolve({ name, memory: Math.round(Number(total) / 1024), free: Math.round(Number(free) / 1024), driver: Number(driver) });
      });
  });
}

// The graphics card, remembered for five minutes. null when there is no NVIDIA card.
function readGpu() {
  if (gpuCache !== undefined && Date.now() - gpuAt < GPU_CACHE_MS) return Promise.resolve(gpuCache);
  if (!gpuQuery) gpuQuery = queryGpu().then(gpu => { gpuCache = gpu; gpuAt = Date.now(); gpuQuery = null; return gpu; });
  return gpuQuery;
}

// Which model to offer: the best one this PC can run and that is ready, else Tripo.
function suggest(models, gpu, region) {
  const memory = gpu ? gpu.memory : 0;
  for (const id of ['hunyuan3d', 'triposr']) {
    const model = models.find(m => m.id === id);
    if (model && model.ready && model.memory <= memory && !(model.limitedRegions && region === 'limited')) return id;
  }
  return 'tripo';
}

function warnings(model, gpu) {
  const list = [];
  if (model.memory && !gpu) list.push(`Needs ${model.memory} GB of graphics memory. No NVIDIA card found.`);
  else if (model.memory && model.memory > gpu.memory) list.push(`Needs ${model.memory} GB of graphics memory. You have ${gpu.memory}.`);
  if (gpu && model.driver && gpu.driver < model.driver) list.push(`Needs an NVIDIA driver newer than ${model.driver}. You have ${gpu.driver}.`);
  if (model.id === 'hunyuan3d' && os.totalmem() < 24 * 1024 ** 3) list.push(`Needs 24 GB of normal memory. You have ${Math.round(os.totalmem() / 1024 ** 3)}.`);
  return list;
}

// Free gigabytes on the disk that will hold the models.
function diskFree() {
  let folder = DIR;
  while (!fs.existsSync(folder) && folder !== path.dirname(folder)) folder = path.dirname(folder);
  const { bsize, bavail } = fs.statfsSync(folder);
  return Math.floor((bsize * bavail) / 1e9);
}

function modelView(model, gpu, settings) {
  // Online, "installed" means that the user saved a key.
  const installed = model.where === 'online' ? tripo.hasKey(DIR) : fs.existsSync(path.join(DIR, model.id, 'ready.json'));
  return {
    id: model.id,
    name: model.name,
    where: model.where,
    ready: Boolean(model.ready),
    about: model.about ?? null,
    memory: model.memory ?? null,
    maker: model.maker ?? null,
    licence: model.licence ?? null,
    limited: Boolean(model.limitedRegions),
    terms: model.terms ?? null,
    price: model.price ?? null,
    keys: model.keys ?? null,
    size: model.files ? model.files.reduce((total, file) => total + file.size, 0) : null,
    space: model.space ?? null,
    installed,
    partial: !installed && bytesHere(model) > 0,
    blocked: Boolean(model.limitedRegions) && settings.region === 'limited',
    warnings: warnings(model, gpu),
  };
}

async function state() {
  const models = readList();
  const gpu = await readGpu();
  return {
    gpu,
    region: settings.region,
    picked: settings.picked,
    suggested: suggest(models, gpu, settings.region),
    folder: DIR,
    diskFree: diskFree(),
    models: models.map(model => modelView(model, gpu, settings)),
    download: downloadView(),
    job: jobView(),
  };
}

function pick(id) {
  if (id !== 'off' && !readList().some(model => model.id === id && model.ready)) throw new Error('Unknown model');
  settings.picked = id;
  writeSettings(settings);
}

function setRegion(region) {
  if (region !== 'limited' && region !== 'other') throw new Error('Unknown region');
  settings.region = region;
  writeSettings(settings);
}

// Downloads. Only the page starts one, never by itself after a restart.
let download = null;
let controller = null;
let paused = false;
const PAUSED = Symbol('paused');
const RUNNING = ['downloading', 'checking', 'unpacking'];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function fileSize(file) {
  try { return fs.statSync(file).size; } catch { return -1; }
}

// How much of a model is already on the disk.
function bytesHere(model) {
  const dir = path.join(DIR, model.id);
  return (model.files || []).reduce((sum, spec) => sum + (fileDone(model, dir, spec) ? spec.size : Math.max(0, fileSize(path.join(dir, `${spec.to}.part`)))), 0);
}

function downloadView() {
  if (!download) return null;
  const { id, phase, done, total, error, part } = download;
  return { id, phase, done: Math.min(total, done + (part ? Math.max(0, fileSize(part)) : 0)), total, error };
}

// True when a file is already complete, or when its unpacked program is there.
function fileDone(model, dir, spec) {
  if (fileSize(path.join(dir, spec.to)) === spec.size) return true;
  if (!model.unpack || !model.unpack.includes(spec.to)) return false;
  if (fs.existsSync(path.join(dir, 'program'))) return true;
  const first = model.files.find(file => file.to === model.unpack[0]);
  return fileSize(path.join(dir, 'pack.joined')) >= first.size;
}

// Fetch one file into part, resuming where a stopped download left off.
async function transfer(spec, part) {
  let have = fileSize(part);
  let tries = 0;
  while (have < spec.size) {
    if (paused) throw PAUSED;
    try {
      const res = await fetch(spec.url, { headers: have > 0 ? { Range: `bytes=${have}-` } : {}, signal: controller.signal });
      if (!res.ok) {
        await res.body?.cancel();
        throw new Error(`The download site answered ${res.status}. Try again later.`);
      }
      if (have > 0 && res.status !== 206) have = 0; // the site sends the whole file again
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(part, { flags: have > 0 ? 'a' : 'w' }));
      const grown = fileSize(part);
      if (grown > have) { have = grown; tries = 0; continue; }
      have = grown;
      tries++;
      await sleep(3000);
    } catch (error) {
      if (error === PAUSED) throw PAUSED;
      if (error.name === 'AbortError') { paused = true; throw PAUSED; }
      tries++;
      const grown = fileSize(part);
      if (grown > have) { have = grown; tries = 1; }
      if (tries >= 5) throw /^The download site/.test(error.message) ? error : new Error('The connection was lost 5 times. Press Continue to go on from here.');
      await sleep(3000);
    }
  }
}

async function fingerprint(file, spec) {
  const hash = crypto.createHash(spec.sha256 ? 'sha256' : 'sha1');
  if (spec.git) hash.update(`blob ${spec.size}\0`);
  await pipeline(fs.createReadStream(file), new Writable({
    write(chunk, _encoding, callback) { hash.update(chunk); callback(); },
  }));
  return hash.digest('hex');
}

async function fetchFile(model, dir, spec) {
  if (fileDone(model, dir, spec)) return;
  const part = path.join(dir, spec.to) + '.part';
  fs.mkdirSync(path.dirname(part), { recursive: true });
  Object.assign(download, { phase: 'downloading', part });
  await transfer(spec, part);
  download.phase = 'checking';
  if (fileSize(part) !== spec.size) { fs.rmSync(part); throw new Error('A downloaded file had the wrong size, so it was deleted. Press Continue to get it again.'); }
  if (await fingerprint(part, spec) !== (spec.sha256 || spec.git)) {
    fs.rmSync(part);
    throw new Error('A downloaded file was damaged, so it was deleted. Press Continue to get it again.');
  }
  fs.renameSync(part, path.join(dir, spec.to));
  download.part = null;
}

async function unpackModel(model, dir) {
  const [first, second] = model.unpack.map(to => model.files.find(file => file.to === to));
  const joined = path.join(dir, 'pack.joined');
  if (fs.existsSync(joined)) fs.truncateSync(joined, first.size);
  else fs.renameSync(path.join(dir, first.to), joined);
  await pipeline(fs.createReadStream(path.join(dir, second.to)), fs.createWriteStream(joined, { flags: 'a' }));
  if (fileSize(joined) !== first.size + second.size) throw new Error('pack.joined: wrong size');
  const tmp = path.join(dir, 'program.tmp');
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  try {
    await execFileAsync('C:\\Windows\\System32\\tar.exe', ['-xf', joined, '-C', tmp], { windowsHide: true, maxBuffer: 10 * 1024 * 1024 });
  } catch (error) {
    // Windows' tar cannot read Chinese file names. In this package only 16 start scripts have them, and Lufas does not use those.
    const lines = String(error.stderr || '').split(/\r?\n/).filter(line => line.trim());
    const skipped = lines.filter(line => /Archive entry has empty or unreadable filename/.test(line)).length;
    const other = lines.filter(line => !/Archive entry has empty or unreadable filename|Error exit delayed from previous errors/.test(line));
    if (!skipped || skipped > 16 || other.length) {
      console.error(error.message);
      throw new Error(`The package could not be unpacked. Press Continue to try again. ${other[0] || ''}`.trim().slice(0, 300));
    }
  }
  if (!fs.existsSync(path.join(tmp, 'Hunyuan3D2_WinPortable', 'python_standalone', 'python.exe'))) throw new Error('tar could not read the package');
  fs.rmSync(path.join(dir, 'program'), { recursive: true, force: true });
  fs.renameSync(tmp, path.join(dir, 'program'));
  for (const name of [...model.unpack, 'pack.joined']) fs.rmSync(path.join(dir, name), { force: true });
}

async function runDownload(model) {
  paused = false;
  controller = new AbortController();
  const dir = path.join(DIR, model.id);
  download = { id: model.id, phase: 'downloading', done: 0, total: model.files.reduce((sum, file) => sum + file.size, 0), error: null };
  fs.mkdirSync(dir, { recursive: true });
  try {
    for (const spec of model.files) {
      if (fileDone(model, dir, spec)) download.done += spec.size;
      else {
        await fetchFile(model, dir, spec);
        download.done += spec.size;
      }
    }
    if (model.unpack && model.unpack.length && !fs.existsSync(path.join(dir, 'program'))) {
      download.phase = 'unpacking';
      await unpackModel(model, dir);
    }
    fs.writeFileSync(path.join(dir, 'ready.json'), JSON.stringify({ at: new Date().toISOString(), size: download.total }));
    download = null;
    controller = null;
  } catch (error) {
    download.part = null;
    download.done = bytesHere(model);
    if (error === PAUSED) download.phase = 'paused';
    else { download.phase = 'error'; download.error = error.message; }
  }
}

// Start or resume the download the user asked for. Throws a reason when it cannot start.
function startDownload(id) {
  const model = readList().find(model => model.id === id);
  if (!model) throw new Error('Unknown model');
  if (download && download.id !== id && RUNNING.includes(download.phase)) throw new Error('Another download is running');
  if (download && download.id !== id) download = null;
  if (download) return download.phase === 'paused' || download.phase === 'error' ? runDownload(model) : undefined;
  if (!model.ready) throw new Error(`${model.name} is not ready yet`);
  if (!settings.region) throw new Error('Answer the region question first');
  if (model.limitedRegions && settings.region === 'limited') throw new Error('Not offered in your region yet');
  if (model.licence && !settings.accepted[model.id]) throw new Error('Accept the licence first');
  if (!model.files || !model.files.length) throw new Error('Nothing to download');
  if (fs.existsSync(path.join(DIR, model.id, 'ready.json'))) throw new Error('Already installed');
  const space = Math.max(0, Math.ceil((model.space || 0) - bytesHere(model) / 1e9));
  if (diskFree() < space) throw new Error(`Needs ${space} GB of free space. You have ${diskFree()} GB.`);
  return runDownload(model);
}

function pause() {
  if (!download || !RUNNING.includes(download.phase)) return;
  paused = true;
  controller.abort();
}

// Delete a model's folder. The licence acceptance stays.
function remove(id) {
  if (!id) throw new Error('Unknown model');
  const dir = path.resolve(DIR, id);
  if (!dir.startsWith(path.resolve(DIR) + path.sep)) throw new Error('Not inside the models folder');
  if (!readList().some(model => model.id === id)) throw new Error('Unknown model');
  if (download && download.id === id && RUNNING.includes(download.phase)) throw new Error('Pause the download first');
  if (job && job.model === id && ACTIVE.includes(job.status)) throw new Error('Wait until the 3D model is ready, or cancel it');
  fs.rmSync(dir, { recursive: true, force: true });
  if (download && download.id === id) download = null;
}

function accept(id) {
  if (!readList().some(model => model.id === id)) throw new Error('Unknown model');
  settings.accepted[id] = true;
  writeSettings(settings);
}

/* 3D jobs */

// One job at a time, on this PC or online with Tripo.
let job = null;
let child = null;
let online = null; // stops the Tripo job
const ACTIVE = ['asking', 'waiting', 'making'];
const PICTURES = path.join(DIR, 'pictures');
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PICTURE = 20 * 1024 * 1024;
const KEEP_PICTURES = 50;
const PICTURE_ID = /^[0-9a-f]{8}$/;

function jobView() {
  if (!job) return null;
  return {
    id: job.id, model: job.model, title: job.title, picture: job.picture,
    status: job.status, step: job.step, note: job.note, error: job.error,
    started: job.started, artifact: job.artifact, where: job.where, file: job.file,
  };
}

function picturePath(id) {
  if (!PICTURE_ID.test(String(id || ''))) return null;
  const file = path.join(PICTURES, `${id}.png`);
  return fs.existsSync(file) ? file : null;
}

// A screenshot the AI took itself, such as a photo on a website. Only PNG files inside the user's project folders.
function readScreenshot(file, folders) {
  const help = 'Give the full path of a .png screenshot you saved in the project folder.';
  if (typeof file !== 'string' || !/^[a-z]:[\\/].+\.png$/i.test(file)) throw new Error(help);
  let real;
  try { real = fs.realpathSync.native(file); } catch { throw new Error(`There is no file ${file}. ${help}`); }
  const inside = folders.some(folder => {
    try {
      const rest = path.relative(fs.realpathSync.native(folder), real);
      return rest && !rest.startsWith('..') && !path.isAbsolute(rest);
    } catch { return false; }
  });
  if (!inside || !/\.png$/i.test(real)) throw new Error(help);
  if (fs.statSync(real).size > MAX_PICTURE) throw new Error('The picture is larger than 20 MB.');
  const data = fs.readFileSync(real);
  if (data.length < 24 || !data.subarray(0, 8).equals(PNG_HEAD)) throw new Error('That file is not a PNG picture.');
  const [width, height] = [data.readUInt32BE(16), data.readUInt32BE(20)];
  if (Math.min(width, height) < 300) throw new Error(`That picture is only ${width} x ${height}. Find a larger one, at least 500 x 500, and take the screenshot again.`);
  return `data:image/png;base64,${data.toString('base64')}`;
}

// Save an attached picture (a PNG data address) and return its id.
async function savePicture(url) {
  const match = typeof url === 'string' && url.match(/^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) throw new Error('Send the picture as a PNG data address, like data:image/png;base64,...');
  const data = Buffer.from(match[1], 'base64');
  if (data.length > MAX_PICTURE) throw new Error('The picture is larger than 20 MB.');
  if (!data.subarray(0, 8).equals(PNG_HEAD)) throw new Error('The picture is not a PNG file.');
  fs.mkdirSync(PICTURES, { recursive: true });
  const id = crypto.randomBytes(4).toString('hex');
  fs.writeFileSync(path.join(PICTURES, `${id}.png`), data);
  const kept = fs.readdirSync(PICTURES).filter(name => name.endsWith('.png'))
    .map(name => ({ name, at: fs.statSync(path.join(PICTURES, name)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  for (const extra of kept.slice(KEEP_PICTURES)) fs.rmSync(path.join(PICTURES, extra.name), { force: true });
  return id;
}

// Find python.exe inside an installed model folder. Returns { exe, program }.
function findEngine(dir) {
  for (const exe of [
    path.join(dir, 'Hunyuan3D2_WinPortable', 'python_standalone', 'python.exe'),
    path.join(dir, 'python_standalone', 'python.exe'),
  ]) if (fs.existsSync(exe)) return { exe, program: path.dirname(path.dirname(exe)) };
  return null;
}

function sessionBusy(entry) {
  if (!entry) return false;
  if (typeof entry === 'string') return Boolean(entry) && entry !== 'idle';
  if (entry.busy === true) return true;
  const type = entry.status && entry.status.type ? entry.status.type : entry.type;
  return Boolean(type) && type !== 'idle';
}

function bodyBusy(body) {
  if (!body) return false;
  if (Array.isArray(body)) return body.some(sessionBusy);
  if (Array.isArray(body.sessions)) return body.sessions.some(sessionBusy);
  if (typeof body === 'object') return Object.values(body).some(sessionBusy);
  return false;
}

// Wait until no chat is working, so the 3D AI can have the graphics card.
async function waitChatIdle(job) {
  let folders = ['TinkerDeck', 'Lufas'].map(name => path.join(os.homedir(), name)); // the first folder, before the user adds one
  try {
    const list = JSON.parse(fs.readFileSync(FOLDERS_FILE, 'utf8'));
    if (Array.isArray(list) && list.length) folders = list.filter(folder => typeof folder === 'string');
  } catch {}
  const deadline = Date.now() + 30 * 60 * 1000;
  while (Date.now() < deadline && job.status === 'waiting') {
    let busy = false;
    for (const folder of folders) {
      try {
        const res = await fetch(`${OPENCODE_URL}/session/status?directory=${encodeURIComponent(folder)}`, { signal: AbortSignal.timeout(8000) });
        if (res.ok && bodyBusy(await res.json())) { busy = true; break; }
      } catch {}
    }
    if (!busy && !chatModel.starting()) return;
    await sleep(2000);
  }
  if (job.status !== 'waiting') return;
  throw new Error('A chat has been busy for 30 minutes. Stop it and try again.');
}

// Qwen 4 runs outside Ollama. The server tells here how to free it.
let chatModel = { starting: () => false, unload: async () => {} };
const useChatModel = model => { chatModel = model; };
// True from the moment a local 3D job starts to clear the graphics card.
const cardTaken = () => Boolean(job && job.card && ACTIVE.includes(job.status));
const active = () => Boolean(job && job.where === 'pc' && ACTIVE.includes(job.status));

// Ask Ollama to drop its chat model from the graphics card. Errors are ignored.
async function unloadOllama() {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/ps`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return;
    const body = await res.json();
    const models = Array.isArray(body.models) ? body.models : [];
    for (const model of models) {
      const name = model && (model.name || model.model);
      if (!name) continue;
      try {
        await fetch(`${OLLAMA_URL}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: name, keep_alive: 0 }),
          signal: AbortSignal.timeout(10000),
        });
      } catch {}
    }
  } catch {}
}

// Wait until the card has room for the model, then give up after 20 seconds.
async function waitVram(model) {
  const need = model.free || 0;
  if (!need) return;
  const deadline = Date.now() + 20 * 1000;
  let gpu = null;
  while (Date.now() < deadline) {
    gpu = await queryGpu();
    if (gpu && gpu.free >= need) return;
    await sleep(2000);
  }
  gpu = await queryGpu();
  if (gpu && gpu.free >= need) return;
  throw new Error(gpu
    ? `Another program is using the graphics card. Close it and try again. ${gpu.free} of ${gpu.memory} GB is free.`
    : 'Another program is using the graphics card. Close it and try again. No NVIDIA card found.');
}

// Waits for the chat and frees the graphics card, for a 3D model or a video. free: how many GB it needs.
async function clearCard(job, free) {
  job.step = 'Waiting for the chat to finish';
  await waitChatIdle(job);
  if (job.status !== 'waiting') return;
  job.card = true;
  job.step = 'Making room on the graphics card';
  await unloadOllama();
  await chatModel.unload().catch(() => {});
  if (job.status !== 'waiting') return;
  await waitVram({ free });
}

async function runJob(job, model, pictureFile, replaceId) {
  job.status = 'waiting';
  try {
    await clearCard(job, model.free);
    if (job.status !== 'waiting') return;
    await runEngine(job, model, pictureFile, replaceId);
  } catch (error) {
    if (job.status !== 'cancelled') {
      job.status = 'failed';
      job.error = error.message;
      job.step = null;
    }
  }
}

function runEngine(job, model, pictureFile, replaceId) {
  return new Promise((resolve, reject) => {
    const engine = process.env.MODELS3D_EXE
      ? { exe: process.env.MODELS3D_EXE, program: path.dirname(path.dirname(process.env.MODELS3D_EXE)) }
      : findEngine(path.join(DIR, model.id, 'program'));
    if (!engine) {
      job.status = 'failed';
      job.step = null;
      reject(new Error(`${model.name} is installed but python.exe was not found. Delete it and download it again.`));
      return;
    }
    const script = process.env.MODELS3D_ENGINE || path.join(__dirname, 'engines', 'hunyuan3d.py');
    const out = path.join(DIR, 'jobs', `${job.id}.glb`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const args = process.env.MODELS3D_EXE
      ? [script, '--program', engine.program, '--image', pictureFile, '--out', out]
      : ['-s', script, '--program', engine.program, '--image', pictureFile, '--out', out];
    const env = {
      ...process.env,
      HY3DGEN_MODELS: path.join(DIR, model.id, 'models'),
      HF_HUB_OFFLINE: '1',
      TRANSFORMERS_OFFLINE: '1',
      HF_HOME: path.join(DIR, model.id, 'cache'),
      U2NET_HOME: path.join(engine.program, 'extras'),
      PYTHONUTF8: '1',
      PYTHONNOUSERSITE: '1',
    };
    delete env.PYTHONPATH;
    delete env.PYTHONHOME;
    job.status = 'making';
    job.step = 'Starting the 3D program';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; proc.kill(); }, 40 * 60 * 1000);
    let proc;
    try {
      proc = spawn(engine.exe, args, { cwd: engine.program, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      clearTimeout(timer);
      job.status = 'failed';
      job.step = null;
      reject(new Error(`The 3D program could not start. ${error.message}`));
      return;
    }
    child = proc;
    // Stays open on purpose: when it closes, the 3D program closes too.
    proc.stdin.on('error', () => {});
    const log = fs.createWriteStream(path.join(DIR, 'last-run.log'));
    proc.stdout.setEncoding('utf8');
    let buffer = '';
    proc.stdout.on('data', chunk => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) handleLine(line.trim());
    });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', chunk => log.write(chunk));
    function handleLine(line) {
      if (!line || job.status === 'cancelled') return;
      if (line.startsWith('STEP ')) { job.step = line.slice(5).trim(); return; }
      if (line.startsWith('DONE colours') || line === 'DONE') { finish(out, replaceId, ''); return; }
      if (line.startsWith('DONE plain')) { finish(out, replaceId, line.slice(11).trim()); return; }
      if (line.startsWith('ERROR ')) { fail(line.slice(6).trim()); return; }
    }
    function fail(message) {
      clearTimeout(timer);
      if (job.status === 'cancelled') return;
      job.status = 'failed';
      job.step = null;
      job.error = message;
      reject(new Error(message));
    }
    function finish(outFile, replace, plainReason) {
      clearTimeout(timer);
      proc.stdin.end(); // it has finished, so let it close
      if (job.status === 'cancelled') return;
      let glb;
      try { glb = fs.readFileSync(outFile); } catch { glb = null; }
      if (!glb || !glb.length) { fail('The 3D program ended without a result. See last-run.log.'); return; }
      try {
        job.artifact = artifacts.saveModel({ id: replace, title: job.title, glb, picture: job.picture });
      } catch (error) { fail(error.message); return; }
      fs.rmSync(outFile, { force: true });
      if (plainReason) job.note = `Made without colours. ${plainReason}`;
      job.status = 'done';
      job.step = null;
      resolve(jobView());
    }
    proc.on('error', error => {
      clearTimeout(timer);
      if (job.status === 'cancelled') return resolve(jobView());
      job.status = 'failed';
      job.step = null;
      job.error = `The 3D program could not start. ${error.message}`;
      reject(new Error(job.error));
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      log.end();
      if (child === proc) child = null;
      if (job.status === 'cancelled') return resolve(jobView());
      if (job.status === 'done' || job.status === 'failed') return resolve(jobView());
      job.status = 'failed';
      job.step = null;
      job.error = timedOut
        ? 'The 3D model took more than 40 minutes.'
        : code === 0 ? 'The 3D program ended without a result. See last-run.log.' : `The 3D program stopped with code ${code}. See last-run.log.`;
      reject(new Error(job.error));
    });
  });
}

// Runs after the user pressed Yes. Nothing is sent to Tripo before that.
async function runTripo(job, model, pictureFile, replaceId) {
  const stop = online = new AbortController();
  job.status = 'making';
  job.started = Date.now();
  try {
    const glb = await tripo.make({
      dir: DIR, version: model.version, picture: pictureFile, signal: stop.signal,
      onStep: text => { job.step = text; },
    });
    if (job.status === 'cancelled') return;
    job.artifact = artifacts.saveModel({ id: replaceId, title: job.title, glb, picture: job.picture });
    job.status = 'done';
  } catch (error) {
    if (job.status === 'cancelled') return;
    job.status = 'failed';
    job.error = error.message;
  }
  job.step = null;
}

function confirmJob(id) {
  if (!job || job.id !== id || job.status !== 'asking') throw new Error('There is nothing to approve');
  const { model, pictureFile, replaceId } = job.plan;
  runTripo(job, model, pictureFile, replaceId);
}

const saveKey = key => tripo.saveKey(DIR, key);
function forgetKey() {
  if (job && job.where === 'online' && ACTIVE.includes(job.status)) throw new Error('Wait until the 3D model is ready, or cancel it');
  tripo.forgetKey(DIR);
}

// Queue a 3D job. Called by the AI's tool, so it has no Origin header.
async function make({ picture, file, title, id } = {}, folders = []) {
  if (job && ACTIVE.includes(job.status)) throw new Error('Another 3D model is already being made. Tell the user to wait until it is ready.');
  let pictureFile = file ? null : picturePath(picture);
  if (!file && !pictureFile) throw new Error('The picture was not found. Ask the user to attach a picture again.');
  const screenshot = file ? readScreenshot(file, folders) : null;
  const model = readList().find(model => model.id === settings.picked);
  if (!model) throw new Error('3D is off. Ask the user to turn it on in the 3D menu.');
  const isLocal = model.where === 'pc';
  if (isLocal && !fs.existsSync(path.join(DIR, model.id, 'ready.json'))) throw new Error(`${model.name} is not installed yet. Ask the user to finish 3D setup.`);
  if (isLocal && model.limitedRegions && settings.region === 'limited') throw new Error(`The licence of ${model.name} is not valid where the user lives. Ask them to choose another 3D model.`);
  if (!isLocal && !tripo.hasKey(DIR)) throw new Error('Ask the user to add their Tripo key in 3D setup first.');
  let replaceId = null;
  if (id) {
    const existing = artifacts.readMeta(id);
    if (!existing || existing.kind !== 'model') throw new Error(`There is no 3D model with id "${id}".`);
    replaceId = id;
  }
  if (screenshot) pictureFile = picturePath(await savePicture(screenshot));
  job = {
    file: file ? path.basename(file) : null,
    id: crypto.randomBytes(4).toString('hex'),
    model: model.id,
    title: String(title || '').trim().replace(/\s+/g, ' ').slice(0, 100) || 'Untitled',
    picture: path.basename(pictureFile, '.png'),
    where: model.where,
    status: isLocal ? 'waiting' : 'asking',
    step: isLocal ? 'Starting' : null,
    note: null,
    error: null,
    started: Date.now(),
    artifact: null,
    plan: { model, pictureFile, replaceId },
  };
  const running = isLocal ? runJob(job, model, pictureFile, replaceId).catch(() => {}) : null;
  return { job: jobView(), done: running };
}

function cancelJob() {
  if (!job || !ACTIVE.includes(job.status)) return false;
  job.status = 'cancelled';
  if (child) child.kill();
  child = null;
  online?.abort();
  online = null;
  return true;
}

function dismissJob() {
  if (!job || ACTIVE.includes(job.status)) return false;
  job = null;
  return true;
}

module.exports = {
  DIR, LIST_FILE, readGpu, suggest, state, pick, setRegion,
  startDownload, pause, remove, accept,
  savePicture, make, cancelJob, dismissJob, confirmJob, useChatModel, clearCard, active, cardTaken, saveKey, forgetKey,
};
