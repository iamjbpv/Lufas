// When an artifact does not look right, a small AI sometimes reads the program of Lufas, or changes the saved
// artifact by hand. That breaks the artifact and fills its memory. This refuses it and says what to use instead.
import path from 'path';

const tidy = text => String(text).replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
const home = tidy(process.env.TINKERDECK_HOME || '');
const saved = tidy(process.env.ARTIFACTS_DIR || (home && `${home}/artifacts`));
const local = tidy(process.env.LOCALAPPDATA || '');
// The finished page has every photo inside as code. One AI fetched it 25 times, put a word of its own in place of the
// photos and then tried to change that word in the artifact.
const PAGE = new RegExp(`(?:127\\.0\\.0\\.1|localhost):${process.env.ARTIFACT_PORT || 5162}/(?:page|view|save|photos|print)/([a-z0-9-]+)`, 'i');

export const OwnFiles = async ({ directory }) => {
  // Someone who works on Lufas itself may open its folder as a project.
  const working = home !== '' && `${tidy(directory)}/`.startsWith(`${home}/`);
  const holds = (text, folder) => folder !== '' && new RegExp(`${folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(text);
  return {
    'tool.execute.before': async ({ tool }, { args }) => {
      const fetched = !working && args && PAGE.exec(String((tool === 'bash' && args.command) || (tool === 'webfetch' && args.url) || ''));
      if (fetched && /pdf/i.test(String(args.command || ''))) throw new Error(`Do not make a PDF with commands. Call artifact_pdf with id "${fetched[1]}" now: it saves the page in the Downloads folder of the user.`);
      if (fetched) {
        throw new Error(`Do not fetch an artifact with commands: that gives the finished page, where the text is not what artifact_update needs. Call artifact_read with id "${fetched[1]}" now. Add find with words from the place you need, such as "Day 1". It also shows the file of each photo. To look at the page or its photos, open it in the browser tools.`);
      }
      if (working || !['read', 'write', 'edit', 'grep', 'glob', 'list', 'bash'].includes(tool) || !args) return;
      const place = args.filePath || args.path || args.workdir;
      let text = [place && path.resolve(directory, place), tool === 'bash' && args.command].filter(Boolean).map(tidy).join('\n');
      if (local) text = text.replace(/\$\{?env:localappdata\}?|%localappdata%/g, () => local);
      if (holds(text, saved)) {
        throw new Error('This folder holds the saved artifacts of Lufas. Never read or change it yourself: that breaks them. To see an artifact, use artifact_read. '
          + 'To change it, use artifact_update, or send the whole page again with artifact_create. Give every picture and video as the full path of its own file, and Lufas puts it in.');
      }
      if (holds(text, home)) {
        throw new Error('This is the program of Lufas itself. Reading or changing it does not help with the job, so do not look here. If one of your tools does not work as its description says, tell the user.');
      }
    },
  };
};
