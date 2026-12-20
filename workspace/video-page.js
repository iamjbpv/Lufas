// Runs in the hidden page of video.js. Saves pictures of a video with their times, and takes out the sound.
'use strict';
const LOOKS = 160; // places that are compared to find where the picture changes
const CLOSE = 6; // the pictures of a short part that is looked at again. Two go together, so they are larger
const FRAMES = 24, PER_SHEET = 6, SHEET = 1280; // the most pictures, how many go together, and the size of a sheet
const RATE = 16000; // the sound models want this many values a second
const SILENT = 0.0006;

const post = (what, body) => fetch(what, { method: 'POST', body: typeof body === 'object' && !(body instanceof Blob) ? JSON.stringify(body) : body });
// 65.25 -> "1:05.3", and "1:00:05.3" after an hour. The same as exact() in video.js.
const clock = s => { const t = Math.round(s * 10), h = Math.floor(t / 36000), m = Math.floor(t / 600) % 60; return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${(t % 600 / 10).toFixed(1).padStart(4, '0')}`; };
const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.round(w), height: Math.round(h) });
const video = Object.assign(document.createElement('video'), { muted: true, preload: 'auto', playsInline: true });

const once = (what, start) => new Promise((done, fail) => {
  const end = act => () => { clearTimeout(timer); video.removeEventListener(what, good); video.removeEventListener('error', bad); act(); };
  const good = end(done), bad = end(() => fail(new Error('This video cannot be opened. Its kind is not supported, or the file is damaged.')));
  const timer = setTimeout(end(() => fail(new Error('The video stopped answering.'))), 20000);
  video.addEventListener(what, good);
  video.addEventListener('error', bad);
  start();
});
async function go(time) {
  if (Math.abs(video.currentTime - time) < 0.001 && !video.seeking && video.readyState >= 2) return;
  await once('seeked', () => { video.currentTime = time; });
}

/* Pictures */

const small = canvas(48, 27).getContext('2d', { willReadFrequently: true });
function look() {
  small.drawImage(video, 0, 0, 48, 27);
  return small.getImageData(0, 0, 48, 27).data;
}
function difference(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return sum / (a.length / 4 * 3);
}

// Where the picture changes all at once.
async function findCuts(from, to) {
  const step = Math.max(0.2, (to - from) / LOOKS), seen = [];
  for (let t = from; t < to; t += step) { await go(t); seen.push({ t, data: look() }); }
  const changes = seen.slice(1).map((now, i) => ({ before: seen[i], now, much: difference(seen[i].data, now.data) }));
  const usual = changes.map(c => c.much).sort((a, b) => a - b)[Math.floor(changes.length / 2)] || 0;
  const found = changes.filter(c => c.much > 12 && c.much > usual * 3).sort((a, b) => b.much - a.much).slice(0, FRAMES - 6);
  for (const c of found) {
    let { before, now } = c;
    while (now.t - before.t > 0.11) { // looks in the middle, until it is exact
      const t = (before.t + now.t) / 2;
      await go(t);
      const middle = { t, data: look() };
      if (difference(before.data, middle.data) > difference(middle.data, now.data)) now = middle; else before = middle;
    }
    c.t = now.t;
  }
  return found.map(c => c.t).sort((a, b) => a - b);
}

// The moments to save: the start, just after each change, the end, and the rest in the longest gaps.
function choose(from, to, cuts, close) {
  const span = to - from, most = close ? CLOSE : Math.min(FRAMES, Math.max(6, Math.round(span * 1.6)));
  const times = [from];
  for (const t of [...cuts.map(c => c + 0.15), to - Math.min(0.15, span / 20)]) if (t - times.at(-1) > 0.15 && t < to) times.push(t);
  while (times.length < most && times.length > 1) {
    let at = 0;
    for (let i = 1; i < times.length - 1; i++) if (times[i + 1] - times[i] > times[at + 1] - times[at]) at = i;
    if (times[at + 1] - times[at] < 0.3) break;
    times.splice(at + 1, 0, (times[at] + times[at + 1]) / 2);
  }
  return times;
}

async function savePictures(times, together) {
  const shape = video.videoWidth / video.videoHeight, count = Math.min(together, times.length);
  let best = null; // the columns that make the pictures largest
  for (let columns = 1; columns <= count; columns++) {
    const w = Math.floor(Math.min(SHEET / columns, SHEET / Math.ceil(count / columns) * shape));
    if (!best || w > best.w) best = { columns, w, h: Math.floor(w / shape) };
  }
  const { columns, w, h } = best;
  for (let first = 0; first < times.length; first += together) {
    const part = times.slice(first, first + together);
    const sheet = canvas(Math.min(columns, part.length) * w, Math.ceil(part.length / columns) * h), draw = sheet.getContext('2d');
    for (const [n, time] of part.entries()) {
      await go(time);
      const x = n % columns * w, y = Math.floor(n / columns) * h, text = clock(time), size = Math.max(16, Math.round(Math.min(w, h) / 12));
      draw.drawImage(video, x, y, w - 4, h - 4);
      draw.font = `600 ${size}px "Segoe UI", sans-serif`;
      draw.fillStyle = '#000';
      draw.fillRect(x, y, draw.measureText(text).width + size * 0.8, size * 1.5);
      draw.fillStyle = '#fff';
      draw.fillText(text, x + size * 0.4, y + size * 1.1);
      const tiny = canvas(Math.max(40, 84 * shape), 84);
      tiny.getContext('2d').drawImage(video, 0, 0, tiny.width, tiny.height);
      await post('frame', { at: time, small: tiny.toDataURL('image/jpeg', 0.7) });
    }
    await post('sheet', await new Promise(done => sheet.toBlob(done, 'image/jpeg', 0.85)));
  }
}

/* Sound */

function wav(values) {
  const file = new DataView(new ArrayBuffer(44 + values.length * 2));
  const text = (at, words) => [...words].forEach((c, i) => file.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); file.setUint32(4, 36 + values.length * 2, true); text(8, 'WAVEfmt ');
  file.setUint32(16, 16, true); file.setUint16(20, 1, true); file.setUint16(22, 1, true); file.setUint32(24, RATE, true);
  file.setUint32(28, RATE * 2, true); file.setUint16(32, 2, true); file.setUint16(34, 16, true); text(36, 'data'); file.setUint32(40, values.length * 2, true);
  values.forEach((v, i) => file.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true));
  return new Blob([file.buffer], { type: 'audio/wav' });
}

// Does the file name a sound track? A track that cannot be read is something else than no sound.
function hasTrack(bytes) {
  const find = word => {
    const want = [...word].map(c => c.charCodeAt(0));
    for (let i = bytes.indexOf(want[0]); i >= 0; i = bytes.indexOf(want[0], i + 1)) if (want.every((c, n) => bytes[i + n] === c)) return true;
    return false;
  };
  const mp4 = String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp';
  return (mp4 ? ['soun'] : ['soun', 'A_OPUS', 'A_VORBIS', 'A_AAC', 'A_MPEG', 'A_AC3', 'A_EAC3', 'A_FLAC', 'A_PCM', '\x01vorbis', 'OpusHead']).some(find);
}

async function hear(from, to, { hear: wanted, size }) {
  // Not as a video: a download manager, such as IDM, takes sounds and videos away and leaves an empty answer.
  const bytes = await (await fetch('bytes')).arrayBuffer();
  if (bytes.byteLength !== size) return post('nosound', { kind: 'unread' });
  if (!hasTrack(new Uint8Array(bytes))) return post('nosound', { kind: 'none' });
  if (!wanted) return; // video.js knows why
  let sound;
  try { sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes); } catch { return post('nosound', { kind: 'unread' }); }
  const first = Math.floor(from * RATE), values = new Float32Array(Math.max(0, Math.min(sound.length, Math.ceil(to * RATE)) - first));
  for (let n = 0; n < sound.numberOfChannels; n++) {
    const one = sound.getChannelData(n).subarray(first);
    for (let i = 0; i < values.length; i++) values[i] += one[i] / sound.numberOfChannels;
  }
  if (!values.some(v => Math.abs(v) > SILENT)) return post('nosound', { kind: 'silent' });
  await post('sound', wav(values));
  try {
    const { AudioClassifier } = await import('./sounds/audio_bundle.mjs');
    const finder = await AudioClassifier.createFromOptions({ wasmLoaderPath: 'sounds/audio_wasm_internal.js', wasmBinaryPath: 'sounds/audio_wasm_internal.wasm' },
      { baseOptions: { modelAssetPath: 'sounds/yamnet.tflite' }, maxResults: 8, scoreThreshold: 0.1 });
    await post('sounds', finder.classify(values, RATE).map(p => ({ at: (p.timestampMs || 0) / 1000, top: p.classifications[0].categories.map(c => [c.categoryName, Math.round(c.score * 100) / 100]) })));
  } catch (error) { await post('trouble', String(error?.stack || error).slice(0, 2000)); }
}

(async () => {
  const job = await (await fetch('job')).json();
  await once('loadeddata', () => { video.src = 'file'; });
  if (!video.videoWidth) throw new Error('This file has no pictures, only sound.');
  if (!Number.isFinite(video.duration)) await once('seeked', () => { video.currentTime = 1e7; }); // some recordings do not say how long they are
  const duration = Number.isFinite(video.duration) ? video.duration : video.currentTime;
  const from = Math.min(job.from ?? 0, Math.max(0, duration - 0.5)), to = Math.min(job.to ?? duration, duration), heardTo = Math.min(to, from + job.longest);
  await post('info', { duration, width: video.videoWidth, height: video.videoHeight, from, to, heardTo });
  const sound = hear(from, heardTo, job).catch(() => post('nosound', { kind: 'unread' }));
  const close = (job.from ?? job.to ?? null) !== null && to - from <= 10;
  const cuts = await findCuts(from, to), times = choose(from, to, cuts, close);
  await post('times', { cuts, times });
  await savePictures(times, close ? 2 : PER_SHEET);
  await sound;
  await post('done', '');
})().catch(error => post('failed', error.message));
