// The Changes window: what changed in the project of this chat since its last save, what that means in plain words, and
// saving it. It floats over Lufas, where the user can move, resize and close it, or it is a tab in the right column.
// changes.js on the server does the work.
'use strict';

const changesView = (() => {
  const panel = $('changes');
  const box = (() => { try { return JSON.parse(localStorage.changesBox) || {}; } catch { return {}; } })(); // { x, y, w, h, docked }
  const LEAST = { w: 380, h: 320 };
  let open = false;
  let data = null; // what the server says about the project
  let root = ''; // the project that the user chose, when there are more
  let off = new Map(); // file -> ticked or not, when the user changed it
  let shown = ''; // the file whose lines are open
  let lines = null;
  let note = null; // the name of the save, when the user typed one
  let saved = null; // { count, name } right after a save
  let problem = '';
  let working = ''; // 'check', 'stop', 'save' or 'begin', while Lufas asks the server
  let drawn = '', asking = 0;

  const here = () => chat.id && !chat.helper;
  const query = more => `/api/changes?${new URLSearchParams({ dir: chat.dir, chat: chat.id, root, ...more })}`;
  const remember = () => { localStorage.changesBox = JSON.stringify(box); };
  const ticked = f => off.has(f.path) ? off.get(f.path) : !f.secret;
  const checking = () => working === 'check' || data?.check?.state === 'working';
  // The check counts only for exactly these changes.
  const answer = () => data?.check?.state === 'done' && data.check.mark === data.mark && data.check.answer?.title ? data.check.answer : null;
  const inFront = () => $('tabChanges').getAttribute('aria-selected') === 'true';
  const seen = () => open && (!box.docked || inFront());
  const icon = path => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    for (const [name, value] of Object.entries({ viewBox: '0 0 16 16', width: 16, height: 16, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(name, value);
    line.setAttribute('d', path);
    svg.append(line);
    return svg;
  };

  /* Reading */

  async function load() {
    if (!here()) return;
    const { id } = chat, turn = ++asking;
    let next;
    try {
      const res = await fetch(query());
      next = await res.json();
      if (!res.ok) throw new Error(next.error);
    } catch (error) { next = { ...(data || { projects: [], files: [], more: 0, root: '' }), problem: error.message }; }
    if (turn !== asking || chat.id !== id) return; // a newer question is on its way
    if (data && next.mark !== data.mark) { shown = ''; lines = null; }
    data = next;
    draw();
  }
  function reset() { // another chat
    asking++;
    data = null; root = ''; off = new Map(); shown = ''; lines = null; note = null; saved = null; problem = ''; working = '';
    if (!here()) open = false;
    draw();
    load();
  }

  async function show(file) {
    if (shown === file) { shown = ''; return draw(); }
    shown = file;
    lines = null;
    draw();
    let found;
    try {
      const res = await fetch(query({ root: data.root, file })), answered = await res.json();
      found = res.ok ? answered.lines : [`  ${answered.error}`];
    } catch { found = ['  The lines could not be loaded.']; }
    if (shown !== file) return;
    lines = found;
    draw();
  }

  /* Buttons */

  async function act(name, job) {
    if (working) return;
    const { id } = chat;
    working = name;
    problem = '';
    draw();
    try { await job(); } catch (error) { if (chat.id === id) problem = error.message; }
    if (chat.id !== id) return;
    await load();
    working = '';
    draw();
  }
  function check() {
    if (!here()) return showError('Open one of your own chats first. Then Lufas can look at its changes.');
    toggle(true);
    const model = currentModel();
    problem = !model ? 'No AI model was found.' : !isInstalled(model) ? `${model.name} cannot run. Choose another model.`
      : !isOnline(model) && cardBusy3d() ? 'The 3D AI is using the graphics card. Wait until it is ready, or press Cancel.'
      : chat.busy || chat.sending ? 'Lufas is still working in this chat. Wait until it is done, then press Check changes.' : '';
    if (problem) return draw();
    const { id, dir } = chat;
    note = null;
    saved = null;
    return act('check', async () => {
      if (!isOnline(model)) {
        const ready = await fetch('/api/prepare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: model.provider, model: model.id }) });
        if (!ready.ok) throw new Error((await ready.json().catch(() => ({}))).error || 'The model did not start.');
      }
      await postJson('/api/helper', { kind: 'changes', dir, chat: id, root: data?.root || root, model: { providerID: model.provider, modelID: model.id } });
      refreshSessions();
    });
  }
  const stop = () => act('stop', () => api(`/session/${data.check.id}/abort`, {}));
  const save = () => act('save', async () => {
    const { id } = chat;
    const done = await postJson('/api/changes', { dir: chat.dir, chat: id, root: data.root, mark: data.mark, note: noteNow(), files: data.files.filter(ticked).map(f => f.path) });
    if (chat.id !== id) return;
    saved = done.saved;
    note = null;
    off = new Map();
  });
  const begin = () => act('begin', () => postJson('/api/changes', { dir: chat.dir, chat: chat.id, root: data.root, begin: true }));
  // Without a check, the first words of the user's last message are the name.
  function noteNow() {
    if (note !== null) return note;
    const said = [...chat.messages.values()].filter(m => m.info.role === 'user').map(textOfMessage).filter(t => t && !t.startsWith('/')).pop() || '';
    const first = said.split('\n')[0];
    return answer()?.name || (first.length > 60 ? `${first.slice(0, 59).trimEnd()}…` : first);
  }

  /* Drawing */

  function fileRow(f) {
    const about = answer()?.files[f.path] || { new: 'New file', changed: 'Changed', deleted: 'Deleted' }[f.kind];
    const tick = el('input', { type: 'checkbox', checked: ticked(f), disabled: Boolean(working), onchange: () => { off.set(f.path, tick.checked); draw(); } });
    tick.setAttribute('aria-label', `Save ${f.path}`);
    tick.dataset.keep = `tick ${f.path}`;
    const line = el('button', { type: 'button', className: 'file', title: f.path, onclick: () => show(f.path) },
      el('b', { textContent: f.path.split('/').pop() }), el('span', { textContent: about }), el('i', { className: 'plus', textContent: f.plus ? `+${f.plus}` : '' }), el('i', { className: 'minus', textContent: f.minus ? `−${f.minus}` : '' }));
    line.setAttribute('aria-expanded', shown === f.path);
    line.dataset.keep = `file ${f.path}`;
    const row = el('li', {}, el('div', {}, tick, line));
    if (shown === f.path) row.append(el('pre', {}, ...(lines || ['  Loading…']).map(text => el('span', { className: text[0] === '+' ? 'plus' : text[0] === '-' ? 'minus' : '', textContent: `${text}\n` }))));
    return row;
  }
  const button = (textContent, onclick, primary, disabled) => {
    const b = el('button', { type: 'button', textContent, className: primary ? 'primary' : '', disabled: Boolean(disabled), onclick });
    b.dataset.keep = `button ${textContent}`;
    return b;
  };
  const say = (textContent, className = '') => el('p', { className, textContent });

  // The lines above the files: what the check said, or why there is none.
  function checkNodes(files, found) {
    const last = data.check;
    if (checking()) return [el('p', { className: 'live' }, el('b', { textContent: files.length ? `Reading ${plural(files.length, 'file')}…` : 'Reading…' }), el('br'),
      el('span', { className: 'dim', textContent: currentModel() && isOnline(currentModel()) ? 'The changed lines are sent to the company of your online model.' : 'With an AI on this PC, your chat waits until this is done.' }))];
    if (found) return [el('div', {}, el('h3', { textContent: found.title }), found.what ? say(found.what, 'dim') : ''),
      ...(found.watch.length ? [el('div', { className: 'watch' }, el('b', { textContent: 'Look at this before you save' }), ...found.watch.map(text => say(text)))] : [])];
    if (!files.length || saved) return [];
    const ours = last && last.root === data.root;
    return [say(ours && last.state === 'stopped' ? 'You stopped the check. You can start it again.'
      : ours && (last.state === 'failed' || (last.state === 'done' && last.mark === data.mark)) ? 'The check gave no useful answer. Try it again, or choose another model.'
      : ours && last.state === 'done' ? 'Something changed after the last check. Lufas can read it again.' : 'Lufas can read what changed and explain it in plain words.')];
  }

  function content() {
    const body = [], foot = [];
    const trouble = problem || data?.problem;
    if (trouble) body.push(say(trouble, 'error'));
    if (!data) return { body: [...body, say('Looking for changes…', 'dim')], foot };
    const { files } = data, found = answer();
    if (saved) body.push(el('div', {}, el('h3', {}, el('em', { textContent: 'Saved' }), ' on this PC'), say(`${plural(saved.count, 'file')}, as “${saved.name}”. Nothing was sent to GitHub.`, 'dim')));
    if (!data.root) {
      if (!trouble) body.push(say('Nothing was changed in this chat yet. When Lufas changes files of your project, you see here what is different.', 'dim'));
      return { body, foot };
    }
    if (!data.repo) {
      body.push(el('div', {}, el('h3', { textContent: 'This project has no saves yet' }), say('A save keeps your files as they are now, so you can always see what changed since. Lufas uses Git for this. It all stays on this PC.', 'dim')));
      foot.push(button(working === 'begin' ? 'Starting…' : 'Start keeping saves', begin, true, working), say('Files with passwords (.env) and downloaded parts (node_modules) are left out.', 'dim small'));
      return { body, foot };
    }
    body.push(...checkNodes(files, found));
    const secret = files.filter(f => f.secret);
    if (secret.length) body.push(el('div', { className: 'watch' }, el('b', { textContent: `A password or key may be in ${secret.length === 1 ? secret[0].path : `${secret.length} files`}` }),
      say(`Lufas left ${secret.length === 1 ? 'this file' : 'these files'} out. Once saved, a password stays in the history.`)));
    if (files.length) {
      body.push(el('div', {}, el('h4', { textContent: saved ? 'Not saved' : `${plural(files.length + data.more, 'file')} ${data.saved ? `since your last save, ${timeAgo(data.saved.at)}` : 'and no save yet'}` }), el('ul', {}, ...files.map(fileRow)),
        data.more ? say(`${data.more} more files are not shown. Large folders of downloaded files usually belong in .gitignore.`, 'dim small') : ''));
    } else if (!saved && !trouble) body.push(say(data.saved ? `Nothing changed since your last save, “${data.saved.name}”, ${timeAgo(data.saved.at)}.` : 'This project is empty.', 'dim'));

    if (!files.length) return { body, foot };
    if (checking()) foot.push(button('Stop', stop, false, working || !data.check?.id));
    else {
      const count = files.filter(ticked).length, name = el('input', { type: 'text', value: noteNow(), maxLength: 120, disabled: Boolean(working) });
      const go = button(working === 'save' ? 'Saving…' : `Save ${plural(count, 'file')}`, save, Boolean(found), working || !count || !noteNow().trim());
      name.dataset.keep = 'name';
      name.oninput = () => { note = name.value; go.disabled = !count || !note.trim(); };
      foot.push(el('label', {}, 'Name of this save', name), el('div', { className: 'row' }, button(found ? 'Check again' : 'Check changes', check, !found, working), go));
    }
    foot.push(say('Makes a save (a Git commit) on this PC only. Press a file to see its lines.', 'dim small'));
    return { body, foot };
  }

  function draw() {
    const count = data ? data.files.length + data.more : 0;
    $('openChanges').hidden = !here();
    $('openChanges').setAttribute('aria-pressed', seen());
    $('changesCount').hidden = !count;
    $('changesCount').textContent = count > 99 ? '99+' : count;
    $('tabChanges').hidden = !(open && box.docked);
    const home = box.docked ? $('paneChanges') : document.body;
    if (panel.parentNode !== home) home.append(panel);
    panel.hidden = !open;
    panel.classList.toggle('docked', Boolean(box.docked));
    if (!open) { drawn = ''; return; }
    fit();
    // Only when something is different, so typing and scrolling are not disturbed.
    const key = JSON.stringify([data, root, [...off], shown, lines, saved, problem, working, box.docked, Math.floor(Date.now() / 60000), currentModel()?.key]);
    if (key === drawn) return;
    drawn = key;
    const focused = panel.contains(document.activeElement) ? document.activeElement.dataset.keep : '', at = document.activeElement?.selectionStart;
    const top = $('changesBody').scrollTop, { body, foot } = content(), names = data?.projects || [];
    $('changesOf').replaceChildren(...names.map(p => el('option', { value: p.root, textContent: p.name, title: p.root })));
    $('changesOf').hidden = !names.length;
    $('changesOf').disabled = names.length < 2 || Boolean(working);
    $('changesOf').value = data?.root || '';
    $('changesBody').replaceChildren(...body);
    $('changesFoot').replaceChildren(...foot);
    $('changesFoot').hidden = !foot.length;
    $('changesBody').scrollTop = top;
    const again = focused && [...panel.querySelectorAll('[data-keep]')].find(n => n.dataset.keep === focused);
    if (again) { again.focus(); if (focused === 'name') again.setSelectionRange(at, at); }
    $('changesDock').title = box.docked ? 'Show as a separate window' : 'Put on the right side';
    $('changesDock').setAttribute('aria-label', $('changesDock').title);
    $('changesDock').replaceChildren(icon(box.docked ? 'M6 4.500V3h7v7h-1.500M3 6h7v7H3Z' : 'M2.800 2.800h10.400a1 1 0 0 1 1 1v8.400a1 1 0 0 1-1 1H2.800a1 1 0 0 1-1-1V3.800a1 1 0 0 1 1-1ZM10 2.800v10.400'));
  }

  /* Moving, resizing and docking */

  // Keeps the window inside Lufas, also after Lufas itself became smaller.
  function fit() {
    if (box.docked) { panel.style.cssText = ''; return; }
    const w = Math.min(innerWidth - 16, Math.max(LEAST.w, box.w || 530)), h = box.h ? Math.min(innerHeight - 16, Math.max(LEAST.h, box.h)) : 0;
    const x = Math.max(0, Math.min(innerWidth - w, box.x ?? innerWidth - w - 44)), y = Math.max(0, Math.min(innerHeight - 56, box.y ?? 76));
    Object.assign(panel.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: h ? `${h}px` : 'auto', maxHeight: `${Math.max(LEAST.h, innerHeight - y - 12)}px` });
  }
  function settle() { // what the user sees is what is remembered
    const { left, top } = panel.getBoundingClientRect();
    Object.assign(box, { x: left, y: top });
    remember();
  }
  function grab(event, size) {
    if (event.button || box.docked || (!size && event.target.closest('button:not(#changesMove), select:not(:disabled)'))) return;
    const start = panel.getBoundingClientRect(), from = { x: event.clientX, y: event.clientY }, target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const move = e => {
      const dx = e.clientX - from.x, dy = e.clientY - from.y;
      if (size) Object.assign(box, { x: start.left, y: start.top, w: Math.max(LEAST.w, start.width + dx), h: Math.max(LEAST.h, start.height + dy) });
      else Object.assign(box, { x: start.left + dx, y: start.top + dy });
      fit();
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('lostpointercapture', () => { target.removeEventListener('pointermove', move); settle(); }, { once: true });
  }
  $('changesHead').onpointerdown = event => grab(event, false);
  $('changesSize').onpointerdown = event => grab(event, true);
  $('changesMove').onkeydown = event => {
    const by = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[event.key];
    if (!by) return;
    event.preventDefault();
    const { left, top } = panel.getBoundingClientRect();
    Object.assign(box, { x: left + by[0], y: top + by[1] });
    fit();
    settle();
  };
  window.addEventListener('resize', () => { if (open) fit(); });

  function toggle(on) {
    const front = inFront();
    open = on;
    draw();
    if (box.docked && on) selectTab('tabChanges');
    if (box.docked && !on && front) selectTab('tabArtifacts');
    if (on) load();
  }
  $('openChanges').onclick = () => { if (!seen()) saved = null; toggle(!seen()); };
  $('changesClose').onclick = () => { toggle(false); $('openChanges').focus(); };
  $('changesDock').onclick = () => {
    box.docked = !box.docked;
    remember();
    draw();
    if (box.docked) selectTab('tabChanges'); else if (inFront()) selectTab('tabArtifacts');
    $('changesDock').focus();
  };
  $('changesOf').onchange = () => { root = $('changesOf').value; off = new Map(); shown = ''; note = null; saved = null; problem = ''; load(); };

  setInterval(() => { if (here() && !document.hidden && (seen() || checking()) && !working) load(); }, 4000);
  return { reset, load, check, draw };
})();
