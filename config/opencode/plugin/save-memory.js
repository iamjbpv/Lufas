// Keeps the AI from filling its memory with text that is of no use to it. opencode's own "tool_output" limit
// (see opencode.json) cuts long answers of commands, but not of the read tool, and it keeps whatever comes first.
const MOST = 16000; // characters, about 5,000 tokens

// The code of a picture or other file as text: one long run, or many full lines of it. One photo can fill half
// of the AI's memory. PowerShell sometimes puts "+ " or spaces in front of each line.
const FILE_CODE = /[A-Za-z0-9+/]{600,}={0,2}|(?:[ +]{0,8}[A-Za-z0-9+/]{60,}\r?\n){8,}[ +]{0,8}[A-Za-z0-9+/]*={0,2}/g;
// A shorter piece, right behind its name.
const DATA = /(data:[a-z]+\/[\w.+-]+;base64,)[A-Za-z0-9+/]{120,}={0,2}/gi;
const leaveOut = text => text
  .replace(FILE_CODE, code => `(${code.length} characters of file code left out to save your memory. To show a picture or video in an artifact, write the full path of its file in src.)`)
  .replace(DATA, (all, start) => `${start}(${all.length} characters left out)`);

// The same lines again and again, such as one error for each of 40 files. Three of each are enough.
const SAME = 3;
function shorter(text) {
  if (text.length < 4000) return text;
  const seen = new Map();
  let left = 0;
  const kept = text.split('\n').filter(line => {
    const key = line.trim();
    if (key.length < 12) return true;
    const times = (seen.get(key) || 0) + 1;
    seen.set(key, times);
    if (times > SAME) left++;
    return times <= SAME;
  });
  return left < 10 ? text : `${kept.join('\n')}\n\n(${left} lines that were the same as lines above are left out.)`;
}

// Goes through everything the AI wrote in a tool call.
function clean(value) {
  if (typeof value === 'string') return value.length < 120 ? value : leaveOut(value);
  if (Array.isArray(value)) return value.map(clean);
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, clean(inner)])) : value;
}

export const SaveMemory = async () => ({
  'tool.execute.after': async (input, output) => {
    // The browser and artifact tools answer with a list, the others with one text.
    if (Array.isArray(output.content)) for (const part of output.content) if (part.type === 'text') part.text = leaveOut(part.text);
    if (typeof output.output !== 'string') return;
    output.output = leaveOut(output.output);
    if (input.tool === 'bash') output.output = shorter(output.output);
    if (input.tool !== 'read' || output.output.length <= MOST) return;
    const kept = output.output.slice(0, output.output.lastIndexOf('\n', MOST));
    const last = [...kept.matchAll(/^(\d+): /gm)].pop()?.[1];
    if (!last) return; // not a list of numbered lines, so leave it alone
    output.output = `${kept}\n\n(Cut off here to save your memory. These are the lines up to ${last}. `
      + `Use offset=${Number(last) + 1} to continue, or search with grep and read only the part you need.)\n</content>`;
  },
  // Code that the AI wrote itself, and errors that repeat it. Only what the AI gets to see changes, not the chat.
  'experimental.chat.messages.transform': async (input, output) => {
    for (const { parts } of output.messages) {
      for (const { type, state } of parts) {
        if (type !== 'tool' || !state) continue;
        if (state.input) state.input = clean(state.input);
        if (typeof state.error === 'string') state.error = leaveOut(state.error);
      }
    }
  },
});
