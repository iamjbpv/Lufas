// The Make music button, its card above the message box, and the songs in the left menu. music-maker.js on the server
// does the work.
'use strict';

const makeMusic = { state: null, open: false, error: '', drawn: '', draft: null, song: null, reading: false, timer: 0 };
const NEW_SONG = { model: 'turbo', style: '', lyrics: '', name: '', seconds: 180, language: 'Filipino', speed: 'medium', mood: 'bright', keep: 0, refs: [] };
const SHOWN_SONGS = 5;

const musicJob = () => makeMusic.state?.job;
const musicWorking = () => ['waiting', 'making'].includes(musicJob()?.status);
const cardBusyMusic = () => musicJob()?.status === 'making';
const songLength = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

async function postMusic(action, body = {}) {
  makeMusic.error = '';
  let data = null;
  try {
    const res = await fetch(`/api/make-music/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const got = await res.json();
    if (!res.ok) throw new Error(got.error || 'That did not work. Try again.');
    makeMusic.state = data = got;
  } catch (error) { makeMusic.error = error.message; }
  drawMakeMusic();
  followMakeMusic();
  return data;
}

function openMakeMusic(text = '') {
  if (storyId) newSession(chat.dir); // a video story has no room for this card
  makeMusic.draft = { ...NEW_SONG, ...makeMusic.draft, ...(text.trim() && { style: text.trim() }) };
  Object.assign(makeMusic, { open: true, error: '', drawn: '' });
  drawMakeMusic();
  $('cardMusic').scrollIntoView({ block: 'nearest' });
  $('musicStyle')?.focus();
  readMakeMusic().then(() => { drawMakeMusic(); followMakeMusic(); }); // files may have come since
}
function closeMakeMusic() {
  Object.assign(makeMusic, { open: false, error: '' });
  drawMakeMusic();
  $('makeMusic').focus();
}
const redrawMusic = () => { makeMusic.drawn = ''; drawMakeMusic(); };

/* The song to go on with */

async function readSong(file) {
  if (!file || makeMusic.reading) return;
  if (file.size > 25 * 1024 * 1024) { makeMusic.error = 'This file is larger than 25 MB. Use an .mp3 of the song.'; return drawMakeMusic(); }
  makeMusic.reading = true;
  redrawMusic();
  const data = await new Promise(done => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).split(',')[1] || '');
    reader.onerror = () => done('');
    reader.readAsDataURL(file);
  });
  const got = await postMusic('song', { name: file.name, data });
  makeMusic.reading = false;
  if (got) {
    makeMusic.song = got.song;
    Object.assign(makeMusic.draft, { keep: got.song.keep, name: makeMusic.draft.name || `${got.song.name.replace(/[_]+/g, ' ')}, full version`.slice(0, 60) });
    // Long enough for a new part.
    if (makeMusic.draft.seconds < got.song.keep + 10) makeMusic.draft.seconds = got.seconds.find(s => s >= got.song.keep + 10) || got.seconds.at(-1);
  }
  redrawMusic();
}

/* The cards */

// A model that is not on this PC yet: how big it is, and a button that gets it. fillGet() keeps the numbers right.
function getLines(ai) {
  const { phase, elsewhere } = ai.get, act = (text, action) => el('button', { type: 'button', textContent: text, onclick: async () => { await postMusic(action, { model: ai.id }); redrawMusic(); } });
  const bar = el('progress', { max: ai.get.bytes, id: 'musicGetBar', hidden: !ai.get.done && phase !== 'downloading' });
  bar.setAttribute('aria-label', 'Progress of the download');
  setTimeout(fillGet);
  return [bar, el('div', { className: 'point' }, el('p', { id: 'musicGet', role: 'status' }), ...(phase !== 'downloading' ? [act(ai.get.done ? 'Continue' : 'Download', 'get')] : elsewhere ? [] : [act('Pause', 'pause')]))];
}
function fillGet() {
  const get = makeMusic.state?.models?.find(m => m.id === (makeMusic.state.missing.length ? 'turbo' : makeMusic.draft?.model))?.get, text = $('musicGet');
  if (!get || !text) return;
  const gb = n => (n / 1e9).toFixed(1).replace(/\.0$/, '');
  $('musicGetBar').value = get.done;
  const say = get.error || (get.phase === 'downloading' ? get.checking ? 'Checking the file…' : `Downloading: ${gb(get.done)} of ${gb(get.bytes)} GB${get.left ? `, about ${Math.max(1, Math.round(get.left / 60))} min left` : ''}. You can keep using Lufas.`
    : get.done ? `Stopped at ${gb(get.done)} of ${gb(get.bytes)} GB.` : `This one is not on this PC yet. It is a free download of ${gb(get.bytes)} GB.`);
  if (text.textContent !== say) text.textContent = say;
}
const gettingMusic = () => Boolean(makeMusic.state?.models?.some(m => m.get?.phase === 'downloading'));

function musicForm() {
  const { state, draft, song, reading } = makeMusic;
  const area = (key, label, rows, placeholder, id = '') => {
    const box = el('textarea', { rows, value: draft[key], placeholder, oninput: () => { draft[key] = box.value; } });
    if (id) box.id = id;
    box.setAttribute('aria-label', label);
    return box;
  };
  const choice = (label, key, options) => {
    const select = el('select', { onchange: () => { draft[key] = key === 'seconds' ? Number(select.value) : select.value; } }, ...options.map(([value, textContent]) => el('option', { value, textContent })));
    select.value = String(draft[key]);
    return el('label', {}, label, select);
  };
  const file = el('input', { type: 'file', accept: '.mp3,.wav,.flac,.ogg,.m4a', hidden: true, onchange: () => readSong(file.files[0]) });
  const pick = el('button', { type: 'button', textContent: song ? 'Choose another song' : 'Choose a song', disabled: reading, onclick: () => file.click() });
  const keep = song && el('input', { type: 'number', min: 3, max: Math.floor(song.seconds), step: 0.2, value: draft.keep, onchange: () => { draft.keep = Number(keep.value); } });
  const name = el('input', { type: 'text', value: draft.name, maxLength: 60, placeholder: 'My song', oninput: () => { draft.name = name.value; } });
  const start = button3d('Make music', async () => {
    start.disabled = true;
    const { keep: from, ...rest } = draft;
    if (await postMusic('make', { ...rest, ...(song && { start: song.id, keep: from }) })) {
      makeMusic.open = false;
      drawMakeMusic();
    } else start.disabled = false;
  }, true);
  const ai = state.models?.find(m => m.id === draft.model);
  start.disabled = reading || Boolean(ai?.get);
  const inList = m => (!m.get ? m.name : `${m.name}, ${m.get.phase === 'downloading' ? 'downloading' : 'not on this PC yet'}`);
  const model = state.models && choice('AI model', 'model', state.models.map(m => [m.id, inList(m)]));
  model?.querySelector('select').addEventListener('change', () => { redrawMusic(); $('cardMusic').querySelector('select')?.focus(); });
  return card3d('Make music', [
    ...(model ? [el('div', { className: 'videoChoices' }, model)] : []),
    ...(ai?.get ? getLines(ai) : []),
    el('h4', { textContent: 'Start from your own song (optional)' }),
    el('div', { className: 'videoChoices' }, pick, file, ...(song ? [el('button', { type: 'button', textContent: 'Remove', ariaLabel: `Remove: ${song.name}`, onclick: () => { makeMusic.song = null; redrawMusic(); } })] : [])),
    ...(reading ? [el('p', { role: 'status', textContent: 'Listening to your song…' })]
      : song ? [el('p', { textContent: `“${song.name}”: ${songLength(song.seconds)}, ${song.bpm} beats a minute, ${song.key}. Your part stays as it is, and the AI goes on from there.` }),
        el('div', { className: 'point' }, el('label', {}, 'Go on after', keep, 'seconds'))]
        : text3d('Lufas keeps it as the beginning and makes the rest. Use a song that you may change.')),
    el('h4', { textContent: 'Style' }), area('style', 'Style of the song', 2, 'Proud Filipino anthem, driving drums, strong singer, crowd in the chorus', 'musicStyle'),
    ...refPicker(draft, ['beat'], ref => { Object.assign(draft, { speed: ref.speed, mood: ref.mood }); redrawMusic(); }),
    el('h4', { textContent: song ? 'Words for the new part (empty: no singing)' : 'Words (empty: no singing)' }), area('lyrics', 'Words of the song', 7, '[Verse]\nFirst lines…\n\n[Chorus]\nThe part that comes back…'),
    el('div', { className: 'videoChoices' }, choice('Length', 'seconds', state.seconds.map(s => [s, songLength(s)])), choice('Language', 'language', state.languages.map(l => [l, l])),
      ...(song ? [] : [choice('Speed', 'speed', [['slow', 'Slow'], ['medium', 'Medium'], ['fast', 'Fast']]), choice('Mood', 'mood', [['bright', 'Bright'], ['serious', 'Sad or serious']])]), el('label', {}, 'Name', name)),
    ...text3d('Made on this PC with ACE-Step 1.5. It takes a few minutes, and an AI on this PC cannot answer meanwhile.'),
  ], [button3d('Close', closeMakeMusic), start]);
}

function musicSetup() {
  return card3d('The music AI is missing', [...text3d('Lufas can get ACE-Step 1.5 for you. It is free, and it makes the songs on this PC.'), ...getLines(makeMusic.state.models.find(m => m.id === 'turbo'))],
  [button3d('Close', closeMakeMusic), button3d('Check again', () => readMakeMusic().then(redrawMusic), true)]);
}

function musicJobCard(job) {
  const again = async () => { if (await postMusic('dismiss')) openMakeMusic(); };
  if (job.status === 'failed') return card3d('The song could not be made', text3d(job.error), [button3d('Close', () => postMusic('dismiss')), button3d('Try again', again, true)]);
  if (job.status === 'done') {
    const audio = el('audio', { src: `/api/make-music/file/${job.media}`, controls: true, preload: 'auto' });
    audio.setAttribute('aria-label', 'The finished song');
    return card3d(`“${job.name}” is ready`, [audio, ...text3d(`Made in ${videoLength((job.ended - job.started) / 1000)}. It is also in Music on the left. Every try sounds different.`)],
      [button3d('Close', () => postMusic('dismiss')), button3d('Make another try', again), button3d('Download', () => el('a', { href: audio.src, download: `${job.name.replace(/[\\/:*?"<>|]/g, '')}.mp3` }).click(), true)]);
  }
  const bar = el('progress', { max: 1 });
  bar.setAttribute('aria-label', 'Progress of the song');
  return card3d(`Making “${job.name}”`, [bar, el('p', { id: 'musicStep', role: 'status' })], [button3d('Cancel', () => postMusic('cancel'))]);
}

function drawMakeMusic() {
  const { state, open } = makeMusic, job = musicJob();
  if (!state) return;
  $('makeMusic').hidden = $('addMusic').hidden = !state.comfy;
  $('makeMusic').setAttribute('aria-expanded', open);
  const [key, make] = job && job.status !== 'cancelled' ? [`job ${job.id} ${musicWorking() ? 'working' : job.status}`, () => musicJobCard(job)]
    : !open || !state.comfy ? ['', null] : [`${state.missing.length ? 'setup' : 'form'} ${(state.models || []).map(m => `${m.id} ${m.get ? m.get.phase || 'off' : 'here'}`)}`, state.missing.length ? musicSetup : musicForm];
  // Only drawn again when it shows something else, so half a text is not lost and a song keeps playing.
  if (key !== makeMusic.drawn) {
    makeMusic.drawn = key;
    $('cardMusic').replaceChildren(el('p', { id: 'musicError', className: 'error', role: 'alert' }), ...(make ? make() : []));
  }
  fillGet();
  const step = $('musicStep');
  if (step) {
    const minutes = Math.floor((Date.now() - job.started) / 60000), text = `${job.step || 'Working'}${minutes ? `, ${minutes} min so far` : ''}`;
    if (step.textContent !== text) step.textContent = text;
  }
  const note = $('musicError');
  if (note) { note.textContent = makeMusic.error; note.hidden = !makeMusic.error; }
  $('cardMusic').hidden = !make && !makeMusic.error;
}

/* The songs in the left menu */

const madeSongs = () => (artifactData || []).filter(a => !a.kind && /^Song: /.test(a.title));
const musicListKey = () => JSON.stringify([madeSongs().map(a => [a.id, a.title]), musicWorking() && musicJob().id, Boolean(makeMusic.state?.comfy)]);

function musicNodes() {
  const songs = madeSongs(), job = musicWorking() ? musicJob() : null;
  if (!songs.length && !job) return [];
  const row = (id, name, when, onclick, busy) => {
    const button = el('button', { className: 'session', title: name, onclick }, el('span', { textContent: name }), el('small', { className: busy ? 'busy' : '', textContent: when }));
    button.dataset.id = id;
    return el('div', { className: 'sessionRow video' }, button);
  };
  const add = el('button', { textContent: '+', title: 'Make music', ariaLabel: 'Make music', onclick: () => openMakeMusic() });
  return [el('div', { className: 'folder' }, el('h2', { textContent: 'Music' }), ...(makeMusic.state?.comfy ? [add] : [])),
    ...(job ? [row('music-job', job.name, 'Working', () => { if (storyId) newSession(chat.dir); $('cardMusic').scrollIntoView({ block: 'nearest' }); }, true)] : []),
    ...songs.slice(0, SHOWN_SONGS).map(a => row(a.id, a.title.replace(/^Song: /, ''), timeAgo(a.updated).replace(/^just /, '').replace(/ ago$/, ''), () => openSong(a.id))),
    ...(songs.length > SHOWN_SONGS ? [el('button', { className: 'session allVideos', textContent: 'All songs', onclick: () => openFinder('library', 'song') })] : [])];
}

/* A song that is open: its page in the middle, its player on the right. */

let songId = '';
let drawnSong = '';
const songName = a => a.title.replace(/^Song: /, '');

async function openSong(id) {
  if (musicJob()?.status === 'done') await postMusic('dismiss'); // it is shown here now
  await switchChat(chat.dir, ''); // also closes a video that is open
  localStorage.session = '';
  songId = guest = id;
  Object.assign(makeMusic, { open: false, error: '', drawn: '' });
  drawSong();
  drawMakeMusic();
  markCurrent();
  await openArtifact(id);
}
function closeSong() {
  if (!songId) return;
  songId = '';
  makeMusic.open = false;
  drawSong();
  drawMakeMusic();
}

function drawSong() {
  const songs = madeSongs(), song = songs.find(a => a.id === songId);
  $('chat').classList.toggle('song', Boolean(songId));
  $('song').hidden = !songId;
  const key = JSON.stringify([songId, songs.map(a => [a.id, a.title]), Boolean(makeMusic.state?.comfy), Math.floor(Date.now() / 60000)]);
  if (key === drawnSong) return;
  drawnSong = key;
  if (!songId) return $('song').replaceChildren();
  const row = a => {
    const open = el('button', { type: 'button', className: 'scene', onclick: () => openSong(a.id) }, el('b', { textContent: '♪' }), el('span', { textContent: songName(a) }), el('small', { textContent: timeAgo(a.updated) }));
    if (a.id === songId) open.setAttribute('aria-current', 'true');
    return el('li', {}, open);
  };
  $('song').replaceChildren(el('h1', { textContent: song ? songName(song) : 'This song is no longer saved' }),
    ...(song ? [el('p', { textContent: 'Press play on the right to hear it. Its words are there too.' })] : []),
    ...(song ? askedPanel('song', readAsked(songId), songId) : []),
    ...(songs.length ? [el('h2', { textContent: 'Your songs' }), el('ol', {}, ...songs.map(row))] : []),
    ...(makeMusic.state?.comfy ? [el('button', { type: 'button', textContent: 'Make another song', onclick: () => openMakeMusic() })] : []));
}

async function readMakeMusic() {
  try { const res = await fetch('/api/make-music'); if (res.ok) makeMusic.state = await res.json(); } catch {}
}
function followMakeMusic() {
  clearTimeout(makeMusic.timer);
  makeMusic.timer = setTimeout(async () => {
    const before = musicJob()?.status;
    await readMakeMusic();
    drawMakeMusic();
    if (musicJob()?.status === 'done' && before !== 'done') await refreshArtifacts(); // the new song in the left menu
    drawSessions(sessionData);
    drawSong();
    followMakeMusic();
  }, musicWorking() || (gettingMusic() && makeMusic.open) ? 1500 : makeMusic.open ? 5000 : 15000);
}

$('makeMusic').onclick = () => { if (makeMusic.open && !musicJob()) closeMakeMusic(); else openMakeMusic(); };
$('addMusic').onclick = () => { closeMenus(); openMakeMusic(); };
document.addEventListener('DOMContentLoaded', () => readMakeMusic().then(() => { drawMakeMusic(); followMakeMusic(); }));
