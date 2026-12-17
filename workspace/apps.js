// The apps the AI builds: which ones run, their messages, and starting or stopping them.
// The AI starts apps itself. To start one again, this file reads the command that Windows shows for the running app.
// The page never sends a command, only a port number and a folder.
'use strict';

const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RUNNERS = /^(node|bun|deno|python|pythonw|python3|py)(\.exe)?$/i;
// On a PC without Node.js, the installed Lufas itself runs the AI's JavaScript apps: see desktop/node.
const isLufas = exe => Boolean(process.versions.electron) && path.resolve(exe).toLowerCase() === process.execPath.toLowerCase();
const isRunner = exe => RUNNERS.test(path.basename(exe)) || isLufas(exe);
const SCRIPT = /\.(m?js|cjs|m?ts|py)$/i;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const run = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { windowsHide: true, timeout: 10000 }, (error, out) => error ? reject(error) : resolve(out));
});

// port -> process id, for every program that is listening.
async function listening() {
  const found = new Map();
  for (const m of (await run('netstat', ['-ano'])).matchAll(/^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)/gm)) found.set(Number(m[1]), Number(m[2]));
  return found;
}

// What Windows knows about a program. It never changes, so it is asked once.
const programs = new Map(); // process id -> { exe, command, since }
async function programOf(pid) {
  if (programs.has(pid)) return programs.get(pid);
  const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; '
    + `Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}" | Select-Object ExecutablePath, CommandLine, @{ n = 'Since'; e = { $_.CreationDate.ToUniversalTime().ToString('o') } } | ConvertTo-Json`]);
  if (!out.trim()) return null;
  const { ExecutablePath, CommandLine, Since } = JSON.parse(out);
  const program = { exe: ExecutablePath || '', command: CommandLine || '', since: Date.parse(Since) || 0 };
  programs.set(pid, program);
  if (programs.size > 100) programs.delete(programs.keys().next().value);
  return program;
}

const inside = (file, dir) => path.resolve(file).toLowerCase().startsWith(path.resolve(dir).toLowerCase() + path.sep);
const isFile = file => { try { return fs.statSync(file).isFile(); } catch { return false; } };

// How to start this app again: { exe, args, cwd }, or null when that cannot be told for sure.
// Windows does not say in which folder a program was started, so it is found through the script's own place.
function planOf({ exe, command }, dir, port) {
  if (!exe || !isRunner(exe)) return null;
  const args = /^\s*(?:"[^"]*"|\S+)\s*([\s\S]*)$/.exec(command)?.[1].trim() || '';
  const script = [...args.matchAll(/"([^"]*)"|(\S+)/g)].map(m => m[1] ?? m[2]).find(word => SCRIPT.test(word));
  if (!script) return null;
  if (path.isAbsolute(script)) {
    if (!isFile(script) || !inside(script, dir)) return null;
    const tool = script.search(/[\\/]node_modules[\\/]/i); // such as vite, which is started in the app's folder
    return { exe, args, cwd: tool > 0 ? script.slice(0, tool) : dir };
  }
  let places = [dir];
  try { places.push(...fs.readdirSync(path.join(dir, 'apps'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(dir, 'apps', d.name))); } catch {}
  places = places.filter(place => isFile(path.join(place, script)) && inside(path.join(place, script), dir));
  if (places.length > 1) {
    places = places.filter(place => {
      try { return new RegExp(`\\b${port}\\b`).test(fs.readFileSync(path.join(place, script), 'utf8')); } catch { return false; }
    });
  }
  return places.length === 1 ? { exe, args, cwd: places[0] } : null;
}

/* Messages. AGENTS.md tells the AI to send them to these two files. So does start() below. */

const logFiles = port => ['', '-errors'].map(kind => path.join(os.tmpdir(), `lufas-${port}${kind}.log`));
// Programs also write normal messages to the error file, so the words decide.
const LOOKS_WRONG = /\b(?:[A-Z]\w*)?(?:Error|Exception)\b|^Traceback|\bUncaught\b|\bUnhandled|\bfatal\b|\bERROR\b|\berror:|\bE(?:ADDRINUSE|ACCES|NOENT|CONNREFUSED)\b/;

function tail(file, since) {
  let handle;
  try {
    handle = fs.openSync(file, 'r');
    const { size, mtimeMs } = fs.fstatSync(handle);
    if (mtimeMs < since - 5000) return null; // left over from an earlier app on this port
    const bytes = Buffer.alloc(Math.min(size, 65536));
    fs.readSync(handle, bytes, 0, bytes.length, size - bytes.length);
    const lines = bytes.toString('utf8').replace(/\x1b\[[\d;?]*[A-Za-z]/g, '').split(/\r?\n/);
    if (size > bytes.length) lines.shift(); // the first line was cut
    return lines.map(line => line.trimEnd()).filter(Boolean).slice(-200).map(text => ({ text: text.slice(0, 1000), error: LOOKS_WRONG.test(text) }));
  } catch { return null; } finally { if (handle !== undefined) fs.closeSync(handle); }
}
function messages(port, since) {
  const [normal, wrong] = logFiles(port).map(file => tail(file, since));
  const lines = [...normal || [], ...wrong || []];
  return { recorded: Boolean(since && (normal || wrong)), lines, errors: lines.filter(line => line.error).length };
}

/* Looking, stopping and starting */

const known = new Map(); // `${dir}|${port}` -> { plan, since }, so a stopped app can be started again
const keyOf = (port, dir) => `${path.resolve(dir).toLowerCase()}|${port}`;

async function look(port, dir) {
  const pid = (await listening()).get(port);
  const program = pid ? await programOf(pid).catch(() => null) : null;
  if (program) known.set(keyOf(port, dir), { plan: planOf(program, dir, port), since: program.since });
  return { pid, program, ...known.get(keyOf(port, dir)) };
}

async function state(port, dir) {
  const { pid, plan, since } = await look(port, dir);
  return { running: Boolean(pid), canStart: Boolean(plan), ...messages(port, since || 0) };
}

async function until(test, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(250)) if (await test()) return true;
  return false;
}

async function stop(port, dir) {
  const { pid, program } = await look(port, dir);
  if (!pid) return;
  // Only programs that run the user's own code. Never this workspace, opencode or the AI models.
  if (pid === process.pid || !program || !isRunner(program.exe)) {
    throw new Error('This program was not started as an app, so it is not stopped from here.');
  }
  await run('taskkill', ['/PID', String(pid), '/T', '/F']).catch(() => {});
  if (!await until(async () => !(await listening()).has(port), 6000)) throw new Error('The app did not stop.');
}

async function start(port, dir) {
  const app = known.get(keyOf(port, dir));
  if (!app?.plan) throw new Error('It is not clear how this app was started. Ask the AI to start it.');
  if ((await listening()).has(port)) throw new Error(`Port ${port} is already in use.`);
  const { exe, args, cwd } = app.plan;
  const [out, err] = logFiles(port).map(file => fs.openSync(file, 'w'));
  app.since = Date.now();
  let ended = false;
  try {
    const child = spawn(exe, args ? [args] : [], {
      argv0: `"${exe}"`, // the path can have a space, as in Program Files
      cwd, env: { ...process.env, PORT: String(port), ...(isLufas(exe) && { ELECTRON_RUN_AS_NODE: '1' }) }, stdio: ['ignore', out, err],
      windowsHide: true, windowsVerbatimArguments: true, detached: true, // keeps running when this program closes
    });
    child.on('error', () => { ended = true; });
    child.on('exit', () => { ended = true; });
    child.unref();
  } finally { fs.closeSync(out); fs.closeSync(err); }
  await until(async () => ended || (await listening()).has(port), 15000);
  if (ended && !(await listening()).has(port)) throw new Error('The app stopped right after it started.');
}

// One thing at a time for each app, also when the button is pressed twice.
const working = new Map();
function act(action, port, dir) {
  const job = (working.get(port) || Promise.resolve()).catch(() => {}).then(async () => {
    if (action !== 'start') await stop(port, dir);
    if (action !== 'stop') await start(port, dir);
  });
  working.set(port, job);
  return job.finally(() => { if (working.get(port) === job) working.delete(port); });
}

module.exports = { listening, state, act, planOf, LOOKS_WRONG };
