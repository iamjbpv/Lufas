// A small AI often says that something works before it has looked. When it ends its turn after it changed a page,
// and it did not look at it since, this sends it back once to check. At most once for each message of the user.
const MARK = 'Lufas check:';
const PAGE_TOOLS = ['artifact_create', 'artifact_update', 'artifact_board'];
const PAGE_FILE = /\.(?:html?|css|jsx|tsx|vue|svelte)$/i, CODE_FILE = /\.(?:m?js|cjs|ts|py|ps1|cs|java|go|rs|php|rb)$/i;
const LOOKS = /^browser_(?:navigate|take_screenshot|snapshot|click|evaluate|run_code_unsafe|tabs)$/;
// The user wants to test it alone, or asked to leave it closed.
const NO_TEST = /\b(?:do ?n[o']?t|no need to|without|stop|never)\s+(?:(?:run|do|any|the|more)\s+)*(?:test|check|open|screenshot|verif)|\btest (?:it )?my ?self/i;

// What is still unchecked in this turn: 'page', 'code', 'errors' or ''.
function unchecked(messages) {
  let open = '', name = '';
  const places = new Map(); // the addresses of the changed pages, as the artifact tools gave them
  for (const { info, parts } of messages) {
    if (info.role !== 'assistant') continue;
    for (const { type, tool, state } of parts) {
      if (type !== 'tool') continue;
      if (tool === 'artifact_make_3d' || tool === 'question') return { open: '' }; // the AI has to stop here
      const done = state?.status === 'completed', file = String(state?.input?.filePath || '');
      if (done && PAGE_TOOLS.includes(tool)) {
        const given = [...String(state.output || '').matchAll(/(http:\/\/127\.0\.0\.1:\d+\/page\/([a-z0-9-]+)\/)(\d+)((?:\/[a-z0-9-]+)?)(?=[\s,.]|$)/g)];
        if (!given.length) continue; // only a title, a note or an empty screen of a board: there is nothing to open
        open = 'page'; name = state.input?.title || state.input?.id || 'the artifact';
        for (const [, front, id, version, frame] of given) places.set(id + frame, { id, front, version, frame });
        for (const place of places.values()) if (place.id === given[0][2]) place.version = given[0][3]; // always the newest version
      }
      else if (done && ['write', 'edit'].includes(tool) && PAGE_FILE.test(file)) { open = 'page'; name = file; }
      else if (done && ['write', 'edit'].includes(tool) && CODE_FILE.test(file)) { if (open !== 'page') { open = 'code'; name = file; } }
      else if (LOOKS.test(tool) && open) {
        if (!done) continue;
        // One error is often only the missing small icon of the page.
        const errors = Number(/Console: (\d+) errors?/.exec(state.output || '')?.[1] || 0);
        open = errors > 1 ? 'errors' : open === 'errors' && !/Console:/.test(state.output || '') ? 'errors' : 'looked';
      } else if (done && tool === 'bash' && open === 'code' && !state.metadata?.exit) open = 'looked';
    }
  }
  return { open: open === 'looked' ? '' : open, name, at: [...places.values()].slice(-4).map(p => `${p.front}${p.version}${p.frame}`).join(' , ') };
}

const ASK = {
  page: (name, at) => `you changed ${name}, but you have not looked at it since. Open ${at || 'it'} in the browser tools now, take a screenshot and look at it, click the main buttons and read the console messages.`,
  code: name => `you changed ${name}, but you have not run it since. Run it now, or open the app that uses it, and look at the result.`,
  errors: name => `you looked at ${name}, but the page showed errors. Read them with browser_console_messages and find out if something is broken.`,
};
const THEN = ' Fix what is wrong. Then tell the user in one or two sentences what works, and say plainly what does not work or what you could not check. Do not repeat your earlier answer.';

export const CheckWork = async ({ client, directory }) => ({
  event: async ({ event }) => {
    if (event.type !== 'session.idle') return;
    const id = event.properties.sessionID;
    const read = async () => (await client.session.messages({ path: { id }, query: { directory } })).data;
    try {
      let all = await read();
      const ended = all.at(-1)?.info;
      // Not after Stop, an error or a full memory. A summary at the end means that summary-loop.js paused the AI.
      if (ended?.role !== 'assistant' || ended.error || ended.summary || ended.finish !== 'stop' || ['planner', 'chat'].includes(ended.agent)) return;
      const own = m => m.info.role === 'user' && m.parts.some(p => p.type === 'text' && !p.synthetic && p.text.trim());
      const turn = all.slice(all.findLastIndex(own));
      if (turn.some(m => m.parts.some(p => p.type === 'text' && p.synthetic && p.text.startsWith(MARK)))) return;
      if (all.filter(own).slice(-8).some(m => m.parts.some(p => p.type === 'text' && !p.synthetic && NO_TEST.test(p.text)))) return;
      const { open, name, at } = unchecked(turn);
      if (!open) return;
      // tool-text.js or the user may have sent something at the same moment. Then this is not needed now.
      await new Promise(done => setTimeout(done, 600));
      all = await read();
      const { data: status } = await client.session.status({ query: { directory } });
      if (all.at(-1)?.info.id !== ended.id || (status?.[id] && status[id].type !== 'idle')) return;
      const last = all.map(m => m.info).filter(m => m.role === 'user').pop();
      await client.session.promptAsync({ path: { id }, query: { directory }, body: {
        model: last.model, agent: last.agent,
        parts: [{ type: 'text', synthetic: true, text: `${MARK} ${ASK[open](name, at)}${THEN}` }],
      } });
    } catch {} // the chat stays finished, as before
  },
});
