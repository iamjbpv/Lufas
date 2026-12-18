// Undo and Redo under the answers. Lufas keeps the files as they were before the AI changed them (undo-store.js on
// the server). Only the user undoes: when they write "undo that", the AI points to the button and Lufas shows it.
'use strict';

const UNDO_WORDS = /\b(?:undo|revert|go back|reverse|(?:take|put|change|set) (?:it|that|this|them|everything) back)\b/i;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const fileName = file => file.split(/[\\/]/).slice(-2).join('/');
const nameList = (files, most = 10) => `${files.slice(0, most).map(fileName).join(', ')}${files.length > most ? `, and ${files.length - most} more` : ''}`;
const textOfMessage = m => [...m.parts.values()].map(e => e.data).filter(p => p.type === 'text' && !p.synthetic).map(p => p.text).join('\n').trim();

// What can be undone in the open chat: { turns: message id -> files, redo }.
async function loadUndo() {
  const { id, dir } = chat;
  if (!id || chat.helper) { chat.undo = null; return; }
  try {
    const res = await fetch(`/api/undo?dir=${encodeURIComponent(dir)}&chat=${id}`);
    const data = await res.json();
    if (chat.id !== id || !res.ok) return;
    chat.undo = { turns: new Map(data.turns.map(t => [t.turn, t.files])), redo: data.redo };
  } catch { return; }
  drawMeta();
}

// From drawMeta, under the last reply of each finished turn.
function drawUndo(t, last, n, turns) {
  if (!chat.undo || chat.reverted || chat.busy || chat.sending) return;
  const files = chat.undo.turns.get(t.asked.info.id);
  const add = (asked, count, words, primary) => {
    const button = el('button', { type: 'button', className: primary ? 'showThinking undoNow' : 'showThinking', textContent: words || `Undo (${plural(count, 'file')})`,
      title: 'Put the files back as they were before this message', onclick: () => askUndo(asked, last) });
    last.metaNode.append(' · ', button);
  };
  if (files) add(t.asked, files);
  // "Undo that": the button for the answer before, right here.
  if (n !== turns.length - 1 || files || !UNDO_WORDS.test(textOfMessage(t.asked))) return;
  const before = turns.slice(0, n).reverse().find(b => chat.undo.turns.has(b.asked.info.id));
  if (before) add(before.asked, 0, `Undo the changes of “${textOfMessage(before.asked).slice(0, 40)}${textOfMessage(before.asked).length > 40 ? '…' : ''}”`, true);
}

// Shows what Undo would do, and does it after the user agrees.
async function askUndo(asked, last) {
  const { id, dir } = chat, from = asked.info.id;
  document.querySelector('.undoAsk')?.remove();
  let plan;
  try { plan = await postJson('/api/undo', { dir, chat: id, from }); } catch (error) { return showError(error.message); }
  if (chat.id !== id) return;
  const later = [...chat.messages.values()].some(m => m.info.role === 'user' && m.info.id > from && textOfMessage(m));
  const lines = [
    plan.back.length ? `Undo puts ${plural(plan.back.length, 'file')} back as ${plan.back.length === 1 ? 'it was' : 'they were'} before this message: ${nameList(plan.back)}.` : 'Nothing to undo: the files are already as they were before this message.',
    plan.changed.length ? `Left alone, because they changed after the AI's answer, perhaps by you: ${nameList(plan.changed)}.` : '',
    plan.big.length ? `Too large to keep, so not undone: ${nameList(plan.big)}.` : '',
    plan.back.length ? `This message${later ? ' and the ones after it are' : ' is'} folded away, so the AI forgets ${later ? 'those changes' : 'that change'} too. Changes that commands made, such as installed programs, are not undone.` : '',
  ].filter(Boolean);
  const box = el('div', { className: 'undoAsk' }, ...lines.map(text => el('p', { className: 'meta', textContent: text })));
  const cancel = el('button', { type: 'button', textContent: plan.back.length ? 'Cancel' : 'Close', onclick: () => box.remove() });
  const go = plan.back.length && el('button', { type: 'button', className: 'primary', textContent: 'Undo these changes', onclick: async () => {
    go.disabled = cancel.disabled = true;
    try {
      const done = await postJson('/api/undo', { dir, chat: id, from, go: true });
      box.remove();
      if (chat.id !== id) return;
      chat.reverted = from;
      if (!$('prompt').value.trim()) { $('prompt').value = textOfMessage(asked); fitPrompt(); }
      if (done.changed.length) showError(`Left alone, because they changed after the AI's answer: ${nameList(done.changed)}.`);
      await loadUndo();
      drawAll();
    } catch (error) { go.disabled = cancel.disabled = false; showError(error.message); }
  } });
  box.append(el('div', { className: 'acts' }, go || '', cancel));
  keepBottom(() => last.node.append(box));
}

// After an undo: the undone messages are hidden, and a line with Redo stays until the next message.
function drawReverted() {
  for (const m of chat.messages.values()) m.node.hidden = Boolean(chat.reverted) && m.info.id >= chat.reverted;
  const shown = $('messages').querySelector('.undone');
  if (!chat.reverted) return shown?.remove();
  const count = chat.undo?.redo?.files;
  const text = `Undone${count ? `: ${plural(count, 'file')} ${count === 1 ? 'is' : 'are'} back as before` : ''}. Your message is in the box below, so you can change it and send it again.`;
  if (shown?.dataset.text === text) return $('messages').append(shown);
  const redo = el('button', { type: 'button', textContent: 'Redo', onclick: async () => {
    redo.disabled = true;
    const { id, dir } = chat;
    try {
      const done = await postJson('/api/redo', { dir, chat: id });
      if (chat.id !== id) return;
      chat.reverted = '';
      if (done.changed.length) showError(`Left as they are, because they changed after the undo: ${nameList(done.changed)}.`);
      await loadUndo();
      drawAll();
    } catch (error) { redo.disabled = false; showError(error.message); }
  } });
  const line = el('div', { className: 'undone' }, el('p', { className: 'meta', textContent: text }), el('div', { className: 'acts' }, redo));
  line.dataset.text = text;
  shown?.remove();
  keepBottom(() => $('messages').append(line));
}
