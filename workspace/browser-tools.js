// The AI's browser tools, with normal names. opencode puts "browser_" in front of every tool of this
// server, and Playwright already does too, so the AI got browser_browser_tabs. It sometimes wrote
// browser_tabs instead, and then nothing ran. This takes one of the two away.
//
// Playwright only shows the AI a screenshot when it gives no file name. With a name, the AI got a line of text
// and said that the page looked good without ever seeing it. This adds the picture.
// browser-page.js gives screenshots more time.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const readline = require('readline');

const PLAYWRIGHT = path.join(__dirname, '..', 'browser-tool', 'node_modules', '@playwright', 'mcp', 'cli.js');
const FRONT = 'browser_';
const child = spawn(process.execPath, [PLAYWRIGHT, ...process.argv.slice(2), '--init-page', path.join(__dirname, 'browser-page.js')], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
const real = new Set(); // the names Playwright uses
const named = new Map(); // screenshots with a file name that are being taken: message id -> name
const MAX_SHOT = 3 * 1024 * 1024;

function addPicture(content, name) {
  const file = [name, ...content.flatMap(c => c.type === 'text' ? [...c.text.matchAll(/\]\(([^)\n]+\.(?:png|jpe?g))\)/gi)].map(m => m[1]) : [])]
    .map(f => path.resolve(f)).find(f => fs.existsSync(f));
  if (!file) return;
  if (fs.statSync(file).size > MAX_SHOT) return content.push({ type: 'text', text: 'You have not seen this screenshot: it is too large. Take one without fullPage to look at the page.' });
  const bytes = fs.readFileSync(file);
  content.push({ type: 'image', data: bytes.toString('base64'), mimeType: bytes[0] === 0xff ? 'image/jpeg' : 'image/png' });
}

// Messages are one JSON object on each line. Lines that need no change are passed on as they are.
function change(line, edit) {
  try {
    const message = JSON.parse(line);
    return edit(message) ? JSON.stringify(message) : line;
  } catch { return line; }
}

readline.createInterface({ input: child.stdout }).on('line', line => {
  process.stdout.write(`${change(line, ({ id, result }) => {
    if (named.has(id)) {
      const name = named.get(id);
      named.delete(id);
      if (!Array.isArray(result?.content) || result.isError || result.content.some(c => c.type === 'image')) return false;
      addPicture(result.content, name);
      return true;
    }
    if (!Array.isArray(result?.tools)) return false;
    for (const tool of result.tools) {
      real.add(tool.name);
      if (tool.name.startsWith(FRONT)) tool.name = tool.name.slice(FRONT.length);
    }
    return true;
  })}\n`);
});

readline.createInterface({ input: process.stdin }).on('line', line => {
  child.stdin.write(`${change(line, ({ id, method, params }) => {
    if (method === 'tools/call' && /take_screenshot$/.test(params?.name) && typeof params.arguments?.filename === 'string') named.set(id, params.arguments.filename);
    if (method !== 'tools/call' || real.has(params?.name) || !real.has(FRONT + params?.name)) return false;
    params.name = FRONT + params.name;
    return true;
  })}\n`);
}).on('close', () => child.stdin.end());

child.stdin.on('error', () => {});
child.on('error', () => process.exit(1));
child.on('exit', code => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { child.kill(); process.exit(); });
