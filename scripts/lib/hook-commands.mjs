// 35a cd4: the bare-interpreter check and the spawn leg of a hooks.json file, as Antigravity starts it.
// Two shapes of hooks.json are read: the Claude Code shape {"hooks":{<event>:[{"hooks":[{type,command,args}]}]}} and the Antigravity
// shape {"<plugin>":{<event>:[{type,command}|{matcher,hooks:[...]}]}}. A bare interpreter (node, bash, python, ...) with no script
// named is a finding: Antigravity starts it with the hook payload on stdin, and the interpreter reads the JSON as a program.
// Zero-dep (Phoenix #2): node builtins only.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const BARE_INTERPRETERS = ['node', 'node.exe', 'bash', 'sh', 'python', 'python3', 'pwsh', 'powershell'];

// A command string split as a POSIX shell would split it for an argv array: whitespace separates tokens, single and double
// quotes group (no escapes: the house's command strings use neither). Throws on an unterminated quote.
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

// The Claude Code shape: every command with its args, one row per hook.
function claudeRows(doc) {
  const rows = [];
  for (const [event, matchers] of Object.entries(doc.hooks)) {
    for (const m of Array.isArray(matchers) ? matchers : []) {
      for (const h of Array.isArray(m && m.hooks) ? m.hooks : []) {
        rows.push({ shape: 'claude', event, command: h.command, args: h.args });
      }
    }
  }
  return rows;
}

// The Antigravity shape: a plugin key holding event lists; an entry is a bare hook or a matcher group holding hooks.
export function antigravityEntries(doc) {
  const rows = [];
  for (const plugin of Object.values(doc)) {
    if (!plugin || typeof plugin !== 'object') continue;
    for (const [event, items] of Object.entries(plugin)) {
      for (const item of Array.isArray(items) ? items : []) {
        const hooks = Array.isArray(item && item.hooks) ? item.hooks : [item];
        for (const h of hooks) rows.push({ shape: 'antigravity', event, command: h && h.command });
      }
    }
  }
  return rows;
}

// Every hook of the document that names no script. A document in neither shape is one finding of its own, never a pass.
export function bareCommands(doc) {
  const isClaude = doc && typeof doc.hooks === 'object' && doc.hooks !== null && !Array.isArray(doc.hooks);
  if (!isClaude && !(doc && typeof doc === 'object' && !Array.isArray(doc))) {
    return [{ shape: 'unknown', event: '(document)', command: '' }];
  }
  if (isClaude) {
    return claudeRows(doc).filter((r) => {
      if (!BARE_INTERPRETERS.includes(baseLower(r.command))) return false;
      return !(Array.isArray(r.args) && r.args.some((a) => typeof a === 'string' && a.length > 0));
    });
  }
  return antigravityEntries(doc).filter((r) => {
    if (typeof r.command !== 'string') return true;
    const tokens = shellSplit(r.command);
    return BARE_INTERPRETERS.includes(baseLower(tokens[0] ?? '')) && tokens.length < 2;
  });
}

// Runs one Antigravity command entry the way Antigravity starts a hook: the argv from shellSplit (no shell), the plugin folder as the
// working folder, a PreInvocation payload on stdin (the camelCase fields the adapter documents), and a sandbox for every
// temp and home variable (hooks-safety section 7). The CLAUDE_* variables are removed. Returns the spawnSync result.
export function runAntigravityEntry(command, pluginRoot, sandboxRoot) {
  const argv = shellSplit(command);
  const ws = path.join(sandboxRoot, 'ws');
  fs.mkdirSync(ws, { recursive: true });
  const env = { ...process.env, HOME: sandboxRoot, USERPROFILE: sandboxRoot, TEMP: sandboxRoot, TMP: sandboxRoot, TMPDIR: sandboxRoot };
  for (const k of Object.keys(env)) if (/^CLAUDE_/i.test(k)) delete env[k];
  const payload = JSON.stringify({
    conversationId: 'cd4-conversation',
    workspacePaths: [ws],
    transcriptPath: path.join(sandboxRoot, 'transcript.jsonl'),
  });
  return spawnSync(argv[0], argv.slice(1), {
    cwd: pluginRoot,
    env,
    input: payload,
    encoding: 'utf8',
    timeout: 20000,
    killSignal: 'SIGKILL',
    windowsHide: true,
  });
}
