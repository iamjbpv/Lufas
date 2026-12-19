// The Changes window: what changed in a project since its last save, and saving it. A save is a Git commit on this PC.
// Nothing is ever sent away from here: there is no push. The window is changes-view.js, and a helper explains the
// changes in plain words (changes.md, helpers.js).
// A project is the folder of a Git repository with files that the chat changed, or the folder of the chat itself. An
// app that has no repository yet gets one when the user presses "Start keeping saves".
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const undoStore = require('./undo-store.js');

const MOST_FILES = 300, MOST_LINES = 400; // shown for one project, and for one file
const READABLE = 1024 * 1024; // bytes. Larger files are listed without their lines
const FOR_AI = 24000, FOR_AI_FILE = 5000; // characters, so the check fits a small memory
const IGNORE = ['node_modules/', '.env', '.env.*', '!.env.example', '*.log', 'dist/', ''].join('\n');

const same = file => path.resolve(file).toLowerCase();
const inside = (file, folder) => same(file) === same(folder) || same(file).startsWith(same(folder).replace(/[\\/]?$/, path.sep));
const fail = message => { throw new Error(message); };

// input: file names for --pathspec-from-file, so a long list and odd names work.
function git(root, args, input) {
  return new Promise((done, stop) => {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', LC_ALL: 'C' };
    if (args[0] !== 'check-ignore') env.GIT_LITERAL_PATHSPECS = '1'; // a name such as [id].js is only a name
    if (['status', 'diff'].includes(args[0])) env.GIT_OPTIONAL_LOCKS = '0'; // looking never gets in the way of the AI's own git
    const child = execFile('git', ['-C', root, '-c', 'core.quotepath=false', '-c', 'core.fsmonitor=false', ...args], { env, windowsHide: true, timeout: 60000, maxBuffer: 50 * 1024 * 1024 }, (error, out, problem) => {
      if (!error) return done(out);
      if (error.code === 'ENOENT') return stop(Object.assign(new Error('Git is not installed. Get it from git-scm.com, then open Lufas again.'), { noGit: true }));
      const text = String(problem || error.message).trim();
      stop(new Error(/dubious ownership/.test(text) ? 'Git does not trust this folder, because another Windows user made it.' : /index\.lock/.test(text) ? 'Another program is using Git in this folder. Try again in a moment.' : text.split('\n').filter(l => !/^warning:/.test(l)).slice(0, 3).join(' ')));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input === undefined ? '' : input);
  });
}

/* Which projects */

function repositoryOf(folder) {
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, '.git'))) return at;
    if (at === path.dirname(at)) return '';
  }
}
// The folder of an app, when it has no repository: apps/<name>, or the first folder below the one of the chat.
function appFolder(dir, file) {
  const parts = path.relative(dir, file).split(path.sep), deep = parts[0].toLowerCase() === 'apps' ? 2 : 1;
  return parts.length > deep ? path.join(dir, ...parts.slice(0, deep)) : dir;
}
const ignored = (root, folder) => git(root, ['check-ignore', '-q', '--', path.relative(root, folder) || '.']).then(() => true, error => { if (error.noGit) throw error; return false; });

// [{ root, scope, repo }], the one that the chat changed last is first. scope: only this part of the repository counts.
async function projects(dir, chat) {
  const found = new Map();
  const add = (root, scope, repo) => { if (!found.has(same(root))) found.set(same(root), { root, scope, repo, name: path.basename(root) || root }); };
  const changed = undoStore.turns(chat).reverse().flatMap(t => t.files.map(f => f.file)).filter(f => inside(f, dir));
  const folders = new Map();
  for (const file of changed) { const folder = appFolder(dir, file); if (fs.existsSync(folder)) folders.set(same(folder), folder); }
  for (const folder of folders.values()) {
    const root = repositoryOf(folder);
    // Lufas's own folder, for example, leaves apps/ out. Such an app can have saves of its own.
    if (root && !(same(root) !== same(folder) && await ignored(root, folder))) add(root, inside(dir, root) ? dir : root, true);
    else add(folder, folder, false);
  }
  const own = repositoryOf(dir);
  if (own) add(own, dir, true);
  return [...found.values()];
}

/* Passwords and keys. Lufas leaves these out of a save and hides them, also from the AI */

const ENV_FILE = /^\.env(?!\.(?:example|sample|template)$)(?:\..*)?$/i;
const KEY_FILE = /(?:^id_(?:rsa|ed25519|ecdsa)$|\.(?:pem|key|p12|pfx|kdbx)$|^credentials\.json$)/i;
const KNOWN_KEY = /\b(?:sk-[\w-]{20,}|gh[pousr]_\w{30,}|github_pat_\w{30,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|xox[abprs]-[\w-]{10,}|nvapi-[\w-]{20,})|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const NAMED = /((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?key|auth[_-]?token|access[_-]?token|private[_-]?key)["'`]?\s*[:=]\s*)(["'`])([^"'`\s$]{6,})\2/i; // with quotes, so code such as password = input.value does not count
const EMPTY = /^(?:kept-by-lufas|your|change|example|test|xxx|\*|<|password$|placeholder|dummy)/i;
const hasSecret = line => KNOWN_KEY.test(line) || Boolean(NAMED.exec(line) && !EMPTY.test(NAMED.exec(line)[3]));
const secretName = file => ENV_FILE.test(path.basename(file)) || KEY_FILE.test(path.basename(file));
function hide(file, line) {
  if (KEY_FILE.test(path.basename(file))) return line.slice(0, 1) + '••••••••';
  if (ENV_FILE.test(path.basename(file))) return line.replace(/=.+$/, '=••••••••');
  return line.replace(new RegExp(KNOWN_KEY, 'g'), '••••••••').replace(new RegExp(NAMED, 'gi'), '$1$2••••••••$2');
}

/* What changed */

const hasSaves = root => git(root, ['rev-parse', '--verify', '-q', 'HEAD']).then(out => out.trim(), error => { if (error.noGit) throw error; return ''; });
function textOf(file) {
  try {
    const { size } = fs.lstatSync(file);
    if (!fs.lstatSync(file).isFile() || size > READABLE) return null;
    const bytes = fs.readFileSync(file);
    return bytes.includes(0) ? null : bytes.toString('utf8').replace(/\r\n/g, '\n');
  } catch { return null; }
}
const linesIn = text => text ? text.replace(/\n$/, '').split('\n') : [];

// { files: [{ path, kind, plus, minus, secret }], more, head, mark }. mark changes when one of the files does.
async function look({ root, scope }) {
  const only = ['--', path.relative(root, scope) || '.'];
  const [head, out] = await Promise.all([hasSaves(root), git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', ...only])]);
  const all = out.split('\0').filter(Boolean).map(line => ({ code: line.slice(0, 2), path: line.slice(3) }));
  if (all.some(f => /U|AA|DD/.test(f.code))) fail('Git is in the middle of joining two versions here. Finish that first.');
  const counted = new Map();
  if (head) for (const line of (await git(root, ['diff', 'HEAD', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', ...only])).split('\0').filter(Boolean)) {
    const [plus, minus, ...name] = line.split('\t');
    counted.set(name.join('\t'), { plus: Number(plus) || 0, minus: Number(minus) || 0 });
  }
  const hash = crypto.createHash('sha256').update(`${head}\n${scope}\n`);
  const files = [];
  for (const { code, path: name } of all.slice(0, MOST_FILES)) {
    const full = path.join(root, name);
    let now = null;
    try { now = fs.lstatSync(full); } catch {}
    hash.update(`${code}\t${name}\t${now ? `${now.size} ${now.mtimeMs}` : 'gone'}\n`);
    const kind = !now ? 'deleted' : !head || code === '??' || (code.includes('A') && !counted.get(name)?.minus) ? 'new' : 'changed';
    const text = kind === 'deleted' ? '' : textOf(full);
    const { plus, minus } = counted.get(name) || { plus: kind === 'new' ? linesIn(text).length : 0, minus: 0 };
    files.push({ path: name, kind, plus, minus, secret: kind !== 'deleted' && (secretName(name) || linesIn(text).some(hasSecret)) });
  }
  return { files, more: all.length - files.length, head, mark: hash.update(String(all.length)).digest('hex').slice(0, 24) };
}

// The lines of one file that are different, with + and - in front, and passwords hidden.
async function linesOf(root, { path: name, kind }, head) {
  const text = kind === 'new' ? textOf(path.join(root, name)) : null;
  if (kind === 'new' && text === null) return ['  (a picture, or another file without text)'];
  let lines = kind === 'new' ? linesIn(text).map(l => `+${l}`) : head ? (await git(root, ['diff', 'HEAD', '-U2', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', '--', name])).split('\n') : [];
  if (kind !== 'new') {
    const first = lines.findIndex(l => l.startsWith('@@'));
    lines = first < 0 ? ['  (a picture, or another file without text)'] : lines.slice(first).map(l => l.startsWith('@@') ? '  …' : l).filter((l, n) => l && !(n === 0 && l === '  …') && !l.startsWith('\\'));
  }
  const cut = lines.length > MOST_LINES;
  return [...lines.slice(0, MOST_LINES).map(l => hide(name, l.length > 600 ? `${l.slice(0, 600)}…` : l)), ...(cut ? [`  … and ${lines.length - MOST_LINES} more lines`] : [])];
}

async function pick(dir, chat, wanted) {
  const all = await projects(dir, chat);
  return { all, project: all.find(p => wanted && same(p.root) === same(wanted)) || all[0] || null };
}

// Everything that the window shows about one project.
async function state(dir, chat, wanted) {
  let all = [], project = null;
  try {
    ({ all, project } = await pick(dir, chat, wanted));
    const list = all.map(({ root, name, repo }) => ({ root, name, repo }));
    if (!project) { await git(dir, ['--version']); return { projects: [], root: '', files: [], more: 0 }; }
    if (!project.repo) { await git(dir, ['--version']); return { projects: list, root: project.root, name: project.name, repo: false, files: [], more: 0 }; }
    const now = await look(project);
    const [at, ...title] = now.head ? (await git(project.root, ['log', '-1', '--format=%ct%n%s'])).trim().split('\n') : [0];
    return { projects: list, root: project.root, name: project.name, repo: true, files: now.files, more: now.more, mark: now.mark, saved: now.head ? { at: Number(at) * 1000, name: title.join(' ') } : null };
  } catch (error) {
    if (error.noGit) return { projects: [], root: '', files: [], more: 0, problem: error.message };
    return { projects: all.map(({ root, name, repo }) => ({ root, name, repo })), root: project?.root || '', name: project?.name || '', repo: true, files: [], more: 0, problem: error.message };
  }
}

async function file(dir, chat, wanted, name) {
  const { project } = await pick(dir, chat, wanted);
  if (!project?.repo || same(project.root) !== same(wanted || '')) fail('Unknown project');
  const { files, head } = await look(project), found = files.find(f => f.path === name);
  if (!found) fail('This file did not change any more.');
  return linesOf(project.root, found, head);
}

// What the helper gets to read. A file with a password is only named.
async function forAI(dir, chat, wanted) {
  const { project } = await pick(dir, chat, wanted);
  if (!project?.repo) fail('There are no saves in this project yet, so there is nothing to compare with.');
  const { files, more, head, mark } = await look(project);
  if (!files.length) fail('Nothing changed since the last save.');
  const texts = [];
  let left = FOR_AI;
  for (const f of files) {
    const title = `### ${f.path} (${{ new: 'new file', changed: 'changed', deleted: 'deleted' }[f.kind]}, ${f.plus} lines added, ${f.minus} removed)`;
    let body = f.secret ? '(not shown: it may hold a password or key)' : left > 500 ? (await linesOf(project.root, f, head)).join('\n') : '(not shown: there was no room left)';
    if (body.length > Math.min(left, FOR_AI_FILE)) body = `${body.slice(0, Math.max(500, Math.min(left, FOR_AI_FILE)))}\n(cut off)`;
    left -= body.length;
    texts.push(`${title}\n${body}`);
  }
  return { root: project.root, name: project.name, mark, count: files.length, text: texts.join('\n\n') + (more ? `\n\n(${more} more files changed and are not listed)` : '') };
}

/* Saving */

const busy = new Set(); // one save at a time for each project

// The chosen files become one save. mark: what the user saw. If a file changed since, nothing is saved.
async function save(dir, chat, { root, files, note, mark }) {
  const { project } = await pick(dir, chat, root);
  if (!project?.repo || same(project.root) !== same(root || '')) fail('Unknown project');
  const name = String(note || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!name) fail('Give this save a name first.');
  if (!Array.isArray(files) || !files.length) fail('Choose at least one file.');
  if (busy.has(same(root))) fail('A save is already running.');
  busy.add(same(root));
  try {
    const now = await look(project);
    if (now.mark !== mark) fail('A file changed a moment ago. Look at the list again, then save.');
    const chosen = now.files.filter(f => files.includes(f.path));
    if (chosen.length !== new Set(files).size) fail('The list of files is not right any more. Look at it again, then save.');
    const list = chosen.map(f => `${f.path}\0`).join('');
    const from = ['--pathspec-from-file=-', '--pathspec-file-nul'];
    const known = (await git(project.root, ['ls-files', '-z'])).split('\0');
    const unknown = chosen.filter(f => f.kind === 'new' && !known.includes(f.path)).map(f => `${f.path}\0`).join('');
    // -N only makes them known, so when the save fails nothing else is different.
    if (unknown) await git(project.root, ['add', '-N', ...from], unknown);
    const email = await git(project.root, ['config', 'user.email']).catch(() => '');
    const who = email.trim() ? [] : ['-c', 'user.name=Lufas', '-c', 'user.email=lufas@localhost']; // Git wants a name. The user set none
    await git(project.root, [...who, 'commit', '-q', '--only', '-m', name, ...from], list);
    return { count: chosen.length, name };
  } finally { busy.delete(same(root)); }
}

// The user pressed "Start keeping saves" for a project without a repository.
async function begin(dir, chat, root) {
  const { project } = await pick(dir, chat, root);
  if (!project || project.repo || same(project.root) !== same(root || '')) fail('Unknown project');
  await git(project.root, ['init', '-q']);
  const file = path.join(project.root, '.gitignore');
  if (!fs.existsSync(file)) fs.writeFileSync(file, IGNORE);
}

/* The answer of the helper: see changes.md */

function readCheck(text) {
  const result = { title: '', what: '', name: '', files: {}, watch: [] };
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/^\s*(?:[-*•]\s+)?/, '').replace(/\*\*/g, '').trim();
    const found = /^(TITLE|WHAT|NAME|WATCH|FILE)\s*:?\s*(.*)$/.exec(line);
    if (!found?.[2]) continue;
    const [, key, value] = found;
    if (key === 'WATCH') { if (!/^(?:none|nothing)\b/i.test(value)) result.watch.push(value); }
    else if (key === 'FILE') { const one = /^[`"]?(.+?)[`"]?\s*:\s+(.+)$/.exec(value); if (one) result.files[one[1].replace(/\\/g, '/')] = one[2]; }
    else result[key.toLowerCase()] ||= value;
  }
  return result;
}

module.exports = { state, file, forAI, save, begin, readCheck };
