// Two tabs of the right column. Each chat has its own pages in both.
// - Running App: the user's own apps, which run here directly, so they are smooth and have sound
// - Browser: websites and the AI's pages. In the Lufas window, the real page lies over this tab. In another browser,
//   it is a live picture of the AI's browser that the user can click and type in
'use strict';

const appView = (() => {
  const pane = $('paneBrowser');
  const appPane = $('paneApp');
  const apps = []; // open apps of every chat: { id, chat, url, name, frame, loaded, info, busy }
  let here = 'new-0'; // the chat being shown: its id, or a temporary name for a new chat
  let front = ''; // id of the app being shown
  const fronts = new Map(); // chat -> what was in front when the user left it: { app, web }
  let wantWeb = null; // after a chat was opened or a tab closed: the web tab to go back to, or '' for the newest
  let nextApp = 0;
  const screen = $('webScreen');
  const picture = $('webPicture');
  let stream = null;
  let shown = null; // the latest state from the server
  let lastMoves = null;
  let lastMoveTime = 0;
  let drawnTabs = '';

  /* Showing the page */

  function tell(text) {
    $('webEmpty').textContent = text;
    $('webEmpty').hidden = !text;
    screen.hidden = Boolean(text);
  }

  const isLocal = url => { try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname); } catch { return false; } };
  const portOf = url => { try { return new URL(url).port || '80'; } catch { return ''; } };
  const isBlank = t => !/^https?:|^chrome-error:/.test(t.url);
  const myApps = () => apps.filter(a => a.chat === here);
  const frontApp = () => apps.find(a => a.id === front);
  // A page the AI uses for itself, a page of another chat, or an artifact that another chat made. The AI's browser is shared, so it is hidden here.
  const isElsewhere = t => {
    if (t?.check) return !t.check.chats.includes(here); // also a page of a helper that this chat started
    if (t?.owner && t.owner !== here || t?.quiet) return true;
    // The AI checks its artifacts here as bare pages, without the canvas and its controls. The user has them in the Artifacts tab.
    if (/^http:\/\/127\.0\.0\.1:5162\/page\//.test(t?.url || '')) return true;
    const id = /^http:\/\/127\.0\.0\.1:5162\/(?:page|view)\/([a-z0-9-]+)/.exec(t?.url || '')?.[1];
    return Boolean(id) && (typeof inThisChat !== 'function' || !inThisChat(id)); // app.js loads after this file
  };
  const currentTab = state => state?.tabs.find(t => t.id === state.current);
  const webTab = () => { const tab = currentTab(shown); return isElsewhere(tab) ? undefined : tab; };
  function nameOf(t) {
    if (isBlank(t)) return 'New tab';
    const name = t.title || t.url;
    return isLocal(t.url) ? `Lufas's view: ${name}` : name;
  }

  // Pages this chat's AI has open in the background. The user can look at them, for example when one needs a sign-in.
  const quietPages = () => (shown?.tabs || []).filter(t => t.quiet && t.owner === here && !/^http:\/\/127\.0\.0\.1:5162\/page\//.test(t.url));

  let dragging = false; // a tab is being dragged, so the row is not drawn again until it is dropped
  function drawTabs() {
    if (dragging) return;
    $('webQuiet').hidden = !quietPages().length;
    const web = (shown?.tabs || []).filter(t => !isElsewhere(t)).filter(t => !isBlank(t) || t.id === shown.current);
    const all = [
      ...web.map(t => ({ key: t.id, drop: next => reorder(t.id, next), name: nameOf(t), on: t.id === shown.current, open: () => send({ kind: 'tab', id: t.id }), close: () => { if (t.id === shown.current) wantWeb = ''; send({ kind: 'close', id: t.id }); setTimeout(poll, 400); } })),
    ];
    const now = JSON.stringify([here, all]);
    if (now === drawnTabs) return;
    drawnTabs = now;
    fillTabs($('webTabs'), all);
  }
  function fillTabs(row, all) {
    row.replaceChildren(...all.map(t => {
      const open = el('button', { type: 'button', className: 'open', textContent: t.name, title: t.tip || t.name });
      open.dataset.icon = row.id === 'appTabs' ? 'app' : 'web';
      if (t.on) open.setAttribute('aria-current', 'true');
      open.onclick = t.open;
      const close = el('button', { type: 'button', className: 'close', textContent: '×', title: 'Close tab' });
      close.setAttribute('aria-label', `Close ${t.name}`);
      close.onclick = t.close;
      const tab = el('div', { className: 'tab' }, open, close);
      tab.onauxclick = e => { if (e.button === 1) t.close(); };
      tab.onmousedown = e => { if (e.button === 1) e.preventDefault(); };
      if (t.drop) { tab.dataset.key = t.key; tab.onpointerdown = e => drag(e, tab, t.drop); }
      return tab;
    }));
    row.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /* The real page, in the Lufas window */

  let real = false; // is there a real browser behind this tab?
  let placed = ''; // what the window was told last
  let covered = false;
  // A menu or message of Lufas would lie behind the real page, so a still picture takes its place until that closes.
  function isCovered(box) {
    if (document.body.classList.contains('dragging')) return true;
    for (const x of [.02, .25, .5, .75, .98]) for (const y of [.02, .25, .5, .75, .98]) {
      const top = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y);
      if (top && !screen.contains(top) && !top.contains(screen)) return true;
    }
    return false;
  }
  async function put() {
    const tab = webTab(), box = screen.getBoundingClientRect();
    const seen = Boolean(tab) && !isBlank(tab) && !pane.hidden && !screen.hidden && box.width > 2 && box.height > 2;
    const id = seen ? tab.id : '';
    const over = seen && isCovered(box);
    if (over && !covered) {
      covered = true;
      const still = await window.lufasWindow.picture(id).catch(() => '');
      if (still) picture.src = still;
    }
    covered = over;
    // One pixel inside, so the border stays visible.
    const where = seen && !over ? { id, x: box.left + screen.clientLeft, y: box.top + screen.clientTop, width: screen.clientWidth, height: screen.clientHeight } : null;
    const now = JSON.stringify(where);
    if (now !== placed) { placed = now; window.lufasWindow.place(where); }
  }
  async function follow() {
    await put();
    requestAnimationFrame(follow);
  }
  window.lufasWindow?.hasBrowser().then(yes => {
    if (!yes) return;
    real = true;
    let told = 0;
    window.lufasWindow.onUser(() => { if (Date.now() - told > 500) { told = Date.now(); send({ kind: 'acted' }); } });
    stream?.close();
    stream = null;
    watch();
    follow();
  });

  // The tab follows the mouse, and the others make room for it.
  function drag(e, tab, drop) {
    if (e.button !== 0 || e.pointerType !== 'mouse' || e.target.closest('.close')) return;
    const row = tab.parentElement, all = [...row.children], from = all.indexOf(tab);
    const boxes = all.map(t => t.getBoundingClientRect()), box = boxes[from];
    const room = all.length > 1 ? Math.abs(boxes[from ? from - 1 : 1].left - box.left) - (from ? boxes[from - 1].width : box.width) : 0;
    const start = e.clientX, scrolled = row.scrollLeft;
    let to = from;
    const move = m => {
      let by = m.clientX - start;
      if (!dragging) {
        if (Math.abs(by) < 5) return;
        dragging = true;
        tab.setPointerCapture(e.pointerId);
        row.classList.add('moving');
        tab.classList.add('moved');
      }
      const edge = row.getBoundingClientRect();
      if (m.clientX > edge.right - 24) row.scrollLeft += 12; else if (m.clientX < edge.left + 24) row.scrollLeft -= 12;
      by += row.scrollLeft - scrolled;
      by = Math.max(boxes[0].left - box.left, Math.min(boxes[all.length - 1].right - box.right, by));
      tab.style.transform = `translateX(${by}px)`;
      // A tab gives way once the dragged one covers half of it.
      to = from;
      all.forEach((other, i) => {
        if (i === from) return;
        const middle = boxes[i].left + boxes[i].width / 2;
        const left = i < from && box.left + by < middle, right = i > from && box.right + by > middle;
        if (left) to = Math.min(to, i);
        if (right) to = Math.max(to, i);
        other.style.transform = left || right ? `translateX(${(left ? 1 : -1) * (box.width + room)}px)` : '';
      });
    };
    const end = done => {
      for (const [name, on] of listen) window.removeEventListener(name, on);
      if (!dragging) return;
      dragging = false;
      row.classList.remove('moving');
      const rest = all.filter(t => t !== tab);
      if (done.type === 'pointerup' && to !== from) drop(rest[to]?.dataset.key || '');
      drawnTabs = '';
      drawTabs();
    };
    // On the window, because a fast mouse leaves the tab before the drag has started.
    const listen = [['pointermove', move], ['pointerup', end], ['pointercancel', end], ['lostpointercapture', end]];
    for (const [name, on] of listen) window.addEventListener(name, on);
  }
  // Puts a tab before another one, or last when there is none.
  function reorder(id, next) {
    const tab = shown.tabs.find(t => t.id === id);
    if (!tab) return;
    const rest = shown.tabs.filter(t => t !== tab), at = rest.findIndex(t => t.id === next);
    rest.splice(at < 0 ? rest.length : at, 0, tab);
    shown.tabs = rest; // at once, without waiting for the server
    send({ kind: 'order', id, next });
  }

  function draw(state = shown) {
    if (shown?.current !== state?.current) picture.removeAttribute('src');
    shown = state;
    const tab = webTab();
    drawTabs();
    $('webBack').disabled = $('webForward').disabled = isElsewhere(currentTab(state));
    if (document.activeElement !== $('webAddress')) $('webAddress').value = tab && !isBlank(tab) ? tab.url : '';
    $('webDialog').hidden = !state?.dialog || isElsewhere(currentTab(state));
    $('webDialogText').textContent = state?.dialog?.message || '';
    drawUse(tab);
    $('webDialogNo').hidden = state?.dialog?.type === 'alert';
    if (!state?.ready) tell(state?.problem || 'The browser is starting…');
    else tell(!tab || isBlank(tab) ? 'Websites open here. Type a web address or a search.' : '');
  }

  /* Who is using the page: Lufas, or does it wait for the user? */

  const waits = () => (shown?.tabs || []).find(t => t.check?.chats.includes(here));
  let announced = ''; // the check that was brought forward
  function drawUse(tab) {
    screen.classList.toggle('used', Boolean(tab?.ai));
    screen.classList.toggle('waits', Boolean(tab?.check));
    $('webUsing').hidden = !tab?.ai;
    const asks = waits(), check = asks?.check;
    $('webCheck').hidden = !tab?.check;
    $('humanCheck').hidden = !check;
    if (!check) { announced = ''; return; }
    $('webCheckText').textContent = check.still ? `${check.site} still shows the check. Complete it first, then press Continue.` : 'Lufas needs you: complete the check';
    $('humanCheckText').textContent = check.still ? `${check.site} still shows the check. Complete it in the Browser tab first, then press Continue.`
      : `${check.site} wants to know if you're human. Complete the check in the Browser tab, then press Continue. Lufas reads the page after that.`;
    if (announced === asks.id) return;
    announced = asks.id;
    showCheck();
  }
  function showCheck() {
    const asks = waits();
    if (!asks) return;
    selectTab('tabBrowser');
    send({ kind: 'tab', id: asks.id });
  }
  $('humanCheckShow').onclick = showCheck;
  for (const button of document.querySelectorAll('[data-check]')) button.onclick = async () => {
    const asks = waits(), all = document.querySelectorAll('[data-check]');
    if (!asks) return;
    for (const b of all) b.disabled = true;
    try {
      const res = await fetch('/api/browser/human', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: asks.id, pass: button.dataset.check === 'pass' }) });
      const { message, site, error, blocked } = await res.json();
      if (error) throw new Error(error);
      if (blocked) throw new Error(`${site} does not let Lufas in. Open it in your own browser, and paste the text of the page here.`);
      // The AI waited a few minutes and went on without the website.
      if (message) sendText(`I completed the check of ${site}. The page is open in your browser now. Read it without loading it again, and go on.`);
    } catch (error) { showError(error.message || 'Lufas did not answer. Try again.'); }
    for (const b of all) b.disabled = false;
  };
  $('webStop').onclick = async () => {
    $('webStop').disabled = true;
    try { await api(`/session/${here}/abort`, {}); } catch (error) { showError(error.message); }
    $('webStop').disabled = false;
  };

  /* The user's own apps */

  const labelOf = a => a.name || `App ${portOf(a.url)}`;
  const isStopped = a => a.info?.running === false;
  // A program with no home page, such as a small server for photos. One of its other addresses can still have a page.
  const isHelper = a => { try { return Boolean(a.info?.helper) && new URL(a.url).pathname === '/'; } catch { return false; } };
  let drawnApps = '';
  let logOpen = false;

  function bring(id) {
    front = id;
    loadFront();
    drawApps();
    check();
  }
  // A page loads when it is first seen, so a game makes no sound before that.
  function loadFront() {
    const app = frontApp();
    if (!app || app.loaded || app.busy || isStopped(app) || isHelper(app) || appPane.hidden) return;
    app.loaded = true;
    app.frame.src = app.url;
  }

  function drawApps() {
    const app = frontApp(), mine = myApps(), info = app?.info;
    $('tabApp').classList.toggle('on', mine.some(a => a.info ? a.info.running : a.loaded));
    for (const a of apps) a.frame.hidden = a !== app || isStopped(a) || isHelper(a) || Boolean(a.busy);
    $('appTabs').hidden = mine.length < 2;
    // Apps on this PC that are not open here.
    const others = [...$('apps').options].filter(o => o.value && !mine.some(a => portOf(a.url) === portOf(o.value)));
    for (const o of $('apps').options) o.hidden = Boolean(o.value) && !others.includes(o);
    $('apps').value = '';
    $('apps').hidden = !others.length;
    $('appBar').hidden = !app;
    if (document.activeElement !== $('appAddress')) $('appAddress').value = app ? app.url : '';

    const state = !app ? '' : app.busy || (isStopped(app) ? 'stopped' : info ? 'running' : '');
    const now = JSON.stringify([here, front, state, info, app?.url, app?.problem, logOpen, mine.map(a => [a.id, labelOf(a)])]);
    if (now === drawnApps) return;
    drawnApps = now;
    fillTabs($('appTabs'), mine.map(a => ({ name: labelOf(a), tip: `${labelOf(a)} on port ${portOf(a.url)}`, on: a === app, open: () => bring(a.id), close: () => closeApp(a, true) })));
    $('appEmpty').hidden = Boolean(app) && !app.busy && !isStopped(app) && !isHelper(app);
    $('appLog').hidden = !info || !info.recorded && !app.problem && !info.canStart;
    if (!app) {
      $('appEmpty').replaceChildren(el('p', { textContent: 'No app is open in this chat. Ask the AI to make one and run it, and it opens here.' }));
      return;
    }

    const name = labelOf(app);
    const words = { stopped: 'has stopped', running: 'is running', stopping: 'is stopping…', starting: 'is starting…', restarting: 'is restarting…' }[state];
    $('appState').className = state;
    $('appState').textContent = words ? `${name} ${words}` : name;
    const idle = Boolean(app.busy), can = Boolean(info?.canStart);
    $('appRestart').hidden = $('appStop').hidden = !info || state === 'stopped';
    $('appRestart').disabled = idle || !can;
    $('appRestart').title = can ? 'Stop this app and start it again' : 'It is not clear how this app was started. Ask the AI to restart it.';
    $('appStop').disabled = idle;
    $('appReload').disabled = $('appExternal').disabled = state !== 'running' && state !== '';
    if (state) $('appEmpty').replaceChildren(...(state === 'stopped'
      ? [el('p', { textContent: `${name} has stopped.${info.errors ? ' It wrote an error before that.' : ''}` }),
        can ? el('button', { type: 'button', className: 'primary', textContent: 'Start it again', onclick: () => act(app, 'start') })
          : el('button', { type: 'button', textContent: 'Ask AI to start it', onclick: () => askAI(`Start the app "${name}" again on port ${portOf(app.url)}.`) })]
      : !app.busy && isHelper(app) ? [el('p', { textContent: 'This is a helper program, such as a small server for photos. It has no page to show.' }), el('p', { textContent: 'It can keep running. If nothing needs it anymore, press Stop.' })]
      : [el('p', { textContent: `${name} ${words}` })]));

    if (!info) return;
    const last = info.lines.filter(line => !info.errors || line.error).pop();
    $('appLogState').className = info.errors || app.problem ? 'error' : info.recorded ? 'good' : '';
    $('appLogState').textContent = app.problem || (info.errors ? `${info.errors} ${info.errors === 1 ? 'error' : 'errors'}` : info.recorded ? 'No errors' : 'Not recorded yet. Restart the app to see its messages.');
    $('appLogLast').textContent = logOpen ? '' : last?.text || '';
    $('appFix').hidden = !info.errors;
    $('appLogAll').hidden = !info.lines.length;
    $('appLogAll').textContent = logOpen ? 'Hide' : 'Show all';
    $('appLogAll').setAttribute('aria-expanded', logOpen);
    $('appLogText').hidden = !logOpen || !info.lines.length;
    const box = $('appLogText'), atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
    box.replaceChildren(...info.lines.map(line => el('div', { className: line.error ? 'error' : '', textContent: line.text })));
    if (atEnd) box.scrollTop = box.scrollHeight;
  }

  // What the server says about the app being looked at.
  function learn(app, info) {
    const before = app.info?.running, helper = app.info?.helper;
    app.info = info;
    if (before === false && info.running || helper && !info.helper) app.loaded = false; // it was started again, so load it fresh
    if (app.id === front) loadFront();
    drawApps();
  }
  let checking = false;
  async function check() {
    const app = frontApp();
    if (!app || app.busy || checking || appPane.hidden || document.hidden) return;
    checking = true;
    try {
      const res = await fetch(`/api/app?${new URLSearchParams({ port: portOf(app.url), dir: chat.dir })}`);
      const info = res.ok ? await res.json() : null; // null: a port this page knows nothing about
      if (info && !app.busy) learn(app, info);
    } catch {} finally { checking = false; }
    if (frontApp() && frontApp() !== app) check(); // another app was opened meanwhile
  }
  async function act(app, action) {
    if (app.busy) return;
    app.busy = { start: 'starting', stop: 'stopping', restart: 'restarting' }[action];
    app.problem = '';
    app.loaded = false;
    app.frame.src = 'about:blank';
    drawApps();
    let info = null;
    try {
      const res = await fetch('/api/app', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ port: portOf(app.url), dir: chat.dir, action }) });
      info = await res.json();
      app.problem = info.error || '';
      if (!res.ok) info = null;
    } catch { app.problem = 'Lufas did not answer. Try again.'; }
    app.busy = '';
    if (info) app.info = info;
    if (app.id === front) loadFront();
    drawApps();
  }
  function askAI(text) {
    const box = $('prompt'), draft = box.value.trim();
    box.value = draft ? `${draft}\n\n${text}` : text;
    box.dispatchEvent(new Event('input'));
    box.focus();
  }

  // An app keeps one tab. Opening it again loads it again, with the newest files.
  function openApp(url, focus = true) {
    if (!isLocal(url)) return openWeb(url, focus);
    const app = addApp(url);
    app.url = url;
    app.loaded = false;
    if (focus) selectTab('tabApp');
    bring(app.id);
  }
  // Adds the tab only. The page loads when the tab is opened.
  function addApp(url) {
    markClosed(portOf(url), false);
    let app = myApps().find(a => portOf(a.url) === portOf(url));
    if (!app) {
      app = { id: `app${++nextApp}`, chat: here, url, name: names[portOf(url)] || '', loaded: false, frame: el('iframe', { title: `App ${portOf(url)}`, hidden: true }) };
      $('appLog').before(app.frame);
      apps.push(app);
    }
    return app;
  }
  // Tabs the user closed stay closed, until the app is started again or opened by hand.
  const closed = new Set((() => { try { return JSON.parse(localStorage.closedApps); } catch { return []; } })() || []);
  function markClosed(port, on) {
    const key = `${here}:${port}`;
    if (closed.has(key) === on) return;
    if (on) closed.add(key); else closed.delete(key);
    localStorage.closedApps = JSON.stringify([...closed].slice(-200));
  }
  let names = {}; // port -> the name the app gives its page
  function closeApp(app, byUser) {
    if (byUser) markClosed(portOf(app.url), true);
    const at = myApps().indexOf(app);
    apps.splice(apps.indexOf(app), 1);
    app.frame.remove();
    const left = myApps();
    if (front === app.id) bring(left[Math.min(at, left.length - 1)]?.id || '');
    else drawApps();
  }
  function openWeb(url, focus = true) {
    // Keep the page that is open there, unless the user is looking at it or it is empty.
    const tab = webTab();
    const replace = Boolean(tab) && (!pane.hidden || isBlank(tab));
    if (focus) selectTab('tabBrowser');
    send({ kind: replace ? 'go' : 'new', url });
  }

    // Bring the tab forward when the AI starts browsing, but do not keep pulling the user back.
  function notice(state) {
    const moved = lastMoves !== null && state.aiMoves > lastMoves;
    if (moved && !isElsewhere(currentTab(state)) && Date.now() - lastMoveTime > 60000) {
      // The user's own app already runs here directly. For a website, show what the AI sees.
      const tab = currentTab(state), app = tab && isLocal(tab.url) && myApps().find(a => portOf(a.url) === portOf(tab.url));
      selectTab(app ? 'tabApp' : 'tabBrowser');
      if (app) bring(app.id);
    }
    if (moved) lastMoveTime = Date.now();
    lastMoves = state.aiMoves;
  }

  // Pictures are sent only while this tab can be seen.
  function watch() {
    const visible = !pane.hidden && !document.hidden;
    if (stream && streamOf !== here) { stream.close(); stream = null; }
    if (!visible) { stream?.close(); stream = null; return; }
    if (stream) return;
    streamOf = here;
    const opened = stream = new EventSource(`/api/browser/stream?chat=${encodeURIComponent(here)}${real ? '&real=1' : ''}`);
    opened.addEventListener('state', e => { const state = JSON.parse(e.data); draw(state); notice(state); goBack(); tellSize(); });
    // Pictures of another chat's page are never shown.
    opened.addEventListener('frame', e => { if (!isElsewhere(currentTab(shown))) picture.src = `data:image/jpeg;base64,${e.data}`; });
    opened.onopen = () => { sentSize = ''; tellSize(); };
    opened.onerror = () => {
      if (opened !== stream) return;
      shown = null;
      draw();
      tell('The browser is not connected. Close Lufas and open it again.');
      if (opened.readyState === EventSource.CLOSED) { stream = null; setTimeout(watch, 5000); }
    };
  }
  // The page gets the size of this tab, once the user stops resizing.
  let sizeTimer = 0, sentSize = '';
  function tellSize() {
    clearTimeout(sizeTimer);
    sizeTimer = setTimeout(() => {
      const w = screen.clientWidth, h = screen.clientHeight;
      if (real || !stream || !w || !h || sentSize === `${w}x${h}`) return;
      sentSize = `${w}x${h}`;
      send({ kind: 'size', w, h });
    }, 150);
  }
  new ResizeObserver(tellSize).observe(screen);
  let streamOf = '';
  // The browser shows one page at a time. After a chat was opened, ask for that chat's own page again.
  function goBack() {
    if (wantWeb === null || !shown?.ready) return;
    const current = currentTab(shown), mine = shown.tabs.filter(t => !isElsewhere(t) && !isBlank(t));
    const tab = mine.find(t => t.id === wantWeb) || mine[mine.length - 1];
    wantWeb = null;
    if (tab && tab.id !== current?.id) send({ kind: 'tab', id: tab.id });
  }
  new MutationObserver(watch).observe(pane, { attributeFilter: ['hidden'] });
  new MutationObserver(() => { loadFront(); check(); }).observe(appPane, { attributeFilter: ['hidden'] });
  document.addEventListener('visibilitychange', () => { watch(); check(); });
  setInterval(check, 3000);
  async function poll() {
    if (stream) return;
    try {
      const res = await fetch('/api/browser');
      if (!res.ok || stream) return;
      const state = await res.json();
      draw(state);
      notice(state);
    } catch {}
  }
  setInterval(poll, 2000);

  /* Sending what the user does, in order and one request at a time */

  let queue = [];
  let sending = false;
  async function send(event) {
    if (event.kind === 'new' || event.kind === 'go') event.owner = here;
    const last = queue[queue.length - 1];
    if (event.kind === 'move' && last?.kind === 'move') queue[queue.length - 1] = event;
    else if (event.kind === 'wheel' && last?.kind === 'wheel') { last.dx += event.dx; last.dy += event.dy; }
    else queue.push(event);
    if (sending) return;
    sending = true;
    while (queue.length) {
      const events = queue;
      queue = [];
      try {
        await fetch('/api/browser/input', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events }) });
      } catch {}
    }
    sending = false;
  }

  /* Mouse */

  const BUTTONS = ['left', 'middle'];
  let pressed = '';
  const mods = e => (e.altKey ? 1 : 0) + (e.ctrlKey ? 2 : 0) + (e.metaKey ? 4 : 0) + (e.shiftKey ? 8 : 0);
  function place(e) {
    const box = picture.getBoundingClientRect();
    return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height, mods: mods(e) };
  }
  picture.onmousedown = e => {
    e.preventDefault();
    screen.focus();
    if (!BUTTONS[e.button]) return;
    pressed = BUTTONS[e.button];
    send({ kind: 'down', button: pressed, count: e.detail, ...place(e) });
  };
  // On the window, so a drag that leaves the picture still ends.
  window.addEventListener('mousemove', e => { if (pressed || e.target === picture) send({ kind: 'move', button: pressed, ...place(e) }); });
  window.addEventListener('mouseup', e => {
    if (!pressed || BUTTONS[e.button] !== pressed) return;
    send({ kind: 'up', button: pressed, count: e.detail, ...place(e) });
    pressed = '';
  });
  picture.oncontextmenu = e => e.preventDefault();
  picture.addEventListener('wheel', e => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 600 : 1;
    send({ kind: 'wheel', dx: e.deltaX * unit, dy: e.deltaY * unit, ...place(e) });
  }, { passive: false });

  /* Keyboard */

  function key(e, down) {
    if (e.isComposing || /^F1[12]$/.test(e.key)) return;
    // The same keys as in the Lufas window: they are for the page, not for Lufas.
    const own = e.key === 'F5' || e.ctrlKey && !e.altKey && /^r$/i.test(e.key) ? 'reload' : e.altKey && !e.ctrlKey && { ArrowLeft: 'back', ArrowRight: 'forward' }[e.key];
    if (own) {
      e.preventDefault();
      if (down && !e.repeat && !isElsewhere(currentTab(shown))) send({ kind: own });
      return;
    }
    const typed = e.getModifierState('AltGraph'); // such as @ or € on many keyboards
    const command = (e.ctrlKey || e.metaKey) && !typed;
    if (command && /^v$/i.test(e.key)) return; // paste is handled below
    e.preventDefault();
    if (down && e.key === 'Escape' && e.shiftKey) return $('webAddress').focus();
    const text = e.key === 'Enter' ? '\r' : e.key.length === 1 && !command && (typed || !e.altKey) ? e.key : '';
    send({ kind: 'key', down, key: e.key, code: e.code, keyCode: e.keyCode, text, mods: typed ? 0 : mods(e) });
  }
  screen.onkeydown = e => key(e, true);
  screen.onkeyup = e => key(e, false);
  document.addEventListener('paste', e => {
    if (document.activeElement !== screen) return;
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain').slice(0, 100000);
    if (text) send({ kind: 'paste', text });
  });

  /* Bar */

  // A number is a port on this PC, words are a search, anything else is an address.
  function address(text) {
    if (/^\d+$/.test(text)) return `http://localhost:${text}`;
    if (/^https?:\/\//i.test(text)) return text;
    if (/^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(text)) return `http://${text}`;
    if (/\s/.test(text) || !text.includes('.')) return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
    return `https://${text}`;
  }
  $('webBar').onsubmit = e => {
    e.preventDefault();
    const text = $('webAddress').value.trim();
    if (!text) return;
    const url = address(text);
    $('webAddress').blur();
    if (isLocal(url)) openApp(url);
    else openWeb(url);
  };
  $('webBack').onclick = () => send({ kind: 'back' });
  $('webForward').onclick = () => send({ kind: 'forward' });
  $('webReload').onclick = () => { if (!isElsewhere(currentTab(shown))) send({ kind: 'reload' }); };
  $('apps').onchange = e => { if (e.target.value) openApp(e.target.value); };
  $('webQuiet').onclick = () => { send({ kind: 'reveal', owner: here }); };
  $('webNew').onclick = () => {
    const empty = shown?.tabs.find(t => isBlank(t) && !isElsewhere(t)); // use an empty tab again instead of collecting them
    send(empty ? { kind: 'tab', id: empty.id } : { kind: 'new' });
    $('webAddress').value = '';
    $('webAddress').focus();
  };
  $('webDialogYes').onclick = () => send({ kind: 'dialog', accept: true });
  $('webDialogNo').onclick = () => send({ kind: 'dialog', accept: false });
  $('webExpand').onclick = () => { $('webExpand').textContent = pane.classList.toggle('expanded') ? 'Shrink' : 'Expand'; };

  // The app's own bar. The address can also be a page inside the app, such as /settings.
  $('appBar').onsubmit = e => {
    e.preventDefault();
    const text = $('appAddress').value.trim();
    $('appAddress').blur();
    if (text) { const url = text.startsWith('/') ? new URL(text, frontApp().url).href : address(text); if (isLocal(url)) openApp(url); else openWeb(url); }
  };
  $('appReload').onclick = () => { const app = frontApp(); if (app) app.frame.src = app.url; };
  $('appExternal').onclick = () => { const app = frontApp(); if (app) window.open(app.url, '_blank', 'noopener'); };
  $('appRestart').onclick = () => act(frontApp(), 'restart');
  $('appStop').onclick = () => act(frontApp(), 'stop');
  $('appExpand').onclick = () => { $('appExpand').textContent = appPane.classList.toggle('expanded') ? 'Shrink' : 'Expand'; };
  $('appLogAll').onclick = () => { logOpen = !logOpen; drawApps(); $('appLogText').scrollTop = $('appLogText').scrollHeight; };
  $('appFix').onclick = () => {
    const app = frontApp();
    const lines = app.info.lines.filter(line => line.error).slice(-5).map(line => line.text).join('\n');
    askAI(`The app "${labelOf(app)}" on port ${portOf(app.url)} wrote this error. Find the cause and fix it:\n${lines}`);
  };
  draw();
  drawApps();
  watch();

  return {
    open: openApp,
    add: addApp,
    // Another chat was opened. An empty id means a new chat.
    chat: id => {
      const web = webTab();
      fronts.set(here, { app: front, web: web?.id || '' });
      if (here.startsWith('new-')) { // left without sending anything
        for (const a of myApps()) { apps.splice(apps.indexOf(a), 1); a.frame.remove(); }
        fronts.delete(here);
        send({ kind: 'drop', owner: here });
      }
      here = id || `new-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      const last = fronts.get(here);
      wantWeb = last?.web || '';
      picture.removeAttribute('src');
      logOpen = false;
      bring(myApps().some(a => a.id === last?.app) ? last.app : myApps()[0]?.id || '');
      draw();
      goBack();
    },
    // A new chat got its id with its first message. Its tabs stay.
    started: id => {
      if (!here.startsWith('new-')) return;
      send({ kind: 'adopt', owner: here, to: id });
      for (const a of myApps()) a.chat = id;
      here = id;
      streamOf = streamOf && id;
      draw();
      drawApps();
    },
    ports: () => myApps().map(a => Number(portOf(a.url))),
    wasClosed: port => closed.has(`${here}:${port}`),
    // Is the user looking at a browser with nothing in it?
    empty: () => !pane.hidden && (!webTab() || isBlank(webTab())),
    // Shows this app when no other app is being shown.
    bring: port => { const app = myApps().find(a => portOf(a.url) === String(port)); if (app && !frontApp()) bring(app.id); },
    named: all => {
      names = all;
      for (const a of apps) a.name = all[portOf(a.url)] || a.name;
      drawApps();
    },
    redraw: () => { draw(); drawApps(); },
    // After the AI of these chats changed files.
    reload: chats => { for (const a of apps) if (a.loaded && chats.includes(a.chat)) a.frame.src = a.url; },
    // Stopped apps keep their tab, so they can be started again.
    stopped: ports => {
      for (const key of [...closed]) if (ports.includes(Number(key.split(':').pop()))) closed.delete(key);
      for (const a of apps) if (!a.busy && ports.includes(Number(portOf(a.url)))) a.info = { canStart: false, lines: [], errors: 0, recorded: false, ...a.info, running: false };
      drawApps();
      check();
    },
  };
})();
