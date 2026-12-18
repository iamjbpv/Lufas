// Project notes: a short page for each folder with what was built, what was decided and what is still open. A new
// chat in that folder gets it from the notes.js plugin. The AI writes it in the summary of a full chat (also notes.js),
// or a helper does with /notes. The user can read, change and switch it off. They are kept outside the project.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = process.env.LUFAS_NOTES || path.join(process.env.XDG_DATA_HOME || path.join(__dirname, '..', '.opencode-home', 'data'), 'lufas-notes');
const MOST = 6000; // characters, about 1,500 tokens
const LEAST = 40; // shorter than this is no page of notes

const fileOf = dir => path.join(ROOT, `${crypto.createHash('sha256').update(path.resolve(dir).toLowerCase()).digest('hex').slice(0, 24)}.json`);
const cut = text => text.length <= MOST ? text : `${text.slice(0, text.lastIndexOf('\n', MOST) > MOST / 2 ? text.lastIndexOf('\n', MOST) : MOST).trimEnd()}\n(cut off)`;

// { text, at, by: 'summary' | 'helper' | 'user', off, before: { text, at } }
function get(dir) {
  try { return { text: '', at: 0, by: '', off: false, before: null, ...JSON.parse(fs.readFileSync(fileOf(dir), 'utf8')) }; } catch { return { text: '', at: 0, by: '', off: false, before: null }; }
}
function write(dir, value) {
  const file = fileOf(dir);
  fs.mkdirSync(ROOT, { recursive: true });
  fs.writeFileSync(`${file}.new`, JSON.stringify({ dir, ...value }));
  fs.renameSync(`${file}.new`, file);
  return get(dir);
}
// The version before stays, so one bad page never loses the good one.
function save(dir, text, by) {
  const old = get(dir), next = cut(String(text).replace(/\r\n/g, '\n').trim());
  if (next === old.text) return old;
  return write(dir, { text: next, at: Date.now(), by, off: old.off, before: old.text ? { text: old.text, at: old.at } : old.before });
}
const turn = (dir, off) => write(dir, { ...get(dir), off: Boolean(off) });

// The notes in what an AI wrote: everything under the heading "Project notes", or '' when there are none. A small AI
// sometimes forgets that heading. Then they start at "What it is", or with whole (a helper writes nothing else) at the
// first heading.
function notesIn(text, whole = false) {
  const last = [...text.matchAll(/^#{1,4}[ \t]*\**Project notes\**:?[ \t]*$/gim)].pop();
  const first = !last && (/^#{1,4}[ \t]*\**What it is\**:?[ \t]*$/im.exec(text) || (whole && /^#{1,4}[ \t]*\S/m.exec(text)));
  if (!last && !first) return '';
  const notes = text.slice(last ? last.index + last[0].length : first.index).replace(/<\/?[a-z_-]+>\s*$/i, '').trim();
  return notes.length < LEAST ? '' : notes;
}

const HOW = `Write the notes for someone who has not seen this chat, in the language of the user, in at most 40 short lines, under these headings. Leave out a heading that has nothing under it:
### What it is
### Built
With the full path of its folder or the title and id of the artifact, and how to start it.
### Decided
What the user chose or said no to, and their rules, such as "no dark colours". Only what the user said and what still counts in a new chat. Leave out what was meant for one moment, such as "do not change files yet" or "only answer".
### Does not work
What was tried and failed, with the real cause if it was found. Not a tool that was called in a wrong way and then worked.
### Still open
Rules for the notes:
- If there are earlier notes, write one new page: keep what is still true, also about other work in this folder, correct what changed, and drop what is done or no longer matters.
- Only facts from the chat. Write "not checked" behind what nobody tried. No guesses.
- No code, no steps you took, no passwords, keys or private data.`;

module.exports = { ROOT, get, save, turn, notesIn, HOW };
