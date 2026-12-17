// Online chat models that the user reaches with their own key, paid or free.
// The key is encrypted by Windows and stays in this program. opencode and the AI never get it:
// opencode sends its requests here, and this adds the key and passes them on to the company.
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { windowsCrypt } = require('./tripo.js');

const HOME = process.env.LUFAS_DATA || path.join(__dirname, '..'); // where the user's data is
const KEYS = process.env.LUFAS_KEYS || path.join(HOME, '.opencode-home', 'keys');
const INFO = path.join(HOME, '.opencode-home', 'cache', 'opencode', 'models.json'); // opencode's list of models, limits and prices
const PREFIX = 'online-';

const bearer = key => ({ Authorization: `Bearer ${key}` });
const COMPANIES = {
  openrouter: { name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', npm: '@openrouter/ai-sdk-provider', headers: bearer, keyPage: 'https://openrouter.ai/settings/keys',
    check: '/key', list: '/models', ids: data => data.data.map(m => m.id), allowed: /^\/chat\/completions$/ },
  anthropic: { name: 'Anthropic', base: 'https://api.anthropic.com/v1', npm: '@ai-sdk/anthropic', headers: key => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' }), keyPage: 'https://console.anthropic.com/settings/keys',
    list: '/models?limit=1000', ids: data => data.data.map(m => m.id), allowed: /^\/messages$/ },
  openai: { name: 'OpenAI', base: 'https://api.openai.com/v1', npm: '@ai-sdk/openai', headers: bearer, keyPage: 'https://platform.openai.com/api-keys',
    list: '/models', ids: data => data.data.map(m => m.id), allowed: /^\/(responses|chat\/completions)$/ },
  google: { name: 'Google', base: 'https://generativelanguage.googleapis.com/v1beta', npm: '@ai-sdk/google', headers: key => ({ 'x-goog-api-key': key }), keyPage: 'https://aistudio.google.com/apikey',
    list: '/models?pageSize=1000', ids: data => data.models.map(m => m.name.replace(/^models\//, '')), allowed: /^\/models\/([\w.-]+):(?:streamG|g)enerateContent$/ },
  deepseek: { name: 'DeepSeek', base: process.env.LUFAS_DEEPSEEK || 'https://api.deepseek.com', npm: '@ai-sdk/openai-compatible', headers: bearer, keyPage: 'https://platform.deepseek.com/api_keys',
    list: '/models', ids: data => data.data.map(m => m.id), allowed: /^\/chat\/completions$/ },
  // The free models are always shown, because Z.AI's own list can leave them out.
  zai: { name: 'Z.AI (GLM)', base: process.env.LUFAS_ZAI || 'https://api.z.ai/api/paas/v4', npm: '@ai-sdk/openai-compatible', headers: bearer, keyPage: 'https://z.ai/manage-apikey/apikey-list',
    list: '/models', ids: data => [...data.data.map(m => m.id), 'glm-4.7-flash', 'glm-4.5-flash', 'glm-4.6v-flash'], allowed: /^\/chat\/completions$/ },
  // Anyone can read NVIDIA's list of models, so only a real message shows whether the key works.
  nvidia: { name: 'NVIDIA', base: process.env.LUFAS_NVIDIA || 'https://integrate.api.nvidia.com/v1', npm: '@ai-sdk/openai-compatible', headers: bearer, keyPage: 'https://build.nvidia.com/settings/api-keys',
    note: 'They go to NVIDIA, with the files and pictures the AI reads. It is a free trial for testing, not for serving customers, and it has limits. Do not use it for private files.',
    tryModel: 'z-ai/glm-5.3-flash', list: '/models', ids: data => data.data.map(m => m.id), skip: m => !m.tool_call, allowed: /^\/chat\/completions$/ },
};
// Models that make pictures, sound or numbers instead of an answer
const NOT_CHAT = /embedding|-tts|-image|image-|moderation|whisper|audio|realtime|-live|transcribe|lyria|veo|imagen/i;

const companyOf = id => {
  if (!Object.hasOwn(COMPANIES, String(id))) throw new Error('Choose a company from the list.');
  return COMPANIES[id];
};

/* Keys */

const known = new Map(); // keys read since the start, so Windows is not asked each time
const keyFile = id => path.join(KEYS, `${id}.key`);
const hasKey = id => fs.existsSync(keyFile(id));

async function readKey(id) {
  if (!hasKey(id)) throw new Error(`There is no key for ${COMPANIES[id].name}. Enter it in Add a model, Online.`);
  if (!known.has(id)) known.set(id, Buffer.from(await windowsCrypt('Unprotect', fs.readFileSync(keyFile(id), 'utf8')), 'base64').toString('utf8'));
  return known.get(id);
}

async function ask(id, key, route) {
  const company = COMPANIES[id];
  let res;
  try { res = await fetch(company.base + route, { headers: company.headers(key), redirect: 'error', signal: AbortSignal.timeout(20000) }); } catch {
    throw new Error(`${company.name} did not answer. Check your internet connection.`);
  }
  const data = await res.json().catch(() => null);
  // Google answers 400 for a wrong key.
  if ([400, 401, 403].includes(res.status)) throw new Error(`${company.name} did not accept the key. Copy the whole key and try again.`);
  if (!res.ok || !data) throw new Error(`${company.name} has a problem right now. Try again later.`);
  return data;
}

// Sends one very short message to see whether the key works.
async function tryKey(id, key) {
  const company = COMPANIES[id];
  const ids = company.ids(await ask(id, key, company.list));
  const model = ids.includes(company.tryModel) ? company.tryModel : Object.values(readInfo(id)).find(m => m.tool_call && ids.includes(m.id))?.id;
  if (!model) throw new Error(`${company.name} has no models to use right now. Try again later.`);
  let res;
  try {
    res = await fetch(`${company.base}/chat/completions`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
      headers: { ...company.headers(key), 'Content-Type': 'application/json' }, body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'Hi' }] }) });
  } catch { throw new Error(`${company.name} did not answer. Check your internet connection, or try again later.`); }
  res.body?.cancel().catch(() => {});
  if ([401, 403].includes(res.status)) throw new Error(`${company.name} did not accept the key. Copy the whole key and try again.`);
  // 429 means too many messages, which only happens with a key that works.
  if (!res.ok && res.status !== 429) throw new Error(`${company.name} has a problem right now. Try again later.`);
}

// Asks the company whether the key works, which costs nothing, and only then saves it.
async function saveKey(id, text) {
  const company = companyOf(id);
  const key = typeof text === 'string' ? text.trim() : '';
  if (!/^[\x21-\x7e]{8,400}$/.test(key)) throw new Error('That does not look like a key. Copy the whole key and try again.');
  await (company.tryModel ? tryKey(id, key) : ask(id, key, company.check || company.list));
  fs.mkdirSync(KEYS, { recursive: true });
  fs.writeFileSync(keyFile(id), await windowsCrypt('Protect', Buffer.from(key, 'utf8').toString('base64')));
  known.set(id, key);
}

function forgetKey(id) {
  companyOf(id);
  known.delete(id);
  fs.rmSync(keyFile(id), { force: true });
}

/* Models */

function readInfo(id) {
  try { return JSON.parse(fs.readFileSync(INFO, 'utf8'))[id].models; } catch { throw new Error('The list of models is not here yet. Send a message in any chat once, then try again.'); }
}

// The chat models this key can use, newest first. Prices are in dollars for a million tokens.
async function listModels(id) {
  const company = companyOf(id);
  const usable = new Set(company.ids(await ask(id, await readKey(id), company.list)));
  return Object.values(readInfo(id))
    .filter(m => usable.has(m.id) && !NOT_CHAT.test(m.id) && !company.skip?.(m) && m.status !== 'deprecated' && m.limit?.context && m.modalities?.output?.includes('text') && m.modalities.input.includes('text'))
    .sort((a, b) => Boolean(b.tool_call) - Boolean(a.tool_call) || String(b.release_date).localeCompare(String(a.release_date)))
    .map(m => ({ id: m.id, name: m.name, tools: Boolean(m.tool_call), pictures: m.modalities.input.includes('image'), context: m.limit.context, cost: m.cost ? { input: m.cost.input, output: m.cost.output } : null }));
}

// What opencode needs to know to use the model through this program.
function settings(id, model, port) {
  const company = companyOf(id);
  const info = readInfo(id)[model];
  if (!info) throw new Error('That model is not in the list.');
  const kinds = ['text', 'image', 'pdf'];
  return { [PREFIX + id]: {
    name: company.name, npm: company.npm,
    options: { baseURL: `http://127.0.0.1:${port}/online/${id}`, apiKey: 'kept-by-lufas' },
    models: { [model]: {
      name: info.cost ? info.name : `${info.name} (price not known)`, attachment: Boolean(info.attachment), reasoning: Boolean(info.reasoning), temperature: Boolean(info.temperature), tool_call: Boolean(info.tool_call),
      ...(info.interleaved ? { interleaved: info.interleaved } : {}), ...(info.release_date ? { release_date: info.release_date } : {}),
      modalities: { input: info.modalities.input.filter(k => kinds.includes(k)), output: ['text'] },
      limit: { context: info.limit.context, output: info.limit.output || 8192 },
      ...(info.cost ? { cost: Object.fromEntries(['input', 'output', 'cache_read', 'cache_write'].filter(k => info.cost[k] !== undefined).map(k => [k, info.cost[k]])) } : {}),
    } },
  } };
}

/* Passing requests on */

const PASS = ['content-type', 'accept', 'anthropic-beta', 'anthropic-version'];
const RETURN = ['content-type', 'retry-after', 'retry-after-ms', 'request-id', 'x-request-id'];

// added(provider) gives the models the user put in the menu. Any other model is refused, so nothing else can cost money.
async function pass(req, res, url, added) {
  const say = (status, message) => {
    if (res.headersSent) return res.destroy();
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ type: 'error', error: { type: 'lufas', message } }));
  };
  const [, id, rest] = /^\/online\/([a-z]+)(\/.+)$/.exec(url.pathname) || [];
  // Web pages always send an origin with a request like this, and opencode never does.
  if (req.method !== 'POST' || req.headers.origin || !id || !Object.hasOwn(COMPANIES, id)) return say(403, 'Not allowed');
  const company = COMPANIES[id];
  const match = company.allowed.exec(rest);
  if (!match) return say(403, 'Not allowed');
  try {
    const parts = [];
    let size = 0;
    for await (const part of req) {
      size += part.length;
      if (size > 64 * 1024 * 1024) return say(413, 'The message is too big. Use fewer or smaller pictures.');
      parts.push(part);
    }
    const body = Buffer.concat(parts);
    const model = id === 'google' ? match[1] : JSON.parse(body.toString('utf8')).model;
    if (!added(PREFIX + id).includes(model)) return say(403, 'This model is not in your menu. Add it in Add a model, Online.');
    const key = await readKey(id);
    const stop = new AbortController();
    res.on('close', () => stop.abort()); // Stop in the chat also stops the company, so it costs no more
    const headers = { ...Object.fromEntries(PASS.filter(h => req.headers[h]).map(h => [h, req.headers[h]])) };
    for (const [name, value] of Object.entries(company.headers(key))) if (!headers[name.toLowerCase()]) headers[name] = value;
    const answer = await fetch(company.base + rest + (id === 'google' && url.searchParams.get('alt') === 'sse' ? '?alt=sse' : ''), { method: 'POST', headers, body, redirect: 'error', signal: stop.signal });
    if (answer.status === 401 || (id === 'nvidia' && answer.status === 403)) return say(401, `${company.name} did not accept your key. Enter it again in Add a model, Online.`);
    if (answer.status === 402) return say(402, `There is no money left on your ${company.name} account.`);
    if (id === 'zai' && answer.status === 429) {
      // Z.AI also says 429 when the account is empty, and then trying again never helps.
      const said = await answer.text();
      let code = '';
      try { code = String(JSON.parse(said).error.code); } catch {}
      if (code === '1113') return say(402, 'There is no money on your Z.AI account. Add some there, or choose a free GLM model.');
      if (answer.headers.has('retry-after')) res.setHeader('retry-after', answer.headers.get('retry-after'));
      return say(429, 'You reached the limit of your Z.AI account, or Z.AI is too busy. Wait a minute, or choose another model.');
    }
    if (id === 'nvidia' && answer.status === 429) {
      if (answer.headers.has('retry-after')) res.setHeader('retry-after', answer.headers.get('retry-after'));
      return say(429, 'You reached the limit of the NVIDIA free trial. Wait a minute, or choose another model.');
    }
    res.writeHead(answer.status, Object.fromEntries(RETURN.filter(h => answer.headers.has(h)).map(h => [h, answer.headers.get(h)])));
    if (!answer.body) return res.end();
    Readable.fromWeb(answer.body).on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    say(502, /^There is no key|^Windows could not/.test(error.message) ? error.message : `${company.name} could not be reached. Check your internet connection.`);
  }
}

const companies = () => Object.entries(COMPANIES).map(([id, c]) => ({ id, name: c.name, keyPage: c.keyPage, note: c.note || '', hasKey: hasKey(id) }));

module.exports = { PREFIX, companies, companyOf, hasKey, saveKey, forgetKey, listModels, settings, pass };
