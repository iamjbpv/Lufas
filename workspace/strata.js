// Runs the models that Strata has on this PC, such as Qwen 4. The graphics card holds one local model at a time,
// so this makes room first, and frees the card again when the model is not used.
const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

// Where Strata and the model files are on this PC. Without them, Qwen 4 is not offered.
const HOME = process.env.TINKERDECK_STRATA || 'C:\\Strata';
const DATA = process.env.TINKERDECK_QWEN4 || 'E:\\colibri-models\\strata';
const COMMAND = path.join(HOME, 'terminal', 'current', 'bin', 'strata.cmd');
const PORT = Number(process.env.TINKERDECK_STRATA_PORT) || 5290;
const MODEL = 'qwen4-35b-a3b-gsq-rco-iq3_xxs-abliterated'; // the same name as in opencode.json
const NAME = 'Qwen 4 Uncensored';
const LOG = path.join(HOME, 'start.log');
const IDLE_MINUTES = 10;
const CONFIG = process.env.LUFAS_CONFIG || path.join(__dirname, '..', 'config', 'opencode', 'opencode.json');
// The chat memory is set in one place, opencode.json. Add a model, On this PC changes it.
const context = id => { try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8')).provider.strata.models[id].limit.context; } catch { return 65536; } };
const launchWith = model => ['launch', ...model.choose, '--data-dir', DATA, '--context', String(context(model.id)), '--parallel', '1',
  '--vision', model.pictures ? 'on' : 'off', ...(model.drafts ? ['--mtp', 'on'] : []), '--access', 'local', '--port', String(PORT), '--no-tui', '--yes'];
// Strata keeps everything else in its own folder. To remove it, delete HOME and DATA.
const ENV = { ...process.env, STRATA_DATA_DIR: HOME, STRATA_COMPONENTS_DIR: `${HOME}\\components`, STRATA_HOME: `${HOME}\\home`, LOCALAPPDATA: `${HOME}\\local`, STRATA_UPDATE_CHECK: '0' };

const wait = ms => new Promise(done => setTimeout(done, ms));
const installed = () => fs.existsSync(COMMAND) && fs.existsSync(DATA);

// Strata keeps one settings file for each model it has prepared: strata-<tag>.json. The tag starts with the family.
const PREPARED = path.join(HOME, 'install');
const FAMILIES = { 'qwen4-35b-a3b-': 'qwen4-35b-a3b', 'qwen36-': 'qwen36', 'ornith-1.5-35b-a3b-': 'ornith', 'hy4-flash-': 'hy4-flash', 'inkling-2-mini-': 'inkling-2-mini',
  'ling-3.2-air-': 'ling-3.2-air', 'swift-': 'swift', 'coder-': 'coder', 'unsloth-': 'unsloth', 'gyro-': 'gyro' };
const SAFE = /^[a-z0-9][a-z0-9._-]*$/i; // these names become part of a command

// The most tokens the model can remember, from the start of its file. 0 when it is not there.
const limits = new Map();
function limitOf(file) {
  if (!limits.has(file)) {
    let limit = 0;
    try {
      const start = Buffer.alloc(262144), open = fs.openSync(file, 'r');
      try { fs.readSync(open, start, 0, start.length, 0); } finally { fs.closeSync(open); }
      const key = '.context_length', at = start.indexOf(key) + key.length;
      if (at >= key.length && start.readUInt32LE(at) === 4) limit = start.readUInt32LE(at + 4); // 4: a whole number follows
    } catch {}
    limits.set(file, limit);
  }
  return limits.get(file);
}

function readPrepared(file) {
  try {
    const tag = /^strata-(.+)\.json$/.exec(file)[1];
    const info = JSON.parse(fs.readFileSync(path.join(PREPARED, file), 'utf8').replace(/^\uFEFF/, ''));
    const id = info.model_name, args = info.args || [];
    if (!SAFE.test(tag) || !SAFE.test(id)) return null;
    const weights = args[args.indexOf('--native') + 1];
    if (args.includes('--native') && !fs.existsSync(weights)) return null; // its files were deleted
    const start = Object.keys(FAMILIES).find(name => tag.startsWith(name)) || '';
    return {
      id, name: id === MODEL ? NAME : String(info.display_name || id).slice(0, 80),
      choose: info.custom ? ['--model', tag] : ['--family', FAMILIES[start] || 'qwen', '--model', tag.slice(start.length)],
      pictures: Boolean(info.vision) || args.includes('--vision'), drafts: info.qwen4_mtp_mode === 'on',
      context: Number(args[args.indexOf('--max-context') + 1]) || 32768,
      most: args.includes('--native') ? limitOf(weights) : 0,
      spills: args.includes('--kv-resident'), // a long chat goes in normal memory, not on the card
    };
  } catch { return null; }
}
function list() {
  if (!installed()) return [];
  let files = [];
  try { files = fs.readdirSync(PREPARED).filter(name => /^strata-.+\.json$/.test(name)); } catch {}
  const found = files.map(readPrepared).filter(Boolean);
  // Qwen 4 is offered before its first start too. Strata then prepares it.
  if (!found.some(m => m.id === MODEL)) found.unshift({ id: MODEL, name: NAME, choose: ['--family', 'qwen4-35b-a3b', '--model', 'gsq-rco-iq3_xxs-abliterated'], pictures: true, drafts: true, context: 65536, most: 0, spills: true });
  return found.sort((a, b) => (b.id === MODEL) - (a.id === MODEL));
}
const models = () => list().map(m => m.id);
const nameOf = id => list().find(m => m.id === id)?.name || NAME;

// Puts the models that Strata has in opencode.json, so they are in the menu. This must be done before the engine starts.
function addToMenu(file = CONFIG) {
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  const menu = config.provider.strata.models;
  const fresh = list().filter(m => !menu[m.id]);
  if (!fresh.length) return;
  for (const m of fresh) {
    const output = Math.min(32000, Math.floor(m.context / 4)); // opencode summarizes when only this much room is left
    menu[m.id] = {
      name: m.name, attachment: m.pictures, reasoning: true, tool_call: true, interleaved: { field: 'reasoning_content' },
      modalities: { input: m.pictures ? ['text', 'image'] : ['text'], output: ['text'] },
      limit: { context: m.context, output }, options: { reasoning_budget_tokens: Math.min(12000, Math.floor(output * 0.4)) },
    };
  }
  fs.writeFileSync(`${file}.new`, JSON.stringify(config, null, 2) + '\n');
  fs.renameSync(`${file}.new`, file);
}

// The id of the model Strata runs now, or '' when it is not running.
async function running() {
  try {
    const reply = await fetch(`http://127.0.0.1:${PORT}/v1/models`, { signal: AbortSignal.timeout(3000) });
    return reply.ok ? (await reply.json()).data[0].id : '';
  } catch { return ''; }
}

// Does any program use Strata's port? A busy model can be slow to answer running(), but its port is still taken.
const portTaken = () => new Promise(done => {
  const socket = net.connect(PORT, '127.0.0.1');
  const say = taken => { socket.destroy(); done(taken); };
  socket.once('connect', () => say(true));
  socket.once('error', () => say(false));
  socket.setTimeout(3000, () => say(true));
});

function run(args, log) {
  const out = log ? fs.openSync(log, 'w') : 'ignore';
  const child = spawn('cmd.exe', ['/d', '/c', COMMAND, ...args], { env: ENV, windowsHide: true, stdio: ['ignore', out, out] });
  if (log) fs.closeSync(out);
  const ended = new Promise(done => { child.once('exit', done); child.once('error', () => done(1)); });
  return { ended };
}

// busyWith(provider) tells whether a chat is being answered by that provider now.
function create({ ollama, busyWith }) {
  let lastUsed = 0;
  let preparing = 0;
  let lastReady = 0;
  let queue = Promise.resolve();

  async function start(id) {
    const model = list().find(m => m.id === id);
    const now = await running();
    if (now === id) return;
    if (now) {
      if (await busyWith('strata')) throw new Error(`Another chat is using ${nameOf(now)}. Wait until it finishes, then send again.`);
      await stop();
    }
    if (await busyWith('ollama')) throw new Error('Another chat is using a different local model. Wait until it finishes, then send again.');
    const loaded = await fetch(`${ollama}/api/ps`).then(r => r.json()).then(d => d.models || []).catch(() => []);
    for (const m of loaded) {
      await fetch(`${ollama}/api/generate`, { method: 'POST', body: JSON.stringify({ model: m.name, keep_alive: 0 }) }).catch(() => {});
    }
    if (loaded.length) await wait(3000);
    if (await portTaken()) throw new Error(`${nameOf(id)} cannot start, because another program is using port ${PORT}. Close that program, or restart your PC, then send again.`);
    let over = false;
    run(launchWith(model), LOG).ended.then(() => { over = true; });
    // The very first start checks every file and can take a few minutes.
    for (let i = 0; i < 300; i++) {
      if (await running() === id) return;
      if (over) break;
      await wait(2000);
    }
    throw new Error(`${nameOf(id)} did not start. The reason is in ${LOG}`);
  }

  async function stop() {
    const now = await running();
    if (!now) return;
    await run(['launch', '--stop']).ended;
    // Strata cannot close a model that was started where it does not see it (STRATA.md). Never go on as if it had.
    for (let i = 0; await portTaken(); i++) {
      if (i >= 20) throw new Error(`${nameOf(now)} did not close, so there is no room for another model. Close it in the program that started it, or restart your PC, then send again.`);
      await wait(1000);
    }
    await wait(1500);
  }

  // Called before each message to a local model.
  function prepare(provider, model) {
    const id = models().includes(model) ? model : MODEL;
    preparing++;
    const job = queue.then(async () => {
      if (provider === 'strata') {
        lastUsed = Date.now();
        await start(id);
        lastUsed = Date.now();
        return;
      }
      const now = await running();
      if (now) {
        if (await busyWith('strata')) throw new Error(`Another chat is using ${nameOf(now)}. Wait until it finishes, then send again.`);
        await stop();
      }
    });
    queue = job.catch(() => {}).then(() => { preparing--; lastReady = Date.now(); });
    return job;
  }

  // True while a message is about to be sent, before its chat counts as busy.
  const starting = () => preparing > 0 || Date.now() - lastReady < 5000;

  // Frees the graphics card for a 3D job.
  function unload() {
    const job = queue.then(stop);
    queue = job.catch(() => {});
    return job;
  }

  setInterval(() => {
    queue = queue.then(async () => {
      if (!await running()) return;
      if (!lastUsed || await busyWith('strata')) lastUsed = Date.now();
      else if (Date.now() - lastUsed > IDLE_MINUTES * 60000) {
        lastUsed = Date.now(); // when it does not close, try again later and not every minute
        await stop();
      }
    }).catch(() => {});
  }, 60000).unref();

  return { prepare, starting, unload };
}

module.exports = { create, list, models, addToMenu, PORT };
if (require.main === module) addToMenu(); // from start.cmd
