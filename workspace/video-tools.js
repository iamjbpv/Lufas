// The tool with which the helper "video" looks at a video, offered to opencode over MCP (JSON messages, one per line).
// The work is done by the page server: see video.js. Nothing but MCP messages may be written to stdout.
'use strict';
const readline = require('readline');

const PAGE = process.env.TINKERDECK_PAGE || 'http://127.0.0.1:5161';
const TOOL = {
  name: 'look',
  description: 'Watch a video file on this PC. Gives pictures from the whole video with the time in the corner of each, and what is said and heard, with times. '
    + 'Leave out from and to for the whole video. Give them to look at a short part again. The pictures of a part of up to 10 seconds are larger, so small text can be read.',
  inputSchema: {
    type: 'object',
    properties: {
      file: { type: 'string', description: 'The full path of the video, copied exactly' },
      from: { type: 'string', description: 'Only for a part: where it starts, such as 1:05' },
      to: { type: 'string', description: 'Only for a part: where it ends, such as 1:12.5' },
    },
    required: ['file'],
  },
};

const running = new Map(); // a step that is running -> how to stop it
async function look({ file, from, to }, id) {
  const stop = new AbortController();
  running.set(id, stop);
  try {
    const res = await fetch(`${PAGE}/api/video/look`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file, from, to }), signal: stop.signal })
      .catch(() => { throw new Error(stop.signal.aborted ? 'Stopped.' : 'Lufas cannot be reached, so the video was not watched. Tell the user to restart Lufas.'); });
    const data = await res.json();
    if (!res.ok) throw new Error(`The video was not watched. ${data.error || ''}`);
    return [{ type: 'text', text: data.text }, ...data.sheets.map(sheet => ({ type: 'image', mimeType: 'image/jpeg', data: sheet }))];
  } finally { running.delete(id); }
}

async function handle({ id, method, params = {} }) {
  if (method === 'initialize') return { protocolVersion: params.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'lufas-video', version: '1.0.0' } };
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: [TOOL] };
  if (method === 'tools/call') {
    try {
      if (params.name !== TOOL.name) throw new Error(`Unknown tool: ${params.name}`);
      return { content: await look(params.arguments || {}, id) };
    } catch (error) { return { isError: true, content: [{ type: 'text', text: error.message }] }; }
  }
  return null;
}

readline.createInterface({ input: process.stdin }).on('line', async line => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.method === 'notifications/cancelled') running.get(message.params?.requestId)?.abort();
  if (message.id === undefined || !message.method) return; // a notification needs no answer
  const result = await handle(message);
  const reply = result ? { result } : { error: { code: -32601, message: `Unknown method: ${message.method}` } };
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, ...reply })}\n`);
});
