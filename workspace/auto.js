// Auto: decides which of the AI's requests are safe to approve without asking.
// Only rules, no page code, so it can be checked on its own. When in doubt, it asks.
'use strict';

/* 1. Commands that only look at things */

const LOOKS = new Set(`get-childitem get-content get-item get-itemproperty get-process get-nettcpconnection get-ciminstance get-date get-location
get-command get-filehash get-service get-member get-unique get-variable get-random get-host get-culture get-psdrive get-volume get-computerinfo
select-object select-string where-object sort-object group-object measure-object compare-object format-table format-list format-wide format-hex
test-path test-netconnection join-path split-path resolve-path convertfrom-json convertto-json convertfrom-csv convertto-csv out-string out-null out-host
write-output write-host start-sleep set-location push-location pop-location
dir ls gci cat gc type gi gp gps select where sort group measure compare ft fl echo write sleep cd pwd sls findstr findstr.exe where.exe tree tasklist netstat hostname whoami
if elseif else foreach for while do until switch try catch finally return break continue in default`.split(/\s+/));
const METHODS = new Set(`contains trim trimstart trimend split replace substring tostring tolower toupper startswith endswith indexof lastindexof gettype containskey
matches match padleft padright insert remove getenumerator toarray equals round min max floor ceiling abs readalltext readallbytes readalllines exists join getfilename
getextension getdirectoryname getfilenamewithoutextension combine getfullpath frombase64string tobase64string getstring getbytes escape unescape isnullorempty isnullorwhitespace format parse compare sum`.split(/\s+/));
const PROGRAMS = [
  /^node(\.exe)?\s+(--check|-c|--version|-v)(\s|$)/i,
  /^(python|python3|py)(\.exe)?\s+(--version|-V|-m\s+(py_compile|json\.tool))(\s|$)/i,
  /^git(\.exe)?\s+(status|log|diff|show|rev-parse|ls-files|blame)(\s(?!--output|--ext-diff)\S+)*$/i,
  /^npm(\.cmd)?\s+(ls|list|--version|-v)(\s|$)/i,
];

// Splits a PowerShell command into its separate steps, with the text in quotes taken out.
// Returns null when it uses something that is hard to judge.
function stepsOf(command) {
  if (/@['"]|<#/.test(command)) return null;
  let plain = '';
  const inside = [];
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === "'") {
      let end = i + 1;
      while (end < command.length && (command[end] !== "'" || command[end + 1] === "'")) end += command[end] === "'" ? 2 : 1;
      if (end >= command.length) return null;
      plain += ' STR ';
      i = end;
    } else if (c === '"') {
      let end = i + 1;
      while (end < command.length && command[end] !== '"') {
        if (command[end] === '`') { end += 2; continue; }
        if (command[end] === '$' && command[end + 1] === '(') {
          // A step hidden in the text: "there are $(Get-Something) files".
          let depth = 0, close = end + 1;
          for (; close < command.length; close++) {
            if (command[close] === '(') depth++;
            if (command[close] === ')' && --depth === 0) break;
          }
          if (close >= command.length) return null;
          inside.push(command.slice(end + 2, close));
          end = close;
        }
        end++;
      }
      if (end >= command.length) return null;
      plain += ' STR ';
      i = end;
    } else if (c === '`') {
      if (!/^`\r?\n/.test(command.slice(i, i + 3))) return null;
    } else if (c === '#' && /(^|[\s;])$/.test(plain)) {
      while (i + 1 < command.length && command[i + 1] !== '\n') i++;
    } else plain += c;
  }
  const steps = [plain];
  for (const text of inside) {
    const more = stepsOf(text);
    if (!more) return null;
    steps.push(...more);
  }
  return steps;
}

function onlyLooks(command) {
  const texts = stepsOf(command);
  if (!texts) return false;
  return texts.every(text => {
    text = text.replace(/(2|\*)?>\s*\$null|2>&1/gi, ' ').replace(/&&|\|\|/g, ';');
    if (/[>&]/.test(text)) return false; // writing to a file, or running something by name
    for (const [, name] of text.matchAll(/(?:::|\.)\s*([a-z]\w*)\s*\(/gi)) if (!METHODS.has(name.toLowerCase())) return false;
    return text.split(/[;|{}()\r\n]/).every(step => {
      step = step.trim();
      const set = /^\$\w+\s*\+?=(?!=)\s*/.exec(step); // keeping a result under a name is fine
      if (set) step = step.slice(set[0].length);
      else if (/(^|[^=!<>-])=(?!=)/.test(step.replace(/@$/, '')) && /^[$[]/.test(step)) return false;
      if (!step || /^(STR|[$[\].,@%\d+*/!-]|-\w)/.test(step) && !/^(%|\.[\s\\/.])/.test(step)) return true; // .\name runs a program
      if (PROGRAMS.some(program => program.test(step))) return true;
      const word = step.split(/\s/)[0].toLowerCase();
      // "ForEach-Object Delete" would call Delete on everything, so only its { } form is fine.
      if (['foreach-object', '%', '?'].includes(word)) return word === '?' || step.toLowerCase() === word;
      return LOOKS.has(word) || /^\w+\s*$/.test(step) && /^(STR|name|count|label|expression|e|n|l|value)$/i.test(word);
    });
  });
}

/* 2. Files that may hold passwords or keys. These always ask, even for looking. */

const SECRET = /(^|[\s'"=(\\/,])\.(env|ssh|aws|gnupg|azure|npmrc|netrc|git-credentials)\b|\bid_(rsa|ed25519)|\.(pem|pfx|key|kdbx)\b|\b(get-credential|cmdkey|login data|web data|browser-profile|user data)\b|[\\/](cookies|credentials?)\b|(^|[\s'"(])env:[\\/*]?(\s|['")|;]|$)|\bopencode\.db\b|auth\.json/i;
const SECRET_WORD = /\b(credential|password|passwd|api[_-]?key|secret)\b/i;
const NETWORK_PATH = /(^|[\s'"(=,])\\\\[\w.?]/;

/* 3. Commands that can lose work, change this PC, install things or send data out */

const RISKY = [
  /\b(remove-item|clear-content|clear-recyclebin|clear-disk|format-volume|diskpart|cipher)\b/i,
  /(^|[;|&({\s"'])(rm|ri|del|erase|rd|rmdir|format)\s/i,
  /(^|[;|&({\s"'])(mv|move|move-item|copy-item|rename-item)\s[^;|]*\s-f(orce)?\b/i, // without -Force these never replace a file
  /\b(rmSync|rmdirSync|unlinkSync|unlink|rmtree|fs\.(promises\.)?rm|os\.remove)\b/i,
  /\[(system\.)?io\.(file|directory)\]::(delete|move|replace)|\.delete\(/i,
  /\b(stop-service|stop-computer|restart-computer|shutdown|logoff|taskkill|kill)\b/i,
  /\b(reg(\.exe)?\s+(add|delete|import)|hk(lm|cu|cr|u):|registry::|set-itemproperty|new-itemproperty|setx|bcdedit|netsh|icacls|takeown|attrib)\b/i,
  /\b(schtasks|register-scheduledtask|new-service|sc\.exe|set-service|set-executionpolicy|set-mppreference|add-mppreference|runas|net\s+(user|localgroup))\b/i,
  /\b(invoke-expression|iex|encodedcommand|downloadstring|add-type|invoke-command|start-job)\b|\b(powershell|pwsh)(\.exe)?\b.*\s-e(c|nc\w*)?\s/i,
  /\b(npx|pnpm|yarn|bun|pip3?|uv|winget|choco|scoop|msiexec|install-(module|package|script)|docker|wsl)\b/i,
  /\bnpm(\.cmd)?\b(?!\s+(run|test|t|start|ls|list|-v|--version)\b)/i,
  /\b(start-bitstransfer|downloadfile|certutil|bitsadmin|ssh|scp|sftp|ftp|send-mailmessage)\b/i,
  /\.(exe|msi|ps1|bat|cmd|vbs|reg|scr|lnk)\b/i,
  /\bgit\s+(push|reset|clean|checkout|restore|rebase|branch\s+-d|stash\s+(drop|clear)|config)/i,
  /\b(ollama\s+(rm|pull|create|push|cp)|gh\s|start-process\b.*-verb)\b/i,
  SECRET_WORD,
  /opencode\.json|\.opencode-home|agents\.md|protecteddata/i, // settings and saved keys
  /(foreach-object|%)\s+['"]?(delete|kill|stop|close|terminate|moveto|copyto|invoke)/i,
  /&\s*[$(]/, // runs something whose name is not visible here
  /[a-z]`[^nrt0abfv"'$`\s]/i, // a command name hidden with backticks
];
const SENDS = /-method\s+['"]?(post|put|patch|delete)|\s-(body|infile|form)\b|\bcurl(\.exe)?\b[^;|]*\s(-X\s*(post|put|patch|delete)|-d|--data\S*|-F|-T|--upload-file)\s|method:\s*['"](post|put|patch|delete)/i;

// The AI may stop, and send test data to, the apps it builds. Never to this workspace itself.
const APP_PORT = '(?:(?!5290)(?:51[89]\\d|52\\d\\d)|3000|3001|4173|5000|8080)';
const PORT_OWNER = `Get-NetTCPConnection\\s+(?:-State\\s+Listen\\s+)?-LocalPort\\s+${APP_PORT}\\b(?!\\s*,)[^;|&()\\n]*`;
const STOP_OPTIONS = '(?:\\s+-Force|\\s+-ErrorAction\\s+\\w+)*';
const OWN_APP_STOPS = [
  new RegExp(`\\$(\\w+)\\s*=\\s*\\(${PORT_OWNER}\\)\\.OwningProcess\\s*[;\\n]\\s*(?:if\\s*\\(\\$\\1\\)\\s*\\{\\s*Stop-Process\\s+-Id\\s+\\$\\1${STOP_OPTIONS}\\s*;?\\s*\\}|Stop-Process\\s+-Id\\s+\\$\\1${STOP_OPTIONS}\\s*(?=[;\\n]|$))`, 'gi'),
  new RegExp(`Stop-Process\\s+-Id\\s+\\(${PORT_OWNER}\\)\\.OwningProcess${STOP_OPTIONS}\\s*(?=[;\\n}]|$)`, 'gi'),
  new RegExp(`${PORT_OWNER}\\|\\s*(?:ForEach-Object|%)\\s*\\{\\s*Stop-Process\\s+-Id\\s+\\$_\\.OwningProcess${STOP_OPTIONS}\\s*;?\\s*\\}`, 'gi'),
];
// Cleaning up its own scratch folder.
const FLAGS = '(?:\\s+-(?:Recurse|Force|LiteralPath|Path|Confirm:\\$false|ErrorAction\\s+\\w+))*';
const SCRATCH = '[a-z]:[\\\\/]users[\\\\/][^\\\\/\'";|$]+[\\\\/]appdata[\\\\/]local[\\\\/]temp[\\\\/]opencode';
const OWN_CLEANUP = new RegExp(`\\b(?:Remove-Item|rm|ri|del)\\b${FLAGS}\\s+(?:'${SCRATCH}[\\\\/][^'*$,]+'|"${SCRATCH}[\\\\/][^"*$,\`]+"|${SCRATCH}[\\\\/][^\\s'"*$,;|]+)${FLAGS}\\s*(?=[;\\n}]|$)`, 'gi');
const inScratch = new RegExp(`^${SCRATCH}([\\\\/]|$)`, 'i');

// Windows' own picture, zip and web address tools. Loading them is not the same as installing something.
const OWN_LIBRARY = /\bAdd-Type\s+-AssemblyName\s+(['"]?)(?:System\.(?:Drawing|Web|Net\.Http|IO\.Compression(?:\.FileSystem)?)|PresentationCore|WindowsBase)\1\s*(?=[;\n}]|$)/gi;

const DROP_WORD = '\\b(?:Remove-Item|rm|ri|del)\\b';
const DROP_FLAGS = '(?:\\s+-(?:Force|LiteralPath|Path|ErrorAction\\s+\\w+))*';

// Deleting a temporary file that the same command has just downloaded: $f = ...; ... -OutFile $f; Remove-Item $f
const REMOVE_NAMED = new RegExp(`${DROP_WORD}${DROP_FLAGS}\\s+\\$(\\w+)${DROP_FLAGS}\\s*(?=[;\\n}]|$)`, 'gi');
const SCRATCH_TEXT = new RegExp(`^(['"])${SCRATCH}([\\\\/][\\w$ .\\\\/-]*)?\\1$`, 'i');
function dropsOwnDownload(command, name, at) {
  if (/\.\.[\\/]|\b(set|new|clear)-variable\b/i.test(command)) return false;
  // The text a name stands for. Only when it is set once, and plainly.
  const valueOf = key => {
    const uses = [...command.matchAll(new RegExp(`\\$${key}\\s*[-+*/]?=(?!=)\\s*([^;\\n]*)`, 'gi'))];
    const loop = new RegExp(`foreach\\s*\\(\\s*\\$${key}\\b`, 'i').test(command);
    return uses.length === 1 && !loop ? { text: uses[0][1].trim(), at: uses[0].index } : null;
  };
  const value = valueOf(name);
  if (!value) return false;
  const joined = /^Join-Path\s+\$(\w+)\s+(['"])[\w$ .-]+\2$/i.exec(value.text);
  const base = joined && valueOf(joined[1]);
  const plainBase = base && SCRATCH_TEXT.test(base.text) && !base.text.includes('$');
  if (!SCRATCH_TEXT.test(value.text) && !plainBase) return false;
  const download = new RegExp(`-OutFile\\s+\\$${name}\\b`, 'i').exec(command);
  return Boolean(download) && value.at < download.index && download.index < at;
}

// Deleting pictures of the screen that this chat took itself. where.made holds their names.
const ONE_FILE = '(?:\'[^\'*?$`]+\'|"[^"*?$`]+"|[\\w.:\\\\/-]+)';
const REMOVE_LIST = new RegExp(`${DROP_WORD}(${DROP_FLAGS})\\s+(${ONE_FILE}(?:\\s*,\\s*${ONE_FILE})*)${DROP_FLAGS}\\s*(?=[;\\n}]|$)`, 'gi');
const MOVES_AWAY = /\b(cd|chdir|sl|set-location|push-location|pop-location|pushd|popd)\b/i;
const tidy = path => path.trim().replace(/^['"]|['"]$/g, '').replace(/\//g, '\\').toLowerCase();
const folderOf = dir => `${tidy(dir).replace(/\\$/, '')}\\`;
function dropsOwnPictures(list, command, { dir = '', made = [], step }) {
  if (!dir || !made.length || MOVES_AWAY.test(command) || step?.input?.workdir) return false;
  const own = new Set(made.map(name => name.toLowerCase()));
  return list.split(',').every(item => {
    const file = tidy(item);
    return own.has(file.startsWith(folderOf(dir)) ? file.slice(folderOf(dir).length) : file.replace(/^\.\\/, ''));
  });
}

// Copying one file into the project. The AI may already change files there, so -Force adds no danger.
const COPY_ONE = new RegExp(`\\bCopy-Item\\s+(?:-(?:Literal)?Path\\s+)?(${ONE_FILE})\\s+(?:-Destination\\s+)?(${ONE_FILE})\\s+-Force\\s*(?=[;\\n}]|$)`, 'gi');
function copiesIntoProject(target, command, { dir = '', step }) {
  const file = tidy(target);
  if (!dir || /(^|\\)\.\.(\\|$)/.test(file)) return false;
  if (file.startsWith(folderOf(dir))) return true;
  return !/^([a-z]:|\\|~|-)/.test(file) && !MOVES_AWAY.test(command) && Boolean(step) && !step.input?.workdir;
}

function sendsOut(command) {
  if (!SENDS.test(command)) return false;
  const urls = command.match(/https?:\/\/[^\s'"`)]+/gi) || [];
  const own = new RegExp(`^https?://(localhost|127\\.0\\.0\\.1):${APP_PORT}(?=[/?#]|$)`, 'i');
  return !urls.length || !urls.every(url => own.test(url));
}

// appDir is this workspace's own folder: its code holds these rules, so changing it asks.
function changesApp(command, { dir = '', appDir = '' }) {
  if (!appDir) return /(^|[\s'"=(\\/])workspace[\\/]/i.test(command);
  const text = command.replace(/\//g, '\\').toLowerCase();
  const app = appDir.toLowerCase();
  return ['\\workspace\\', '\\config\\'].some(part => text.includes(app + part))
    || (dir.toLowerCase() === app && /(^|[\s'"=(\\])(workspace|config)\\/i.test(text));
}

// Lufas's private folder holds the chats and the saved keys, so using it always asks. The one exception is looking
// in the subfolder where opencode keeps the AI's own long results, such as a web page it read.
const PRIVATE = /\.opencode-home/i;
const SAVED_RESULTS = /\b[a-z]:[\\/](?:[^'"`$|;<>*?\r\n]+[\\/])?\.opencode-home[\\/]data[\\/]opencode[\\/]tool-output(?:[\\/][\w*]*)?(?=['"\s;|)]|$)/gi;
const usesPrivate = text => PRIVATE.test(text.replace(SAVED_RESULTS, path => /\.\.[\\/]/.test(path) ? path : ' '));
// One plain rg search. Its options --pre and --hostname-bin run programs, so only these shapes are known to be safe.
const PLAIN_SEARCH = /^\s*rg(?:\.exe)?(?:[ \t]+(?:-[a-yA-Z0-9]+|--(?!pre|hostname|search-zip)[a-z][a-z-]*(?:=[\w.*-]+)?|"(?!-)[^"$`\r\n]*"|'(?!-)[^'\r\n]*'|(?![-@%,])[^\s'"$`|;&(){}<>,]+))+(?:[ \t]+2>(?:&1|\$null))?(?:[ \t]*\|[ \t]*(?:Select-Object|select)[ \t]+-(?:First|Last)[ \t]+\d+)*\s*$/;

function safeCommand(command, where) {
  // Code that mentions process.env is not a file with passwords.
  command = command.replace(/\b(process|import\.meta)\\*\.env\b/gi, 'settings');
  if (!command || SECRET.test(command) || NETWORK_PATH.test(command)) return false;
  if (PRIVATE.test(command)) return !usesPrivate(command) && (PLAIN_SEARCH.test(command) || onlyLooks(command));
  if (onlyLooks(command)) return true;
  let rest = command.replace(OWN_LIBRARY, ' ');
  rest = rest.replace(REMOVE_NAMED, (all, name, at, whole) => dropsOwnDownload(whole, name, at) ? ' ' : all);
  rest = rest.replace(REMOVE_LIST, (all, before, list) => dropsOwnPictures(list, command, where) ? ' ' : all);
  rest = rest.replace(COPY_ONE, (all, from, to) => copiesIntoProject(to, command, where) ? ' ' : all);
  for (const rule of OWN_APP_STOPS) rest = rest.replace(rule, ' ');
  if (!/(^|[\\/])\.\.([\\/]|$)/.test(rest)) rest = rest.replace(OWN_CLEANUP, ' ');
  // Well-known tools written with .exe, such as Name='node.exe', are not a new program.
  rest = rest.replace(/\b(node|python|git|curl|findstr|where|tasklist|netstat)\.exe\b/gi, '$1');
  return !/stop-process|\bspps\b/i.test(rest) && !RISKY.some(rule => rule.test(rest)) && !sendsOut(rest) && !changesApp(command, where);
}

/* 4. Script files. The page reads the file, and the same rules are used on what is inside. */

// The script that a command runs, when running it is all the command does. Otherwise ''.
const RUN_SCRIPT = /^\s*(?:(?:powershell|pwsh)(?:\.exe)?(?:\s+-(?:NoProfile|NonInteractive|NoLogo|(?:ExecutionPolicy|ep)\s+\w+))*\s+-File\s+|&\s*)?("[^"$`*?\r\n]+\.ps1"|'[^'*?\r\n]+\.ps1'|[\w.:\\/-]+\.ps1)(?:\s+2>&1)?(?:\s*\|\s*(?:Select-Object\s+-(?:First|Last)\s+\d+|Out-String))?\s*;?\s*$/i;
const scriptOf = command => (RUN_SCRIPT.exec(command || '')?.[1] || '').replace(/^['"]|['"]$/g, '');

// opencode does not see which files a script uses, so a script must stay in the project folder.
const FAR_PLACES = [
  /(^|[\\/\s'"])\.\.([\\/\s'"]|$)/m, // one folder up
  /\$\{?(home\b|profile\b|env:(?!temp\b|tmp\b|port\b))|(^|[\s'"(=])~([\\/\s'"]|$)|getfolderpath|getenvironmentvariable|expandenvironmentvariables|%\w+%/im,
  /split-path[^\n]*(psscriptroot|split-path|get-location|\$pwd)|\.parent\b|getparent/i,
  /\$\{?\w+\}?:[\\/]|\b[a-z]\$[\\/]/i, // a drive that is not named here
  /(?:^|[\s(])(?:-(?:\w*path|outfile|destination)|cd|set-location|push-location|set-content|add-content|out-file|copy-item|move-item|new-item|>)\s*['"]?[\\/]/im, // the top of the drive
];
// Ways to run something that cannot be read here.
const HIDDEN_STEPS = [
  /scriptblock|\.invoke\w*\(|executioncontext|invoke-item|start-process(?!\s+(-windowstyle\s+hidden\s+)?(-filepath\s+)?['"]?(node|python)\b)/i,
  /(^|[\n;{(|]\s*)\.\s+\S/, // loads another script
  /comobject|diagnostics\.process|wmiclass|invoke-(wmi|cim)method|reflection|\bdllimport\b|\[activator\]|frombase64string/i,
  // Letters written as numbers can spell a hidden command. Accented and foreign letters, tabs and new lines cannot.
  /\[char(\[\])?\](?!\s*(?:0x0*(?:[89a-f][0-9a-f]|[1-9a-f][0-9a-f]{2,3})|12[89]|1[3-9]\d|[2-9]\d\d|[1-9]\d{3,4}|9|10|13)\b)/i,
  /(^|[\n;{(|=])\s*&\s*['"]/, // runs something by a name in quotes
  /\b(new|set)-(alias|psdrive)\b|\bsubst\b|\bmklink\b|symboliclink|junction/i,
  /\b(cmd|powershell|pwsh|bash|cscript|wscript|mshta|rundll32|regsvr32)\b/i,
  /[a-z]`[a-z]/i,
];
const SCRATCH_PATH = new RegExp(`^${SCRATCH}([\\\\/]|$)`, 'i');
function staysInside(text, { dir = '' }) {
  if (!dir || FAR_PLACES.some(rule => rule.test(text))) return false;
  return [...text.matchAll(/(?<![a-z])[a-z]:(?=[\\/])[^'"`\r\n;|,)]*/gi)].every(([path]) => `${tidy(path)}\\`.startsWith(folderOf(dir)) || SCRATCH_PATH.test(path.trim()));
}
const safeScript = (text, where) => Boolean(text?.trim()) && staysInside(text, where) && !HIDDEN_STEPS.some(rule => rule.test(text)) && safeCommand(text, { dir: where.dir, appDir: where.appDir });

// Why a script still needs an answer.
function whyScript(text, where) {
  if (!text) return 'it could not read this script';
  const hidden = HIDDEN_STEPS.map(rule => rule.exec(text)?.[0].trim().slice(0, 40)).find(Boolean);
  const reason = REASONS.find(([pattern]) => pattern.test(text))?.[1] || (hidden && `it uses “${hidden}”, which can hide what it does`) || (staysInside(text, where) ? 'it could not tell if everything in it is safe' : 'it may use files outside the project folder');
  return `it read the script, and ${reason}`;
}

// request: what opencode asks. where: { dir, appDir, step, online, made, script }, with the tool step it belongs to.
function isSafe({ permission, patterns = [], metadata }, where = {}) {
  if (permission === 'bash') {
    const command = metadata?.command || patterns.join('\n');
    return safeCommand(command, where) || Boolean(scriptOf(command)) && safeScript(where.script, where);
  }
  if (permission !== 'external_directory' || !patterns.length) return false;
  if (patterns.every(p => inScratch.test(p) && !p.includes('..'))) return true;
  // Looking at files outside the project is fine on this PC. An online model would send them out.
  const { tool, input = {} } = where.step || {};
  if (where.online !== false || [...patterns, JSON.stringify(input).replace(/\\\\/g, '\\')].some(p => SECRET.test(p) || NETWORK_PATH.test(p) || usesPrivate(p))) return false;
  if (['read', 'glob', 'grep', 'list'].includes(tool)) return true;
  return tool === 'bash' && Boolean(input.command) && onlyLooks(input.command);
}

// Why Auto did not answer, in plain words for the question on screen. The first match counts.
const REASONS = [
  [PRIVATE, 'it uses the private folder of Lufas, which holds your chats and keys'],
  [SECRET, 'it may touch passwords or keys'],
  [SECRET_WORD, 'it may touch passwords or keys'],
  [/\b(remove-item|clear-content|rm|ri|del|erase|rd|rmdir|rmSync|rmdirSync|unlink|unlinkSync|rmtree)\b|\.delete\(|::delete/i, 'it deletes something'],
  [/\b(npm(\.cmd)?\s+(i|install|ci|add|update)|npx|pnpm|yarn|bun|pip3?|uv|winget|choco|scoop|msiexec|install-\w+|docker|ollama\s+pull)\b/i, 'it installs or downloads a program'],
  [/\b(stop-process|taskkill|kill|stop-service|shutdown|stop-computer|restart-computer)\b/i, 'it stops a program'],
  [SENDS, 'it sends data to a website or another program'],
  [/\b(move|mv|copy|rename)(-item)?\b[^;|]*\s-f(orce)?\b/i, 'it may replace a file'],
  [/\bgit\s/i, 'it changes saved work in git'],
  [/\b(reg\s|hk(lm|cu|cr|u):|setx|netsh|icacls|attrib|schtasks|runas)|registry::/i, 'it changes Windows settings'],
  [/\.(exe|msi|ps1|bat|cmd|vbs)\b/i, 'it runs another program'],
];
function whyAsked({ permission, patterns = [], metadata }) {
  if (permission === 'external_directory') return 'it uses files outside the project folder';
  if (permission === 'doom_loop') return 'the AI may be stuck';
  if (permission !== 'bash') return '';
  const command = (metadata?.command || patterns.join('\n')).replace(/\b(process|import\.meta)\\*\.env\b/gi, 'settings');
  return REASONS.find(([pattern]) => pattern.test(command))?.[1] || 'it could not tell if this is safe';
}

/* 5. Full Dive: the user said yes to nearly everything, also to deleting and installing. These few things still ask. */

const SECRET_FILE = /(?:credential|password|passwd|api[_-]?key|secret)s?[\w -]*\.(?:txt|json|csv|xlsx?|docx?|md|ya?ml|ini)\b|[\w-]\.env(?=[\s'"|;,)]|$)/i;
const KEY_FIELD = /(?:\$\w+|\be|\bevent|\bev|\bentry|\bitem|\bpair|\))\.key\b/gi; // $_.Key in code is not a file with a key
const WIPES = /\b(?:format-volume|clear-disk|initialize-disk|diskpart)\b|(?:^|[;|&({\s])format(?:\.com)?\s+[a-z]:|\b(?:remove-item|rm|ri|del|erase|rd|rmdir)\b[^;|\n]*\s['"]?(?:[a-z]:|~|\$home|\$env:(?:userprofile|systemdrive)|%userprofile%|[a-z]:[\\/]+(?:users(?:[\\/]+[^\\/'"\s]+)?|windows))[\\/]*\*?['"]?(?=[\s;})]|$)/i;
const LUFAS_ITSELF = /(?:127\.0\.0\.1|localhost|\[::1\]):(?:516[0-3]|5290)\b/i;
const namesSecret = text => {
  text = text.replace(/\b(process|import\.meta)\\*\.env\b/gi, 'settings').replace(KEY_FIELD, ' ');
  return SECRET.test(text) || SECRET_FILE.test(text);
};

// Why Full Dive still asks. '' when it does not. It knows only what can be read in the request and in a .ps1 script.
function diveStop({ permission, patterns = [], metadata }, where = {}) {
  if (permission === 'edit') return '';
  if (permission === 'bash') {
    const text = `${metadata?.command || patterns.join('\n')}\n${where.script || ''}`;
    if (!text.trim()) return 'it could not see the command';
    if (usesPrivate(text)) return 'it uses the private folder of Lufas, which holds your chats and keys';
    if (namesSecret(text)) return 'it may touch passwords or keys';
    if (WIPES.test(text)) return 'it may empty a whole drive, Windows or your user folder';
    if (changesApp(text, where) && !onlyLooks(text)) return 'it may change Lufas itself';
    return SENDS.test(text) && LUFAS_ITSELF.test(text) ? 'it gives orders to Lufas itself' : '';
  }
  if (permission === 'external_directory') {
    const { tool, input = {} } = where.step || {};
    if (!tool) return 'it could not see which file this is';
    const text = [...patterns, metadata?.filepath, input.filePath, input.path, input.pattern, input.command].filter(Boolean).join('\n');
    if (usesPrivate(text)) return 'it uses the private folder of Lufas, which holds your chats and keys';
    if (namesSecret(text)) return 'it may touch passwords or keys';
    const looks = ['read', 'glob', 'grep', 'list'].includes(tool) || tool === 'bash' && onlyLooks(input.command || '');
    return !looks && changesApp(text, where) ? 'it may change Lufas itself' : '';
  }
  return whyAsked({ permission, patterns, metadata }) || 'it may touch passwords or keys'; // "read" only asks for files such as .env
}
// A question about a Windows app (use-apps.js). Replacing a file and buttons that can lose a text still ask.
const diveApp = ({ kind, text = '' }) => ['allow', 'open', 'place'].includes(kind) && !usesPrivate(text) && !namesSecret(text);

if (typeof module !== 'undefined') module.exports = { isSafe, onlyLooks, whyAsked, scriptOf, whyScript, diveStop, diveApp };
