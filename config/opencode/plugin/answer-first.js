// A question only needs an answer. When the newest message of the user is only a question, the AI is told so, and a
// step that changes something is refused until the user writes again. Looking things up still works.
// What counts as a question, and as a change, is in workspace/question.js.
import { createRequire } from 'module';
import path from 'path';

let rules = null;
try { rules = createRequire(import.meta.url)(path.join(process.env.TINKERDECK_HOME || '', 'workspace', 'question.js')); } catch {}
// Not for the helpers and the planner: they have rules of their own.
const WORKS = agent => !agent || agent === 'build';
const ownText = ({ info, parts }) => info.role !== 'user' || parts.some(p => p.metadata?.helper) ? '' : parts.filter(p => p.type === 'text' && !p.synthetic && !p.ignored).map(p => p.text).join('\n').trim();
const asked = messages => { const last = messages.findLast(m => ownText(m)); return Boolean(last && WORKS(last.info.agent) && rules.onlyAsks(ownText(last))); };

const NOTE = '\n\n[Lufas: the user only asks a question here. It is not a request to change, remove or add something. Look up the facts if you need them, then answer the question in plain words. Change nothing. If a change would help, say which one and ask if the user wants it.]';

export const AnswerFirst = async ({ client, directory }) => ({
  'experimental.chat.messages.transform': async (input, output) => {
    if (!rules || !asked(output.messages)) return;
    const part = output.messages.findLast(m => m.info.role === 'user')?.parts.findLast(p => p.type === 'text' && !p.ignored);
    if (part && !part.text.endsWith(NOTE)) part.text += NOTE;
  },
  'tool.execute.before': async ({ tool, sessionID }, { args }) => {
    if (!rules || !rules.changes(tool, args)) return;
    let only = false;
    try { only = asked((await client.session.messages({ path: { id: sessionID }, query: { directory } })).data); } catch { return; } // when it cannot tell, the step runs as usual
    if (only) throw new Error('Lufas refused this step, because the user only asked a question. Nothing was changed. Answer the question now in plain words. If you think something should change, say what and ask first.');
  },
});
