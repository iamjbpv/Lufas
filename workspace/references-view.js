// References (a character, a place, a picture style or a beat) and "What you asked for" on the pages of videos and
// songs. references.js on the server keeps them.
'use strict';

const refs = { list: [], ready: false, all: false }; // ready: this Lufas can keep references
const REF_TYPES = { character: 'Character', place: 'Place', style: 'Picture style', beat: 'Beat' };
const SHOWN_REFS = 5;

async function readRefs() {
  try { const res = await fetch('/api/references'); if (res.ok) { refs.list = (await res.json()).references; refs.ready = true; } } catch {}
}
async function postRefs(action, body) {
  const res = await fetch(`/api/references/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'That did not work. Try again.');
  refs.list = data.references;
  return data.id;
}
const savedRefs = ids => (ids || []).filter(id => refs.list.some(ref => ref.id === id));
const refPicture = ref => (ref.picture ? el('img', { src: `/api/references/picture/${ref.id}?v=${ref.updated}`, alt: '' }) : el('span', { className: 'refSign', ariaHidden: 'true', textContent: ref.type === 'beat' ? '♪' : ref.name[0].toUpperCase() }));

// Cards that show the references are drawn again. What the user typed is in their drafts.
function refsChanged() {
  for (const draft of [makeVideo.draft, makeMusic.draft]) if (draft?.refs) draft.refs = savedRefs(draft.refs);
  makeVideo.drawn = '';
  drawMakeVideo();
  redrawMusic();
  drawnStory = drawnSong = '';
  drawStory();
  drawSong();
  drawSessions(sessionData);
}

/* Choosing them in the cards for videos and songs */

function refPicker(draft, types, picked = () => {}) {
  if (!refs.ready) return [];
  draft.refs = savedRefs(draft.refs);
  const words = el('p', { className: 'small', role: 'status' });
  const tell = () => {
    const used = refs.list.filter(ref => types.includes(ref.type) && draft.refs.includes(ref.id));
    words.textContent = used.length ? `Lufas adds: ${used.map(ref => `${ref.name}: ${ref.text.replace(/\.$/, "")}`).join("; ")}.` : 'Pick what must stay the same, and Lufas adds its description for the AI.';
  };
  const chips = refs.list.filter(ref => types.includes(ref.type)).map(ref => {
    const chip = el('button', { type: 'button', className: 'refChip', title: ref.text, onclick: () => {
      const on = !draft.refs.includes(ref.id);
      draft.refs = on ? [...draft.refs, ref.id] : draft.refs.filter(id => id !== ref.id);
      chip.setAttribute('aria-pressed', on);
      tell();
      if (on) picked(ref);
    } }, refPicture(ref), el('span', { textContent: ref.name }));
    chip.setAttribute('aria-pressed', draft.refs.includes(ref.id));
    return chip;
  });
  tell();
  return [el('h4', { textContent: 'References (optional)' }),
    el('div', { className: 'refChips' }, ...chips, el('button', { type: 'button', textContent: 'New reference', onclick: () => openRef({ type: types[0] }) })), words];
}

/* The window for one reference */

// given: a saved reference, or the start of a new one. clip: the video to take the picture from.
function openRef(given = {}, clip = '') {
  const draft = { type: 'character', name: '', text: '', speed: 'medium', mood: 'bright', ...given };
  let picture; // undefined: as it was, '': taken away
  const dialog = $('refDialog'), error = el('p', { className: 'error', role: 'alert', hidden: true });
  const fail = text => { error.textContent = text; error.hidden = !text; };
  const shrink = (source, width, height) => {
    const part = Math.min(1, 480 / Math.max(width, height)), canvas = el('canvas', { width: Math.round(width * part), height: Math.round(height * part) });
    canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
    picture = canvas.toDataURL('image/jpeg', 0.85);
    fail('');
    showPicture();
  };
  const choice = (key, options, changed) => {
    const select = el('select', { onchange: () => { draft[key] = select.value; changed?.(); } }, ...options.map(([value, textContent]) => el('option', { value, textContent })));
    select.value = draft[key];
    return select;
  };
  const name = el('input', { type: 'text', value: draft.name, maxLength: 40, placeholder: 'Red fire rooster', oninput: () => { draft.name = name.value; } });
  const text = el('textarea', { rows: 5, value: draft.text, oninput: () => { draft.text = text.value; } });
  const about = el('span'), hint = el('p', { className: 'note' }), beat = el('div', { className: 'refRow' }, el('label', {}, 'Speed', choice('speed', [['slow', 'Slow'], ['medium', 'Medium'], ['fast', 'Fast']])), el('label', {}, 'Mood', choice('mood', [['bright', 'Bright'], ['serious', 'Sad or serious']])));
  const shown = el('div', { className: 'refShown' }), file = el('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => {
    const chosen = file.files[0];
    file.value = '';
    if (!chosen) return;
    const image = new Image(), url = URL.createObjectURL(chosen);
    image.onload = () => { shrink(image, image.naturalWidth, image.naturalHeight); URL.revokeObjectURL(url); };
    image.onerror = () => { fail('This picture could not be opened.'); URL.revokeObjectURL(url); };
    image.src = url;
  } });
  const video = clip && el('video', { src: `/api/make-video/clip/${clip}`, controls: true, muted: true, preload: 'auto' });
  if (video) video.setAttribute('aria-label', 'The video to take a picture from');
  const showPicture = () => {
    const has = picture ? picture : picture === undefined && given.picture ? `/api/references/picture/${given.id}?v=${given.updated}` : '';
    shown.replaceChildren(...(has ? [el('img', { src: has, alt: 'Picture of this reference' })] : []),
      ...(video ? [el('button', { type: 'button', textContent: 'Use the picture above', onclick: () => (video.videoWidth ? (video.pause(), shrink(video, video.videoWidth, video.videoHeight)) : fail('The video is still loading. Try again in a moment.')) })] : []),
      el('button', { type: 'button', textContent: 'Choose a picture', onclick: () => file.click() }),
      ...(has ? [el('button', { type: 'button', textContent: 'Remove picture', onclick: () => { picture = ''; showPicture(); } })] : []));
  };
  const pictures = el('div', {}, el('h3', { textContent: 'Picture (optional)' }), el('p', { className: 'note', textContent: 'Only for you, to find it quickly. The AI gets the words, not the picture.' }), ...(video ? [video] : []), shown, file);
  const fit = () => {
    const isBeat = draft.type === 'beat';
    about.textContent = isBeat ? 'How it sounds' : 'How it looks';
    text.placeholder = { character: 'Red and golden feathers, fierce sharp eyes, orange flames around the body', place: 'Round sand arena in a green mountain village at sunset', style: 'Hand-drawn Japanese action anime, sharp ink lines, cel shading', beat: 'Pounding taiko drums, electric guitar, brass hits' }[draft.type];
    hint.textContent = clip && !given.id ? 'These are all the words of that video. Keep only the ones about this reference.' : 'Say only what must stay the same every time.';
    beat.hidden = !isBeat;
    pictures.hidden = isBeat;
  };
  const save = el('button', { type: 'button', className: 'primary', textContent: 'Save', onclick: async () => {
    save.disabled = true;
    try {
      const id = await postRefs('save', { ...draft, picture: draft.type === 'beat' ? '' : picture });
      // A new one is used at once in the card that is open.
      const card = draft.type === 'beat' && makeMusic.open ? makeMusic : makeVideo;
      if (!given.id && card.open && card.draft) card.draft.refs = [...(card.draft.refs || []), id];
      dialog.close();
      refsChanged();
    } catch (problem) { fail(problem.message); save.disabled = false; }
  } });
  const remove = given.id && el('button', { type: 'button', textContent: 'Delete', onclick: async () => {
    if (remove.textContent === 'Delete') { remove.textContent = 'Delete for good?'; return; }
    try { await postRefs('remove', { id: given.id }); dialog.close(); refsChanged(); } catch (problem) { fail(problem.message); }
  } });
  dialog.replaceChildren(el('h2', { id: 'refTitle', textContent: given.id ? given.name : 'New reference' }),
    el('div', { className: 'refRow' }, el('label', {}, 'What is it?', choice('type', Object.entries(REF_TYPES), fit)), el('label', {}, 'Name', name)),
    el('label', {}, about, text), hint, beat, pictures, error,
    el('div', { className: 'buttons' }, ...(remove ? [remove] : []), el('button', { type: 'button', textContent: 'Cancel', onclick: () => dialog.close() }), save));
  dialog.onclose = () => dialog.replaceChildren(); // also stops the video
  fit();
  showPicture();
  dialog.showModal();
  (given.id ? text : name).focus();
}

/* The references in the left menu */

const refListKey = () => JSON.stringify([refs.ready, refs.all, refs.list.map(ref => [ref.id, ref.name, ref.updated]), Boolean(makeVideo.state?.comfy)]);
function refNodes() {
  if (!refs.ready || (!refs.list.length && !makeVideo.state?.comfy)) return [];
  const add = el('button', { textContent: '+', title: 'New reference', ariaLabel: 'New reference', onclick: () => openRef() });
  return [el('div', { className: 'folder' }, el('h2', { textContent: 'References' }), add),
    ...(refs.list.length ? [] : [el('p', { className: 'note', textContent: 'Save how a character looks or a beat sounds, and use it again.' })]),
    ...refs.list.slice(0, refs.all ? undefined : SHOWN_REFS).map(ref => el('div', { className: 'sessionRow video' },
      el('button', { className: 'session', title: ref.text, onclick: () => openRef(ref) }, el('span', { textContent: ref.name }), el('small', { textContent: REF_TYPES[ref.type] })))),
    ...(refs.list.length > SHOWN_REFS ? [el('button', { className: 'session allVideos', textContent: refs.all ? 'Fewer references' : 'All references', onclick: () => { refs.all = !refs.all; drawSessions(sessionData); } })] : [])];
}

/* What the user asked for */

const askedOf = new Map(); // id -> what was asked for, or null when Lufas does not know
function readAsked(id) {
  if (askedOf.has(id)) return askedOf.get(id);
  askedOf.set(id, undefined);
  fetch(`/api/asked/${id}`).then(res => (res.ok ? res.json() : Promise.reject())).then(({ asked }) => {
    askedOf.set(id, asked);
    carryRefs(id);
    drawnStory = drawnSong = '';
    drawStory();
    drawSong();
  }).catch(() => askedOf.delete(id));
}
// The next scene starts with the references of the clip before it, unless the user is already writing one.
function carryRefs(id) {
  if (id !== storyId || !askedOf.get(id) || makeVideo.draft?.prompt) return;
  makeVideo.draft = { ...NEW_VIDEO, ...makeVideo.draft, refs: savedRefs((askedOf.get(id).refs || []).map(ref => ref.id)) };
  makeVideo.drawn = '';
  drawMakeVideo();
}
// A deleted reference goes back into the words, so nothing is lost.
function againOf(asked) {
  const used = asked.refs || [], gone = used.filter(ref => !refs.list.some(r => r.id === ref.id));
  return { refs: savedRefs(used.map(ref => ref.id)), looks: gone.filter(ref => ref.type !== 'beat').map(ref => `${ref.name}: ${ref.text}`).join('\n'), beats: gone.filter(ref => ref.type === 'beat').map(ref => ref.text).join(', ') };
}
const modelOr = (state, id, other) => (state?.models?.some(m => m.id === id) ? id : other);
function videoDraft(asked) {
  const { refs: used, looks, beats } = againOf(asked);
  return { ...NEW_VIDEO, model: modelOr(makeVideo.state, asked.model, 'fast'), seconds: asked.seconds || NEW_VIDEO.seconds, shape: asked.shape || NEW_VIDEO.shape, language: asked.language || NEW_VIDEO.language,
    manner: asked.thoughts ? 'thoughts' : 'aloud', prompt: [looks, asked.prompt].filter(Boolean).join('\n'), speech: asked.speech || '', music: [asked.music, beats].filter(Boolean).join(', '), refs: used };
}
async function useVideoAgain(id, asked) {
  if (videoWorking()) { makeVideo.error = 'Another video is still being made. Press Use again when it is ready.'; drawMakeVideo(); return $('cardVideo').scrollIntoView({ block: 'nearest' }); }
  if (videoJob() && !await postVideo('dismiss')) return;
  if (asked.remake) return openAnimate(asked.remake.id, asked);
  const made = madeVideos().find(a => a.id === id)?.made, from = made?.from || made?.after;
  // A next scene goes in the same story again.
  if (from && madeVideos().some(a => a.id === from)) await openMadeVideo(from); else await newVideo();
  makeVideo.draft = { ...videoDraft(asked), starts: made?.after ? 'new' : 'last' };
  makeVideo.drawn = '';
  drawMakeVideo();
  $('cardVideo').scrollIntoView({ block: 'nearest' });
  $('videoPrompt')?.focus();
}
async function useSongAgain(asked) {
  if (musicWorking()) { makeMusic.error = 'Another song is still being made. Press Use again when it is ready.'; return drawMakeMusic(); }
  if (musicJob() && !await postMusic('dismiss')) return;
  const { refs: used, beats } = againOf(asked);
  openMakeMusic();
  makeMusic.song = null;
  makeMusic.draft = { ...NEW_SONG, model: modelOr(makeMusic.state, asked.model, 'turbo'), style: [asked.style, beats].filter(Boolean).join(', '), lyrics: asked.lyrics || '', seconds: asked.seconds || NEW_SONG.seconds,
    language: asked.language || NEW_SONG.language, speed: asked.speed || NEW_SONG.speed, mood: asked.mood || NEW_SONG.mood, refs: used };
  if (asked.start) makeMusic.error = `This song started from “${asked.start}”. Choose that song again to do the same.`;
  redrawMusic();
  $('cardMusic').scrollIntoView({ block: 'nearest' });
}

// kind: video or song. id: '' while it is being made.
function askedPanel(kind, asked, id = '') {
  if (!asked) return [];
  const video = kind === 'video', used = asked.refs || [], capital = word => word && word[0].toUpperCase() + word.slice(1);
  const parts = (video ? [['Description', asked.prompt], ['Spoken words', asked.speech], ['Music', asked.music]] : [['Style', asked.style], ['Words', asked.lyrics]]).filter(([, text]) => text);
  const facts = asked.old ? [] : [['Length', video ? `${asked.seconds} seconds` : songLength(asked.seconds)],
    ...(video && asked.remake ? [['Made from', asked.remake.name], ['Style', asked.remake.style], ['Sound', Object.fromEntries(ANIMATE_SOUNDS)[asked.remake.sound]]] : []),
    ...(video ? [['Shape', Object.fromEntries(VIDEO_SHAPES)[asked.shape]], ...(asked.speech ? [['Language', asked.language], ['Spoken', asked.thoughts ? 'As thoughts' : 'Aloud']] : [])]
      : [...(asked.start ? [['Started from', asked.start]] : [['Speed', capital(asked.speed)], ['Mood', asked.mood === 'serious' ? 'Sad or serious' : 'Bright']]), ...(asked.lyrics ? [['Language', asked.language]] : [])]), ['AI model', asked.modelName]];
  const copy = el('button', { type: 'button', textContent: 'Copy', onclick: async () => {
    const all = [...parts, ...(used.length ? [['References', used.map(ref => `${ref.name}: ${ref.text}`).join('\n')]] : [])];
    let done = true;
    try { await navigator.clipboard.writeText(all.length === 1 ? all[0][1] : all.map(([label, text]) => `${label}:\n${text}`).join('\n\n')); } catch { done = false; }
    copy.textContent = done ? 'Copied' : 'Could not copy';
    setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
  } });
  return [el('section', { className: 'asked', ariaLabel: 'What you asked for' }, el('div', { className: 'askedHead' }, el('h2', { textContent: 'What you asked for' }), copy),
    ...parts.flatMap(([label, text]) => [el('h3', { textContent: label }), el('p', { className: 'askedText', tabIndex: 0, textContent: text })]),
    ...(used.length ? [el('h3', { textContent: 'References' }), el('ul', { className: 'refChips' }, ...used.map(ref => el('li', { className: 'refChip', title: ref.text }, refPicture(refs.list.find(r => r.id === ref.id) || { ...ref, picture: false }), el('span', { textContent: ref.name }))))] : []),
    ...(facts.length ? [el('dl', {}, ...facts.map(([label, value]) => el('div', {}, el('dt', { textContent: label }), el('dd', { textContent: value || '' }))))]
      : [el('p', { textContent: 'This one was made before Lufas kept the settings, so only its words are here.' })]),
    ...(id ? [el('div', { className: 'askedDo' },
      ...((video ? makeVideo : makeMusic).state?.comfy ? [el('button', { type: 'button', className: 'primary', textContent: 'Use again', onclick: () => (video ? useVideoAgain(id, asked) : useSongAgain(asked)) })] : []),
      ...(refs.ready ? [el('button', { type: 'button', textContent: video ? 'Save as reference' : 'Save beat as reference', onclick: () => (video ? openRef({ text: asked.prompt }, id) : openRef({ type: 'beat', text: asked.style || '', speed: asked.speed || 'medium', mood: asked.mood || 'bright' })) })] : []))] : []))];
}

document.addEventListener('DOMContentLoaded', () => readRefs().then(refsChanged));
