// Make music: a song from words, or a longer version of a song the user has, with ACE-Step 1.5 in the same ComfyUI
// that video-maker.js uses. Lufas brings no music AI itself. comfy-nodes/lufas_music.py is what goes on from a song.
'use strict';
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const artifacts = require('./artifacts.js');
const models3d = require('./models3d.js');
const videoMaker = require('./video-maker.js');
const files = require('./model-files.js');
const references = require('./references.js');
const { findComfy, pythonOf, has, comfy, startProgram, stopProgram, waitForFile, drop, release, COMFY } = videoMaker.program;

const MODEL = 'checkpoints/ace_step_1.5_turbo_aio.safetensors';
// The choices in the card. Every other model only replaces the part that makes the sound, so it needs the first file too.
const HUB = 'https://huggingface.co/Comfy-Org/ACE-Step-1.5/resolve/main/';
const XL = 'split_files/diffusion_models/';
const MODELS = {
  turbo: { name: 'ACE-Step 1.5 Turbo, fast', steps: 8, cfg: 1, get: { file: MODEL, bytes: 10025478736, sha256: '67b0f43aa5c51c840bd0228e6a935d8ff416ec87e5df2fc0637da17a561252bc', url: `${HUB}checkpoints/ace_step_1.5_turbo_aio.safetensors` } },
  xlturbo: { name: 'ACE-Step 1.5 XL Turbo, bigger and still fast', steps: 8, cfg: 1, file: 'diffusion_models/acestep_v1.5_xl_turbo_bf16.safetensors',
    get: { bytes: 9974719892, sha256: '86a1afb0a1f711f0e3304ff65d874df3ae6783db683dcf982513fb9b6d14ae71', url: `${HUB}${XL}acestep_v1.5_xl_turbo_bf16.safetensors` } },
  xl: { name: 'ACE-Step 1.5 XL, best detail (slowest)', steps: 50, cfg: 7, file: 'diffusion_models/acestep_v1.5_xl_sft_bf16.safetensors',
    get: { bytes: 9974719930, sha256: '3c05ae268353b3540fb1fd7db4fd77ffbda9802ec641b624e15648e030ecf3ce', url: `${HUB}${XL}acestep_v1.5_xl_sft_bf16.safetensors` } },
};
for (const m of Object.values(MODELS)) m.get.file ||= m.file;
// Other ACE-Step 1.5 files in the folder of ComfyUI are added by themselves. "turbo" in the name means that few steps are enough.
function allModels(dir) {
  const known = Object.values(MODELS).map(m => m.file && path.basename(m.file)), found = dir ? files.find(dir, 'diffusion_models', /ace[-_ ]?step.*1[._]5/i).filter(name => !known.includes(name)) : [];
  return { ...MODELS, ...Object.fromEntries(found.map(name => [`file:${name}`, { name: `${name.replace(/\.safetensors$/i, '')} (your file)`, file: `diffusion_models/${name}`, ...(/turbo/i.test(name) ? { steps: 8, cfg: 1 } : { steps: 50, cfg: 7 }) }])) };
}
const NEEDS_FREE = Number(process.env.MUSIC_NEEDS_FREE ?? 10); // GB of graphics memory
const TRIES = 3, LONGEST_GAP = 0.8; // seconds
const SECONDS = [30, 60, 120, 180, 240];
const LANGUAGES = { Filipino: 'tl', English: 'en', Arabic: 'ar', Chinese: 'zh', French: 'fr', German: 'de', Hindi: 'hi', Indonesian: 'id', Italian: 'it', Japanese: 'ja', Korean: 'ko', Portuguese: 'pt', Russian: 'ru', Spanish: 'es', Thai: 'th', Vietnamese: 'vi' };
const SPEEDS = { slow: 75, medium: 100, fast: 130 };
const MOODS = { bright: 'C major', serious: 'A minor' };
const KEY = /^[A-G][#b]? (major|minor)$/;
const SONG = /\.(mp3|wav|flac|ogg|m4a)$/i;
const MAX_SONG = 25 * 1024 * 1024;
const JOBS = path.join(models3d.DIR, 'jobs');
const ACTIVE = ['waiting', 'making'];

let job = null;
const starts = new Map(); // the songs to go on with: id -> { file, name, seconds, bpm, key, keep }
const active = () => Boolean(job && (ACTIVE.includes(job.status) || job.card));
const cardTaken = () => Boolean(job?.card);

function state(folders) {
  const dir = findComfy(folders);
  return {
    comfy: dir, models: Object.entries(allModels(dir)).map(([id, { name, get }]) => ({ id, name, get: dir && get ? files.state(dir, get) : null })), missing: dir && !has(dir, MODEL) ? [MODEL] : [], seconds: SECONDS, languages: Object.keys(LANGUAGES),
    job: job && { id: job.id, name: job.name, asked: job.asked, status: job.status, step: job.step, started: job.started, ended: job.ended, error: job.error, artifact: job.artifact, media: job.media },
  };
}

/* The song to go on with */

async function useSong({ name, data } = {}, folders = []) {
  const ending = SONG.exec(String(name || ''))?.[0].toLowerCase();
  if (!ending) throw new Error('Choose an .mp3, .wav, .flac, .ogg or .m4a file.');
  const sound = Buffer.from(String(data || ''), 'base64');
  if (!sound.length) throw new Error('This file is empty.');
  if (sound.length > MAX_SONG) throw new Error('This file is larger than 25 MB. Use an .mp3 of the song.');
  const dir = findComfy(folders);
  if (!dir) throw new Error('Lufas did not find the music program.');
  const id = crypto.randomBytes(4).toString('hex'), file = path.join(JOBS, `song-${id}${ending}`);
  fs.mkdirSync(JOBS, { recursive: true });
  fs.writeFileSync(file, sound);
  try {
    const heard = await listen(dir, file);
    if (heard.seconds < 5) throw new Error('This song is too short to go on with. Use at least 5 seconds.');
    // Only one song at a time, and never the one of a job.
    for (const [old, { file: before }] of starts) if (!(active() && job.start?.file === before)) { fs.rmSync(before, { force: true }); starts.delete(old); }
    starts.set(id, { file, name: path.basename(String(name)).replace(SONG, ''), ...heard });
    return { id, name: starts.get(id).name, ...heard };
  } catch (error) { fs.rmSync(file, { force: true }); throw error; }
}
const listen = (dir, file, ...more) => new Promise((done, fail) => {
  const env = { ...process.env, PYTHONUTF8: '1' };
  delete env.PYTHONPATH;
  delete env.PYTHONHOME;
  execFile(pythonOf(dir), ['-I', path.join(__dirname, 'music-listen.py'), file, ...more], { env, windowsHide: true, timeout: 3 * 60 * 1000 }, (error, out, problem) => {
    if (!error) { try { return done(JSON.parse(out.trim().split('\n').pop())); } catch {} }
    fail(new Error(/No module named/.test(problem) ? 'The music program cannot listen to songs, because its "librosa" part is missing.' : 'This song could not be read. Try another file.'));
  });
});

/* The steps for ComfyUI */

function steps(mine) {
  const { cfg, steps: count, file } = mine.ai, { style, lyrics, seconds, language, bpm, key, start, seed } = mine, words = lyrics || '[Instrumental]';
  const node = (class_type, inputs) => ({ class_type, inputs });
  const about = { tags: [style, mine.beats].filter(Boolean).join(', '), lyrics: words, seed, bpm, duration: seconds, language, keyscale: key, clip: ['1', 1] };
  return {
    1: node('CheckpointLoaderSimple', { ckpt_name: path.basename(MODEL) }),
    ...(file && { 10: node('UNETLoader', { unet_name: path.basename(file), weight_dtype: 'default' }) }),
    2: node('ModelSamplingAuraFlow', { model: [file ? '10' : '1', 0], shift: 3 }),
    ...(start ? {
      3: node('LoadAudio', { audio: mine.song }),
      4: node('LufasContinueSong', { ...about, model: ['2', 0], vae: ['1', 2], audio: ['3', 0], keep: mine.keep }),
    } : {
      3: node('EmptyAceStep1.5LatentAudio', { seconds, batch_size: 1 }),
      4: node('TextEncodeAceStepAudio1.5', { ...about, timesignature: '4', generate_audio_codes: true, cfg_scale: 2, temperature: 0.85, top_p: 0.9, top_k: 0, min_p: 0 }),
    }),
    5: node('ConditioningZeroOut', { conditioning: ['4', 0] }),
    6: node('KSampler', { model: start ? ['4', 2] : ['2', 0], seed, steps: count, cfg, sampler_name: 'euler', scheduler: 'simple', positive: ['4', 0], negative: ['5', 0], latent_image: start ? ['4', 1] : ['3', 0], denoise: 1 }),
    7: node('VAEDecodeAudio', { samples: ['6', 0], vae: ['1', 2] }),
    ...(start && { 8: node('LufasKeepStart', { song: ['7', 0], start: ['3', 0], keep: mine.keep }) }),
    9: node('SaveAudioMP3', { audio: [start ? '8' : '7', 0], filename_prefix: `lufas/song-${mine.id}`, quality: '320k' }),
  };
}

async function giveSong(mine) {
  if (!Object.keys(await comfy('/object_info/LufasContinueSong').catch(() => null) || {}).length) throw new Error('ComfyUI is open without the part that goes on with a song. Close ComfyUI, and Lufas starts it the right way.');
  const form = new FormData();
  form.append('image', new Blob([fs.readFileSync(mine.start.file)]), `lufas-song-${mine.id}${path.extname(mine.start.file)}`);
  form.append('overwrite', 'true');
  const res = await fetch(`${COMFY}/upload/image`, { method: 'POST', body: form, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error('The music program did not take the song.');
  mine.song = (await res.json()).name;
}

/* A song from start to end */

const safe = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const page = (mine, file) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Song</title>
<style>body{margin:0;min-height:100vh;box-sizing:border-box;padding:32px 24px;background:#141414;color:#ddd;font:16px/1.6 system-ui,sans-serif}main{max-width:60ch;margin:0 auto}h1{margin:0 0 16px;font-size:24px;line-height:1.3}audio{width:100%}p{color:#aaa}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}</style></head>
<body><main><h1>${safe(mine.name)}</h1><audio src="${file.replace(/\\/g, '/')}" controls></audio><p>${safe(mine.style || mine.beats)}</p><pre>${safe(mine.lyrics)}</pre></main></body></html>`;

async function fetchSong(file) {
  const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder || '', type: file.type || 'output' });
  const res = await fetch(`${COMFY}/view?${query}`, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error('The finished song could not be read.');
  return Buffer.from(await res.arrayBuffer());
}
// Puts the song in a file for as long as the work with it takes.
async function withFile(mine, sound, work) {
  const at = path.join(JOBS, `song-${mine.id}.mp3`);
  fs.mkdirSync(JOBS, { recursive: true });
  fs.writeFileSync(at, sound);
  try { return await work(at); } finally { fs.rmSync(at, { force: true }); }
}
const gapAfter = (mine, dir, sound) => withFile(mine, sound, at => listen(dir, at, 'gap', String(mine.keep)).then(heard => heard.gap, () => 0));
// The library makes its own copy.
const keepSong = (mine, sound) => withFile(mine, sound, at => {
  const made = artifacts.create(`Song: ${mine.name}`, page(mine, at), { made: { asked: mine.asked } });
  mine.media = /media:([0-9a-f]{12}\.mp3)/.exec(artifacts.readHtml(made.id, made.version))?.[1] || null;
  mine.artifact = { id: made.id, version: made.version };
});

async function run(mine, dir) {
  try {
    await models3d.clearCard(mine, NEEDS_FREE);
    if (mine.status !== 'waiting') return;
    mine.status = 'making';
    await startProgram(dir, mine);
    if (mine.status !== 'making') return;
    if (mine.start) await giveSong(mine);
    if (mine.status !== 'making') return;
    let best = null;
    const tries = mine.ai.steps > 8 ? 1 : TRIES; // a slow model would use a lot of electricity
    for (let n = 1; n <= tries; n++) {
      mine.step = n === 1 ? 'Making the song' : `The song stopped after your part, so it is made again (${n} of ${tries})`;
      mine.order = (await comfy('/prompt', { prompt: steps(mine), client_id: mine.id })).prompt_id;
      if (mine.status !== 'making') return void await drop(mine);
      const file = await waitForFile(mine, /\.mp3$/i);
      if (!file || mine.status !== 'making') return;
      const sound = await fetchSong(file);
      // Sometimes the AI ends the song after the given part and starts a new one. The best try is kept.
      const gap = mine.start ? await gapAfter(mine, dir, sound) : 0;
      if (!best || gap < best.gap) best = { sound, gap };
      if (mine.status !== 'making') return;
      if (best.gap <= LONGEST_GAP) break;
      mine.seed = crypto.randomInt(2 ** 31);
    }
    await keepSong(mine, best.sound);
    if (mine.status === 'making') mine.status = 'done';
  } catch (error) {
    if (mine.status !== 'cancelled') {
      await drop(mine);
      Object.assign(mine, { status: 'failed', error: error.message });
    }
  } finally {
    if (mine.song) fs.rmSync(path.join(dir, 'input', path.basename(mine.song)), { force: true });
    mine.step = null;
    mine.ended = Date.now();
    await release();
    mine.card = false;
  }
}

function make({ model = 'turbo', name, style, lyrics, language = 'Filipino', seconds, speed = 'medium', mood = 'bright', start, keep, refs } = {}, folders = []) {
  if (active()) throw new Error('Another song is still being made. Wait until it is ready, or press Cancel.');
  if (videoMaker.active()) throw new Error('A video is being made. Wait until it is ready.');
  if (models3d.active()) throw new Error('A 3D model is being made. Wait until it is ready.');
  style = String(style || '').trim().replace(/\s+/g, ' ');
  lyrics = String(lyrics || '').trim();
  const used = references.use(refs).filter(ref => ref.type === 'beat'), beats = references.beats(used);
  if (!style && !beats) throw new Error('Describe the style of the song first.');
  if (style.length > 1000 || lyrics.length > 6000) throw new Error('This text is too long.');
  if (!SECONDS.includes(seconds)) throw new Error('Choose a length.');
  if (!Object.hasOwn(LANGUAGES, language) || !Object.hasOwn(SPEEDS, speed) || !Object.hasOwn(MOODS, mood)) throw new Error('Choose from the lists.');
  const from = start ? starts.get(String(start)) : null;
  if (start && !from) throw new Error('Choose your song again.');
  if (from) {
    keep = Math.floor((Number(keep) || from.keep) * 5) / 5;
    if (keep < 3 || keep > from.seconds) throw new Error(`Go on from a moment between 3 and ${Math.floor(from.seconds)} seconds.`);
    if (keep > seconds - 10) throw new Error('Choose a longer song, so there is room for the new part.');
  }
  const { comfy: dir, missing } = state(folders), ai = Object.entries(allModels(dir)).find(([id]) => id === model)?.[1];
  if (!dir) throw new Error('Lufas did not find the music program.');
  if (missing.length) throw new Error(`The file of the music AI is missing: ${missing[0]}`);
  if (!ai) throw new Error('Choose an AI model from the list.');
  if (ai.file && !has(dir, ai.file)) throw new Error('This AI model is not on this PC yet. Press Download, or choose another one.');
  name = (String(name || '').trim() || (from ? `${from.name}, full version` : style || used[0].name)).replace(/\s+/g, ' ').slice(0, 60);
  job = {
    what: 'song', ai, beats, asked: { style, lyrics, language, seconds, speed, mood, model, modelName: ai.name, refs: used, ...(from && { start: from.name, keep }) }, id: crypto.randomBytes(4).toString('hex'), name, style, lyrics, language: LANGUAGES[language], seconds, start: from, keep,
    bpm: from ? Math.min(300, Math.max(10, from.bpm)) : SPEEDS[speed], key: from && KEY.test(from.key) ? from.key : MOODS[mood], seed: crypto.randomInt(2 ** 31),
    status: 'waiting', step: 'Starting', started: Date.now(), ended: 0, error: null, artifact: null, media: null,
  };
  run(job, dir);
}

function getModel({ model } = {}, folders = [], pause = false) {
  const dir = findComfy(folders);
  if (!dir) throw new Error('Lufas did not find the music program.');
  if (!Object.hasOwn(MODELS, model)) throw new Error('Choose an AI model from the list.');
  (pause ? files.pause : files.get)(dir, MODELS[model].get);
}

function cancel() {
  if (!job || !ACTIVE.includes(job.status)) return;
  job.status = 'cancelled';
  drop(job).finally(stopProgram);
}
function dismiss() {
  if (job && !active()) job = null;
}

module.exports = { state, useSong, make, getModel, cancel, dismiss, active, cardTaken };
