// Undo: the files as they were before the AI changed them. opencode can undo by itself only in a git folder, and most
// projects of Lufas users are not one. The undo.js plugin calls keep() just before the AI writes, edits or downloads a
// file, and done() after it. server.js puts the files back when the user presses Undo, and again with Redo.
//
// For each chat: turns/<message id>.json, one for each message of the user, with { file: { before, after } }.
// before and after are a copy's name, or 'missing' when there was no file, or 'big' for a file too large to keep.
// The copies are in copies/, named by their content, so the same version is kept only once.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = process.env.LUFAS_UNDO || path.join(process.env.XDG_DATA_HOME || path.join(__dirname, '..', '.opencode-home', 'data'), 'lufas-undo');
const BIGGEST = 50 * 1024 * 1024; // larger files are not kept
const TURNS = 40; // the newest messages of a chat that can be undone

const chatDir = chat => path.join(ROOT, chat.replace(/[^\w-]/g, ''));
const turnFile = (chat, turn) => path.join(chatDir(chat), 'turns', `${turn.replace(/[^\w-]/g, '')}.json`);
const read = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const same = file => process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);

// The file as it is now: a copy's name, 'missing' or 'big'. With keep, the copy is saved.
function stateOf(chat, file, keep) {
  let bytes;
  try {
    if (!fs.statSync(file).isFile()) return 'missing';
    if (fs.statSync(file).size > BIGGEST) return 'big';
    bytes = fs.readFileSync(file);
  } catch { return 'missing'; }
  const name = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 24);
  if (keep) {
    const copy = path.join(chatDir(chat), 'copies', name);
    if (!fs.existsSync(copy)) { fs.mkdirSync(path.dirname(copy), { recursive: true }); fs.writeFileSync(copy, bytes); }
  }
  return name;
}

function save(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.new`, JSON.stringify(value));
  fs.renameSync(`${file}.new`, file);
}

// Just before the AI changes these files. Only the first version in a turn counts: that is the one to go back to.
function keep(chat, turn, files) {
  const at = turnFile(chat, turn), isNew = !fs.existsSync(at), record = read(at) || { at: Date.now(), files: {} };
  let fresh = false;
  for (const file of files) {
    const key = same(file);
    if (record.files[key]) continue;
    record.files[key] = { file: path.resolve(file), before: stateOf(chat, file, true) };
    fresh = true;
  }
  if (!fresh) return;
  save(at, record);
  if (isNew) tidy(chat);
}

// Just after: how the AI left them, so Undo can tell when someone changed a file since.
function done(chat, turn, files) {
  const at = turnFile(chat, turn), record = read(at);
  if (!record) return;
  for (const file of files) { const entry = record.files[same(file)]; if (entry) entry.after = stateOf(chat, file, false); }
  save(at, record);
}

// Only the newest turns stay, and the copies that they still need.
function tidy(chat) {
  const dir = path.join(chatDir(chat), 'turns');
  let names = [];
  try { names = fs.readdirSync(dir).filter(n => n.endsWith('.json')).sort(); } catch { return; }
  if (names.length <= TURNS) return;
  for (const name of names.slice(0, names.length - TURNS)) fs.rmSync(path.join(dir, name), { force: true });
  const needed = new Set();
  for (const name of names.slice(-TURNS)) for (const e of Object.values(read(path.join(dir, name))?.files || {})) needed.add(e.before);
  for (const e of read(path.join(chatDir(chat), 'redo.json'))?.files || []) needed.add(e.ai);
  try { for (const copy of fs.readdirSync(path.join(chatDir(chat), 'copies'))) if (!needed.has(copy)) fs.rmSync(path.join(chatDir(chat), 'copies', copy), { force: true }); } catch {}
}

// The turns that changed files, oldest first: [{ turn, files }].
function turns(chat) {
  const dir = path.join(chatDir(chat), 'turns');
  let names = [];
  try { names = fs.readdirSync(dir).filter(n => n.endsWith('.json')).sort(); } catch {}
  return names.map(name => ({ turn: name.slice(0, -5), files: Object.values(read(path.join(dir, name))?.files || {}) })).filter(t => t.files.length);
}

// What Undo from this turn on would do. Each file goes back to how it was before the first of these turns.
// back: files to put back. changed: changed since by someone else, so they are left alone. big: too large to keep.
function plan(chat, from) {
  const first = new Map(), last = new Map();
  for (const { turn, files } of turns(chat)) {
    if (turn < from) continue;
    for (const e of files) { const key = same(e.file); if (!first.has(key)) first.set(key, e); last.set(key, e); }
  }
  const result = { back: [], changed: [], big: [] };
  for (const [key, e] of first) {
    const now = stateOf(chat, e.file, false), left = last.get(key).after;
    if (now === e.before) continue; // it is already like before
    if (e.before === 'big' || now === 'big') result.big.push(e.file);
    else if (left && now !== left) result.changed.push(e.file);
    else result.back.push({ file: e.file, before: e.before, now });
  }
  return result;
}

// Writes a file as it was: a kept copy, or no file.
function putBack(chat, file, state) {
  if (state === 'missing') { fs.rmSync(file, { force: true }); return; }
  const bytes = fs.readFileSync(path.join(chatDir(chat), 'copies', state));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}

function undo(chat, from) {
  const { back, changed, big } = plan(chat, from), redo = [];
  for (const e of back) {
    const ai = stateOf(chat, e.file, true); // for Redo
    putBack(chat, e.file, e.before);
    redo.push({ file: e.file, ai, now: e.before });
  }
  save(path.join(chatDir(chat), 'redo.json'), { from, turns: turns(chat).map(t => t.turn).filter(t => t >= from), files: redo });
  return { back: back.map(e => e.file), changed, big };
}

// Puts the AI's versions back, except for files that someone changed since the undo.
function redo(chat) {
  const at = path.join(chatDir(chat), 'redo.json'), record = read(at);
  if (!record) return { back: [], changed: [] };
  const result = { back: [], changed: [] };
  for (const e of record.files) {
    if (stateOf(chat, e.file, false) !== e.now) { result.changed.push(e.file); continue; }
    putBack(chat, e.file, e.ai);
    result.back.push(e.file);
  }
  fs.rmSync(at, { force: true });
  return result;
}

const redoOf = chat => read(path.join(chatDir(chat), 'redo.json'));

// After a new message, the undone turns are gone from the chat for good. The new message may have its own changes.
function forget(chat) {
  const record = redoOf(chat);
  fs.rmSync(path.join(chatDir(chat), 'redo.json'), { force: true });
  for (const turn of record?.turns || []) fs.rmSync(turnFile(chat, turn), { force: true });
}

module.exports = { ROOT, keep, done, turns, plan, undo, redo, redoOf, forget };
