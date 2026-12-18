// Keeps the files as they were before the AI changed them, so the user can press Undo under an answer.
// opencode can do this by itself only in a git folder. The copies and the rules are in workspace/undo-store.js.
// Changes that a command makes, such as a script that writes files, are not kept.
import { createRequire } from 'module';
import path from 'path';

let store = null;
try { store = createRequire(import.meta.url)(path.join(process.env.TINKERDECK_HOME || '', 'workspace', 'undo-store.js')); } catch {}

function filesOf(tool, args, directory) {
  if (!args) return [];
  if (tool === 'write' || tool === 'edit') return args.filePath ? [path.resolve(directory, String(args.filePath))] : [];
  if (tool !== 'files_download') return [];
  let list = args.files;
  if (typeof list === 'string') { try { list = JSON.parse(list); } catch { return []; } }
  return Array.isArray(list) ? list.map(f => String(f?.file || '')).filter(f => path.isAbsolute(f)).map(f => path.resolve(f)) : [];
}

// A command that downloads pictures, such as curl -o photo.jpg. The AI then saves error pages as photos, tries one
// address after another and cannot be undone, so it is sent to files_download, which checks and keeps them.
const PICTURE_DOWNLOAD = /\b(?:curl(?:\.exe)?|wget|Invoke-WebRequest|iwr|Start-BitsTransfer)\b[\s\S]*\.(?:jpe?g|png|webp|gif)\b/i;

export const Undo = async ({ client, directory }) => {
  const waiting = new Map(); // a step that is running -> what to note after it
  return {
    'tool.execute.before': async ({ tool, sessionID, callID }, { args }) => {
      if (tool === 'bash' && PICTURE_DOWNLOAD.test(String(args?.command || '')) && !/api\.php|[?&]format=json|\/\/(?:localhost|127\.0\.0\.1)\b/i.test(String(args?.command || ''))) {
        throw new Error('Lufas refused this step: download pictures with files_download, all of them in one call. It checks that each file really is a picture, fixes Wikimedia addresses and lets the user undo it. Use the address of the image file itself.');
      }
      const files = store ? filesOf(tool, args, directory) : [];
      if (!files.length) return;
      try {
        const { data } = await client.session.messages({ path: { id: sessionID }, query: { directory } });
        const turn = data.findLast(m => m.info.role === 'user')?.info.id;
        if (!turn) return;
        store.keep(sessionID, turn, files);
        waiting.set(callID, { chat: sessionID, turn, files });
      } catch {} // without a copy, this change cannot be undone, but the step runs as usual
    },
    'tool.execute.after': async ({ callID }) => {
      const step = waiting.get(callID);
      if (!step) return;
      waiting.delete(callID);
      try { store.done(step.chat, step.turn, step.files); } catch {}
    },
  };
};
