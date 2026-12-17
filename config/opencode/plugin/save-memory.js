// Keeps the AI from filling its memory with one large file. opencode's own "tool_output" limit
// (see opencode.json) covers commands and other tools, but not the read tool.
const MOST = 16000; // characters, about 5,000 tokens

// The code of a picture or other file as text: one long run, or many full lines of it. It is no use to the AI,
// and one photo can fill half of its memory.
const FILE_CODE = /[A-Za-z0-9+/]{600,}={0,2}|(?:[A-Za-z0-9+/]{60,}\r?\n){8,}[A-Za-z0-9+/]*={0,2}/g;
const leaveOut = text => text.replace(FILE_CODE, code => `(${code.length} characters of file code left out to save your memory. To show a picture in an artifact, write the full path of its file in src.)`);

export const SaveMemory = async () => ({
  'tool.execute.after': async (input, output) => {
    if (typeof output.output === 'string') output.output = leaveOut(output.output);
    if (input.tool !== 'read' || typeof output.output !== 'string' || output.output.length <= MOST) return;
    const kept = output.output.slice(0, output.output.lastIndexOf('\n', MOST));
    const last = [...kept.matchAll(/^(\d+): /gm)].pop()?.[1];
    if (!last) return; // not a list of numbered lines, so leave it alone
    output.output = `${kept}\n\n(Cut off here to save your memory. These are the lines up to ${last}. `
      + `Use offset=${Number(last) + 1} to continue, or search with grep and read only the part you need.)\n</content>`;
  },
});
