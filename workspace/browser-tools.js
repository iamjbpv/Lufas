// The AI's browser tools, with normal names. opencode puts "browser_" in front of every tool of this
// server, and Playwright already does too, so the AI got browser_browser_tabs. It sometimes wrote
// browser_tabs instead, and then nothing ran. This takes one of the two away.
const path = require('path');
const { spawn } = require('child_process');
const readline = require('readline');

const PLAYWRIGHT = path.join(__dirname, '..', 'browser-tool', 'node_modules', '@playwright', 'mcp', 'cli.js');
const FRONT = 'browser_';
const child = spawn(process.execPath, [PLAYWRIGHT, ...process.argv.slice(2)], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
const real = new Set(); // the names Playwright uses

// Messages are one JSON object on each line. Lines that need no change are passed on as they are.
function change(line, edit) {
  try {
    const message = JSON.parse(line);
    return edit(message) ? JSON.stringify(message) : line;
  } catch { return line; }
}

readline.createInterface({ input: child.stdout }).on('line', line => {
  process.stdout.write(`${change(line, ({ result }) => {
    if (!Array.isArray(result?.tools)) return false;
    for (const tool of result.tools) {
      real.add(tool.name);
      if (tool.name.startsWith(FRONT)) tool.name = tool.name.slice(FRONT.length);
    }
    return true;
  })}\n`);
});

readline.createInterface({ input: process.stdin }).on('line', line => {
  child.stdin.write(`${change(line, ({ method, params }) => {
    if (method !== 'tools/call' || real.has(params?.name) || !real.has(FRONT + params?.name)) return false;
    params.name = FRONT + params.name;
    return true;
  })}\n`);
}).on('close', () => child.stdin.end());

child.stdin.on('error', () => {});
child.on('error', () => process.exit(1));
child.on('exit', code => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { child.kill(); process.exit(); });
