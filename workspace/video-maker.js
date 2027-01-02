// Makes short videos from words, with the ComfyUI of the user's own video program (Kazoku) and the MiniMax H3 model
// in it. Lufas brings no video AI itself. The steps for ComfyUI are the same as in Kazoku (ai-video-studio/src/lib/jobStore.ts).
// A video is only shown when ComfyUI really made it. When something goes wrong, the user reads what.
'use strict';
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const artifacts = require('./artifacts.js');
const models3d = require('./models3d.js');
const files = require('./model-files.js');
const references = require('./references.js');

const COMFY = (process.env.VIDEO_COMFY_URL || 'http://127.0.0.1:8188').replace(/\/$/, '');
const SETTINGS_FILE = path.join(models3d.DIR, 'video-maker.json');
const LOG_FILE = path.join(models3d.DIR, 'last-video.log');
const ARGS = ['--listen', '127.0.0.1', '--port', new URL(COMFY).port || '8188', '--disable-pinned-memory', '--reserve-vram', '0.6', '--cache-none', '--disable-auto-launch'];
const NEEDS_FREE = Number(process.env.VIDEO_NEEDS_FREE ?? 12); // GB of graphics memory
// It mostly starts within a minute, but once it was still loading after 4.
const START_LIMIT = 12 * 60 * 1000, MAKE_LIMIT = 60 * 60 * 1000;
const FPS = 24;
// Other H3 files of this kind in the folder of ComfyUI are added by themselves.
function allModels(comfy) {
  const found = comfy ? files.find(comfy, 'diffusion_models', /minimax[-_ ]?h3.*fl2va/i).filter(name => name !== path.basename(FILES.model)) : [];
  return { ...MODELS, ...Object.fromEntries(found.map(name => [`file:${name}`, { name: `${name.replace(/\.safetensors$/i, '')} (your file, fast)`, steps: 8, file: name }])) };
}
// The choices in the card. Both are MiniMax H3: with the add-on that needs few steps, or all the steps that its makers advise.
const MODELS = {
  fast: { name: 'MiniMax H3, fast', steps: 8 },
  full: { name: 'MiniMax H3, high quality (much slower)', steps: 20 },
};

const FILES = {
  model: 'diffusion_models/minimax_h3_fl2va_pruned_fp8_scaled.safetensors',
  turbo: 'loras/minimax_h3_turbo_4step_ema_ckpt850.safetensors',
  words: 'text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
  pictures: 'vae/minimax_h3_video_vae_fp16.safetensors',
};
// To follow a video that the user has, H3 has another file. Its add-on needs 4 steps.
const FOLLOW = { model: 'diffusion_models/minimax_h3_ref2va_pruned_fp8_scaled.safetensors', turbo: 'loras/minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors' };
const FOLLOW_STEPS = 4;
// The same names and looks as on the page video-scenes.html.
const STYLES = {
  'Anime': 'Hand-drawn 2D anime with clean lines, soft shading and warm light.',
  '3D cartoon': 'Polished 3D cartoon with rounded shapes, big expressive eyes and warm light.',
  'Comic book': 'Comic book art with bold ink lines, flat colors and halftone dots.',
};
const SOUNDS = ['clip', 'new', 'none']; // from the user's video, new ones without words, or none
// Without these, the video has no sound.
const SOUND = {
  model: 'mmaudio/mmaudio_large_44k_v2_fp16.safetensors',
  vae: 'mmaudio/mmaudio_vae_44k_fp16.safetensors',
  sync: 'mmaudio/mmaudio_synchformer_fp16.safetensors',
  clip: 'mmaudio/apple_DFN5B-CLIP-ViT-H-14-384_fp16.safetensors',
};
// The video AI can also make the sound itself, with speech and music. Then the other sound program is not used.
// The second name is for a PC where the first is the file of Wan2GP, which other programs still need.
const VOICE = { models: ['vae/minimax_h3_audio_vae_fp32.safetensors', 'vae/minimax_h3_audio_vae_fp32_comfy.safetensors'], turbo: 'loras/minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors' };
// The first 11 are the ones that its makers call stable.
const LANGUAGES = ['English', 'Arabic', 'Chinese', 'French', 'German', 'Italian', 'Japanese', 'Korean', 'Portuguese', 'Russian', 'Spanish', 'Filipino'];
const WORDS_A_SECOND = 3; // faster than this, the end of the speech is cut off
const SHAPES = { wide: [960, 544], tall: [544, 960], square: [736, 736] };
const SECONDS = [5, 6, 8, 10, 15];
const MOST_CLIPS = 20;
const ACTIVE = ['waiting', 'making'];

const sleep = ms => new Promise(done => setTimeout(done, ms));
let job = null;
let program = null; // ComfyUI, when Lufas started it

/* Where ComfyUI is */

const pythonOf = dir => [path.join(dir, 'venv', 'Scripts', 'python.exe'), path.join(dir, '.venv', 'Scripts', 'python.exe'), path.join(dir, '..', 'python_embeded', 'python.exe')].find(file => fs.existsSync(file));
const isComfy = dir => fs.existsSync(path.join(dir, 'main.py')) && fs.existsSync(path.join(dir, 'comfy')) && Boolean(pythonOf(dir));

function saved() {
  try { return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')).comfy || ''; } catch { return ''; }
}
// The folder the user gave, or Kazoku beside Lufas or beside one of the user's projects.
function findComfy(folders) {
  const beside = [path.join(__dirname, '..'), ...folders].map(dir => path.join(dir, '..', 'Kazoku', 'ComfyUI'));
  return [process.env.VIDEO_COMFY_DIR, saved(), ...beside].find(dir => dir && isComfy(dir)) || '';
}
function setFolder(given) {
  const dir = String(given || '').trim().replace(/^"|"$/g, '');
  if (!path.isAbsolute(dir)) throw new Error('Give the full path of the folder, such as C:\\Projects\\Kazoku.');
  const found = [dir, path.join(dir, 'ComfyUI')].find(isComfy);
  if (!found) throw new Error('There is no ComfyUI in this folder that Lufas can start.');
  fs.mkdirSync(models3d.DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ comfy: found }, null, 2));
}
const has = (comfy, file) => fs.existsSync(path.join(comfy, 'models', file));

// Wan2GP has a file with the same name in another form. ComfyUI opens it, but makes a broken sound with it.
const checked = new Map();
function isForComfy(file) {
  try {
    const { size, mtimeMs } = fs.statSync(file), key = `${file} ${size} ${mtimeMs}`;
    if (!checked.has(key)) {
      const fd = fs.openSync(file, 'r');
      try {
        const start = Buffer.alloc(8);
        fs.readSync(fd, start, 0, 8, 0);
        const names = Buffer.alloc(Math.min(Number(start.readBigUInt64LE()), 4 * 1024 * 1024));
        fs.readSync(fd, names, 0, names.length, 8);
        checked.set(key, names.includes('"latents_mean"'));
      } finally { fs.closeSync(fd); }
    }
    return checked.get(key);
  } catch { return false; }
}
const voiceFile = comfy => VOICE.models.find(file => isForComfy(path.join(comfy, 'models', file)));

function state(folders) {
  const comfy = findComfy(folders);
  return {
    comfy, models: Object.entries(allModels(comfy)).map(([id, { name }]) => ({ id, name })), clips: true, trims: true, newScenes: true, joining, seconds: SECONDS, languages: LANGUAGES, voice: Boolean(comfy && voiceFile(comfy)) && has(comfy, VOICE.turbo),
    missing: comfy ? Object.values(FILES).filter(file => !has(comfy, file)) : [],
    follows: true, missingToFollow: comfy ? [FOLLOW.model, FOLLOW.turbo, FILES.words, FILES.pictures].filter(file => !has(comfy, file)) : [],
    sound: Boolean(comfy) && Object.values(SOUND).every(file => has(comfy, file)),
    job: job && { id: job.id, name: job.name, from: job.from, after: job.after, prompt: job.prompt, asked: job.asked, seconds: job.seconds, status: job.status, step: job.step, part: job.part, started: job.started, ended: job.ended, error: job.error, artifact: job.artifact, media: job.media, silent: job.silent, remake: job.remake || null },
  };
}

/* Finished clips: going on from the last picture, and joining them */

const clipsTool = (dir, args) => new Promise((done, fail) => {
  const env = { ...process.env, PYTHONUTF8: '1' };
  delete env.PYTHONPATH;
  delete env.PYTHONHOME;
  execFile(pythonOf(dir), ['-I', path.join(__dirname, 'video-clips.py'), ...args], { env, windowsHide: true, timeout: 10 * 60 * 1000 }, (error, out, problem) => {
    if (!error) { try { return done(JSON.parse(out)); } catch {} }
    const why = String(problem || error?.message || '').trim().split(/\r?\n/).pop();
    fail(new Error(/SHAPES/.test(why) ? 'These clips have different shapes. Join only clips with the same shape.' : `The clip could not be read: ${why.slice(0, 200)}`));
  });
});

// A video of the Make video card, or a film that was joined from them.
function clip(id) {
  const meta = artifacts.readMeta(id);
  const html = meta && !meta.kind && /^Video: /.test(meta.title) ? artifacts.readHtml(id, meta.version) : '';
  const found = artifacts.mediaFile(/media:([0-9a-f]{12}\.mp4)/.exec(html || '')?.[1] || '');
  if (!found) throw new Error('This clip was not found in the library.');
  return { id, name: meta.title.replace(/^Video: /, ''), file: found.file, type: found.type, from: meta.made?.from, cut: meta.made?.cut || {} };
}

// The order that the user gave the scenes of a story. The first video of the story remembers it.
function sort({ root, order } = {}) {
  if (!Array.isArray(order) || !order.length || order.length > 200) throw new Error('The scenes could not be sorted.');
  clip(root);
  order.forEach(clip);
  artifacts.remake(root, { order });
}

let joining = false;
async function join({ clips, name } = {}, folders = []) {
  if (joining) throw new Error('Lufas is already joining clips. Wait until that is ready.');
  if (!Array.isArray(clips) || clips.length < 2) throw new Error('Choose at least two clips.');
  if (clips.length > MOST_CLIPS) throw new Error(`Join at most ${MOST_CLIPS} clips at once.`);
  const parts = clips.map(clip), dir = findComfy(folders);
  if (!dir) throw new Error('Lufas did not find the video program.');
  name = (String(name || '').trim() || `${parts[0].name}, joined`).replace(/\s+/g, ' ').slice(0, 60);
  const base = path.join(models3d.DIR, 'jobs', `film-${crypto.randomBytes(4).toString('hex')}`), out = `${base}.mp4`, order = `${base}.json`;
  joining = true;
  try {
    fs.mkdirSync(path.dirname(base), { recursive: true });
    // A clip that goes on from the one before starts with its last picture, which would be seen twice.
    fs.writeFileSync(order, JSON.stringify({ out, clips: parts.map((part, i) => ({ file: part.file, follows: i > 0 && part.from === parts[i - 1].id && !part.cut.start && !parts[i - 1].cut.end })) }));
    await clipsTool(dir, ['join', order]);
    const made = artifacts.create(`Video: ${name}`, page(out, parts.map((part, i) => `${i + 1}. ${part.name}`).join('\n')), { made: { parts: clips } });
    return { id: made.id, version: made.version };
  } finally {
    joining = false;
    fs.rmSync(out, { force: true });
    fs.rmSync(order, { force: true });
  }
}

// Cuts the start or the end of a clip. The clip as it was stays as the version before.
async function trim({ id, start, end } = {}, folders = []) {
  if (joining) throw new Error('Lufas is still working on another clip. Wait until that is ready.');
  if (![start, end].every(Number.isFinite) || start < 0 || end > 3600) throw new Error('Choose where the clip starts and ends.');
  if (end - start < 0.5) throw new Error('Keep at least half a second.');
  const { file, cut } = clip(id), dir = findComfy(folders);
  if (!dir) throw new Error('Lufas did not find the video program.');
  const base = path.join(models3d.DIR, 'jobs', `trim-${crypto.randomBytes(4).toString('hex')}`), out = `${base}.mp4`, order = `${base}.json`;
  joining = true;
  try {
    fs.mkdirSync(path.dirname(base), { recursive: true });
    fs.writeFileSync(order, JSON.stringify({ out, clips: [{ file, start, end }] }));
    const { shorter } = await clipsTool(dir, ['join', order]);
    // An animated version plays next to the original, which must then start later too.
    const beside = / data-start="([\d.]+)"/.exec(artifacts.readHtml(id, artifacts.readMeta(id).version));
    artifacts.update(id, [{ old_text: `src="media:${path.basename(file)}"`, new_text: `src="${out.replace(/\\/g, '/')}"` },
      ...(beside && start > 0 ? [{ old_text: beside[0], new_text: ` data-start="${Math.round((Number(beside[1]) + start) * 1000) / 1000}"` }] : [])]);
    artifacts.remake(id, { cut: { start: cut.start || start > 0, end: cut.end || shorter } });
    return { id, version: artifacts.readMeta(id).version };
  } finally {
    joining = false;
    fs.rmSync(out, { force: true });
    fs.rmSync(order, { force: true });
  }
}

// Takes the shape of the clip before, so both clips fit together. A clip that goes on from it also gets its last picture.
async function startPicture(mine, dir) {
  const at = path.join(models3d.DIR, 'jobs', `start-${mine.id}.png`);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  try {
    mine.step = mine.from ? 'Reading the last picture' : 'Reading the clip before it';
    const { width, height } = await clipsTool(dir, ['last', clip(mine.from || mine.after).file, at]);
    mine.shape = nearestShape(width, height);
    if (width % 32 === 0 && height % 32 === 0) mine.size = [width, height]; // an animated version can have a shape of its own
    if (mine.from) mine.picture = await upload(at, 'image/png', `lufas-start-${mine.id}.png`, 'The video program did not take the picture to start from.');
  } finally { fs.rmSync(at, { force: true }); }
}

/* A new version of a video that the user has */

// The video artifact that Lufas made after watching a video: its file, scenes and prompt.
function watched(id) {
  const meta = artifacts.readMeta(id), html = meta?.kind === 'video' ? artifacts.readHtml(id, meta.version) : '';
  const media = /<video src="media:([0-9a-f]{12}\.[a-z0-9]{3,4})"/.exec(html || '')?.[1], found = artifacts.mediaFile(media || '');
  if (!found) throw new Error('The original video was not found in the library.');
  let facts = {};
  try { facts = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1]); } catch {}
  return { id, name: meta.title, media, file: found.file, prompt: String(facts.prompt || ''), style: Object.hasOwn(STYLES, facts.style) ? facts.style : 'Anime',
    scenes: (Array.isArray(facts.scenes) ? facts.scenes : []).map(({ from, text }) => ({ from: Number(from) || 0, text: String(text || '') })) };
}
async function original(id, folders = []) {
  const { file, ...facts } = watched(id), dir = findComfy(folders);
  if (!dir) throw new Error('Lufas did not find the video program.');
  return { ...facts, ...await clipsTool(dir, ['look', file]), styles: Object.keys(STYLES), most: SECONDS.at(-1) };
}

// The shape of the original, in sizes that the model can make. A usual shape gets the usual size.
function sizeLike(width, height) {
  const shape = width / height, usual = Object.values(SHAPES).find(([w, h]) => Math.abs(w / h / shape - 1) < 0.04);
  if (usual) return usual;
  const side = n => Math.max(256, Math.round(n / 32) * 32), area = SHAPES.wide[0] * SHAPES.wide[1], kept = Math.min(2.4, Math.max(1 / 2.4, shape));
  return [side(Math.sqrt(area * kept)), side(Math.sqrt(area / kept))];
}
const nearestShape = (width, height) => Object.keys(SHAPES).sort((a, b) => Math.abs(SHAPES[a][0] / SHAPES[a][1] - width / height) - Math.abs(SHAPES[b][0] / SHAPES[b][1] - width / height))[0];

async function animate({ id, style, prompt, sound: wanted = 'clip', model = 'fast', start = 0, name } = {}, folders = []) {
  const free = () => {
    if (active()) throw new Error('Another video is still being made. Wait until it is ready, or press Cancel.');
    if (models3d.active()) throw new Error('A 3D model is being made. Wait until it is ready.');
  };
  free();
  const source = watched(id);
  prompt = String(prompt || '').trim();
  if (!prompt) throw new Error('Describe what happens in the video.');
  if (prompt.length > 6000) throw new Error('This description is too long. Use at most 6000 characters.');
  if (!Object.hasOwn(STYLES, style)) throw new Error('Choose a style from the list.');
  if (!SOUNDS.includes(wanted)) throw new Error('Choose a sound from the list.');
  if (!Object.hasOwn(MODELS, model)) throw new Error('Choose an AI model from the list.');
  const { comfy: dir, missingToFollow, sound } = state(folders);
  if (!dir) throw new Error('Lufas did not find the video program.');
  if (missingToFollow.length) throw new Error(`A file of the video AI is missing: ${missingToFollow[0]}`);
  if (wanted === 'new' && !sound) throw new Error('The files for new sounds are missing in the video program. Choose the sound of your clip.');
  const facts = await clipsTool(dir, ['look', source.file]);
  free(); // reading the video took a moment
  if (!Number.isFinite(start) || start < 0 || facts.seconds - start < 2) throw new Error('The part to animate must be at least 2 seconds.');
  const seconds = Math.min(SECONDS.at(-1), facts.seconds - start), size = sizeLike(facts.width, facts.height), ai = { name: MODELS[model].name, steps: model === 'fast' ? FOLLOW_STEPS : MODELS[model].steps };
  name = (String(name || '').trim() || `${source.name}, ${style.replace(/^[A-Z](?=[a-z])/, c => c.toLowerCase())}`).replace(/\s+/g, ' ').slice(0, 60);
  const remake = { id, name: source.name, start, style, sound: wanted }, shape = nearestShape(...size);
  const asked = { prompt, seconds: Math.round(seconds), shape, model, modelName: ai.name, refs: [], remake };
  job = { ai, asked, remake, source, name, size, from: null, picture: '', id: crypto.randomBytes(4).toString('hex'), prompt, seconds, shape, status: 'waiting', step: 'Starting', part: null, started: Date.now(), ended: 0, error: null, artifact: null, media: null,
    silent: false, order: '', card: false };
  run(job, dir, { sound: wanted === 'new' });
}

// Puts the part of the video that is followed in ComfyUI. It is smaller than the new video, because every step reads all of it.
async function giveVideo(mine, dir) {
  const base = path.join(models3d.DIR, 'jobs', `follow-${mine.id}`), out = `${base}.mp4`, order = `${base}.json`;
  const [width, height] = mine.size.map(n => Math.round(n * 2 / 3 / 32) * 32);
  fs.mkdirSync(path.dirname(base), { recursive: true });
  try {
    mine.step = 'Reading your video';
    fs.writeFileSync(order, JSON.stringify({ in: mine.source.file, out, start: mine.remake.start, count: pictureCount(mine.seconds), width, height }));
    await clipsTool(dir, ['ready', order]);
    mine.picture = await upload(out, 'video/mp4', `lufas-follow-${mine.id}.mp4`, 'The video program did not take your video.');
  } finally { for (const file of [out, order]) fs.rmSync(file, { force: true }); }
}
async function upload(file, type, name, problem) {
  const form = new FormData();
  form.append('image', new Blob([fs.readFileSync(file)], { type }), name);
  form.append('overwrite', 'true');
  const res = await fetch(`${COMFY}/upload/image`, { method: 'POST', body: form, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(problem);
  return (await res.json()).name;
}

/* Talking to ComfyUI */

async function comfy(route, body, limit = 15000) {
  const res = await fetch(COMFY + route, { signal: AbortSignal.timeout(limit), ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  const text = await res.text();
  if (!res.ok) throw new Error(refusal(text) || `ComfyUI answered ${res.status}.`);
  try { return JSON.parse(text); } catch { return null; }
}
function refusal(text) {
  try {
    const { error, node_errors: nodes } = JSON.parse(text);
    const first = Object.values(nodes || {})[0]?.errors?.[0];
    return `ComfyUI refused the video: ${[first?.message || error?.message, first?.details].filter(Boolean).join(', ').slice(0, 300)}`;
  } catch { return ''; }
}
const isUp = () => comfy('/system_stats', null, 3000).then(() => true, () => false);

function stopProgram() {
  const proc = program;
  program = null;
  if (!proc || proc.exitCode !== null) return;
  // python.exe of a venv starts a second one, so the whole tree is closed.
  execFile('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {});
}

// Lufas has its own steps for ComfyUI in comfy-nodes. This tells ComfyUI where they are.
function ownNodes() {
  const file = path.join(models3d.DIR, 'comfy-nodes.yaml');
  fs.mkdirSync(models3d.DIR, { recursive: true });
  fs.writeFileSync(file, `lufas:\n  custom_nodes: ${JSON.stringify(path.join(__dirname, 'comfy-nodes').replace(/\\/g, '/'))}\n`);
  return ['--extra-model-paths-config', file];
}

async function startProgram(dir, mine) {
  if (await isUp()) return;
  const what = mine.what || 'video';
  mine.step = `Starting the ${what} program`;
  const log = fs.openSync(LOG_FILE, 'w');
  const env = { ...process.env, PYTHONUNBUFFERED: '1', PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' };
  delete env.PYTHONPATH;
  delete env.PYTHONHOME;
  let problem = '';
  const proc = spawn(pythonOf(dir), ['main.py', ...ARGS, ...ownNodes()], { cwd: dir, env, windowsHide: true, stdio: ['ignore', log, log] });
  fs.closeSync(log);
  proc.on('error', error => { problem = error.message; });
  program = proc;
  for (const end = Date.now() + START_LIMIT; Date.now() < end && mine.status === 'making';) {
    await sleep(1500);
    if (await isUp()) return;
    if (problem || proc.exitCode !== null) throw new Error(`The ${what} program did not start. ${problem || lastLine()}`);
  }
  if (mine.status === 'making') throw new Error(`The ${what} program did not start within 12 minutes. Close other programs and try again.`);
}
function lastLine() {
  try { return fs.readFileSync(LOG_FILE, 'utf8').trim().split(/\r?\n/).pop().slice(0, 300); } catch { return ''; }
}

/* The steps for ComfyUI */

// The model only makes lengths of 5, 22, 39... pictures.
function pictureCount(seconds) {
  let n = Math.round(seconds * FPS);
  while (n % 17 !== 5) n++;
  return n;
}

// "Ethan: Hello" on a line of its own is said by Ethan. A line without a name is said by the main character.
function readLines(speech) {
  const lines = [], people = [];
  for (const text of String(speech || '').replace(/<\/?d>/gi, '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)) {
    const [, name, words] = /^([^:.!?,"]{1,30}):\s*(\S.*)$/.exec(text) || [null, '', text];
    const who = name.trim() || 'the main character', known = people.findIndex(p => p.toLowerCase() === who.toLowerCase());
    lines.push({ who, number: known < 0 ? people.push(who) : known + 1, words: words.replace(/^["“]|["”]$/g, '') });
  }
  return lines;
}
// The form that MiniMax describes for H3, with the spoken words between <d> and </d>.
function fullPrompt({ prompt, lines, language, thoughts, music, from }) {
  if (/overall_soundscape:/i.test(prompt)) return prompt;
  if (from) prompt = `The video starts exactly with the given first picture and goes on from there in one continuous shot, with the same people, faces, clothes, place, light and style. ${prompt}`;
  const said = lines.map(({ who, number, words }) => thoughts
    ? `The voice of ${who} (S${number}) is heard as an off-screen voice-over, sharing private thoughts, <d>[${language}] ${words}</d> while nobody's lips move.`
    : `${who[0].toUpperCase()}${who.slice(1)} (S${number}) speaks clearly, <d>[${language}] ${words}</d> with lips that match the words.`);
  return [`integrated_multimodal_description: [Shot 1] ${[prompt, ...said].join(' ')}`,
    `overall_soundscape: ${lines.length ? 'Clear, close speech over quiet' : 'Natural'} ambient audio that matches the scene.`,
    ...(music ? [`non_diegetic_music: ${music}`] : [])].join('\n');
}

// <Video 1> is the name that H3 gives the video it follows.
const inStyle = (prompt, style) => prompt.replace(/\b(?:anime|comic[- ]book|(?:3D )?cartoon)\b/gi, style.replace(/^[A-Z](?=[a-z])/, c => c.toLowerCase())); // the words can name another style
const followPrompt = ({ prompt, remake }) => [`integrated_multimodal_description: [Shot 1] Redraw <Video 1> as an animation, shot for shot: the same people, places, objects, actions, camera moves, cuts and timing as in <Video 1>, in a completely new look. ${STYLES[remake.style]} ${inStyle(prompt, remake.style)}`,
  'overall_soundscape: Natural ambient audio that matches the scene.'].join('\n');

// The sound program makes up voices when its words are about people, or even when they say "no speech". So it gets only
// the line about the sound, when there is one, without the parts that say what must not be heard.
const NOT_HEARD = 'speech, talking, human voice, whispering, mumbling, chatter, crying, singing, music, voiceover, narration';
const SOUND_LINE = /(?:^|\n)[ \t]*(?:overall_soundscape|audio|sounds?|sound effects)[ \t]*:[ \t]*([^\n]+)/i;
function soundWords(prompt) {
  const line = SOUND_LINE.exec(prompt)?.[1] || prompt;
  const parts = line.split(/(?<=[.!?])\s+/).map(part => part.split(/,\s*/).filter(bit => !/^(?:and )?(?:no|without|never)\b/i.test(bit)).join(', ').replace(/[,\s]+$/, '')).filter(Boolean);
  return parts.join(' ') || 'Natural ambient sound that fits the scene.';
}

// own: the file with which the video AI makes the sound too. sound: the other program does.
function steps(mine, { own, sound }) {
  const { id, seconds, shape, remake } = mine, prompt = references.addTo(mine.prompt, mine.asked.refs);
  const [width, height] = mine.size || SHAPES[shape], length = pictureCount(seconds), fast = mine.ai.steps <= 8, ai = [fast ? '2' : '1', 0], seed = crypto.randomInt(2 ** 31), name = file => file.split('/').pop();
  const words = remake ? followPrompt(mine) : fullPrompt({ ...mine, prompt });
  const node = (class_type, inputs) => ({ class_type, inputs });
  return {
    1: node('UNETLoader', { unet_name: mine.ai.file || name(remake ? FOLLOW.model : FILES.model), weight_dtype: 'default' }),
    ...(fast && { 2: node('LoraLoaderModelOnly', { model: ['1', 0], lora_name: name(remake ? FOLLOW.turbo : own ? VOICE.turbo : FILES.turbo), strength_model: 1 }) }),
    3: node('CLIPLoader', { clip_name: name(FILES.words), type: 'minimax', device: 'default' }),
    4: node('VAELoader', { vae_name: name(FILES.pictures) }),
    ...(remake ? {
      5: node('LoadVideo', { file: mine.picture }),
      6: node('GetVideoComponents', { video: ['5', 0] }),
      7: node('MiniMaxH3ReferenceToVideo', { clip: ['3', 0], vae: ['4', 0], prompt: words, width, height, length, ref_image_size: 'match', 'ref_videos.ref_video_0': ['6', 0] }),
    } : {
      7: node('MiniMaxH3ImageToVideo', { clip: ['3', 0], vae: ['4', 0], prompt: words, width, height, length, ...(mine.picture && { first_frame: ['6', 0] }) }),
      ...(mine.picture && { 6: node('LoadImage', { image: mine.picture }) }),
    }),
    8: node('BasicScheduler', { model: ai, scheduler: 'simple', steps: mine.ai.steps, denoise: 1 }),
    9: node('RandomNoise', { noise_seed: seed }),
    10: node('KSamplerSelect', { sampler_name: 'res_multistep' }),
    11: node('BasicGuider', { model: ai, conditioning: ['7', 0] }),
    12: node('SamplerCustomAdvanced', { noise: ['9', 0], guider: ['11', 0], sampler: ['10', 0], sigmas: ['8', 0], latent_image: ['7', 1] }),
    13: node('VAEDecode', { samples: ['12', 0], vae: ['4', 0] }),
    15: node('CreateVideo', { images: ['13', 0], fps: FPS, ...(remake?.sound === 'clip' ? { audio: ['6', 1] } : own ? { audio: ['24', 0] } : sound && { audio: ['22', 0] }) }),
    16: node('SaveVideo', { video: ['15', 0], filename_prefix: `lufas/${id}`, format: 'mp4', codec: 'h264' }),
    ...(own ? {
      23: node('VAELoader', { vae_name: name(own) }),
      24: node('VAEDecodeAudio', { samples: ['12', 0], vae: ['23', 0] }),
    } : sound && {
      20: node('MMAudioModelLoader', { mmaudio_model: name(SOUND.model), base_precision: 'fp16' }),
      21: node('MMAudioFeatureUtilsLoader', { vae_model: name(SOUND.vae), synchformer_model: name(SOUND.sync), clip_model: name(SOUND.clip), mode: '44k', precision: 'fp16' }),
      22: node('MMAudioSampler', { mmaudio_model: ['20', 0], feature_utils: ['21', 0], duration: Math.round(length / FPS * 100) / 100, steps: 25, cfg: 4.5, seed, prompt: soundWords(mine.prompt), negative_prompt: NOT_HEARD, mask_away_clip: SOUND_LINE.test(mine.prompt), // with words about the sound it only needs the timing of the pictures, not who is in them
        force_offload: true, images: ['13', 0] }),
    }),
  };
}
const STEP_NAMES = { 1: 'Loading the video AI', 2: 'Loading the video AI', 3: 'Reading your words', 5: 'Reading your video', 6: 'Reading your video', 7: 'Reading your words', 12: 'Making the pictures', 13: 'Finishing the pictures', 20: 'Making the sound', 21: 'Making the sound', 22: 'Making the sound', 23: 'Making the sound', 24: 'Making the sound', 15: 'Saving the video', 16: 'Saving the video' };

// ComfyUI says here which step it is at. Without it, the video is made all the same.
function follow(mine) {
  if (typeof WebSocket === 'undefined') return () => {};
  let socket;
  try { socket = new WebSocket(`${COMFY.replace(/^http/, 'ws')}/ws?clientId=${mine.id}`); } catch { return () => {}; }
  const at = (node, value, max) => {
    if (mine.status !== 'making' || !STEP_NAMES[node]) return;
    const counts = String(node) === '12' && max > 1;
    mine.step = STEP_NAMES[node] + (counts ? `, ${value} of ${max}` : '');
    mine.part = counts ? value / max : null;
  };
  socket.onmessage = ({ data }) => {
    if (typeof data !== 'string') return;
    try {
      const { type, data: d } = JSON.parse(data);
      if (d?.prompt_id && mine.order && d.prompt_id !== mine.order) return;
      if (type === 'executing' && d.node) at(d.node);
      if (type === 'progress') at(d.node, d.value, d.max);
    } catch {}
  };
  socket.onerror = () => {};
  return () => { try { socket.close(); } catch {} };
}

const plain = text => /avcodec_send_frame/.test(text)
  ? 'The pictures were made, but the sound was broken, so the video could not be saved.'
  : /out of memory|OutOfMemory|not enough memory|paging file/i.test(text)
  ? 'There was not enough memory for this video. Close other programs, or choose a shorter one.'
  : `The video program stopped: ${text.trim().split('\n')[0].slice(0, 300)}`;

async function waitForFile(mine, ending = /\.mp4$/i) {
  const what = mine.what || 'video';
  let lost = 0;
  for (const end = Date.now() + MAKE_LIMIT; Date.now() < end && mine.status === 'making';) {
    await sleep(2000);
    let found;
    try { found = (await comfy(`/history/${mine.order}`))?.[mine.order]; lost = 0; } catch {
      // While it loads a big model, ComfyUI can be silent for a while.
      if (program && program.exitCode !== null) throw new Error(plain(lastLine() || 'it closed by itself'));
      if (++lost > 20) throw new Error(`The ${what} program does not answer anymore.`);
      continue;
    }
    if (!found) continue;
    const failed = (found.status?.messages || []).find(([type]) => type === 'execution_error' || type === 'execution_interrupted');
    if (failed) throw new Error(failed[0] === 'execution_interrupted' ? `The ${what} was stopped in ComfyUI.` : plain(failed[1]?.exception_message || 'unknown error'));
    const file = Object.values(found.outputs || {}).flatMap(out => Object.values(out).flat()).find(f => ending.test(f?.filename || ''));
    if (file) return file;
    if (found.status?.completed) throw new Error(`The program finished, but there is no ${what}.`);
  }
  if (mine.status === 'making') throw new Error(`The ${what} took more than 60 minutes, so it was stopped.`);
  return null;
}

/* A video from start to end */

const safe = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const page = (file, prompt) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Video</title>
<style>body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;box-sizing:border-box;background:#141414;color:#ddd;font:15px/1.5 system-ui,sans-serif}video{max-width:100%;max-height:75vh;border-radius:8px}p{max-width:70ch;margin:0;white-space:pre-wrap}</style></head>
<body><video src="${file.replace(/\\/g, '/')}" controls loop></video><p>${safe(prompt)}</p></body></html>`;

// An animated version next to the original. The new video is the first one in the page, because clip() takes that one.
const comparePage = (file, { prompt, remake, source }) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Video</title>
<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;background:#141414;color:#ddd;font:15px/1.5 system-ui,sans-serif}#both{display:flex;flex-direction:row-reverse;justify-content:center;gap:12px;width:100%}figure{flex:1 1 0;min-width:0;max-width:1100px;margin:0}video{display:block;width:100%;max-height:68vh;border-radius:8px}figcaption{padding-top:6px;color:#aaa;font-size:13px}[hidden]{display:none!important}#choose{display:flex;flex-wrap:wrap;gap:8px}button{height:36px;padding:0 14px;border:1px solid #555;border-radius:8px;background:none;color:inherit;font:inherit;cursor:pointer}button[aria-pressed=true]{border-color:#a99bff;background:#2c2750}button:focus-visible{outline:2px solid #a99bff;outline-offset:2px}p{max-width:70ch;margin:0;white-space:pre-wrap}</style></head>
<body><div id="choose"><button type="button" data-show="both">Side by side</button><button type="button" data-show="old">Original</button><button type="button" data-show="new">${safe(remake.style)}</button></div>
<div id="both"><figure id="new"><video src="${file.replace(/\\/g, '/')}" controls loop playsinline></video><figcaption>${safe(remake.style)}</figcaption></figure><figure id="old"><video src="media:${source.media}" data-start="${remake.start}" muted playsinline preload="auto"></video><figcaption>Original</figcaption></figure></div><p>${safe(prompt)}</p>
<script>
const made = document.querySelector('#new video'), old = document.querySelector('#old video'), from = Number(old.dataset.start);
let show = 'both';
// Side by side, the original follows the new video without its own sound. Alone, it plays by itself.
const place = () => { old.currentTime = Math.min(from + made.currentTime, old.duration || Infinity); };
const follow = () => { if (show !== 'both') return; if (Math.abs(old.currentTime - from - made.currentTime) > 0.15) place(); if (!made.paused && old.paused && !old.ended) old.play().catch(() => {}); };
made.onplay = made.ontimeupdate = follow;
made.onseeked = () => { if (show === 'both') place(); };
made.onpause = () => { if (show === 'both') { old.pause(); place(); } };
old.onloadedmetadata = () => { if (show === 'both') place(); };
old.onclick = () => { if (show === 'both') made.paused ? made.play() : made.pause(); };
const choose = wanted => {
  show = wanted;
  made.pause(); old.pause();
  document.getElementById('new').hidden = show === 'old';
  document.getElementById('old').hidden = show === 'new';
  old.controls = show === 'old'; old.muted = show !== 'old';
  place();
  for (const button of document.querySelectorAll('[data-show]')) button.setAttribute('aria-pressed', button.dataset.show === show);
};
for (const button of document.querySelectorAll('[data-show]')) button.onclick = () => choose(button.dataset.show);
choose('both');
</script></body></html>`;

async function keep(mine, file) {
  const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder || '', type: file.type || 'output' });
  const res = await fetch(`${COMFY}/view?${query}`, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error('The finished video could not be read.');
  const at = path.join(models3d.DIR, 'jobs', `video-${mine.id}.mp4`);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, Buffer.from(await res.arrayBuffer()));
  try {
    // The library makes its own copy.
    const made = artifacts.create(`Video: ${mine.name}`, mine.remake ? comparePage(at, mine) : page(at, mine.prompt), { made: { ...(mine.from && { from: mine.from }), ...(mine.after && { after: mine.after }), asked: { ...mine.asked, shape: mine.shape } } });
    mine.media = /media:([0-9a-f]{12}\.mp4)/.exec(artifacts.readHtml(made.id, made.version))?.[1] || null;
    mine.artifact = { id: made.id, version: made.version };
  } finally { fs.rmSync(at, { force: true }); }
}

async function run(mine, dir, audio) {
  let unfollow = () => {};
  try {
    await models3d.clearCard(mine, NEEDS_FREE);
    if (mine.status !== 'waiting') return;
    mine.status = 'making';
    await startProgram(dir, mine);
    if (mine.status !== 'making') return;
    if (mine.from || mine.after) await startPicture(mine, dir);
    if (mine.remake) await giveVideo(mine, dir);
    if (mine.status !== 'making') return;
    mine.step = 'Loading the video AI';
    unfollow = follow(mine);
    mine.order = (await comfy('/prompt', { prompt: steps(mine, audio), client_id: mine.id })).prompt_id;
    if (mine.status !== 'making') return void await drop(mine);
    const file = await waitForFile(mine);
    if (!file || mine.status !== 'making') return;
    await keep(mine, file);
    if (mine.status === 'making') mine.status = 'done';
  } catch (error) {
    if (mine.status !== 'cancelled') {
      await drop(mine);
      mine.status = 'failed';
      mine.error = error.message;
    }
  } finally {
    unfollow();
    if (mine.picture) fs.rmSync(path.join(dir, 'input', path.basename(mine.picture)), { force: true });
    mine.step = null;
    mine.ended = Date.now();
    await release();
    mine.card = false;
  }
}

// A ComfyUI that the user started stays open, without the models.
async function release() {
  if (program) stopProgram(); else await comfy('/free', { unload_models: true, free_memory: true }, 5000).catch(() => {});
}

// Only takes back the order of Lufas, because the user can have other work in the same ComfyUI.
async function drop(mine) {
  if (!mine.order) return;
  await comfy('/queue', { delete: [mine.order] }, 5000).catch(() => {});
  await comfy('/interrupt', { prompt_id: mine.order }, 5000).catch(() => {});
}

const active = () => Boolean(job && (ACTIVE.includes(job.status) || job.card));
const cardTaken = () => Boolean(job?.card);

// from: the clip whose last picture it starts with. after: the clip before it in the story, for a new scene with a picture of its own.
function make({ model = 'fast', name, prompt, seconds, shape, speech, language = 'English', thoughts, music, from, after, refs } = {}, folders = []) {
  if (active()) throw new Error('Another video is still being made. Wait until it is ready, or press Cancel.');
  if (models3d.active()) throw new Error('A 3D model is being made. Wait until it is ready.');
  prompt = String(prompt || '').trim();
  if (!prompt) throw new Error(from ? 'Describe what happens next.' : 'Describe the video first.');
  if (from) after = '';
  if (from || after) clip(from || after); // it must still be there
  if (prompt.length > 6000) throw new Error('This description is too long. Use at most 6000 characters.');
  if (!SECONDS.includes(seconds) || !Object.hasOwn(SHAPES, shape)) throw new Error('Choose a length and a shape.');
  if (!LANGUAGES.includes(language)) throw new Error('Choose a language from the list.');
  const lines = readLines(speech), said = lines.map(line => line.words).join(' ');
  const used = references.use(refs), ownMusic = String(music || '').trim().replace(/\s+/g, ' ').slice(0, 300);
  music = [ownMusic, references.beats(used)].filter(Boolean).join(', ').slice(0, 600);
  const own = Boolean(lines.length || music);
  // Chinese and Japanese have no spaces, so their signs are counted.
  const count = /Chinese|Japanese/.test(language) ? said.replace(/\s/g, '').length / 1.6 : said.split(/\s+/).filter(Boolean).length, needs = Math.ceil(count / WORDS_A_SECOND);
  if (needs > seconds) throw new Error(needs > SECONDS.at(-1) ? `These words take about ${needs} seconds, and a video is at most ${SECONDS.at(-1)}. Use fewer words, or make more videos.` : `These words take about ${needs} seconds. Choose a longer video, or use fewer words.`);
  const { comfy: dir, missing, sound, voice } = state(folders);
  if (!dir) throw new Error('Lufas did not find the video program.');
  const ai = Object.entries(allModels(dir)).find(([id]) => id === model)?.[1];
  if (!ai) throw new Error('Choose an AI model from the list.');
  if (missing.length) throw new Error(`A file of the video AI is missing: ${missing[0]}`);
  if (own && !voice) throw new Error('The files for speech and music are missing in the video program.');
  // Many descriptions start with the same words about the style, so what is said tells the videos apart better.
  name = (String(name || '').trim() || lines[0]?.words || prompt).replace(/\s+/g, ' ').slice(0, 60);
  const asked = { prompt, speech: String(speech || '').trim().slice(0, 3000), music: ownMusic, language, thoughts: thoughts === true, seconds, shape, model, modelName: ai.name, refs: used };
  job = { ai, asked, name, from: from || null, after: after || null, picture: '', lines, language, thoughts: thoughts === true, music, id: crypto.randomBytes(4).toString('hex'), prompt, seconds, shape, status: 'waiting', step: 'Starting', part: null, started: Date.now(), ended: 0, error: null, artifact: null, media: null, silent: !own && !sound, order: '', card: false };
  run(job, dir, { own: own && voiceFile(dir), sound });
}

function cancel() {
  if (!job || !ACTIVE.includes(job.status)) return;
  job.status = 'cancelled';
  drop(job).finally(stopProgram);
}
function dismiss() {
  if (job && !active()) job = null;
}

module.exports = { state, setFolder, make, animate, original, join, trim, clip, sort, cancel, dismiss, active, cardTaken, stop: stopProgram, pictureCount,
  program: { findComfy, pythonOf, has, comfy, startProgram, stopProgram, waitForFile, drop, release, COMFY } }; // for music-maker.js
