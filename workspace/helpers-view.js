// The helpers on the page: the / menu, starting one, its row in the list, its answer and the Test it button.
// helpers.js on the server does the work. The kinds are tester, research, photos, video, notes and changes.
'use strict';

const COMMANDS = [
  { name: '/research', kind: 'research', does: 'A second AI looks it up on the web and brings back a short answer.' },
  { name: '/photos', kind: 'photos', does: 'A second AI looks at each photo and says which do not match.' },
  { name: '/test', kind: 'tester', does: 'A second AI tries what was built. Add a question to test one thing.' },
  { name: '/changes', kind: 'changes', does: 'A second AI explains what changed since your last save, so you can save it.' },
  { name: '/notes', kind: 'notes', does: 'Writes down what was built and decided. New chats in this folder read it first.' },
];
const WORDS = {
  tester: { name: 'Tester', open: 'Open the tester’s chat', stop: 'Stop the tester', working: 'Tester (working). The report comes here when it is done.', stopped: 'You stopped the tester, so there is no report.' },
  research: { name: 'Research', open: 'Open the research chat', stop: 'Stop the research', working: 'Research (working). The answer comes here when it is done.', stopped: 'You stopped the research, so there is no answer.' },
  photos: { name: 'Photo check', open: 'Open the photo check', stop: 'Stop the photo check', working: 'Photo check (working). The report comes here when it is done.', stopped: 'You stopped the photo check, so there is no report.' },
  video: { name: 'Video watcher', open: 'Open the video watcher', stop: 'Stop watching' }, // only the AI starts it
  changes: { name: 'Changes check', open: 'Open the changes check', stop: 'Stop the check', working: 'Reading the changes.', stopped: 'You stopped the check.' },
  notes: { name: 'Project notes', open: 'Open the notes chat', stop: 'Stop writing', working: 'Project notes (writing). New chats in this folder will read them first.', stopped: 'You stopped it, so the notes were not saved.' },
};
const mini = (text, onclick, primary) => el('button', { type: 'button', textContent: text, className: primary ? 'primary' : '', onclick });
const helperPart = (m, note) => [...m.parts.values()].map(e => e.data).find(p => p.metadata?.helper && p.metadata.note === note);

/* The / menu */

// { kind, ask } when the message is a command.
function commandIn(text) {
  const found = /^(\/\w+)(?:\s+([\s\S]*))?$/.exec(text), command = found && COMMANDS.find(c => c.name === found[1].toLowerCase());
  return command ? { kind: command.kind, ask: (found[2] || '').trim() } : null;
}
let commandAt = 0; // the chosen line of the menu
const commandsFor = text => /^\/\w*$/.test(text) ? COMMANDS.filter(c => c.name.startsWith(text.toLowerCase())) : [];
function drawCommands() {
  const found = document.activeElement === $('prompt') && !chat.helper ? commandsFor($('prompt').value) : [];
  commandAt = Math.min(commandAt, Math.max(0, found.length - 1));
  $('commands').hidden = !found.length;
  $('commands').replaceChildren(...found.map((c, n) => el('button', { type: 'button', className: `choice${n === commandAt ? ' chosen' : ''}`, onclick: () => pickCommand(c) },
    el('span', { textContent: c.name }), el('small', { textContent: c.does }))));
}
function pickCommand({ name }) {
  $('prompt').value = `${name} `;
  $('prompt').focus();
  $('commands').hidden = true;
}
$('prompt').addEventListener('input', () => { commandAt = 0; drawCommands(); });
$('prompt').addEventListener('focus', drawCommands);
$('prompt').addEventListener('blur', () => { $('commands').hidden = true; });
$('commands').onpointerdown = event => event.preventDefault(); // the message box keeps the focus, so the click arrives
$('prompt').addEventListener('keydown', event => {
  if ($('commands').hidden || event.shiftKey || event.isComposing) return;
  const found = commandsFor($('prompt').value), { key } = event;
  if (key === 'Escape') $('commands').hidden = true;
  else if (key === 'ArrowDown' || key === 'ArrowUp') { commandAt = (commandAt + (key === 'ArrowDown' ? 1 : found.length - 1)) % found.length; drawCommands(); }
  else if (key === 'Enter' && $('prompt').value.toLowerCase() === found[0]?.name) { $('commands').hidden = true; return; } // it is complete, so it is sent
  else if ((key === 'Tab' || key === 'Enter') && found.length) pickCommand(found[commandAt]);
  else return;
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);

/* Starting one */

async function startHelper(kind, ask = '') {
  const model = currentModel(), { dir } = chat;
  let { id } = chat;
  if (kind === 'changes') { // its answer comes in the Changes window
    if (commandIn($('prompt').value.trim())) { $('prompt').value = ''; fitPrompt(); }
    return changesView.check();
  }
  const typed = $('prompt').value, command = COMMANDS.find(c => c.kind === kind).name;
  if (chat.sending) return;
  if (chat.helper) return showError('This is the chat of a helper. Write here what it should do, without a command.');
  if (kind === 'research' && !ask) return showError('Write what to look up behind /research.');
  if (kind === 'tester' && !id) return showError('There is nothing to test in this chat yet. Make an app or a page first.');
  if (kind === 'notes' && !id) return showError('There is nothing to note in this chat yet.');
  if (kind === 'photos' && !id) return showError('There is no artifact in this chat yet, so there are no photos to check.');
  if (chat.busy) return showError(`The AI is still working. Wait until it is done, or press Stop. Then type ${command} again.`);
  if (chat.pictures.length || chat.files.length) return showError(`Files cannot be sent with ${command}. Remove them first.`);
  if (!model) return showError('No AI model was found. Check that opencode is running.');
  if (!isInstalled(model)) return showError(`${model.name} cannot run. ${chat.ollamaOff || 'It is not installed'}. Choose another model.`);
  if (!model.tools) return showError(`${model.name} can only chat, so it cannot do this. Choose another model.`);
  if (kind === 'photos' && !model.pictures) return showError(`${model.name} cannot see pictures. Choose another model.`);
  if (!isOnline(model) && cardBusy3d()) return showError('The 3D AI is using the graphics card. Wait until it is ready, or press Cancel.');
  const draft = { since: Date.now(), node: el('div', { className: 'user' }, el('div', { textContent: `${command} ${ask}`.trim() })) };
  const byHand = commandIn(typed.trim());
  chat.sending = chat.draft = draft;
  chat.startedAt = Date.now();
  showError('');
  if (byHand) { $('prompt').value = ''; fitPrompt(); }
  $('messages').querySelector('.welcome')?.remove();
  $('messages').append(draft.node);
  toBottom();
  drawHelpers();
  drawStatus();
  try {
    await loadModel(model, draft);
    const made = await postJson('/api/helper', { kind, dir, chat: id, ask, model: { providerID: model.provider, modelID: model.id } });
    if (!id && chat.draft === draft) { // it is a new chat
      id = chat.id = made.chat;
      rememberSession(dir, id);
      chatStarted3d();
      chat.draft = null;
      await loadChat();
    }
    await refreshSessions();
  } catch (error) {
    draft.node.remove();
    if (chat.draft === draft) chat.draft = null;
    if (chat.id === id) {
      if (byHand && !$('prompt').value) { $('prompt').value = typed; fitPrompt(); }
      drawAll();
      showError(`The ${WORDS[kind].name.toLowerCase()} did not start. ${error.message}`);
    }
  } finally {
    if (chat.sending === draft) { chat.sending = false; chat.loading = ''; }
    drawHelpers();
    drawStatus();
  }
}

/* In the list: under its own chat, while it works or while one of the two is open */

function helperRow(dir, session) {
  const { id, name, busy, updated } = session.helper;
  const b = el('button', { className: 'session', title: `${name} for ${session.name}`, onclick: () => openSession(dir, id) },
    el('span', { textContent: name }), el('small', { className: busy ? 'busy' : '', textContent: busy ? 'Working' : timeAgo(updated).replace(/^just /, '').replace(/ ago$/, '') }));
  b.dataset.id = id;
  const row = el('div', { className: 'sessionRow child' }, b);
  Object.assign(row.dataset, { of: session.id, busy });
  return row;
}
function markHelpers() {
  for (const row of document.querySelectorAll('.sessionRow.child')) row.hidden = row.dataset.busy !== 'true' && ![row.dataset.of, row.firstChild.dataset.id].includes(chat.id);
}

/* In the chat */

const openButton = (kind, id) => mini(WORDS[kind].open, () => openSession(chat.dir, id));
function stopButton(kind, id) {
  const stop = mini(WORDS[kind].stop, async () => {
    stop.disabled = true;
    try { await api(`/session/${id}/abort`, {}); } catch (error) { stop.disabled = false; showError(error.message); }
  });
  return stop;
}

const RESULT = /^\s*(?:[-*•]\s*)?\**(WORKS|BROKEN|NOT CHECKED|RIGHT|WRONG|UNSURE)\**\s*:\s*\**\s*(.+)$/i;
const SHOWN = { WORKS: ['good', '✓ Works'], BROKEN: ['bad', '✕ Broken'], 'NOT CHECKED': ['open', '○ Not checked'], RIGHT: ['good', '✓ Right'], WRONG: ['bad', '✕ Wrong'], UNSURE: ['open', '○ Unsure'] };
function readReport(text) {
  const results = [], rest = [];
  for (const line of text.split('\n')) {
    const found = RESULT.exec(line);
    if (found) results.push({ kind: found[1].toUpperCase(), text: found[2].trim() }); else rest.push(line);
  }
  return { results, rest: rest.join('\n').trim() };
}
const checkList = results => el('ul', { className: 'checks' }, ...results.map(r => el('li', {}, el('b', { className: SHOWN[r.kind][0], textContent: SHOWN[r.kind][1] }), el('span', { textContent: r.text }))));
// The same report in the helper's own chat, or null for other text.
function ownReport(text) {
  const { results, rest } = readReport(text);
  return results.length ? el('div', { className: 'md' }, checkList(results), rest ? markdown(rest) : '') : null;
}

// The report of the video watcher: lines that begin with SUMMARY, SCENE, PROMPT and UNSURE. null for other text.
function videoReport(text) {
  if (!/^\W*SCENE\b/im.test(text)) return null;
  const node = el('div', { className: 'md videoReport' }), scenes = el('ul', { className: 'checks' }), unsure = [];
  let rest = [], prompt = '';
  for (const line of text.split('\n')) {
    const found = /^[\s*`>-]*(SUMMARY|SCENE|PROMPT|UNSURE)\b[\s*`:]*(.*?)`?\s*$/i.exec(line), kind = found?.[1].toUpperCase();
    if (kind === 'SCENE') {
      const [when, seen = '', heard = ''] = found[2].split('|').map(part => part.trim());
      scenes.append(el('li', {}, el('b', { textContent: when.replace(/:$/, '') }), el('span', {}, seen, heard && !/^"?nothing"?\.?$/i.test(heard) ? el('small', { textContent: ` Heard: ${heard}` }) : '')));
    } else if (kind === 'UNSURE') unsure.push({ kind: 'UNSURE', text: found[2] });
    else if (kind === 'PROMPT') prompt = found[2];
    else if (prompt) prompt += `\n${line}`;
    else rest.push(kind ? found[2] : line);
  }
  node.append(markdown(rest.join('\n').trim()), scenes, prompt ? markdown(`**Prompt:** ${prompt.trim()}`) : '', unsure.length ? checkList(unsure) : '');
  return node;
}
const reportOf = (kind, text) => kind === 'video' ? videoReport(text) : kind === 'photos' ? ownReport(text) : null;

// The answer of a helper, in the user's chat.
const answerNode = (kind, title, body, ...buttons) => el('div', { className: 'report' },
  el('details', { className: 'step', open: true }, el('summary', {}, el('b', { textContent: WORDS[kind].name }), ` ${title}`), el('div', { className: 'body' }, ...body)),
  el('div', { className: 'acts' }, ...buttons));
const sitesText = n => n ? `read ${n} ${n === 1 ? 'website' : 'websites'}` : 'opened no website, so check this yourself';
function reportNode({ text, metadata: { helper, id, sites, auto, again } }) {
  if (helper === 'notes') return el('div', { className: 'report' }, el('p', { className: 'meta note', textContent: 'Project notes saved. New chats in this folder read them first.' }),
    el('div', { className: 'acts' }, mini('Read them', openNotes), mini('New chat', () => newSession(chat.dir)), openButton(helper, id)));
  const answer = text.slice(text.indexOf('\n')).trim(), open = openButton(helper, id);
  if (helper === 'research') return answerNode(helper, sitesText(sites), [markdown(answer)], open, mini('Ask AI to use it', () => sendText('Use what the research found.'), true));
  const { results, rest } = readReport(answer);
  if (helper === 'photos') {
    const wrong = results.filter(r => r.kind === 'WRONG').length;
    return answerNode(helper, wrong ? `${wrong} ${wrong === 1 ? 'photo does' : 'photos do'} not match` : results.some(r => r.kind === 'RIGHT') ? 'No wrong photos found' : 'Report', [results.length ? checkList(results) : '', rest ? markdown(rest) : ''], open,
      wrong ? mini('Ask AI to replace them', () => sendText('Replace the photos that the photo check called wrong. Leave the others as they are.'), true) : '');
  }
  const broken = results.filter(r => r.kind === 'BROKEN').length;
  if (again) return answerNode(helper, 'Still broken. The AI tries once more', [checkList(results), rest ? markdown(rest) : ''], open);
  const title = auto && broken ? 'Not fixed' : auto && !results.some(r => r.kind === 'WORKS') ? 'Could not be checked' : auto ? 'The tester saw it working' : broken ? `${broken} ${broken === 1 ? 'problem' : 'problems'} found` : results.some(r => r.kind === 'WORKS') ? 'No problems found' : 'Report';
  return answerNode(helper, title, [results.length ? checkList(results) : '', rest ? markdown(rest) : ''], open,
    broken ? mini('Ask AI to fix it', () => sendText('Fix what the tester found. Then check it yourself.'), true) : '');
}

// Research, a photo check or a video that the AI started itself, with the "task" tool. The AI waits for it and uses the answer.
function taskNode({ state }) {
  const kind = ['photos', 'video'].includes(state.input?.subagent_type) ? state.input.subagent_type : 'research', id = state.metadata?.sessionId, working = state.status === 'pending' || state.status === 'running';
  const failed = state.status === 'error' || /state="error"/.test(String(state.output).slice(0, 200));
  const answer = /<task_result>\s*([\s\S]*?)\s*<\/task_result>/.exec(state.output || '')?.[1] || state.error || state.output || '';
  const node = el('details', { className: `step${failed ? ' failed' : ''}` }, el('summary', {}, el('b', { textContent: `${WORDS[kind].name}${working ? ' (working)' : failed ? ' (stopped)' : ''}` }), ` ${state.input?.description || ''}`),
    el('div', { className: 'body' }, answer ? reportOf(kind, answer) || markdown(answer) : el('p', { className: 'meta', textContent: working ? 'The AI goes on when the answer is there.' : 'There is no answer.' })));
  const watching = kind === 'video' && working ? watchingNode(state.input?.prompt || '') : '';
  return el('div', { className: 'task' }, node, watching, el('div', { className: 'acts' }, id ? openButton(kind, id) : '', id && working ? stopButton(kind, id) : ''));
}

// The first lines of a helper's own chat: who started it, and what it was given.
function headNode(kind, { copy, used, auto } = {}, given = '') {
  const back = mini('Back to your chat', () => openSession(chat.dir, chat.helper.of));
  const limit = 'It cannot change your files.';
  const words = kind === 'changes' ? `A second AI explains here what changed in your project. It got the changed lines, not your chat. ${limit}` : kind === 'notes' ? `A second AI writes the project notes here. It has a copy of your chat. ${limit}` : kind === 'photos' ? `A second AI looks at each photo here and compares it with the words of its row. It does not know your chat. ${limit}` : kind === 'video' ? `A second AI watches the video here and writes down what is seen and heard. It does not know your chat. ${limit}` : kind === 'research'
    ? (given ? `A second AI looks this up for you. It knows only your question and your last messages. ${limit}` : `Your AI started this research and wrote the question below. ${limit}`)
    : auto ? `A second AI tests here what you reported. It got the page and your words, not what the AI said about it. ${limit}`
    : copy ? `A second AI tests your app here. It has a copy of your chat. ${limit}` : `A second AI tests your app here. Your chat is ${used}% full, so it got a short version. ${limit}`;
  const show = copy && mini('Show the copied chat', () => {
    show.textContent = $('messages').classList.toggle('showCopied') ? 'Hide the copied chat' : 'Show the copied chat';
    follow = false;
  });
  return el('div', { className: 'report' }, el('p', { className: 'meta note', textContent: words }),
    given && !copy ? el('details', { className: 'step' }, el('summary', {}, el('b', { textContent: 'What it got' })), el('div', { className: 'body' }, el('pre', { textContent: given }))) : '',
    el('div', { className: 'acts' }, back, show || ''));
}
const helperNode = part => part.metadata.note === 'start' ? el('p', { className: 'meta note', textContent: 'You reported a problem, so a second AI tests it.' }) : part.metadata.note === 'report' ? reportNode(part) : part.metadata.note === 'brief' ? headNode(part.metadata.helper, part.metadata, part.text) : null;

// True when the last answer made something new, or changed several files. Then testing it is useful.
const CODE = /\.(?:html?|css|jsx?|mjs|cjs|tsx?|vue|svelte|py|ps1|cs|java|go|rs|php)$/i;
function madeSomething(messages) {
  const changed = new Set();
  let fresh = false;
  for (const { tool, state } of messages.flatMap(m => [...m.parts.values()].map(e => e.data)).filter(p => p.type === 'tool' && p.state.status === 'completed')) {
    const file = String(state.input?.filePath || '');
    if (tool === 'artifact_create' || (tool === 'write' && /(?:^|[\\/])(?:index\.html|server\.js)$/i.test(file))) fresh = true;
    if (['write', 'edit'].includes(tool) && CODE.test(file)) changed.add(file.toLowerCase());
  }
  return fresh || changed.size >= 3;
}

const changedFiles = messages => messages.some(m => [...m.parts.values()].some(({ data: p }) => p.type === 'tool' && ['write', 'edit'].includes(p.tool) && p.state.status === 'completed'));

const helperNow = () => sessionData.flatMap(f => f.sessions).find(s => s.id === chat.id)?.helper;
function drawHelpers() {
  const all = [...chat.messages.values()], now = helperNow();
  keepBottom(() => {
    // What was copied stays folded away in the tester's chat. Research that the AI started has no first lines yet.
    const at = chat.helper ? all.findIndex(m => helperPart(m, 'brief')) : -1;
    all.forEach((m, n) => m.node.classList.toggle('copied', n < at));
    if (chat.helper && at < 0 && all.length && !$('messages').querySelector('.helperHead')) $('messages').prepend(el('div', { className: 'user helperHead' }, headNode(chat.helper.kind)));

    // Under "/test" or "/research": what the helper is doing. Its answer comes as a message of its own.
    const reported = new Set(all.map(m => helperPart(m, 'report')?.metadata.id).filter(Boolean));
    for (const m of chat.helper ? [] : all) {
      const { id, helper: kind, auto } = helperPart(m, 'start')?.metadata || {};
      if (!id) continue;
      const state = reported.has(id) ? 'done' : now?.id !== id ? 'old' : now.busy ? 'working' : now.done || 'ending';
      if (m.helperState === state) continue;
      m.helperState = state;
      m.helperNode?.remove();
      m.helperNode = null;
      if (state === 'done') continue;
      const text = auto && state === 'working' ? 'Testing what you reported… The report comes here when it is done.' : WORDS[kind][state] || (state === 'ending' ? `${WORDS[kind].name} is done. The answer comes in a moment.` : `${WORDS[kind].name} ended without an answer. Its chat may show why.`);
      m.node.after(m.helperNode = el('div', { className: 'helperNow' }, el('p', { className: `meta${state === 'working' ? ' live' : ''}`, textContent: text }), el('div', { className: 'acts' }, openButton(kind, id), state === 'working' ? stopButton(kind, id) : '')));
    }

    // Test it, under the newest answer.
    const last = all.at(-1);
    const turn = all.slice(all.findLastIndex(m => m.info.role === 'user' && [...m.parts.values()].some(e => e.data.type === 'text' && !e.data.synthetic)) + 1);
    const offer = !chat.helper && !chat.busy && !chat.sending && !chat.draft && !now?.busy && last?.info.role === 'assistant' && last.info.finish === 'stop' && !last.info.error && currentModel()?.tools && madeSomething(turn);
    for (const m of all) if (m.testNode && !(offer && m === last)) { m.testNode.remove(); m.testNode = null; }
    if (offer && !last.testNode) {
      const button = mini('Test it', () => startHelper('tester'));
      button.title = 'A second AI tries it in the browser and tells you what works. Same as typing /test.';
      last.testNode = el('div', { className: 'acts' }, button, changedFiles(turn) ? mini('Check changes', () => changesView.check()) : '');
    }
    if (offer) last.node.append(last.testNode); // stays the last line
  });
}
