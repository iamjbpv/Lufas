// Where Lufas keeps its things. From the setup file, the program and the user's data are in separate folders,
// so an update can replace the program and never touches chats, artifacts, keys or added models.
// From a git folder, both are in that folder.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const HOME = app.isPackaged ? path.join(process.resourcesPath, 'lufas') : path.resolve(__dirname, '..');
const USER = process.env.LUFAS_DATA ? path.resolve(process.env.LUFAS_DATA) : app.isPackaged ? path.join(process.env.LOCALAPPDATA, 'Lufas') : HOME;
// Without Node.js on the PC, Electron runs the helper programs.
const NODE = app.isPackaged ? process.execPath : 'node';

const isGroup = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Takes the new settings, but keeps everything the user changed since the old ones.
function merge(old, mine, fresh) {
  if (!isGroup(mine) || !isGroup(fresh)) return same(old, mine) ? fresh : mine;
  const before = isGroup(old) ? old : {}, all = {};
  for (const key of new Set([...Object.keys(fresh), ...Object.keys(mine)])) {
    if (!(key in mine)) { if (!(key in before)) all[key] = fresh[key]; } // gone from mine: the user removed it
    else if (!(key in fresh)) { if (!(key in before) || !same(before[key], mine[key])) all[key] = mine[key]; }
    else all[key] = merge(before[key], mine[key], fresh[key]);
  }
  return all;
}

const read = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
function write(file, value) {
  fs.writeFileSync(`${file}.new`, JSON.stringify(value, null, 2));
  fs.renameSync(`${file}.new`, file);
}

// The engine reads its settings from the user's folder, because Add a model changes them.
function prepare() {
  if (USER === HOME) return;
  const from = path.join(HOME, 'config', 'opencode'), to = path.join(USER, 'config', 'opencode');
  fs.mkdirSync(path.join(USER, 'workspace'), { recursive: true });
  fs.cpSync(from, to, { recursive: true, filter: file => path.basename(file) !== 'opencode.json' });
  const file = path.join(to, 'opencode.json'), last = path.join(to, 'opencode.last.json'); // what the last version came with
  const fresh = read(path.join(from, 'opencode.json')), mine = read(file);
  for (const tool of Object.values(fresh.mcp)) {
    tool.command = tool.command.map(part => part === 'node' ? NODE : part.replace('{env:TINKERDECK_HOME}/browser-output', path.join(USER, 'browser-output')));
    tool.environment = { ELECTRON_RUN_AS_NODE: '1' };
  }
  if (!mine && fs.existsSync(file)) fs.copyFileSync(file, `${file}.broken`);
  const next = mine ? { ...merge(read(last) || fresh, mine, fresh), mcp: fresh.mcp } : fresh;
  if (!same(next, mine)) write(file, next);
  write(last, fresh);
}

module.exports = { HOME, USER, NODE, prepare, merge };
