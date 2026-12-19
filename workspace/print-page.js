// Goes at the end of an artifact that becomes a PDF. It keeps rows together and titles with what follows them.
// pdf.js calls lufasPrint() when the page has loaded.
(() => {
  const PAPER = 1040; // page pixels on one A4 page
  const style = document.createElement('style');
  style.textContent = `:root { color-scheme: light !important; }
    *, ::before, ::after { animation: none !important; transition: none !important; }
    [data-lufas-whole] { break-inside: avoid !important; }
    [data-lufas-title] { break-after: avoid !important; }
    h1, h2, h3, h4, h5, h6, thead { break-after: avoid; }
    p { orphans: 2; widows: 2; }`;
  document.head.append(style);

  function mark(parent) {
    const items = [...parent.children].filter(n => !/^(?:SCRIPT|STYLE|TEMPLATE|LINK|META)$/.test(n.tagName) && !(n instanceof SVGElement));
    const seen = items.map(n => [n, n.getBoundingClientRect().height]).filter(([, height]) => height > 0);
    seen.forEach(([item, height], i) => {
      if (height <= PAPER * 0.45) {
        item.dataset.lufasWhole = '';
        // The short lines that begin a long part, such as "Day 6" and where you stay.
        if (parent !== document.body && i < 3 && i < seen.length - 1 && seen.slice(0, i + 1).every(([, h]) => h < 90)) item.dataset.lufasTitle = '';
      } else mark(item);
    });
  }

  window.lufasPrint = async () => {
    if (document.readyState !== 'complete') return null;
    const images = [...document.images];
    for (const image of images) image.loading = 'eager';
    const all = Promise.all([document.fonts.ready, ...images.map(image => image.decode().catch(() => {}))]);
    await Promise.race([all, new Promise(done => setTimeout(done, 15000))]);
    if (!document.querySelector('[data-lufas-whole]')) mark(document.body);
    // A nearly white page gets white paper, so no grey block shows inside the margins.
    for (const part of [document.documentElement, document.body]) {
      const [r, g, b] = (getComputedStyle(part).backgroundColor.match(/[\d.]+/g) || []).map(Number);
      if (Math.min(r, g, b) > 225) part.style.setProperty('background', '#fff', 'important');
    }
    return { width: document.documentElement.scrollWidth };
  };
})();
