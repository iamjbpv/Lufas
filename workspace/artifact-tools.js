// The AI's artifact tools, offered to opencode over MCP (JSON messages, one per line).
// Only Node built-ins. Nothing but MCP messages may be written to stdout.
'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const artifacts = require('./artifacts.js');
const { partIn, sheetFor } = require('./photo-part.js');

const PHOTO = ' For a picture, video or sound, write the full path of its file, such as <img src="C:/folder/photo.jpg"> or <video src="C:/folder/clip.mp4" controls>. Never a short path, and never base64';
const text = description => ({ type: 'string', description });
const TOOLS = [
  {
    name: 'create',
    description: 'Show the user a new self-contained page beside the chat: a chart, document, calculator, small game, diagram or 3D model. '
      + 'Put all CSS and JavaScript inside the HTML. It cannot load anything from the internet, use localStorage or keep data after a reload. '
      + 'For 3D, call guide_3d first.',
    inputSchema: {
      type: 'object',
      properties: { title: text('Short name shown to the user'), html: text(`The complete HTML document.${PHOTO}`) },
      required: ['title', 'html'],
    },
  },
  {
    name: 'board',
    description: 'Make or extend a design board: one canvas with several screens side by side, headings and sticky notes. Use it for app or game screens, layouts and comparing ideas. '
      + 'Items are placed for you in the order given: text before the first frame is the heading, each frame starts a new column, and a note goes under the frame before it. '
      + 'The user can press Play to use the screens like an app: give a button data-go="Home" to open the frame titled Home, or data-go="back" for the screen before. '
      + 'Leave out id to make a board. Give id to add items, to replace an item by its item id, or to remove items.',
    inputSchema: {
      type: 'object',
      properties: {
        id: text('The board id. Leave it out to make a new board'),
        title: text('Short name of the board. Needed for a new board'),
        items: {
          type: 'array',
          description: 'What to add or change, in order',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['frame', 'note', 'text'] },
              id: text('Only to change an item that is already on the board'),
              title: text('Frame: the name above it, such as "Home (phone)"'),
              screen: { type: 'string', enum: ['phone', 'phone-landscape', 'tablet', 'desktop', 'square'], description: 'Frame: its size. phone is 390x844, phone-landscape 844x390, tablet 820x1180, desktop 1280x800, square 800x800' },
              html: text(`Frame: the complete HTML page that fills it.${PHOTO}`),
              text: text('Note or text: the words. Start lines with "- " for a list'),
              color: { type: 'string', enum: ['yellow', 'peach', 'blue', 'green', 'pink', 'gray'], description: 'Note: its color' },
            },
          },
        },
        remove: { type: 'array', items: { type: 'string' }, description: 'Item ids to remove' },
      },
    },
  },
  {
    name: 'plan',
    description: 'Show the user a plan beside the chat: the goal, what is included, what is not, the parts and the steps. Use it when the user asks for a plan. '
      + 'Nothing is built: the user reads it and presses Start building. Give the id to change a plan. Then give only what changes, but always the whole list.',
    inputSchema: {
      type: 'object',
      properties: {
        id: text('Only to change a plan: its artifact id'),
        title: text('Short name of what will be made. Needed for a new plan'),
        goal: text('One sentence: what the user gets. Needed for a new plan'),
        included: { type: 'array', items: { type: 'string' }, description: 'What this version can do, in the words of the user. 3 to 6 short lines' },
        not_included: { type: 'array', items: { type: 'string' }, description: 'What is left out of this version, so nobody is surprised' },
        parts: {
          type: 'array', description: 'The 2 to 4 main parts, in the order that information moves through them',
          items: { type: 'object', properties: { name: text('Such as "Page" or "Saved list"'), note: text('What it does, in a few words') }, required: ['name'] },
        },
        steps: {
          type: 'array', description: 'What to do, in order. 3 to 8 steps that each give something you can check. The last one tests the whole thing. Needed for a new plan',
          items: { type: 'object', properties: { title: text('Short, such as "Save the ticks"'), detail: text('What is made, and how it is checked') }, required: ['title'] },
        },
      },
    },
  },
  {
    name: 'step',
    description: 'Show the progress on a plan while you build it. Mark a step as doing when you start it, and as done only after you tested it.',
    inputSchema: {
      type: 'object',
      properties: {
        id: text('The artifact id of the plan'),
        step: { type: 'integer', description: 'The number of the step, starting at 1' },
        status: { type: 'string', enum: ['doing', 'done', 'todo'] },
        checked: text('Needed for done: how you tested it and what you saw, in one sentence'),
      },
      required: ['id', 'step', 'status'],
    },
  },
  {
    name: 'video',
    description: 'Show the user a video beside the chat, with its scenes to jump to, what is heard in each, and a prompt for an animated version. Use it after the video helper watched the video, with the facts from its report. '
      + 'Never use it for a video that nobody watched. Lufas makes the page: you give no HTML.',
    inputSchema: {
      type: 'object',
      properties: {
        id: text('Only to change one: its artifact id. Then give everything again, with the change'),
        title: text('Short name shown to the user'),
        file: text('The full path of the video, copied exactly'),
        scenes: {
          type: 'array', description: 'Every scene of the report, in order',
          items: {
            type: 'object',
            properties: { from: text('Where it starts, such as 0:02'), to: text('Where it ends, such as 0:05'), text: text('What is seen, in one short sentence'), heard: text('What is heard, with spoken words in quotation marks. Leave it out when nothing is') },
            required: ['from', 'to', 'text'],
          },
        },
        prompt: text('Only when the user wants a prompt or an animated version: the PROMPT of the report, without a style'),
        style: { type: 'string', enum: ['Anime', '3D cartoon', 'Comic book'], description: 'The style the user named. They can change it on the page' },
        not_checked: { type: 'array', items: { type: 'string' }, description: 'Every UNSURE line of the report' },
      },
      required: ['title', 'file', 'scenes'],
    },
  },
  {
    name: 'update',
    description: 'Change part of an existing artifact by replacing pieces of text. Put every change for the request in one call: '
      + 'they are saved together as one new version and shown.',
    inputSchema: {
      type: 'object',
      properties: {
        id: text('The artifact id'),
        frame: text('On a board: the item id of the frame to change'),
        edits: {
          type: 'array',
          minItems: 1,
          description: 'All the replacements, applied in order',
          items: {
            type: 'object',
            properties: {
              old_text: text('Exact text to replace. It must appear only once in the page'),
              new_text: text(`The replacement text.${PHOTO}`),
            },
            required: ['old_text', 'new_text'],
          },
        },
      },
      required: ['id', 'edits'],
    },
  },
  {
    name: 'read',
    description: 'Read the current HTML of an artifact, with any notes the user put beside it. For a board this lists its items and notes: give frame to read the HTML of one frame. Leave out the id to list all artifacts. '
      + 'A long page comes in parts. To go straight to one place, such as one day of a plan, give find with words that are there.',
    inputSchema: { type: 'object', properties: { id: text('The artifact id'), frame: text('On a board: the item id of the frame to read'), find: text('Words to look for, such as "Day 5". Gives the exact HTML around them'),
      from: { type: 'integer', description: 'For a long page: the character to go on from. The part before says which' } } },
  },
  {
    name: 'pdf',
    description: 'Save an artifact page as a PDF file in the Downloads folder of the user. Use it when the user wants a PDF of a page. Do not print it another way.',
    inputSchema: { type: 'object', properties: { id: text('The artifact id'), version: { type: 'integer', description: 'Leave it out for the newest version' } }, required: ['id'] },
  },
  {
    name: 'guide_3d',
    description: 'The rules and helpers for 3D models made with code. Call it once before you write or change any 3D code.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'make_3d',
    description: 'Make a detailed 3D model of one object, animal or person from a picture the user attached, or from a screenshot you took of a photo on the web. The result is a still model without moving parts.',
    inputSchema: {
      type: 'object',
      properties: {
        picture: text('The picture id, given with the attached picture. Leave it out when you use file'),
        file: text('Instead of a picture id: the full path of a .png screenshot you saved in the project folder'),
        title: text('Short name shown to the user'),
        id: text('Only to replace a 3D model made earlier: its artifact id'),
      },
      required: ['title'],
    },
  },
];

// opencode cuts long answers (tool_output in opencode.json). The AI then fetched the page with commands and lost its way.
const PART = 13000, BEFORE = 400, AROUND = 4000, PLACES = 3;
function partOf(html, { find, from }) {
  if (typeof find === 'string' && find.trim()) {
    const all = html.toLowerCase(), words = find.trim().toLowerCase(), at = [];
    for (let i = all.indexOf(words); i >= 0; i = all.indexOf(words, i + words.length)) at.push(i);
    if (!at.length) return `"${find.trim()}" is not in this page. Try fewer or other words, or leave out find to read the page from the start. The page has ${html.length} characters.`;
    const places = [];
    for (const i of at) if (!places.length || i > places.at(-1) + AROUND - BEFORE) places.push(i);
    return places.slice(0, PLACES).map(i => `(Characters ${Math.max(0, i - BEFORE)} to ${Math.min(html.length, i - BEFORE + AROUND)} of ${html.length})\n${html.slice(Math.max(0, i - BEFORE), i - BEFORE + AROUND)}`).join('\n\n')
      + (places.length > PLACES ? `\n\n(${places.length - PLACES} more places have these words. Use longer words to find them, or from.)` : '');
  }
  const start = Math.min(Math.max(0, Math.floor(Number(from)) || 0), html.length);
  if (!start && html.length <= PART) return html;
  const end = start + PART >= html.length ? html.length : Math.max(html.lastIndexOf('>', start + PART) + 1, start + PART / 2);
  return `${html.slice(start, end)}\n\n(${end < html.length ? `Characters ${start} to ${end} of ${html.length}. To go on, use from=${end}. To go straight to one place, use find` : 'End of the page'}.)`;
}

let given = ''; // what the AI sent in this call, for the photo check
const lostNote = html => {
  const lost = artifacts.lostFiles(html), { same, broken } = artifacts.photoProblems(html, given);
  const list = (all, most) => `${all.slice(0, most).join(', ')}${all.length > most ? ` and ${all.length - most} more` : ''}`;
  return (lost.length ? `PROBLEM: these files are not in the folders that this page uses, so they will not show or play: ${list(lost, 12)}. Save them there, or begin them with the full path of the folder they are in, and update the artifact. ` : '')
    + (broken.length ? `PROBLEM: these files have a picture name but are no picture, perhaps an error page was saved instead: ${list(broken, 12)}. Download them again from another address. ` : '')
    + (same.length ? `PROBLEM: the same photo is used under different names: ${list(same.map(names => names.join(' = ')), 8)}. If they should show different things, find another photo for each and check that it shows what its place names. ` : '');
};

// After new or moved photos, a second AI looks at them: see photos.md. The AI that chose them often believes their names.
const FEW_PHOTOS = 3;
const photosIn = html => {
  const tags = /<img\b[^>]*(?:picture:|folder:|data:image)[^>]*>/gi; // a photo that the page's script adds is only a file name
  return new Set([...html.match(tags) || [], ...[...html.replace(tags, '').matchAll(/[^"'`\/\\<>\n]+\.(?:jpe?g|png|webp|gif)(?=["'`])/gi)].map(m => m[0])]);
};
const newPhotos = (html, before) => { const old = photosIn(before || ''); return [...photosIn(html || '')].filter(photo => !old.has(photo)).length; };
const photoNote = (n, sheets) => n < FEW_PHOTOS ? '' : `You added or moved ${n} photos. When all photos are in, have them checked once: call task with subagent_type "photos" and give it only the title and ${sheets.length > 1 ? 'these photo sheets' : 'this photo sheet'}: ${sheets.join(' , ')} . Then replace the ones it calls wrong. `;

// Extra steps, given at the moment they matter.
function advice(a) {
  const html = artifacts.readHtml(a.id, a.version) || '', lost = lostNote(html);
  if (lost || !/\bTHREE\./.test(html)) return lost;
  if (!/\bTHREE\.show\(/.test(html)) return 'PROBLEM: this page makes its own camera, lights or controls. Call artifact_guide_3d, then remove them, call THREE.show(group) instead and update the artifact. ';
  return "For this 3D model, run stage.check() in the browser tools and fix what it reports. Then run stage.view('front'), stage.view('left') and stage.view('top') with a screenshot of each. ";
}

const shown = a => `Version ${a.version} of "${a.title}" is now shown to the user. Before you answer, check it in the browser tools at http://127.0.0.1:5162/page/${a.id}/${a.version} . ${advice(a)}${photoNote(newPhotos(artifacts.readHtml(a.id, a.version), artifacts.readHtml(a.id, a.version - 1)), [`${SHEET}${a.id}/${a.version}`])}Artifact id: ${a.id}`;

const PAGE = 'http://127.0.0.1:5162/page/', SHEET = 'http://127.0.0.1:5162/photos/';
const size = i => `${Math.round(i.w)}x${Math.round(i.h)}`;
function shownBoard(a, items) {
  const frames = items.filter(i => i.type === 'frame');
  const changed = frames.filter(f => {
    const now = artifacts.readFrame(a.id, a.version, f.id);
    return now && now !== artifacts.readFrame(a.id, a.version - 1, f.id);
  });
  const lost = artifacts.boardLinks(a.id);
  const files = frames.map(f => lostNote(artifacts.readFrame(a.id, a.version, f.id) || '')).find(Boolean) || '';
  const added = changed.map(f => ({ f, n: newPhotos(artifacts.readFrame(a.id, a.version, f.id), artifacts.readFrame(a.id, a.version - 1, f.id)) })).filter(x => x.n);
  return `Version ${a.version} of "${a.title}" is now shown to the user. Items on the board:\n${describe(items)}\n`
    + (changed.length ? `Before you answer, open the frames you changed in the browser tools at the frame's size, take a screenshot and fix what is wrong: ${changed.map(f => `${f.title}: ${PAGE}${a.id}/${a.version}/${f.id}`).join(' , ')} . ` : 'No screen has changed, so there is nothing to open in the browser. ')
    + files
    + photoNote(added.reduce((sum, x) => sum + x.n, 0), added.map(x => `${SHEET}${a.id}/${a.version}/${x.f.id}`))
    + (lost.length ? `These buttons open a screen that is not on the board yet: ${lost.map(l => `data-go="${l.to}" in "${l.from}"`).join(', ')}. Add those screens, or change the names. ` : '')
    + `Artifact id: ${a.id}`;
}
const describe = items => items.map(i => {
  const where = `at ${Math.round(i.x)},${Math.round(i.y)} size ${size(i)}`;
  if (i.type === 'frame') return `- frame "${i.title}" (item id ${i.id}) ${where}${i.filled || i.html ? '' : ', still empty'}`;
  if (i.text) return `- ${i.type} (item id ${i.id}) ${where}: ${JSON.stringify(i.text)}`;
  return `- ${i.type} drawn by the user ${where}`;
}).join('\n');

const list = value => {
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch {} }
  return value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
};

// Local models sometimes send the list as text, or a single edit without the list.
function readEdits(input) {
  let edits = input.edits ?? [{ old_text: input.old_text, new_text: input.new_text }];
  if (typeof edits === 'string') {
    const [, only, frame] = /^([\s\S]*\])\s*<parameter=frame>\s*([\w-]+)/.exec(edits) || [null, edits]; // the next field got stuck to the list
    try { edits = JSON.parse(only); if (frame) input.frame ??= frame; } catch {}
  }
  if (edits && !Array.isArray(edits)) edits = [edits];
  edits = edits?.map(e => ({ old_text: e?.old_text ?? e?.oldText ?? e?.oldString ?? e?.old_string, new_text: e?.new_text ?? e?.newText ?? e?.newString ?? e?.new_string }));
  if (!edits?.length || !edits.every(e => typeof e?.old_text === 'string' && typeof e?.new_text === 'string')) {
    throw new Error('"edits" must be a list, and each edit needs old_text and new_text.');
  }
  return edits;
}

const APP = process.env.TINKERDECK_PAGE || 'http://127.0.0.1:5161';

// Asks the app to start the 3D AI. It answers at once, because a model takes minutes.
async function make3d({ picture, file, title, id }) {
  if (!file && !/^[0-9a-f]{8}$/.test(picture || '')) {
    throw new Error('Ask the user to attach a picture of the object with the + button, or offer to find one on the web. Do not build it another way unless they ask.');
  }
  let res, data;
  try {
    res = await fetch(`${APP}/api/3d/make`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ picture, file, title, id }), signal: AbortSignal.timeout(20000),
    });
    data = await res.json();
  } catch { throw new Error('Lufas did not answer. Tell the user to restart it.'); }
  if (!res.ok) throw new Error(data.error || 'The 3D model could not be started.');
  return data.job.status === 'asking'
    ? `The user is now asked to approve the price. Tell them in one sentence and stop. Picture id: ${data.job.picture}`
    : 'The 3D model is queued. It starts when you end your turn, because both AIs need the graphics card. It opens in Artifacts when it is ready, usually after several minutes. '
      + `Tell the user this in one sentence and stop. Do not wait, check or build it another way. Picture id: ${data.job.picture}`;
}

// The facts come from the report of the video helper. A scene with a wrong time would jump to the wrong place.
function showVideo(input) {
  const { secondsOf, clock } = require('./video.js');
  const line = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  const file = path.resolve(input.file);
  if (!path.isAbsolute(input.file) || !fs.existsSync(file)) throw new Error(`There is no file ${input.file}. Copy the full path of the video exactly. Nothing was changed.`);
  const scenes = list(input.scenes).map((scene, n) => {
    const from = secondsOf(scene?.from), to = secondsOf(scene?.to), words = line(scene?.text), heard = line(scene?.heard);
    if (from === null || to === null || to <= from) throw new Error(`Scene ${n + 1}: "from" and "to" must be times such as 0:02 and 0:05, and "to" must be later. Nothing was changed.`);
    if (!words) throw new Error(`Scene ${n + 1}: "text" is missing. Nothing was changed.`);
    return { from, to, text: words, heard: /^(?:nothing|none|silence|no sound|n\/a|-)?\.?$/i.test(heard) ? '' : heard };
  }).sort((a, b) => a.from - b.from);
  if (!scenes.length) throw new Error('"scenes" must be a list with at least one scene. Nothing was changed.');
  // Each scene ends where the next one starts, when the report is less than a second off.
  scenes.slice(0, -1).forEach((scene, n) => { const next = scenes[n + 1].from; if (next > scene.from && Math.abs(next - scene.to) < 1) scene.to = next; });
  const made = artifacts.video({ id: input.id, title: input.title, file, scenes, prompt: line(input.prompt), style: input.style, unsure: list(input.not_checked).map(line).filter(Boolean) });
  return `Version ${made.version} of "${made.title}" is now shown to the user: the video with ${scenes.length} ${scenes.length === 1 ? 'scene' : 'scenes'} up to ${clock(scenes.at(-1).to)}${input.prompt ? ', and the prompt with a choice of styles' : ''}. `
    + `Below the prompt, the user can press "Make video" to have Lufas make the animated version on this PC. Only the user can start it. You do not need to test this page. Now answer in 2 to 4 sentences: what the video is, and what was not checked. Do not repeat the scenes or the prompt. Artifact id: ${made.id}`;
}

async function savePdf({ id, version }) {
  let res, data;
  try {
    res = await fetch(`${APP}/api/artifacts/pdf`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, version }), signal: AbortSignal.timeout(28000) });
    data = await res.json();
  } catch { throw new Error('Lufas did not make the PDF in time. Tell the user to press Save as PDF in the Artifacts tab.'); }
  if (!res.ok) throw new Error(`The PDF was not made. ${data.error || ''}`);
  return `Saved: ${data.file} . Tell the user where it is. You have not looked at the PDF, so do not say how it looks.`;
}

async function call(name, input) {
  const tool = TOOLS.find(t => t.name === name);
  if (!tool) throw new Error(`Unknown tool: ${name}`);
  for (const key of tool.inputSchema.required || []) {
    if (!['edits', 'step', 'scenes'].includes(key) && typeof input[key] !== 'string') throw new Error(`"${key}" is missing or is not text.`);
  }
  if (name === 'guide_3d') return fs.readFileSync(path.join(__dirname, '..', 'config', 'opencode', 'guide-3d.md'), 'utf8');
  if (name === 'make_3d') return make3d(input);
  if (name === 'pdf') return savePdf(input);
  const texts = v => typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(texts) : [];
  given = texts(input).join('\n');
  if (name === 'create') return shown(artifacts.create(input.title, input.html));
  if (name === 'board') {
    const items = list(input.items);
    if (!items.every(i => i && typeof i === 'object')) throw new Error('"items" must be a list of frames, notes and texts.');
    const made = artifacts.board({ id: input.id, title: input.title, items, remove: list(input.remove) });
    return shownBoard(made, made.items);
  }
  if (name === 'video') return showVideo(input);
  if (name === 'plan') {
    const given = key => input[key] === undefined || input[key] === null ? undefined : list(input[key]);
    const made = artifacts.savePlan({ id: input.id, title: input.title, goal: input.goal, included: given('included'), notIncluded: given('not_included'), parts: given('parts'), steps: given('steps') });
    return `Version ${made.version} of "${made.title}" is now shown to the user. ${made.plan.steps.some(s => s.status !== 'todo') ? 'If you are building it now, carry on with the open steps.' : 'Nothing is built yet. Now end your turn: say in one or two sentences what you planned, name the one thing the user should decide if there is one, and say that they can press Start building or ask for a change.'} Artifact id: ${made.id}`;
  }
  if (name === 'step') {
    const n = Number(input.step), { plan, id } = artifacts.markStep(input.id, n, input.status, input.checked);
    const open = plan.steps.findIndex(s => s.status !== 'done');
    const then = input.status === 'doing' ? 'Do it now, then test it.'
      : open < 0 ? 'Every step is done. Give the user your final answer: what works, and what you could not check.'
        : `Next is step ${open + 1}: ${plan.steps[open].title}. Mark it as doing and carry on.`;
    return `Step ${n} of ${plan.steps.length} is marked as ${input.status}. ${then} Artifact id: ${id}`;
  }
  if (name === 'update') {
    const edits = readEdits(input), changed = artifacts.update(input.id, edits, input.frame);
    return changed.kind === 'board' ? shownBoard(changed, artifacts.readBoard(changed.id, changed.version).items) : shown(changed);
  }
  if (!input.id) {
    return artifacts.list().slice(0, 30).map(a => `${a.id}: ${a.title} (${a.kind === 'plan' ? `plan, ${a.progress.done} of ${a.progress.total} steps done` : `version ${a.version}`})`).join('\n') || 'There are no artifacts yet.';
  }
  const meta = artifacts.readMeta(input.id);
  if (!meta) throw new Error(`There is no artifact with id "${input.id}".`);
  if (meta.kind === 'plan') return `${artifacts.planText(artifacts.readPlan(meta.id, meta.version))}\nArtifact id: ${meta.id}`;
  if (meta.kind === 'video') { const page = artifacts.readHtml(meta.id, meta.version); return `The video page "${meta.title}", version ${meta.version}. The file: ${/<video src="([^"]*)"/.exec(artifacts.withPaths(page))?.[1] || ''} . What is on it:\n${/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(page)?.[1] || ''}\nTo change it, give everything again to artifact_video with this id.\nArtifact id: ${meta.id}`; }
  const board = artifacts.readBoard(meta.id, meta.version);
  if (meta.kind === 'board' && !input.frame) return `Board "${meta.title}", version ${meta.version}:\n${describe(board.items)}`;
  const found = artifacts.readFrame(meta.id, meta.version, input.frame);
  if (found === null) throw new Error(`There is no filled frame with item id "${input.frame}".`);
  // The photo checker can only open this address. Without it, an AI gave it the files on the disk, which it cannot see.
  const sheet = photosIn(found).size ? `\n\n(To have its photos checked, call task with subagent_type "photos" and give it this photo sheet${partIn(input.find) ? ` of only ${partIn(input.find)}` : ''}: ${sheetFor(`${SHEET}${meta.id}/${meta.version}${input.frame ? `/${input.frame}` : ''}`, partIn(input.find))} . It cannot open files.)` : '';
  const html = partOf(artifacts.withPaths(artifacts.shorten(found)), input) + sheet;
  const notes = meta.kind === 'board' ? [] : board.items.filter(i => i.id !== 'main');
  return notes.length ? `${html}\n\n(End of the page. The user put these beside it on the canvas. They are not part of the HTML:)\n${describe(notes)}` : html;
}

async function handle({ method, params = {} }) {
  if (method === 'initialize') {
    return {
      protocolVersion: params.protocolVersion || '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'tinkerdeck-artifacts', version: '1.0.0' },
    };
  }
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: TOOLS };
  if (method === 'tools/call') {
    try { return { content: [{ type: 'text', text: await call(params.name, params.arguments || {}) }] }; }
    catch (error) { return { isError: true, content: [{ type: 'text', text: error.message }] }; }
  }
  return null;
}

readline.createInterface({ input: process.stdin }).on('line', async line => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.id === undefined || !message.method) return; // a notification needs no answer
  const result = await handle(message);
  const reply = result ? { result } : { error: { code: -32601, message: `Unknown method: ${message.method}` } };
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, ...reply })}\n`);
});
