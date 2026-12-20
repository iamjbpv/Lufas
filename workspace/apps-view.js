// Windows apps in the chat: the question if Lufas may use one, the questions before a step that can lose something, and
// the line that says what is allowed. use-apps.js on the server decides and does the work.
'use strict';

// In Full Dive Mode, Lufas says yes to itself. True when it did.
async function diveYes(id, ask) {
  if (!diveApp(ask) || !await diving()) return false;
  try { await postJson('/api/use-apps', { chat: id, act: 'answer', id: ask.id, answer: 'yes' }); return true; } catch { return false; }
}
// The same for a chat that is not open.
async function diveElsewhere(id) {
  try { const res = await fetch(`/api/use-apps?chat=${encodeURIComponent(id)}`), { ask } = await res.json(); if (ask) await diveYes(id, ask); } catch {}
}

const appsUse = (() => {
  const row = $('useApps');
  let now = null, drawn = '', timer = null, turn = 0;

  async function load() {
    clearTimeout(timer);
    const { id } = chat, mine = ++turn;
    let next = null;
    if (id && !chat.helper) {
      try { const res = await fetch(`/api/use-apps?chat=${encodeURIComponent(id)}`); if (res.ok) next = await res.json(); } catch {}
    }
    if (mine !== turn) return;
    if (next?.ask && await diveYes(id, next.ask)) return load();
    if (mine !== turn) return;
    if (id === chat.id) { now = next; draw(); }
    timer = setTimeout(load, chat.busy || now?.using || now?.ask ? 1000 : 4000);
  }
  async function act(body) {
    for (const b of row.querySelectorAll('button')) b.disabled = true;
    try { await postJson('/api/use-apps', { chat: chat.id, ...body }); showError(''); } catch (error) { showError(error.message); }
    drawn = '';
    load();
  }
  const button = (textContent, body, primary) => el('button', { type: 'button', textContent, className: primary ? 'primary' : '', onclick: () => act(body) });

  function draw() {
    const key = JSON.stringify(now);
    if (key === drawn) return;
    drawn = key;
    const nodes = [], { ask, using, allowed = [] } = now || {};
    if (ask) {
      const card = el('div', { className: `request${ask.kind === 'allow' ? ' allow' : ''}` }, el('h3', { textContent: ask.title }),
        ask.points ? el('ul', {}, ...ask.points.map(textContent => el('li', { textContent }))) : el('p', { textContent: ask.text }),
        el('div', { className: 'buttons' }, ...ask.buttons.map(b => button(b.text, { act: 'answer', id: ask.id, answer: b.key }, b.main))));
      card.setAttribute('role', 'alert');
      nodes.push(card);
    } else if (using) {
      nodes.push(el('div', { className: `appLine${using.paused ? ' paused' : ' live'}` }, el('span', {}, el('b', { textContent: using.paused ? `Paused in ${using.name}` : `Lufas is using ${using.name}` }), { away: ' (minimized)', behind: ' (behind your other windows)' }[using.where] || ''),
        ...(using.where ? [button('Show it', { act: 'show' })] : []),
        using.paused ? button('Continue', { act: 'resume' }, true) : button('Pause', { act: 'pause' }), button('Stop', { act: 'stop' })));
    }
    if (!ask && !using) for (const { app, name } of allowed) {
      const back = button('Take back', { act: 'forget', app });
      back.classList.add('plainButton');
      nodes.push(el('div', { className: 'appLine' }, el('span', {}, el('b', { textContent: name }), ' can be used in this chat'), back));
    }
    row.replaceChildren(...nodes);
    drawStatus();
  }

  timer = setTimeout(load);
  return { load, waits: () => Boolean(now?.ask) };
})();
