// Says when the files of this page have changed since it was opened, such as after Lufas was updated or started again.
'use strict';

(() => {
  const DRAFT = 'draftOnReload';
  let opened = '';
  const read = async () => { try { const res = await fetch('/api/run'); return res.ok ? (await res.json()).page || '' : ''; } catch { return ''; } };
  async function look() {
    const now = await read();
    opened ||= now;
    if (now) $('pageNews').hidden = now === opened; // while Lufas is closed, nothing changes
  }
  $('pageNewsGo').onclick = () => {
    try { sessionStorage.setItem(DRAFT, $('prompt').value); } catch {}
    location.reload();
  };
  document.addEventListener('DOMContentLoaded', () => {
    try {
      const text = sessionStorage.getItem(DRAFT);
      sessionStorage.removeItem(DRAFT);
      if (text && !$('prompt').value) { $('prompt').value = text; fitPrompt(); }
    } catch {}
    look();
    setInterval(look, 10000);
  });
  window.addEventListener('focus', look);
})();
