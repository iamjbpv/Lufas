// Makes a 3D model online with Tripo, using the user's own account and key.
// Nothing here runs by itself: models3d.js calls it after the user says yes.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const TEST_URL = process.env.TRIPO_URL; // only for tests with a pretend Tripo
const BASE = TEST_URL || 'https://openapi.tripo3d.ai/v3';
const WAIT = Number(process.env.TRIPO_WAIT) || 3000;
const MAX_MODEL = 200 * 1024 * 1024;
const MAX_TIME = 20 * 60 * 1000;

/* The key, encrypted by Windows for this user account */

// The text goes through standard input, so it never appears in a command.
function windowsCrypt(action, base64) {
  const script = 'Add-Type -AssemblyName System.Security; '
    + '$b = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); '
    + `$o = [Security.Cryptography.ProtectedData]::${action}($b, $null, 'CurrentUser'); `
    + '[Console]::Out.Write([Convert]::ToBase64String($o))';
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Windows could not protect or read the saved key. Enter the key again.'));
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 20000 });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stdin.on('error', () => {});
    child.on('error', fail);
    child.on('close', code => code === 0 && out.trim() ? resolve(out.trim()) : fail());
    child.stdin.end(base64);
  });
}

const keyFile = dir => path.join(dir, 'tripo.key');
const hasKey = dir => fs.existsSync(keyFile(dir));
const forgetKey = dir => fs.rmSync(keyFile(dir), { force: true });

async function readKey(dir) {
  if (!hasKey(dir)) throw new Error('Enter your Tripo key in 3D setup first.');
  return Buffer.from(await windowsCrypt('Unprotect', fs.readFileSync(keyFile(dir), 'utf8')), 'base64').toString('utf8');
}

// Asks Tripo whether the key works before saving it.
async function saveKey(dir, key) {
  key = typeof key === 'string' ? key.trim() : '';
  if (!/^[\x21-\x7e]{8,300}$/.test(key)) throw new Error('That does not look like a Tripo key. Copy the whole key and try again.');
  await request(key, '/account/balance');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(keyFile(dir), await windowsCrypt('Protect', Buffer.from(key, 'utf8').toString('base64')));
}

/* Talking to Tripo */

class TripoError extends Error {} // Tripo answered, and the answer was no

async function request(key, route, body, signal) {
  const options = { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.any([AbortSignal.timeout(120000), ...(signal ? [signal] : [])]) };
  if (body instanceof FormData) Object.assign(options, { method: 'POST', body });
  else if (body) {
    Object.assign(options, { method: 'POST', body: JSON.stringify(body) });
    options.headers['Content-Type'] = 'application/json';
  }
  let res, data = null;
  try { res = await fetch(BASE + route, options); } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Tripo could not be reached. Check your internet connection.');
  }
  try { data = await res.json(); } catch {}
  if (res.status === 401) throw new TripoError('Tripo did not accept the key. Check it in 3D setup.');
  if (data?.code === 2010) throw new TripoError('There is not enough money on your Tripo account.');
  if (res.status === 429 || res.status >= 500) throw new Error('Tripo is busy. Try again later.');
  if (!res.ok || data?.code) throw new TripoError(`Tripo refused the request: ${String(data?.message || `error ${res.status}`).slice(0, 200)}`);
  return data?.data || {};
}

const pause = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

async function download(url, signal) {
  const secure = address => TEST_URL || new URL(address).protocol === 'https:';
  if (!url || !secure(url)) throw new Error('the download address is not safe');
  const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(10 * 60 * 1000)]) });
  if (!res.ok || !secure(res.url)) throw new Error(`the download failed (${res.status})`);
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_MODEL) throw new Error('the file is larger than 200 MB');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Sends the picture, waits and returns the GLB file. This costs the user money,
// so it never starts a second task by itself.
async function make({ dir, version, picture, signal, onStep }) {
  const key = await readKey(dir);
  onStep('Sending the picture to Tripo');
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(picture)], { type: 'image/png' }), 'picture.png');
  const { file_token: token } = await request(key, '/files', form, signal);
  if (!token) throw new Error('Tripo did not accept the picture.');
  const { task_id: task } = await request(key, '/generation/image-to-model', { input: token, model: version, texture: true, pbr: true }, signal);
  if (!task) throw new Error('Tripo did not start. Check your Tripo account before you try again.');

  const lost = why => new Error(`${why} The model may still be finished and charged. Look for task ${task} in your Tripo account.`);
  const end = Date.now() + MAX_TIME;
  let misses = 0;
  for (;;) {
    await pause(WAIT, signal);
    if (Date.now() > end) throw lost('Tripo took more than 20 minutes.');
    let now;
    try { now = await request(key, `/tasks/${encodeURIComponent(task)}`, undefined, signal); misses = 0; } catch (error) {
      if (signal.aborted) throw error;
      if (error instanceof TripoError || ++misses >= 10) throw lost(error.message);
      continue;
    }
    if (now.status === 'success') {
      onStep('Downloading the model');
      try { return await download(now.output?.model_url, signal); } catch (error) {
        if (signal.aborted) throw error;
        throw lost(`The model is ready, but ${error.message}.`);
      }
    }
    if (['failed', 'cancelled', 'banned', 'expired'].includes(now.status)) throw new Error('Tripo could not make this model. Failed models are not charged.');
    onStep(now.status === 'queued' ? 'Waiting in line at Tripo' : `Tripo is making the model: ${Math.round(now.progress || 0)}%`);
  }
}

module.exports = { windowsCrypt, hasKey, saveKey, forgetKey, make };
