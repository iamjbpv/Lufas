// The left menu: new chat, search, library, pinned chats and hiding the column.
'use strict';

let sessionData = []; // the folders and chats last drawn

/* Pinned chats, remembered in this browser with their name, so old ones stay reachable */

const readPins = () => {
  try { const pins = JSON.parse(localStorage.pins); return Array.isArray(pins) ? pins : []; } catch { return []; }
};
const isPinned = id => readPins().some(p => p.id === id);

function togglePin(dir, session) {
  const pins = readPins();
  localStorage.pins = JSON.stringify(isPinned(session.id) ? pins.filter(p => p.id !== session.id) : [...pins, { id: session.id, dir, name: session.name }]);
  lastList = '';
  drawSessions(sessionData);
}

const PIN = 'M9.8 1.9 14.1 6.2 11.6 7.1 8.9 9.8 8.6 12.9 3.1 7.4 6.2 7.1 8.9 4.4ZM5.6 10.4 2 14';
function pinButton(dir, session) {
  const pinned = isPinned(session.id);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 16 16', width: 14, height: 14, fill: pinned ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': 1.3, 'stroke-linejoin': 'round' })) svg.setAttribute(k, v);
  shape.setAttribute('d', PIN);
  svg.append(shape);
  const label = pinned ? 'Unpin' : 'Pin';
  return el('button', { type: 'button', className: `pin${pinned ? ' on' : ''}`, title: label, ariaLabel: `${label} ${session.name}`, onclick: () => togglePin(dir, session) }, svg);
}

// The pinned group at the top of the list. Pinned chats are not repeated below.
function pinnedNodes(folders) {
  const pins = readPins().filter(p => folders.some(f => f.dir === p.dir));
  if (!pins.length) return [];
  return [el('div', { className: 'folder' }, el('h2', { textContent: 'Pinned' })), ...pins.map(p => {
    const now = folders.find(f => f.dir === p.dir).sessions.find(s => s.id === p.id);
    return sessionNode(p.dir, now || p);
  })];
}

/* Search and library: one window with a filter */

const finder = $('finder');
let finderItems = [];

function drawFinder() {
  const words = $('finderText').value.toLowerCase().split(/\s+/).filter(Boolean);
  const found = finderItems.filter(item => words.every(w => `${item.name} ${item.note}`.toLowerCase().includes(w)));
  $('finderList').replaceChildren(...(found.length
    ? found.slice(0, 100).map(item => el('button', { type: 'button', className: 'choice', onclick: () => { finder.close(); item.open(); } },
      el('span', { textContent: item.name }), el('small', { textContent: item.note })))
    : [el('p', { className: 'note', textContent: finderItems.length ? 'Nothing found. Try other words.' : finder.dataset.empty })]));
}

const chatItems = () => {
  const items = sessionData.flatMap(f => f.sessions.map(s => ({ name: s.name, note: `${folderName(f.dir)}, ${timeAgo(s.updated)}`, at: s.updated, id: s.id, open: () => openSession(f.dir, s.id) })));
  for (const p of readPins()) if (!items.some(i => i.id === p.id)) items.push({ name: p.name, note: `${folderName(p.dir)}, pinned`, at: 0, open: () => openSession(p.dir, p.id) });
  return items.sort((a, b) => b.at - a.at);
};
const KINDS = { board: 'Board', model: '3D model', plan: 'Plan', video: 'Video' };
const artifactItems = () => (artifactData || []).map(a => ({
  name: a.title, note: `${KINDS[a.kind] || (isMadeVideo(a) ? 'Video' : 'Page')}, version ${a.version}, ${timeAgo(a.updated)}`, open: () => openFromLibrary(a.id),
}));

async function openFinder(kind, words = '') {
  const library = kind === 'library';
  if (library) await refreshArtifacts();
  finderItems = library ? artifactItems() : chatItems();
  $('finderTitle').textContent = library ? 'Your library' : 'Search chats';
  $('finderText').placeholder = library ? 'Find an artifact' : 'Find a chat by its name';
  $('finderText').setAttribute('aria-label', $('finderText').placeholder);
  finder.dataset.empty = library ? 'Nothing here yet. Plans, designs, games and 3D models the AI makes are kept here.' : 'No chats yet.';
  $('finderText').value = words;
  drawFinder();
  finder.showModal();
  $('finderText').focus();
}
$('finderText').oninput = drawFinder;
$('finderText').onkeydown = event => {
  if (event.key === 'Enter') { event.preventDefault(); $('finderList').querySelector('button')?.click(); }
  if (event.key === 'ArrowDown') { event.preventDefault(); $('finderList').querySelector('button')?.focus(); }
};
$('finderList').onkeydown = event => {
  const step = { ArrowDown: 'nextElementSibling', ArrowUp: 'previousElementSibling' }[event.key];
  if (!step) return;
  event.preventDefault();
  (document.activeElement[step] || $('finderText')).focus();
};
$('finderClose').onclick = () => finder.close();

$('navNew').onclick = () => newSession(chat.dir);
$('navSearch').onclick = () => openFinder('chats');
$('navLibrary').onclick = () => openFinder('library');
document.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'k' || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  openFinder('chats');
});

/* Dark, light, or the same as Windows. style.css has both sets of colours. */

function setMode(mode) {
  document.documentElement.dataset.mode = localStorage.mode = mode;
  for (const b of document.querySelectorAll('#mode button')) b.setAttribute('aria-pressed', b.dataset.mode === mode);
  const open = $('artifactFrame').getAttribute('src') || '';
  if (/\/(?:view|page)\//.test(open)) $('artifactFrame').contentWindow.location.replace(`${open.split('#')[0]}#${mode}`); // the canvas stays where it is
}
for (const b of document.querySelectorAll('#mode button')) b.onclick = () => setMode(b.dataset.mode);
setMode(['dark', 'light', 'auto'].includes(localStorage.mode) ? localStorage.mode : 'dark');

/* A new version of Lufas, only in its own window. desktop/update.js downloads it. */

function showNewVersion(version) {
  if (!version) return;
  $('newVersionName').textContent = `Lufas ${version} is ready`;
  $('newVersion').hidden = false;
}
window.lufasWindow?.onNewVersion?.(showNewVersion);
window.lufasWindow?.newVersion?.().then(showNewVersion, () => {}); // it was ready before this page loaded
$('newVersionGo').onclick = () => window.lufasWindow.installUpdate();

/* Hiding the column */

function showSidebar(on) {
  localStorage.sidebar = on ? 'on' : 'off';
  $('sessions').hidden = !on;
  document.querySelector('.divider[data-for="sessions"]').hidden = !on;
  $('sidebarShow').hidden = on;
}
$('sidebarHide').onclick = () => { showSidebar(false); $('sidebarShow').focus(); };
$('sidebarShow').onclick = () => { showSidebar(true); $('sidebarHide').focus(); };
showSidebar(localStorage.sidebar !== 'off');
