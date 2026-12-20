// The AI's tools for Windows apps, offered to opencode over MCP (JSON messages, one per line), like file-tools.js.
// They only pass each step on to Lufas (use-apps.js), which asks the user and decides. The plugin use-apps.js adds which
// chat it is. Only Node built-ins. Nothing but MCP messages may be written to stdout.
'use strict';
const readline = require('readline');

const PAGE = process.env.TINKERDECK_PAGE || 'http://127.0.0.1:5161';
const app = { type: 'string', enum: ['notepad'], description: 'Which app' };
const TOOLS = [
  { name: 'open', action: 'open', description: 'Open a Windows app of the user and read its window. Only Notepad. Use it when the user asks for something in Notepad, or wants to see you write there. It comes in front, so the user can watch. For other work with files, use your file tools. '
    + 'The answer lists each button, menu and text field with a number. The user is asked first. Never use a command instead.',
    inputSchema: { type: 'object', properties: { app }, required: ['app'] } },
  { name: 'read', action: 'read', description: 'Read the window of an app again, with new numbers.', inputSchema: { type: 'object', properties: { app }, required: ['app'] } },
  { name: 'click', action: 'press', description: 'Press buttons, menus or tabs in the window by their number. Several only when they stay in sight. After a menu, read its answer first. The answer is the window after it.',
    inputSchema: { type: 'object', properties: { app, parts: { type: 'array', items: { type: 'number' }, description: 'The numbers, in order' } }, required: ['app', 'parts'] } },
  { name: 'type', action: 'type', description: 'Write text in a text field of the window. The user sees it being written. The text replaces what is in the field, or comes below it with add. Write a long text in parts, one chapter in each call, with add from the second one on. Never passwords, card numbers or other private data.',
    inputSchema: { type: 'object', properties: { app, part: { type: 'number', description: 'The number of the text field' }, text: { type: 'string' }, add: { type: 'boolean', description: 'Keep the text that is there and write below it' } }, required: ['app', 'part', 'text'] } },
  { name: 'save', action: 'save', description: 'Save the text of your Notepad tab as a file. Lufas writes the file, so do not use the menus of Notepad for it. The user is asked before an old file is replaced.',
    inputSchema: { type: 'object', properties: { app, file: { type: 'string', description: 'Full path, such as C:/Users/Name/Documents/list.txt' } }, required: ['app', 'file'] } },
];

const gone = new Set(); // steps that opencode does not wait for any more
async function post(body) {
  const res = await fetch(`${PAGE}/api/use-apps/step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) })
    .catch(() => { throw new Error('Lufas cannot be reached, so the app was not used.'); });
  return res.json();
}
async function use({ action }, input, id) {
  let { parts } = input;
  if (typeof parts === 'string') { try { parts = JSON.parse(parts); } catch {} } // small models sometimes send the list as text
  let from;
  try { from = JSON.parse(input.lufas); } catch { throw new Error('Lufas does not know which chat this is, so the app was not used. Tell the user to restart Lufas.'); }
  let reply = await post({ ...from, action, app: input.app, refs: [parts].flat(), ref: input.part, text: String(input.text ?? ''), add: input.add === true || input.add === 'true', file: String(input.file ?? '') });
  while (reply.wait && !gone.has(id)) reply = await post({ wait: reply.wait });
  gone.delete(id);
  if (reply.error || !reply.text) throw new Error(reply.error || 'The step was stopped.');
  return reply.text;
}

async function handle({ id, method, params = {} }) {
  if (method === 'initialize') return { protocolVersion: params.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'lufas-apps', version: '1.0.0' } };
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: TOOLS.map(({ action, ...tool }) => tool) };
  if (method === 'tools/call') {
    try {
      const tool = TOOLS.find(t => t.name === params.name);
      if (!tool) throw new Error(`Unknown tool: ${params.name}`);
      return { content: [{ type: 'text', text: await use(tool, params.arguments || {}, id) }] };
    } catch (error) { return { isError: true, content: [{ type: 'text', text: error.message }] }; }
  }
  return null;
}

if (require.main === module) {
  readline.createInterface({ input: process.stdin }).on('line', async line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method === 'notifications/cancelled') gone.add(message.params?.requestId);
    if (message.id === undefined || !message.method) return; // a notification needs no answer
    const result = await handle(message);
    const reply = result ? { result } : { error: { code: -32601, message: `Unknown method: ${message.method}` } };
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, ...reply })}\n`);
  });
}
