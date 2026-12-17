// The design board: frames (pages made by the AI), notes, text and drawings on
// one canvas. The AI's pages stay locked in their own frames. This file only
// places them, and never puts their text into the page as HTML.
'use strict';
const $ = id => document.getElementById(id);
const [, , ART, VERSION] = location.pathname.split('/');
// The workspace page puts its colour mode after the #. Auto or nothing follows Windows.
const setMode = () => { document.documentElement.style.colorScheme = ({ '#dark': 'dark', '#light': 'light' })[location.hash] || ''; };
setMode();
addEventListener('hashchange', setMode);
const world = $('world');
const MIN = 0.05, MAX = 8, HEAD = 36;
const NOTE_COLOURS = ['#f7b08f', '#9ec8fb', '#fde293', '#b5e3b0', '#f7b7d2', '#d9dce1'];
const LINE_COLOURS = ['#d9412b', '#2f6fde', '#22211f', '#2b9a56', '#e79a1b', '#ffffff'];
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const isDrawing = item => ['rect', 'ellipse', 'arrow', 'pen'].includes(item.type);
const isWriting = item => item.type === 'note' || item.type === 'text';

let board = { title: '', kind: 'page', latest: false, items: [] };
const nodes = new Map(); // item id -> its element
let picked = null;       // id of the selected item
let tool = 'select', space = false;
let action = null;       // the drag in progress
let editing = null;      // { id, words } while typing

const find = id => board.items.find(i => i.id === id);
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), b => b.toString(16).padStart(2, '0')).join('');
const numbers = (list, count) => Array.isArray(list) && list.length === count && list.every(Number.isFinite);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
function svg(tag, attributes, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}
function say(text) {
  $('message').textContent = text;
  $('message').hidden = !text;
}

/* View: each animation frame covers part of the remaining distance */

const now = { z: 1, x: 0, y: 0 }, goal = { z: 1, x: 0, y: 0 };
let touched = false, running = false, lastTime = 0, shownZoom = 0;

function animate(time) {
  const step = 1 - Math.exp(-Math.min(50, Math.max(0, time - lastTime)) / 45);
  lastTime = time;
  const done = calm.matches || (Math.abs(goal.x - now.x) < 0.3 && Math.abs(goal.y - now.y) < 0.3 && Math.abs(goal.z / now.z - 1) < 0.0005);
  if (done) Object.assign(now, goal);
  else for (const k of ['z', 'x', 'y']) now[k] += (goal[k] - now[k]) * step;
  paint();
  if (!done) return requestAnimationFrame(animate);
  running = false;
  world.style.willChange = ''; // lets the browser redraw sharply
  try { if (touched) sessionStorage[ART] = JSON.stringify({ ...goal, ...place() }); } catch {}
}
function paint() {
  world.style.transform = `translate(${now.x}px, ${now.y}px) scale(${now.z})`;
  if (shownZoom !== now.z) world.style.setProperty('--z', shownZoom = now.z);
}
function bounds() {
  const items = board.items;
  if (!items.length) return { x: 0, y: 0, w: 800, h: 600 };
  const x = Math.min(...items.map(i => i.x)), y = Math.min(...items.map(i => i.y));
  return { x, y, w: Math.max(...items.map(i => i.x + i.w)) - x, h: Math.max(...items.map(i => i.y + i.h)) - y };
}
function move(instant) {
  const all = bounds(), keep = 80;
  goal.x = Math.min(innerWidth - keep - all.x * goal.z, Math.max(keep - (all.x + all.w) * goal.z, goal.x));
  goal.y = Math.min(innerHeight - keep - all.y * goal.z, Math.max(keep - (all.y + all.h) * goal.z, goal.y));
  if (instant) Object.assign(now, goal);
  $('level').textContent = `${Math.round(goal.z * 100)}%`;
  if (running) return;
  running = true;
  world.style.willChange = 'transform';
  lastTime = performance.now();
  requestAnimationFrame(animate);
}
function panBy(dx, dy, instant) {
  touched = true;
  goal.x += dx;
  goal.y += dy;
  move(instant);
}
// The point under the pointer stays still while zooming.
function zoomTo(z, px = innerWidth / 2, py = innerHeight / 2) {
  touched = true;
  z = Math.min(MAX, Math.max(MIN, z));
  goal.x = px - (px - goal.x) / goal.z * z;
  goal.y = py - (py - goal.y) / goal.z * z;
  goal.z = z;
  move();
}
// A trackpad pinch sends many small steps, a mouse wheel a few large ones.
function wheelZoom(delta, px, py) {
  delta = Math.max(-120, Math.min(120, delta));
  zoomTo(goal.z * Math.exp(-delta * (Math.abs(delta) < 40 ? 0.01 : 0.0022)), px, py);
}
function showArea(area, instant, most = 1) {
  const side = 24, top = 24 + HEAD, bottom = 76;
  const w = Math.max(50, innerWidth - side * 2), h = Math.max(50, innerHeight - top - bottom);
  goal.z = Math.max(MIN, Math.min(most, w / area.w, h / area.h));
  goal.x = side + (w - area.w * goal.z) / 2 - area.x * goal.z;
  goal.y = top + Math.max(0, (h - area.h * goal.z) / 2) - area.y * goal.z;
  move(instant);
}
// A page always opens fully in view. Only a board remembers the view, for a window of the same size.
const place = () => ({ wide: innerWidth, high: innerHeight });
function fit() {
  touched = false;
  try { sessionStorage.removeItem(ART); } catch {}
  showArea(bounds());
}
const toWorld = event => ({ x: (event.clientX - now.x) / now.z, y: (event.clientY - now.y) / now.z });

/* Drawing the items */

// Lines that start with "- " become a list.
function fillWords(words, text) {
  words.replaceChildren();
  let list = null;
  for (const line of text.split('\n')) {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      if (!list) words.append(list = el('ul'));
      list.append(el('li', { textContent: bullet[1] }));
    } else {
      list = null;
      words.append(el('div', { textContent: line || ' ' }));
    }
  }
}

function drawingNode(item) {
  const { w, h, points = [] } = item;
  const line = { stroke: item.color || LINE_COLOURS[0], 'stroke-width': 4, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  if (item.type === 'rect') return svg('svg', {}, svg('rect', { width: w, height: h, rx: 4, ...line }));
  if (item.type === 'ellipse') return svg('svg', {}, svg('ellipse', { cx: w / 2, cy: h / 2, rx: w / 2, ry: h / 2, ...line }));
  if (item.type === 'pen') return svg('svg', {}, svg('polyline', { points: points.map(p => p.join()).join(' '), ...line }));
  const from = points[0] || [0, 0], to = points[1] || [w, h];
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const tip = turn => [to[0] - 20 * Math.cos(angle + turn), to[1] - 20 * Math.sin(angle + turn)].join();
  return svg('svg', {}, svg('path', { d: `M${from.join()} L${to.join()} M${tip(0.5)} L${to.join()} L${tip(-0.5)}`, ...line }));
}

const ICON = { expand: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7', save: 'M12 4v11M7 11l5 5 5-5M5 20h14' };
const icon = name => svg('svg', { viewBox: '0 0 24 24' }, svg('path', { d: ICON[name] }));

// Some browsers, such as the one inside the Claude app, do not load the pages on the canvas. Say so, instead of showing plain white.
const arrived = new Set(); // ids of the frames whose page answered
function noteBlocked(node) {
  let home = 'http://127.0.0.1:5161';
  try { home = new URL(document.referrer).origin; } catch {}
  node.append(el('div', { className: 'blocked' }, el('p', {}, el('b', { textContent: 'This browser does not show artifact pages.' }), el('br'), `Open ${home} in Chrome or Edge to see it.`)));
}

// An AI page in its own locked frame.
function pageOf(item) {
  const page = el('iframe', { title: item.title || 'Frame' });
  page.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals');
  page.src = `/page/${ART}/${VERSION}/${item.id}`;
  return page;
}

function build(item) {
  const node = el('div', { className: `item ${item.type}` });
  node.dataset.id = item.id;
  if (item.type === 'frame') {
    const head = el('div', { className: 'head', title: 'Drag to move' }, el('span', { className: 'words' }));
    if (item.filled) {
      const expand = el('button', { type: 'button', title: 'Show this frame large', ariaLabel: 'Show this frame large' }, icon('expand'));
      expand.onclick = () => { touched = true; showArea(find(item.id), false, 2); };
      const save = el('a', { href: `/save/${ART}/${VERSION}/${item.id}`, title: 'Download', ariaLabel: 'Download', download: '' }, icon('save'));
      head.append(expand, save);
      node.append(pageOf(item));
      setTimeout(() => { if (!arrived.has(item.id)) noteBlocked(node); }, 6000);
    } else node.append(el('div', { className: 'empty', textContent: 'Empty frame. Select it, then use Ask AI to design it.' }));
    node.append(head);
  } else if (isWriting(item)) node.append(el('div', { className: 'words' }));
  if (!['text', 'arrow', 'pen'].includes(item.type)) node.append(el('div', { className: 'handle' }));
  return node;
}

function draw(item) {
  let node = nodes.get(item.id);
  if (!node) {
    nodes.set(item.id, node = build(item));
    world.append(node);
  }
  node.style.left = `${item.x}px`;
  node.style.top = `${item.y}px`;
  node.classList.toggle('picked', picked === item.id);
  if (!isWriting(item)) {
    node.style.width = `${item.w}px`;
    node.style.height = `${item.h}px`;
  }
  const words = node.querySelector('.words');
  const typing = editing?.id === item.id;
  if (item.type === 'frame') {
    if (!typing) words.textContent = item.title || 'Untitled';
  } else if (isDrawing(item)) {
    node.querySelector(':scope > svg')?.remove();
    node.prepend(drawingNode(item));
  } else {
    if (item.type === 'note') {
      node.style.width = `${item.w}px`;
      node.style.background = item.color || NOTE_COLOURS[2];
    } else {
      node.style.fontSize = `${item.size || 40}px`;
      node.style.color = item.color || '';
    }
    if (!typing && words.dataset.text !== (item.text || '')) {
      fillWords(words, item.text || '');
      words.dataset.text = item.text || '';
    }
    // The text decides the size, so measure it.
    if (node.offsetHeight) {
      item.h = node.offsetHeight;
      if (item.type === 'text') item.w = node.offsetWidth;
    }
  }
}

// Frames are never moved in the document, because that would reload them.
function drawAll() {
  for (const [id, node] of nodes) if (!find(id)) { node.remove(); nodes.delete(id); }
  if (picked && !find(picked)) picked = null;
  board.items.forEach((item, n) => {
    draw(item);
    nodes.get(item.id).style.zIndex = item.type === 'frame' ? 1 : n + 2;
  });
  drawProps();
}

function pick(id) {
  if (picked === id) return;
  const before = find(picked);
  picked = id;
  if (before) draw(before);
  if (find(id)) draw(find(id));
  drawProps();
}

const canDelete = item => Boolean(item) && board.latest && !(board.kind !== 'board' && item.id === 'main');
function drawProps() {
  const item = find(picked);
  const colours = !item || item.type === 'frame' ? [] : item.type === 'note' ? NOTE_COLOURS : LINE_COLOURS;
  $('props').hidden = !board.latest || !item || !$('ask').hidden || !(colours.length || canDelete(item));
  if ($('props').hidden) return;
  $('props').replaceChildren(...colours.map(colour => {
    const button = el('button', { type: 'button', className: 'swatch', title: 'Colour', ariaLabel: `Colour ${colour}` });
    button.style.background = colour;
    button.onclick = () => { item.color = colour; draw(item); commit(); };
    return button;
  }));
  if (canDelete(item)) $('props').append(el('button', { type: 'button', textContent: 'Delete', title: 'Delete (Del)', onclick: removePicked }));
}

/* Changes, undo and saving */

let last = '[]', undo = [], redo = [], saveTimer = 0;
function commit() {
  const state = JSON.stringify(board.items);
  if (state === last) return;
  undo = [...undo.slice(-60), last];
  redo = [];
  last = state;
  saveSoon();
}
function step(from, to) {
  if (!from.length || editing) return;
  to.push(last);
  last = from.pop();
  board.items = JSON.parse(last);
  drawAll();
  saveSoon();
}
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 300);
}
async function save(leaving) {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (!board.latest) return;
  const body = JSON.stringify({ items: board.items });
  try {
    const res = await fetch(`/board/${ART}/${VERSION}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: leaving === true && body.length < 60000,
    });
    say(res.ok ? '' : res.status === 409 ? 'The AI saved a newer version, so this last change was not kept.' : 'Your change was not saved.');
  } catch { say('Your change was not saved. Is the workspace running?'); }
}
addEventListener('pagehide', () => { if (saveTimer) save(true); });

function removePicked() {
  const item = find(picked);
  if (!canDelete(item)) return;
  board.items = board.items.filter(i => i !== item);
  drawAll();
  commit();
}

/* Typing: the words of a note or text, or the name of a frame */

function startEdit(item) {
  if (!board.latest || editing) return;
  pick(item.id);
  const field = item.type === 'frame' ? 'title' : 'text';
  const words = nodes.get(item.id).querySelector('.words');
  editing = { id: item.id, words };
  words.textContent = item[field] || '';
  words.contentEditable = 'plaintext-only';
  words.focus();
  getSelection().selectAllChildren(words);
  words.onblur = () => {
    words.onblur = null;
    const text = words.innerText.replace(/ /g, ' ').replace(/\s+$/, '');
    words.removeAttribute('contenteditable');
    delete words.dataset.text;
    editing = null;
    if (field === 'title') item.title = text.replace(/\s+/g, ' ').trim() || item.title;
    else item.text = text;
    if (isWriting(item) && !text) board.items = board.items.filter(i => i !== item);
    drawAll();
    commit();
  };
}

/* Tools */

function setTool(name) {
  tool = board.latest || name === 'hand' ? name : 'select';
  for (const b of document.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', b.dataset.tool === tool);
  if (tool !== 'select') pick(null);
  cover();
}
// A clear sheet over the frames, so they do not take the mouse during a drag or while drawing.
function cover() {
  const hand = tool === 'hand' || space || action?.type === 'pan';
  $('grab').hidden = tool === 'select' && !space && !action?.moved;
  document.body.classList.toggle('hand', hand);
  document.body.classList.toggle('panning', action?.type === 'pan' && action.moved);
  document.body.classList.toggle('drawing', !hand && tool !== 'select');
}
for (const b of document.querySelectorAll('[data-tool]')) b.onclick = () => setTool(b.dataset.tool);
$('in').onclick = () => zoomTo(goal.z * 1.25);
$('out').onclick = () => zoomTo(goal.z / 1.25);
$('level').onclick = () => zoomTo(1);
$('fit').onclick = fit;

/* Mouse */

const onPanel = event => event.target instanceof Element && event.target.closest('.panel');
const itemAt = event => event.target instanceof Element ? find(event.target.closest('.item')?.dataset.id) : undefined;
addEventListener('mousedown', event => {
  if (!onPanel(event) && (event.button === 1 || space)) event.preventDefault();
});

function begin(event, data) {
  action = { pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false, ...data };
}
function capture() {
  action.moved = true;
  document.body.setPointerCapture(action.pointer);
  cover();
}

addEventListener('pointerdown', event => {
  if (action || playing) return;
  if (editing) {
    if (editing.words.contains(event.target)) return;
    editing.words.blur();
  }
  if (onPanel(event)) return;
  if (event.button === 1 || (event.button === 0 && (tool === 'hand' || space))) {
    begin(event, { type: 'pan' });
    return capture();
  }
  if (event.button !== 0) return;

  if (tool === 'select') {
    const inside = event.target instanceof Element ? event.target : document.body;
    if (inside.closest('button, a')) return;
    const item = itemAt(event);
    pick(item ? item.id : null);
    if (!item) return begin(event, { type: 'pan' });
    if (board.latest) begin(event, { type: inside.classList.contains('handle') ? 'resize' : 'move', item, start: { ...item } });
    return;
  }

  const at = toWorld(event);
  const item = { id: newId(), type: tool, x: at.x, y: at.y, w: 1, h: 1 };
  if (isWriting(item)) {
    Object.assign(item, { text: '' }, tool === 'note' ? { w: 320, h: 60, color: NOTE_COLOURS[2] } : { size: 40, h: 48 });
    begin(event, { type: 'place', item });
    return capture();
  }
  if (tool === 'frame') item.title = 'New frame';
  else item.color = LINE_COLOURS[0];
  if (tool === 'pen' || tool === 'arrow') item.points = [[0, 0]];
  board.items.push(item);
  begin(event, { type: 'draw', item, start: at, path: [[at.x, at.y]] });
  capture();
  drawAll();
});

addEventListener('pointermove', event => {
  if (!action || event.pointerId !== action.pointer) return;
  if (!action.moved) {
    if (Math.hypot(event.clientX - action.x, event.clientY - action.y) < 4) return;
    capture();
  }
  const { type, item, start } = action;
  if (type === 'place') return;
  if (type === 'pan') {
    panBy(event.clientX - action.x, event.clientY - action.y, true);
    action.x = event.clientX;
    action.y = event.clientY;
    return;
  }
  const dx = (event.clientX - action.x) / now.z, dy = (event.clientY - action.y) / now.z;
  if (type === 'move') Object.assign(item, { x: start.x + dx, y: start.y + dy });
  else if (type === 'resize') {
    item.w = Math.max(item.type === 'note' ? 140 : 20, start.w + dx);
    if (item.type !== 'note') item.h = Math.max(20, start.h + dy);
    delete item.auto;
  } else {
    const at = toWorld(event);
    if (item.type === 'pen') action.path.push([at.x, at.y]);
    else if (item.type === 'arrow') action.path[1] = [at.x, at.y];
    const corners = item.points ? action.path : [[start.x, start.y], [at.x, at.y]];
    const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]);
    item.x = Math.min(...xs);
    item.y = Math.min(...ys);
    item.w = Math.max(1, Math.max(...xs) - item.x);
    item.h = Math.max(1, Math.max(...ys) - item.y);
    if (item.points) item.points = action.path.slice(0, 5000).map(([px, py]) => [px - item.x, py - item.y]);
  }
  draw(item);
});

function endAction(event) {
  if (!action || event.pointerId !== action.pointer) return;
  const { type, item, moved } = action;
  action = null;
  if (type === 'place') {
    board.items.push(item);
    setTool('select');
    drawAll();
    // After this click has finished, so it cannot take the focus away again.
    setTimeout(() => startEdit(item));
    return;
  }
  if (type === 'draw') {
    const tiny = item.w < 8 && item.h < 8;
    if (tiny && item.type === 'frame') Object.assign(item, { w: 390, h: 844 });
    else if (tiny) board.items = board.items.filter(i => i !== item);
    if (item.type !== 'pen') setTool('select'); // the pen stays on, for several strokes
    drawAll();
    if (item.type !== 'pen' && find(item.id)) pick(item.id);
  }
  if (moved && type !== 'pan') commit();
  cover();
}
addEventListener('pointerup', endAction);
addEventListener('pointercancel', endAction);

addEventListener('dblclick', event => {
  const item = itemAt(event);
  if (!item || tool !== 'select' || editing || event.target.closest('button, a')) return;
  if (isWriting(item) || (item.type === 'frame' && item.id !== 'main' && event.target.closest('.head'))) startEdit(item);
});

addEventListener('wheel', event => {
  if (playing) return event.preventDefault();
  if (event.target === $('wish')) return;
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : 1;
  if (event.ctrlKey || event.metaKey) return wheelZoom(event.deltaY * unit, event.clientX, event.clientY);
  const sideways = event.shiftKey && !event.deltaX;
  panBy(-(sideways ? event.deltaY : event.deltaX) * unit, sideways ? 0 : -event.deltaY * unit);
}, { passive: false });

/* Keyboard */

const SHORTCUTS = {
  in: () => zoomTo(goal.z * 1.25),
  out: () => zoomTo(goal.z / 1.25),
  full: () => zoomTo(1),
  fit,
  spaceDown: () => { if (!space) { space = true; cover(); } },
  spaceUp: () => { if (space) { space = false; cover(); } },
};
const TOOL_KEYS = { v: 'select', h: 'hand', t: 'text', f: 'frame', s: 'note', p: 'pen', r: 'rect', o: 'ellipse', a: 'arrow' };

addEventListener('keydown', event => {
  if (playing) return playKey(event);
  const inside = event.target instanceof Element ? event.target : document.body;
  if (editing && (event.key === 'Escape' || (event.key === 'Enter' && find(editing.id)?.type === 'frame'))) {
    event.preventDefault();
    return editing.words.blur();
  }
  if (event.key === 'Escape') {
    closeAsk();
    setTool('select');
    return pick(null);
  }
  if (inside.isContentEditable || inside.closest('textarea')) return;
  const ctrl = event.ctrlKey || event.metaKey, key = event.key.toLowerCase();
  const onButton = inside.closest('button, a');
  const item = find(picked);
  let run = null;
  if (ctrl && key === 'z') run = () => event.shiftKey ? step(redo, undo) : step(undo, redo);
  else if (ctrl && key === 'y') run = () => step(redo, undo);
  else if (key === '+' || key === '=') run = SHORTCUTS.in;
  else if (key === '-') run = SHORTCUTS.out;
  else if (event.code === 'Digit0' && (ctrl || event.shiftKey)) run = SHORTCUTS.full;
  else if (event.code === 'Digit1' && event.shiftKey) run = fit;
  else if (event.code === 'Space' && !onButton) run = SHORTCUTS.spaceDown;
  else if (key === 'delete' || key === 'backspace') run = removePicked;
  else if (key === 'enter' && !onButton && item && isWriting(item)) run = () => startEdit(item);
  else if (!ctrl && !event.altKey && TOOL_KEYS[key]) run = () => setTool(TOOL_KEYS[key]);
  else if (key.startsWith('arrow') && !onButton) {
    const x = key === 'arrowleft' ? -1 : key === 'arrowright' ? 1 : 0, y = key === 'arrowup' ? -1 : key === 'arrowdown' ? 1 : 0;
    run = () => {
      if (!item || !board.latest) return panBy(-x * 60, -y * 60);
      const by = event.shiftKey ? 10 : 1;
      item.x += x * by;
      item.y += y * by;
      draw(item);
      commit();
    };
  }
  if (!run) return;
  event.preventDefault();
  run();
});
addEventListener('keyup', event => { if (event.code === 'Space') SHORTCUTS.spaceUp(); });
addEventListener('blur', SHORTCUTS.spaceUp);

/* Messages from the frames: gestures made over them, and their height. Trust only the numbers. */

let anchor = null;
const firstHeight = new Map(), growths = new Map();
function grow(item, height) {
  if (!item.auto || height <= item.h) return;
  if (!firstHeight.has(item.id)) firstHeight.set(item.id, item.h);
  // A page measured from its own window height would grow forever. Let that one scroll inside instead.
  const time = performance.now();
  const recent = [...(growths.get(item.id) || []).filter(t => time - t < 1000), time];
  growths.set(item.id, recent);
  if (recent.length > 6) {
    delete item.auto;
    item.h = firstHeight.get(item.id);
  } else item.h = Math.min(20000, Math.ceil(height));
  draw(item);
  if (!action && !editing) last = JSON.stringify(board.items); // not a change made by the user
  if (!touched) showArea(bounds());
}
addEventListener('message', event => {
  if (event.source === parent && event.data?.exitPlay === true) return endPlay();
  if (playing && fromPlay(event)) return;
  const item = event.data && board.items.find(i => i.type === 'frame' && nodes.get(i.id)?.querySelector('iframe')?.contentWindow === event.source);
  if (!item) return;
  arrived.add(item.id);
  nodes.get(item.id).querySelector('.blocked')?.remove();
  const { height, pan, instant, zoom, shortcut } = event.data;
  if (playing) return;
  if (Number.isFinite(height)) grow(item, height);
  if (numbers(pan, 2)) panBy(pan[0], pan[1], instant === true);
  if (numbers(zoom, 3)) {
    // Hold one anchor through a burst, because the frame is moving under the pointer.
    const time = performance.now();
    if (!anchor || time - anchor.time > 150) anchor = { x: (item.x + zoom[1]) * now.z + now.x, y: (item.y + zoom[2]) * now.z + now.y };
    anchor.time = time;
    wheelZoom(zoom[0], anchor.x, anchor.y);
  }
  if (typeof shortcut === 'string' && Object.hasOwn(SHORTCUTS, shortcut)) SHORTCUTS[shortcut]();
});

/* Play: the screens one at a time, full size. A button with data-go="Home" opens the screen called Home. */

let playing = null; // { screens, shown: Map of item id -> its element, at, trail }
// In reading order: rows from top to bottom, and each row from left to right.
function screensInOrder() {
  const frames = board.items.filter(i => i.type === 'frame' && i.filled).sort((a, b) => a.y - b.y);
  const rows = [];
  for (const frame of frames) {
    const row = rows.at(-1);
    if (row && frame.y < row[0].y + row[0].h / 2) row.push(frame);
    else rows.push([frame]);
  }
  return rows.flatMap(row => row.sort((a, b) => a.x - b.x));
}
const plain = text => String(text).replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

function placeScreen() {
  const item = playing.screens[playing.at], node = playing.shown.get(item.id);
  const wide = innerWidth, high = Math.max(100, innerHeight - 62); // room for the bar
  if (board.kind !== 'board') return Object.assign(node.style, { left: 0, top: 0, width: `${wide}px`, height: `${high}px`, transform: '' });
  const z = Math.min(1, (wide - 24) / item.w, (high - 24) / item.h);
  Object.assign(node.style, { left: `${(wide - item.w * z) / 2}px`, top: `${(high - item.h * z) / 2}px`, width: `${item.w}px`, height: `${item.h}px`, transform: `scale(${z})` });
}
function showScreen(at) {
  if (!playing.screens[at]) return;
  playing.at = at;
  const item = playing.screens[at];
  // A screen that was opened stays loaded, so going back finds it as it was left.
  if (!playing.shown.has(item.id)) {
    const node = el('div', { className: 'screen' }, pageOf(item));
    playing.shown.set(item.id, node);
    $('play').prepend(node);
    if (!arrived.has(item.id)) setTimeout(() => { if (node.isConnected && !arrived.has(item.id)) noteBlocked(node); }, 6000);
  }
  for (const [id, node] of playing.shown) node.hidden = id !== item.id;
  placeScreen();
  const many = playing.screens.length > 1;
  for (const id of ['playBack', 'playNext']) $(id).hidden = !many;
  $('playBack').disabled = at === 0;
  $('playNext').disabled = at === playing.screens.length - 1;
  $('playName').textContent = `${item.title || 'Untitled'}${many ? ` · ${at + 1} of ${playing.screens.length}` : ''}`;
  // Otherwise the keyboard stays in the screen that is hidden now.
  if (!$('playBar').contains(document.activeElement) || document.activeElement.disabled) $('play').focus();
}
function play() {
  const screens = screensInOrder();
  if (playing || !screens.length) return;
  if (editing) editing.words.blur();
  closeAsk();
  playing = { screens, shown: new Map(), at: 0, trail: [] };
  document.body.classList.add('playing');
  $('play').hidden = false;
  parent.postMessage({ playing: true }, '*');
  showScreen(Math.max(0, screens.findIndex(i => i.id === picked)));
  $('play').focus();
}
function endPlay() {
  if (!playing) return;
  for (const node of playing.shown.values()) node.remove();
  playing = null;
  document.body.classList.remove('playing');
  $('play').hidden = true;
  parent.postMessage({ playing: false }, '*');
  $('playOpen').focus();
}
function turn(by) {
  const at = playing.at + by;
  if (!playing.screens[at]) return;
  playing.trail.push(playing.at);
  showScreen(at);
}
function follow(name) {
  const wanted = plain(name), { screens } = playing;
  if (wanted === 'back') { if (playing.trail.length) showScreen(playing.trail.pop()); return; }
  let at = screens.findIndex(i => i.id === name || String(i.title).trim().toLowerCase() === name.trim().toLowerCase());
  if (at < 0) at = screens.findIndex(i => plain(i.title) === wanted);
  if (at < 0) { $('playName').textContent = `There is no screen called “${short(name)}”`; return; }
  if (at !== playing.at) playing.trail.push(playing.at);
  showScreen(at);
}
function playKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'Escape') endPlay();
  else if (event.key === 'ArrowRight') turn(1);
  else if (event.key === 'ArrowLeft') turn(-1);
  else return;
  event.preventDefault();
}
// Only the screen that is shown may ask for another one.
function fromPlay(event) {
  for (const [id, node] of playing.shown) {
    if (node.querySelector('iframe').contentWindow !== event.source) continue;
    arrived.add(id);
    node.querySelector('.blocked')?.remove();
    if (node.hidden || !event.data) return true;
    const { go, key } = event.data;
    if (typeof go === 'string' && go.trim() && go.length <= 200) follow(go);
    else if (key === 'exit') endPlay();
    else if (key === 'next') turn(1);
    else if (key === 'back') turn(-1);
    return true;
  }
  return false;
}
$('playOpen').onclick = play;
$('playExit').onclick = endPlay;
$('playBack').onclick = () => turn(-1);
$('playNext').onclick = () => turn(1);

/* Ask AI: the workspace page puts the words into the chat */

const short = text => text.replace(/\s+/g, ' ').slice(0, 60);
function about() {
  const item = find(picked);
  if (item?.type === 'frame' && item.id !== 'main') {
    const state = item.filled ? '' : `, still empty, ${Math.round(item.w)} x ${Math.round(item.h)}`;
    return { shown: `About the frame “${item.title}”`, told: `, frame "${item.title}" (item id ${item.id}${state})` };
  }
  if (item && isWriting(item)) return { shown: `About the ${item.type} “${short(item.text)}”`, told: `, ${item.type} "${short(item.text)}" (item id ${item.id})` };
  return { shown: `About “${board.title}”`, told: '' };
}
function closeAsk() {
  $('ask').hidden = true;
  drawProps();
}
$('askOpen').onclick = () => {
  if (!$('ask').hidden) return closeAsk();
  $('about').textContent = about().shown;
  $('ask').hidden = false;
  drawProps();
  $('wish').focus();
};
$('askClose').onclick = closeAsk;
$('wish').onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $('ask').requestSubmit();
  }
};
$('ask').onsubmit = async event => {
  event.preventDefault();
  const wish = $('wish').value.trim();
  if (!wish) return;
  const told = about().told;
  $('wish').value = '';
  closeAsk();
  if (saveTimer) await save(); // so the AI reads the newest notes
  parent.postMessage({ ask: `On the ${board.kind === 'board' ? 'board' : 'artifact'} "${board.title}" (id ${ART})${told}: ${wish}` }, '*');
};

/* Start */

addEventListener('resize', () => { if (playing && innerWidth) placeScreen(); });
addEventListener('resize', () => { if (innerWidth && !touched) showArea(bounds(), true); });

(async () => {
  try {
    const res = await fetch(`/board/${ART}/${VERSION}`);
    if (!res.ok) throw new Error('not found');
    board = await res.json();
  } catch { return say('This artifact could not be opened.'); }
  if (board.kind !== 'board' && !find('main')) {
    const w = Math.max(640, Math.min(1280, (innerWidth || 900) - 48)), h = Math.max(480, Math.min(900, (innerHeight || 800) - 136));
    board.items.unshift({ id: 'main', type: 'frame', title: board.title, x: 0, y: 0, w, h, auto: true, filled: true });
  }
  for (const b of document.querySelectorAll('[data-edit]')) b.hidden = !board.latest;
  if (!board.latest) say('This is an older version. You can look, but not change it.');
  $('playOpen').hidden = $('playOpen').nextElementSibling.hidden = !screensInOrder().length;
  parent.postMessage({ playing: false }, '*'); // after a reload, the app's own bars come back
  setTool('select');
  drawAll();
  last = JSON.stringify(board.items);
  try {
    const saved = JSON.parse(sessionStorage[ART]);
    if (board.kind === 'board' && numbers([saved.z, saved.x, saved.y], 3) && Object.entries(place()).every(([k, v]) => saved[k] === v)) {
      Object.assign(goal, { z: Math.min(MAX, Math.max(MIN, saved.z)), x: saved.x, y: saved.y });
      touched = true;
    }
  } catch {}
  if (touched) move(true);
  else showArea(bounds(), true);
})();
