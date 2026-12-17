// Runs Qwen 4 through Strata. The graphics card holds one local model at a time,
// so this makes room first, and frees the card again when the model is not used.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// Where Strata and the model files are on this PC. Without them, Qwen 4 is not offered.
const HOME = process.env.TINKERDECK_STRATA || 'C:\\Strata';
const DATA = process.env.TINKERDECK_QWEN4 || 'E:\\colibri-models\\strata';
const COMMAND = path.join(HOME, 'terminal', 'current', 'bin', 'strata.cmd');
const PORT = Number(process.env.TINKERDECK_STRATA_PORT) || 5290;
const MODEL = 'qwen4-35b-a3b-gsq-rco-iq3_xxs-abliterated'; // the same name as in opencode.json
const LOG = path.join(HOME, 'start.log');
const IDLE_MINUTES = 10;
const CONFIG = process.env.LUFAS_CONFIG || path.join(__dirname, '..', 'config', 'opencode', 'opencode.json');
// The chat memory is set in one place, opencode.json. Add a model, On this PC changes it.
const context = () => { try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8')).provider.strata.models[MODEL].limit.context; } catch { return 65536; } };
const launchWith = () => ['launch', '--family', 'qwen4-35b-a3b', '--model', 'gsq-rco-iq3_xxs-abliterated',
  '--data-dir', DATA, '--context', String(context()), '--parallel', '1', '--vision', 'on', '--mtp', 'on',
  '--access', 'local', '--port', String(PORT), '--no-tui', '--yes'];
// Strata keeps everything else in its own folder. To remove it, delete HOME and DATA.
const ENV = { ...process.env, STRATA_DATA_DIR: HOME, STRATA_COMPONENTS_DIR: `${HOME}\\components`, STRATA_HOME: `${HOME}\\home`, LOCALAPPDATA: `${HOME}\\local`, STRATA_UPDATE_CHECK: '0' };

const wait = ms => new Promise(done => setTimeout(done, ms));
const installed = () => fs.existsSync(COMMAND) && fs.existsSync(DATA);
const models = () => installed() ? [MODEL] : [];

async function running() {
  try {
    const reply = await fetch(`http://127.0.0.1:${PORT}/v1/models`, { signal: AbortSignal.timeout(3000) });
    return reply.ok && (await reply.text()).includes(MODEL);
  } catch { return false; }
}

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

  async function start() {
    if (await running()) return;
    if (await busyWith('ollama')) throw new Error('Another chat is using a different local model. Wait until it finishes, then send again.');
    const loaded = await fetch(`${ollama}/api/ps`).then(r => r.json()).then(d => d.models || []).catch(() => []);
    for (const m of loaded) {
      await fetch(`${ollama}/api/generate`, { method: 'POST', body: JSON.stringify({ model: m.name, keep_alive: 0 }) }).catch(() => {});
    }
    if (loaded.length) await wait(3000);
    let over = false;
    run(launchWith(), LOG).ended.then(() => { over = true; });
    // The very first start checks every file and can take a few minutes.
    for (let i = 0; i < 300; i++) {
      if (await running()) return;
      if (over) break;
      await wait(2000);
    }
    throw new Error(`Qwen 4 did not start. The reason is in ${LOG}`);
  }

  async function stop() {
    if (!await running()) return;
    await run(['launch', '--stop']).ended;
    for (let i = 0; i < 20 && await running(); i++) await wait(1000);
    await wait(1500);
  }

  // Called before each message to a local model.
  function prepare(provider) {
    preparing++;
    const job = queue.then(async () => {
      if (provider === 'strata') {
        lastUsed = Date.now();
        await start();
        lastUsed = Date.now();
      } else if (await running()) {
        if (await busyWith('strata')) throw new Error('Another chat is using Qwen 4. Wait until it finishes, then send again.');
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
      else if (Date.now() - lastUsed > IDLE_MINUTES * 60000) await stop();
    }).catch(() => {});
  }, 60000).unref();

  return { prepare, starting, unload };
}

module.exports = { create, models, PORT };
