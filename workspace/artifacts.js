// Artifact storage, shared by server.js and artifact-tools.js.
// Each artifact is a folder: meta.json plus one file per version.
// A page has vN.html, and notes.json for what the user drew around it.
// A board (kind "board") has vN.json: a list of frames, notes, text and drawings.
// A plan (kind "plan") has vN.json: the goal, what is in and out, the parts and the steps.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = process.env.ARTIFACTS_DIR || path.join(path.dirname(__dirname), 'artifacts');
const MAX_SIZE = 2 * 1024 * 1024;
const VALID_ID = /^[a-z0-9][a-z0-9-]{0,60}$/;

const file = (id, name) => path.join(ROOT, id, name);

function readMeta(id) {
  if (typeof id !== 'string' || !VALID_ID.test(id)) return null;
  try { return JSON.parse(fs.readFileSync(file(id, 'meta.json'), 'utf8')); } catch { return null; }
}

function list() {
  let names = [];
  try { names = fs.readdirSync(ROOT); } catch {}
  // What was asked for can be long, so it is read apart (references.js).
  const brief = meta => (meta.made?.asked ? { ...meta, made: { ...meta.made, asked: undefined } } : meta);
  return names.map(readMeta).filter(Boolean).map(brief).sort((a, b) => b.updated - a.updated);
}

function readHtml(id, version) {
  const meta = readMeta(id);
  if (!meta || !Number.isInteger(version) || version < 1 || version > meta.version) return null;
  try { return fs.readFileSync(file(id, `v${version}.html`), 'utf8'); } catch { return null; }
}

// Artifacts cannot use the internet. Models often write the usual three.js web
// links from memory, so point those at the copy on this PC.
const THREE_TAG = '<script src="/lib/three.js"></script>';
function useLocalThree(html) {
  html = html
    .replace(/<script\b[^>]*type=["']importmap["'][^>]*>[\s\S]*?<\/script>\s*/gi, map => /three/i.test(map) ? '' : map)
    .replace(/<script\b[^>]*\bsrc=["']?(?:https?:)?\/\/[^"'\s>]*three[^>]*>\s*<\/script>\s*/gi, '')
    .replace(/\bimport\s*\*\s*as\s+(\w+)\s+from\s*["'][^"'\n]*three[^"'\n]*["'];?/g, (_, name) => name === 'THREE' ? '' : `const ${name} = THREE;`)
    .replace(/\bimport\s*\{([^}]*)\}\s*from\s*["'][^"'\n]*three[^"'\n]*["'];?/g, (_, names) => `const {${names.replace(/\s+as\s+/g, ': ')}} = THREE;`);
  if (html.includes('src="/lib/three.js"') || !/\bTHREE\b/.test(html)) return html;
  const at = html.search(/<script\b/i);
  return at < 0 ? html : `${html.slice(0, at)}${THREE_TAG}\n${html.slice(at)}`;
}

function writeVersion(meta, name, content) {
  fs.mkdirSync(path.join(ROOT, meta.id), { recursive: true });
  replaceFile(meta.id, name, content);
  // The details are written last, so a half-written version is never listed.
  replaceFile(meta.id, 'meta.json', JSON.stringify(meta, null, 2));
  return meta;
}
function replaceFile(id, name, content) {
  const temp = file(id, `${name}.tmp`);
  fs.writeFileSync(temp, content);
  fs.renameSync(temp, file(id, name));
}

/* Pictures */

// A page only holds the short name of a picture, such as picture:0123456789ab.jpg. The file is kept here,
// and goes into the page when it is shown. So the AI never reads or writes the picture's code.
const PICTURES = path.join(ROOT, '_pictures');
const PICTURE = /picture:([0-9a-f]{12}\.(?:jpg|png|webp|gif))/g;
const MAX_PICTURE = 4 * 1024 * 1024;
const MAX_PICTURES = 16 * 1024 * 1024; // in one page

function pictureType(bytes) {
  if (bytes.length < 12) return '';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg';
  if (bytes.readUInt32BE(0) === 0x89504e47) return 'png';
  if (bytes.toString('latin1', 0, 4) === 'GIF8') return 'gif';
  return bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : '';
}

function keepPicture(bytes, type) {
  const name = `${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 12)}.${type}`;
  fs.mkdirSync(PICTURES, { recursive: true });
  if (!fs.existsSync(path.join(PICTURES, name))) fs.writeFileSync(path.join(PICTURES, name), bytes);
  return `picture:${name}`;
}

// Picture code that is already in a page becomes a short name.
const shorten = html => html.replace(/data:image\/[\w.+-]+;base64,([A-Za-z0-9+/]{1000,}={0,2})/g, (all, code) => {
  const bytes = Buffer.from(code, 'base64'), type = pictureType(bytes);
  return type ? keepPicture(bytes, type) : all;
});

// Where a kept picture, video, sound or folder came from. The AI always sees that path and not the short name, so it
// finds its own text again, and files that were added to a folder later are taken with the next change.
const WHERE = path.join(ROOT, '_where');
function remember(name, from) {
  fs.mkdirSync(WHERE, { recursive: true });
  fs.writeFileSync(path.join(WHERE, `${name}.txt`), path.resolve(from).replace(/\\/g, '/'));
}
function cameFrom(name) {
  try { const from = fs.readFileSync(path.join(WHERE, `${name}.txt`), 'utf8'); return fs.existsSync(from) ? from : ''; } catch { return ''; }
}
function withPaths(html) {
  const folder = id => {
    const from = cameFrom(id);
    // When a file that the page uses is gone from the folder, the copy that was made earlier stays.
    return from && Object.keys(readFolder(id) || {}).every(name => !html.includes(path.basename(name)) || fs.existsSync(path.join(from, name))) ? from : `folder:${id}`;
  };
  return html
    // The address at which the browser shows a file.
    .replace(/(?<=["'`(])http:\/\/(?:127\.0\.0\.1|localhost):\d+\/media\/([0-9a-f]{12})(\.[a-z0-9]{3,4})?(?=[\/"'`)])/g, (all, id, ext) => ext ? `media:${id}${ext}` : `folder:${id}`)
    .replace(/(["'`]|\burl\(\s*)(?:picture|media):([0-9a-f]{12}\.[a-z0-9]{3,4})(?=["'`]|\s*\))/g, (all, before, name) => { const from = cameFrom(name); return from ? before + from : all; })
    .replace(/(?<=["'`(])folder:([0-9a-f]{12})(?=[\/"'`]|\$\{)/g, (all, id) => folder(id));
}

// Finds the file the AI probably means by a short or wrong path. The AI's tools run in the project's folder.
function likelyFile(name) {
  const parts = name.replace(/^file:\/+/i, '').replace(/^https?:\/\/[^/]*/i, '').replace(/[?#].*$/, '').split(/[\\/]+/).filter(part => part && !/^(?:\.\.?|[a-z]:)$/i.test(part));
  const home = process.cwd();
  let places = [home];
  try { places.push(...fs.readdirSync(path.join(home, 'apps'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(home, 'apps', d.name))); } catch {}
  for (let n = 0; n < parts.length; n++) {
    const found = places.map(place => path.join(place, ...parts.slice(n))).filter(file => fs.existsSync(file));
    if (found.length) return found.length === 1 ? found[0].replace(/\\/g, '/') : '';
  }
  return '';
}

// What can never show in an artifact: a picture, video or sound without its full path, and video code.
// Only with a slash or in src, so a name for a download, such as 'drawing.png', is left alone.
const STRING = String.raw`(["'` + '`' + String.raw`])((?:(?!\1)[^\n<>{}|*])*?[\\/](?:(?!\1)[^\n<>{}|*])*?\.(?:EXT)(?:[?#](?:(?!\1)[^\s])*)?)\1`;
const IN_SRC = String.raw`\b(?:src|poster)\s*=\s*(["'])((?:(?!\1)[^\n<>{}|*])+?\.(?:EXT)(?:[?#](?:(?!\1)[^\s])*)?)\1`;
const IN_URL = String.raw`\burl\((\s*)([^\s"'()]+?\.(?:EXT))\s*\)`;
const IMAGES = 'jpe?g|png|webp|gif', PLAYS = 'mp4|webm|mov|m4v|ogv|mp3|wav|ogg|m4a', MEDIA = `${PLAYS}|mkv|avi|wmv|flac`;
const namesIn = (html, kinds, sources) => sources.flatMap(source => [...html.matchAll(new RegExp(source.replace('EXT', kinds), 'gi'))].map(m => m[2]));
// Pictures whose address is put together in the script, such as 'images/' + name + '.jpg'.
const BUILT = new RegExp(String.raw`(["'])(?:(?!\1)[^\n])*[\\/]\1\s*\+[^;\n]{1,80}?\+\s*(["'])\.(?:${IMAGES}|${MEDIA})\2` + '|`[^`\\n]*[\\\\/][^`\\n]*\\$\\{[^`\\n]*\\}[^`\\n]*\\.(?:' + `${IMAGES}|${MEDIA}` + ')`', 'gi');

function badMedia(html) {
  const full = /^(?:file:\/+)?[a-z]:[\\/]/i;
  return {
    code: [...html.matchAll(/data:video\/[\w.+-]+;base64,[A-Za-z0-9+/]{8}/gi)].map(m => m[0]),
    files: [...namesIn(html, IMAGES, [STRING, IN_SRC, IN_URL]), ...namesIn(html, MEDIA, [STRING, IN_SRC])]
      .filter(name => !full.test(name) && !/^(?:data|blob|picture|media|folder):/i.test(name) && !inFolders(html, name)),
    built: html.includes('folder:') ? [] : [...html.matchAll(BUILT)].map(m => m[0]),
  };
}
// A short path becomes the full path when it is clear which file or folder is meant.
function fullPaths(html) {
  const exact = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const name of new Set(badMedia(html).files)) {
    if (/^(?:https?:)?\/\/(?!127\.0\.0\.1|localhost)/i.test(name)) continue; // another website
    const file = likelyFile(name);
    if (file) html = html.replace(new RegExp(`(["'\`(]\\s*)${exact(name)}(?=\\s*["'\`)])`, 'g'), (all, before) => before + file);
  }
  if (!new RegExp(`\\.(?:${IMAGES}|${PLAYS})\\b`, 'i').test(html)) return html;
  return html.replace(/(?<=["'`])((?:\.{0,2}\/)?(?:\w[\w .-]*\/)+)(?=["'`]|\$\{)/g, all => {
    const folder = likelyFile(all);
    try { return folder && filesIn(folder).length ? `${folder}/` : all; } catch { return all; }
  });
}

// Files that a page names but that are not in its folders. They would stay empty without any message.
function lostFiles(html) {
  const lists = [...html.matchAll(FOLDER_NAME)].map(([, id]) => Object.keys(readFolder(id) || {}));
  if (!lists.length) return [];
  const have = new Set(lists.flat().map(name => path.basename(name).toLowerCase()));
  const named = [...html.matchAll(new RegExp(`(?<!\\bdownload\\s*[=:,(]\\s*)(["'\`])([^"'\`\\n/\\\\:<>$]+\\.(?:${IMAGES}|${PLAYS}))\\1`, 'gi'))].map(m => m[2]);
  return [...new Set(named)].filter(name => !have.has(name.toLowerCase()));
}

// Photos that look wrong in a saved page, found without looking at them: the same picture under two names, which the
// AI often saves for two places when a download goes wrong, and files with a picture name that are no picture, such
// as an error page that was saved instead of the photo. Whether a photo shows the right place needs eyes.
// given: what the AI sent. Photos with a full path are already one kept picture in html, so their names are only there.
function photoProblems(html, given = '') {
  const used = new Map(); // kept picture or content -> the names the page shows it under
  const add = (kept, name) => { if (!used.has(kept)) used.set(kept, new Set()); used.get(kept).add(path.basename(name).toLowerCase()); };
  for (const [file] of given.matchAll(new RegExp(`[a-z]:[\\\\/][^"'\`<>|*?\\r\\n]*?\\.(?:${IMAGES})(?=["'\`)\\s?#])`, 'gi'))) {
    try { const bytes = fs.readFileSync(file.replace(/^file:\/+/, '')), type = pictureType(bytes); if (type) add(keepPicture(bytes, type).slice(8), file); } catch {}
  }
  for (const [, name] of html.matchAll(PICTURE)) add(name, cameFrom(name) || name);
  const broken = [];
  for (const id of new Set([...html.matchAll(FOLDER_NAME)].map(m => m[1]))) {
    const list = readFolder(id) || {}, from = cameFrom(id);
    for (const [name, kept] of Object.entries(list)) if (kept.startsWith('picture:') && html.includes(path.basename(name))) add(kept.slice(8), name);
    if (!from) continue;
    const named = [...html.matchAll(new RegExp(`([^"'\`\n/\\:<>$]+\.(?:${IMAGES}))(?=["'\`])`, 'gi'))].map(m => m[1]);
    for (const name of new Set(named)) {
      if (Object.keys(list).some(k => path.basename(k).toLowerCase() === name.toLowerCase())) continue;
      try { if (!pictureType(fs.readFileSync(path.join(from, name)).subarray(0, 16))) broken.push(name); } catch {} // a missing file is told elsewhere
    }
  }
  const same = [...used.values()].filter(names => names.size > 1).map(names => [...names].map(name => path.basename(name)));
  return { same, broken };
}

// before: the page as it was. What was already there does not stop another change.
function checkMedia(html, before = '') {
  const now = badMedia(html), old = badMedia(before);
  const added = kind => [...new Set(now[kind])].filter(name => !old[kind].includes(name));
  const [code, files, built] = ['code', 'files', 'built'].map(added);
  if (code.length) {
    throw new Error('A video cannot be put in the page as base64. Save the video file on this PC and write its full path, such as <video src="C:/folder/clip.mp4" controls>. Lufas plays it from there. Nothing was changed.');
  }
  if (files.length) {
    const shown = files.slice(0, 8).map(name => { const file = likelyFile(name); return file ? `${name} -> ${file}` : name; });
    throw new Error(`These files would not show, because an artifact needs the full path of a picture, video or sound file on this PC: ${shown.join(' , ')}${files.length > 8 ? ` , and ${files.length - 8} more in the same way` : ''}. `
      + `${shown.some(line => line.includes(' -> ')) ? 'Use the path after each arrow. ' : `Save the file first. This project is in ${process.cwd().replace(/\\/g, '/')} . `}Never use base64. Nothing was changed.`);
  }
  if (built.length) {
    throw new Error(`The page puts the addresses of pictures or videos together in its script (${built[0].slice(0, 100)}), and those never show in an artifact. Write the full path of every file as complete text instead, such as `
      + `const IMG = { amber: "${process.cwd().replace(/\\/g, '/')}/apps/my-app/images/amber.jpg" }, or begin with the full path of the folder. Lufas puts the files in. Nothing was changed.`);
  }
}

// The full path of a picture file becomes a short name. Only real pictures are taken.
const PATH = String.raw`(?:file:\/{2,3})?([a-z]:[\\/][^"'<>|*?\r\n` + '`' + String.raw`]+?\.(?:jpe?g|png|webp|gif))`;
const PICTURE_PATH = new RegExp(String.raw`(\bsrc\s*=\s*|\burl\(\s*)?(["'` + '`' + String.raw`])${PATH}\2|(\burl\(\s*)${PATH}(?=\s*\))`, 'gi');
const takeFiles = html => html.replace(PICTURE_PATH, (all, before, quote = '', quoted, url, bare) => {
  const used = before || url, where = quoted || bare;
  const fail = reason => { throw new Error(`The picture ${where} ${reason} Nothing was changed.`); };
  let name = where.replace(/\\\\/g, '\\');
  if (!fs.existsSync(name)) { try { name = decodeURIComponent(name); } catch {} }
  if (!fs.existsSync(name)) {
    name = likelyFile(where);
    if (!name) return used ? fail('was not found. Check the path.') : all;
  }
  if (fs.statSync(name).size > MAX_PICTURE) fail('is larger than 4 MB. Save a copy that is at most 1600 pixels wide and use that.');
  const bytes = fs.readFileSync(name), type = pictureType(bytes);
  if (!type) fail('is not a real picture file. The download may have saved an error page.');
  const kept = keepPicture(bytes, type);
  remember(kept.split(':')[1], name);
  return `${used || ''}${quote}${kept}${quote}`;
});

/* Videos and sounds */

// Like pictures, a page only holds a short name, such as media:0123456789ab.mp4. The file is copied here, and
// server.js plays it from /media/. It never goes into the page itself, because one video can be hundreds of MB.
const MEDIA_DIR = path.join(ROOT, '_media');
const MEDIA_NAME = new RegExp(String.raw`media:([0-9a-f]{12}\.(?:${PLAYS}))`, 'g');
const MAX_MEDIA = 300 * 1024 * 1024;
const MAX_INSIDE = 60 * 1024 * 1024; // all of them together, in a page the user downloads
const MEDIA_TYPES = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4' };

function isMedia(name) {
  const bytes = Buffer.alloc(12), fd = fs.openSync(name, 'r');
  try { fs.readSync(fd, bytes, 0, 12, 0); } finally { fs.closeSync(fd); }
  const start = bytes.toString('latin1', 0, 4);
  return /^(?:ftyp|moov|mdat|wide|free|skip)$/.test(bytes.toString('latin1', 4, 8)) || bytes.readUInt32BE(0) === 0x1a45dfa3
    || start === 'OggS' || (start === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WAVE') || start.startsWith('ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
}

function keepMedia(name) {
  const hash = crypto.createHash('sha256'), part = Buffer.alloc(4 * 1024 * 1024), fd = fs.openSync(name, 'r');
  try { for (let size; (size = fs.readSync(fd, part, 0, part.length, null)) > 0;) hash.update(part.subarray(0, size)); } finally { fs.closeSync(fd); }
  const kept = `${hash.digest('hex').slice(0, 12)}${path.extname(name).toLowerCase()}`, to = path.join(MEDIA_DIR, kept);
  if (!fs.existsSync(to)) {
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    fs.copyFileSync(name, `${to}.tmp`);
    fs.renameSync(`${to}.tmp`, to);
  }
  return `media:${kept}`;
}

const MEDIA_PATH = new RegExp(String.raw`(["'])(?:file:\/{2,3})?([a-z]:[\\/][^"'<>|*?\r\n]+?\.(?:${MEDIA}))\1`, 'gi');
const takeMedia = html => html.replace(MEDIA_PATH, (all, quote, where) => {
  const fail = reason => { throw new Error(`The file ${where} ${reason} Nothing was changed.`); };
  let name = where.replace(/\\\\/g, '\\');
  if (!fs.existsSync(name)) { try { name = decodeURIComponent(name); } catch {} }
  if (!fs.existsSync(name)) name = likelyFile(where) || fail('was not found. Check the path.');
  if (!new RegExp(`\\.(?:${PLAYS})$`, 'i').test(name)) fail('is a kind that cannot play here. Use an .mp4, .webm, .mp3, .wav or .ogg file.');
  if (fs.statSync(name).size > MAX_MEDIA) fail('is larger than 300 MB. Use a shorter or smaller copy.');
  if (!isMedia(name)) fail('is not a real video or sound file. The download may have saved an error page.');
  const kept = keepMedia(name);
  remember(kept.split(':')[1], name);
  return `${quote}${kept}${quote}`;
});

function checkMediaNames(html) {
  for (const [, name] of html.matchAll(MEDIA_NAME)) {
    if (!fs.existsSync(path.join(MEDIA_DIR, name))) throw new Error(`There is no video or sound called media:${name}. Use the full path of the file. Nothing was changed.`);
  }
}

// The file and its type, for server.js.
function mediaFile(name) {
  const at = path.join(MEDIA_DIR, name);
  return /^[0-9a-f]{12}\.[a-z0-9]{3,4}$/.test(name) && fs.existsSync(at) ? { file: at, type: MEDIA_TYPES[name.split('.')[1]] } : null;
}

// For a page that is shown: the address of each file. For a download: the files themselves, as far as they fit.
const withMedia = (html, address) => html.replace(MEDIA_NAME, (all, name) => address + name).replace(FOLDER_NAME, (all, id) => address + id);
function withMediaInside(html) {
  html = withFoldersInside(html);
  const inside = new Map();
  let total = 0;
  for (const [, name] of html.matchAll(MEDIA_NAME)) {
    const found = !inside.has(name) && mediaFile(name);
    if (!found || (total += fs.statSync(found.file).size) > MAX_INSIDE) continue;
    inside.set(name, `data:${found.type};base64,${fs.readFileSync(found.file).toString('base64')}`);
  }
  return html.replace(MEDIA_NAME, (all, name) => inside.get(name) || all);
}

/* Folders */

// A page may name a folder once, such as "D:/trip/photos/", and put the file names behind it in its script. The
// folder becomes a short name, such as folder:0123456789ab. Its pictures, videos and sounds are copied as they are
// now, and a list of them is kept here. server.js shows only the files in that list.
const FOLDERS = path.join(ROOT, '_folders');
const FOLDER_NAME = /folder:([0-9a-f]{12})/g;
const FOLDER_PATH = /(?<=["'`(])(?:file:\/{2,3})?([a-z]:[\\/][^"'`<>|*?\r\n${}]*?)([\\/]*)(?=["'`]|(\$\{))/gi;
const FEW = 60; // files that are all taken. From a larger folder, only the files that the page names
const SHOWS = new RegExp(`\\.(?:${IMAGES}|${PLAYS})$`, 'i');

// The files in a folder and in the folders in it.
function filesIn(folder, deep = 2, inside = '', found = []) {
  for (const entry of fs.readdirSync(path.join(folder, inside), { withFileTypes: true })) {
    if (found.length > 5000) break;
    const name = `${inside}${entry.name}`;
    if (entry.isFile() && SHOWS.test(name)) found.push(name);
    else if (entry.isDirectory() && deep > 0 && !/^(?:\.|node_modules$)/.test(entry.name)) { try { filesIn(folder, deep - 1, `${name}/`, found); } catch {} }
  }
  return found;
}

const takeFolders = html => html.replace(FOLDER_PATH, (all, where, slash, goesOn) => {
  const fail = reason => { throw new Error(`The folder ${where} ${reason} Nothing was changed.`); };
  const folder = where.replace(/\\\\/g, '\\');
  if (!/[\\/]./.test(folder)) return all; // a whole drive
  let isFolder = false;
  try { isFolder = fs.statSync(folder).isDirectory(); } catch {
    const file = slash || goesOn ? likelyFile(where) : '';
    return file || goesOn ? fail(`was not found. ${file ? `Use ${file} instead.` : 'Check the path.'}`) : all;
  }
  if (!isFolder) return all;
  const names = filesIn(folder), list = {};
  let total = 0;
  for (const name of names) {
    const named = html.includes(path.basename(name)), file = path.join(folder, name), { size } = fs.statSync(file);
    if (names.length > FEW && !named) continue;
    const picture = !new RegExp(`\\.(?:${PLAYS})$`, 'i').test(name);
    if (size > (picture ? MAX_PICTURE : MAX_MEDIA)) { if (named) fail(`has ${name}, which is larger than ${picture ? '4 MB. Save a copy that is at most 1600 pixels wide' : '300 MB. Use a smaller copy'}.`); continue; }
    if (picture) {
      const bytes = fs.readFileSync(file), type = pictureType(bytes);
      if (type) { list[name] = keepPicture(bytes, type); total += size; }
    } else if (isMedia(file)) list[name] = keepMedia(file);
  }
  if (!Object.keys(list).length) return goesOn ? fail('has no pictures, videos or sounds in it. Check the path.') : all;
  if (total > 4 * MAX_PICTURES) fail('has more than 64 MB of pictures. Put only the ones for this page in a folder, at most 1600 pixels wide.');
  const text = JSON.stringify(list), id = crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);
  fs.mkdirSync(FOLDERS, { recursive: true });
  fs.writeFileSync(path.join(FOLDERS, `${id}.json`), text);
  remember(id, folder);
  return `folder:${id}${slash ? '/' : ''}`;
});

function readFolder(id) {
  try { return JSON.parse(fs.readFileSync(path.join(FOLDERS, `${id}.json`), 'utf8')); } catch { return null; }
}
function checkFolders(html) {
  for (const [, id] of html.matchAll(FOLDER_NAME)) if (!readFolder(id)) throw new Error(`There is no folder called folder:${id}. Use the full path of the folder. Nothing was changed.`);
}
// Whether a short path, such as images/amber.jpg, is in a folder of this page.
function inFolders(html, name) {
  name = name.replace(/^(?:\.?\/)+/, '');
  return [...html.matchAll(FOLDER_NAME)].some(([, id]) => Object.hasOwn(readFolder(id) || {}, name));
}

// The file and its type, for server.js.
function folderFile(id, name) {
  const list = readFolder(id) || {};
  const key = Object.keys(list).find(k => k.toLowerCase() === name.replace(/^\/+/, '').toLowerCase());
  const [kind, kept] = key ? list[key].split(':') : [];
  if (kind === 'media') return mediaFile(kept);
  const at = kept && path.join(PICTURES, kept);
  return at && fs.existsSync(at) ? { file: at, type: `image/${kept.endsWith('jpg') ? 'jpeg' : kept.split('.')[1]}` } : null;
}

// For a page that the user downloads: the files go along, and a small script puts them in their places.
function withFoldersInside(html) {
  const all = {};
  let total = 0;
  for (const id of new Set([...html.matchAll(FOLDER_NAME)].map(m => m[1]))) {
    for (const name of Object.keys(readFolder(id) || {})) {
      const found = html.includes(path.basename(name)) || html.includes(path.parse(name).name) ? folderFile(id, name) : null;
      if (!found || (total += fs.statSync(found.file).size) > MAX_INSIDE) continue;
      all[`folder:${id}/${name}`] = `data:${found.type};base64,${fs.readFileSync(found.file).toString('base64')}`;
    }
  }
  if (!Object.keys(all).length) return html;
  const script = `<script>(() => { const files = ${JSON.stringify(all)};
const put = e => { for (const a of ['src', 'poster']) { const v = e.getAttribute && e.getAttribute(a); if (v && files[v]) e.setAttribute(a, files[v]); } };
new MutationObserver(list => { for (const m of list) { put(m.target); for (const n of m.addedNodes) { put(n); if (n.querySelectorAll) n.querySelectorAll('[src],[poster]').forEach(put); } } })
  .observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'poster'] }); })()</script>`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, head => head + script) : html.replace(/^(\s*<!doctype[^>]*>)?/i, start => start + script);
}

function checkPictures(html) {
  let total = 0;
  for (const [, name] of html.matchAll(PICTURE)) {
    const at = path.join(PICTURES, name);
    if (!fs.existsSync(at)) throw new Error(`There is no picture called picture:${name}. Use the full path of the picture file. Nothing was changed.`);
    total += fs.statSync(at).size;
  }
  if (total > MAX_PICTURES) throw new Error('The pictures in this page are larger than 16 MB together. Save smaller copies, at most 1600 pixels wide, and use those. Nothing was changed.');
}

const withPictures = html => html.replace(PICTURE, (all, name) => {
  try { return `data:image/${name.endsWith('jpg') ? 'jpeg' : name.split('.')[1]};base64,${fs.readFileSync(path.join(PICTURES, name)).toString('base64')}`; } catch { return all; }
});

function checkHtml(html, before) {
  html = takeFolders(fullPaths(withPaths(html)));
  checkFolders(html);
  checkMedia(html, before);
  html = useLocalThree(takeMedia(takeFiles(shorten(html))));
  checkPictures(html);
  checkMediaNames(html);
  if (!html.trim()) throw new Error('The page is empty.');
  if (Buffer.byteLength(html) > MAX_SIZE) throw new Error('The page is larger than 2 MB. Make it smaller.');
  return html;
}
const save = (meta, html, before) => writeVersion(meta, `v${meta.version}.html`, checkHtml(html, before));

function newMeta(title) {
  title = title.trim().replace(/\s+/g, ' ').slice(0, 100) || 'Untitled';
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  const id = `${slug || 'page'}-${crypto.randomBytes(3).toString('hex')}`;
  return { id, title, version: 1, updated: Date.now() };
}
// Changes what Lufas remembers about a page, not the page itself.
function remake(id, made) {
  const meta = readMeta(id);
  replaceFile(id, 'meta.json', JSON.stringify({ ...meta, made: { ...meta.made, ...made } }));
}
// facts: what Lufas itself wants to remember about the page.
const create = (title, html, facts) => save({ ...newMeta(title), ...facts }, html);
const next = meta => ({ ...meta, version: meta.version + 1, updated: Date.now() });

// A video with its scenes: the page video-scenes.html with the facts filled in. id: to make a new version of one.
function video({ id, title, file, ...facts }) {
  const meta = id ? readMeta(id) : null;
  if (id && meta?.kind !== 'video') throw new Error(`There is no video artifact with id "${id}". Leave out the id to make a new one.`);
  const fill = { FILE: file.replace(/\\/g, '/').replace(/&/g, '&amp;').replace(/"/g, '&quot;'), DATA: JSON.stringify(facts).replace(/</g, '\\u003c') };
  const html = fs.readFileSync(path.join(__dirname, 'video-scenes.html'), 'utf8').replace(/\{\{(FILE|DATA)\}\}/g, (all, name) => fill[name]);
  return save(meta ? { ...next(meta), title: title?.trim().slice(0, 100) || meta.title } : { ...newMeta(title), kind: 'video' }, html);
}

// Applies every edit or none, and saves them together as one version.
function update(id, edits, frame) {
  const meta = readMeta(id);
  if (!meta) throw new Error(`There is no artifact with id "${id}". Existing ids: ${list().slice(0, 10).map(a => a.id).join(', ') || 'none'}.`);
  if (meta.kind === 'video') throw new Error('This page is made by Lufas. Change it with artifact_video: give this id and everything again, with the change.');
  if (meta.kind === 'plan') throw new Error('This is a plan. Change it with artifact_plan and this id, and tick steps with artifact_step.');
  const items = meta.kind === 'board' ? readItems(meta, meta.version) : null;
  const target = items && items.find(i => i.id === frame && i.type === 'frame');
  if (items && !target) throw new Error(`Say which frame to change. Frames on this board: ${items.filter(i => i.type === 'frame').map(i => `${i.id} (${i.title})`).join(', ') || 'none'}.`);
  const before = shorten((items ? target.html || '' : readHtml(id, meta.version)).replace(/\r\n/g, '\n'));
  let html = withPaths(before);
  edits.forEach(({ old_text: oldText, new_text: newText }, n) => {
    const fail = reason => { throw new Error(`Edit ${n + 1} of ${edits.length}: ${reason} Nothing was changed.`); };
    let find = withPaths(shorten(oldText.replace(/\r\n/g, '\n')));
    if (!find) fail('old_text is empty. Copy the exact text to replace.');
    // Small differences in spaces, in the slashes of a path and in & do not matter, when only one place fits.
    if (!html.includes(find)) {
      const loose = find.trim().split(/(\s+|\\{2}|[\\/]|&amp;|&)/).map(bit => /^\s+$/.test(bit) ? '\\s+' : /^[\\/]+$/.test(bit) ? '(?:\\\\{1,2}|/)' : /^&/.test(bit) ? '&(?:amp;)?' : bit.replace(/[.*+?^${}()|[\]]/g, '\\$&')).join('');
      const fits = loose.length < 200000 ? [...html.matchAll(new RegExp(loose, 'g'))] : [];
      if (fits.length === 1) [find] = fits[0];
    }
    const count = html.split(find).length - 1;
    if (count === 0) fail('old_text was not found. Read the artifact and copy the text exactly.');
    if (count > 1) fail(`old_text appears ${count} times. Include more surrounding text so it appears once.`);
    const at = html.indexOf(find);
    html = html.slice(0, at) + newText + html.slice(at + find.length);
  });
  if (!items) return save(next(meta), html, before);
  target.html = checkHtml(html, before);
  return writeItems(next(meta), items);
}

/* Boards */

const SIZES = { phone: [390, 844], 'phone-landscape': [844, 390], tablet: [820, 1180], desktop: [1280, 800], square: [800, 800] };
const COLOURS = { peach: '#f7b08f', blue: '#9ec8fb', yellow: '#fde293', green: '#b5e3b0', pink: '#f7b7d2', gray: '#d9dce1' };
const TYPES = ['frame', 'note', 'text', 'rect', 'ellipse', 'arrow', 'pen'];
const ITEM_ID = /^[a-z0-9-]{1,40}$/;

const writeItems = (meta, items) => writeVersion(meta, `v${meta.version}.json`, JSON.stringify(items));
function readItems(meta, version) {
  try { return JSON.parse(fs.readFileSync(file(meta.id, meta.kind === 'board' ? `v${version}.json` : 'notes.json'), 'utf8')); } catch { return []; }
}

// Keep only known fields with sensible values. Used for everything that comes from the page or the AI.
function cleanItem(raw) {
  if (!raw || !TYPES.includes(raw.type) || !ITEM_ID.test(raw.id || '')) return null;
  const number = (value, low, high, other) => Number.isFinite(value) ? Math.min(high, Math.max(low, Math.round(value * 100) / 100)) : other;
  const item = {
    id: raw.id, type: raw.type,
    x: number(raw.x, -1e6, 1e6, 0), y: number(raw.y, -1e6, 1e6, 0),
    w: number(raw.w, 1, 10000, 320), h: number(raw.h, 1, 20000, 200),
  };
  if (raw.title !== undefined) item.title = String(raw.title).slice(0, 120);
  if (raw.text !== undefined) item.text = String(raw.text).slice(0, 8000);
  if (/^#[0-9a-f]{6}$/i.test(raw.color || '')) item.color = raw.color;
  if (raw.size !== undefined) item.size = number(raw.size, 8, 400, 40);
  if (raw.auto === true) item.auto = true;
  if (Array.isArray(raw.points)) {
    item.points = raw.points.slice(0, 5000).filter(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)).map(p => p.map(n => Math.round(n * 10) / 10));
  }
  return item;
}

// What the viewer shows. Page code stays on the server; frames load it by address.
function readBoard(id, version) {
  const meta = readMeta(id);
  if (!meta || !Number.isInteger(version) || version < 1 || version > meta.version) return null;
  let items = readItems(meta, version).map(({ html, ...item }) => item.type === 'frame' ? { ...item, filled: Boolean(html) } : item);
  if (meta.kind !== 'board') items = items.map(i => i.id === 'main' ? { ...i, title: meta.title, filled: true } : i);
  return { title: meta.title, kind: meta.kind || 'page', latest: version === meta.version, items };
}

// The user's own changes go into the current version, so moving a note does not make a new one.
function saveBoard(id, version, rawItems) {
  const meta = readMeta(id);
  if (!meta || version !== meta.version || !Array.isArray(rawItems) || rawItems.length > 1000) return false;
  const pages = new Map(readItems(meta, version).filter(i => i.html).map(i => [i.id, i.html]));
  const items = rawItems.map(cleanItem).filter(Boolean).map(i => pages.has(i.id) ? { ...i, html: pages.get(i.id) } : i);
  replaceFile(id, meta.kind === 'board' ? `v${version}.json` : 'notes.json', JSON.stringify(items));
  return true;
}

function readFrame(id, version, frame) {
  const meta = readMeta(id);
  if (!meta || !Number.isInteger(version) || version < 1 || version > meta.version) return null;
  if (meta.kind !== 'board') return !frame || frame === 'main' ? readHtml(id, version) : null;
  return readItems(meta, version).find(i => i.id === frame)?.html || null;
}

// Buttons with data-go="Home" open another screen in Play. The names that no screen on the board has, so the AI can fix them.
const plainName = text => String(text).replace(/&amp;/g, '&').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
function lostLinks(items) {
  const frames = items.filter(i => i.type === 'frame');
  const known = new Set(['back', ...frames.flatMap(i => [plainName(i.id), plainName(i.title)])]);
  const lost = [];
  for (const frame of frames) {
    for (const m of String(frame.html || '').matchAll(/<[a-z][^<>]*?\sdata-go\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      const to = (m[1] ?? m[2]).trim();
      if (to && !known.has(plainName(to)) && !lost.some(l => l.from === frame.title && l.to === to)) lost.push({ from: frame.title, to });
    }
  }
  return lost;
}
const boardLinks = id => { const meta = readMeta(id); return meta?.kind === 'board' ? lostLinks(readItems(meta, meta.version)) : []; };

// About how large a heading will be. It can have several lines, and lines that start with "- " are indented.
function textSize(text, size = 48) {
  const lines = String(text).split('\n');
  return { w: Math.max(80, ...lines.map(line => Math.round(line.length * size * 0.56) + (/^\s*[-*•]\s/.test(line) ? 40 : 0))), h: Math.round(lines.length * size * 1.2) };
}

// The AI gives a simple ordered list: each frame starts a column, and notes go under the last frame.
function arrange(fresh, old) {
  // A heading above the frames may be wider than they are, so it does not push the next frame away.
  const inRow = old.filter(i => i.y + i.h > -40);
  const right = inRow.length ? Math.max(...inRow.map(i => i.x + i.w)) + 80 : 0;
  let column = null, nextX = right, above = old.length ? Math.min(...old.map(i => i.y)) - 60 : -160; // clear of the frame titles, which stay large when zoomed out
  for (const item of fresh) {
    if (item.type === 'frame') {
      Object.assign(item, { x: nextX, y: 0 });
      column = { x: item.x, w: item.w, y: item.h + 56 };
      nextX += item.w + 80;
    } else if (item.type === 'text' && !column) {
      above -= item.h;
      Object.assign(item, { x: right, y: above });
      above -= 24;
    } else {
      if (!column) { column = { x: nextX, w: 420, y: 0 }; nextX += 500; }
      if (item.type === 'note') {
        item.w = Math.min(844, Math.max(320, column.w));
        item.h = 36 + 26 * item.text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length * 8.6 / (item.w - 50))), 0);
      }
      Object.assign(item, { x: column.x, y: column.y });
      column.y += item.h + 24;
    }
  }
}

function board({ id, title, items = [], remove = [] }) {
  const meta = id ? readMeta(id) : null;
  if (id && !meta) throw new Error(`There is no artifact with id "${id}".`);
  if (meta && meta.kind !== 'board') throw new Error('That artifact is a single page, not a board. Leave out the id to make a new board.');
  if (!meta && !title) throw new Error('A new board needs a title.');
  const old = (meta ? readItems(meta, meta.version) : []).filter(i => !remove.includes(i.id));
  const fresh = [];
  items.forEach((raw, n) => {
    const fail = reason => { throw new Error(`Item ${n + 1}: ${reason} Nothing was changed.`); };
    const known = raw.id && old.find(i => i.id === raw.id);
    if (raw.id && !known && meta) fail(`there is no item with id "${raw.id}" on this board. Leave out the id to add a new item.`);
    const type = known ? known.type : raw.type;
    if (!['frame', 'note', 'text'].includes(type)) {
      if (!known) fail('"type" must be frame, note or text.');
    }
    if (!known && type !== 'frame' && !String(raw.text || '').trim()) fail('"text" is missing.');
    const given = {};
    if (raw.title !== undefined) given.title = raw.title;
    if (raw.text !== undefined) given.text = raw.text;
    if (COLOURS[raw.color]) given.color = COLOURS[raw.color];
    const wanted = SIZES[raw.screen];
    if (type === 'frame' && wanted) [given.w, given.h] = wanted;
    if (known) {
      const html = raw.html ? checkHtml(String(raw.html), known.html) : known.html;
      if (type === 'text' && given.text !== undefined) {
        Object.assign(given, textSize(given.text, known.size));
        if (known.y < 0) given.y = known.y + known.h - given.h; // a heading grows upwards, away from the frames
      }
      Object.assign(known, cleanItem({ ...known, ...given }), html ? { html } : {});
      return;
    }
    const made = { id: crypto.randomBytes(4).toString('hex'), type, w: 1280, h: 800, ...given };
    if (type === 'frame') made.title = raw.title || 'Untitled';
    if (type === 'note') made.color = made.color || COLOURS.yellow;
    if (type === 'text') Object.assign(made, { size: 48, ...textSize(made.text) });
    const item = cleanItem(made);
    if (type === 'frame' && raw.html) item.html = checkHtml(String(raw.html));
    fresh.push(item);
  });
  arrange(fresh, old);
  const all = [...old, ...fresh];
  if (JSON.stringify(all).length > 8 * 1024 * 1024) throw new Error('The board is larger than 8 MB. Start another board.');
  if (!meta) return { ...writeItems({ ...newMeta(title), kind: 'board' }, all), items: all };
  return { ...writeItems({ ...next(meta), ...(title ? { title: String(title).trim().slice(0, 100) } : {}) }, all), items: all };
}

/* Plans */

const line = (value, most) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, most);
const lines = (values, most) => (values || []).map(v => line(v?.text ?? v, 300)).filter(Boolean).slice(0, most);

function readPlan(id, version) {
  const meta = readMeta(id);
  if (meta?.kind !== 'plan' || !Number.isInteger(version) || version < 1 || version > meta.version) return null;
  try { return { title: meta.title, ...JSON.parse(fs.readFileSync(file(id, `v${version}.json`), 'utf8')) }; } catch { return null; }
}
const progress = steps => ({ done: steps.filter(s => s.status === 'done').length, total: steps.length });

// A new plan, or a new version of one. Steps that keep their name keep their tick.
function savePlan({ id, title, goal, included, notIncluded, parts, steps }) {
  const meta = id ? readMeta(id) : null;
  if (id && meta?.kind !== 'plan') throw new Error(`There is no plan with id "${id}". Leave out the id to make a new plan.`);
  const old = meta && readPlan(id, meta.version);
  const plan = {
    goal: line(goal, 600) || old?.goal || '',
    included: included ? lines(included, 20) : old?.included || [],
    notIncluded: notIncluded ? lines(notIncluded, 20) : old?.notIncluded || [],
    parts: parts ? parts.map(p => ({ name: line(p?.name ?? p, 60), note: line(p?.note, 120) })).filter(p => p.name).slice(0, 8) : old?.parts || [],
    steps: steps ? steps.map(s => ({ title: line(s?.title ?? s, 160), detail: line(s?.detail, 500), status: 'todo' })).filter(s => s.title) : old?.steps || [],
  };
  if (!line(title, 100) && !meta) throw new Error('The plan needs a title.');
  if (!plan.goal) throw new Error('The plan needs a goal: one sentence about what the user gets.');
  if (!plan.steps.length) throw new Error('The plan needs steps.');
  if (plan.steps.length > 15) throw new Error('The plan has more than 15 steps. Join small steps together.');
  for (const step of steps ? plan.steps : []) {
    const before = old?.steps.find(s => s.title.toLowerCase() === step.title.toLowerCase());
    if (before) Object.assign(step, { status: before.status, checked: before.checked });
  }
  const fresh = { ...(meta ? next(meta) : newMeta(line(title, 100))), kind: 'plan', progress: progress(plan.steps) };
  if (meta && line(title, 100)) fresh.title = line(title, 100);
  return { ...writeVersion(fresh, `v${fresh.version}.json`, JSON.stringify(plan, null, 2)), plan };
}

// Ticks go into the current version, so working through a plan does not make new ones.
function markStep(id, number, status, checked) {
  const meta = readMeta(id);
  const plan = meta && readPlan(id, meta.version);
  if (!plan) throw new Error(`There is no plan with id "${id}". Existing plans: ${list().filter(a => a.kind === 'plan').slice(0, 10).map(a => `${a.id} (${a.title})`).join(', ') || 'none'}.`);
  const step = Number.isInteger(number) && plan.steps[number - 1];
  if (!step) throw new Error(`"step" must be a number from 1 to ${plan.steps.length}.`);
  if (!['todo', 'doing', 'done'].includes(status)) throw new Error('"status" must be todo, doing or done.');
  if (status === 'done' && !line(checked, 300)) throw new Error('Say in "checked" how you tested this step. If you did not test it yet, test it first.');
  if (status === 'doing') for (const s of plan.steps) if (s.status === 'doing') s.status = 'todo'; // one at a time
  step.status = status;
  step.checked = status === 'done' ? line(checked, 300) : undefined;
  const { title, ...saved } = plan;
  return { ...writeVersion({ ...meta, updated: Date.now(), progress: progress(plan.steps) }, `v${meta.version}.json`, JSON.stringify(saved, null, 2)), plan };
}

// The plan as text: for the AI, and for the Download button.
function planText(plan) {
  const part = (name, all) => all.length ? `\n## ${name}\n${all.join('\n')}\n` : '';
  return `# ${plan.title}\n\n${plan.goal}\n`
    + part('In this version', plan.included.map(t => `- ${t}`))
    + part('Not in this version', plan.notIncluded.map(t => `- ${t}`))
    + part('How it fits together', plan.parts.map(p => `- ${p.name}${p.note ? `: ${p.note}` : ''}`))
    + part('Steps', plan.steps.map((s, n) => `${n + 1}. [${s.status === 'done' ? 'x' : ' '}] ${s.title}${s.status === 'doing' ? ' (working on it)' : ''}${s.detail ? `: ${s.detail}` : ''}${s.checked ? ` (Checked: ${s.checked})` : ''}`));
}

/* 3D models */

const GLB_TAG = '<script src="/lib/glb.js"></script>';

// The page that shows a saved GLB. The version number in data-file must match
// the GLB written beside it.
function modelPage(version) {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>3D model</title></head>
<body>
<script src="/lib/three.js"></script>
<script src="/lib/glb.js"></script>
<script type="application/octet-stream" id="glb" data-file="v${version}.glb"></script>
<script>
THREE.readGLB(document.getElementById('glb').textContent)
  .then(model => THREE.show(model, { background: '#e9e7e1' }))
  .catch(error => { document.body.textContent = 'This 3D file could not be shown. ' + error.message; });
</script>
</body>
</html>`;
}

// Saves a GLB as an artifact, or a new version of one. The GLB is written
// first, then the page that shows it.
function saveModel({ id, title, glb, picture }) {
  if (!Buffer.isBuffer(glb)) glb = Buffer.from(glb);
  if (glb.length < 4 || glb.toString('ascii', 0, 4) !== 'glTF') throw new Error('The 3D file does not start with "glTF", so it is not a model.');
  const meta = id ? readMeta(id) : null;
  if (id && (!meta || meta.kind !== 'model')) throw new Error(`There is no 3D model with id "${id}". Existing models: ${list().filter(a => a.kind === 'model').map(a => a.id).join(', ') || 'none'}.`);
  const fresh = meta ? next(meta) : { ...newMeta(String(title || '')), kind: 'model' };
  if (picture) fresh.pictures = [...(meta?.pictures || []), picture];
  fs.mkdirSync(path.join(ROOT, fresh.id), { recursive: true });
  replaceFile(fresh.id, `v${fresh.version}.glb`, glb);
  writeVersion(fresh, `v${fresh.version}.html`, checkHtml(modelPage(fresh.version)));
  return fresh;
}

// Puts the 3D file and the pictures into the page that shows them, because pages cannot load files.
function withModel(id, html) {
  return withPictures(html).replace(/data-file="(v\d{1,6}\.glb)"><\/script>/, (tag, name) => {
    try { return tag.replace('</script>', () => `${fs.readFileSync(file(id, name)).toString('base64')}</script>`); } catch { return tag; }
  });
}

// The 3D file that a version shows. An edited page can still point to an older one.
function modelFile(id, version) {
  const name = /data-file="(v\d{1,6}\.glb)"><\/script>/.exec(readHtml(id, version) || '')?.[1];
  return name && fs.existsSync(file(id, name)) ? file(id, name) : null;
}

module.exports = { photoProblems, mediaFile, folderFile, withMedia, withMediaInside, boardLinks, shorten, withPaths, lostFiles, THREE_TAG, GLB_TAG, withModel, modelFile, list, readMeta, readHtml, readBoard, saveBoard, readFrame, create, remake, video, update, board, savePlan, readPlan, markStep, planText, saveModel };
