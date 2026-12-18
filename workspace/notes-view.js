// Project notes on the page: the line in a new chat, and the window to read, change or switch them off.
// notes-store.js on the server keeps them.
'use strict';

const getNotes = async dir => {
  const res = await fetch(`/api/notes?dir=${encodeURIComponent(dir)}`), data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
};

// In an empty new chat: says that the AI will know them.
async function drawNotesLine() {
  const { dir } = chat;
  let notes;
  try { notes = await getNotes(dir); } catch { return; }
  const start = $('messages').querySelector('.welcome.start');
  if (chat.dir !== dir || chat.id || !start) return;
  start.querySelector('.notesLine')?.remove();
  if (!notes.text) return;
  start.append(el('p', { className: 'notesLine' }, notes.off ? 'Project notes are off. ' : `This chat knows your project notes, saved ${timeAgo(notes.at)}. `,
    el('button', { type: 'button', className: 'showThinking', textContent: 'Read them', onclick: openNotes })));
}

async function openNotes() {
  const { dir } = chat;
  let notes;
  try { notes = await getNotes(dir); } catch (error) { return showError(error.message); }
  const problem = el('p', { className: 'error', role: 'alert', hidden: true });
  const box = el('textarea', { value: notes.text, spellcheck: false, placeholder: 'No notes yet. Type /notes in a chat, or write them yourself.' });
  box.setAttribute('aria-label', 'Project notes');
  const on = el('input', { type: 'checkbox', checked: !notes.off });
  const dialog = el('dialog', { id: 'notes' });
  dialog.setAttribute('aria-labelledby', 'notesTitle');
  const shut = () => { dialog.close(); dialog.remove(); };
  const save = mini('Save', async () => {
    save.disabled = true;
    try {
      await postJson('/api/notes', { dir, text: box.value, off: !on.checked });
      shut();
      drawNotesLine();
    } catch (error) { save.disabled = false; problem.textContent = error.message; problem.hidden = false; }
  }, true);
  const older = notes.before && mini('Show the version before', () => { box.value = notes.before.text; older.remove(); });
  const close = el('button', { type: 'button', className: 'close', textContent: '×', onclick: shut });
  close.setAttribute('aria-label', 'Close');
  const by = { summary: 'written by the AI when a chat was full', helper: 'written by the AI with /notes', user: 'changed by you' }[notes.by];
  dialog.append(el('div', { className: 'head' }, el('h2', { id: 'notesTitle', textContent: 'Project notes' }), close),
    el('p', { className: 'meta', textContent: `New chats in ${dir} read this first.${notes.text ? ` Saved ${timeAgo(notes.at)}, ${by}.` : ''}` }), box,
    el('label', {}, on, 'Write and use notes in this folder'), problem, el('div', { className: 'acts' }, save, older || ''));
  dialog.onclose = () => dialog.remove(); // also after Esc
  document.querySelector('#notes')?.remove();
  document.body.append(dialog);
  dialog.showModal();
}
$('saveNotes').onclick = () => startHelper('notes');
