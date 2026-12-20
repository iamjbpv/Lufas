// Videos in the chat: the card of an attached video, the line about hearing above the message box, and what the video
// watcher sees and hears while it works. video.js on the server does the work.
'use strict';

const isVideo = name => /\.(?:mp4|webm|mov|m4v|ogv|mkv)$/i.test(name || '');
const videoClock = s => { const t = Math.floor(s + 0.05), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60; return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(t % 60).padStart(2, '0')}`; };
const videoLength = s => s < 60 ? `${Math.max(1, Math.round(s))} ${Math.round(s) === 1 ? 'second' : 'seconds'}` : `${videoClock(s)} minutes`;
const videoIcon = path => { const span = el('span', { className: 'videoIcon' }); span.innerHTML = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`; return span; };

/* The card of an attached video */

const videoShots = new Map(); // name and size, or the saved path -> { picture, seconds }
const shotName = file => `${file.name} ${file.size}`;

// One picture and the length of a video that the user attached.
function videoShot(file) {
  const name = shotName(file);
  if (!videoShots.has(name)) videoShots.set(name, new Promise(done => {
    const url = URL.createObjectURL(file), video = el('video', { muted: true, preload: 'auto' });
    const end = shot => { clearTimeout(timer); video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); done(shot); };
    const timer = setTimeout(() => end({}), 10000);
    video.onerror = () => end({});
    video.onloadeddata = () => { video.currentTime = Math.min(1, (video.duration || 0) / 10); };
    video.onseeked = () => {
      const canvas = el('canvas', { width: 120, height: 112 }), scale = Math.max(120 / video.videoWidth, 112 / video.videoHeight), w = video.videoWidth * scale, h = video.videoHeight * scale;
      if (video.videoWidth) canvas.getContext('2d').drawImage(video, (120 - w) / 2, (112 - h) / 3, w, h);
      end({ picture: video.videoWidth ? canvas.toDataURL('image/jpeg', 0.8) : '', seconds: Number.isFinite(video.duration) ? video.duration : 0 });
    };
    video.src = url;
  }));
  return videoShots.get(name);
}

function videoChip({ name, file, size, note = '' }, ...more) {
  const about = el('small', { textContent: note || fileSize(size) }), picture = el('span', { className: 'videoShot' }, videoIcon('M5 3.2v9.6L12.8 8Z'));
  const shot = file ? videoShot(file) : videoShots.get(name.toLowerCase());
  Promise.resolve(shot).then(found => {
    if (found?.picture) picture.prepend(el('img', { src: found.picture, alt: '' }));
    if (found?.seconds) about.textContent = `${videoLength(found.seconds)}${file || size ? `, ${fileSize(size ?? file.size)}` : ''}`;
  });
  const short = name.split('/').pop();
  return el('div', { className: 'fileChip videoChip', title: short }, picture, el('span', {}, el('b', { textContent: short }), about), ...more);
}
// After sending, the chat only knows the saved path, so the card finds its picture by that.
const rememberShot = (file, saved) => { videoShots.set(saved.toLowerCase(), videoShot(file)); };

/* The line above the message box: what Lufas can do with the video */

let videoState = { hearing: null, now: [] };
let videoTimer = 0;
const readVideoState = async () => { try { const res = await fetch('/api/video'); if (res.ok) videoState = await res.json(); } catch {} };

function hearingButton(text, action, primary) {
  return mini(text, async event => {
    event.target.disabled = true;
    try { videoState.hearing = await postJson('/api/video/hearing', { action }); } catch (error) { showError(error.message); }
    drawVideoNote();
    followVideo();
  }, primary);
}
function drawVideoNote() {
  const note = $('videoNote'), { hearing } = videoState, model = currentModel();
  note.hidden = !chat.files.some(f => isVideo(f.name)) || Boolean(chat.helper);
  if (note.hidden) return;
  const MB = n => Math.round(n / 1e6), away = model && isOnline(model);
  const where = away ? ` The pictures and words go to ${model.name}, which is an online AI.` : ' Both stay on this PC.';
  if (model && !model.pictures) return note.replaceChildren(`${model.name} cannot see pictures, so it cannot watch this video. Choose another model.`);
  if (!hearing) return note.replaceChildren('Lufas can watch this video.');
  if (hearing.ready) return note.replaceChildren(`Lufas sees the pictures and hears the sound.${where}`);
  if (hearing.phase === 'downloading') return note.replaceChildren(el('span', { textContent: `Downloading hearing: ${MB(hearing.done)} of ${MB(hearing.total)} MB. You can keep working.` }), hearingButton('Pause', 'pause'));
  const left = MB(hearing.total - hearing.done), started = hearing.done > 0;
  note.replaceChildren(el('span', { textContent: hearing.phase === 'error' ? hearing.error : `Lufas sees the pictures${away ? `, which go to ${model.name}, an online AI` : ''}. To hear the sound too, it needs a free download of ${left} MB.` }),
    hearingButton(started ? 'Continue' : 'Download hearing', 'download'));
}

/* The watcher at work */

// In the card of the helper: how far it is, the pictures so far and what it heard.
const watchingNode = prompt => { const node = el('div', { className: 'watching' }); node.dataset.prompt = prompt; followVideo(); return node; };
const samePath = text => String(text).replace(/[\\/]+/g, '/').toLowerCase();
function drawWatching() {
  for (const node of document.querySelectorAll('.watching')) {
    const job = videoState.now.find(j => samePath(node.dataset.prompt).includes(j.file));
    const stamp = job ? [job.started, job.state, job.frames.length, job.heard.length, job.sound].join(' ') : '';
    if (node.dataset.stamp === stamp) continue;
    node.dataset.stamp = stamp;
    if (!job) { node.replaceChildren(); continue; }
    const all = job.times.length || 1, seen = job.frames.length, working = job.state === 'working';
    // A few pictures are enough here. Its own chat has them all.
    const room = Math.min(5, all), picked = Array.from({ length: room }, (_, n) => Math.round(n * (all - 1) / Math.max(1, room - 1)));
    const title = !working ? 'Writing down what it saw' : !seen ? 'Opening the video' : seen < all ? 'Watching' : 'Listening';
    const heard = [...job.heard].sort((a, b) => a.at - b.at).slice(-6);
    const sound = { none: 'This video has no sound.', silent: 'The sound track is silent.', off: 'The sound is not checked, because hearing is not downloaded.', unread: 'The sound could not be read.' }[job.sound];
    keepBottom(() => node.replaceChildren(
      el('div', { className: 'watchHead' }, el('b', { textContent: title }), el('span', { textContent: `${videoClock(job.at)} of ${videoClock(job.to)}` })),
      el('progress', { max: all, value: seen, ariaLabel: 'Part of the video that was seen' }),
      job.times.length ? el('div', { className: 'watchShots' }, ...picked.map(n => el('figure', {}, job.frames[n] ? el('img', { src: job.frames[n].small, alt: '' }) : el('span'), el('figcaption', { textContent: videoClock(job.times[n]) })))) : '',
      heard.length || sound ? el('div', { className: 'watchHeard' }, el('b', {}, videoIcon('M2.800 6.200v3.600h2.400L8.400 12.400V3.600L5.200 6.200ZM10.800 6a2.800 2.800 0 0 1 0 4M12.600 4.200a5.400 5.400 0 0 1 0 7.600'), 'Heard'),
        ...heard.map(h => el('div', {}, el('time', { textContent: videoClock(h.at) }), el('span', { textContent: h.text }))), sound ? el('div', { textContent: sound }) : '') : ''));
  }
}

// Asks the server only while there is something to show.
async function followVideo() {
  clearTimeout(videoTimer);
  videoTimer = setTimeout(async () => {
    const before = videoState.hearing?.phase;
    await readVideoState();
    drawWatching();
    if (!$('videoNote').hidden) drawVideoNote();
    if (before === 'downloading' && videoState.hearing?.ready) showError('');
    if (document.querySelector('.watching') || videoState.hearing?.phase === 'downloading') followVideo();
  }, videoState.now.length || videoState.hearing?.phase === 'downloading' ? 900 : 150);
}
readVideoState().then(drawVideoNote);
