// The photo checker only looks at photos. One AI asked it to find a new photo. It took a screenshot of a website and
// saved that over a photo of the user. And asked for Day 1, it looked at all days: see workspace/photo-part.js.
import { createRequire } from 'module';
import path from 'path';

let parts = null;
try { parts = createRequire(import.meta.url)(path.join(process.env.TINKERDECK_HOME || '', 'workspace', 'photo-part.js')); } catch {}
const ONLY = /\b(?:only|just|alleen|enkel|nur|solo|seulement)\b/i;

const userSaid = async (client, directory, id) => (await client.session.messages({ path: { id }, query: { directory } })).data
  .filter(m => m.info.role === 'user').map(m => m.parts.filter(p => p.type === 'text' && !p.synthetic).map(p => p.text).join('\n')).filter(Boolean).at(-1) || '';

export const PhotoCheck = async ({ client, directory }) => ({
  'tool.execute.before': async ({ tool, sessionID }, { args }) => {
    if (!parts || tool !== 'task') return;
    // One AI sent the research helper for 6 photos. It cannot see photos, and it ran out of steps after 3 addresses.
    if (args?.subagent_type === 'research' && parts.findsPhotos(`${args.description || ''}.\n${args.prompt || ''}`)) {
      let said = '';
      try { said = await userSaid(client, directory, sessionID); } catch {}
      if (!/\bresearch/i.test(said.replace(/\b(?:no|not|n['’]t|without|never)\b[^.!?\n]*research\w*/gi, ''))) throw new Error('The research helper only reads text. It cannot see or save photos. Find the photos yourself with the browser tools, download them all with one files_download call, and look at each one before you use it. The rules are under "Photos" in your instructions.');
    }
    if (args?.subagent_type !== 'photos') return;
    const prompt = String(args.prompt || '');
    if (!parts.hasSheet(prompt)) {
      if (args.task_id) return; // it goes on with a sheet it already has
      throw new Error('The photo checker can only look at a photo sheet. It cannot find, download or save photos: do that yourself, with files_download. To have photos checked, put the photo sheet address from Lufas in the prompt. artifact_read gives it.');
    }
    let part = parts.partIn(`${args.description || ''}\n${prompt}`);
    if (!part) {
      try {
        const said = await userSaid(client, directory, sessionID);
        if (ONLY.test(said)) part = parts.partIn(said);
      } catch {}
    }
    if (part) args.prompt = parts.limit(prompt, part);
  },
});
