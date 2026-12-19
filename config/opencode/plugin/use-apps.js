// Says which chat a step in a Windows app belongs to, so Lufas can ask the user there. The tools themselves cannot know
// it (workspace/app-tools.js). Also if the AI is an online one: then what is in the window leaves this PC, and the user
// has to agree to that. Everything else is decided in workspace/use-apps.js.
const HERE = ['ollama', 'strata'];

export const UseApps = async ({ client, directory }) => ({
  'tool.execute.before': async ({ tool, sessionID }, { args }) => {
    if (!/^apps_/.test(tool) || !args) return;
    delete args.lufas; // never from the AI itself
    const { data } = await client.session.messages({ path: { id: sessionID }, query: { directory } });
    // The last words of the user. Messages that Lufas adds itself do not count, so after Stop the AI cannot go on with those.
    const said = data.findLast(m => m.info.role === 'user' && m.parts.some(p => p.type === 'text' && !p.synthetic)), last = data.findLast(m => m.info.role === 'user');
    const { providerID = '', modelID = '' } = last?.info.model || {};
    args.lufas = JSON.stringify({ chat: sessionID, turn: said?.info.id || '', dir: directory, online: !HERE.includes(providerID), model: modelID });
  },
});
