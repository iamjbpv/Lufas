// The + menu, attached files, the folder menu and the folder picker.
'use strict';

const TEXT_LIMIT = 60 * 1024; // larger files are saved in the project, so they do not fill the chat memory

async function postJson(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'That did not work. Try again.');
  return data;
}

/* Menus */

function closeMenus(focus) {
  for (const button of document.querySelectorAll('[data-menu][aria-expanded="true"]')) {
    button.setAttribute('aria-expanded', 'false');
    $(button.dataset.menu).hidden = true;
    if (focus) button.focus();
  }
}

for (const button of document.querySelectorAll('[data-menu]')) {
  const menu = $(button.dataset.menu);
  button.onclick = () => {
    const open = menu.hidden;
    closeMenus();
    if (!open) return;
    if (menu.id === 'folderMenu') drawFolderMenu();
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    menu.querySelector('button')?.focus();
  };
  menu.onkeydown = event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const all = [...menu.querySelectorAll('button')];
    all[(all.indexOf(document.activeElement) + (event.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus();
  };
}
document.addEventListener('pointerdown', event => { if (!event.target.closest('.menuBox')) closeMenus(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeMenus(true); });
window.addEventListener('blur', () => closeMenus());

$('addFiles').onclick = () => { closeMenus(); $('file').click(); };
$('addFolder').onclick = () => { closeMenus(); pickFolder(); };

/* Attached files */

const isPicture = file => /^image\/(png|jpe?g|webp|gif|bmp|avif)$/.test(file.type);

async function addFiles(files) {
  showError('');
  await addPictures(files.filter(isPicture));
  for (const file of files.filter(f => !isPicture(f))) {
    if (file.size > 200 * 1024 * 1024) { showError(`${file.name} is larger than 200 MB.`); continue; }
    const item = { name: file.name, size: file.size, file };
    try {
      const used = chat.files.reduce((sum, f) => sum + (f.text === undefined ? 0 : f.size), 0);
      if (used + file.size <= TEXT_LIMIT) {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
        if (!text.includes('\0')) item.text = text;
      } else await file.slice(0, 1).arrayBuffer(); // fails here, not later, when it cannot be read
    } catch (error) {
      if (!(error instanceof TypeError)) { showError(`${file.name} could not be opened.`); continue; }
    }
    chat.files.push(item);
  }
  drawPictures();
}

const fileSize = n => n < 1024 ? `${n} bytes` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`;
const fileChip = (name, note, ...more) => el('div', { className: 'fileChip', title: name }, el('b', { textContent: name }), el('small', { textContent: note }), ...more);

function fileNodes() {
  return chat.files.map((f, n) => {
    const remove = el('button', { type: 'button', textContent: '×', ariaLabel: `Remove ${f.name}`, onclick: () => { chat.files.splice(n, 1); drawPictures(); } });
    if (isVideo(f.name)) return videoChip({ name: f.name, file: f.file, size: f.size }, remove);
    return fileChip(f.name, f.text === undefined ? `${fileSize(f.size)}, copied to the project when sent` : fileSize(f.size), remove);
  });
}

const fullPath = (dir, saved) => `${dir}/${saved}`.replace(/\\/g, '/');
async function saveFile(dir, name, body) {
  const res = await fetch(`/api/attach?${new URLSearchParams({ directory: dir, name })}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${name}: ${data.error || 'could not be saved.'}`);
  return data.file;
}

// The AI sees an attached picture in the message. To use it in a page it also needs the file.
async function pictureFiles(pictures, dir) {
  const parts = [];
  for (const p of pictures) {
    if (!p.file) continue;
    if (p.savedIn !== dir) {
      try { Object.assign(p, { saved: await saveFile(dir, p.fileName, p.file), savedIn: dir }); } catch { continue; } // it still goes along in the message
    }
    parts.push({ type: 'text', synthetic: true, text: `The attached picture ${JSON.stringify(p.name)} is saved as ${JSON.stringify(fullPath(dir, p.saved))}. To show it in a page, write exactly that path.` });
  }
  return parts;
}

// Small text files go along in the message. Others are saved in the project for the AI to open.
async function fileParts(files, dir) {
  const parts = [];
  for (const f of files) {
    if (f.text !== undefined) {
      const bytes = new TextEncoder().encode(f.text);
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      parts.push({ type: 'file', mime: 'text/plain', filename: f.name, url: `data:text/plain;base64,${btoa(binary)}` });
      continue;
    }
    if (f.savedIn !== dir) {
      Object.assign(f, { saved: await saveFile(dir, f.name, f.file), savedIn: dir });
    }
    if (isVideo(f.saved)) rememberShot(f.file, fullPath(dir, f.saved));
    parts.push({ type: 'text', synthetic: true, text: `The user attached a file. It is saved as ${JSON.stringify(fullPath(dir, f.saved))}.${/\.(?:mp4|webm|mov|m4v|mp3|wav|ogg|m4a|jpe?g|png|webp|gif)$/i.test(f.saved) ? ' To show or play it in a page, write exactly that path.' : ''}${isVideo(f.saved) ? ' This is a video. You cannot see it yourself. When the user wants to know what is in it, or wants a prompt or a remake of it, call task with subagent_type "video" first, and give it this path and the question.' : ''}` });
  }
  return parts;
}

// How a sent file looks in the chat.
function sentFile(part) {
  if (part.type === 'file' && !/^data:image\//.test(part.url)) return fileChip(part.filename || 'File', 'Attached');
  const saved = part.type === 'text' && part.synthetic && /^The user attached a file\. It is saved (?:in the project )?as ("(?:[^"\\]|\\.)*")\./.exec(part.text);
  if (!saved) return null;
  const file = JSON.parse(saved[1]);
  if (isVideo(file)) return videoChip({ name: file, note: 'Video, saved in the project' });
  return fileChip(file.split('/').pop(), `Saved in ${file.split('/').at(-2)}`);
}

/* The folder menu */

let allFolders = [];
// Two folders can have the same name, so then the folder above is shown too.
function folderName(dir) {
  const parts = dir.split('\\').filter(Boolean);
  const name = parts.pop() || dir;
  const same = allFolders.filter(f => f.split('\\').filter(Boolean).pop()?.toLowerCase() === name.toLowerCase());
  return same.length > 1 ? `${name} (in ${parts.pop()})` : name;
}

function setFolders(list) {
  allFolders = list;
  drawFolder();
}

function drawFolder() {
  $('folderNow').textContent = chat.dir ? folderName(chat.dir) : 'Choose a folder';
  $('folderButton').title = chat.dir ? `The AI works in ${chat.dir}` : '';
}

function drawFolderMenu() {
  $('folderMenu').replaceChildren(
    el('p', { className: 'menuTitle', textContent: chat.id ? 'Start a new chat in' : 'Work in' }),
    ...allFolders.map(dir => {
      const open = el('button', { type: 'button', className: 'choice', onclick: () => { closeMenus(); if (dir !== chat.dir || chat.id) newSession(dir); } },
        el('span', { textContent: folderName(dir) }), el('small', { textContent: dir }));
      if (dir === chat.dir) open.setAttribute('aria-current', 'true');
      const remove = el('button', { type: 'button', className: 'remove', textContent: '×', title: 'Remove from the list. The files stay.', ariaLabel: `Remove ${folderName(dir)} from the list`, onclick: () => removeFolder(dir) });
      return el('div', { className: 'folderRow' }, open, allFolders.length > 1 ? remove : null);
    }),
    el('button', { type: 'button', className: 'choice more', textContent: 'Add folder…', onclick: () => { closeMenus(); pickFolder(); } }));
}

async function removeFolder(dir) {
  closeMenus(true);
  try {
    await postJson('/api/folders/remove', { folder: dir });
    setFolders(allFolders.filter(f => f !== dir));
    refreshSessions();
    if (dir === chat.dir) newSession(allFolders[0]);
  } catch (error) { showError(error.message); }
}

/* The folder picker */

const picker = $('picker');
let pickerAt = '';

function pickerError(text) {
  $('pickerError').textContent = text;
  $('pickerError').hidden = !text;
}

async function showFolder(dir) {
  pickerError('');
  let data;
  try { data = await postJson('/api/browse', { path: dir }); } catch (error) { return pickerError(error.message); }
  pickerAt = data.path;
  $('pickerPath').value = data.path;
  $('pickerUp').disabled = !data.parent;
  $('pickerUp').onclick = () => showFolder(data.parent);
  $('pickerPlaces').replaceChildren(...data.places.map(p => {
    const button = el('button', { type: 'button', textContent: p.name, title: p.path, onclick: () => showFolder(p.path) });
    if (p.path.toLowerCase() === data.path.toLowerCase()) button.setAttribute('aria-current', 'true');
    return button;
  }));
  const join = name => data.path.endsWith('\\') ? data.path + name : `${data.path}\\${name}`;
  $('pickerList').replaceChildren(...(data.folders.length
    ? data.folders.map(name => el('button', { type: 'button', textContent: name, onclick: () => showFolder(join(name)) }))
    : [el('p', { className: 'note', textContent: 'No folders inside. You can use this folder or make a new one.' })]));
  $('pickerList').scrollTop = 0;
}

function pickFolder() {
  $('pickerNew').hidden = true;
  picker.showModal();
  // Start beside the current project, where the next one often is.
  showFolder(chat.dir ? chat.dir.replace(/\\[^\\]+$/, '\\').replace(/(.:\\.+)\\$/, '$1') : '');
}

$('pickerGo').onsubmit = event => { event.preventDefault(); showFolder($('pickerPath').value); };
$('pickerCancel').onclick = () => picker.close();
$('pickerMake').onclick = () => { $('pickerNew').hidden = false; $('pickerName').value = ''; $('pickerName').focus(); };
$('pickerNew').onsubmit = async event => {
  event.preventDefault();
  try {
    const { folder } = await postJson('/api/folders/new', { parent: pickerAt, name: $('pickerName').value });
    $('pickerNew').hidden = true;
    await showFolder(folder);
  } catch (error) { pickerError(error.message); }
};
$('pickerUse').onclick = async () => {
  // A path that was typed but not opened yet counts too.
  const wanted = $('pickerPath').value.trim() || pickerAt;
  try {
    const { folder } = await postJson('/api/folders', { folder: wanted });
    picker.close();
    if (!allFolders.some(f => f.toLowerCase() === folder.toLowerCase())) setFolders([...allFolders, folder]);
    newSession(allFolders.find(f => f.toLowerCase() === folder.toLowerCase()));
    refreshSessions();
  } catch (error) { pickerError(error.message); }
};
