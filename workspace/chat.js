// The chat column. Talks to opencode through /oc/ on our own server.
'use strict';

const chat = {
  dir: '', id: '',
  messages: new Map(),   // message id -> { info, parts: Map, node }
  requests: new Map(),   // permissions and questions waiting for an answer
  busy: false, sending: false, retry: '', startedAt: 0, sentAt: 0,
  draft: null,           // the message being sent, shown until opencode has it
  loading: '',           // name of the local model that is being loaded
  helper: null,          // in the chat of a helper: { kind, of }, its kind and the chat it works for
  plan: false,           // Plan first: the AI plans and cannot change anything
  undo: null, reverted: '', // what can be undone, and the first undone message (undo-view.js)
  models: [], installed: null, model: localStorage.model || '', pictures: [], files: [], events: null, load: 0,
};
const number = n => Math.round(n).toLocaleString('en-US');

async function api(route, body, dir = chat.dir) {
  const res = await fetch(`/oc${route}?directory=${encodeURIComponent(dir)}`, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) throw new Error(data?.error?.message || (typeof data?.error === 'string' && data.error) || data?.data?.message || `opencode answered ${res.status}`);
  return data;
}

// One plain sentence for common problems. The technical text stays behind "Details".
const PROBLEMS = [
  [/ModelNotFound|model not found|no such model/i, 'This AI model is not available. Choose another model.'],
  [/rate.?limit|too many requests|\b429\b|quota|insufficient.?(balance|credit)/i, 'This model has reached its limit for now. Wait a while, or choose another model.'],
  [/unauthori[sz]ed|invalid.{0,10}api.?key|\b40[13]\b/i, 'The service did not accept this request. Choose another model.'],
  [/context.{0,20}(length|window|size|overflow)|too many tokens|prompt is too long/i, 'This chat is too long for the model. Start a new chat.'],
  [/out of memory|CUDA|\bOOM\b/i, 'The graphics card ran out of memory. Close games and other heavy programs, then send again.'],
  [/ECONNREFUSED|ECONNRESET|unable to connect|connection (refused|error|closed)|fetch failed|failed to fetch|socket/i, 'The model cannot be reached. Send your message again, or choose another model.'],
  [/time.?d? ?out/i, 'The model took too long to answer. Send your message again.'],
];
function explain(message) {
  const text = String(message || '').trim();
  const first = text.split('\n')[0];
  if (first === text && text.length <= 160 && !/Error:|\bat .+:\d+/.test(text)) return { text, more: '' };
  const known = PROBLEMS.find(([pattern]) => pattern.test(text));
  const start = /^(The AI stopped|Your message was not sent)/.exec(text)?.[1];
  const short = known ? `${start ? `${start}. ` : ''}${known[1]}` : first.length > 160 ? `${first.slice(0, 157).trimEnd()}…` : first;
  return { text: short, more: text };
}
function fillError(node, message) {
  const { text, more } = explain(message);
  node.replaceChildren(text);
  if (more) node.append(el('details', { className: 'why' }, el('summary', { textContent: 'Details' }), el('pre', { textContent: more })));
  return node;
}

function showError(message) {
  fillError($('chatError'), message);
  $('chatError').hidden = !message;
}

/* Opening a chat */

async function openChat(dir, id) {
  const changedFolder = dir !== chat.dir;
  Object.assign(chat, { dir, id: id || '', busy: false, sending: false, draft: null, loading: '', retry: '', startedAt: 0, sentAt: 0, helper: null, undo: null, reverted: '' });
  $('messages').classList.remove('showCopied');
  chat.messages.clear();
  chat.requests.clear();
  setPlanFirst(false);
  localStorage.folder = dir;
  drawFolder();
  $('chatFolder').textContent = dir;
  $('chatFolder').title = dir;
  showError('');
  $('messages').replaceChildren();
  drawAll();
  if (changedFolder || !chat.events) { listen(); loadModels(); }
  await loadChat();
}

async function loadChat() {
  const load = ++chat.load;
  if (!chat.id) return;
  const id = chat.id;
  try {
    const [session, messages, status, permissions, questions] = await Promise.all([
      api(`/session/${id}`), api(`/session/${id}/message`), api('/session/status'), api('/permission'), api('/question'),
    ]);
    if (load !== chat.load || id !== chat.id) return;
    chat.messages.clear();
    chat.helper = session.metadata?.helper ? { kind: session.metadata.helper, of: session.metadata.of } : session.parentID ? { kind: /\(@(photos|video)\b/.exec(session.title || '')?.[1] || 'research', of: session.parentID } : null;
    chat.reverted = session.revert?.messageID || '';
    $('messages').replaceChildren();
    keepBottom(() => {
      for (const m of messages) setMessage(m.info, m.parts);
      if (chat.draft) $('messages').append(chat.draft.node);
    });
    chat.requests.clear();
    for (const p of permissions) ask(p);
    for (const q of questions) addRequest('question', q);
    setStatus(status[id] || { type: 'idle' });
    if (chat.helper && !['notes', 'changes', 'video'].includes(chat.helper.kind) && chat.busy) selectTab('tabBrowser'); // watch it work
    // Carry on with the model this chat used last.
    const last = messages.filter(m => m.info.role === 'user').pop()?.info;
    const used = last?.model?.modelID && `${last.model.providerID}/${last.model.modelID}`;
    setPlanFirst(last?.agent === 'planner');
    if (used) { chat.model = used; drawModels(); }
    drawAll();
    toBottom();
    loadUndo();
  } catch (error) {
    if (load === chat.load) showError(error.message);
  }
}

/* Choosing a model */

// Two companies can have the same model, so chat.model holds both: online-nvidia/z-ai/glm-5.3-flash.
// Before version 0.1.3 it was only the model.
const currentModel = () => chat.models.find(m => m.key === chat.model) || chat.models.find(m => m.id === chat.model);
const isOnline = m => m.provider !== 'ollama' && m.provider !== 'strata';
const hasKey = m => m.provider.startsWith('online-'); // with the user's own key
const isPaid = m => hasKey(m) && !m.free;
const companyOf = m => m.provider === 'opencode' ? 'opencode' : m.company;
// From opencode's privacy page, December 2026: these may use chats to improve the model.
const learns = m => isOnline(m) && !hasKey(m) && /^(big-pickle|iceman|flint|tidepool)/.test(m.id);
const isInstalled = m => isOnline(m) || !chat.installed || chat.installed.includes(m.id);

async function loadModels() {
  try {
    const [{ providers }, config] = await Promise.all([api('/config/providers'), api('/config')]);
    chat.models = providers.flatMap(p => Object.values(p.models).map(m => ({
      key: `${p.id}/${m.id}`, id: m.id, provider: p.id, company: p.name, free: !m.cost?.input && !m.cost?.output && !/price not known/.test(m.name), name: m.name, limit: m.limit.context,
      pictures: Boolean(m.capabilities?.input?.image), tools: m.capabilities?.toolcall !== false, isDefault: config.model === `${p.id}/${m.id}`,
    })));
    chat.hasPlanner = Boolean(config.agent?.planner);
  } catch { chat.models = []; }
  await loadInstalled();
}

async function loadInstalled() {
  try {
    const { names, off } = await (await fetch('/api/models')).json();
    chat.installed = Array.isArray(names) ? names : null;
    chat.ollamaOff = off || '';
  } catch { chat.installed = null; }
  drawModels();
}

function drawModels() {
  if (!chat.models.length) return;
  if (!currentModel() || (currentModel().provider === 'strata' && !isInstalled(currentModel()))) chat.model = (chat.models.find(m => m.isDefault && isInstalled(m)) || chat.models.find(m => !isOnline(m) && isInstalled(m)) || chat.models.find(m => !isOnline(m)) || chat.models[0]).key;
  const uncensored = m => /uncensored/i.test(m.name);
  const groups = [
    ['Local (on this PC)', m => !isOnline(m) && !uncensored(m)],
    ['Local, uncensored', m => !isOnline(m) && uncensored(m)],
    ['Online, paid with your key', isPaid],
    ['Online, free with your key', m => hasKey(m) && m.free],
    ['Online, free', m => isOnline(m) && !hasKey(m) && !learns(m)],
    ['Online, free, may learn from your chats', learns],
  ];
  const nameOf = m => isOnline(m) && m.free ? m.name.replace(/ (?:Free|\(free\))$/i, '') : m.name;
  $('modelMenu').replaceChildren(...groups.flatMap(([label, test]) => {
    // Qwen 4 needs its own program, so it is only listed on a PC that has it.
    const options = chat.models.filter(m => test(m) && (m.provider !== 'strata' || isInstalled(m))).map(m => {
      const note = !isInstalled(m) ? chat.ollamaOff || 'Not installed' : [isOnline(m) && companyOf(m), !m.tools ? 'Chat only' : !m.pictures && 'No pictures'].filter(Boolean).join(' · ');
      const option = el('button', { type: 'button', className: 'choice', disabled: !isInstalled(m), onclick: () => { closeMenus(true); useModel(m.key); } },
        el('span', { textContent: nameOf(m) }), note ? el('small', { textContent: note }) : null);
      if (m === currentModel()) option.setAttribute('aria-current', 'true');
      return option;
    });
    return options.length ? [el('p', { className: 'menuTitle', textContent: label }), ...options] : [];
  }));
  // add-model.js is missing until Lufas is restarted after an update. The rest of the menu works without it.
  if (typeof openAdder === 'function') {
    $('modelMenu').append(el('button', { type: 'button', id: 'addModel', className: 'choice', onclick: openAdder }, el('span', { id: 'addModelText', textContent: addLineText() })));
    $('addModel').dataset.icon = 'plus';
  }
  $('modelName').textContent = `${isOnline(currentModel()) ? `Online, ${companyOf(currentModel())}` : 'Local'}: ${nameOf(currentModel())}`;
  $('model').title = `AI model. ${$('modelName').textContent}`;
  chat.canPlan = chat.hasPlanner && currentModel().tools; // planning needs tools
  setPlanFirst(chat.wantsPlan);
  drawOnline();
  drawUsage();
}

function useModel(key) {
  chat.model = localStorage.model = key;
  showError('');
  drawModels();
}

function drawOnline() {
  const model = currentModel();
  $('onlineNote').hidden = !model || !isOnline(model);
  if (!model) return;
  $('onlineNote').textContent = (isPaid(model) ? `You pay ${model.company} for this model.` : `Free online model from ${companyOf(model)}.`) + ' Your messages, and any files and pictures the AI reads, are sent to an outside service. '
    + (learns(model) ? 'They may be kept and used to improve the model. ' : '') + 'Do not use it for private things.';
}

/* Live updates */

function listen(again) {
  chat.events?.close();
  let first = !again;
  const source = chat.events = new EventSource(`/oc/event?directory=${encodeURIComponent(chat.dir)}`);
  source.onmessage = message => {
    const { type, properties: p } = JSON.parse(message.data);
    if (type === 'server.connected') {
      // After a dropped connection, reload what was missed.
      if (!first) { showError(''); loadChat(); }
      first = false;
      return;
    }
    if (type === 'permission.asked') return ask(p);
    if (type === 'question.asked') return addRequest('question', p);
    if (/^(permission|question)\.(replied|rejected)$/.test(type)) { answered.add(p.requestID); return removeRequest(p.requestID); }
    if (type === 'session.updated' && p?.info?.id === chat.id) { // Undo, Redo or the next message
      const from = p.info.revert?.messageID || '';
      if (from !== chat.reverted) { chat.reverted = from; loadUndo(); drawMeta(); }
      return;
    }
    if (p?.sessionID !== chat.id) return;
    if (type === 'session.status') setStatus(p.status);
    else if (type === 'session.idle') setStatus({ type: 'idle' });
    // A request that was too long is summarized and sent again by itself.
    else if (type === 'session.error' && !(p.error?.name === 'ContextOverflowError' && !/too large to compact/i.test(p.error.data?.message))) showError(errorText(p.error));
    else if (type === 'message.updated') { setMessage(p.info); drawWaiting(); drawUsage(); }
    else if (type === 'message.removed') { chat.messages.get(p.messageID)?.node.remove(); chat.messages.delete(p.messageID); drawUsage(); }
    else if (type === 'message.part.updated') setPart(p.part);
    else if (type === 'message.part.delta') addDelta(p);
    else if (type === 'message.part.removed') {
      const m = chat.messages.get(p.messageID);
      m?.parts.get(p.partID)?.node?.remove();
      m?.parts.delete(p.partID);
      foldSoon();
    }
  };
  source.onerror = () => {
    if (chat.events !== source) return;
    // Adding a model drops the connection for a moment, so only a longer break is worth a message.
    clearTimeout(chat.lostTimer);
    chat.lostTimer = setTimeout(() => { if (chat.events.readyState !== EventSource.OPEN) showError('Lost the connection to opencode. Trying again…'); }, 5000);
    // While TinkerDeck restarts, the browser gives up after one failed answer. So try again here.
    if (source.readyState === EventSource.CLOSED) setTimeout(() => { if (chat.events === source) listen(true); }, 3000);
  };
}

function errorText(error) {
  if (!error || error.name === 'MessageAbortedError') return '';
  return `The AI stopped: ${error.data?.message || error.name || 'unknown error'}`;
}

function setStatus(status) {
  const busy = status.type !== 'idle';
  const finished = chat.busy && !busy;
  if (busy && !chat.busy) chat.startedAt = Date.now();
  chat.busy = busy;
  chat.sentAt = 0;
  foldSoon();
  if (finished) { refreshSessions(); loadUndo(); changesView.load(); appsUse.load(); }
  chat.retry = status.type === 'retry' ? status.message : '';
  chat.retryAt = status.type === 'retry' ? status.next : 0;
  if (chat.retry && /connect/i.test(chat.retry)) loadInstalled(); // why it cannot be reached
  drawStatus();
  drawMeta();
}

/* Messages */

const nearBottom = () => $('messages').scrollHeight - $('messages').scrollTop - $('messages').clientHeight < 80;
// Follow new messages until the user scrolls up, and again once they return to the end.
let follow = true;
let lastTop = 0;
$('messages').addEventListener('scroll', () => {
  const top = $('messages').scrollTop;
  if (nearBottom()) follow = true;
  else if (top < lastTop) follow = false;
  lastTop = top;
});
function toBottom() {
  follow = true;
  $('messages').scrollTop = $('messages').scrollHeight;
}
new ResizeObserver(() => { if (follow) toBottom(); }).observe($('messages'));
// Scrolling makes the browser measure the whole chat. In a long chat that is slow, so many changes
// together scroll once, at the end.
let changing = 0;
function keepBottom(change) {
  changing++;
  try { change(); } finally { changing--; }
  if (follow && !changing) toBottom();
}

function setMessage(info, parts) {
  let m = chat.messages.get(info.id);
  if (!m) {
    m = { info, parts: new Map(), node: el('div', { className: info.role === 'user' ? 'user' : 'assistant' }) };
    chat.messages.set(info.id, m);
    if (chat.draft && info.role === 'user' && info.time.created >= chat.draft.since - 1000) {
      // The copy shown while sending goes away when the real text is there: see drawPart().
      m.copy = chat.draft.node;
      m.node.classList.add('still');
      chat.draft = null;
    }
    keepBottom(() => {
      $('messages').querySelector('.welcome')?.remove();
      $('messages').append(m.node);
    });
  }
  m.info = info;
  for (const part of parts || []) setPart(part);
  if (info.error && errorText(info.error) && !m.errorNode) {
    m.errorNode = fillError(el('div', { className: 'error' }), errorText(info.error));
    m.node.append(m.errorNode);
  }
}

function setPart(part) {
  const m = chat.messages.get(part.messageID);
  if (!m) return;
  // Reuse the entry, so a queued redraw never draws an outdated copy.
  let entry = m.parts.get(part.id);
  if (!entry) m.parts.set(part.id, entry = { node: undefined });
  entry.data = part;
  drawPart(m, entry);
  if (part.metadata?.helper) drawHelpers();
}

const pending = new Set();
function addDelta({ messageID, partID, field, delta }) {
  const m = chat.messages.get(messageID);
  const entry = m?.parts.get(partID);
  if (!entry || field !== 'text') return;
  entry.data.text = (entry.data.text || '') + delta;
  if (!pending.size) requestAnimationFrame(() => {
    const todo = [...pending];
    pending.clear();
    for (const [message, e] of todo) drawPart(message, e);
    // Fold new steps before this picture is shown, not one picture later.
    if (folding) { cancelAnimationFrame(folding); folding = 0; keepBottom(foldSteps); }
  });
  for (const p of pending) if (p[1] === entry) return;
  pending.add([m, entry]);
}

function drawPart(m, entry) {
  foldSoon();
  const node = partNode(m, entry.data);
  if (!node) { entry.node?.remove(); entry.node = undefined; return; }
  if (entry.node && m.info.role === 'assistant' && entry.data.type === 'text') {
    keepBottom(() => { entry.node = morph(entry.node, node); });
    return;
  }
  if (entry.node && entry.data.type === 'reasoning') {
    keepBottom(() => morph(entry.node.lastChild, node.lastChild));
    return;
  }
  if (entry.node?.tagName === 'DETAILS') node.open = entry.node.open;
  if (entry.node?.classList.contains('folded')) node.classList.add('folded');
  keepBottom(() => {
    if (entry.node) entry.node.replaceWith(node);
    else m.node.insertBefore(node, m.waitNode || null);
    m.copy?.remove();
    m.copy = null;
  });
  entry.node = node;
}

/* The AI's steps, folded into one line. Open a line to see every step. */

const openRuns = new Set(); // runs the user opened, by the id of their first step
const runLines = new Map(); // the same id -> its line
let folding = 0;
function foldSoon() {
  folding ||= requestAnimationFrame(() => { folding = 0; keepBottom(foldSteps); });
}

function foldSteps() {
  const runs = [];
  let run = null;
  for (const m of chat.messages.values()) {
    if (m.info.role === 'user') { run = null; continue; }
    for (const entry of m.parts.values()) {
      if (!entry.node) continue;
      if (entry.data.type !== 'tool' && entry.data.type !== 'reasoning' || entry.data.tool === 'task') { run = null; continue; } // a helper stays in sight
      if (!run) runs.push(run = []);
      run.push(entry);
    }
    if (m.errorNode) run = null;
  }
  oneButtonEach();
  const used = new Set();
  for (const steps of runs) {
    const id = steps[0].data.id;
    const live = chat.busy && steps === run;
    const thoughts = steps.every(s => s.data.type === 'reasoning');
    // Thinking shows only while it happens. Later it opens from the line under the answer: see drawMeta().
    // A reply that was stopped before its answer keeps the line, so it does not look empty.
    const quiet = thoughts && !live && steps !== run;
    const folds = steps.length > 1 || thoughts;
    const open = !folds || openRuns.has(id);
    if (thoughts && open) for (const { node } of steps) if (!node.dataset.shown) { node.dataset.shown = '1'; node.open = true; }
    for (const { node } of steps) node.classList.toggle('folded', !open);
    if (!folds || quiet) continue;
    used.add(id);
    let line = runLines.get(id);
    if (!line) {
      line = el('button', { type: 'button', className: 'stepLine', onclick: () => {
        if (!openRuns.delete(id)) openRuns.add(id);
        follow = false; // stay at this place in the chat
        foldSteps();
      } }, el('span'));
      runLines.set(id, line);
    }
    const text = live ? stepNow(steps[steps.length - 1].data) : stepTotals(steps.map(s => s.data));
    if (line.firstChild.textContent !== text) line.firstChild.textContent = text;
    line.classList.toggle('live', live);
    line.setAttribute('aria-expanded', open);
    if (steps[0].node.previousSibling !== line) steps[0].node.before(line);
  }
  for (const [id, line] of runLines) if (!used.has(id)) { line.remove(); runLines.delete(id); }
}

// An artifact can be saved many times for one request. Only its newest version keeps the Open button.
// The older ones are in the version menu of the Artifacts tab.
function oneButtonEach() {
  const newest = new Map(); // artifact id -> its last button since the user's message
  for (const m of chat.messages.values()) {
    const parts = [...m.parts.values()];
    // A summary of older messages is also a user message, but it is still the same request.
    if (m.info.role === 'user') { if (parts.some(({ data }) => data.type === 'text' && !data.synthetic)) newest.clear(); continue; }
    for (const { node, data } of parts) {
      const made = node && madeIn(data);
      if (!made) continue;
      const button = node.lastChild;
      if (newest.has(made.id)) newest.get(made.id).hidden = true;
      button.hidden = false;
      newest.set(made.id, button);
    }
  }
}

// Thinking that is not part of a line of steps, by the id of its first step.
function thoughtRuns(replies) {
  const ids = [];
  let run = [];
  const end = () => { if (run.length && run.every(p => p.type === 'reasoning')) ids.push(run[0].id); run = []; };
  for (const m of replies) for (const { node, data } of m.parts.values()) {
    if (!node) continue;
    if (data.type === 'tool' || data.type === 'reasoning') run.push(data); else end();
  }
  end();
  return ids;
}

function stepNow(part) {
  if (part.type === 'reasoning') return 'Thinking…';
  const [name, detail] = describeTool(part.tool, part.state.input || {});
  return `${name} ${detail.replace(/^https?:\/\/([^/?#]+).*$/, '$1')}`.trim();
}

// "Opened 6 pages, ran 2 commands"
function stepTotals(parts) {
  const groups = { pages: 0, commands: 0, changed: new Set(), read: new Set(), searches: 0, browser: 0, saved: new Map(), apps: 0, ticks: 0, other: 0 };
  let failed = 0;
  for (const { type, tool, state } of parts) {
    if (type === 'reasoning') continue;
    if (state.status === 'error') failed++;
    const path = state.input?.filePath || '';
    if (tool === 'webfetch') groups.pages++;
    else if (tool === 'bash') groups.commands++;
    else if (/^(write|edit|apply_patch)$/.test(tool)) groups.changed.add(path);
    else if (tool === 'read') groups.read.add(path);
    else if (/^(glob|grep|websearch)$/.test(tool)) groups.searches++;
    else if (tool.startsWith('browser_')) groups.browser++;
    else if (tool.startsWith('apps_')) groups.apps++;
    else if (tool === 'artifact_step') groups.ticks++;
    else if (madeIn({ type, tool, state })) { const { id, title } = madeIn({ type, tool, state }); groups.saved.set(id, { title, times: (groups.saved.get(id)?.times || 0) + 1 }); }
    else groups.other++;
  }
  const count = (n, one, many) => n ? (n === 1 ? one : many.replace('#', n)) : '';
  const bits = [
    count(groups.pages, 'opened 1 page', 'opened # pages'), count(groups.searches, 'searched once', 'searched # times'),
    count(groups.read.size, 'read 1 file', 'read # files'), count(groups.changed.size, 'changed 1 file', 'changed # files'),
    count(groups.commands, 'ran 1 command', 'ran # commands'), count(groups.browser, 'used the browser', 'used the browser # times'),
    ...[...groups.saved.values()].map(({ title, times }) => `saved “${title}”${times > 1 ? ` ${times} times` : ''}`),
    count(groups.apps, 'used an app', 'used an app # times'),
    count(groups.ticks, 'updated the plan', 'updated the plan # times'),
    count(groups.other, '1 other step', '# other steps'),
  ].filter(Boolean);
  const text = (bits.join(', ') || 'thought about it') + (failed ? ` (${failed} failed)` : '');
  return text[0].toUpperCase() + text.slice(1);
}

function partNode(m, part) {
  if (m.info.role === 'user') {
    if (part.type === 'text' && !part.synthetic) return el('div', { textContent: part.text });
    // Sent by the check-work plugin, not by the user.
    if (part.type === 'text' && part.text.startsWith('Lufas check:')) return el('p', { className: 'meta note', textContent: 'Lufas asked the AI to check its work.' });
    if (part.type === 'text' && part.text.startsWith('Lufas help:')) return el('p', { className: 'meta note', textContent: 'The AI was stuck, so Lufas gave it a new start with what went wrong.' });
    if (part.type === 'text' && part.text.startsWith('Lufas report:')) return el('p', { className: 'meta note', textContent: 'The AI got stuck again, so Lufas asked it to say what works and what does not.' });
    if (part.type === 'text' && part.metadata?.helper) return helperNode(part);
    if (part.type === 'file' && /^data:image\//.test(part.url)) return el('img', { src: part.url, alt: part.filename || 'Attached picture' });
    const file = sentFile(part);
    if (file) return file;
    if (part.type === 'compaction') return el('p', { className: 'meta note', textContent: 'Chat memory was full, so earlier messages were summarized. ' }, chat.helper ? '' : el('button', { type: 'button', className: 'showThinking', textContent: 'Project notes', onclick: openNotes }));
    return null;
  }
  if (part.type === 'text') {
    if (!part.text.trim() || part.synthetic) return null;
    if (chat.helper?.kind === 'video' && videoReport(part.text)) return videoReport(part.text);
    if (chat.helper && chat.helper.kind !== 'research' && ownReport(part.text)) return ownReport(part.text);
    // The AI's own summary of older messages: kept, but folded away.
    return m.info.summary === true ? el('details', { className: 'step' },
      el('summary', { textContent: 'What the AI remembers from earlier' }), el('div', { className: 'body' }, markdown(part.text))) : markdown(part.text);
  }
  if (part.type === 'reasoning') {
    return part.text.trim() ? el('details', { className: 'step' },
      el('summary', { textContent: 'Thinking' }), el('div', { className: 'body thought', textContent: part.text })) : null;
  }
  if (part.type === 'tool') return toolNode(part);
  return null;
}

function describeTool(tool, input) {
  const file = p => String(p || '').split(/[\\/]/).pop();
  if (tool === 'bash') return ['Run', input.command || ''];
  if (tool === 'write') return ['Write', file(input.filePath)];
  if (tool === 'edit' || tool === 'apply_patch') return ['Edit', file(input.filePath)];
  if (tool === 'read') return ['Read', file(input.filePath)];
  if (tool === 'glob' || tool === 'grep') return ['Search', input.pattern || ''];
  if (tool === 'artifact_create') return ['Create artifact', input.title || ''];
  if (tool === 'artifact_board') return [input.id ? 'Change board' : 'Create board', input.title || input.id || ''];
  if (tool === 'artifact_update') return ['Update artifact', input.id || ''];
  if (tool === 'artifact_video') return [input.id ? 'Change the video page' : 'Show the video', input.title || ''];
  if (tool === 'video_look') return ['Watch', `${file(input.file)}${input.from || input.to ? ` from ${input.from || '0:00'}${input.to ? ` to ${input.to}` : ''}` : ''}`];
  if (tool === 'artifact_make_3d') return ['Make 3D model', input.title || ''];
  if (tool === 'artifact_plan') return [input.id ? 'Change plan' : 'Make plan', input.title || input.id || ''];
  if (tool === 'artifact_step') return [`Step ${input.step || ''}`, { doing: 'started', done: `done. ${input.checked || ''}`, todo: 'open again' }[input.status] || ''];
  if (tool === 'artifact_guide_3d') return ['Read the 3D rules', ''];
  if (tool === 'artifact_read') return ['Read artifact', input.id || ''];
  if (tool === 'invalid') return ['Not available now', input.tool || ''];
  if (tool === 'question') return ['Question', input.questions?.[0]?.question || ''];
  if (tool === 'todowrite') return ['To-do list', 'updated'];
  if (tool === 'webfetch') return ['Open page', input.url || ''];
  if (tool === 'task') return ['Helper', input.description || ''];
  if (tool.startsWith('apps_')) return [{ open: 'Open', read: 'Read', click: 'Press a button in', type: 'Write in', save: 'Save the text of' }[tool.slice(5)] || 'Use', { notepad: 'Notepad', calculator: 'Calculator' }[input.app] || ''];
  if (tool.startsWith('browser_')) return ['Browser', [tool.replace(/^browser_(browser_)?/, '').replace(/_/g, ' '), input.url || input.element || input.text].filter(Boolean).join(': ')];
  return [tool, ''];
}

// The artifact that a step saved: { version, title, id }, or null.
function madeIn({ type, tool, state }) {
  if (type !== 'tool' || state.status !== 'completed' || !/^artifact_(create|update|board|plan|video)$/.test(tool)) return null;
  const found = /^Version (\d+) of "([^\n]*?)" is now [\s\S]*Artifact id: ([a-z0-9-]+)\s*$/.exec(state.output || '');
  return found && { version: Number(found[1]), title: found[2], id: found[3] };
}

function toolNode(part) {
  const { tool, state } = part;
  if (tool === 'task') return taskNode(part);
  const { lufas, ...input } = state.input || {}; // lufas: added by the use-apps.js plugin
  const [name, detail] = describeTool(tool, input);
  const suffix = { pending: ' (preparing)', running: ' (running)', error: ' (failed)' }[state.status] || '';
  const node = el('details', { className: `step${state.status === 'error' ? ' failed' : ''}` },
    el('summary', { title: detail }, el('b', { textContent: name + suffix }), ` ${detail}`));
  const body = el('div', { className: 'body' });
  // Fill the details only when opened, so long chats stay quick.
  const fill = () => {
    if (body.childNodes.length) return;
    const diff = state.metadata?.diff;
    if (tool === 'bash') body.append(el('pre', { textContent: input.command || '' }));
    else if (diff) body.append(diffNode(diff));
    else if (tool === 'write') body.append(el('pre', { textContent: input.content || '' }));
    else if (Object.keys(input).length) body.append(el('pre', { textContent: JSON.stringify(input, null, 2) }));
    for (const a of state.attachments || []) {
      if (/^data:image\//.test(a.url)) body.append(el('img', { src: a.url, alt: tool === 'video_look' ? 'Pictures from the video' : 'Screenshot taken by the AI' }));
    }
    const output = state.error || state.output;
    if (output && !diff) body.append(el('pre', { textContent: output.slice(0, 20000) }));
  };
  node.append(body);
  node.ontoggle = () => { if (node.open) fill(); };
  const made = madeIn(part);
  if (!made) return node;
  return el('div', {}, node, el('button', {
    type: 'button', className: 'openArtifact', textContent: `Open “${made.title}”, version ${made.version}`, onclick: () => openArtifact(made.id, made.version),
  }));
}

function diffNode(diff) {
  const pre = el('pre');
  for (const line of diff.split('\n')) {
    if (/^(Index:|===|---|\+\+\+)/.test(line)) continue;
    pre.append(el('span', { className: line[0] === '+' ? 'plus' : line[0] === '-' ? 'minus' : '', textContent: `${line}\n` }));
  }
  return pre;
}

/* Auto: approve normal commands without asking */

// The rules are in auto.js. This finds the step a request belongs to, so reading can be told from changing.
async function whereOf(request, dir) {
  const appDir = (make3d.state?.folder || '').replace(/\\models3d$/i, '');
  const { messageID, callID } = request.tool || {};
  // Pictures of the screen that this chat took, so it may tidy them up again.
  if (request.permission === 'bash' && callID && /\.(png|jpe?g)\b/i.test(request.metadata?.command || '')) {
    const res = await fetch(`/oc/session/${request.sessionID}/message?directory=${encodeURIComponent(dir)}`);
    const steps = res.ok ? (await res.json()).flatMap(m => m.parts).filter(p => p.type === 'tool') : [];
    const step = steps.find(p => p.callID === callID);
    if (!step) return { dir, appDir };
    const made = steps.filter(p => /^browser_(browser_)?take_screenshot$/.test(p.tool) && p.state?.status === 'completed')
      .map(p => /\]\(\.[\\/]([\w.-]+\.(?:png|jpe?g))\)/i.exec(p.state.output || '')?.[1]).filter(Boolean);
    return { dir, appDir, made, step: { tool: 'bash', input: step.state?.input } };
  }
  // A script file is read first, so the rules can be used on what is inside.
  const file = request.permission === 'bash' && callID && scriptOf(request.metadata?.command);
  if (file) {
    const res = await fetch(`/oc/session/${request.sessionID}/message?directory=${encodeURIComponent(dir)}`);
    const step = res.ok && (await res.json()).flatMap(m => m.parts).find(p => p.callID === callID);
    let script = '';
    if (step && !step.state?.input?.workdir) {
      const found = await fetch(`/api/script?${new URLSearchParams({ dir, file })}`);
      if (found.ok) script = (await found.json()).text;
    }
    request.why = whyScript(script, { dir, appDir });
    return { dir, appDir, script };
  }
  if (request.permission !== 'external_directory' || !callID) return { dir, appDir };
  const open = chat.messages.get(messageID);
  let info = open?.info;
  let step = open && [...open.parts.values()].map(e => e.data).find(p => p.callID === callID && Object.keys(p.state?.input || {}).length);
  if (!step) {
    const res = await fetch(`/oc/session/${request.sessionID}/message?directory=${encodeURIComponent(dir)}`);
    const message = res.ok && (await res.json()).find(m => m.info.id === messageID);
    if (!message) return { dir, appDir };
    info = message.info;
    step = message.parts.find(p => p.callID === callID);
  }
  return { dir, appDir, online: !['ollama', 'strata'].includes(info.providerID), step: step && { tool: step.tool, input: step.state?.input } };
}

// True when Auto or Full Dive answered it.
async function autoAnswer(request, dir) {
  if (asking === 'ask') return false;
  try {
    const where = await whereOf(request, dir), dive = await diving();
    if (asking === 'ask') return false;
    if (!isSafe(request, where)) {
      if (!dive) return false;
      const stop = diveStop(request, where);
      if (stop) { request.why = stop; return false; }
    }
    const res = await fetch(`/oc/permission/${request.id}/reply?directory=${encodeURIComponent(dir)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reply: 'once' }),
    });
    if (res.ok) return true;
    // Another window may have answered it already. Then there is nothing left to ask.
    const left = await fetch(`/oc/permission?directory=${encodeURIComponent(dir)}`);
    return left.ok && !(await left.json()).some(p => p.id === request.id);
  } catch { return false; }
}

// Chats in the other folders also keep going while Auto or Full Dive is on.
async function autoElsewhere(folders) {
  if (asking === 'ask') return;
  if (await diving()) for (const { sessions } of folders) for (const { id, waiting } of sessions) if (waiting && id !== chat.id) await diveElsewhere(id);
  for (const { dir, sessions } of folders) {
    if (dir === chat.dir || !sessions.some(s => s.waiting)) continue;
    try {
      const res = await fetch(`/oc/permission?directory=${encodeURIComponent(dir)}`);
      if (res.ok) for (const request of await res.json()) await autoAnswer(request, dir);
    } catch {}
  }
}

// Answers for every chat in the open folder. "Once" keeps the blocked commands blocked.
async function ask(request) {
  if (!await autoAnswer(request, chat.dir)) addRequest('permission', request);
}

// When Lufas asks: "ask" for every command, "auto" for risky ones, "dive" (Full Dive Mode) for almost nothing.
// Full Dive ends when Lufas closes: it belongs to one run of the server. Then the choice before it counts again.
const MODES = [
  { key: 'ask', name: 'Ask', about: 'Asks before every command' },
  { key: 'auto', name: 'Auto', about: 'Asks only about risky commands' },
  { key: 'dive', name: 'Full Dive', about: 'Almost never asks, even before deleting' },
];
const usual = () => localStorage.auto === 'on' ? 'auto' : 'ask';
let asking = sessionStorage.dive ? 'dive' : usual();
const readRun = async () => { const res = await fetch('/api/run'); if (!res.ok) throw new Error('Lufas does not answer. Try again.'); return (await res.json()).run; };

// Is Full Dive on, in this same run of Lufas?
async function diving() {
  if (asking !== 'dive') return false;
  try {
    if (await readRun() === sessionStorage.dive) return asking === 'dive';
    setAsking(usual());
  } catch {}
  return false;
}

function drawAsking() {
  const now = MODES.find(m => m.key === asking), dive = asking === 'dive';
  $('modeName').textContent = dive ? 'Full Dive is on' : now.name;
  $('modeButton').classList.toggle('dive', dive);
  $('modeButton').title = `When Lufas asks you: ${now.name}. ${now.about}.`;
  $('modeMenu').replaceChildren(el('p', { className: 'menuTitle', textContent: 'When should Lufas ask you?' }), ...MODES.map(({ key, name, about }) => {
    const choice = el('button', { type: 'button', className: 'choice', onclick: () => { closeMenus(); if (key === 'dive' && asking !== 'dive') $('dive').showModal(); else setAsking(key); } },
      el('span', { textContent: name }), el('small', { textContent: about }));
    if (key === asking) choice.setAttribute('aria-current', 'true');
    return choice;
  }));
}

// Also answers what is already waiting.
function setAsking(key) {
  asking = key;
  if (key !== 'dive') { delete sessionStorage.dive; localStorage.auto = key === 'auto' ? 'on' : 'off'; }
  drawAsking();
  if (key === 'ask') return;
  for (const { kind, request } of [...chat.requests.values()]) {
    if (kind === 'permission') { removeRequest(request.id); ask(request); }
  }
  if (key === 'dive') appsUse.load();
}
$('diveNo').onclick = () => $('dive').close();
$('diveYes').onclick = async () => {
  $('dive').close();
  try { sessionStorage.dive = await readRun(); setAsking('dive'); showError(''); } catch (error) { showError(error.message); }
};
drawAsking();
diving(); // after a restart of Lufas, the page may still remember an old one

/* Permissions and questions */

const answered = new Set(); // requests that were settled, maybe while this page was still checking them
async function addRequest(kind, request) {
  const id = chat.id;
  if (request.sessionID !== id) {
    // A helper started by this chat may also ask.
    try { if (!id || (await api(`/session/${request.sessionID}`)).parentID !== id) return; } catch { return; }
    if (id !== chat.id) return;
  }
  if (answered.has(request.id)) return;
  chat.requests.set(request.id, { kind, request });
  drawRequests();
}

function removeRequest(id) {
  if (chat.requests.delete(id)) drawRequests();
}

function drawRequests() {
  const shown = new Set([...$('requests').children].map(n => n.dataset.id));
  for (const node of [...$('requests').children]) if (!chat.requests.has(node.dataset.id)) node.remove();
  for (const [id, { kind, request }] of chat.requests) {
    if (shown.has(id)) continue;
    const node = kind === 'permission' ? permissionNode(request) : questionNode(request);
    node.dataset.id = id;
    $('requests').append(node);
  }
  drawStatus();
}

function answerButton(label, node, send, primary) {
  return el('button', { type: 'button', textContent: label, className: primary ? 'primary' : '', onclick: async () => {
    const buttons = [...node.querySelectorAll('button')];
    buttons.forEach(b => { b.disabled = true; });
    try { await send(); removeRequest(node.dataset.id); showError(''); }
    catch (error) { buttons.forEach(b => { b.disabled = false; }); showError(error.message); }
  } });
}

function permissionNode(p) {
  const titles = {
    bash: 'The AI wants to run a command', edit: 'The AI wants to change a file',
    external_directory: 'The AI wants to use files outside this folder',
    doom_loop: 'The AI keeps repeating the same step. Let it continue?',
  };
  const node = el('div', { className: 'request' });
  const detail = p.metadata?.command || p.metadata?.filepath || p.patterns.join('\n');
  const reply = answer => () => api(`/permission/${p.id}/reply`, { reply: answer });
  const buttons = el('div', { className: 'buttons' }, answerButton('Deny', node, reply('reject')));
  if (p.always?.length) {
    const always = answerButton('Always allow', node, reply('always'));
    always.title = `Stops asking about: ${p.always.join(', ')}`;
    buttons.append(always);
  }
  buttons.append(answerButton('Allow once', node, reply('once'), true));
  const why = asking !== 'ask' && (p.why || whyAsked(p));
  node.append(el('h3', { textContent: titles[p.permission] || `The AI wants to use: ${p.permission}` }),
    why ? el('p', { className: 'note', textContent: `${asking === 'dive' ? 'Full Dive' : 'Auto'} is asking because ${why}.` }) : '', el('pre', { textContent: detail }), buttons);
  return node;
}

function questionNode(q) {
  const node = el('div', { className: 'request' });
  const fields = q.questions.map((question, n) => {
    const group = el('fieldset', {}, el('legend', { textContent: question.question }));
    for (const option of question.options) {
      group.append(el('label', {}, el('input', { type: question.multiple ? 'checkbox' : 'radio', name: `${q.id}-${n}`, value: option.label }),
        option.description ? `${option.label}: ${option.description}` : option.label));
    }
    const own = question.custom === false ? null : el('input', { type: 'text', placeholder: 'Or type your own answer' });
    own?.setAttribute('aria-label', 'Your own answer');
    if (own) group.append(own);
    return { group, own };
  });
  const collect = () => fields.map(({ group, own }) => {
    const picked = [...group.querySelectorAll('input:checked')].map(i => i.value);
    const typed = own?.value.trim();
    return typed ? (group.querySelector('[type=checkbox]') ? [...picked, typed] : [typed]) : picked;
  });
  node.append(el('h3', { textContent: 'The AI has a question' }), ...fields.map(f => f.group), el('div', { className: 'buttons' },
    answerButton('Skip', node, () => api(`/question/${q.id}/reject`, {})),
    answerButton('Answer', node, () => {
      const answers = collect();
      if (answers.some(a => !a.length)) throw new Error('Answer every question first, or choose Skip.');
      return api(`/question/${q.id}/reply`, { answers });
    }, true)));
  return node;
}

/* Status, tokens and chat memory */

function drawAll() {
  if (!chat.messages.size && !chat.draft && !$('messages').querySelector('.welcome')) {
    $('messages').replaceChildren(chat.id ? el('div', { className: 'welcome' }, el('h1', { textContent: 'Loading chat…' })) : startScreen());
    if (!chat.id) drawNotesLine();
  }
  drawRequests();
  drawUsage();
  drawMeta();
}

// A busy service is tried again within seconds. A used-up limit can take hours, so then say what to do.
function retryText() {
  // The server starts the model's program again: see revive() in server.js.
  const local = currentModel() && !isOnline(currentModel());
  if (local && /cannot connect|unable to connect|refused|reset|fetch failed/i.test(chat.retry)) {
    const name = currentModel().provider === 'ollama' ? 'Ollama' : 'Strata';
    return chat.ollamaOff && name === 'Ollama' ? `${chat.ollamaOff}. The AI goes on when it is back, or press Stop.` : `${name} stopped. Lufas is starting it again, then the AI goes on by itself…`;
  }
  if (!chat.retryAt || chat.retryAt - Date.now() < 60000) return `Trying again: ${chat.retry}`;
  const when = new Date(chat.retryAt), today = when.toDateString() === new Date().toDateString();
  const time = when.toLocaleString([], { ...(today ? {} : { weekday: 'short' }), hour: 'numeric', minute: '2-digit' });
  return `This model reached its limit. It tries again at ${time}. To go on now, choose another model and send a message.`;
}

function drawStatus() {
  // Between sending and the AI's first sign of life there is a short gap. Without this the line would blink.
  const active = chat.busy || chat.sending || Date.now() - chat.sentAt < 1500;
  // Messages can be sent while the AI works. opencode keeps them and the AI reads them after its current step.
  $('send').disabled = chat.sending;
  $('stop').hidden = !chat.busy;
  $('stop').disabled = false;
  let text = '';
  if (chat.requests.size || appsUse.waits()) text = 'Waiting for your answer';
  else if (chat.retry && !chat.sending) text = retryText();
  else if (active) {
    const seconds = chat.startedAt ? Math.round((Date.now() - chat.startedAt) / 1000) : 0;
    const time = `${seconds >= 60 ? `${Math.floor(seconds / 60)} min ` : ''}${seconds % 60} s`;
    text = `Working… ${time}`;
    const last = [...chat.messages.values()].pop();
    const quiet = chat.draft || !last || last.info.role === 'user' || !last.parts.size;
    // Strata answers only when Qwen 4 is loaded. Ollama loads its model with the first message.
    if (chat.loading) text = seconds > 1 ? `Loading ${chat.loading}… ${time}. This can take a minute or two.` : 'Sending…';
    else if (seconds > 8 && quiet && currentModel()?.provider === 'ollama') text = `Loading the model and reading your message… ${time}`;
    else if (seconds > 8 && quiet) text = `Reading your message… ${time}`;
  }
  if ($('status').textContent !== text) $('status').textContent = text;
  $('status').hidden = !text;
}
setInterval(() => { if (chat.busy || chat.sending) drawStatus(); }, 1000);

const tokensOf = info => {
  const t = info.tokens || {};
  return { fresh: (t.input || 0) + (t.cache?.write || 0), reused: t.cache?.read || 0, written: (t.output || 0) + (t.reasoning || 0) };
};

function drawUsage() {
  const replies = [...chat.messages.values()].map(m => m.info).filter(i => i.role === 'assistant');
  const total = { fresh: 0, reused: 0, written: 0 };
  let used = 0;
  for (const info of replies) {
    const t = tokensOf(info);
    for (const key in total) total[key] += t[key];
    const size = t.fresh + t.reused + t.written;
    if (size) used = info.summary ? t.written : size;
  }
  const limit = currentModel()?.limit || 0;
  const percent = limit ? Math.min(100, Math.round(used / limit * 100)) : 0;
  $('fill').style.width = `${percent}%`;
  $('meter').setAttribute('aria-valuenow', percent);
  const high = percent >= 75;
  $('usage').classList.toggle('high', high);
  $('freshChat').hidden = !high;
  $('saveNotes').hidden = !high || Boolean(chat.helper);
  $('usageText').textContent = !used ? 'No memory used yet'
    : `${percent}% of memory used · ${inK(used)} of ${inK(limit)}`;
  $('usage').title = used ? `${high ? 'A new chat will be faster. ' : ''}Chat memory: ${number(used)} of ${number(limit)} tokens. This chat so far: ${number(total.fresh)} new tokens read, ${number(total.reused)} reused, ${number(total.written)} written` : '';
}

// A step that changed a file or an artifact. A command can do that too, unless it only reads.
const SAVES = /-OutFile|\s-o\s|\s>{1,2}\s*[^\s&$]|\b(?:Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item|Rename-Item|Expand-Archive|npm|npx|pnpm|yarn|git|pip|mkdir|rm|del|mv|cp|node|python|py|bun|deno)\b/i;
const savedSomething = p => p.type === 'tool' && p.state?.status === 'completed'
  && (/^(?:write|edit|files_download|artifact_(?:create|update|board|plan|step|video|make_3d))$/.test(p.tool) || (p.tool === 'bash' && SAVES.test(p.state.input?.command || '')));

const inK = tokens => tokens < 1000 ? String(tokens) : `${Math.round(tokens / 1000)}k`; // 131072 -> 131k

// Under each finished answer: tokens written, speed and time for that turn.
// Marks messages that were sent while the AI was working and that it has not read yet.
function drawWaiting() {
  const all = [...chat.messages.values()];
  const read = all.reduce((id, m) => m.info.parentID > id ? m.info.parentID : id, '');
  all.forEach((m, n) => {
    if (m.info.role !== 'user' || helperPart(m, 'start') || helperPart(m, 'report')) return; // nothing to answer
    const before = all[n - 1];
    let text = '';
    if (m.info.id > read && before) {
      const working = before.info.role === 'user' ? before.waitNode : !before.info.time.completed || before.info.finish === 'tool-calls';
      if (chat.busy && working) text = 'Waiting. The AI reads this after its current step.';
      else if (!chat.busy && !chat.sending && (before.info.error || before.waitNode)) text = 'Not answered, because the AI was stopped. Your next message includes it.';
    }
    if (!text) { m.waitNode?.remove(); m.waitNode = null; return; }
    if (!m.waitNode) keepBottom(() => m.node.append(m.waitNode = el('p', { className: 'meta' })));
    if (m.waitNode.textContent !== text) m.waitNode.textContent = text;
  });
}

function drawMeta() {
  foldSoon();
  drawWaiting();
  let turn = null;
  const turns = [];
  for (const m of chat.messages.values()) {
    if (m.info.role === 'user') turns.push(turn = { start: m.info.time.created, asked: m, replies: [] });
    else turn?.replies.push(m);
  }
  keepBottom(() => turns.forEach((t, n) => {
    const last = t.replies[t.replies.length - 1];
    for (const m of t.replies) { m.metaNode?.remove(); m.metaNode = null; }
    if (!last?.info.time.completed || (chat.busy && n === turns.length - 1)) return;
    const written = t.replies.reduce((sum, m) => sum + tokensOf(m.info).written, 0);
    if (!written) return;
    const bits = [`${number(written)} tokens`];
    const cost = t.replies.reduce((sum, m) => sum + (m.info.providerID?.startsWith('online-') ? m.info.cost || 0 : 0), 0);
    if (cost) bits.push(`about $${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)}`);
    // Speed of the final reply, from its first written token.
    const parts = [...last.parts.values()].map(e => e.data);
    const start = parts.find(p => (p.type === 'text' || p.type === 'reasoning') && p.time?.start)?.time.start;
    const seconds = (last.info.time.completed - start) / 1000;
    if (start && seconds > 0.5 && !parts.some(p => p.type === 'tool')) bits.push(`${number(tokensOf(last.info).written / seconds)} per second`);
    const took = Math.round((last.info.time.completed - t.start) / 1000);
    bits.push(took >= 60 ? `${Math.floor(took / 60)} min ${took % 60} s` : `${took} s`);
    last.metaNode = el('p', { className: 'meta', textContent: bits.join(' · ') });
    const thinking = thoughtRuns(t.replies);
    if (thinking.length) {
      const shown = () => thinking.some(id => openRuns.has(id));
      const toggle = el('button', { type: 'button', className: 'showThinking', textContent: shown() ? 'Hide thinking' : 'Show thinking', onclick: () => {
        const on = !shown();
        for (const id of thinking) { if (on) openRuns.add(id); else openRuns.delete(id); }
        toggle.textContent = on ? 'Hide thinking' : 'Show thinking';
        follow = false; // stay at this place in the chat
        foldSteps();
      } });
      last.metaNode.append(' · ', toggle);
    }
    if (last.info.finish === 'length') {
      last.metaNode.className = 'meta cut';
      last.metaNode.append('. The reply was cut off because it reached the length limit. Ask for a smaller version, or for one part at a time.');
    }
    // Nothing follows the summary: the summary-loop plugin stopped the AI there.
    const has = (message, test) => [...message?.parts.values() || []].some(e => test(e.data));
    if (last.info.summary === true && !last.info.error && has(t.asked, p => p.type === 'compaction' && p.auto) && !has(turns[n + 1]?.asked, p => p.metadata?.compaction_continue)) {
      last.metaNode.className = 'meta cut';
      last.metaNode.textContent = 'Paused, so the AI does not go round in circles: its memory filled up again right after a summary. Start a new chat and ask for one smaller part, or send "continue" to try again.';
    }
    // The loop-stop plugin refused the same failing step a few times, and then ended the attempt. Mostly it sends the
    // AI a new start at once, and the next lines of the chat say so.
    const refused = p => p.type === 'tool' && String(p.state?.error).includes('Lufas refused this step');
    const helped = /^Lufas (?:help|report):/, gotHelp = turn => has(turn?.asked, p => p.type === 'text' && p.synthetic && helped.test(p.text));
    const again = () => last.metaNode.append(' · ', el('button', { type: 'button', className: 'showThinking', textContent: 'Try another way', onclick: () => sendText('Try it again in a really different way, and finish everything I asked for.') }));
    if (has(t.asked, p => p.type === 'text' && p.synthetic && p.text.startsWith('Lufas report:')) && !last.info.error && n === turns.length - 1) again();
    // It got stuck: then its last words are often wrong, so the page says when nothing was saved.
    const since = turns.slice(turns.slice(0, n + 1).findLastIndex(b => textOfMessage(b.asked)), n + 1);
    if (since.some(gotHelp) && !gotHelp(turns[n + 1]) && !since.some(b => b.replies.some(m => [...m.parts.values()].some(e => savedSomething(e.data))))) {
      last.metaNode.append(el('span', { className: 'nothing', textContent: 'Nothing was changed. The AI got stuck and saved no file or artifact, whatever it says here.' }));
    }
    // The tester said it is still broken, and then the AI changed nothing.
    const retried = turns.slice(0, n + 1).findLastIndex(b => textOfMessage(b.asked) || has(b.asked, p => p.metadata?.again));
    if (has(turns[retried]?.asked, p => p.metadata?.again) && !gotHelp(turns[n + 1]) && !turns.slice(retried, n + 1).some(b => b.replies.some(m => [...m.parts.values()].some(e => savedSomething(e.data))))) {
      last.metaNode.append(el('span', { className: 'nothing', textContent: 'Not fixed. The AI changed nothing after the test, whatever it says here.' }));
    }
    if (last.info.error?.name === 'MessageAbortedError' && !gotHelp(turns[n + 1]) && t.replies.reduce((n, m) => n + [...m.parts.values()].filter(e => refused(e.data)).length, 0) >= 3) {
      last.metaNode.className = 'meta cut';
      last.metaNode.textContent = 'Stopped, because the AI kept trying a step that does not work.';
      if (n === turns.length - 1) again();
    }
    drawUndo(t, last, n, turns);
    last.node.append(last.metaNode);
  }));
  drawReverted();
  drawHelpers();
}

/* Writing a message */

function fitPrompt() {
  $('prompt').style.height = 'auto';
  $('prompt').style.height = `${$('prompt').scrollHeight}px`;
}

async function addPictures(files) {
  for (const file of files) {
    if (!file.type.startsWith('image/')) { showError(`${file.name} is not a picture.`); continue; }
    try {
      // Shrink large pictures and convert every format to one the model reads.
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = el('canvas', { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      // The file for the AI to use in a page: the picture itself, or a smaller copy when it is too large for that.
      const name = (file.name || 'picture').replace(/\.\w+$/, '');
      const fits = /^image\/(png|jpeg|webp|gif)$/.exec(file.type)?.[1], own = fits && file.size <= 4 * 1024 * 1024;
      const kept = own ? file : await new Promise(done => canvas.toBlob(done, 'image/jpeg', 0.9));
      chat.pictures.push({ url: canvas.toDataURL('image/png'), name: `${name}.png`, file: kept, fileName: `${name}.${own ? fits.replace('jpeg', 'jpg') : 'jpg'}` });
      showError('');
    } catch { showError(`${file.name || 'That picture'} could not be opened.`); }
  }
  drawPictures();
}

function drawPictures() {
  $('pictures').replaceChildren(...chat.pictures.map((p, n) => {
    const remove = el('button', { type: 'button', textContent: '×', onclick: () => { chat.pictures.splice(n, 1); drawPictures(); } });
    remove.setAttribute('aria-label', `Remove ${p.name}`);
    return el('div', { className: 'picture' }, el('img', { src: p.url, alt: p.name }), remove);
  }), ...fileNodes());
  drawVideoNote();
}

// Plan first uses the "planner" agent from opencode.json, which cannot change files or run commands.
function setPlanFirst(on) {
  chat.wantsPlan = on;
  chat.plan = on && Boolean(chat.canPlan) && !chat.helper;
  $('planFirst').hidden = !chat.canPlan || Boolean(chat.helper);
  $('planFirst').setAttribute('aria-pressed', chat.plan);
  $('prompt').placeholder = chat.helper ? (chat.helper.kind === 'tester' ? 'Ask the tester to try something else' : chat.helper.kind === 'photos' ? 'Ask the photo checker something else' : chat.helper.kind === 'video' ? 'Ask something else about this video' : chat.helper.kind === 'notes' ? 'Ask something about these notes' : chat.helper.kind === 'changes' ? 'Ask something about these changes' : 'Ask the research helper something else') : chat.plan ? 'Describe what to plan, or what to change in the plan' : 'Describe what to build or fix';
}
$('planFirst').onclick = () => { setPlanFirst(!chat.plan); $('prompt').focus(); };

// Sends a message from a button, and keeps what the user was typing.
function sendText(text) {
  const box = $('prompt'), typed = box.value;
  box.value = text;
  send(true);
  box.value = typed; // if it was not sent, the reason is shown above the box
  fitPrompt();
}

// While a model waits for its limit, opencode keeps new messages behind that wait, also for another model.
// So the wait is ended first. A chat that is really working is left alone.
async function endWait(id, dir) {
  const status = async () => (await api('/session/status', undefined, dir))[id]?.type || 'idle';
  if (await status() !== 'retry') return;
  await api(`/session/${id}/abort`, {}, dir);
  for (let i = 0; i < 20 && await status() !== 'idle'; i++) await new Promise(done => setTimeout(done, 250));
}

// Only one local model fits on the graphics card, so the server swaps them first.
async function loadModel(model, draft) {
  if (isOnline(model)) return;
  chat.loading = model.name.replace(/\s*\(.*\)$/, '');
  drawStatus();
  const ready = await fetch('/api/prepare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: model.provider, model: model.id }) });
  if (!ready.ok) throw new Error((await ready.json().catch(() => ({}))).error || 'The model did not start.');
  if (chat.sending === draft) { chat.loading = ''; if (!chat.busy) chat.startedAt = Date.now(); drawStatus(); }
}

// force: the user already saw the hint about 3D and chose to send.
async function send(force) {
  const text = $('prompt').value.trim();
  const pictures = [...chat.pictures];
  const files = [...chat.files];
  if ((!text && !pictures.length && !files.length) || chat.sending) return;
  const film = /^\/video(?:\s+([\s\S]*))?$/i.exec(text);
  if (film) { $('prompt').value = ''; fitPrompt(); return openMakeVideo(film[1] || ''); }
  const song = makeMusic.state?.comfy && /^\/music(?:\s+([\s\S]*))?$/i.exec(text);
  if (song) { $('prompt').value = ''; fitPrompt(); return openMakeMusic(song[1] || ''); }
  const command = commandIn(text);
  if (command) return startHelper(command.kind, command.ask);
  const model = currentModel();
  if (!model) return showError('No AI model was found. Check that opencode is running.');
  if (!isInstalled(model)) return showError(`${model.name} cannot run. ${chat.ollamaOff || 'It is not installed'}. Choose another model.`);
  if (pictures.length && !model.pictures) return showError(`${model.name} cannot read pictures. Choose another model or remove the picture.`);
  if (!isOnline(model) && (cardBusyVideo() || cardBusyMusic())) return showError(`A ${cardBusyVideo() ? 'video' : 'song'} is being made on the graphics card. Wait until it is ready, or press Cancel.`);
  if (!isOnline(model) && cardBusy3d()) return showError('The 3D AI is using the graphics card. Wait until it is ready, or press Cancel.');
  if (force !== true && !chat.plan && hintBeforeSend(text)) return;
  // The message moves into the chat at once. Loading a local model can take a minute or more.
  const { dir } = chat;
  let { id } = chat;
  const draft = { since: Date.now(), node: el('div', { className: 'user' }, text && el('div', { textContent: text }),
    ...pictures.map(p => el('img', { src: p.url, alt: p.name })), ...files.map(f => isVideo(f.name) ? videoChip({ name: f.name, file: f.file, size: f.size }) : fileChip(f.name, 'Attached'))) };
  const here = () => chat.draft === draft || (chat.dir === dir && chat.id === id && id !== '');
  const planning = chat.plan, helper = chat.helper?.kind;
  const extra = webParts3d(), tools = { artifact_make_3d: !planning && !helper && toolOn3d(pictures) };
  make3d.fromWeb = false;
  chat.sending = draft;
  chat.draft = draft;
  if (!chat.busy) chat.startedAt = Date.now();
  showError('');
  $('prompt').value = '';
  chat.pictures = [];
  chat.files = [];
  drawPictures();
  fitPrompt();
  $('messages').querySelector('.welcome')?.remove();
  $('messages').append(draft.node);
  toBottom();
  drawStatus();
  try {
    if (id) await endWait(id, dir);
    await loadModel(model, draft);
    if (!id) {
      id = (await api('/session', {}, dir)).id;
      // The user may have opened another chat meanwhile. The message still goes to its own chat.
      if (chat.draft === draft) {
        chat.id = id;
        rememberSession(dir, id);
        chatStarted3d();
      } else {
        codeChats.delete('new');
        refreshSessions();
      }
    }
    const ids = [...extra, ...await pictureParts3d(pictures), ...await pictureFiles(pictures, dir), ...await fileParts(files, dir)];
    await api(`/session/${id}/prompt_async`, { model: { providerID: model.provider, modelID: model.id }, ...(helper ? { agent: helper } : planning ? { agent: 'planner' } : model.tools ? {} : { agent: 'chat' }), tools, parts: [
      ...(text ? [{ type: 'text', text }] : []),
      ...pictures.map(p => ({ type: 'file', mime: 'image/png', url: p.url, filename: p.name })),
      ...ids,
    ] }, dir);
    if (chat.id === id) chat.reverted = ''; // the engine deletes the undone messages now
    if (here()) toBottom();
    if (chat.sending === draft && !chat.busy) { chat.sentAt = Date.now(); setTimeout(drawStatus, 1600); }
  } catch (error) {
    // Put everything back, so nothing has to be typed again.
    draft.node.remove();
    if (chat.draft === draft) chat.draft = null;
    $('prompt').value = [text, $('prompt').value.trim()].filter(Boolean).join('\n\n');
    chat.pictures = [...pictures, ...chat.pictures];
    chat.files = [...files, ...chat.files];
    drawPictures();
    fitPrompt();
    drawAll();
    showError(`Your message was not sent. ${error.message}`);
  } finally {
    if (chat.sending === draft) { chat.sending = false; chat.loading = ''; }
    drawStatus();
  }
}

$('composer').onsubmit = event => { event.preventDefault(); send(); };
$('prompt').oninput = fitPrompt;
$('prompt').onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); send(); }
};
$('prompt').onpaste = event => {
  const files = [...event.clipboardData.files];
  if (files.length) { event.preventDefault(); addFiles(files); }
};
$('composer').ondragover = event => { event.preventDefault(); $('composer').classList.add('drop'); };
$('composer').ondragleave = () => $('composer').classList.remove('drop');
$('composer').ondrop = event => { event.preventDefault(); $('composer').classList.remove('drop');
  const isFolder = [...event.dataTransfer.items].some(item => item.webkitGetAsEntry?.()?.isDirectory);
  if (isFolder) return showError('A folder cannot be dropped here. Use + and Add folder.');
  addFiles([...event.dataTransfer.files]);
};
$('file').onchange = () => { addFiles([...$('file').files]); $('file').value = ''; };
$('stop').onclick = async () => {
  $('stop').disabled = true;
  try { await api(`/session/${chat.id}/abort`, {}); } catch (error) { showError(error.message); $('stop').disabled = false; }
};
