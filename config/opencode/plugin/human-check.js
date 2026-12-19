// Some websites first want to know if a person is there. The AI cannot and may not do that check, so it told the user that
// the website was blocked. Now this step waits while Lufas shows the page to the user: see workspace/browser.js.
// The same AI then goes on, also a helper, and no new message is needed.
const PAGE = process.env.TINKERDECK_PAGE || 'http://127.0.0.1:5161';
const NONE = { state: 'none' };
const NOT_AROUND = 'Never try to do the check yourself or to get around it, and do not open the website again.';
const TOLD = {
  blocked: site => `${site} refuses this browser completely. There is no check that the user could do. Do not open ${site} again and do not look for a way around it, such as changing or hiding what the browser is. Go on without it. Tell the user in plain words that ${site} does not let Lufas in, and that they can open the page in their own browser and paste its text here.`,
  passed: site => `The user completed the check of ${site}. What you see above is from before that. The page is open in your browser now: take a new browser_snapshot or use browser_evaluate to read it. Do not load it again.`,
  skipped: site => `${site} asks for proof that a person is there, and the user skipped it. ${NOT_AROUND} Go on without it, and tell the user what you could not read there.`,
  late: site => `${site} asks for proof that a person is there, and the user has not done that yet. ${NOT_AROUND} Go on without it. If you cannot, tell the user in one sentence to complete the check in the Browser tab and to press Continue.`,
};

async function ask(body) {
  try {
    const res = await fetch(`${PAGE}/api/browser/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    return res.ok ? await res.json() : NONE;
  } catch { return NONE; } // without Lufas, the step just goes on
}

export const HumanCheck = async ({ directory }) => ({
  // One AI opened a website that refused it again and again, each time in another way.
  'tool.execute.before': async ({ tool, sessionID }, { args }) => {
    if (!/^browser_/.test(tool)) return;
    const opens = JSON.stringify(args || {}).match(/https?:\/\/[^\s"'`\\)<>]+/g);
    if (!opens) return;
    const now = await ask({ chat: sessionID, opens });
    if (TOLD[now.state]) throw new Error(`Lufas did not open it. ${TOLD[now.state](now.site)}`);
  },
  'tool.execute.after': async ({ tool, sessionID, args }, output) => {
    if (!/^browser_/.test(tool) || /^browser_(?:close|resize)$/.test(tool)) return;
    const said = Array.isArray(output?.content) ? output.content.map(c => c.text || '').join('\n') : String(output?.output || '');
    const url = /Page URL: (\S+)/.exec(said)?.[1] || args?.url || '';
    let now = await ask({ chat: sessionID, dir: directory, url });
    while (now.state === 'waiting') {
      await new Promise(done => setTimeout(done, 1000));
      now = await ask({ chat: sessionID, wait: now.id });
    }
    if (!TOLD[now.state]) return;
    const note = `[Lufas: ${TOLD[now.state](now.site)}]`;
    if (Array.isArray(output?.content)) output.content.push({ type: 'text', text: note });
    else if (typeof output?.output === 'string') output.output += `\n\n${note}`;
  },
});
