// Is the message of the user only a question? Then the AI has to answer it and change nothing. A small AI reads "why
// still have this?" as "remove it": in one chat it removed a line, put it back with other words, and changed it again,
// while the user only wanted to know why it was there. The plugin answer-first.js keeps it from changing things.
// When in doubt it is not a question: then the AI works as usual.
'use strict';

const YOU = "(?:you|u|we|i|they|it|he|she|this|that|these|those|there|the|all|any|my|our|your|every\\w*|day)";
const OPENS = new RegExp([
  "(?:why|who|whose|which|whats|what['’]s|whys|hows|how['’]s|wheres|where['’]s)\\b", 'what\\b(?! (?:i|we) (?:want|need)\\b| about\\b| if\\b)',
  '(?:when|where) (?:is|are|was|were|do|does|did|will|should|would|can)\\b',
  'how (?:is|are|was|were|do|does|did|much|many|long|far|often|come|will|would|should|can|to|big|old|sure)\\b',
  `(?:is|are|am|was|were|do|does|did|has|have|had|isn['’]?t|aren['’]?t|doesn['’]?t|didn['’]?t|hasn['’]?t|haven['’]?t|wasn['’]?t|should|shouldn['’]?t) ?${YOU}(?=\\b)`,
  '(?:will|would|can|could) (?:it|this|that|these|those|they|the)\\b', '(?:u|you) sure\\b',
].map(s => `(?:${s})`).join('|'), 'i');
const FILLER = /^(?:(?:h+m+|huh|wait|ok(?:ay)?|oh|ah+|but|and|so|also|then|btw|now|hey|hi|yeah|yes|no|question|one question|just|quick question|lol|well)\b[\s,:.!-]*)+/i;

const VERB = "(?:add|adjust|apply|build|bring|change|clean|clear|continue|convert|copy|correct|create|delete|design|do (?!(?:you|u|we|i|they|all|the|any|these|those)\\b)|download|draw|drop|edit|find|fix|generate|give|go|improve|include|insert|install|keep|let['’]?s|let me|look|make|merge|move|open|prepare|put|read|redo|remove|rename|replace|research|reset|restore|rewrite|run|save|search|send|set|show|sort|split|start|stop|swap|switch|test|translate|try|turn|undo|update|use|write)\\b";
const ORDER = new RegExp([
  `^(?:please |pls |then |and |also |just |now |maybe |instead |only |rather )*${VERB}`, '\\b(?:please|pls|plz)\\b',
  `[,;:] ?(?:then |and |so |please |just )*${VERB}`, `\\b(?:then|so|and) (?:please |just )?${VERB} (?:it|that|this|them|those|these|me|the|a|an)\\b`,
  "\\bif (?:not|so|yes|no|it(?:['’]?s| is)(?: not| wrong)?)\\b", "(?<!\\b(?:do|did|would|should|why|what|how many|how much) )\\b(?:i|we) (?:want|need|would like|d like|wanna)\\b|\\bi['’]d like\\b",
  // "can you add...", "is there a way to...", "what about..." ask for something.
  "\\b(?:can|could|would|will) (?:you|u|we|i)\\b(?! (?:explain|tell|say|see|know)\\b)", '\\b(?:possible|able|way|a chance) (?:to|for|so)\\b', '\\b(?:what|how) about\\b|\\bwhat if\\b',
  `\\bwhy (?:don['’]?t|do not|not) (?:(?:you|u|we) )?(?:just )?${VERB}`, '\\b(?:fix|change|make|remove|do|undo) (?:it|that|this) (?:now|then|too|back|please)$',
].map(s => `(?:${s})`).join('|'), 'i');
// The user says it: first an answer.
const ASKING = /\b(?:i['’]?m|i am) (?:just |only )?(?:asking|curious|wondering)\b|\bjust (?:asking|a question|curious|wondering)\b|\b(?:answer|explain|tell me) (?:me )?first\b|\bbefore (?:you|u) (?:do|change|touch|remove|fix) (?:it|this|that|any\w*)\b/i;
const TROUBLE = /\b(?:does|do|did|is|are|was|has|have|ca|wo)(?:n['’]?t)\b|\b(?:does|did|do|is|are|can) ?not\b|\bwrong\b|\bbroken\b|\bmissing\b|\bstill\b|\bnothing happens\b/i;

const tidy = text => String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/https?:\/\/\S+/g, ' ');
function onlyAsks(text) {
  const lines = tidy(text).split(/(?<=[?!])\s*|(?<=\.)\s+|\n+/).map(s => s.trim()).filter(s => /[a-z]/i.test(s));
  const sentences = lines.map(s => ({ end: s.endsWith('?'), words: s.replace(FILLER, '').replace(/[?!.]+$/, '').trim() })).filter(s => s.words);
  if (!sentences.length) return false;
  if (sentences.some(({ words }) => ORDER.test(words))) return false;
  if (ASKING.test(text)) return true;
  const asks = ({ words, end }) => { const at = words.search(OPENS); return at === 0 || (end && at > 0 && /\s/.test(words[at - 1])); };
  // In a long text with something pasted, a question in the middle is not from the user.
  if (![sentences[0], ...(sentences.length < 6 ? [sentences.at(-1)] : [])].some(asks)) return false;
  return !sentences.some(s => !asks(s) && TROUBLE.test(s.words)); // "The button does not work. Why?" is a report too
}

/* What the AI may still do: look. */

const CHANGES = /^(?:write|edit|patch|multiedit|apply_patch|files_download|apps_(?:open|click|type|save)|artifact_(?!read$|list$|video$)\w+)$/; // artifact_video only shows what was seen
const READS_ONLY = /\b(?:Invoke-WebRequest|iwr|Invoke-RestMethod|irm|curl(?:\.exe)?|Get-\w+|gc|cat|type|head|tail|Select-String|sls|findstr|grep|gci|ls|dir|Test-Path|Measure-Object|netstat|git (?:status|log|diff|show))\b/i;
const WRITES = /-OutFile|\s-o\s|\s>{1,2}\s*[^\s&$]|-Method\b|\s-X\s|\s(?:-d|--data)\s|\b(?:Set|Add|Clear|New|Remove|Move|Copy|Rename|Expand|Compress|Start|Stop|Restart|Out-File|Invoke-Expression|iex|npm|npx|pnpm|yarn|pip|mkdir|rm|del|mv|cp|node|python|py|bun|deno|git (?!status|log|diff|show)\w+)\b(?:-[A-Z]\w+)?/i;
const changes = (tool, args) => CHANGES.test(tool) || (tool === 'bash' && (!READS_ONLY.test(String(args?.command || '')) || WRITES.test(String(args?.command || '')))) || (tool === 'browser_run_code_unsafe');

module.exports = { onlyAsks, changes };
