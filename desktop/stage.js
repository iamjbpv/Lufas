// Collects the files for the setup program in dist/stage. Only files that git knows are taken, so nothing private
// gets in. opencode.json comes from the last commit, because Add a model writes the user's own models in it.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'dist', 'stage');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, maxBuffer: 1e8 });
const copy = (from, to = from) => fs.cpSync(path.join(ROOT, from), path.join(OUT, to), { recursive: true });

fs.rmSync(OUT, { recursive: true, force: true });
for (const file of git('ls-files', '-z', 'workspace', 'assets', 'config', 'LICENSE').toString().split('\0').filter(Boolean)) copy(file);
fs.writeFileSync(path.join(OUT, 'config', 'opencode', 'opencode.json'), git('show', 'HEAD:config/opencode/opencode.json'));
copy('desktop/node', 'node');
copy('opencode-app/node_modules/opencode-windows-x64');
copy('opencode-app/node_modules/opencode-ai/LICENSE', 'opencode-app/LICENSE');
copy('browser-tool/node_modules');
console.log(`Ready: ${OUT}`);
