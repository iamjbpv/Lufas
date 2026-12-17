// "Add a model": finds the chat models Ollama has, downloads new ones, tests them, and puts them in the AI menu.
// One model is added at a time. Nothing is downloaded or deleted before the user presses a button.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const online = require('./online.js');

const CONFIG = process.env.LUFAS_CONFIG || path.join(__dirname, '..', 'config', 'opencode', 'opencode.json');
const LIST = path.join(__dirname, 'chatmodels.json'); // the models on the Download tab, best first
const OURS = 'lufas-'; // Lufas's own versions of models. They share the files of the original.
const GB = 1e9;
const CONTEXTS = [65536, 49152, 32768]; // tokens of chat memory, best first
const SIZES = [32768, 65536, 98304, 131072, 262144]; // the chat memory a user can choose
const NAME = /^[a-z0-9][\w.-]*(\/[\w.-]+){0,3}(:[\w.-]+)?$/i;

const wait = ms => new Promise(done => setTimeout(done, ms));
const plain = name => name.replace(/:latest$/, '');
const ourName = name => (OURS + plain(name).toLowerCase().replace(/[^a-z0-9.]+/g, '-')).slice(0, 80);
const readConfig = () => JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
const inMenu = provider => { try { return Object.keys(readConfig().provider?.[provider]?.models || {}); } catch { return []; } };
const modelsOf = provider => { try { return Object.entries(readConfig().provider?.[provider]?.models || {}); } catch { return []; } };
const readList = () => JSON.parse(fs.readFileSync(LIST, 'utf8'));

// Turns what people paste (a page address or a command) into a name Ollama understands.
function cleanName(text) {
  const name = String(text || '').trim()
    .replace(/^ollama\s+(run|pull)\s+/i, '')
    .replace(/^(https?:\/\/)?(www\.)?ollama\.com\/(library\/)?/i, '')
    .replace(/^(https?:\/\/)?(www\.)?huggingface\.co\//i, 'hf.co/')
    .replace(/^https?:\/\//i, '').replace(/[?#].*$/, '').replace(/\/(tree|blob)\/.*$/, '').replace(/\/+$/, '');
  if (/^[\w.-]+\/[\w.-]*gguf/i.test(name)) return cleanName(`hf.co/${name}`); // a Hugging Face name without its site
  if (!NAME.test(name) || name.length > 200 || name.toLowerCase().startsWith(OURS)) throw new Error('That is not a model name. Example: gemma4:12b');
  if (/[:-]cloud$/i.test(name)) throw new Error('That model runs online, not on this PC.');
  return name;
}

// How well a model of this size should run. Only a guess: the test measures it.
// Models made of "experts" use a small part at a time, so they stay fast when they do not fit on the card.
function rate(size, experts, pc) {
  const need = size + 2;
  if (need > pc.card + pc.memory * 0.6) return 'big';
  if (pc.card && need <= (experts ? pc.card * 1.6 : pc.card)) return 'good';
  return 'slow';
}

// Picks the chat memory, so that the model and its memory fit on the card when possible.
function chooseContext(info, size, pc) {
  const of = key => Object.entries(info || {}).find(([k]) => k.endsWith(key))?.[1];
  const most = Number(of('.context_length')) || CONTEXTS[0];
  const layers = Number(of('.block_count')), heads = Number(of('.attention.head_count')), width = Number(of('.embedding_length'));
  const kv = of('.attention.head_count_kv');
  const shared = Array.isArray(kv) ? Math.max(...kv) : Number(kv) || heads;
  const key = Number(of('.attention.key_length')) || width / heads, value = Number(of('.attention.value_length')) || key;
  const perToken = layers * shared * (key + value) * 2 || 100000; // bytes
  const experts = Number(of('.expert_count')) > 0;
  const fits = CONTEXTS.find(n => n <= most && size + (n * perToken) / GB + 1 <= pc.card);
  return fits || (experts && rate(size, true, pc) === 'good' && CONTEXTS.find(n => n <= most)) || Math.min(CONTEXTS[CONTEXTS.length - 1], most);
}

// The same for a model in Strata. Where a long chat goes in normal memory, 128K costs little.
const chooseForStrata = (model, pc) => Math.min(model.spills && pc.memory >= 24 ? 131072 : 65536, model.most || Infinity);

// Room for one answer, thinking included: a quarter of the chat memory, and not more than opencode allows.
const answerSize = context => Math.min(32000, Math.floor(context / 4));

// deps: ollama and opencode (addresses), port (of this page), readGpu, readFolders, anyBusy, prepare(provider), unloadStrata, cardTaken, builtIn
function create(deps) {
  const { ollama, opencode } = deps;
  let job = null; // the model being added now, or the last result
  let stopJob = null;
  let reading = null;
  const details = new Map(); // model digest -> what it can do

  async function ask(route, body, { method = 'POST', timeout = 20000, signal } = {}) {
    const signals = [signal, timeout && AbortSignal.timeout(timeout)].filter(Boolean);
    const res = await fetch(`${ollama}${route}`, {
      method, signal: signals.length ? AbortSignal.any(signals) : undefined,
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Ollama answered ${res.status}`);
    return res;
  }

  // Reads Ollama's answers that come in many small parts, one JSON line each.
  async function* lines(res) {
    const text = new TextDecoder();
    let rest = '';
    for await (const part of res.body) {
      rest += text.decode(part, { stream: true });
      const all = rest.split('\n');
      rest = all.pop();
      for (const line of all) if (line.trim()) yield JSON.parse(line);
    }
    if (rest.trim()) yield JSON.parse(rest);
  }

  /* This PC */

  const modelFolder = () => process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models');
  const program = () => path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama app.exe');
  const missingDrive = () => { const { root } = path.parse(path.resolve(modelFolder())); return fs.existsSync(root) ? '' : root.replace(/\\$/, ''); };

  function freeSpace() {
    let folder = path.resolve(modelFolder());
    while (!fs.existsSync(folder) && path.dirname(folder) !== folder) folder = path.dirname(folder);
    try { const { bsize, bavail } = fs.statfsSync(folder); return Math.floor((bsize * bavail) / GB); } catch { return null; }
  }

  async function readPc() {
    const gpu = await deps.readGpu().catch(() => null);
    return { name: gpu?.name.replace(/^NVIDIA (GeForce )?/, '') || '', card: gpu?.memory || 0, memory: Math.round(os.totalmem() / 1024 ** 3), free: freeSpace() };
  }

  /* Models on this PC */

  async function look(model) {
    if (!details.has(model.digest)) {
      const about = await (await ask('/api/show', { model: model.name })).json();
      details.set(model.digest, {
        tools: (about.capabilities || []).includes('tools'), pictures: (about.capabilities || []).includes('vision'),
        parent: plain(about.details?.parent_model || ''), thinks: (about.capabilities || []).includes('thinking'), chats: !about.capabilities || about.capabilities.includes('completion'),
        experts: Object.entries(about.model_info || {}).some(([k, v]) => k.endsWith('.expert_count') && v > 0), info: about.model_info,
      });
    }
    return details.get(model.digest);
  }

  const niceName = name => readList().find(m => m.id === plain(name))?.name || plain(name).replace(/^hf\.co\/(?:[^/]+\/)?/, '');

  async function listLocal(pc) {
    const { models } = await (await ask('/api/tags', null, { method: 'GET', timeout: 5000 })).json();
    const inMenu = readConfig().provider?.ollama?.models || {};
    const names = new Set(models.map(m => plain(m.name)));
    // A model made from another one, such as qwen3.6-agent, takes the place of its original.
    const parents = new Set();
    for (const model of models) {
      const name = plain(model.name);
      if (inMenu[name] && !name.startsWith(OURS)) parents.add((await look(model).catch(() => null))?.parent);
    }
    const found = [];
    for (const model of models) {
      const name = plain(model.name);
      const ours = name.startsWith(OURS);
      // Lufas's own version is shown as its original, when that is still there.
      if (ours && (!inMenu[name] || [...names].some(n => !n.startsWith(OURS) && ourName(n) === name))) continue;
      if (parents.has(name)) continue;
      const skills = await look(model).catch(() => null);
      if (!skills?.chats || model.remote_host) continue;
      const id = inMenu[name] ? name : inMenu[ourName(name)] ? ourName(name) : '';
      found.push({
        id: name, name: id ? inMenu[id].name.replace(/ \(chat only\)$/, '') : niceName(name), size: Math.round(model.size / GB * 10) / 10,
        tools: skills.tools && !(id && inMenu[id].tool_call === false), pictures: skills.pictures, rating: rate(model.size / GB, skills.experts, pc),
        menuId: id, mine: id.startsWith(OURS), hasOriginal: !ours, recommended: chooseContext(skills.info, model.size / GB, pc), most: Number(Object.entries(skills.info || {}).find(([k]) => k.endsWith('.context_length'))?.[1]) || 0,
      });
    }
    return found.sort((a, b) => Boolean(b.menuId) - Boolean(a.menuId) || a.name.localeCompare(b.name));
  }

  // Names of Ollama's models, read from its folder while it is closed.
  function onDisk() {
    const root = path.join(modelFolder(), 'manifests');
    const found = [];
    const walk = (folder, parts) => {
      for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
        if (item.isDirectory()) walk(path.join(folder, item.name), [...parts, item.name]);
        else if (parts.length > 1) found.push(plain(`${parts.join('/')}:${item.name}`.replace(/^registry\.ollama\.ai\/(library\/)?/, '')));
      }
    };
    try { walk(root, []); } catch {}
    return found;
  }
  const canWake = () => !missingDrive() && fs.existsSync(program());

  // The short reason for the AI menu.
  function whyOff() {
    const drive = missingDrive();
    return drive ? `Its drive ${drive} is not connected` : fs.existsSync(program()) ? 'Ollama is closed' : 'Ollama is not installed';
  }

  async function readState() {
    const pc = await readPc();
    let local = [], off = '', canStart = false;
    try { local = await listLocal(pc); } catch {
      const drive = missingDrive();
      if (drive) off = `Ollama keeps its models on drive ${drive}, and that drive is not connected. Connect it and start Ollama, or choose another folder in Ollama's settings.`;
      else if (fs.existsSync(program())) { off = 'Ollama is not running. Lufas needs it to find and download models.'; canStart = true; }
      else off = 'Ollama is not installed. Get it from ollama.com, then come back here.';
    }
    const have = new Set(local.map(m => m.id));
    const more = readList().filter(m => !have.has(m.id)).map(m => ({ ...m, rating: rate(m.size, m.experts, pc) }));
    const { provider = {} } = readConfig();
    const all = [...deps.builtIn(), ...local].map(m => {
      const context = (provider[m.builtIn ? 'strata' : 'ollama']?.models?.[m.menuId] || {}).limit?.context;
      if (!context) return m;
      const recommended = m.builtIn ? chooseForStrata(m, pc) : m.recommended || 0; // 0: Ollama is closed
      const sizes = [...new Set([...SIZES.filter(n => n <= (m.most || SIZES.at(-1))), context, recommended])].filter(Boolean).sort((a, b) => a - b);
      return { ...m, context, recommended, sizes };
    });
    const suggested = more.find(m => m.rating === 'good') || [...more].reverse().find(m => m.rating === 'slow');
    return { pc, local: all, suggested: suggested || null, more: more.filter(m => m !== suggested), off, canStart };
  }

  // Several pages may ask at once, so they share one answer.
  async function state() {
    reading ||= readState().finally(() => { reading = null; });
    return { ...await reading, job, waiting: later, companies: online.companies().map(c => {
      const models = modelsOf(online.PREFIX + c.id);
      return { ...c, added: models.map(([id]) => id), models: models.map(([id, m]) => ({ id, name: m.name, free: !m.cost?.input && !m.cost?.output && !/price not known/.test(m.name) })) };
    }) };
  }

  /* Looking up a model that is not on this PC */

  async function lookUp(text) {
    const id = cleanName(text);
    const [base, tag = 'latest'] = id.split(':');
    const parts = base.split('/');
    const site = parts.length > 2 || parts[0] === 'hf.co' ? parts.shift() : 'registry.ollama.ai';
    if (!['registry.ollama.ai', 'hf.co'].includes(site)) throw new Error('Lufas can look up models from Ollama and Hugging Face only.');
    const repo = parts.length === 1 ? `library/${parts[0]}` : parts.join('/');
    let res;
    try {
      res = await fetch(`https://${site}/v2/${repo}/manifests/${tag}`, { headers: { Accept: 'application/vnd.docker.distribution.manifest.v2+json' }, signal: AbortSignal.timeout(15000) });
    } catch { throw new Error('The site did not answer. Check your internet connection.'); }
    if (res.status >= 500) throw new Error('The site has a problem right now. Try again later.');
    if (!res.ok) throw new Error(`No model called "${id}" was found.${site === 'hf.co' ? ' It must be a GGUF model.' : ''}`);
    const manifest = await res.json().catch(() => ({}));
    const size = Math.round((manifest.layers || []).reduce((sum, l) => sum + (l.size || 0), 0) / GB * 10) / 10;
    if (!size) throw new Error(`"${id}" cannot be downloaded.`);
    return { id, name: niceName(id), size, about: 'Lufas checks what it can do after the download', rating: rate(size, false, await readPc()) };
  }

  /* Adding a model */

  const running = () => Boolean(job) && ['download', 'setup', 'test', 'add'].includes(job.step);
  const testing = () => job?.step === 'test' && !job.waiting;

  async function download(signal) {
    const sizes = new Map();
    const started = Date.now();
    let first = 0;
    for await (const line of lines(await ask('/api/pull', { model: job.source }, { timeout: 0, signal }))) {
      if (line.error) throw new Error(line.error);
      if (!line.total) continue;
      sizes.set(line.digest, [line.completed || 0, line.total]);
      const all = [...sizes.values()];
      job.done = all.reduce((sum, [done]) => sum + done, 0);
      job.total = Math.max(job.size * GB, all.reduce((sum, [, total]) => sum + total, 0));
      first ||= job.done; // what was already here from an earlier try
      const seconds = (Date.now() - started) / 1000;
      if (seconds > 5 && job.done > first) job.left = Math.round((job.total - job.done) / ((job.done - first) / seconds));
    }
  }

  async function setUp(signal) {
    const { models } = await (await ask('/api/tags', null, { method: 'GET' })).json();
    const model = models.find(m => plain(m.name) === plain(job.source));
    if (!model) throw new Error('Ollama did not keep the model. Try again.');
    const skills = await look(model);
    if (!skills.chats) throw new Error('This model cannot chat.');
    job.size = Math.round(model.size / GB * 10) / 10;
    Object.assign(job, { tools: skills.tools, pictures: skills.pictures, thinks: skills.thinks, context: chooseContext(skills.info, model.size / GB, await readPc()) });
    for await (const line of lines(await ask('/api/create', { model: job.id, from: job.source, parameters: { num_ctx: job.context } }, { timeout: 600000, signal }))) {
      if (line.error) throw new Error(line.error);
    }
  }

  // Waits for something in the way to finish. why() gives the reason, or '' when the way is free.
  async function waitFor(why, signal) {
    for (;;) {
      const reason = await why();
      signal.throwIfAborted();
      job.waiting = reason;
      if (!reason) return;
      await wait(3000);
    }
  }

  const cardInUse = async () => {
    if (deps.cardTaken()) return 'Waiting until the 3D AI is ready.';
    if (await deps.anyBusy()) return 'Waiting until no chat is working.';
    try { await deps.prepare('ollama'); return ''; } catch (error) { return error.message; }
  };

  const TOOLS = [
    { type: 'function', function: { name: 'read_file', description: 'Reads a text file.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
    { type: 'function', function: { name: 'write_file', description: 'Replaces the whole text of a file.', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } } },
  ];

  // The file in this test exists only here, so the model cannot change anything on the PC.
  async function tryTools(signal) {
    let note = 'The house is old.\nThe door is blue.\n', read = false;
    const messages = [
      { role: 'system', content: 'You work with files. Use the tools to read and change them. Do not ask questions.' },
      { role: 'user', content: 'In the file note.txt, change the colour of the door to green. Keep the rest of the file the same.' },
    ];
    for (let turn = 0; turn < 6; turn++) {
      const said = { role: 'assistant', content: '', tool_calls: [] };
      for await (const line of lines(await ask('/api/chat', { model: job.id, messages, tools: TOOLS, stream: true, keep_alive: '2m', options: { num_predict: 4000 } }, { timeout: 600000, signal }))) {
        if (line.error) throw new Error(line.error);
        said.content += line.message?.content || '';
        if (line.message?.tool_calls) said.tool_calls.push(...line.message.tool_calls);
        if (line.done && line.eval_duration && line.eval_count > 10) job.speed = Math.round(line.eval_count / (line.eval_duration / 1e9));
      }
      messages.push(said);
      if (!said.tool_calls.length) return read ? 'It read the test file but did not change it.' : 'It answered without opening the test file.';
      for (const call of said.tool_calls) {
        const { name, arguments: given = {} } = call.function || {};
        let answer = 'Unknown tool';
        if (name === 'read_file') { read = true; answer = note; }
        if (name === 'write_file') { note = String(given.content ?? ''); answer = 'Saved'; }
        messages.push({ role: 'tool', tool_name: name, content: answer });
      }
      if (/door is green/i.test(note) && /house is old/i.test(note)) return '';
    }
    return 'It did not change the test file correctly.';
  }

  async function test(signal) {
    const { id } = job;
    if (!job.tools) return 'Its maker did not teach it to use tools.';
    await waitFor(cardInUse, signal);
    try {
      let why = await tryTools(signal);
      if (why) why = await tryTools(signal); // models vary, so one bad answer is not enough
      return why;
    } finally { // makes room on the card for the next model
      await ask('/api/generate', { model: id, keep_alive: 0 }).catch(() => {});
    }
  }

  // opencode reads its settings again only when they change through its own address.
  // That also stops running answers, so wait until every chat is idle.
  async function tellOpencode(change) {
    const res = await fetch(`${opencode}/global/config`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change), signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error('The AI menu could not be changed. Restart Lufas and try again.');
  }

  async function addToMenu(signal) {
    job.step = 'add';
    await waitFor(async () => await deps.anyBusy() ? 'Waiting until no chat is working.' : '', signal);
    await tellOpencode({ provider: { ollama: { models: { [job.id]: {
      name: job.name, attachment: job.pictures, reasoning: job.thinks, tool_call: !job.why,
      modalities: { input: job.pictures ? ['text', 'image'] : ['text'], output: ['text'] },
      limit: { context: job.context, output: Math.min(20480, Math.floor(job.context / 4)) },
    } } } } });
    job.step = 'done';
  }

  // Runs the steps in the background. The page asks for the state to see how far they are.
  function run(...steps) {
    const stop = stopJob = new AbortController();
    const mine = job;
    (async () => {
      try { for (const step of steps) { stop.signal.throwIfAborted(); await step(stop.signal); } } catch (error) {
        if (job !== mine) return;
        if (stop.signal.aborted) job = null;
        else Object.assign(job, { failedAt: job.step, step: 'failed', error: friendly(error) });
      }
      if (job === mine && job) job.waiting = '';
    })();
  }

  function friendly(error) {
    const said = String(error.message || error);
    if (/fetch failed|ECONNREFUSED|terminated/i.test(said)) return 'Ollama stopped answering. Check that it is running, then try again.';
    if (/no space|not enough space/i.test(said)) return 'There is not enough free space for this model.';
    if (/requires more system memory|out of memory/i.test(said)) return 'This PC does not have enough free memory for this model.';
    if (/timeout|timed out/i.test(said)) return 'The model took too long to answer.';
    return said.slice(0, 300);
  }

  const doSetUp = async signal => { job.step = 'setup'; await setUp(signal); };
  const doTest = async signal => {
    job.step = 'test';
    job.why = await test(signal);
    if (job.why) job.step = 'chat only'; else await addToMenu(signal);
  };

  async function start(text) {
    if (running()) throw new Error('Another model is being added. Wait until it is ready, or cancel it.');
    const source = cleanName(text);
    const now = await readState();
    if (now.off) throw new Error(now.off);
    const here = now.local.find(m => m.id === plain(source));
    if (here?.menuId) throw new Error('This model is already in your menu.');
    const known = here || [now.suggested, ...now.more].find(m => m?.id === source) || await lookUp(source);
    if (!here && now.pc.free !== null && now.pc.free < known.size + 2) throw new Error(`Not enough free space. The model needs ${known.size} GB, and ${now.pc.free} GB is free.`);
    if (running()) throw new Error('Another model is being added. Wait until it is ready, or cancel it.');
    job = { source, id: ourName(source), name: known.name, size: known.size, downloaded: !here, step: here ? 'setup' : 'download', done: 0, total: known.size * GB, left: null, waiting: '', why: '', error: '', speed: 0 };
    run(...(here ? [] : [download]), doSetUp, doTest);
  }

  async function cancel() {
    if (!running()) return;
    const { id, step } = job;
    stopJob.abort();
    job = null;
    if (step !== 'download') await ask('/api/delete', { model: id }, { method: 'DELETE' }).catch(() => {}); // only Lufas's version, not the files
  }

  // After a failed tool test: keep the model for talking only.
  function keep() {
    if (job?.step !== 'chat only') throw new Error('There is no model to add.');
    run(addToMenu);
  }

  function again() {
    if (!job || running() || job.step === 'done') throw new Error('There is no model to test.');
    const { failedAt } = job;
    Object.assign(job, { error: '', why: '', step: 'setup' });
    if (failedAt === 'download') job.step = 'download';
    run(...(failedAt === 'download' ? [download] : []), doSetUp, doTest);
  }

  // Closes the result. With files, the downloaded model is deleted too.
  async function dismiss(files) {
    if (!job || running()) return;
    const { id, source, step, downloaded } = job;
    if (step !== 'done') {
      await ask('/api/delete', { model: id }, { method: 'DELETE' }).catch(() => {});
      if (files && downloaded) await ask('/api/delete', { model: source }, { method: 'DELETE' });
    }
    job = null;
  }

  const checkIdle = async () => { if (await deps.anyBusy()) throw new Error('A chat is working. Try again when it is finished.'); };

  // Takes something out of opencode's settings. It can only add by itself.
  async function takeOut(edit) {
    const config = readConfig();
    const { share } = config;
    edit(config);
    delete config.share; // given back through opencode, so that it notices the change
    fs.writeFileSync(CONFIG, JSON.stringify(config, null, 2));
    try { await tellOpencode({ share: share || 'disabled' }); } catch (error) {
      fs.writeFileSync(CONFIG, JSON.stringify({ ...config, share: share || 'disabled' }, null, 2));
      throw error;
    }
  }

  // Changes how much a model remembers. Ollama keeps its own number, and Strata reads opencode.json when it starts.
  async function resize(id, size) {
    if (running()) throw new Error('Another model is being added. Wait until it is ready, or cancel it.');
    const model = (await readState()).local.find(m => m.menuId && m.menuId === id);
    if (!model?.sizes?.includes(size)) throw new Error('Choose a size from the list.');
    if (model.context === size) return;
    await checkIdle();
    const provider = model.builtIn ? 'strata' : 'ollama';
    if (!model.builtIn) {
      for await (const line of lines(await ask('/api/create', { model: id, from: id, parameters: { num_ctx: size } }, { timeout: 120000 }))) if (line.error) throw new Error(line.error);
    }
    const output = answerSize(size);
    await tellOpencode({ provider: { [provider]: { models: { [id]: {
      limit: { context: size, output }, ...(model.builtIn ? { options: { reasoning_budget_tokens: Math.min(12000, Math.floor(output * 0.4)) } } : {}),
    } } } } });
    if (model.builtIn) await deps.unloadStrata(); // it starts again with the new size at the next message
  }

  // Takes a model that was added here out of the menu. With files, the model itself is deleted too.
  async function remove(id, files) {
    if (running()) throw new Error('Another model is being added. Wait until it is ready, or cancel it.');
    if (!String(id).startsWith(OURS) || !inMenu('ollama').includes(id)) throw new Error('Only models you added can be removed.');
    await checkIdle();
    const models = (await (await ask('/api/tags', null, { method: 'GET' })).json()).models.map(m => plain(m.name));
    await takeOut(config => { delete config.provider.ollama.models[id]; });
    for (const name of [id, ...(files ? models.filter(m => !m.startsWith(OURS) && ourName(m) === id) : [])]) {
      if (models.includes(name)) await ask('/api/delete', { model: name }, { method: 'DELETE' });
    }
  }

  /* Online models */

  // Adding or removing a model restarts the engine's settings, which would cut off an answer. So during a chat it waits here.
  let later = [], watching = false; // later: { company, model, name, out, error }, where out means remove
  const isLater = (company, model) => item => item.company === company && (!model || item.model === model);
  const notLater = (company, model) => { later = later.filter(item => !isLater(company, model)(item)); };

  async function addOnline(company, model) {
    model = String(model);
    if (!online.hasKey(company)) throw new Error('Enter your key first.');
    const name = Object.values(online.settings(company, model, deps.port))[0].models[model].name;
    notLater(company, model);
    if (!await deps.anyBusy()) return putOnline(company, model);
    later.push({ company, model, name, out: false, error: '' });
    if (!watching) doLater();
  }

  async function doLater() {
    watching = true;
    let quiet = 0;
    while (later.some(item => !item.error)) {
      await wait(2000);
      // Twice in a row, because a chat can go on by itself right after an answer, such as to check its work.
      quiet = await deps.anyBusy().catch(() => true) ? 0 : quiet + 1;
      if (quiet < 2) continue;
      const item = later.find(i => !i.error);
      if (!item) break;
      try { await (item.out ? takeOnline : putOnline)(item.company, item.model); later = later.filter(i => i !== item); } catch (error) { item.error = error.message; }
    }
    watching = false;
  }

  async function putOnline(company, model) {
    const provider = online.settings(company, model, deps.port);
    await tellOpencode({ enabled_providers: [...new Set([...(readConfig().enabled_providers || []), ...Object.keys(provider)])], provider });
  }

  // Takes one online model out of the menu, or all models of a company.
  async function removeOnline(company, model) {
    online.companyOf(company);
    const provider = online.PREFIX + company;
    const cancelled = model && later.some(item => isLater(company, model)(item) && !item.error);
    notLater(company, model);
    if (cancelled || !(model ? inMenu(provider).includes(model) : inMenu(provider).length)) return;
    if (model && await deps.anyBusy()) {
      later.push({ company, model, name: readConfig().provider[provider].models[model].name, out: true, error: '' });
      if (!watching) doLater();
      return;
    }
    if (!model) await checkIdle();
    await takeOnline(company, model);
  }

  async function takeOnline(company, model) {
    const provider = online.PREFIX + company;
    if (model && !inMenu(provider).includes(model)) return;
    await takeOut(config => {
      if (model) delete config.provider[provider].models[model];
      if (model && Object.keys(config.provider[provider].models).length) return;
      delete config.provider[provider];
      config.enabled_providers = config.enabled_providers.filter(p => p !== provider);
    });
  }

  async function forget(company) {
    await removeOnline(company);
    online.forgetKey(company);
  }

  // Starts Ollama when it is closed. Several chats can ask at the same time, so they share one start.
  let waking = null;
  const answers = () => ask('/api/tags', null, { method: 'GET', timeout: 2000 }).then(() => true, () => false);
  function wake() {
    return waking ||= (async () => {
      if (await answers()) return;
      if (!canWake()) throw new Error(missingDrive() ? `Ollama keeps its models on drive ${missingDrive()}, and that drive is not connected. Connect it, or choose another model.` : `${whyOff()}. Choose another model.`);
      spawn(program(), ['--hide'], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); // without its window
      for (let i = 0; i < 30; i++) {
        await wait(1000);
        if (await answers()) return;
      }
      throw new Error('Ollama did not start. Open it from the Start menu.');
    })().finally(() => { waking = null; });
  }

  const actions = {
    check: async body => ({ found: await lookUp(body.name) }),
    start: body => start(body.name),
    cancel, keep, again,
    dismiss: body => dismiss(body.files === true),
    remove: body => remove(body.id, body.files === true),
    ollama: wake,
    key: async body => { await online.saveKey(body.company, body.key); return { models: await online.listModels(body.company) }; },
    list: async body => ({ models: await online.listModels(body.company) }),
    pick: body => addOnline(body.company, body.model),
    drop: body => removeOnline(body.company, String(body.model)),
    forget: body => forget(body.company),
    resize: body => resize(String(body.id), Number(body.size)),
  };
  const act = async (name, body) => ({ ...await actions[name](body || {}), ...await state() });

  return { state, act, testing, whyOff, wake, namesWhileClosed: () => canWake() ? onDisk() : [], progress: () => job };
}

module.exports = { create, inMenu, cleanName, rate, chooseContext, chooseForStrata, ourName, ACTIONS: ['check', 'start', 'cancel', 'keep', 'again', 'dismiss', 'remove', 'ollama', 'key', 'list', 'pick', 'drop', 'forget', 'resize'] };
