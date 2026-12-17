// A summary is written by the AI itself, so a small AI can lose what the user asked for, or keep a wrong guess as a
// fact. This gives better rules for the summary, and puts the user's own words under it, exactly as they were.
const FIRST = 1500, EACH = 600, MOST = 12; // characters of the first message and the others, and how many

const RULES = `Extra rules for this summary. They are more important than the rules above:
- Keep what the user asked for and every limit they gave (such as "do not test" or "do not change the colours") in their own words.
- Write something as a fact only if a tool result or the user showed it. Put "Guess:" in front of everything else.
- Never turn one failure into a general rule. Write what was tried and the exact error, such as "artifact_update: old_text was not found". Do not write "X is impossible" or "X must always be Y" unless a tool said so.
- If an earlier summary says something that the conversation does not show, leave it out or mark it "Guess:".
- Under the work that is done, say what was checked and how. If nobody looked at it, write "not checked".
- List the ways that failed, so that they are not tried again, and the exact full paths of the files that matter.
- Never copy file code, base64 or long code.`;

const own = message => message.info.role !== 'user' ? '' : message.parts.filter(p => p.type === 'text' && !p.synthetic && !p.ignored).map(p => p.text.trim()).filter(Boolean).join('\n');
const cut = (text, most) => text.length <= most ? text : `${text.slice(0, most)} (cut off)`;

export const BetterSummary = async ({ client, directory }) => {
  const kept = new Map(); // summary -> the text under it, so that it is always the same
  return {
    'experimental.session.compacting': async (input, output) => { output.context.push(RULES); },
    'experimental.chat.messages.transform': async (input, { messages }) => {
      const at = messages.findLastIndex(m => m.info.role === 'assistant' && m.info.summary === true);
      const part = at >= 0 && messages[at].parts.findLast(p => p.type === 'text' && p.text.trim());
      if (!part) return;
      const { id, sessionID } = messages[at].info;
      if (!kept.has(id)) {
        try {
          const { data } = await client.session.messages({ path: { id: sessionID }, query: { directory } });
          const here = new Set(messages.map(own).filter(Boolean));
          const older = data.slice(0, data.findIndex(m => m.info.id === id)).map(own).filter(Boolean);
          const said = [...new Set(older)];
          // The first one is the job. After that the newest ones count.
          const lines = said.length > MOST ? [said[0], ...said.slice(1 - MOST)] : said;
          const text = lines.filter(line => !here.has(line)).map(line => `- ${JSON.stringify(cut(line, line === said[0] ? FIRST : EACH))}`).join('\n');
          if (kept.size > 50) kept.clear();
          kept.set(id, text && `\n\n## What the user wrote, word for word\nLufas added this. The last one is the newest. If the summary above says something else, the user's words are right.\n${text}`);
        } catch { return; }
      }
      part.text += kept.get(id);
    },
  };
};
