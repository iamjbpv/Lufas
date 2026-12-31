// The session list, the app browser and the column layout.
'use strict';

const OPENCODE = 'http://127.0.0.1:5160';
const base64url = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
let knownApps = null;
let wasBusy = new Set();
let lastList = '';

/* Sessions */

function rememberSession(dir, id) {
  localStorage.session = id;
  changesView.reset();
  appView.started(id);
  if (appsOf === '') appsOf = id;
  markCurrent();
  refreshSessions();
}

async function openSession(dir, id) {
  localStorage.session = id;
  await switchChat(dir, id);
}

function newSession(dir) {
  localStorage.session = '';
  switchChat(dir, '');
  $('prompt').focus();
}

function markCurrent() {
  for (const b of document.querySelectorAll('.session')) b.setAttribute('aria-current', b.dataset.id === (songId || (storyId ? rootOf(storyId) : chat.id)));
  markHelpers();
}

function timeAgo(ms) {
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  return new Date(ms).toLocaleDateString();
}

function sessionNode(dir, s) {
  const state = s.waiting ? ['waiting', 'Needs you'] : s.busy ? ['busy', 'Working'] : ['', s.updated ? timeAgo(s.updated).replace(/^just /, '').replace(/ ago$/, '') : ''];
  const b = el('button', { className: 'session', title: s.name, onclick: () => openSession(dir, s.id) },
    el('span', { textContent: s.name }), el('small', { className: state[0], textContent: state[1] }));
  b.dataset.id = s.id;
  const row = el('div', { className: 'sessionRow' }, b, pinButton(dir, s));
  if (!s.helper) return row;
  const both = document.createDocumentFragment();
  both.append(row, helperRow(dir, s));
  return both;
}

function drawSessions(folders) {
  setFolders(folders.map(f => f.dir));
  sessionData = folders;
  const key = JSON.stringify(folders) + (localStorage.pins || '') + videoListKey() + musicListKey() + refListKey() + Math.floor(Date.now() / 60000);
  if (key === lastList) return;
  lastList = key;
  const focused = document.activeElement?.dataset.id;
  $('list').replaceChildren(...pinnedNodes(folders), ...videoNodes(), ...musicNodes(), ...refNodes(), ...folders.flatMap(f => {
    const add = el('button', { textContent: '+', title: `New chat in ${f.dir}`, ariaLabel: `New chat in ${folderName(f.dir)}`, onclick: () => newSession(f.dir) });
    const head = el('div', { className: 'folder' }, el('h2', { textContent: folderName(f.dir), title: f.dir }), add);
    if (f.error) return [head, el('p', { className: 'note error', textContent: 'Lufas is not responding. Close it and open it again.' })];
    if (!f.sessions.length) return [head, el('p', { className: 'note', textContent: 'No chats yet' })];
    return [head, ...f.sessions.filter(s => !isPinned(s.id)).map(s => sessionNode(f.dir, s))];
  }));
  markCurrent();
  if (focused) document.querySelector(`.session[data-id="${focused}"]`)?.focus();
}

async function refreshSessions() {
  try {
    const folders = await (await fetch('/api/sessions')).json();
    drawSessions(folders);
    drawHelpers();
    autoElsewhere(folders);
    // When the AI finishes, reload the app so its changes show.
    const busy = new Set(folders.flatMap(f => f.sessions).filter(s => s.busy).map(s => s.id));
    const done = [...wasBusy].filter(id => !busy.has(id));
    if (done.length) appView.reload(done);
    wasBusy = busy;
    return folders;
  } catch {
    lastList = '';
    $('list').replaceChildren(el('p', { className: 'note error', textContent: 'Lufas stopped. Close it and open it again.' }));
  }
}

$('freshChat').onclick = () => newSession(chat.dir);
$('openOriginal').onclick = () => window.open(chat.id
  ? `${OPENCODE}/server/${base64url(OPENCODE)}/session/${chat.id}`
  : `${OPENCODE}/${base64url(chat.dir)}/session`, '_blank', 'noopener');


/* The start screen: shown in a new chat. The right column stays away until something opens there. */

const startScreen = () => el('div', { className: 'welcome start' }, $('mascot').content.cloneNode(true), el('h1', { textContent: 'From idea to application' }));

for (const b of document.querySelectorAll('#ideas button')) b.onclick = () => {
  const box = $('prompt');
  if (!box.value.trim() || [...document.querySelectorAll('#ideas button')].some(i => i.dataset.start === box.value)) box.value = b.dataset.start;
  box.dispatchEvent(new Event('input'));
  setPlanFirst(b.dataset.plan === 'true');
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
};

const RECENT_ICONS = { video: 'M2 3.500h12v9H2ZM6.500 6v4l3.500-2Z', model: 'M8 1.8 13.5 5v6L8 14.2 2.500 11V5ZM2.500 5 8 8.200 13.500 5M8 8.200v6', board: 'M2.500 2.500h4.500v4.500H2.500ZM9 2.500h4.500v4.500H9ZM2.500 9h4.500v4.500H2.500ZM9 9h4.500v4.500H9Z', page: 'M2 3.500h12v9H2ZM2 6h12', plan: 'M4 4h.01M4 8h.01M4 12h.01M7 4h6M7 8h6M7 12h6' };
let drawnRecent = '';
function drawRecent() {
  const items = [...(artifactData || [])].sort((a, b) => b.updated - a.updated).slice(0, 3);
  const key = JSON.stringify(items) + Math.floor(Date.now() / 60000);
  if (key === drawnRecent) return;
  drawnRecent = key;
  $('recent').hidden = !items.length;
  $('recentList').replaceChildren(...items.map(a => {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    icon.setAttribute('viewBox', '0 0 16 16');
    icon.setAttribute('aria-hidden', 'true');
    shape.setAttribute('d', RECENT_ICONS[a.kind] || RECENT_ICONS.page);
    icon.append(shape);
    return el('button', { type: 'button', title: a.title, onclick: () => openFromLibrary(a.id) },
      el('span', { className: 'art' }, icon), el('b', { textContent: a.title }), el('small', { textContent: `${KINDS[a.kind] || 'Page'}, ${timeAgo(a.updated)}` }));
  }));
}
$('recentAll').onclick = () => openFinder('library');

/* Right column tabs */

const TABS = { tabArtifacts: 'paneArtifacts', tabBrowser: 'paneBrowser', tabApp: 'paneApp', tabChanges: 'paneChanges' };
function selectTab(id) {
  document.body.classList.remove('solo');
  for (const [tab, pane] of Object.entries(TABS)) {
    $(tab).setAttribute('aria-selected', tab === id);
    $(tab).tabIndex = tab === id ? 0 : -1;
    $(pane).hidden = tab !== id;
  }
  changesView.draw();
}
for (const tab of Object.keys(TABS)) {
  $(tab).onclick = () => selectTab(tab);
  $(tab).onkeydown = event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const all = Object.keys(TABS).filter(id => !$(id).hidden);
    const other = all[(all.indexOf(tab) + (event.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length];
    selectTab(other);
    $(other).focus();
  };
}

/* Artifacts */

let artifactData = null;
let artifactId = '';
let artifactVersion = 0;

/* Each chat shows only the artifacts made in it. Its own steps say which ones those are. */

let seen = null; // artifact id -> version already shown in this chat, or null when it was just opened
let chatReady = false; // false while a chat is loading
let guest = ''; // opened from the library, but its own chat is gone
let switching = 0;

const closedTabs = new Set((() => { try { return JSON.parse(localStorage.closedTabs); } catch { return []; } })() || []);
const saveClosed = () => { localStorage.closedTabs = JSON.stringify([...closedTabs].slice(-300)); };

// parts: every step of one chat.
function madeBy(parts) {
  const ids = new Set();
  for (const { type, tool, state } of parts) {
    if (type !== 'tool' || state.status !== 'completed') continue;
    if (/^artifact_(create|update|board|plan|step|video)$/.test(tool)) {
      const id = /Artifact id: ([a-z0-9-]+)\s*$/.exec(state.output || '')?.[1];
      if (id) ids.add(id);
    } else if (tool === 'artifact_make_3d') {
      // The 3D AI finishes after the step, so its model is found by the picture it was made from.
      const { id, title = '' } = state.input || {};
      const picture = /Picture id: ([0-9a-f]{8})/.exec(state.output || '')?.[1] || state.input?.picture;
      if (id) ids.add(id);
      for (const a of artifactData || []) {
        if (a.kind !== 'model') continue;
        if (a.pictures ? a.pictures.includes(picture) : a.title === title.trim().replace(/\s+/g, ' ') && a.updated >= (state.time?.start || 0)) ids.add(a.id);
      }
    }
  }
  return ids;
}
const chatMade = () => madeBy([...chat.messages.values()].flatMap(m => [...m.parts.values()].map(p => p.data)));
const inThisChat = id => id === guest || chatMade().has(id);
function chatArtifacts() {
  const ids = chatMade();
  return (artifactData || []).filter(a => a.id === guest || ids.has(a.id));
}

async function switchChat(dir, id) {
  const turn = ++switching;
  closeStory();
  closeSong();
  if (!id && $('tabChanges').getAttribute('aria-selected') === 'true') selectTab('tabArtifacts'); // a new chat has no changes
  document.body.classList.toggle('solo', !id); // a new chat has nothing to show on the right yet
  seen = null;
  chatReady = false;
  guest = '';
  const loading = openChat(dir, id);
  changesView.reset();
  appsUse.load();
  markCurrent();
  noArtifact('', true);
  appView.chat(id);
  appsOf = null;
  await loading;
  if (turn !== switching) return; // another chat was opened meanwhile
  chatReady = true;
  changesView.reset();
  appsUse.load();
  syncArtifacts();
  refreshApps();
}

function noArtifact(text, hideBar) {
  artifactId = '';
  codeOn = false;
  showPlay(false);
  if (hideBar) { $('artifactBar').hidden = $('artifactTabs').hidden = true; expandArtifact(false); }
  else { drawArtifactList(); drawArtifactTabs(); }
  $('artifactFrame').hidden = $('codeView').hidden = $('artifactCode').hidden = $('planView').hidden = true;
  if ($('artifactFrame').getAttribute('src')) $('artifactFrame').src = 'about:blank';
  $('artifactEmpty').textContent = text;
  $('artifactEmpty').hidden = false;
}

// Shows what this chat made, and opens anything new in it.
function syncArtifacts() {
  if (!artifactData || !chatReady) return;
  const mine = chatArtifacts();
  const opened = !seen;
  const fresh = opened ? null : mine.find(a => seen.get(a.id) !== a.version);
  const changed = opened || fresh || seen.size !== mine.length;
  seen = new Map(mine.map(a => [a.id, a.version]));
  if (!changed) return;
  appView.redraw();
  if (fresh) {
    showArtifact(fresh.id);
    // Bring the tab forward when the AI makes something, not when a chat is opened.
    return selectTab('tabArtifacts');
  }
  if (!opened && mine.some(a => a.id === artifactId)) return showArtifact(artifactId, artifactVersion);
  const next = mine.find(a => !closedTabs.has(a.id));
  if (next) showArtifact(next.id);
  else if (mine.length) noArtifact('No artifact is open. Choose one from the list above.');
  else noArtifact('No artifacts in this chat yet. Ask for a plan, design, chart, small game or 3D model, and it appears here.', true);
}

// Finds the chat that made an artifact. The newest chats that can have made it come first.
async function chatOf(item) {
  const chats = sessionData.flatMap(f => f.sessions.map(s => ({ dir: f.dir, id: s.id, updated: s.updated || 0 })));
  for (const p of readPins()) if (!chats.some(c => c.id === p.id)) chats.push({ dir: p.dir, id: p.id, updated: 0 });
  const late = c => c.updated >= item.updated - 60000;
  chats.sort((a, b) => (b.id === chat.id) - (a.id === chat.id) || late(b) - late(a) || Math.abs(a.updated - item.updated) - Math.abs(b.updated - item.updated));
  for (const c of chats) {
    try {
      const res = await fetch(`/oc/session/${c.id}/message?directory=${encodeURIComponent(c.dir)}`);
      if (res.ok && madeBy((await res.json()).flatMap(m => m.parts)).has(item.id)) return c;
    } catch {}
  }
  return null;
}

// From the library: go to the chat where it was made. If that chat is gone, show it here until another chat is opened.
async function openFromLibrary(id) {
  if (isMadeVideo(artifactData.find(a => a.id === id) || {})) return openMadeVideo(id);
  if (!inThisChat(id)) {
    const turn = switching;
    const item = artifactData.find(a => a.id === id);
    const home = item && await chatOf(item);
    if (turn !== switching) return; // the user went somewhere else meanwhile
    if (home) {
      await openSession(home.dir, home.id);
      if (chat.id !== home.id) return;
    }
    if (!inThisChat(id)) {
      guest = id;
      seen?.set(id, item?.version);
    }
  }
  openArtifact(id);
}

// Tabs, newest first. Closing a tab keeps the artifact: it stays in the list.
function drawArtifactList() {
  $('artifactList').replaceChildren(...chatArtifacts().map(a => el('option', { value: a.id, textContent: a.title })));
  $('artifactList').value = artifactId;
}
function drawArtifactTabs() {
  let artifactTabs = chatArtifacts().map(a => a.id).filter(id => !closedTabs.has(id));
  $('artifactTabs').hidden = !artifactTabs.length;
  $('artifactTabs').replaceChildren(...artifactTabs.map(id => {
    const { title, kind } = artifactData.find(a => a.id === id);
    const open = el('button', { type: 'button', className: 'open', textContent: title, title });
    open.dataset.icon = ['board', 'model', 'plan'].includes(kind) ? kind : 'page';
    if (id === artifactId) open.setAttribute('aria-current', 'true');
    open.onclick = () => { if (id !== artifactId) showArtifact(id); };
    const close = el('button', { type: 'button', className: 'close', textContent: '×', title: 'Close tab', ariaLabel: `Close ${title}` });
    close.onclick = () => {
      const at = artifactTabs.indexOf(id);
      closedTabs.add(id);
      saveClosed();
      artifactTabs = artifactTabs.filter(t => t !== id);
      if (id !== artifactId) return drawArtifactTabs();
      if (artifactTabs.length) return showArtifact(artifactTabs[Math.min(at, artifactTabs.length - 1)]);
      noArtifact('No artifact is open. Choose one from the list above.');
    };
    return el('div', { className: 'tab' }, open, close);
  }));
  $('artifactTabs').querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function showArtifact(id, version) {
  const item = artifactData?.find(a => a.id === id);
  if (!item) return;
  if (closedTabs.delete(id)) saveClosed();
  if (id !== artifactId) codeOn = false;
  artifactId = id;
  artifactVersion = version && version <= item.version ? version : item.version;
  $('artifactBar').hidden = $('artifactFrame').hidden = false;
  $('artifactEmpty').hidden = true;
  drawArtifactList();
  $('artifactVersion').replaceChildren(...Array.from({ length: item.version }, (_, n) => {
    const v = item.version - n;
    return el('option', { value: v, textContent: n ? `Version ${v}` : `Version ${v} (latest)` });
  }));
  $('artifactVersion').value = artifactVersion;
  // On a board, each frame has its own download button.
  $('artifactDownload').hidden = item.kind === 'board';
  $('artifactPdf').hidden = (Boolean(item.kind) && item.kind !== 'page') || isMadeVideo(item);
  showVideoButtons(item);
  $('artifactDownload3d').hidden = item.kind !== 'model';
  drawArtifactTabs();
  // The part after # tells the canvas to be dark or light. Putting the frame back in loads it again, also when only Reload was pressed.
  const frame = $('artifactFrame');
  showPlay(false);
  frame.remove();
  const plan = item.kind === 'plan', video = item.kind === 'video';
  $('planView').hidden = !plan;
  $('artifactReload').hidden = plan;
  // A video page fills the pane: there is nothing to draw on it.
  frame.src = plan ? 'about:blank' : video ? `http://127.0.0.1:5162/page/${id}/${artifactVersion}#${document.documentElement.dataset.mode}` : `http://127.0.0.1:5162/view/${id}/${artifactVersion}#${document.documentElement.dataset.mode}`;
  $('paneArtifacts').append(frame);
  $('artifactCode').hidden = item.kind === 'board' || plan || video; // lists of items, or a page that Lufas made
  if ($('artifactCode').hidden) codeOn = false;
  drawCode();
  drawPlan();
}

// The Code button swaps the page for the code the AI wrote.
let codeOn = false;
async function drawCode() {
  $('codeView').hidden = !codeOn;
  $('artifactFrame').hidden = codeOn || !$('planView').hidden;
  $('artifactCode').setAttribute('aria-pressed', codeOn);
  $('artifactCode').textContent = codeOn ? 'Preview' : 'Code';
  if (!codeOn) return;
  const [id, version] = [artifactId, artifactVersion];
  $('codeNote').textContent = 'Loading…';
  $('codeText').textContent = '';
  $('codeCopy').disabled = true;
  let code = null;
  try { code = (await (await fetch(`/api/artifacts/${id}/${version}/code`)).json()).code; } catch {}
  if (!codeOn || id !== artifactId || version !== artifactVersion) return; // another one was opened meanwhile
  const found = typeof code === 'string';
  $('codeNote').textContent = found ? `Version ${version}, ${code.split('\n').length} lines` : 'The code could not be loaded.';
  $('codeText').textContent = found ? code : '';
  $('codeText').scrollTop = 0;
  $('codeCopy').disabled = !found;
}
$('artifactCode').onclick = () => { codeOn = !codeOn; drawCode(); };
$('codeCopy').onclick = async () => {
  let done = true;
  try { await navigator.clipboard.writeText($('codeText').textContent); } catch { done = false; }
  $('codeCopy').textContent = done ? 'Copied' : 'Could not copy';
  setTimeout(() => { $('codeCopy').textContent = 'Copy'; }, 1500);
};

async function refreshArtifacts() {
  let items;
  try { items = await (await fetch('/api/artifacts')).json(); } catch { return; }
  if (!Array.isArray(items)) return;
  artifactData = items;
  if (sessionData.length) drawSessions(sessionData); // the videos in the left menu
  drawRecent();
  drawStory();
  drawSong();
  syncArtifacts();
  drawPlan();
}

/* Plans. They are shown by this page itself, so the ticks appear while the AI works. */

let drawnPlan = '';
async function drawPlan() {
  const item = artifactData?.find(a => a.id === artifactId);
  if (item?.kind !== 'plan' || $('planView').hidden) { drawnPlan = ''; return; }
  drawPlanButton();
  const key = `${item.id} ${artifactVersion} ${item.updated}`;
  if (key === drawnPlan) return;
  const other = !drawnPlan.startsWith(`${item.id} ${artifactVersion} `);
  drawnPlan = key;
  let plan = null;
  try { const res = await fetch(`/api/artifacts/${item.id}/${artifactVersion}/plan`); if (res.ok) plan = await res.json(); } catch {}
  if (drawnPlan !== key) return; // another one was opened meanwhile
  if (!plan) {
    drawnPlan = '';
    $('planView').hidden = true;
    $('artifactEmpty').textContent = 'This plan could not be opened.';
    $('artifactEmpty').hidden = false;
    return;
  }
  $('planTitle').textContent = plan.title;
  $('planGoal').textContent = plan.goal;
  for (const [id, all] of [['planIn', plan.included], ['planOut', plan.notIncluded]]) {
    $(id).parentNode.hidden = !all.length;
    $(id).replaceChildren(...all.map(textContent => el('li', { textContent })));
  }
  $('planFit').hidden = !plan.parts.length;
  $('planParts').replaceChildren(...plan.parts.map(p => el('div', {}, el('b', { textContent: p.name }), p.note && el('small', { textContent: p.note }))));
  $('planSteps').replaceChildren(...plan.steps.map((s, n) => {
    const words = { done: 'Done', doing: 'Working on it' }[s.status];
    const mark = el('span', { className: 'mark', textContent: s.status === 'done' ? '✓' : n + 1 });
    mark.setAttribute('aria-hidden', 'true');
    return el('li', { className: s.status }, mark, el('div', {}, el('b', { textContent: s.title }), words && el('em', { textContent: words }),
      s.detail && el('small', { textContent: s.detail }), s.checked && el('small', { className: 'checked', textContent: `Checked: ${s.checked}` })));
  }));
  if (other) $('planView').scrollTop = 0;
  drawPlanButton();
}

function drawPlanButton() {
  const item = artifactData?.find(a => a.id === artifactId);
  if (item?.kind !== 'plan') return;
  const { done, total } = item.progress, latest = artifactVersion === item.version;
  const working = Boolean(chat.busy || chat.sending);
  const state = !latest ? 'An earlier version' : done === total ? 'Finished' : done ? `${done} of ${total} steps done` : working && !chat.plan ? 'Building' : 'Proposed, nothing built yet';
  if ($('planState').textContent !== state) $('planState').textContent = state;
  for (const em of document.querySelectorAll('#planSteps .doing em')) em.textContent = working ? 'Working on it' : 'Started, not finished';
  $('planState').classList.toggle('good', latest && done === total);
  $('planBuild').hidden = !latest || done === total;
  $('planBuild').disabled = working;
  $('planBuild').textContent = working ? (chat.plan ? 'Planning…' : 'Building…') : done ? 'Continue building' : 'Start building';
}
$('planBuild').onclick = () => {
  const item = artifactData?.find(a => a.id === artifactId);
  if (item?.kind !== 'plan' || chat.busy || chat.sending) return;
  expandArtifact(false);
  setPlanFirst(false);
  sendText(`${item.progress.done ? 'Continue' : 'Start'} building the plan "${item.title}" (id ${item.id}). Read the plan first, then do the open steps in order. Mark each step when you start it, and again after you tested it.`);
  drawPlanButton();
};

// Used by the Open button on a step in the chat.
async function openArtifact(id, version) {
  await refreshArtifacts();
  if (!artifactData?.some(a => a.id === id)) return showError('That artifact is no longer saved.');
  showArtifact(id, version);
  selectTab('tabArtifacts');
}

$('artifactList').onchange = e => showArtifact(e.target.value);
$('artifactVersion').onchange = e => showArtifact(artifactId, Number(e.target.value));
$('artifactReload').onclick = () => showArtifact(artifactId, artifactVersion);

// "Ask AI" on the board sends its words here. Only the board viewer itself may do this.
window.addEventListener('message', event => {
  if (event.source !== $('artifactFrame').contentWindow || event.origin !== 'http://127.0.0.1:5162') return;
  if (typeof event.data?.playing === 'boolean') return showPlay(event.data.playing);
  const ask = event.data?.ask;
  if (typeof ask !== 'string' || !ask.trim()) return;
  expandArtifact(false);
  const draft = $('prompt').value.trim();
  $('prompt').value = draft ? `${draft}\n\n${ask.slice(0, 4000)}` : ask.slice(0, 4000);
  $('prompt').dispatchEvent(new Event('input'));
  if (draft || chat.sending) $('prompt').focus();
  else send();
});
// Play fills the whole window, and Exit puts back what was there before.
let wideBefore = null;
function showPlay(on) {
  const pane = $('paneArtifacts');
  if (on === pane.classList.contains('playing')) return;
  if (on) wideBefore = pane.classList.contains('expanded');
  pane.classList.toggle('playing', on);
  expandArtifact(on || wideBefore);
}
function expandArtifact(on) {
  $('paneArtifacts').classList.toggle('expanded', on);
  $('artifactExpand').textContent = on ? 'Shrink' : 'Expand';
}
$('artifactExpand').onclick = () => expandArtifact(!$('paneArtifacts').classList.contains('expanded'));
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if ($('paneArtifacts').classList.contains('playing')) $('artifactFrame').contentWindow?.postMessage({ exitPlay: true }, 'http://127.0.0.1:5162');
  else expandArtifact(false);
});
$('artifactDownload').onclick = () => {
  const a = el('a', { href: `/api/artifacts/${artifactId}/${artifactVersion}`, download: '' });
  a.click();
};

// Always the version that is being shown.
$('artifactPdf').onclick = async () => {
  const button = $('artifactPdf'), words = button.textContent;
  button.disabled = true;
  button.textContent = 'Making the PDF…';
  try {
    const res = await fetch(`/api/artifacts/${artifactId}/${artifactVersion}/pdf`);
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Try again.');
    const name = decodeURIComponent(/filename\*=UTF-8''(\S+)/.exec(res.headers.get('content-disposition'))?.[1] || 'Artifact.pdf');
    const href = URL.createObjectURL(await res.blob());
    el('a', { href, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(href), 60000);
  } catch (error) { showError(`The PDF was not made. ${error.message}`); }
  button.disabled = false;
  button.textContent = words;
};

$('artifactDownload3d').onclick = () => {
  const a = el('a', { href: `/api/artifacts/${artifactId}/${artifactVersion}/3d`, download: '' });
  a.click();
};

/* Running apps. Their own tab shows them: see browser-view.js */

const showApp = url => appView.open(url);

// Each chat shows only the apps its own AI started or opened. Its steps say which ports those are.
const LOCAL = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d{2,5})/gi;
const IN_CODE = /(?:\blisten\(\s*|\bport\w*["']?\s*(?:=|:|\|\||\?\?)[^\n;]{0,60}?)(\d{4,5})\b/gi;
const IN_COMMAND = /(?:--port[ =]|\s-p\s+|\bPORT\s*=\s*['"]?|http\.server\s+|:)(\d{4,5})\b/gi;
const STARTS = /\b(?:Start-Process|node|npm|npx|pnpm|yarn|bun|deno|python|py|dotnet|php)\b/i;
const portsIn = (text, pattern) => [...String(text || '').matchAll(pattern)].map(m => Number(m[1]));
const partPorts = new WeakMap(); // a finished step never changes, so it is read once
function portsOfPart(part) {
  if (part.type === 'text') return portsIn(part.text, LOCAL);
  if (part.type !== 'tool') return [];
  const known = partPorts.get(part);
  if (known) return known;
  const input = part.state.input || {};
  let found = [];
  if (/^browser_/.test(part.tool)) found = portsIn(input.url, LOCAL);
  else if (part.tool === 'bash' && STARTS.test(input.command || '')) found = [...portsIn(input.command, IN_COMMAND), ...portsIn(part.state.output, LOCAL)];
  else if (part.tool === 'write') found = portsIn(input.content, IN_CODE);
  else if (part.tool === 'edit') found = portsIn(input.newString, IN_CODE);
  else if (part.tool === 'apply_patch') found = portsIn(input.patchText, IN_CODE);
  if (part.state.status === 'completed') partPorts.set(part, found);
  return found;
}
function portsOfChat() {
  const ports = new Set();
  for (const m of chat.messages.values()) {
    if (m.info.role === 'assistant') for (const { data } of m.parts.values()) for (const p of portsOfPart(data)) ports.add(p);
  }
  return ports;
}

let appsOf = null; // the chat whose apps were already added, or null after another chat was opened
let drawnApps = '';
async function refreshApps() {
  const turn = switching;
  let ports, names, helpers;
  try { ({ ports, names, helpers = [] } = await (await fetch(`/api/running?names=${[...new Set([...appView.ports(), ...portsOfChat()])].join()}`)).json()); } catch { return; }
  if (!Array.isArray(ports) || turn !== switching) return;
  const stopped = (knownApps || []).filter(p => !ports.includes(p));
  knownApps = ports;
  const list = JSON.stringify([ports, names, helpers]);
  if (list !== drawnApps) {
    drawnApps = list;
    $('apps').replaceChildren(
      el('option', { value: '', textContent: 'Other running apps' }),
      ...ports.map(p => el('option', { value: `http://localhost:${p}`, textContent: names[p] ? `${names[p]} (${p})` : `Port ${p}${helpers.includes(p) ? ' (no page)' : ''}` })));
  }
  appView.named(names);
  if (stopped.length) appView.stopped(stopped);
  if (!chatReady) return;
  const mine = portsOfChat(), open = appView.ports();
  // A helper program has no page to show. The user can still open it from the list of other apps, for example to stop it.
  const fresh = ports.filter(p => mine.has(p) && !helpers.includes(p) && !open.includes(p) && !appView.wasClosed(p));
  const first = appsOf !== chat.id; // the chat was just opened, so do not pull the user to its apps
  appsOf = chat.id;
  if (!fresh.length) return;
  for (const p of fresh) appView.add(`http://localhost:${p}`);
  if (!first) return showApp(`http://localhost:${fresh[fresh.length - 1]}`);
  const browserIsEmpty = appView.empty();
  appView.bring(fresh[fresh.length - 1]);
  if (browserIsEmpty) selectTab('tabApp'); // the app is more useful than an empty browser
  appView.redraw();
}

/* Column widths */

for (const divider of document.querySelectorAll('.divider')) {
  const pane = $(divider.dataset.for);
  const key = `width-${pane.id}`;
  const min = pane.id === 'chat' ? 320 : 150;
  const resize = px => {
    const others = innerWidth - $('sessions').offsetWidth - ($('browser').offsetWidth ? $('chat').offsetWidth : 320); // the start screen fills the rest
    const max = pane.offsetWidth + others - 250;
    pane.style.width = localStorage[key] = `${Math.round(Math.max(min, Math.min(px, max)))}px`;
  };
  if (localStorage[key]) pane.style.width = `${Math.max(min, parseInt(localStorage[key], 10))}px`;
  divider.onpointerdown = e => {
    divider.setPointerCapture(e.pointerId);
    document.body.classList.add('dragging');
    divider.onpointermove = m => resize(m.clientX - pane.getBoundingClientRect().left);
  };
  divider.onpointerup = divider.onpointercancel = () => {
    document.body.classList.remove('dragging');
    divider.onpointermove = null;
  };
  divider.onkeydown = e => {
    if (e.key === 'ArrowLeft') resize(pane.offsetWidth - 20);
    if (e.key === 'ArrowRight') resize(pane.offsetWidth + 20);
  };
}

selectTab('tabBrowser');
$('rightShow').onclick = () => { selectTab('tabBrowser'); $('tabBrowser').focus(); };
window.addEventListener('focus', loadInstalled);

// Starts when every script of the page is ready.
document.addEventListener('DOMContentLoaded', async () => {
  const folders = await refreshSessions() || [];
  const saved = localStorage.session;
  const home = folders.find(f => f.sessions.some(s => s.id === saved || s.helper?.id === saved));
  if (home) await openSession(home.dir, saved);
  else if (folders.length) newSession((folders.find(f => f.dir === localStorage.folder) || folders[0]).dir);
  await refreshApps();
  await refreshArtifacts();
  setInterval(refreshArtifacts, 2000);
  setInterval(refreshSessions, 4000);
  setInterval(refreshApps, 3000);
});
