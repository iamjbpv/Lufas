// Keeps the AI from filling its memory with one large file. opencode's own "tool_output" limit
// (see opencode.json) covers commands and other tools, but not the read tool.
const MOST = 16000; // characters, about 5,000 tokens

export const SaveMemory = async () => ({
  'tool.execute.after': async (input, output) => {
    if (input.tool !== 'read' || typeof output.output !== 'string' || output.output.length <= MOST) return;
    const kept = output.output.slice(0, output.output.lastIndexOf('\n', MOST));
    const last = [...kept.matchAll(/^(\d+): /gm)].pop()?.[1];
    if (!last) return; // not a list of numbered lines, so leave it alone
    output.output = `${kept}\n\n(Cut off here to save your memory. These are the lines up to ${last}. `
      + `Use offset=${Number(last) + 1} to continue, or search with grep and read only the part you need.)\n</content>`;
  },
});
