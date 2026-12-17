// Sometimes a small AI writes a tool call as normal text, often with a wrong tool name. Nothing runs then,
// and the chat stops in the middle of the job. This takes that text out of the reply and asks the AI to try again.
const TRIES = 2; // in a row, then the user decides
const CALL = /(?:<tool_call>\s*)?<function=([\w.-]+)>(?:(?!```)[\s\S])*<\/(?:function|tool_call)>\s*$/;

export const ToolText = async ({ client, directory }) => {
  const missed = new Map(); // chat -> the tool name it wrote
  const tries = new Map();
  return {
    'experimental.text.complete': async ({ sessionID }, output) => {
      const call = CALL.exec(output.text || '');
      if (!call) return;
      output.text = output.text.slice(0, call.index).trimEnd();
      if ((tries.get(sessionID) || 0) < TRIES) missed.set(sessionID, call[1]);
      else output.text += `${output.text ? '\n\n' : ''}I could not use a tool, so this step did not run. Send "continue" to let me try again.`;
    },
    'tool.execute.after': async ({ sessionID }) => { missed.delete(sessionID); tries.delete(sessionID); },
    'chat.message': async ({ sessionID }, { parts }) => {
      if (parts.some(p => p.type === 'text' && !p.synthetic)) { missed.delete(sessionID); tries.delete(sessionID); }
    },
    event: async ({ event }) => {
      if (event.type !== 'session.idle') return;
      const id = event.properties.sessionID;
      const name = missed.get(id);
      if (!name) return;
      missed.delete(id);
      tries.set(id, (tries.get(id) || 0) + 1);
      try {
        const { data } = await client.session.messages({ path: { id }, query: { directory } });
        const last = data.map(m => m.info).filter(m => m.role === 'user').pop();
        await client.session.promptAsync({ path: { id }, query: { directory }, body: {
          model: last.model, agent: last.agent,
          parts: [{ type: 'text', synthetic: true, text: `Your last tool call (${name}) was written as text, so it did not run. Check the exact tool name in your list of tools, then make the call again and continue the job.` }],
        } });
      } catch {} // the chat stays stopped, as before
    },
    // Chats from before the browser tools got their normal names.
    'experimental.chat.messages.transform': async (input, output) => {
      for (const { info, parts } of output.messages) {
        for (const part of parts) {
          if (part.type === 'tool') part.tool = part.tool.replace(/^browser_browser_/, 'browser_');
          if (part.type === 'text' && info.role === 'assistant' && CALL.test(part.text)) part.text = part.text.replace(CALL, '').trimEnd() || '(This step did not run.)';
        }
      }
    },
  };
};
