// When the chat memory is full, opencode summarizes the chat and tells the AI to continue.
// If that leaves too little room, the memory is full again after a step or two, and the AI
// goes round in circles. This stops it after the summary. The page then tells the user.
const FEW = 2; // steps since the summary before

export const SummaryLoop = async ({ client }) => ({
  'experimental.compaction.autocontinue': async (input, output) => {
    try {
      const { data } = await client.session.messages({ path: { id: input.sessionID } });
      const replies = data.map(m => m.info).filter(m => m.role === 'assistant' && !m.error);
      const summaries = replies.flatMap((m, n) => m.summary === true ? [n] : []);
      if (summaries.length < 2) return;
      const [before, now] = summaries.slice(-2);
      if (now - before - 1 <= FEW) output.enabled = false;
    } catch {} // when it cannot tell, the AI continues as usual
  },
});
