// When a test starts by itself: the user reported a problem, and the AI changed how the page or app works. A small AI
// often reads its own failed test as a success. In one chat it said three times that clicking a photo worked, while 53
// of 54 photos opened the wrong one. So a second AI tries what the user reported, in the user's own words.
// helpers.js starts the tester and brings the report. These are only the rules, so they are easy to try out.
'use strict';

const TRIES = 2; // tests for one report of the user: after the first one that fails, the AI gets one more try
const ownText = ({ info, parts }) => info.role !== 'user' || parts.some(p => p.metadata?.helper) ? '' : parts.filter(p => p.type === 'text' && !p.synthetic && !p.ignored).map(p => p.text).join('\n').trim();

/* Did the user report a problem? */

const PROBLEM = new RegExp([
  /\b(?:does|did|is|are|was|were|has|have|ca|wo|could)(?:n['’]?t)\b/, /\b(?:does|did|is|are|was|were|has|have|can|will|could) ?not\b/, /\bno longer\b/,
  /\bnot (?:working|showing|opening|loading|responding|saving|moving|playing|clickable|visible|correct|right|fixed)\b/,
  /\bnothing (?:happens|happened|shows|opens|changed|works)\b/, /\bstill (?:the same|not|wrong|broken|there|here|shows?|opens?|happens|happening|see|get|have|has|bad|stuck)\b/, /\bsame (?:problem|issue|bug|error|thing)\b/,
  /\bwrong\b(?!\s+(?:password|pin|input|code|answer|guess|number)s?\b)/, /\bbroken\b/, /\b(?:bug|issue|glitch)(?:s|gy)?\b(?!\s+(?:tracker|report|list|form|board))/,
  /\bcrash(?:es|ed|ing)?\b/, /\bfreez(?:es|ing)\b|\bfrozen\b/, /\bstuck\b/, /\bdisappear(?:s|ed|ing)?\b/, /\bcut off\b/, /\boverlap(?:s|ping|ped)?\b/, /\bmissing\b/, /\b(?:is|stays|are) (?:blank|empty)\b|\bblank (?:page|screen)\b/,
  /\b(?:an|this|the|get|got|gives?|shows?|see) errors?\b(?!\s+(?:message|text))/, /\bfail(?:s|ed|ing)\b/,
].map(r => r.source).join('|'), 'i');
// A wish, such as "make sure it does not overlap" or "show a text if the name is not filled in".
const WISH = /\b(?:make sure|ensure|so that|avoid|must|without)\b|\bif (?!i\b|you\b|we\b|u\b)/i;
const NO_TEST = /\b(?:do ?n['’]?o?t|no need to|without|skip|never)\s+(?:(?:run|do|any|the|more|start|a|an)\s+)*(?:test|check it|checking|verif)|\btest (?:it )?my ?self/i;
// Short words that only make sense with the message before: "still the same", "yes", "try again".
const GO_ON = /^(?:ok(?:ay)?|yes|yep|sure|please|go (?:on|ahead)|continue|do it|fix (?:it|that|this)|try (?:it )?again|again)\b/i;
const FOUND = /^Fix what the tester found\b/; // the button under a report
const isProblem = text => text.split(/[.!?\n]+/).some(line => PROBLEM.test(line) && !WISH.test(line));
const leansBack = text => text.length < 60 && (GO_ON.test(text) || /\bstill\b|\bsame\b|\bnot fixed\b/i.test(text));

// The report of the user, oldest words first. Empty when the last message is not one.
function reported(messages) {
  const own = messages.map(m => ownText(m)).filter(Boolean), words = [];
  if (!own.length || NO_TEST.test(own.at(-1))) return '';
  if (FOUND.test(own.at(-1))) return brokenLines(messages.flatMap(m => m.parts).filter(p => p.metadata?.helper === 'tester' && p.metadata.note === 'report').pop()?.text || '').join('\n');
  for (const text of own.slice(-5).reverse()) {
    if (isProblem(text) || leansBack(text)) words.unshift(text); else break;
    if (!leansBack(text)) break;
  }
  return words.some(isProblem) ? words.map(text => text.slice(0, 1500)).join('\n\n') : '';
}

/* Did the AI change how it works? */

const CODE_FILE = /\.(?:css|jsx?|mjs|cjs|tsx?|vue|svelte|py|cs|java|go|rs|php)$/i, PAGE_FILE = /\.html?$/i;
const CODE = /<\/?(?:script|style)\b|\sstyle=|\son[a-z]+=|\bfunction\b|=>|\b(?:document|window|console|Math)\.|\.\w+\(|\b(?:var|let|const)\s+\w+\s*[=,;]|\breturn\b[^.\n]*;|[\w-]+\s*:\s*[^;{}\n]+;|[{}]/;
// Only other photos or other words is not a change of how it works.
const bare = text => String(text ?? '').replace(/<img\b[^>]*>/gi, '').replace(/&#?\w+;/g, ' ').replace(/>[^<>{};=]+</g, '><');
const inCode = (before, after) => bare(before) !== bare(after) && CODE.test(`${bare(before)}\n${bare(after)}`);
const changedHow = messages => messages.flatMap(m => m.info.role === 'assistant' ? m.parts : []).some(({ type, tool, state }) => {
  if (type !== 'tool' || state.status !== 'completed') return false;
  const input = state.input || {}, file = String(input.filePath || '');
  if (tool === 'artifact_create' || tool === 'artifact_board') return /Artifact id:/.test(state.output || '');
  if (tool === 'artifact_update') return (Array.isArray(input.edits) ? input.edits : []).some(e => inCode(e?.old_text, e?.new_text));
  if (tool === 'write') return CODE_FILE.test(file) || PAGE_FILE.test(file);
  if (tool === 'edit') return CODE_FILE.test(file) || (PAGE_FILE.test(file) && inCode(input.oldString, input.newString));
  return false;
});

/* The report of the tester */

const brokenLines = text => text.split('\n').filter(line => /^\s*(?:[-*•]\s*)?\**BROKEN\b/i.test(line)).map(line => line.trim());

// The test that has to start now for a chat that just stopped: { ask, round, model }. Nothing when none has to.
function due(messages) {
  const last = messages.at(-1)?.info;
  if (last?.role !== 'assistant' || last.error || last.summary || last.finish !== 'stop' || ['planner', 'chat'].includes(last.agent)) return null;
  const from = messages.findLastIndex(m => ownText(m)), turn = messages.slice(from + 1);
  const tested = m => m.parts.some(p => p.metadata?.helper === 'tester' && p.metadata.note === 'start');
  const round = turn.filter(tested).length + 1;
  if (from < 0 || round > TRIES || !changedHow(turn.slice(turn.findLastIndex(tested) + 1))) return null;
  const ask = reported(messages);
  return ask ? { ask, round, model: messages[from].info.model } : null;
}

// May the AI try once more after this report? Not when the user wrote something since, or when it got stuck already.
function mayRetry(messages, id, round) {
  const at = messages.findIndex(m => m.parts.some(p => p.metadata?.note === 'start' && p.metadata.id === id));
  if (round >= TRIES || at < 0 || messages.slice(at).some(m => ownText(m))) return false;
  const from = messages.slice(0, at).findLastIndex(m => ownText(m));
  return !messages.slice(from + 1).some(m => m.parts.some(p => p.synthetic && String(p.text).startsWith('Lufas report:')));
}

module.exports = { due, mayRetry, reported, changedHow, brokenLines };
