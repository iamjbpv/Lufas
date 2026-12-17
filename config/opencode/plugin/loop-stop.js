// A small AI often tries the same failing step again with a small change. opencode only notices steps that are
// exactly the same. This counts steps that are alike: the third failure comes with advice, then with an order to
// stop, and after that the step is refused. If the AI still goes on, the chat is stopped. The page tells the user.
// A step that works but gives exactly the same answer each time is also a loop: advice from 3, refused from 6.
// The counting starts again when the user writes something.
const ADVICE = 3, STOP = 5, REFUSE = 7, SAME = 6, END = 3; // END: refused steps before the chat is stopped
const REFUSED = 'Lufas refused this step';

const READS = ['read', 'grep', 'glob', 'list', 'bash', 'artifact_read', 'browser_snapshot', 'browser_find', 'browser_evaluate', 'browser_console_messages'];
const CHANGES = ['write', 'edit', 'artifact_create', 'artifact_update', 'artifact_board'];
const times = n => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;

// What a step works on, its words, and the kind of error it gave.
function look(tool, input = {}, error = '') {
  const target = input.filePath || input.id && `${input.id}/${input.frame || ''}` || '';
  const words = new Set(JSON.stringify(input).slice(0, 4000).toLowerCase().match(/[a-z_]{3,}/g) || []);
  const kind = error.replace(/\x1b\[\d*m/g, '').replace(/\[?\bf?\d*e\d+\]?|["'`][^"'`\n]*["'`]|\d+/g, '').replace(/\s+/g, ' ').trim().slice(0, 90);
  return { tool, target: String(target).toLowerCase().replace(/\\/g, '/'), words, kind: kind.length >= 25 ? kind : '' };
}
const overlap = (a, b) => {
  const both = [...a].filter(word => b.has(word)).length;
  return both / (a.size + b.size - both || 1);
};
const sameWork = (a, b) => a.tool === b.tool && (a.target || b.target ? a.target === b.target : overlap(a.words, b.words) >= 0.6);
const alike = (a, b) => sameWork(a, b) || (a.tool === b.tool && a.kind !== '' && a.kind === b.kind);

const failed = ({ tool, state }) => state.status === 'error' || (tool === 'bash' && (Boolean(state.metadata?.exit) || /exceeding timeout/.test(String(state.output).slice(-400))));

const TIPS = {
  bash: ' Long or quoted code breaks on the command line: save it as a script file with the write tool and run that file. Start a server exactly the way your instructions say.',
  edit: ' Read that part of the file again and copy the text exactly, or write the whole file again if it is short.',
  artifact_update: ' Read the artifact again and copy a short, unique piece exactly, or send the whole page with artifact_create.',
  browser_click: ' The numbers of the elements change after each change on the page: take a new browser_snapshot first.',
};
const advice = (tool, n) => n >= STOP
  ? `\n\n[Lufas: this is the ${times(n)} time that a step like this failed. Stop trying it. Do the job in a really different way, or end your turn and tell the user in plain words what does not work and what they can choose.]`
  : `\n\n[Lufas: this is the ${times(n)} time that a step like this failed. Do not send it again with a small change. First find the real cause: read the whole error and look at the file or page as it is now.${TIPS[tool] || ''}]`;

const keyOf = (tool, input) => `${tool}${JSON.stringify(input, Object.keys(input || {}).sort())}`;

// Goes through the chat and gives each failure its number. Returns the failures, and how often each answer was the same.
function count(messages, note) {
  let fails = [], reads = new Map();
  for (const { info, parts } of messages) {
    if (info.role === 'user') {
      if (parts.some(p => p.type === 'text' && !p.synthetic && p.text.trim())) { fails = []; reads = new Map(); }
      continue;
    }
    for (const part of parts) {
      if (part.type !== 'tool' || !['completed', 'error'].includes(part.state?.status)) continue;
      const { state, tool } = part;
      if (/aborted/i.test(state.error || '')) continue; // the user pressed Stop
      if (!failed(part)) {
        const step = look(tool, state.input);
        // It works now, so failures like it no longer count. One click that works says that clicking works.
        fails = fails.filter(f => !(sameWork(f.step, step) || (tool.startsWith('browser_') && f.step.tool === tool)));
        if (CHANGES.includes(tool)) reads = new Map(); // now the same step can give another answer
        if (!READS.includes(tool)) continue;
        const key = keyOf(tool, state.input), before = reads.get(key);
        const n = before?.output === state.output ? before.n + 1 : 1;
        reads.set(key, { output: state.output, n, refused: 0 });
        if (n >= ADVICE) note(part, `\n\n[Lufas: you got exactly this answer ${n} times. Nothing has changed. Do not read it again: use it, or try something else.]`);
        continue;
      }
      const step = look(tool, state.input, state.error || state.output);
      const refused = String(state.error).includes(REFUSED);
      const known = refused && reads.get(keyOf(tool, state.input));
      if (known) { known.refused++; continue; }
      const n = fails.filter(f => alike(f.step, step)).length + 1;
      fails.push({ step, refused });
      if (n >= ADVICE && !refused) note(part, advice(tool, n));
    }
  }
  return { fails, reads };
}

export const LoopStop = async ({ client, directory }) => ({
  'experimental.chat.messages.transform': async (input, output) => {
    count(output.messages, ({ state }, text) => {
      const at = state.status === 'error' ? 'error' : 'output';
      if (typeof state[at] === 'string') state[at] += text;
    });
  },
  'tool.execute.before': async ({ tool, sessionID }, { args }) => {
    let fails = [], reads = new Map();
    const end = () => setTimeout(() => client.session.abort({ path: { id: sessionID }, query: { directory } }).catch(() => {}), 300);
    try {
      const { data } = await client.session.messages({ path: { id: sessionID }, query: { directory } });
      ({ fails, reads } = count(data, () => {}));
    } catch { return; } // when it cannot tell, the step runs as usual
    const again = reads.get(keyOf(tool, args));
    if (again?.n >= SAME - 1) {
      if (again.refused >= END - 1) end();
      throw new Error(`${REFUSED}, because it gave exactly the same answer ${again.n} times. You already have that answer. Use it to fix the problem, or end your turn and tell the user in plain words what does not work.`);
    }
    const step = look(tool, args);
    // Only steps that do the same work. Another command that may give the same error can still run.
    const same = fails.filter(f => sameWork(f.step, step));
    if (same.length < REFUSE - 1) return;
    if (same.filter(f => f.refused).length >= END - 1) end();
    throw new Error(`${REFUSED}, because steps like it failed ${same.filter(f => !f.refused).length} times. End your turn now. Tell the user in plain words what does not work, what you tried, and what they can choose.`);
  },
});
