#!/usr/bin/env node
// CoalFace admission: the thresholds for the machine reading come from the config itself, never from the agent's
// command line. The agent runs THIS script; it reads the two keys, keeps an in-range integer, and runs machine-reading.mjs
// with them as an argv array (no shell, a timeout). A value from a cloned repo's config never becomes shell text.
//   node "<skill dir>/scripts/admission.mjs" [--running <n>] [--json]
// Exit codes are the reader's, passed through: 0 BREATHE · 1 WAIT · 2 could not read · 64 usage.
// Keys: admitCpuBusyMaxPct (1-100, default 80) and admitMemFreeMinPct (0-99, default 10). Anything else is ignored and
// the default stands. A project file may only TIGHTEN: CPU max = min(global-or-default, project); mem min = max(global-or-
// default, project). A link at the config, or at a folder above it under its level, is not read (the containment the hook
// applies: the literal location only).
// The folders come from project-walk.cjs, the one walk the hook and configure.mjs also ask. What this file keeps: the candidate list, the config readers (the pin, the bounded read, the JSONC strip) and the reader call; only the walk is shared. Inside home: the nearest level up to home;
// outside home the one project folder (a runner-owned .git decides it). The same 1 MiB bound, JSONC strip and prototype guard as the hook.
// The agent-dir order is the hook's on Claude Code; named divergence: this script cannot tell which agent runs it, so on Antigravity a
// project with both a .claude and an .agents config reads .claude's, where the hook reads .agents'. The readers here are this file's own copies
// because the skill folder ships without hooks/ (the claude.ai ZIP, a file-copy install).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { DEFAULTS } from './machine-reading.mjs';

// The one project walk (project-walk.cjs), the same one the conductor hook and configure.mjs ask.
const { projectLevels, notReadLine } = createRequire(import.meta.url)('./project-walk.cjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const READER = path.join(HERE, 'machine-reading.mjs');
const AGENT_DIRS = ['claude', 'agents', 'gemini']; // the conductor's AGENT_DIR_ORDER, the same three
const KEY_RANGE = { admitCpuBusyMaxPct: [1, 100], admitMemFreeMinPct: [0, 99] };
export const MAX_CONFIG_BYTES = 1024 * 1024;
const READER_TIMEOUT_MS = 120000;
const EXIT_ERROR = 2;
const EXIT_USAGE = 64;

// String-aware JSONC strip, the conductor's parseJsonc: a value ending in a backslash before a later // must not desync
// the stripper, and __proto__ / constructor / prototype are dropped on parse. Returns the parsed object, or null.
function parseJsonc(text) {
  try {
    const clean = String(text).replace(/"(?:\\[\s\S]|[^"\\])*(?:"|\\?$)|\/\/.*|\/\*[\s\S]*?(\*\/|$)/g, (m, close) => (m[0] === '"' || (m[1] === '*' && close !== '*/') ? m : ''));
    const p = JSON.parse(clean, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));
    return p && typeof p === 'object' && !Array.isArray(p) ? p : null;
  } catch { return null; }
}

// ino 0 on either side means the volume reports no file identity: the compare is skipped, as the old name check was. (The same helper as the hook's.)
function sameFileId(a, b) {
  return a.ino === 0n || b.ino === 0n || (a.dev === b.dev && a.ino === b.ino);
}

// The pin of a PROJECT candidate and the identity it takes, the same logic as hooks/coalface-conductor.js's pinProjectFile. The lstat is taken BEFORE the realpath, so a name replaced after the realpath is refused by the reader's compare. Returns null when refused (fail closed).
export function pinProjectFile(lvl, file) {
  try {
    if (typeof lvl !== 'string' || typeof file !== 'string' || !lvl || !file) return null;
    const rel = path.relative(lvl, file);
    if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
    const id = fs.lstatSync(file, { bigint: true });
    if (id.isSymbolicLink()) return null; // a link at the name is never admitted; a directory is the reader's own refusal (EISDIR), never this one
    return fs.realpathSync.native(file) === path.join(fs.realpathSync.native(lvl), rel) ? id : null;
  } catch { return null; }
}

// One descriptor: the file type and the size are judged on it, then the same descriptor is read. Unreadable = null.
// A PINNED read compares its lstat and its opened handle with the identity the pin took; a link at the name is unreadable (the pin never admits one).
// Without a pin (the global config) the name's own identity is judged and a link is followed, as before. A file swapped in after the pin is unreadable (null), the
// same path a failed read takes. The lstat and the open of the name stay in this one function.
// A folder in the chain swapped for a link after the pin is followed by the open; the compare refuses it when the link leads to a different file.
function readConfig(file, pin) {
  try {
    const named = fs.lstatSync(file, { bigint: true });
    let expected;
    if (pin) {
      if (named.isSymbolicLink() || !sameFileId(named, pin)) return null;
      expected = pin;
    } else {
      expected = named.isSymbolicLink() ? fs.statSync(file, { bigint: true }) : named;
    }
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
    let text;
    try {
      const id = fs.fstatSync(fd, { bigint: true });
      if (!sameFileId(id, expected)) return null;
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.size > MAX_CONFIG_BYTES) return null;
      const buf = Buffer.alloc(st.size);
      let got = 0;
      while (got < st.size) {
        const n = fs.readSync(fd, buf, got, st.size - got, got);
        if (n === 0) break;
        got += n;
      }
      text = buf.subarray(0, got).toString('utf8');
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    } finally {
      fs.closeSync(fd);
    }
    return parseJsonc(text);
  } catch { return null; }
}

// The candidate list for one level, the conductor's order: canonical per agent dir, nested legacy per agent dir, root legacy.
function candidatesFor(dir) {
  return [
    ...AGENT_DIRS.map((d) => path.join(dir, `.${d}`, 'coal', 'coalface.json')),
    ...AGENT_DIRS.map((d) => path.join(dir, `.${d}`, '.coalface.json')),
    path.join(dir, '.coalface.json'),
  ];
}

// The project config the walk chooses: the folders come from projectLevels (project-walk.cjs), nearest first, the candidate order of each level as the
// hook has it. { file, dir } or nulls. Home's own config is the GLOBAL one and is never a level.
export function findProjectFile({ cwd, home, projectDir = null }) {
  for (const dir of projectLevels({ cwd, home, projectDir }).levels) {
    for (const c of candidatesFor(dir)) if (fs.existsSync(c)) return { file: c, dir };
  }
  return { file: null, dir: null };
}

// The literal-location pin the hook uses: the candidate's realpath must be exactly the level's realpath joined with the
// candidate's relative path. Only the candidate is canonicalised; the expectation is the hand-joined literal. Fail closed.
export function containedProjectFile(lvl, file) {
  return pinProjectFile(lvl, file) !== null;
}

// An integer in range, or undefined (ignored: the default or the other layer stands).
function keyValue(cfg, key) {
  if (!cfg) return undefined;
  const v = cfg[key];
  const [min, max] = KEY_RANGE[key];
  return Number.isInteger(v) && v >= min && v <= max ? v : undefined;
}

// The stricter of the global and the project value. The schema default stands in for an absent global.
export function thresholdsFrom({ globalCfg = null, projectCfg = null } = {}) {
  const cpuG = keyValue(globalCfg, 'admitCpuBusyMaxPct') ?? DEFAULTS.cpuMaxPct;
  const memG = keyValue(globalCfg, 'admitMemFreeMinPct') ?? DEFAULTS.memMinPct;
  const cpuP = keyValue(projectCfg, 'admitCpuBusyMaxPct');
  const memP = keyValue(projectCfg, 'admitMemFreeMinPct');
  return {
    cpuMaxPct: cpuP === undefined ? cpuG : Math.min(cpuG, cpuP),
    memMinPct: memP === undefined ? memG : Math.max(memG, memP),
  };
}

// The whole read: the thresholds the reader will run with, and the project file the walk chose (null when none).
export function readThresholds({ cwd = process.cwd(), home = os.homedir(), projectDir = process.env.CLAUDE_PROJECT_DIR } = {}) {
  const globalCfg = readConfig(path.join(home, '.claude', '.coalface.json'));
  const hit = findProjectFile({ cwd, home, projectDir });
  const projectPin = hit.file && fs.existsSync(hit.file) ? pinProjectFile(hit.dir, hit.file) : null; // the identity is taken by the pin
  const projectCfg = projectPin ? readConfig(hit.file, projectPin) : null;
  return { ...thresholdsFrom({ globalCfg, projectCfg }), file: hit.file };
}

const USAGE_LINE = 'usage: node admission.mjs [--running N] [--json]\n';

// The reader's integer rule and range, copied from machine-reading.mjs intIn and parseArgs (its lines 140-159): an integer
// string, in range. Kept here because the reader does not export it, and the reader's own range is the one that binds.
function intIn(raw, min, max) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n >= min && n <= max ? n : null;
}

// The caller's argv is answered against THIS engine's own allow-list (--running N, --json, -h/--help; the reader's usage offers
// --cpu-max and --mem-min, which the engine refuses). A refusal is { error, usage } with no args, so nothing is spawned.
// The reader's argv is built ONLY from parsed values, never by spreading the caller's list. `usage` says whether the engine's
// usage line follows the error: the --cpu-max / --mem-min refusal keeps its one-line message.
export function readerArgs(argv, t) {
  const seen = new Set();
  let running = null;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') return { help: true };
    if (seen.has(a)) return { error: `${a} given twice; give it once`, usage: true };
    seen.add(a);
    if (a === '--json') json = true;
    else if (a === '--running') {
      const n = intIn(argv[++i], 0, 1000000);
      if (n === null) return { error: '--running needs an integer 0-1000000', usage: true };
      running = n;
    } else if (a === '--cpu-max' || a === '--mem-min') {
      // The thresholds are the engine's to pass, never the caller's: a caller that tries to set them is a usage error.
      return { error: '--cpu-max and --mem-min come from the config, not the command line (read it: references/admission-control.md)', usage: false };
    } else return { error: `unknown argument: ${a}`, usage: true };
  }
  const args = [READER, '--cpu-max', String(t.cpuMaxPct), '--mem-min', String(t.memMinPct)];
  if (running !== null) args.push('--running', String(running));
  if (json) args.push('--json');
  return { args };
}

function main(argv) {
  const t = readThresholds();
  const parsed = readerArgs(argv, t);
  if (parsed.help) {
    process.stdout.write('admission: reads the two thresholds from the config, then reads the machine now.\nusage: node admission.mjs [--running N] [--json]\n  Exit 0 = BREATHE, 1 = WAIT, 2 = could not read, 64 = usage error.\n');
    return;
  }
  if (parsed.error) {
    process.stderr.write(`admission: ${parsed.error}\n${parsed.usage ? USAGE_LINE : ''}`);
    process.exitCode = EXIT_USAGE;
    return;
  }
  const line = notReadLine({ cwd: process.cwd(), home: os.homedir(), projectDir: process.env.CLAUDE_PROJECT_DIR, hasConfig: (dir) => candidatesFor(dir).some((c) => fs.existsSync(c)) });
  if (line) process.stderr.write(`admission: ${line}\n`); // the project config this run does not read: say so; stdout and the exit code are unchanged
  const r = spawnSync(process.execPath, parsed.args, {
    encoding: 'utf8', timeout: READER_TIMEOUT_MS, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.error || r.status === null) {
    process.stderr.write(`admission: could not run the machine reading (${r.error && r.error.code ? r.error.code : 'no exit code'}). Treat the machine as unmeasured.\n`);
    process.exitCode = EXIT_ERROR;
    return;
  }
  process.stdout.write(r.stdout || '');
  process.stderr.write(r.stderr || '');
  process.exitCode = r.status;
}

// Both sides real: node realpaths the module, argv[1] keeps a link's spelling, and a missed match here exits 0 unread.
function runAsMain() {
  try { return fs.realpathSync.native(process.argv[1]) === fs.realpathSync.native(fileURLToPath(import.meta.url)); } catch { return false; }
}

if (process.argv[1] && runAsMain()) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`admission: could not read the config or the machine (${e && e.code ? e.code : 'error'}). Treat the machine as unmeasured, one unit at a time.\n`);
    process.exitCode = EXIT_ERROR;
  }
}
