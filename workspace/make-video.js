// The Make video button and its card above the message box. video-maker.js on the server does the work.
'use strict';

const makeVideo = { state: null, open: false, from: '', join: null, trim: null, animate: null, error: '', drawn: '', draft: null, timer: 0 };
const VIDEO_SHAPES = [['wide', 'Wide (16:9)'], ['tall', 'Tall (9:16)'], ['square', 'Square']];

const NEW_VIDEO = { model: 'fast', seconds: 5, shape: 'wide', language: 'English', manner: 'aloud', name: '', prompt: '', speech: '', music: '', starts: 'last', refs: [] };

const videoJob = () => makeVideo.state?.job;
const videoWorking = () => ['waiting', 'making'].includes(videoJob()?.status);
// The graphics card is in use for a video, so a local chat AI must wait.
const cardBusyVideo = () => videoJob()?.status === 'making';

async function postVideo(action, body = {}) {
  makeVideo.error = '';
  let ok = false;
  try {
    const res = await fetch(`/api/make-video/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'That did not work. Try again.');
    makeVideo.state = data;
    ok = true;
  } catch (error) { makeVideo.error = error.message; }
  drawMakeVideo();
  followMakeVideo();
  return ok;
}

function openMakeVideo(text, from = '') {
  const words = (text ?? $('prompt').value).trim();
  makeVideo.draft = { ...NEW_VIDEO, ...makeVideo.draft, ...(words && { prompt: words }) };
  makeVideo.from = from;
  makeVideo.join = makeVideo.trim = makeVideo.animate = null;
  makeVideo.open = true;
  makeVideo.error = '';
  makeVideo.drawn = '';
  drawMakeVideo();
  $('videoPrompt')?.focus();
}
function closeMakeVideo() {
  makeVideo.open = false;
  makeVideo.join = makeVideo.trim = makeVideo.animate = null;
  makeVideo.error = '';
  drawMakeVideo();
  $('makeVideo').focus();
}

/* The cards */

function videoForm() {
  const { state, draft, from } = makeVideo;
  const prompt = el('textarea', { id: 'videoPrompt', rows: 5, value: draft.prompt || '', placeholder: from ? 'What happens next? Describe new people, and how the camera moves' : 'Describe one scene: who, where, what happens, and how the camera moves', oninput: () => { draft.prompt = prompt.value; } });
  prompt.setAttribute('aria-label', 'Description of the video');
  const speech = el('textarea', { rows: 2, value: draft.speech, placeholder: 'Ethan: One day, they will know who I am.', oninput: () => { draft.speech = speech.value; } });
  speech.setAttribute('aria-label', 'Spoken words');
  const name = el('input', { type: 'text', value: draft.name, maxLength: 60, placeholder: 'Ethan in the alley', oninput: () => { draft.name = name.value; } });
  const music = el('input', { type: 'text', value: draft.music, placeholder: 'Soft, sad piano', oninput: () => { draft.music = music.value; } });
  music.setAttribute('aria-label', 'Music');
  const choice = (label, key, options) => {
    const select = el('select', { onchange: () => { draft[key] = key === 'seconds' ? Number(select.value) : select.value; } }, ...options.map(([value, textContent]) => el('option', { value, textContent })));
    select.value = String(draft[key]);
    return el('label', {}, label, select);
  };
  // A next scene goes on from the last picture, or is a new picture in the same story.
  const startsText = el('p'), sayStart = () => {
    const fresh = state.newScenes && draft.starts === 'new';
    startsText.textContent = fresh ? `A new place or time, in the same story as "${videoName(from)}" and with the same shape. Keep the same references, so the people stay the same.`
      : `Starts with the last picture of "${videoName(from)}", so the people and the place stay the same.`;
    prompt.placeholder = fresh ? 'Describe the new scene: who, where, what happens, and how the camera moves' : 'What happens next? Describe new people, and how the camera moves';
  };
  const starts = from && state.newScenes ? choice('Starts with', 'starts', [['last', 'The last picture'], ['new', 'A new scene']]) : null;
  starts?.querySelector('select').addEventListener('change', sayStart);
  if (from) sayStart();
  const start = button3d('Make video', async () => {
    start.disabled = true;
    const { model, prompt: words, seconds, shape, language, manner } = draft;
    if (await postVideo('make', { ...(from && (starts && draft.starts === 'new' ? { after: from } : { from })), ...(state.models && { model }), name: draft.name, prompt: words, seconds, shape, language, thoughts: manner === 'thoughts', speech: draft.speech, music: draft.music, ...(refs.ready && { refs: draft.refs }) })) {
      if ($('prompt').value.trim() === words?.trim()) { $('prompt').value = ''; fitPrompt(); }
      makeVideo.sent = { ...draft }; // for Try again
      Object.assign(draft, { name: '', prompt: '', speech: '' }); // the next video is another one
      makeVideo.open = false;
      drawMakeVideo();
      refreshSessions();
    } else start.disabled = false;
  }, true);
  return card3d(from ? 'What happens next?' : 'Make a video', [...(starts ? [el('div', { className: 'videoChoices' }, starts)] : []), ...(from ? [startsText] : []),
    ...(state.models ? [el('div', { className: 'videoChoices' }, choice('AI model', 'model', state.models.map(m => [m.id, m.name])))] : []), prompt,
    ...refPicker(draft, ['character', 'place', 'style', ...(state.voice ? ['beat'] : [])]),
    el('div', { className: 'videoChoices' }, choice('Length', 'seconds', state.seconds.map(s => [s, `${s} seconds`])), ...(from ? [] : [choice('Shape', 'shape', VIDEO_SHAPES)]), el('label', {}, 'Name', name)),
    ...(state.voice ? [
      el('h4', { textContent: 'Spoken words (optional)' }), speech,
      el('p', { className: 'small', textContent: 'One line for each person, with the name in front.' }),
      el('div', { className: 'videoChoices' }, choice('Spoken', 'manner', [['aloud', 'Aloud, lips move'], ['thoughts', 'As thoughts, voice only']]), choice('Language', 'language', state.languages.map(name => [name, name]))),
      el('h4', { textContent: 'Music (optional)' }), music] : []),
    ...text3d(`Made on this PC with MiniMax H3${state.sound || state.voice ? ', with sounds that fit the scene' : ', without sound'}. It takes several minutes, and an AI on this PC cannot answer meanwhile.`),
    el('p', { className: 'small' }, link3d('https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE', 'The licence'), ' does not allow using the model or its videos in the US, EU, UK or South Korea.'),
  ], [...(storyId ? [] : [button3d('Close', closeMakeVideo)]), start]);
}

function joinForm() {
  const { join } = makeVideo, again = () => { makeVideo.drawn = ''; drawMakeVideo(); };
  const move = (from, to) => { join.clips.splice(to, 0, ...join.clips.splice(from, 1)); again(); };
  const name = el('input', { type: 'text', value: join.name, maxLength: 60, placeholder: 'My film', oninput: () => { join.name = name.value; } });
  const rows = join.clips.map((id, i) => {
    const button = (textContent, label, onclick, disabled) => el('button', { type: 'button', textContent, ariaLabel: `${label}: ${videoName(id)}`, onclick, disabled });
    return el('li', {}, el('span', { textContent: `${i + 1}. ${videoName(id)}` }), button('Up', 'Move up', () => move(i, i - 1), !i), button('Down', 'Move down', () => move(i, i + 1), i === join.clips.length - 1),
      button('Remove', 'Remove', () => { join.clips.splice(i, 1); again(); }));
  });
  const add = el('select', { onchange: () => { join.clips.push(add.value); again(); } }, el('option', { value: '', textContent: 'Choose a clip' }), ...madeVideos().map(a => el('option', { value: a.id, textContent: videoName(a.id) })));
  const start = button3d('Join', async () => {
    start.disabled = true;
    start.textContent = 'Joining…';
    if (await postVideo('join', { clips: join.clips, name: join.name })) {
      const { joined } = makeVideo.state;
      await refreshArtifacts();
      openMadeVideo(joined.id);
    } else { start.disabled = false; start.textContent = 'Join'; }
  }, true);
  start.disabled = join.clips.length < 2;
  return card3d('Join clips into one video', [...text3d('They play one after another, in this order. The clips themselves stay in your library.'),
    el('ol', { className: 'clips' }, ...rows), el('div', { className: 'videoChoices' }, el('label', {}, 'Add', add), el('label', {}, 'Name', name))], [button3d('Close', closeMakeVideo), start]);
}

function trimForm() {
  const { trim } = makeVideo, item = madeVideos().find(a => a.id === trim.id);
  const video = el('video', { src: `/api/make-video/clip/${trim.id}?v=${item?.version}`, controls: true, preload: 'auto' });
  video.setAttribute('aria-label', 'The clip');
  const length = el('p', { role: 'status' }), save = button3d('Save', () => saveTrim(), true);
  const tell = () => {
    const kept = trim.end - trim.start;
    save.disabled = !(kept >= 0.5) || (trim.start <= 0 && trim.end >= video.duration);
    length.textContent = !video.duration ? '' : kept >= 0.5 ? `Keeps ${kept.toFixed(1)} of ${video.duration.toFixed(1)} seconds.` : 'Keep at least half a second.';
  };
  const point = (label, key, use) => {
    const input = el('input', { type: 'number', min: 0, step: 0.1, value: trim[key], onchange: () => {
      trim[key] = Math.min(Math.max(Number(input.value) || 0, 0), video.duration || 0);
      input.value = Number(trim[key].toFixed(2));
      video.currentTime = trim[key];
      tell();
    } });
    const now = el('button', { type: 'button', textContent: use, onclick: () => { video.pause(); trim[key] = video.currentTime; input.value = Number(trim[key].toFixed(2)); tell(); } });
    return { input, node: el('div', { className: 'point' }, el('label', {}, label, input, 'seconds'), now) };
  };
  const start = point('Starts at', 'start', 'Start here'), end = point('Ends at', 'end', 'End here');
  video.onloadedmetadata = () => { trim.end ||= video.duration; end.input.value = Number(trim.end.toFixed(2)); tell(); };
  let playing = false;
  video.ontimeupdate = () => { if (playing && video.currentTime >= trim.end) { playing = false; video.pause(); } };
  const saveTrim = async () => {
    save.disabled = true;
    save.textContent = 'Saving…';
    // A clip that changes counts as new, so the order of the story is kept first.
    const story = stories().find(s => s.root === rootOf(trim.id));
    if (story.scenes.length > 1 && !await postVideo('sort', { root: story.root, order: story.scenes.map(a => a.id) })) return;
    if (await postVideo('trim', { id: trim.id, start: trim.start, end: trim.end })) { await refreshArtifacts(); openMadeVideo(trim.id); } else { save.disabled = false; save.textContent = 'Save'; }
  };
  tell();
  return card3d(`Trim “${videoName(trim.id)}”`, [video, ...text3d('Play or drag to the right moment, then press Start here or End here.'), start.node, end.node, length,
    ...text3d('The clip as it is now stays as an older version.')],
  [button3d('Close', closeMakeVideo), button3d('Play this part', () => { video.currentTime = trim.start; playing = true; video.play(); }), save]);
}

const ANIMATE_SOUNDS = [['clip', 'From your clip'], ['new', 'New sounds, no words'], ['none', 'No sound']];
function animateForm() {
  const { state, animate } = makeVideo, { facts } = animate;
  const words = el('textarea', { id: 'videoPrompt', rows: 5, value: animate.prompt, placeholder: 'What happens in the video: who, where, and what they do', oninput: () => { animate.prompt = words.value; } });
  words.setAttribute('aria-label', 'What happens in the video');
  const choice = (label, key, options) => {
    const select = el('select', { onchange: () => { animate[key] = key === 'start' ? Number(select.value) : select.value; tell(); } }, ...options.map(([value, textContent]) => el('option', { value, textContent })));
    select.value = String(animate[key]);
    return el('label', {}, label, select);
  };
  const length = el('p', { className: 'small', role: 'status' });
  const tell = () => {
    const left = facts.seconds - animate.start, seconds = Math.min(facts.most, left);
    length.textContent = left > facts.most ? `A new video is at most ${facts.most} seconds, so this makes ${videoClock(animate.start)} to ${videoClock(animate.start + facts.most)}.` : `The new video is ${videoLength(seconds)} long.`;
  };
  // Only a long video has a choice of where to start.
  const starts = facts.seconds <= facts.most ? [] : [[0, 'The beginning'], ...facts.scenes.filter(s => s.from > 0 && facts.seconds - s.from >= 2).map(s => [s.from, `${videoClock(s.from)} ${s.text.length > 40 ? `${s.text.slice(0, 40)}…` : s.text}`])];
  if (starts.length && !starts.some(([at]) => at === animate.start)) starts.push([animate.start, videoClock(animate.start)]);
  const start = button3d('Make video', async () => {
    start.disabled = true;
    const { id, style, prompt, sound, model, start: at } = animate;
    if (await postVideo('animate', { id, style, prompt, sound, model, start: at })) {
      closeMakeVideo();
      refreshSessions();
    } else start.disabled = false;
  }, true);
  tell();
  return card3d(`Animated version of “${facts.name}”`, [...text3d('Follows your video scene by scene and draws it in a new style. Your original is not changed.'),
    el('div', { className: 'videoChoices' }, choice('Style', 'style', facts.styles.map(name => [name, name])), choice('AI model', 'model', state.models.filter(m => ['fast', 'full'].includes(m.id)).map(m => [m.id, m.name])),
      choice('Sound', 'sound', ANIMATE_SOUNDS.filter(([id]) => (id !== 'new' || state.sound) && (id !== 'clip' || facts.sound))), ...(starts.length ? [choice('Start at', 'start', starts)] : [])), words, length,
    ...text3d('Made on this PC with MiniMax H3. It takes several minutes, and an AI on this PC cannot answer meanwhile.'),
    el('p', { className: 'small' }, link3d('https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE', 'The licence'), ' does not allow using the model or its videos in the US, EU, UK or South Korea. A business video, such as an ad, needs a licence from MiniMax.'),
  ], [button3d('Close', closeMakeVideo), start]);
}

function videoSetup(missing = makeVideo.state.missing) {
  const { state } = makeVideo;
  if (state.comfy) {
    return card3d('A file of the video AI is missing', [...text3d('Lufas found the video program, but it needs these files in its "models" folder:'),
      el('ul', {}, ...missing.map(file => el('li', { textContent: file })))], [button3d('Close', closeMakeVideo), button3d('Check again', () => readMakeVideo().then(() => { makeVideo.drawn = ''; drawMakeVideo(); }), true)]);
  }
  const folder = el('input', { type: 'text', spellcheck: false, placeholder: 'C:\\Projects\\Kazoku' });
  folder.setAttribute('aria-label', 'Folder of Kazoku or ComfyUI');
  const save = button3d('Use this folder', () => postVideo('folder', { folder: folder.value }), true);
  folder.onkeydown = event => { if (event.key === 'Enter') save.click(); };
  return card3d('Where is your video program?', [...text3d('Lufas makes videos with the ComfyUI in Kazoku, on this PC. Give the folder of Kazoku or ComfyUI.'), folder], [button3d('Close', closeMakeVideo), save]);
}

function videoJobCard(job) {
  const again = job.remake && job.asked;
  if (job.status === 'failed') {
    return card3d('The video could not be made', text3d(job.error), [button3d('Close', () => postVideo('dismiss')),
      again ? button3d('Try again', () => openAnimate(job.remake.id, job.asked), true) : button3d('Try again', async () => { if (await postVideo('dismiss')) { const again = job.asked ? { ...videoDraft(job.asked), name: job.name, starts: job.after ? 'new' : 'last' } : { ...makeVideo.draft, ...makeVideo.sent, prompt: job.prompt }; makeVideo.draft = again; openMakeVideo(again.prompt, (storyId !== MAKING && storyId) || jobBefore(job) || ''); } }, true)]);
  }
  if (job.status === 'done') {
    const video = el('video', { src: `/api/make-video/file/${job.media}`, controls: true, loop: true, preload: 'auto' });
    video.setAttribute('aria-label', 'The finished video');
    const save = button3d('Download', () => el('a', { href: video.src, download: `lufas-video-${job.id}.mp4` }).click());
    const openNew = async () => { await refreshArtifacts(); await openMadeVideo(job.artifact.id); $('videoPrompt')?.focus(); };
    return card3d('Your video is ready', [video, ...text3d(`Made in ${videoLength((job.ended - job.started) / 1000)}. It is also in your library.${job.silent ? ' It has no sound, because the files for sound are missing.' : ''}`)],
      [button3d('Close', () => (storyId ? openNew() : postVideo('dismiss'))), save, button3d(job.remake ? 'Next to the original' : 'Next scene', openNew, true)]);
  }
  const bar = el('progress', { id: 'videoBar', max: 1 });
  bar.setAttribute('aria-label', 'Progress of the video');
  return card3d(`Making “${job.name}”`, [bar, el('p', { id: 'videoStep' })], [button3d('Cancel', () => postVideo('cancel'))]);
}

function drawMakeVideo() {
  const { state } = makeVideo, job = videoJob();
  if (!state) return;
  if (storyId === MAKING) {
    if (job?.status === 'done') return showFinished(job.artifact.id);
    if (!job || job.status === 'cancelled') return closeStory();
  }
  // A story always has the box for its next scene.
  if (storyId && storyId !== MAKING && state.comfy && state.clips && !makeVideo.open) {
    makeVideo.open = true;
    if (makeVideo.from !== storyId) makeVideo.draft = { ...makeVideo.draft, prompt: '', speech: '', name: '', starts: 'last' };
    makeVideo.from = storyId;
    makeVideo.draft = { ...NEW_VIDEO, ...makeVideo.draft };
  }
  const { open } = makeVideo;
  $('makeVideo').hidden = !state.comfy;
  $('makeVideo').setAttribute('aria-expanded', open);
  const [key, make] = job && job.status !== 'cancelled' ? [`job ${job.id} ${videoWorking() ? 'working' : job.status}`, () => videoJobCard(job)]
    : !open ? ['', null]
      : makeVideo.join ? ['join', joinForm] : makeVideo.trim ? [`trim ${makeVideo.trim.id}`, trimForm]
      : makeVideo.animate && state.comfy ? (state.missingToFollow.length ? [`setup ${state.missingToFollow}`, () => videoSetup(state.missingToFollow)] : [`animate ${makeVideo.animate.id}`, animateForm])
      : !state.comfy || state.missing.length ? [`setup ${state.comfy} ${state.missing}`, videoSetup] : [`form ${makeVideo.from}`, videoForm];
  // Only drawn again when it shows something else, so half a description is not lost and a video keeps playing.
  if (key !== makeVideo.drawn) {
    makeVideo.drawn = key;
    $('cardVideo').replaceChildren(el('p', { id: 'videoError', className: 'error', role: 'alert' }), ...(make ? make() : []));
  }
  if (videoWorking() && $('videoStep')) {
    const minutes = Math.floor((Date.now() - job.started) / 60000);
    $('videoStep').textContent = `${job.step || 'Working'}${minutes ? `, ${minutes} min so far` : ''}`;
    if (typeof job.part === 'number') $('videoBar').value = job.part; else $('videoBar').removeAttribute('value');
  }
  const note = $('videoError');
  if (note) { note.textContent = makeVideo.error; note.hidden = !makeVideo.error; }
  $('cardVideo').hidden = !make && !makeVideo.error;
  showVideoButtons(artifactData?.find(a => a.id === artifactId)); // this page can open a video before it knows the state
}

/* The videos in the left menu */

const isMadeVideo = a => !a.kind && /^Video: /.test(a.title);
const SHOWN_VIDEOS = 6;
const madeVideos = () => (artifactData || []).filter(isMadeVideo);
const videoName = id => ((artifactData || []).find(a => a.id === id)?.title || 'the clip').replace(/^Video: /, '');

/* A story: a first video and everything that comes after it. It opens in the middle, like a chat. */

let storyId = ''; // the scene that is open, or '' when the middle shows a chat
let drawnStory = '';
const MAKING = 'video-job'; // storyId while the middle shows the video that is being made

function rootOf(id) {
  const been = new Set();
  for (let at = id; ;) {
    been.add(at);
    const made = madeVideos().find(a => a.id === at)?.made, before = made?.from || made?.after || made?.parts?.[0];
    if (!before || been.has(before) || !madeVideos().some(a => a.id === before)) return at;
    at = before;
  }
}
const jobBefore = job => job?.from || job?.after || '';
// The story that the video in progress belongs to, or ''.
const workingStory = () => (videoWorking() && madeVideos().some(a => a.id === jobBefore(videoJob())) ? rootOf(jobBefore(videoJob())) : '');
const isFilm = a => Boolean(a.made?.parts);
// Newest story first. Its scenes are in the user's order, and new ones come last.
function stories() {
  const found = new Map();
  for (const a of madeVideos()) {
    const root = rootOf(a.id);
    if (!found.has(root)) found.set(root, []);
    found.get(root).unshift(a);
  }
  return [...found].map(([root, all]) => {
    const order = all.find(a => a.id === root)?.made?.order || [], place = a => (order.includes(a.id) ? order.indexOf(a.id) : order.length);
    return { root, scenes: all.filter(a => !isFilm(a)).sort((a, b) => place(a) - place(b)), films: all.filter(isFilm), latest: all.at(-1) };
  });
}

async function moveScene(story, from, to) {
  const order = story.scenes.map(a => a.id);
  if (from === to || to < 0 || to >= order.length) return;
  order.splice(to, 0, ...order.splice(from, 1));
  const first = madeVideos().find(a => a.id === story.root);
  first.made = { ...first.made, order }; // shown at once
  drawStory();
  await postVideo('sort', { root: story.root, order });
  await refreshArtifacts();
}

async function openMadeVideo(id) {
  if (videoJob()?.status === 'done') await postVideo('dismiss'); // it is shown here now
  closeSong();
  if (chat.id) { localStorage.session = ''; switchChat(chat.dir, ''); }
  storyId = guest = id;
  seen?.set(id, artifactData?.find(a => a.id === id)?.version);
  Object.assign(makeVideo, { open: false, join: null, trim: null, error: '', drawn: '' });
  drawStory();
  drawMakeVideo();
  carryRefs(id);
  markCurrent();
  await openArtifact(id);
}
// The video that is being made has its own page. When it is ready, the page becomes the video.
function openVideoJob() {
  closeSong();
  if (chat.id) { localStorage.session = ''; switchChat(chat.dir, ''); }
  storyId = MAKING;
  Object.assign(makeVideo, { open: false, join: null, trim: null, error: '', drawn: '' });
  drawStory();
  drawMakeVideo();
  markCurrent();
  $('chat').scrollTop = 0;
}
async function showFinished(id) {
  storyId = id;
  await refreshArtifacts();
  if (storyId === id) await openMadeVideo(id); // unless the user went somewhere else meanwhile
}
function closeStory() {
  if (!storyId) return;
  storyId = '';
  makeVideo.open = false;
  makeVideo.join = makeVideo.trim = makeVideo.animate = null;
  drawStory();
  drawMakeVideo();
}
function newVideo() {
  if (storyId || songId) newSession(chat.dir);
  openMakeVideo('');
}

function drawVideoJob() {
  const job = videoJob();
  if (!job) return;
  const key = JSON.stringify([MAKING, job.id, job.status]);
  if (key === drawnStory) return;
  drawnStory = key;
  $('story').replaceChildren(el('h1', { textContent: job.name }),
    el('p', { textContent: videoWorking() ? `This video of ${job.seconds} seconds is being made. It opens here when it is ready. You can go on with something else meanwhile.` : 'This video was not made.' }),
    ...(jobBefore(job) ? [el('button', { type: 'button', textContent: `Open the clip before it: ${videoName(jobBefore(job))}`, onclick: () => openMadeVideo(jobBefore(job)) })] : []),
    el('div', { className: 'described' }, ...askedPanel('video', job.asked || { prompt: job.prompt, old: true })));
}

function drawStory() {
  if (storyId === MAKING) {
    $('chat').classList.add('story');
    $('story').hidden = false;
    return drawVideoJob();
  }
  const story = storyId && stories().find(s => s.root === rootOf(storyId));
  $('chat').classList.toggle('story', Boolean(storyId));
  $('story').hidden = !storyId;
  const next = story && workingStory() === story.root ? videoJob() : null;
  const key = JSON.stringify([storyId, story, next?.id, Boolean(makeVideo.state?.comfy), Math.floor(Date.now() / 60000)]);
  if (key === drawnStory) return;
  drawnStory = key;
  if (!story) return $('story').replaceChildren(...(storyId ? [el('p', { textContent: 'This video is no longer saved.' })] : []));
  const row = (a, number) => {
    const open = el('button', { type: 'button', className: 'scene', onclick: () => openMadeVideo(a.id) },
      el('b', { textContent: number }), el('span', { textContent: videoName(a.id) }), el('small', { textContent: timeAgo(a.updated) }));
    if (a.id === storyId) open.setAttribute('aria-current', 'true');
    return el('li', {}, open);
  };
  const { scenes, films, root } = story;
  // Scenes can be dragged, or moved with the arrows.
  const scene = (a, i) => {
    const item = row(a, String(i + 1));
    if (scenes.length < 2) return item;
    const arrow = (sign, label, step) => el('button', { type: 'button', className: 'move', textContent: sign, title: label, ariaLabel: `${label}: ${videoName(a.id)}`, disabled: !scenes[i + step],
      onclick: () => { moveScene(story, i, i + step); $('story').querySelectorAll('ol')[0].children[i + step].querySelector('.move:not(:disabled)')?.focus(); } });
    item.append(arrow('↑', 'Move up', -1), arrow('↓', 'Move down', 1));
    item.draggable = true;
    item.ondragstart = event => { event.dataTransfer.setData('text/lufas-scene', String(i)); event.dataTransfer.effectAllowed = 'move'; };
    item.ondragover = event => { if (event.dataTransfer.types.includes('text/lufas-scene')) { event.preventDefault(); item.classList.add('over'); } };
    item.ondragleave = () => item.classList.remove('over');
    item.ondrop = event => { event.preventDefault(); event.stopPropagation(); item.classList.remove('over'); moveScene(story, Number(event.dataTransfer.getData('text/lufas-scene')), i); };
    return item;
  };
  $('story').replaceChildren(el('h1', { textContent: videoName(root) }),
    el('p', { textContent: scenes.length === 1 ? 'One scene so far. Add the next one below.' : `${scenes.length} scenes. Click one to watch it on the right. Drag them, or use the arrows, to change the order.` }),
    el('ol', {}, ...scenes.map(scene), ...(next ? [el('li', {}, el('button', { type: 'button', className: 'scene making', title: 'Show the progress', onclick: () => $('cardVideo').scrollIntoView({ block: 'nearest' }) },
      el('b', { textContent: String(scenes.length + 1) }), el('span', { textContent: next.name }), el('small', { textContent: 'Working' })))] : [])),
    ...(films.length ? [el('h2', { textContent: 'Joined videos' }), el('ol', {}, ...films.map(a => row(a, '▶')))] : []),
    ...askedPanel('video', readAsked(storyId), storyId),
    ...(makeVideo.state?.comfy ? [el('button', { type: 'button', textContent: 'Trim this clip', onclick: () => withVideoCard(() => openTrim(storyId)) }), ' '] : []),
    ...(makeVideo.state?.comfy && scenes.length > 1 ? [el('button', { type: 'button', textContent: 'Join clips into one video', onclick: () => withVideoCard(() => openJoin(root)) })] : []));
}

/* The buttons above a video that is open */

// Only with a Lufas that can do it: this page can be newer than the program.
function showVideoButtons(item) {
  $('videoAnimate').hidden = !(item?.kind === 'video' && makeVideo.state?.follows);
  $('videoTrim').hidden = $('videoContinue').hidden = $('videoJoin').hidden = !(item && isMadeVideo(item) && makeVideo.state?.comfy && makeVideo.state.clips);
}
function openJoin(id) {
  makeVideo.trim = makeVideo.animate = null;
  makeVideo.join = { clips: (stories().find(s => s.root === rootOf(id))?.scenes || []).map(a => a.id), name: '' };
  makeVideo.open = true;
  makeVideo.error = makeVideo.drawn = '';
  drawMakeVideo();
  $('cardVideo').scrollIntoView({ block: 'nearest' });
}
// A finished video, or one that is being made, uses the same card.
async function withVideoCard(open) {
  if (videoWorking()) return $('cardVideo').scrollIntoView({ block: 'nearest' });
  if (videoJob() && !await postVideo('dismiss')) return;
  open();
}
$('videoContinue').onclick = async () => { await openMadeVideo(artifactId); $('videoPrompt')?.focus(); };
$('videoJoin').onclick = async () => { const id = artifactId; await openMadeVideo(id); withVideoCard(() => openJoin(id)); };

// A new version of a video that Lufas watched. asked: what was chosen the last time.
async function openAnimate(id, asked, style) {
  if (!makeVideo.state?.follows) return;
  if (videoWorking()) { makeVideo.error = 'Another video is still being made. Wait until it is ready.'; drawMakeVideo(); return $('cardVideo').scrollIntoView({ block: 'nearest' }); }
  let facts;
  if (makeVideo.state.comfy) {
    try {
      const res = await fetch(`/api/make-video/original/${id}`);
      facts = await res.json();
      if (!res.ok) throw new Error(facts.error);
    } catch (error) { makeVideo.error = error.message; drawMakeVideo(); return $('cardVideo').scrollIntoView({ block: 'nearest' }); }
  }
  withVideoCard(() => {
    const before = asked?.remake;
    makeVideo.join = makeVideo.trim = null;
    makeVideo.animate = { id, facts, style: before?.style || (facts?.styles.includes(style) ? style : facts?.style), prompt: asked?.prompt || facts?.prompt || '', model: asked?.model || 'fast', start: before?.start || 0,
      sound: before?.sound || (facts?.sound ? 'clip' : makeVideo.state.sound ? 'new' : 'none') };
    makeVideo.open = true;
    makeVideo.error = makeVideo.drawn = '';
    drawMakeVideo();
    $('cardVideo').scrollIntoView({ block: 'nearest' });
  });
}
$('videoAnimate').onclick = () => openAnimate(artifactId);
// "Make video" on the page of a watched video. The page may only open the card: the user starts the video there.
addEventListener('message', event => {
  if (event.source !== $('artifactFrame').contentWindow || typeof event.data?.animate !== 'string') return;
  if (artifactData?.find(a => a.id === artifactId)?.kind === 'video') openAnimate(artifactId, null, event.data.animate);
});

function openTrim(id) {
  makeVideo.join = makeVideo.animate = null;
  makeVideo.trim = { id, start: 0, end: 0 };
  makeVideo.open = true;
  makeVideo.error = makeVideo.drawn = '';
  drawMakeVideo();
  $('cardVideo').scrollIntoView({ block: 'nearest' });
}
$('videoTrim').onclick = async () => { const id = artifactId; await openMadeVideo(id); withVideoCard(() => openTrim(id)); };

/* The stories in the left menu */

// Says when the list must be drawn again.
const videoListKey = () => JSON.stringify([madeVideos().map(a => [a.id, a.title]), videoWorking() && videoJob().id, storyId, Boolean(makeVideo.state?.comfy)]);

function videoNodes() {
  const all = stories(), working = workingStory(), inStory = all.slice(0, SHOWN_VIDEOS).some(s => s.root === working);
  const job = videoWorking() && !inStory ? videoJob() : null; // a next scene shows in the row of its story
  if (!all.length && !job) return [];
  const add = el('button', { textContent: '+', title: 'Make a video', ariaLabel: 'Make a video', onclick: newVideo });
  const row = (id, name, when, onclick, busy) => {
    const button = el('button', { className: 'session', title: name, onclick }, el('span', { textContent: name }), el('small', { className: busy ? 'busy' : '', textContent: when }));
    button.dataset.id = id;
    return el('div', { className: 'sessionRow video' }, button);
  };
  return [el('div', { className: 'folder' }, el('h2', { textContent: 'Videos' }), ...(makeVideo.state?.comfy ? [add] : [])),
    ...(job ? [row('video-job', job.name || 'New video', 'Working', openVideoJob, true)] : []),
    ...all.slice(0, SHOWN_VIDEOS).map(({ root, scenes, latest }) => row(root, videoName(root), root === working ? 'Working' : scenes.length > 1 ? `${scenes.length} scenes` : timeAgo(latest.updated).replace(/^just /, '').replace(/ ago$/, ''), () => openMadeVideo((scenes.at(-1) || latest).id), root === working)), // not the joined video: the next scene goes on from here
    ...(all.length > SHOWN_VIDEOS ? [el('button', { className: 'session allVideos', textContent: 'All videos', onclick: () => openFinder('library', 'video') })] : [])];
}

async function readMakeVideo() {
  try { const res = await fetch('/api/make-video'); if (res.ok) makeVideo.state = await res.json(); } catch {}
}
// Asks often while a video is made, and now and then otherwise.
function followMakeVideo() {
  clearTimeout(makeVideo.timer);
  makeVideo.timer = setTimeout(async () => { await readMakeVideo(); drawMakeVideo(); drawSessions(sessionData); followMakeVideo(); }, videoWorking() ? 1500 : 15000);
}

$('makeVideo').onclick = () => { if (makeVideo.open && !videoJob()) closeMakeVideo(); else openMakeVideo(); };
$('addVideo').onclick = () => { closeMenus(); openMakeVideo(); };
// app.js, which this file needs, is loaded after it.
document.addEventListener('DOMContentLoaded', () => readMakeVideo().then(() => { drawMakeVideo(); followMakeVideo(); }));
