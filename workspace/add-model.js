// The "Add a model" window. The server (chatmodels.js) does the work. This draws it.
// Uses $ and el from markdown.js, and loadModels and drawModels from chat.js.
const adder = { state: null, tab: 'here', view: 'list', found: null, checking: false, busy: '', error: '', confirm: '', text: '', timer: 0, finished: '', company: 'openrouter', key: '', search: '', models: {} };

const RATINGS = { good: 'Runs well', slow: 'Slow', big: 'Too big', chat: 'Chat only' };
const WORKING = ['download', 'setup', 'test', 'add'];
const working = () => WORKING.includes(adder.state?.job?.step);
const isWaiting = () => adder.state?.waiting.some(w => !w.error); // an online model that is added or removed after the chat
const inGB = bytes => (bytes / 1e9).toFixed(1).replace(/\.0$/, '');

async function readAdder() {
  try {
    const res = await fetch('/api/add-model');
    if (res.ok) takeAdder(await res.json());
  } catch {}
  clearTimeout(adder.timer);
  // Keep looking while something happens, also when the window is closed.
  if (working()) adder.timer = setTimeout(readAdder, 1000);
  else if (isWaiting()) adder.timer = setTimeout(readAdder, 3000);
}

function takeAdder(state) {
  const before = adder.state?.job, waited = adder.state?.waiting.length || 0;
  adder.state = state;
  if (state.waiting.length < waited) loadModels();
  const { job } = state;
  if (job && !before && $('adder').open) adder.view = 'job';
  if (job?.step === 'done' && adder.finished !== job.id) { adder.finished = job.id; loadModels(); }
  if (job && job.step !== 'done') adder.finished = '';
  if (!job) adder.view = 'list';
  drawAdder();
  drawAddLine();
}

async function actAdder(action, body = {}) {
  adder.busy = action;
  adder.error = '';
  drawAdder();
  try {
    const res = await fetch(`/api/add-model/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'That did not work. Try again.');
    if (action === 'check') adder.found = data.found;
    if (data.models) { adder.models[body.company] = data.models; adder.key = ''; }
    if (action === 'forget') delete adder.models[body.company];
    adder.confirm = '';
    if (action === 'start') { adder.view = 'job'; adder.found = null; adder.text = ''; }
    takeAdder(data);
    if (['remove', 'pick', 'drop', 'forget', 'resize'].includes(action)) loadModels();
    readAdder();
  } catch (error) { adder.error = error.message; }
  adder.busy = '';
  drawAdder();
}

/* The line in the AI menu */

function addLineText() {
  const job = adder.state?.job;
  const soon = adder.state?.waiting.find(w => !w.error);
  if (!job) return soon ? `${soon.out ? 'Removing' : 'Adding'} ${soon.name} after the chat…` : 'Add a model…';
  if (job.step === 'download') return `Downloading ${job.name}, ${percent(job)}%`;
  if (WORKING.includes(job.step)) return `Adding ${job.name}…`;
  return job.step === 'done' ? 'Add a model…' : `${job.name} needs you`;
}
const percent = job => job.total ? Math.min(99, Math.floor(job.done / job.total * 100)) : 0;
function drawAddLine() { if ($('addModelText')) $('addModelText').textContent = addLineText(); }

function openAdder() {
  closeMenus();
  const job = adder.state?.job;
  Object.assign(adder, { view: job && job.step !== 'done' ? 'job' : 'list', error: '', confirm: '', found: null });
  if (job?.step === 'done') actAdder('dismiss');
  $('adder').showModal();
  drawAdder();
  readAdder();
}

/* Drawing */

const button = (text, onclick, props = {}) => el('button', { type: 'button', textContent: text, onclick, disabled: Boolean(adder.busy), ...props });
const rating = kind => el('span', { className: `rating ${kind}`, textContent: RATINGS[kind] });
const buttons = (...all) => el('div', { className: 'buttons' }, ...all);

// How much the model remembers before Lufas summarizes the chat.
function sizeLine(model) {
  if (!model.sizes) return null;
  const name = n => `${Math.round(n / 1024)}k`;
  return el('label', { className: 'size' }, el('span', { textContent: 'Context size' }),
    el('select', { disabled: Boolean(adder.busy) || working(), ariaLabel: `Context size of ${model.name}`, onchange: event => actAdder('resize', { id: model.menuId, size: Number(event.target.value) }) },
      ...model.sizes.map(n => new Option(n === model.recommended ? `${name(n)} (recommended)` : name(n), n, n === model.context, n === model.context))),
    el('small', { textContent: adder.busy === 'resize' ? 'Saving…' : '' }));
}

function modelRow(model, about, right) {
  return el('li', {}, el('div', { className: 'what' }, el('b', { textContent: model.name }), el('small', { textContent: about })), rating(model.tools === false ? 'chat' : model.rating), el('div', { className: 'do' }, ...right), sizeLine(model));
}
const sizeNote = () => el('p', { className: 'note', textContent: 'Recommended means a good choice for this PC. A bigger context size remembers more of a long chat, but needs more memory and can be slower. If a model gets slow or does not start, choose a smaller one.' });

function drawPc({ pc }) {
  const card = pc.name ? `${pc.name} with ${pc.card} GB` : 'No NVIDIA card found';
  return el('p', { className: 'pc' }, el('b', { textContent: 'Your PC' }), ` ${card}, ${pc.memory} GB memory${pc.free === null ? '' : `, ${pc.free} GB free`}`);
}

function drawOff(state) {
  return el('div', { className: 'notice' }, el('p', { textContent: state.off }),
    state.canStart ? button(adder.busy === 'ollama' ? 'Starting…' : 'Start Ollama', () => actAdder('ollama'), { className: 'primary' }) : null);
}

function drawHere(state) {
  if (state.off) return [drawOff(state), state.local.length ? el('ul', { className: 'models' }, ...state.local.map(hereRow)) : null, state.local.some(m => m.sizes) ? sizeNote() : null];
  if (!state.local.length) return [el('p', { className: 'note', textContent: 'No models yet. Get one on the Download tab.' })];
  return [drawPc(state), el('ul', { className: 'models' }, ...state.local.map(hereRow)), state.local.some(m => m.sizes) ? sizeNote() : null,
    el('p', { className: 'note', textContent: 'Lufas looks in Ollama and Strata on this PC. Adding a model you already have downloads nothing. A new model in Strata is in the menu after you restart Lufas.' })];
}

function hereRow(model) {
  const skills = model.tools ? `Uses tools${model.pictures ? ', reads pictures' : ''}` : 'Cannot use tools, so it can only talk';
  const about = model.builtIn ? `Runs in Strata. ${skills}` : `${model.size} GB. ${skills}`;
  if (adder.confirm === model.id) {
    return el('li', { className: 'sure' }, el('p', {}, el('b', { textContent: `Remove ${model.name}?` }), ' Deleting its files frees space, and you would have to download it again.'),
      buttons(button('Keep it', () => { adder.confirm = ''; drawAdder(); }), button(`Delete its files (${model.size} GB)`, () => actAdder('remove', { id: model.menuId, files: true })),
        model.hasOriginal ? button('Only take it off the menu', () => actAdder('remove', { id: model.menuId }), { className: 'primary' }) : null));
  }
  if (model.mine) return modelRow(model, about, [button('Remove', () => { adder.confirm = model.id; drawAdder(); })]);
  if (model.menuId) return modelRow(model, about, [el('small', { textContent: 'In your menu' })]);
  return modelRow(model, about, [button('Add', () => actAdder('start', { name: model.id }), { ariaLabel: `Add ${model.name}`, disabled: Boolean(adder.busy) || working() })]);
}

const getButton = (model, main) => {
  const node = button(main ? `Download ${model.size} GB` : `${model.size} GB`, () => actAdder('start', { name: model.id }), {
    ariaLabel: `Download ${model.name}, ${model.size} GB`, disabled: Boolean(adder.busy) || working(), className: main ? 'primary' : '',
  });
  if (!main) node.dataset.icon = 'download';
  return node;
};
const WHY = { big: 'Needs more memory than this PC has', slow: 'Bigger than your graphics card, so it answers slowly' };
const bigCard = model => el('div', { className: 'suggested' }, el('div', { className: 'what' }, el('b', { textContent: model.name }), el('small', { textContent: WHY[model.rating] || model.about }), rating(model.rating)), getButton(model, true));

function drawDownload(state) {
  if (state.off) return [drawOff(state)];
  const form = el('form', { id: 'otherModel', onsubmit: event => { event.preventDefault(); adder.found = null; actAdder('check', { name: adder.text }); } },
    el('label', { htmlFor: 'otherName', textContent: 'Another model' }),
    el('div', {}, el('input', { id: 'otherName', value: adder.text, placeholder: 'Name from Ollama or Hugging Face', autocomplete: 'off', spellcheck: false, required: true, oninput: event => { adder.text = event.target.value; } }),
      el('button', { textContent: adder.busy === 'check' ? 'Checking…' : 'Check', disabled: Boolean(adder.busy) })));
  return [drawPc(state),
    state.suggested ? el('section', {}, el('h3', { textContent: 'Suggested for your PC' }), bigCard(state.suggested)) : null,
    state.more.length ? el('section', {}, el('h3', { textContent: 'More models' }), el('ul', { className: 'models' }, ...state.more.map(m => modelRow(m, WHY[m.rating] || m.about, [getButton(m)])))) : null,
    form, adder.found ? bigCard(adder.found) : null];
}

// The AI engine needs a moment to load its new settings.
async function useNew(id) {
  adder.busy = 'use';
  drawAdder();
  for (let i = 0; i < 20; i++) {
    await loadModels();
    const added = chat.models.find(m => m.id === id && !isOnline(m));
    if (added) { useModel(added.key); break; }
    await new Promise(done => setTimeout(done, 1000));
  }
  adder.busy = '';
  $('adder').close();
  actAdder('dismiss');
}

/* The Online tab: the user's own account at a company */

const money = n => `$${n >= 1 ? +n.toFixed(2) : +n.toPrecision(3)}`;
function priceOf({ cost }) {
  if (!cost) return 'Price not known';
  return cost.input || cost.output ? `${money(cost.input)} in, ${money(cost.output)} out` : 'Free';
}

function pickCompany(id) {
  Object.assign(adder, { company: id, key: '', search: '', error: '', confirm: '' });
  if (adder.state.companies.find(c => c.id === id).hasKey && !adder.models[id]) actAdder('list', { company: id });
  else drawAdder();
}

// Every online model in the menu, from all companies, so that it can be removed without looking for it.
function addedList(companies) {
  const rows = companies.flatMap(company => company.models.map(model => {
    const wait = waitOf(company, model);
    return el('li', {}, el('div', { className: 'what' }, el('b', { textContent: model.name.replace(/ \(free\)$/i, '') }), el('small', { textContent: `${company.name}, ${model.free ? 'free' : 'paid'}` }), waitNote(wait)),
      el('div', { className: 'do' }, button(wait && !wait.error ? 'Cancel' : 'Remove', () => actAdder('drop', { company: company.id, model: model.id }), { disabled: Boolean(adder.busy), ariaLabel: `${wait && !wait.error ? 'Do not remove' : 'Remove'} ${model.name} from ${company.name}` })));
  }));
  return el('section', {}, el('h3', { textContent: rows.length ? `Added models (${rows.length})` : 'Added models' }),
    rows.length ? el('ul', { className: 'models' }, ...rows) : el('p', { className: 'note', textContent: 'None yet. Choose a company below to add one.' }));
}
const waitOf = (company, model) => adder.state.waiting.find(w => w.company === company.id && w.model === model.id);
const waitNote = wait => !wait ? null : el('small', { className: wait.error ? 'error' : 'soon', textContent: wait.error || `A chat is working. This model is ${wait.out ? 'removed' : 'added'} by itself when the chat is finished.` });

function onlineRow(model, company) {
  const about = `${priceOf(model)}. ${model.tools ? `Uses tools${model.pictures ? ', reads pictures' : ''}` : 'Cannot use tools, so it can only talk'}`;
  const added = company.added.includes(model.id);
  const wait = waitOf(company, model);
  return el('li', {}, el('div', { className: 'what' }, el('b', { textContent: model.name }), el('small', { textContent: about }), waitNote(wait)),
    el('div', { className: 'do' }, wait && !wait.error ? button('Cancel', () => actAdder('drop', { company: company.id, model: model.id }), { ariaLabel: `Do not ${wait.out ? 'remove' : 'add'} ${model.name}` }) : button(added ? 'Remove' : 'Add', () => actAdder(added ? 'drop' : 'pick', { company: company.id, model: model.id }), { ariaLabel: `${added ? 'Remove' : 'Add'} ${model.name}` })));
}

function drawOnlineTab({ companies }) {
  const company = companies.find(c => c.id === adder.company);
  const choose = el('select', { id: 'companyPick', disabled: Boolean(adder.busy), onchange: event => pickCompany(event.target.value) },
    ...companies.map(c => new Option(`${c.name}${c.note ? ', free trial' : ''}${c.hasKey ? ' (key saved)' : ''}`, c.id, c.id === company.id, c.id === company.id)));
  const top = [
    addedList(companies),
    el('div', { className: 'notice' }, el('b', { textContent: 'Your messages leave this PC' }), el('p', {}, el('small', { textContent: company.note || 'They go to the company you choose, with the files and pictures the AI reads. You pay that company directly.' }))),
    el('div', { className: 'field' }, el('label', { htmlFor: 'companyPick', textContent: 'Company' }), choose),
  ];
  if (!company.hasKey) {
    return [...top, el('form', { className: 'field', onsubmit: event => { event.preventDefault(); actAdder('key', { company: company.id, key: adder.key }); } },
      el('label', { htmlFor: 'companyKey', textContent: `Your ${company.name} key` }),
      el('div', {}, el('input', { id: 'companyKey', type: 'password', value: adder.key, placeholder: 'Paste it here', autocomplete: 'off', spellcheck: false, required: true, oninput: event => { adder.key = event.target.value; } }),
        el('button', { className: 'primary', textContent: adder.busy === 'key' ? 'Checking…' : 'Check key', disabled: Boolean(adder.busy) })),
      el('small', {}, 'Stored encrypted on this PC. The AI is never given it. Checking costs nothing. ', el('a', { href: company.keyPage, target: '_blank', rel: 'noreferrer', textContent: 'Get a key' })))];
  }
  if (adder.confirm === 'key') {
    return [...top, el('p', {}, el('b', { textContent: `Forget your ${company.name} key?` }), ' Its models also leave your menu. The key keeps working at the company until you delete it there.'),
      buttons(button('Keep it', () => { adder.confirm = ''; drawAdder(); }, { className: 'primary' }), button('Forget key', () => actAdder('forget', { company: company.id })))];
  }
  const saved = el('div', { className: 'savedKey' }, el('span', { className: 'rating good', textContent: 'Key saved' }), button('Forget key', () => { adder.confirm = 'key'; drawAdder(); }));
  const models = adder.models[company.id];
  if (!models) return [...top, saved, el('p', { className: 'note', textContent: adder.busy ? 'Reading the models…' : 'The models could not be read.' }), adder.busy ? null : button('Try again', () => actAdder('list', { company: company.id }))];
  const words = adder.search.toLowerCase().split(/\s+/).filter(Boolean);
  const found = models.filter(m => words.every(w => `${m.name} ${m.id}`.toLowerCase().includes(w))).sort((a, b) => company.added.includes(b.id) - company.added.includes(a.id));
  return [...top, saved,
    el('div', { className: 'field' }, el('label', { htmlFor: 'modelSearch', textContent: 'Models' }),
      el('input', { id: 'modelSearch', value: adder.search, placeholder: `Search ${models.length} models`, autocomplete: 'off', spellcheck: false, oninput: event => { adder.search = event.target.value; drawAdder(); } }),
      company.note ? null : el('small', { textContent: 'Prices are for a million tokens, about 750,000 words. Building an app can use several million, because each step sends the chat again.' })),
    found.length ? el('ul', { className: 'models' }, ...found.slice(0, 30).map(m => onlineRow(m, company))) : el('p', { className: 'note', textContent: 'No model has that name.' }),
    found.length > 30 ? el('p', { className: 'note', textContent: `${found.length - 30} more. Search to find them.` }) : null];
}

function jobTitle(job) {
  if (job.step === 'done') return `${job.name} is in your menu`;
  if (job.step === 'chat only') return 'This model can only chat';
  if (job.step === 'failed') return `${job.name} was not added`;
  return `Adding ${job.name}`;
}

function timeLeft(seconds) {
  if (!seconds || !isFinite(seconds)) return '';
  if (seconds < 90) return ', about a minute left';
  return seconds < 5400 ? `, about ${Math.round(seconds / 60)} minutes left` : `, about ${Math.round(seconds / 3600)} hours left`;
}

function drawJob(job) {
  const order = [...(job.downloaded ? ['download'] : []), 'setup', 'test', 'add'];
  const at = job.step === 'done' ? order.length : job.step === 'chat only' ? order.indexOf('test') : order.indexOf(job.step === 'failed' ? job.failedAt : job.step);
  const failed = job.step === 'failed' || job.step === 'chat only';
  const speed = job.speed ? ` It writes about ${job.speed} tokens a second${job.speed < 10 ? ', which is slow' : ''}.` : '';
  const says = {
    download: n => n < at ? ['Downloaded', `${job.size} GB`] : ['Downloading', n > at ? `${job.size} GB` : `${inGB(job.done)} GB of ${inGB(job.total)} GB${timeLeft(job.left)}`],
    setup: n => n < at ? ['Set up', `Memory for about ${Math.round(job.context / 1024)},000 tokens`] : ['Set it up', 'Chooses a memory size that fits your graphics card'],
    test: n => job.step === 'chat only' ? ['Test failed', `${job.why}${speed}`] : n < at ? (job.why ? ['Tested', 'It can only chat'] : ['Test passed', `It read and changed a small test file.${speed}`]) : ['Test it', 'Asks it to read and change a small test file'],
    add: n => n < at ? ['Added to your menu', job.why ? 'Marked as chat only' : 'Choose it in the AI menu'] : ['Add it to your menu', 'Waits until no chat is working'],
  };
  const steps = order.map((name, n) => {
    const kind = n < at ? 'done' : n > at ? 'next' : failed ? 'bad' : 'now';
    const [title, about] = says[name](n);
    const note = kind === 'bad' && job.error ? job.error : kind === 'now' && job.waiting ? job.waiting : about;
    const item = el('li', { className: kind }, el('b', { textContent: title }), el('small', { textContent: note }));
    if (kind === 'now' && name === 'download') {
      const bar = el('div', { className: 'bar3' }, el('div', {}));
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', 'Download');
      bar.setAttribute('aria-valuenow', percent(job));
      bar.firstChild.style.width = `${percent(job)}%`;
      item.append(bar);
    }
    return item;
  });
  const close = () => $('adder').close();
  const end = {
    'chat only': () => [
      el('p', { className: 'notice' }, 'You can still use it to talk, write and plan in words. It cannot build apps, edit files or use the browser. In the menu it will say ', el('b', { textContent: 'Chat only' }), '.'),
      buttons(job.downloaded ? button('Delete its files', () => actAdder('dismiss', { files: true })) : button('Don’t add it', () => actAdder('dismiss')), button('Test again', () => actAdder('again')), button('Add as chat only', () => actAdder('keep'), { className: 'primary' }))],
    failed: () => [buttons(button('Close', () => { actAdder('dismiss'); close(); }), button('Try again', () => actAdder('again'), { className: 'primary' }))],
    done: () => [buttons(button('Add another', () => actAdder('dismiss')), button('Use it now', () => useNew(job.id), { className: 'primary' }))],
  }[job.step] || (() => [
    el('p', { className: 'note', textContent: 'You can close this and keep chatting. The AI menu shows the progress.' }),
    buttons(button(job.step === 'download' ? 'Cancel download' : 'Cancel', () => actAdder('cancel')), button('Close', close, { className: 'primary' }))]);
  return [el('ol', { className: 'steps' }, ...steps), ...end()];
}

function drawAdder() {
  if (!$('adder').open) return;
  const { state } = adder;
  const job = adder.view === 'job' ? state?.job : null;
  $('adderTitle').textContent = job ? jobTitle(job) : 'Add a model';
  $('adderTabs').hidden = Boolean(job);
  $('adderHere').setAttribute('aria-selected', adder.tab === 'here');
  $('adderGet').setAttribute('aria-selected', adder.tab === 'get');
  $('adderOnline').hidden = !state?.companies; // not before the server knows about them
  $('adderOnline').setAttribute('aria-selected', adder.tab === 'online');
  $('adderError').textContent = adder.error;
  $('adderError').hidden = !adder.error;
  const parts = !state ? [el('p', { className: 'note', textContent: 'Looking at your PC…' })] : job ? drawJob(job) : adder.tab === 'here' ? drawHere(state) : adder.tab === 'get' ? drawDownload(state) : drawOnlineTab(state);
  // Keep the place of the keyboard, because this is drawn again every second during a download.
  const all = [...$('adderBody').querySelectorAll('button, input, select')], place = all.indexOf(document.activeElement), caret = document.activeElement?.selectionStart;
  const next = el('div', {}, ...parts.filter(Boolean));
  if (next.innerHTML !== $('adderBody').innerHTML) {
    $('adderBody').replaceChildren(...next.childNodes);
    const now = [...$('adderBody').querySelectorAll('button, input, select')][place];
    if (place >= 0 && now) { now.focus(); if (now.localName === 'input') now.setSelectionRange(caret, caret); }
  }
}

$('adderHere').onclick = () => { Object.assign(adder, { tab: 'here', error: '', confirm: '' }); drawAdder(); };
$('adderGet').onclick = () => { Object.assign(adder, { tab: 'get', error: '', confirm: '' }); drawAdder(); };
$('adderOnline').onclick = () => { adder.tab = 'online'; if (adder.state) pickCompany(adder.company); };
$('adderClose').onclick = () => $('adder').close();
readAdder();
