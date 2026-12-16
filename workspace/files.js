// Folders the user can choose from, and files they attach to a message.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');

const MAX_FILE = 200 * 1024 * 1024;
const ATTACHMENTS = 'attachments'; // made inside the project folder, so the AI can read it

const isFolder = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// Network addresses are refused: only opening one can send the Windows sign-in to that computer.
function fullPath(value) {
  const text = typeof value === 'string' ? value.trim().replace(/^"(.*)"$/, '$1') : '';
  if (!/^[a-z]:[\\/]/i.test(text)) throw new Error('Enter a full folder path, such as C:\\Projects\\my-app');
  return path.resolve(text);
}

function existingFolder(value) {
  const folder = fullPath(value);
  if (!isFolder(folder)) throw new Error(`Folder not found: ${folder}`);
  return folder;
}

// The AI changes files in its folder without asking, so it never gets a whole drive or Windows itself.
function projectFolder(value) {
  const folder = existingFolder(value);
  if (path.parse(folder).root === folder) throw new Error('Choose a folder, not the whole drive. The AI can change every file in it.');
  const system = [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData].filter(Boolean);
  if (system.some(s => `${folder}\\`.toLowerCase().startsWith(`${s}\\`.toLowerCase()))) throw new Error('That folder belongs to Windows or installed programs. Choose another one.');
  return folder;
}

function places() {
  const home = os.homedir();
  const known = [['Home', home], ['Desktop', path.join(home, 'Desktop')], ['Desktop', path.join(home, 'OneDrive', 'Desktop')],
    ['Documents', path.join(home, 'Documents')], ['Documents', path.join(home, 'OneDrive', 'Documents')], ['Downloads', path.join(home, 'Downloads')]];
  const drives = [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map(letter => [`${letter}:`, `${letter}:\\`]);
  return [...known, ...drives].filter(([, p]) => isFolder(p)).map(([name, p]) => ({ name, path: p }));
}

// The folders inside a folder, for the folder picker.
function browse(value) {
  const folder = value ? existingFolder(value) : os.homedir();
  let names;
  try { names = fs.readdirSync(folder, { withFileTypes: true }); } catch { throw new Error('Windows does not allow opening that folder.'); }
  const parent = path.dirname(folder);
  return {
    path: folder,
    parent: parent === folder ? null : parent,
    folders: names.filter(n => n.isDirectory() && !/^[.$]|^System Volume Information$/i.test(n.name)).map(n => n.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })),
    places: places(),
  };
}

// A name Windows accepts, without any folder in it.
function safeName(value) {
  const name = String(value || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim().slice(0, 150);
  if (!name || /^\.+$/.test(name)) return '';
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? `_${name}` : name;
}

function newFolder(parent, name) {
  const inside = existingFolder(parent);
  const clean = safeName(name);
  if (!clean || clean !== String(name).trim()) throw new Error('That name cannot be used. Leave out characters such as \\ / : * ? " < > |');
  const folder = path.join(inside, clean);
  if (fs.existsSync(folder)) throw new Error('A folder or file with that name is already here.');
  try { fs.mkdirSync(folder); } catch { throw new Error('Windows does not allow making a folder here.'); }
  return folder;
}

// Saves an attached file in the project. An existing file is never replaced.
async function saveAttachment(project, name, stream) {
  const clean = safeName(name) || 'file';
  const { name: base, ext } = path.parse(clean);
  const dir = path.join(project, ATTACHMENTS);
  fs.mkdirSync(dir, { recursive: true });
  let size = 0;
  const limit = new Transform({ transform(chunk, _encoding, done) {
    size += chunk.length;
    done(size > MAX_FILE ? new Error('The file is larger than 200 MB.') : null, chunk);
  } });
  for (let n = 1; ; n++) {
    const saved = n === 1 ? clean : `${base} (${n})${ext}`;
    const file = path.join(dir, saved);
    let handle;
    try { handle = fs.openSync(file, 'wx'); } catch (error) { if (error.code === 'EEXIST' && n < 1000) continue; throw new Error('The file could not be saved in the project folder.'); }
    try { await pipeline(stream, limit, fs.createWriteStream(file, { fd: handle })); } catch (error) {
      fs.rmSync(file, { force: true });
      throw error;
    }
    return `${ATTACHMENTS}/${saved}`;
  }
}

module.exports = { browse, newFolder, projectFolder, saveAttachment };
