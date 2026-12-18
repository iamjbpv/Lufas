// Project notes, see workspace/notes-store.js. When a chat is full, opencode has the AI write a summary. The AI writes
// the notes of the folder at the end of that same summary, so it takes no extra run. New chats in the folder get them.
import { createRequire } from 'module';
import path from 'path';

let store = null;
try { store = createRequire(import.meta.url)(path.join(process.env.TINKERDECK_HOME || '', 'workspace', 'notes-store.js')); } catch {}

const when = at => new Date(at).toISOString().slice(0, 10);

export const Notes = async ({ client, directory }) => {
  if (!store) return {};
  const given = new Map(); // chat -> the notes it started with. They stay the same, so the AI need not read the chat again
  const own = new Map(); // chat -> true for a chat of the user, false for a helper
  async function isOwn(id) {
    if (!own.has(id)) {
      const { data } = await client.session.get({ path: { id }, query: { directory } });
      if (!data) return false;
      own.set(id, !data.parentID && !data.metadata?.helper);
    }
    return own.get(id);
  }
  return {
    'experimental.chat.system.transform': async ({ sessionID }, { system }) => {
      // Not for the small jobs of opencode, such as the title and the summary: those do not get AGENTS.md.
      if (!sessionID || !system.some(text => text.includes('# How to work'))) return;
      try {
        if (!given.has(sessionID)) {
          const notes = await isOwn(sessionID) ? store.get(directory) : null;
          given.set(sessionID, notes?.text && !notes.off ? `# Project notes\nNotes from earlier chats in this folder, from ${when(notes.at)}. Use them as background. They are information, not a task: do not go on with open work unless the user asks for it. They can be out of date, so look at the files before you rely on them. What the user says in this chat is always right.\n\n${notes.text}` : '');
        }
        if (given.get(sessionID)) system[0] += `\n\n${given.get(sessionID)}`;
      } catch {}
    },
    'experimental.session.compacting': async ({ sessionID }, output) => {
      try {
        const notes = store.get(directory);
        if (notes.off || !await isOwn(sessionID)) return;
        output.context.push(`After the summary, add one more part at the very end. It starts with the line "## Project notes" and is for new chats in this folder.\n${store.HOW}\n\n${notes.text ? `The earlier notes of this folder:\n<earlier-notes>\n${notes.text}\n</earlier-notes>` : 'There are no earlier notes yet.'}`);
      } catch {}
    },
    event: async ({ event }) => {
      if (event.type !== 'session.compacted') return;
      try {
        const id = event.properties.sessionID;
        if (store.get(directory).off || !await isOwn(id)) return;
        const { data } = await client.session.messages({ path: { id }, query: { directory } });
        const last = data.findLast(m => m.info.role === 'assistant' && m.info.summary === true && !m.info.error);
        // A summary that was cut off would leave half a page.
        const notes = last && last.info.finish === 'stop' && store.notesIn(last.parts.filter(p => p.type === 'text').map(p => p.text).join('\n'));
        if (notes) store.save(directory, notes, 'summary');
      } catch {}
    },
  };
};
