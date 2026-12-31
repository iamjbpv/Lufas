// References: how a character, a place or a style looks, and how a beat sounds. The user picks them in the cards for
// videos and songs, and Lufas adds their words to the description, so a next scene keeps the same look.
// The picture of a reference is for the user. The AI only gets the words.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const artifacts = require('./artifacts.js');

const DIR = process.env.REFERENCES_DIR || path.join(process.env.LUFAS_DATA || path.dirname(__dirname), 'references');
const FILE = path.join(DIR, 'references.json');
const TYPES = ['character', 'place', 'style', 'beat'];
const SPEEDS = ['slow', 'medium', 'fast'], MOODS = ['bright', 'serious'];
const MOST = 200, MOST_USED = 8, MAX_PICTURE = 400 * 1024;

const tidy = (text, most) => String(text || '').trim().replace(/\s+/g, ' ').slice(0, most);

function read() {
  let text;
  try { text = fs.readFileSync(FILE, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw new Error('Your references could not be read. Try again.');
  }
  const all = JSON.parse(text);
  if (!Array.isArray(all)) throw new Error('The file with your references is damaged.');
  return all;
}
function write(all) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(`${FILE}.new`, JSON.stringify(all, null, 2));
  fs.renameSync(`${FILE}.new`, FILE);
}
const pictureFile = id => { const file = path.join(DIR, `${id}.jpg`); return /^[0-9a-f]{8}$/.test(id) && fs.existsSync(file) ? file : ''; };
const list = () => read().map(ref => ({ ...ref, picture: Boolean(pictureFile(ref.id)) }));

// picture: a new one as data:image/jpeg, '' to take it away, or nothing to leave it as it is.
function save({ id, type, name, text, speed, mood, picture } = {}) {
  const all = read(), old = id ? all.find(ref => ref.id === id) : null;
  if (id && !old) throw new Error('This reference is no longer saved.');
  if (!TYPES.includes(type)) throw new Error('Choose what this reference is.');
  name = tidy(name, 40);
  text = tidy(text, 5000);
  if (!name) throw new Error('Give the reference a name.');
  if (!text) throw new Error(type === 'beat' ? 'Describe how it sounds.' : 'Describe how it looks.');
  if (text.length > 1000) throw new Error('Keep the description under 1000 characters. Only say what must stay the same.');
  if (all.some(ref => ref !== old && ref.name.toLowerCase() === name.toLowerCase())) throw new Error('You already have a reference with this name.');
  if (!old && all.length >= MOST) throw new Error(`You can save at most ${MOST} references.`);
  let bytes = null;
  if (picture) {
    bytes = Buffer.from(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(picture)?.[1] || '', 'base64');
    if (bytes.length < 100 || bytes.length > MAX_PICTURE || bytes.readUInt16BE(0) !== 0xffd8) throw new Error('This picture could not be saved.');
  }
  const ref = { id: old?.id || crypto.randomBytes(4).toString('hex'), type, name, text, updated: Date.now(),
    ...(type === 'beat' && { speed: SPEEDS.includes(speed) ? speed : 'medium', mood: MOODS.includes(mood) ? mood : 'bright' }) };
  fs.mkdirSync(DIR, { recursive: true });
  if (bytes) fs.writeFileSync(path.join(DIR, `${ref.id}.jpg`), bytes);
  else if (picture === '' && old) fs.rmSync(path.join(DIR, `${ref.id}.jpg`), { force: true });
  write(old ? all.map(r => (r === old ? ref : r)) : [ref, ...all]);
  return ref.id;
}
function remove({ id } = {}) {
  const all = read();
  if (!all.some(ref => ref.id === id)) return;
  write(all.filter(ref => ref.id !== id));
  fs.rmSync(path.join(DIR, `${id}.jpg`), { force: true });
}

/* Using them */

// The chosen ones as they are now. The video or song remembers these words, also when the reference changes later.
function use(ids) {
  if (ids === undefined || ids === null) return [];
  if (!Array.isArray(ids)) throw new Error('Choose the references again.');
  if (ids.length > MOST_USED) throw new Error(`Use at most ${MOST_USED} references at once.`);
  const all = ids.length ? read() : [];
  return [...new Set(ids)].map(id => {
    const ref = all.find(r => r.id === id);
    if (!ref) throw new Error('One of the references is no longer saved. Choose them again.');
    return { id: ref.id, type: ref.type, name: ref.name, text: ref.text };
  });
}
const SAY = { character: ref => `${ref.name} always looks like this: ${ref.text}`, place: ref => `The place, ${ref.name}: ${ref.text}`, style: ref => `The style of the pictures: ${ref.text}` };
const looks = refs => refs.filter(ref => SAY[ref.type]).map(ref => SAY[ref.type](ref).replace(/[^.!?]$/, '$&.')).join(' ');
const beats = refs => refs.filter(ref => ref.type === 'beat').map(ref => ref.text.replace(/\.$/, '')).join(', ');
// Puts the looks before the description. One that is already in the form of the video AI gets them inside its first part.
function addTo(prompt, refs) {
  const words = looks(refs), start = /integrated_multimodal_description:\s*(?:\[Shot 1\]\s*)?/i.exec(prompt);
  if (!words) return prompt;
  const at = start ? start.index + start[0].length : 0;
  return `${prompt.slice(0, at)}${words} ${prompt.slice(at)}`;
}

/* What the user asked for */

const plain = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
// Older videos and songs only have the words on their page. Those say old: true.
function asked(id) {
  const meta = artifacts.readMeta(id), kind = !meta || meta.kind ? '' : /^(Video|Song): /.exec(meta.title)?.[1];
  if (!kind || meta.made?.parts) return null;
  if (meta.made?.asked) return meta.made.asked;
  const html = artifacts.readHtml(id, meta.version) || '';
  if (kind === 'Video') {
    const prompt = /<\/video><p>([\s\S]*?)<\/p>/.exec(html)?.[1];
    return prompt ? { prompt: plain(prompt), old: true } : null;
  }
  const [, style, lyrics] = /<\/audio><p>([\s\S]*?)<\/p>\s*<pre>([\s\S]*?)<\/pre>/.exec(html) || [];
  return style ? { style: plain(style), lyrics: plain(lyrics), old: true } : null;
}

module.exports = { list, save, remove, use, addTo, beats, asked, pictureFile };
