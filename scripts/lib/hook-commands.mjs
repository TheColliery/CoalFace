// 35a cd4 + cd5: the bare-interpreter check, the tracked-file read and the spawn leg of a hooks.json, as Antigravity starts it.
// Two shapes of hooks.json are judged: the Claude Code shape {"hooks":{<event>:[{"hooks":[{type,command,args}]}]}} and the Antigravity
// shape {"<plugin>":{<event>:[{type,command}|{matcher,hooks:[...]}]}}. A bare interpreter (node, bash, python, ...) that names no script is
// a finding: Antigravity starts it with the hook payload on stdin, and the interpreter reads the JSON as a program. A document in neither
// shape, and a value of the wrong type anywhere in either shape, is a finding too, never a pass.
// Zero-dep (Phoenix #2): node builtins only, plus the room's own git-env and jsonc helpers.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { gitTestEnv } from './git-env.mjs';
import { parseJsonc } from './jsonc.mjs';

// rv7 N3: the Windows .exe forms of each interpreter are listed too. LIMIT, named not judged: a WRAPPER (cmd /c node, env node,
// bash -c "node", sh -c "node") is not unwrapped, so a wrapped bare interpreter passes. A non-flag word is taken as a script
// without checking that it names a file (a placeholder such as ${CLAUDE_PLUGIN_ROOT} or __COALFACE_DIR__ cannot be resolved here).
export const BARE_INTERPRETERS = [
  'node', 'node.exe', 'bash', 'bash.exe', 'sh', 'sh.exe', 'python', 'python.exe', 'python3', 'python3.exe',
  'pwsh', 'pwsh.exe', 'powershell', 'powershell.exe',
];
// 36t cr-7: an eval flag belongs to the interpreter that defines it. bash's -e is errexit, so it is not an eval for bash or sh.
const EVAL_FLAGS_BY_INTERPRETER = {
  node: ['-e', '--eval', '-p', '--print'],
  python: ['-c'], python3: ['-c'],
  bash: ['-c'], sh: ['-c'],
  pwsh: ['-c', '-command'], powershell: ['-c', '-command'],
};

// A command string split as a POSIX shell would split it for an argv array: whitespace separates tokens, single and double quotes
// group (no escapes: the house's command strings use none). Throws on an unterminated quote.
export function shellSplit(cmd) {
  const out = [];
  let cur = null;
  let quote = null;
  for (const ch of cmd) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur = cur ?? '';
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur !== null) { out.push(cur); cur = null; }
      continue;
    }
    cur = (cur ?? '') + ch;
  }
  if (quote) throw new Error(`unterminated ${quote} quote in command: ${cmd}`);
  if (cur !== null) out.push(cur);
  return out;
}

const baseLower = (p) => String(p).split(/[\\/]/).pop().toLowerCase();

// A token list names a script when a word after the interpreter is not a flag, or is the code an eval flag takes. Flags alone name nothing.
// rv7 N2: a value-taking flag's next word is its value, never a script. 36t item 2 (T-36a-rv3-1): the list is every Node 24 flag that node --help
// prints with a required "=..." value (read 2026-12-06 with node --help on the box's node, v26.14.0; a bracketed "[=...]" value is optional and takes
// no next word; --inspect-port and --debug-port are listed although their help line is "--inspect-port=[host:]port": the port is required, only the host is optional).
// PARTIAL for other Node lines: a flag a later Node adds with a separate value is not in it until this list is re-read from that node --help.
const VALUE_FLAGS = [
  '-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions', '--title', '--input-type', '--env-file',
  '--env-file-if-exists', '--disable-warning', '--diagnostic-dir', '--openssl-config', '--redirect-warnings', '--report-filename',
  '--secure-heap', '--secure-heap-min', '--unhandled-rejections', '--watch-path', '--max-http-header-size',
  '--inspect-port', '--debug-port',
];
function namesScript(tokens) {
  const evalFlags = EVAL_FLAGS_BY_INTERPRETER[baseLower(tokens[0]).replace(/\.exe$/, '')] || [];
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === '') continue;
    if (!t.startsWith('-')) return true;
    if (VALUE_FLAGS.includes(t)) { i++; continue; }
    // 36t F-1: an eval flag decides the verdict. The interpreter runs its code and takes every later word as argv, never a script: non-empty
    // code names code; empty code (or none) runs nothing, so a script after it is argv and names no script.
    if (evalFlags.includes(t.toLowerCase())) return i + 1 < tokens.length && tokens[i + 1] !== '';
    // rv7 N4: an inline eval decides the same way; its code is the text after '='.
    if (t.startsWith('--eval=') || t.startsWith('--print=')) return t.slice(t.indexOf('=') + 1) !== '';
  }
  return false;
}

// The token list is bare when it starts with an interpreter and names no script.
const isBare = (tokens) => tokens.length > 0 && BARE_INTERPRETERS.includes(baseLower(tokens[0])) && !namesScript(tokens);

const finding = (shape, event, command) => ({ shape, event, command });

// The Claude Code shape: each hook's command split as a shell would, with its args after it.
function claudeFindings(doc) {
  const out = [];
  for (const [event, matchers] of Object.entries(doc.hooks)) {
    if (!Array.isArray(matchers)) { out.push(finding('claude', event, String(matchers))); continue; }
    for (const m of matchers) {
      // 36t cr-2: a matcher whose hooks is not a list is a wrong-typed value, a finding, never an empty list read as no hooks.
      if (!m || typeof m !== 'object' || !Array.isArray(m.hooks)) { out.push(finding('claude', event, JSON.stringify(m && m.hooks))); continue; }
      for (const h of m.hooks) {
        const cmd = h && h.command;
        if (typeof cmd !== 'string') { out.push(finding('claude', event, cmd)); continue; }
        // rv7 N1: with an args array this is the exec form, where command is ONE executable path (a spaced path is not split).
        const execForm = Array.isArray(h.args);
        // 36t cr-3: a non-string exec arg is a wrong-typed value, a finding; dropping it would let the words after it decide the verdict.
        if (execForm && h.args.some((a) => typeof a !== 'string')) { out.push(finding('claude', event, cmd)); continue; }
        const args = execForm ? h.args : [];
        const tokens = execForm ? [cmd, ...args] : shellSplit(cmd);
        if (isBare(tokens)) out.push(finding('claude', event, cmd));
      }
    }
  }
  return out;
}

// The Antigravity shape: a plugin key holding event lists; an entry is a bare hook or a matcher group holding hooks.
export function antigravityEntries(doc) {
  const rows = [];
  for (const plugin of Object.values(doc)) {
    if (!plugin || typeof plugin !== 'object' || Array.isArray(plugin)) continue;
    for (const [event, items] of Object.entries(plugin)) {
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        const hooks = Array.isArray(item && item.hooks) ? item.hooks : [item];
        for (const h of hooks) rows.push({ event, command: h && h.command });
      }
    }
  }
  return rows;
}

function antigravityFindings(doc) {
  const out = [];
  for (const [plugin, value] of Object.entries(doc)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) { out.push(finding('antigravity', `(plugin ${plugin})`, String(value))); continue; }
    for (const [event, items] of Object.entries(value)) {
      if (!Array.isArray(items)) { out.push(finding('antigravity', event, String(items))); continue; }
      for (const item of items) {
        const hooks = Array.isArray(item && item.hooks) ? item.hooks : [item];
        for (const h of hooks) {
          const cmd = h && h.command;
          if (typeof cmd !== 'string') { out.push(finding('antigravity', event, cmd)); continue; }
          if (isBare(shellSplit(cmd))) out.push(finding('antigravity', event, cmd));
        }
      }
    }
  }
  return out;
}

// Every hook of one parsed hooks.json that is bare, or of a type the check cannot judge. A document in neither shape is one finding.
export function bareCommands(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || Object.keys(doc).length === 0) {
    return [finding('unknown', '(document)', '')];
  }
  if (doc.hooks && typeof doc.hooks === 'object' && !Array.isArray(doc.hooks)) return claudeFindings(doc);
  return antigravityFindings(doc);
}

// Every hooks.json git tracks in the tree at root, in any folder, read as JSONC (cd5 F2). Returns the files read and the findings.
export function checkTrackedHooks(root) {
  const r = spawnSync('git', ['ls-files', '-z'], {
    cwd: root, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', windowsHide: true,
    maxBuffer: 16 * 1024 * 1024, env: gitTestEnv(path.dirname(root)),
  });
  if (r.status !== 0) throw new Error(`git ls-files failed in ${root}: ${r.stderr}`);
  const files = r.stdout.split('\0').filter((p) => path.basename(p) === 'hooks.json');
  const findings = [];
  for (const rel of files) {
    for (const f of bareCommands(parseJsonc(fs.readFileSync(path.join(root, rel), 'utf8')))) {
      findings.push(`${rel}: ${f.shape} shape, event ${f.event}, command ${JSON.stringify(f.command)}`);
    }
  }
  return { files, findings };
}

const MARKER_NAME = /^ag-conductor-[0-9a-z]+\.marker$/;

// The spawn leg (cd5 F3): one Antigravity entry started as Antigravity starts it, and the problems found in what it did. Returns [] when it
// passes. A PreInvocation entry gets the camelCase payload and must write its marker into the sandbox; any other event is refused by name,
// because it needs its own payload and its own assertions before it is started.
export function spawnProblems(entry, pluginRoot, sandboxRoot) {
  if (entry.event !== 'PreInvocation') {
    throw new Error(`no test payload for event ${entry.event}: write its payload and its assertions before a ${entry.event} entry is started`);
  }
  const argv = shellSplit(entry.command);
  if (argv.length === 0) return ['empty command: nothing to start'];
  const ws = path.join(sandboxRoot, 'ws');
  fs.mkdirSync(ws, { recursive: true });
  const env = { ...process.env, HOME: sandboxRoot, USERPROFILE: sandboxRoot, TEMP: sandboxRoot, TMP: sandboxRoot, TMPDIR: sandboxRoot };
  for (const k of Object.keys(env)) if (/^CLAUDE_/i.test(k)) delete env[k];
  const payload = JSON.stringify({
    conversationId: 'cd5-conversation',
    workspacePaths: [ws],
    transcriptPath: path.join(sandboxRoot, 'transcript.jsonl'),
  });
  const r = spawnSync(argv[0], argv.slice(1), {
    cwd: pluginRoot, env, input: payload, encoding: 'utf8', timeout: 20000, killSignal: 'SIGKILL', windowsHide: true,
  });
  const problems = [];
  if (r.error) {
    problems.push(`the spawn failed: ${r.error.message}`);
  } else {
    if (r.status !== 0) problems.push(`exit ${r.status}`);
    if (r.stderr !== '') problems.push(`stderr ${JSON.stringify(r.stderr)}`);
    const out = (r.stdout || '').trim();
    if (out !== '') {
      let obj;
      try { obj = JSON.parse(out); } catch { obj = undefined; }
      // 36t cr-8: null, 0 and false parse but are not objects; they are named, never skipped as falsy.
      if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) problems.push(`stdout is not one JSON object: ${JSON.stringify(out.slice(0, 200))}`);
      else if (JSON.stringify(Object.keys(obj)) !== '["injectSteps"]') problems.push('the sanctioned output is injectSteps and nothing else');
      else if (typeof obj.injectSteps[0].ephemeralMessage !== 'string') problems.push('injectSteps[0].ephemeralMessage must be a string');
    }
  }
  const coalface = path.join(sandboxRoot, 'coalface');
  const markers = fs.existsSync(coalface) ? fs.readdirSync(coalface).filter((n) => MARKER_NAME.test(n)) : [];
  if (markers.length !== 1) problems.push(`state: expected one adapter marker in ${coalface}, found ${markers.length}`);
  return problems;
}
