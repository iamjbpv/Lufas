// Small helpers shared by chat.js and app.js, plus a safe Markdown renderer.
// The AI's text only ever becomes text nodes here, never HTML.
'use strict';

const $ = id => document.getElementById(id);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c !== null && c !== undefined));
  return node;
}

// Changes a drawn node into a new version of itself, and touches only what is different.
// Text that is already on screen stays where it is, so a growing reply does not flash.
function morph(old, fresh) {
  if (old.isEqualNode(fresh)) return old;
  if (old.nodeType === Node.TEXT_NODE && fresh.nodeType === Node.TEXT_NODE) {
    if (fresh.data.startsWith(old.data)) old.appendData(fresh.data.slice(old.data.length));
    else old.data = fresh.data;
    return old;
  }
  // A link keeps its address in its click action, so it is always replaced.
  if (old.nodeName !== fresh.nodeName || old.nodeType !== Node.ELEMENT_NODE || old.nodeName === 'A' || old.className !== fresh.className) {
    old.replaceWith(fresh);
    return fresh;
  }
  const before = [...old.childNodes], after = [...fresh.childNodes];
  after.forEach((child, n) => { if (before[n]) morph(before[n], child); else old.append(child); });
  for (const extra of before.slice(after.length)) extra.remove();
  return old;
}

function link(url, label) {
  const a = el('a', { href: url, textContent: label, target: '_blank', rel: 'noopener noreferrer' });
  // Links to an app on this PC open in the right column.
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(url)) {
    a.onclick = event => { event.preventDefault(); showApp(url); };
  }
  return a;
}

function inline(text) {
  const out = [];
  const pattern = /`([^`\n]+)`|\*\*(.+?)\*\*|\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<>()*`"']+)|(?<![\w*])\*([^\s*](?:[^*\n]*[^\s*])?)\*(?![\w*])/g;
  let at = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1] !== undefined) out.push(el('code', { textContent: m[1] }));
    else if (m[2] !== undefined) out.push(el('strong', {}, ...inline(m[2])));
    else if (m[3] !== undefined) out.push(link(m[4], m[3]));
    else if (m[6] !== undefined) out.push(el('em', {}, ...inline(m[6])));
    else {
      const url = m[5].replace(/[.,;:!?]+$/, '');
      out.push(link(url, url), m[5].slice(url.length));
    }
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

function tableNode(lines) {
  // Split on | except inside `code` or after a backslash.
  const cells = line => (line.trim().replace(/^\||\|$/g, '').match(/(?:\\.|`[^`]*`|[^|])+|(?<=\|)(?=\|)/g) || [])
    .map(c => c.trim().replace(/\\\|/g, '|'));
  if (lines.length < 2 || !/^[\s|:-]+$/.test(lines[1]) || !lines[1].includes('-')) return el('pre', { textContent: lines.join('\n') });
  const row = (line, tag) => el('tr', {}, ...cells(line).map(c => el(tag, {}, ...inline(c))));
  return el('div', { className: 'table' }, el('table', {},
    el('thead', {}, row(lines[0], 'th')), el('tbody', {}, ...lines.slice(2).map(l => row(l, 'td')))));
}

const BULLET = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(.*)$/;

// Reads one list. Items that are further to the right become a list inside the item above.
function readList(lines, start) {
  const first = lines[start].match(BULLET);
  const depth = first[1].length;
  const ordered = first[2] !== undefined;
  const list = el(ordered ? 'ol' : 'ul');
  if (ordered) list.start = Number(first[2]);
  let i = start;
  while (i < lines.length) {
    // A blank line between two items does not end the list.
    const at = lines[i].trim() ? i : i + 1;
    const m = lines[at]?.match(BULLET);
    const last = list.lastElementChild;
    if (m && last && m[1].length > depth + 1) {
      const [inner, next] = readList(lines, at);
      last.append(inner);
      i = next;
    } else if (m && m[1].length >= depth - 1 && (m[2] !== undefined) === ordered) {
      list.append(el('li', {}, ...inline(m[3])));
      i = at + 1;
    } else if (!m && at === i && last && /^\s{2,}\S/.test(lines[i]) && !/^\s*(```|\|)/.test(lines[i])) {
      last.append(el('br'), ...inline(lines[i].trim())); // the item goes on
      i++;
    } else break;
  }
  return [list, i];
}

function markdown(text) {
  const root = el('div', { className: 'md' });
  const lines = text.replace(/\r/g, '').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^\s*```/.test(line)) {
      const code = [];
      for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i++) code.push(lines[i]);
      i++;
      root.append(el('pre', {}, el('code', { textContent: code.join('\n') })));
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) { root.append(el(heading[1].length < 3 ? 'h2' : 'h3', {}, ...inline(heading[2]))); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { root.append(el('hr')); i++; continue; }
    if (/^\s*>/.test(line)) {
      const quote = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*> ?/, ''));
      root.append(el('blockquote', {}, ...markdown(quote.join('\n')).childNodes));
      continue;
    }
    if (/^\s*\|/.test(line)) {
      const table = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) table.push(lines[i++]);
      root.append(tableNode(table));
      continue;
    }
    if (BULLET.test(line)) {
      const [list, next] = readList(lines, i);
      root.append(list);
      i = next;
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(```|\||>|#{1,6}\s)/.test(lines[i]) && !BULLET.test(lines[i])) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    root.append(el('p', {}, ...inline(para.join('\n'))));
  }
  return root;
}
