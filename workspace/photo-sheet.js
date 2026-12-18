// Turns an artifact page into a sheet for the photo checker: 4 large photos at a time, each with the words that belong to
// it. The server puts this at the end of the page at /photos/<artifact>/<version>?from=1. It runs inside the page, so
// photos that the page's own script adds are found too.
(() => {
  const EACH = 4, SMALL = 64; // smaller pictures are icons
  const from = Math.max(1, Number(new URLSearchParams(location.search).get('from')) || 1);
  const clean = text => (text || '').replace(/\s+/g, ' ').trim();
  const cut = (text, most) => text.length > most ? `${text.slice(0, most)}…` : text;
  const wait = ms => new Promise(done => setTimeout(done, ms));

  // The words next to a photo: the smallest part of the page around it that has some.
  function wordsOf(img) {
    for (let box = img.parentElement; box && box !== document.body; box = box.parentElement) {
      const words = clean(box.innerText || box.textContent);
      if (words.length >= 12) return cut(words, 260);
    }
    return '';
  }
  function headingOf(img) {
    let last = '';
    for (const h of document.querySelectorAll('h1, h2, h3, h4, summary')) {
      if (!(h.compareDocumentPosition(img) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
      last = clean(h.textContent) || last;
    }
    return cut(last, 90);
  }

  async function make() {
    for (const d of document.querySelectorAll('details')) d.open = true; // innerText leaves out what is folded away
    for (const img of document.images) img.loading = 'eager';
    for (let i = 0; i < 20 && [...document.images].some(img => !img.complete); i++) await wait(250);
    const photos = [...document.images].filter(img => img.getAttribute('src') && (!img.naturalWidth || Math.max(img.naturalWidth, img.naturalHeight) > SMALL))
      .map(img => ({ src: img.currentSrc || img.src, broken: !img.naturalWidth, alt: cut(clean(img.alt), 120), words: wordsOf(img), heading: headingOf(img) }));

    const el = (tag, text, style) => { const node = document.createElement(tag); if (text) node.textContent = text; if (style) node.style.cssText = style; return node; };
    const body = document.createElement('body');
    body.style.cssText = 'all:initial;display:block;margin:0;padding:10px;background:#fff;color:#111;font:14px/1.35 system-ui,sans-serif';
    const end = Math.min(photos.length, from + EACH - 1);
    // Also the title: the browser tools give that to the AI as text. Read from a picture, it got the address wrong.
    const line = !photos.length ? 'This page has no photos.' : from > photos.length ? `There are only ${photos.length} photos.`
      : `Photos ${from} to ${end} of ${photos.length}. ${end < photos.length ? `Next: ${location.origin}${location.pathname}?from=${end + 1}` : 'These are the last ones.'}`;
    body.append(el('div', line, 'font-weight:700;margin-bottom:8px'));
    const grid = el('div', '', 'display:grid;grid-template-columns:repeat(2,1fr);gap:10px');
    photos.slice(from - 1, end).forEach((p, n) => {
      const card = el('div', '', 'border:1px solid #999;padding:6px;overflow:hidden'), number = from + n;
      if (p.broken) card.append(el('div', 'This photo does not load', 'height:320px;display:grid;place-items:center;background:#fdd'));
      else { const img = el('img', '', 'display:block;width:100%;height:320px;object-fit:contain;background:#eee'); img.src = p.src; card.append(img); }
      card.append(el('div', `Photo ${number}${p.alt ? `: ${p.alt}` : ''}`, 'font-weight:700;margin-top:4px'));
      if (p.heading) card.append(el('div', `Under: ${p.heading}`));
      // Two castles look alike to an AI, but the same picture is the same for sure.
      const twin = photos.findIndex((other, at) => at !== number - 1 && other.src === p.src);
      if (twin >= 0) card.append(el('div', `The same picture is used for Photo ${twin + 1}: ${photos[twin].words || photos[twin].alt}`, 'font-weight:700;color:#b00'));
      if (p.words) card.append(el('div', `Row: ${p.words}`));
      grid.append(card);
    });
    body.append(grid);
    for (const style of document.querySelectorAll('style')) style.remove();
    document.documentElement.style.cssText = '';
    document.body.replaceWith(body);
    document.title = line;
  }
  if (document.readyState === 'complete') make(); else addEventListener('load', make);
})();
