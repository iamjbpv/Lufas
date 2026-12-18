// Which part of a page a photo check is about. "Check only Day 1" used to look at all 55 photos, three times in one
// chat, because the photo sheet always held the whole page. With ?only=Day+1 the sheet holds only that part.
// Used by the AI's tools, the photo-check plugin and helpers.js. photo-sheet.js finds the part in the page.
'use strict';

const NAMED = /(?<![\p{L}\d])(?:day|dag|tag|jour|d[ií]a|giorno|week|part|deel|section|chapter|hoofdstuk|step|stap)\s+\d{1,3}(?!\d)/giu;
const SHEET = /http:\/\/(?:127\.0\.0\.1|localhost):\d+\/photos\/[a-z0-9-]+\/\d+(?:\/[a-z0-9-]+)?(?:\?[^\s"'<>)]*)?/g;

// The one part that a text names, such as "Day 1". Nothing when it names none, or several.
function partIn(text) {
  const found = new Map();
  for (const [name] of String(text || '').matchAll(NAMED)) { const tidy = name.replace(/\s+/g, ' '); if (!found.has(tidy.toLowerCase())) found.set(tidy.toLowerCase(), tidy); }
  return found.size === 1 ? [...found.values()][0] : '';
}
const sheetFor = (address, part) => part ? `${address.replace(/\?.*$/, '')}?only=${encodeURIComponent(part).replace(/%20/g, '+')}` : address;
const hasSheet = text => String(text || '').search(SHEET) >= 0;
// Puts the part in every sheet address of a text. An address that has a question already stays as it is.
const limit = (text, part) => String(text).replace(SHEET, found => {
  const end = /[.,;:]+$/.exec(found)?.[0] || '', address = found.slice(0, found.length - end.length);
  return address.includes('?') ? found : sheetFor(address, part) + end;
});

module.exports = { partIn, sheetFor, hasSheet, limit };
