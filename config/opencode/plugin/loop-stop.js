// A small AI often tries the same failing step again with a small change. opencode only notices steps that are
// exactly the same. This counts steps that are alike: the third failure comes with advice, then with an order to
// stop, and after that the step is refused. If the AI still goes on, its turn is ended and Lufas helps it: it gets a
// new start with what failed, the first sign of trouble and the words of the user. If it gets stuck again, it may only
// tell the user in words what works and what does not. The user never has to find out what to type.
// A step that works but gives exactly the same answer each time is also a loop: advice from 3, refused from 6.
// Looking at the page again and again after a change, without changing anything, is a loop too, even when every answer
// is a little different. In real chats, good checks took up to about 20 steps in a row, and stuck ones 68 and 100.
// Reading counts too: files, and commands that only read, such as fetching the page again to look at one piece. One
// chat ran such a command 140 times after its memory was summarized, each time a little different.
// Almost the same reading command on the same page or file is a loop even when nothing was changed yet: the same chat did
// it 40 times more before its first change. Advice at 10 and 18, refused after 25.
// The same key or click again and again with the same answer is a loop as well: one chat pressed Escape 50 times. Advice
// at 5, refused after 8, until the AI looks at the page or does something else.
// The counting starts again when the user writes something, or when the tester says that a problem is still there.
const ADVICE = 3, STOP = 5, REFUSE = 7, SAME = 6, END = 3; // END: refused steps before the chat is stopped
const LOOK_ADVICE = [20, 30], LOOK_STOP = 40, LOOK_REFUSE = 50; // steps that only look or read, in a row after a change
const AGAIN_ADVICE = [10, 18], AGAIN_REFUSE = 25; // almost the same reading command, since the last change
const AGAIN = 'commands that read the same thing';
const ROW_ADVICE = 5, ROW_REFUSE = 8, IN_A_ROW = 'times in a row'; // the same key press or click
const REFUSED = 'Lufas refused this step', TOO_MANY = 'checks in a row without a change';
const HELP = 'Lufas help:', REPORT = 'Lufas report:', TESTED = 'Lufas tester:'; // chat.js and helpers.js know these too
const begins = (message, mark) => message.info.role === 'user' && message.parts.some(p => p.type === 'text' && p.synthetic && p.text.startsWith(mark));
const ownText = ({ info, parts }) => info.role !== 'user' ? '' : parts.filter(p => p.type === 'text' && !p.synthetic).map(p => p.text).join('\n').trim();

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

// A command that only reads: it fetches, shows or searches, and saves, starts or stops nothing.
const READS_ONLY = /\b(?:Invoke-WebRequest|iwr|Invoke-RestMethod|irm|curl(?:\.exe)?|wget|Get-Content|gc|cat|type|head|tail|Select-String|sls|findstr|grep|Get-ChildItem|gci|ls|dir|Get-Item|Test-Path|Measure-Object|Format-Hex)\b/i;
const WRITES = /-OutFile|\s-o\s|\s>{1,2}\s*[^\s&$]|\b(?:Set-Content|Add-Content|Out-File|New-Item|Remove-Item|Move-Item|Copy-Item|Rename-Item|Expand-Archive|Start-Process|Stop-Process|Stop-Service|npm|npx|pnpm|yarn|git|pip|mkdir|rm|del|mv|cp|node|python|py|bun|deno)\b/i;
const onlyReads = (tool, input = {}) => tool.startsWith('browser_') || ['read', 'grep', 'glob', 'list', 'artifact_read'].includes(tool)
  || (tool === 'bash' && READS_ONLY.test(String(input.command || '')) && !WRITES.test(String(input.command || '')));

// What a command reads: the first address or file in it. Two commands are the same work when that is the same and most
// of their words are too. Reading 30 different files or websites is not a loop.
function reading(tool, input = {}) {
  const command = String(input.command || '');
  if (tool !== 'bash' || !onlyReads(tool, input)) return null;
  const target = /https?:\/\/[^\s"'`|;)]+|(?:[a-z]:|\.{1,2}|\$env:\w+)?[\\/]?[\w.$-]+(?:[\\/][\w.$-]+)+|[\w-]+\.[a-z]\w{1,4}\b/i.exec(command)?.[0] || '';
  return { target: target.toLowerCase().replace(/\\/g, '/'), words: look(tool, input).words };
}
const alikeIn = (list, now) => list.filter(one => one.target === now.target && overlap(one.words, now.words) >= (now.target ? 0.5 : 0.8)).length;

// A step that does something in the browser, such as a key or a click. Looking has rules of its own.
const acts = tool => tool.startsWith('browser_') && !READS.includes(tool) && tool !== 'browser_take_screenshot';
const keyOf = (tool, input) => `${tool}${JSON.stringify(input, Object.keys(input || {}).sort())}`;

// Goes through the chat and gives each failure its number. Returns the failures, and how often each answer was the same.
function count(messages, note) {
  let fails = [], reads = new Map(), looks = { on: false, n: 0, refused: 0 }, again = { list: [], refused: 0 }, row = { key: '', n: 0, refused: 0 };
  for (const { info, parts } of messages) {
    if (info.role === 'user') {
      // Only after a change: an AI that looks something up on websites may take as many steps as it needs.
      if (ownText({ info, parts }) || begins({ info, parts }, HELP) || begins({ info, parts }, TESTED)) { fails = []; reads = new Map(); looks = { on: !ownText({ info, parts }), n: 0, refused: 0 }; again = { list: [], refused: 0 }; row = { key: '', n: 0, refused: 0 }; }
      continue;
    }
    for (const part of parts) {
      if (part.type !== 'tool' || !['completed', 'error'].includes(part.state?.status)) continue;
      const { state, tool } = part;
      if (/aborted/i.test(state.error || '')) continue; // the user pressed Stop
      if (String(state.error).includes(TOO_MANY)) { looks.refused++; continue; }
      if (String(state.error).includes(AGAIN)) { again.refused++; continue; }
      if (String(state.error).includes(IN_A_ROW)) { row.refused++; continue; }
      if (acts(tool) && state.status === 'completed') {
        const key = keyOf(tool, state.input), output = String(state.output).replace(/\d{4}-\d\d-\d\dT[\w.-]+/g, ''); // names of saved files hold the time
        row = { key, output, n: row.key === key && row.output === output ? row.n + 1 : 1, refused: 0 };
        if (row.n === ROW_ADVICE) note(part, `\n\n[Lufas: you did exactly this ${row.n} ${IN_A_ROW}, with the same result. Doing it again changes nothing. Look at the page, or go on with the next thing.]`);
      } else row = { key: '', n: 0, refused: 0 };
      const now = state.status === 'completed' && reading(tool, state.input);
      if (state.status === 'completed' && CHANGES.includes(tool)) again = { list: [], refused: 0 };
      else if (now) {
        again.list.push(now);
        const n = alikeIn(again.list, now);
        if (AGAIN_ADVICE.includes(n)) note(part, `\n\n[Lufas: these are ${n} ${AGAIN}, each a little different. What you look for is probably not there. Use what you know now and make the change, or find it in another way. Read an artifact with artifact_read, and a file with read or grep. If you cannot find it, tell the user.]`);
      }
      if (state.status === 'completed' && (CHANGES.includes(tool) || tool === 'artifact_step')) looks = { on: true, n: 0, refused: 0 };
      else if (looks.on && onlyReads(tool, state.input)) {
        looks.n++;
        if (LOOK_ADVICE.includes(looks.n)) note(part, `\n\n[Lufas: these are ${looks.n} ${TOO_MANY}. If you know what is wrong, fix it now. If everything works, stop checking and answer the user.]`);
        if (looks.n === LOOK_STOP) note(part, `\n\n[Lufas: these are ${looks.n} ${TOO_MANY}. Stop checking. Make the fix now, or answer the user: what works, what does not, and what you could not check.]`);
      }
      if (!failed(part)) {
        const step = look(tool, state.input);
        // It works now, so failures like it no longer count. One click that works says that clicking works.
        fails = fails.filter(f => !(sameWork(f.step, step) || (tool.startsWith('browser_') && f.step.tool === tool)));
        if (CHANGES.includes(tool)) for (const read of reads.values()) { read.n = 0; read.refused = 0; read.changes++; } // now the same step can give another answer
        if (!READS.includes(tool)) continue;
        const key = keyOf(tool, state.input), before = reads.get(key);
        const same = before?.output === state.output, n = same ? before.n + 1 : 1, changes = same ? before.changes : 0;
        reads.set(key, { output: state.output, n, changes, refused: 0 });
        if (n === 1 && changes >= 2 && /^(?:bash|browser_)/.test(tool)) note(part, `\n\n[Lufas: you made ${changes} changes and this answer is still exactly the same. So your changes do not reach it. Perhaps an old copy of the program is still running, or the problem is in another place. Find that out first.]`);
        if (n >= ADVICE) note(part, `\n\n[Lufas: you got exactly this answer ${n} times. Nothing has changed. Do not read it again: use it, or try something else.]`);
        continue;
      }
      const step = look(tool, state.input, state.error || state.output);
      const refused = String(state.error).includes(REFUSED);
      const known = refused && reads.get(keyOf(tool, state.input));
      if (known) { known.refused++; continue; }
      const n = fails.filter(f => alike(f.step, step)).length + 1;
      fails.push({ step, refused, error: state.error || state.output });
      if (n >= ADVICE && !refused) note(part, advice(tool, n));
    }
  }
  return { fails, reads, looks, again, row };
}

const short = (value, size) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > size ? `${text.slice(0, size)}…` : text; };
const toolParts = messages => messages.flatMap(m => m.info.role === 'assistant' ? m.parts.filter(p => p.type === 'tool') : []);

// The first errors after the last change of a page. A stuck AI is often far away from the real cause by then.
function firstSign(steps) {
  const last = steps.findLastIndex(p => /^artifact_(?:create|update|board)$/.test(p.tool) && p.state.status === 'completed');
  for (const { state } of steps.slice(last + 1)) {
    const errors = [...new Set(String(state.output || '').match(/\[ERROR\][^\n]*/g) || [])];
    if (errors.length) return errors.slice(0, 3).map(line => short(line, 220)).join('\n');
  }
  return '';
}

// What the AI gets for its new start.
function helpText(messages, stuck) {
  const from = messages.findLastIndex(m => ownText(m)), steps = toolParts(messages.slice(from + 1));
  const done = steps.filter(p => CHANGES.includes(p.tool) && p.state.status === 'completed');
  const changed = [...new Set(done.map(({ tool, state }) => state.input.filePath || /Artifact id: (\S+)/.exec(state.output || '')?.[1] && `artifact ${/Artifact id: (\S+)/.exec(state.output)[1]}` || tool))];
  const sign = firstSign(steps);
  return `${HELP} you were going round in circles, so Lufas ended that attempt. Start again with a clear head.\n\n`
    + `This step did not help, and repeating it will not either:\n${stuck.tool} ${short(JSON.stringify(stuck.input), 400)}\nIt gave: ${short(stuck.answer, 400) || '(nothing)'}\n\n`
    + (sign ? `The trouble began earlier. After your last change of the page, these errors showed first:\n${sign}\n\n` : '')
    + (changed.length ? `What you changed so far: ${changed.slice(-8).join(', ')}\n\n` : '')
    + `The user asked for this:\n"""\n${(from < 0 ? '' : ownText(messages[from])).slice(0, 3000)}\n"""\n\n`
    + 'Do this now:\n'
    + '1. Look at what is really there: read the artifact or file as it is now, and list the files it uses.\n'
    + '2. Find the first thing that went wrong, not the last error. If you made something extra to get around it, such as a server or a test script, leave it and go back to the simple way.\n'
    + '3. Fix that cause in a different way than before. A page in Artifacts needs no server: write the full path of each file or folder on this PC.\n'
    + '4. Go through the words of the user point by point, do what is still missing, and check each point in the browser tools.\n'
    + 'Then tell the user in a few sentences what works now, and say plainly what does not.';
}
// Small AIs like to end with "everything is done", so they get the facts.
function reportText(messages) {
  const done = toolParts(messages.slice(messages.findLastIndex(m => ownText(m)) + 1)).filter(p => p.state.status === 'completed' && (CHANGES.includes(p.tool) || p.tool === 'files_download'));
  return `${REPORT_TEXT}\n${done.length ? `Since the user wrote, ${done.length} of your changes were saved.` : 'The facts: since the user wrote, you saved no change with your tools. Do not say that something is done, replaced or correct now. Say that it is not done.'}`;
}
const REPORT_TEXT = `${REPORT} you got stuck again, so this attempt ends here. Do not use any tools now. Answer the user in plain words, without code: `
  + 'which points of their request are done, which are not, what the real cause seems to be, and the one thing you suggest to do next. Say only what you have really seen.';

// After a new start, the repeated steps of the old attempt are left out. A small AI copies what it sees most.
function leaveOutRepeats(messages) {
  const help = messages.findLastIndex(m => begins(m, HELP));
  if (help < 0) return;
  const seen = new Set();
  for (const message of messages.slice(messages.slice(0, help).findLastIndex(m => ownText(m)) + 1, help)) {
    if (message.info.role !== 'assistant') continue;
    message.parts = message.parts.filter(part => {
      if (part.type !== 'tool') return true;
      const { state, tool } = part, key = `${keyOf(tool, state.input)}${state.output || state.error}`;
      if (String(state.error).includes(REFUSED) || /aborted/i.test(state.error || '') || seen.has(key)) return false;
      return seen.add(key);
    });
  }
}

const helping = new Set(); // chats that get help at this moment

export const LoopStop = async ({ client, directory }) => ({
  'experimental.chat.messages.transform': async (input, output) => {
    leaveOutRepeats(output.messages);
    count(output.messages, ({ state }, text) => {
      const at = state.status === 'error' ? 'error' : 'output';
      if (typeof state[at] === 'string') state[at] += text;
    });
  },
  'tool.execute.before': async ({ tool, sessionID }, { args }) => {
    const chat = { path: { id: sessionID }, query: { directory } };
    let data = [], fails = [], reads = new Map(), looks = { n: 0 }, again = { list: [], refused: 0 }, row = { key: '' };
    try {
      ({ data } = await client.session.messages(chat));
      ({ fails, reads, looks, again, row } = count(data, () => {}));
    } catch { return; } // when it cannot tell, the step runs as usual
    const asked = data.findLastIndex(m => m.info.role === 'user');

    // Ends this attempt. The first time the AI gets a new start, the second time it may only report.
    const end = async answer => {
      if (helping.has(sessionID)) return;
      helping.add(sessionID);
      try {
        const turn = data.slice(Math.max(0, data.findLastIndex(m => ownText(m))));
        const text = turn.some(m => begins(m, REPORT)) ? '' : turn.some(m => begins(m, HELP)) ? reportText(data) : helpText(data, { tool, input: args, answer });
        await new Promise(done => setTimeout(done, 300));
        await client.session.abort(chat);
        for (let i = 0; text && i < 40; i++) {
          await new Promise(done => setTimeout(done, 250));
          const { data: status } = await client.session.status({ query: { directory } });
          if (status?.[sessionID] && status[sessionID].type !== 'idle') continue;
          const last = (await client.session.messages(chat)).data.map(m => m.info).filter(m => m.role === 'user').pop();
          if (last.id !== data[asked].info.id) return; // the user wrote something in the meantime
          await client.session.promptAsync({ ...chat, body: { model: last.model, agent: last.agent, parts: [{ type: 'text', synthetic: true, text }] } });
          return;
        }
      } catch {} finally { helping.delete(sessionID); } // the chat stays stopped, and the page says why
    };

    if (asked >= 0 && begins(data[asked], REPORT)) {
      if (toolParts(data.slice(asked)).filter(p => String(p.state.error).includes(REFUSED)).length >= END - 1) end();
      throw new Error(`${REFUSED}, because this attempt has ended. Answer the user in words now, without tools.`);
    }
    if (acts(tool) && row.n >= ROW_REFUSE && row.key === keyOf(tool, args)) {
      if (row.refused >= END - 1) end(row.output);
      throw new Error(`${REFUSED}, because you already did exactly this ${row.n} ${IN_A_ROW}, with the same result. Take a browser_snapshot to see how the page is now, go on with the next thing, or answer the user in plain words.`);
    }
    if (onlyReads(tool, args) && looks.n >= LOOK_REFUSE) {
      if (looks.refused >= END - 1) end(`${looks.n} ${TOO_MANY}`);
      throw new Error(`${REFUSED}, because you made ${looks.n} ${TOO_MANY}. Fix what you found, or answer the user now in plain words: what works, what does not, and what you could not check.`);
    }
    const now = reading(tool, args), alikes = now ? alikeIn(again.list, now) : 0;
    if (alikes >= AGAIN_REFUSE) {
      if (again.refused >= END - 1) end(`${alikes} ${AGAIN}, and no change`);
      throw new Error(`${REFUSED}, because you already ran ${alikes} ${AGAIN}. Do not look there again. Read an artifact with artifact_read, and a file with read or grep. Then make the change, or tell the user in plain words what you could not find.`);
    }
    const before = reads.get(keyOf(tool, args));
    if (before?.n >= SAME - 1) {
      if (before.refused >= END - 1) end(before.output);
      throw new Error(`${REFUSED}, because it gave exactly the same answer ${before.n} times. You already have that answer. Use it to fix the problem, or end your turn and tell the user in plain words what does not work.`);
    }
    const step = look(tool, args);
    // Only steps that do the same work. Another command that may give the same error can still run.
    const same = fails.filter(f => sameWork(f.step, step));
    if (same.length < REFUSE - 1) return;
    if (same.filter(f => f.refused).length >= END - 1) end(same.findLast(f => !f.refused)?.error);
    throw new Error(`${REFUSED}, because steps like it failed ${same.filter(f => !f.refused).length} times. Look for the cause in another place, or end your turn and tell the user in plain words what does not work, what you tried, and what they can choose.`);
  },
});
