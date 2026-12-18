// Keeps the files as they were before the AI changed them, so the user can press Undo under an answer.
// opencode can do this by itself only in a git folder. The copies and the rules are in workspace/undo-store.js.
// It also keeps a new photo from replacing one that was there before.
// Changes that a command makes, such as a script that writes files, are not kept.
import { createRequire } from 'module';
import fs from 'fs';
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

// A new photo never takes the place of a file that was there before: the page reads its files again at the next change,
// so one saved over another changes every place that uses it. It gets a free name, unless the user asked to replace it.
const PICTURE = /\.(?:jpe?g|png|webp|gif)$/i;
const same = file => path.resolve(file).toLowerCase();
function freeName(file, taken) {
  const { dir, name, ext } = path.parse(file), stem = name.replace(/-\d{1,2}$/, '');
  for (let n = 2; ; n++) { const other = path.join(dir, `${stem}-${n}${ext}`); if (!taken(other)) return other; }
}
const asksFor = (said, file) => said.toLowerCase().includes(path.basename(file).toLowerCase()) && /\b(?:replace|overwrite|vervang|overschrijf)/i.test(said)
  && !/\b(?:do not|don['’]?t|never|without|not|niet)\s+(?:\w+\s+)?(?:replac|overwrit|vervang|overschrijf)/i.test(said);

export const Undo = async ({ client, directory }) => {
  const waiting = new Map(); // a step that is running -> what to note after it
  const own = new Set(); // pictures that the AI itself made since Lufas started: it may make those again
  const renamed = new Map(); // a step that is running -> which names were changed
  const messagesOf = async chat => (await client.session.messages({ path: { id: chat }, query: { directory } })).data;
  const saidLast = messages => messages.filter(m => m.info.role === 'user').map(m => m.parts.filter(p => p.type === 'text' && !p.synthetic).map(p => p.text).join('\n')).filter(Boolean).at(-1) || '';

  async function keepPhotos(tool, chat, callID, args) {
    if (tool === 'browser_take_screenshot' && typeof args?.filename === 'string' && args.filename) {
      const file = path.resolve(directory, args.filename), messages = await messagesOf(chat);
      if (messages.findLast(m => m.info.role === 'user')?.info.agent === 'photos') { delete args.filename; return; } // it only has to look
      if (!fs.existsSync(file)) own.add(same(file));
      else if (!own.has(same(file)) && !asksFor(saidLast(messages), file)) {
        args.filename = path.join(path.dirname(args.filename), path.basename(freeName(file, f => fs.existsSync(f)))).replace(/\\/g, '/');
        own.add(same(path.resolve(directory, args.filename)));
        renamed.set(callID, [`${path.basename(file)} -> ${path.basename(args.filename)}`]);
      }
    }
    if (tool !== 'files_download' || !args) return;
    let list = args.files;
    if (typeof list === 'string') { try { list = JSON.parse(list); } catch { return; } }
    if (!Array.isArray(list)) return;
    const there = list.filter(f => path.isAbsolute(String(f?.file || '')) && PICTURE.test(f.file) && fs.existsSync(f.file) && !own.has(same(f.file)));
    const said = there.length ? saidLast(await messagesOf(chat)) : '', names = [], used = new Set(list.map(f => f?.file).filter(Boolean).map(same));
    for (const item of there) {
      if (asksFor(said, item.file)) continue;
      const other = freeName(item.file, f => fs.existsSync(f) || used.has(same(f))).replace(/\\/g, '/');
      names.push(`${path.basename(item.file)} -> ${other}`);
      item.file = other;
      used.add(same(other));
    }
    for (const item of list) if (path.isAbsolute(String(item?.file || '')) && PICTURE.test(item.file) && !fs.existsSync(item.file)) own.add(same(item.file));
    if (names.length) { args.files = list; renamed.set(callID, names); }
  }
  return {
    'tool.execute.before': async ({ tool, sessionID, callID }, { args }) => {
      if (tool === 'bash' && PICTURE_DOWNLOAD.test(String(args?.command || '')) && !/api\.php|[?&]format=json|\/\/(?:localhost|127\.0\.0\.1)\b/i.test(String(args?.command || ''))) {
        throw new Error('Lufas refused this step: download pictures with files_download, all of them in one call. It checks that each file really is a picture, fixes Wikimedia addresses and lets the user undo it. Use the address of the image file itself.');
      }
      try { await keepPhotos(tool, sessionID, callID, args); } catch {}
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
    'tool.execute.after': async ({ callID }, output) => {
      const names = renamed.get(callID);
      if (names) {
        renamed.delete(callID);
        const note = `Lufas kept the photo that was already there and saved the new one under another name. Use the new name in the page: ${names.join(' , ')}`;
        if (Array.isArray(output?.content)) output.content.push({ type: 'text', text: note });
        else if (typeof output?.output === 'string') output.output += `\n\n${note}`;
      }
      const step = waiting.get(callID);
      if (!step) return;
      waiting.delete(callID);
      try { store.done(step.chat, step.turn, step.files); } catch {}
    },
  };
};
