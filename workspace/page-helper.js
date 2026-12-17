// Added to the end of every artifact page. Passes canvas gestures out to
// viewer.js, unless the page or something inside it needs them.
(() => {
  const tell = data => parent.postMessage(data, '*');
  tell({ ready: true }); // without this, the canvas says that the page was blocked
  const root = document.scrollingElement || document.documentElement;

  // Can something under the pointer still scroll in this direction?
  const canScroll = (target, dx, dy) => {
    const room = (at, size, full, d) => (d < 0 ? at > 0 : d > 0 && at + size < full - 1);
    for (let n = target instanceof Element ? target : null; n; n = n.parentElement) {
      const style = getComputedStyle(n);
      const free = value => n === root ? value !== 'hidden' : value === 'auto' || value === 'scroll';
      if (free(style.overflowY) && room(n.scrollTop, n.clientHeight, n.scrollHeight, dy)) return true;
      if (free(style.overflowX) && room(n.scrollLeft, n.clientWidth, n.scrollWidth, dx)) return true;
    }
    return false;
  };
  // A 3D model, map or game that listens for scrolling keeps it. Listeners on the
  // whole page only count over a drawing, so long pages still scroll.
  const heard = window.__wheelTargets || new WeakSet();
  const pageUsesWheel = e => {
    const path = e.composedPath().filter(n => n !== document.body && n !== document.documentElement);
    const uses = n => heard.has(n) || Boolean(n.onwheel);
    return path.some(n => n !== document && n !== window && uses(n))
      || (e.target instanceof HTMLCanvasElement && [window, document, document.body, document.documentElement].some(uses));
  };
  addEventListener('wheel', e => {
    if (e.defaultPrevented) return;
    if (pageUsesWheel(e)) {
      if (e.ctrlKey || e.metaKey) e.preventDefault(); // no browser zoom on top
      return;
    }
    const unit = e.deltaMode === 1 ? 16 : 1;
    let dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      return tell({ zoom: [dy, e.clientX, e.clientY] });
    }
    if (e.shiftKey && !dx) [dx, dy] = [dy, 0];
    if (canScroll(e.target, dx, dy)) return;
    e.preventDefault();
    tell({ pan: [-dx, -dy] });
  }, { passive: false });

  // Middle-button drag. Screen positions, because the page itself moves.
  let last = null;
  addEventListener('mousedown', e => {
    if (e.button !== 1 || e.defaultPrevented) return;
    e.preventDefault();
    last = [e.screenX, e.screenY];
  });
  addEventListener('mousemove', e => {
    if (!last) return;
    if (!(e.buttons & 4)) { last = null; return; }
    tell({ pan: [e.screenX - last[0], e.screenY - last[1]], instant: true });
    last = [e.screenX, e.screenY];
  });
  addEventListener('mouseup', e => { if (e.button === 1) last = null; });

  // Keys. Typing, buttons and pages that handle the key themselves come first.
  const typing = t => t instanceof Element && (t.isContentEditable || t.closest('input, textarea, select, button, a, summary, audio, video'));
  addEventListener('keydown', e => {
    if (e.defaultPrevented) return;
    const ctrl = e.ctrlKey || e.metaKey;
    let shortcut = '';
    if (ctrl && (e.key === '+' || e.key === '=')) shortcut = 'in';
    else if (ctrl && e.key === '-') shortcut = 'out';
    else if (ctrl && e.code === 'Digit0') shortcut = 'full';
    else if (typing(e.target)) return;
    else if (e.shiftKey && e.code === 'Digit0') shortcut = 'full';
    else if (e.shiftKey && e.code === 'Digit1') shortcut = 'fit';
    else if (e.code === 'Space') shortcut = 'spaceDown';
    if (!shortcut) return;
    e.preventDefault();
    tell({ shortcut });
  });
  addEventListener('keyup', e => { if (e.code === 'Space') tell({ shortcut: 'spaceUp' }); });
  addEventListener('blur', () => tell({ shortcut: 'spaceUp' }));

  // Play mode: a button with data-go="Home" opens that screen, and these keys change or close the screen.
  addEventListener('click', e => {
    const link = e.target instanceof Element && e.target.closest('[data-go]');
    if (!link || link.disabled) return;
    e.preventDefault();
    tell({ go: link.dataset.go });
  });
  addEventListener('keydown', e => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const key = { Escape: 'exit', ArrowRight: 'next', ArrowLeft: 'back' }[e.key];
    const field = e.target instanceof Element && (e.target.isContentEditable || e.target.closest('input, textarea, select, audio, video'));
    if (key && (key === 'exit' || !field)) tell({ key });
  });

  // Tell the canvas how tall the page is.
  let queued = false;
  const measure = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; tell({ height: root.scrollHeight }); });
  };
  const watch = new ResizeObserver(measure);
  watch.observe(document.documentElement);
  if (document.body) watch.observe(document.body);
  addEventListener('resize', measure);
  addEventListener('load', measure);
  measure();
})();
