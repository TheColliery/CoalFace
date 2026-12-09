// 44c cd2 (rv2 F-1): admission.mjs answers its own caller's argv against its own allow-list, and spawns the reader ONLY from parsed values.
// The reader's usage offers --cpu-max and --mem-min, which admission refuses, so an unknown flag must come back as admission's own error.
// The namespace import keeps each leg failing on its own until readerArgs exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as admission from '../skills/coalface/scripts/admission.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(HERE, '..', 'skills', 'coalface', 'scripts');
const ENGINE = path.join(SKILL, 'admission.mjs');
const READER = path.join(SKILL, 'machine-reading.mjs');
const SPAWN_TIMEOUT_MS = 60000;
const T = { cpuMaxPct: 80, memMinPct: 10 };
const CONFIG_REFUSAL = 'admission: --cpu-max and --mem-min come from the config, not the command line (read it: references/admission-control.md)';

// The reader's argv for thresholds 80 and 10, then the caller's real flags after it.
const reader = (...flags) => [READER, '--cpu-max', '80', '--mem-min', '10', ...flags];

function readerArgsOf(argv) {
  assert.equal(typeof admission.readerArgs, 'function', 'admission.mjs exports no readerArgs(argv, thresholds) yet');
  return admission.readerArgs(argv, T);
}

// Every refusal is { error } with no args: the spawn list is never built for a call that is refused.
function assertRefused(argv, pattern) {
  const r = readerArgsOf(argv);
  assert.equal(r.args, undefined, `a refused call built a reader argv: ${JSON.stringify(r.args)}`);
  assert.equal(typeof r.error, 'string', `no error for ${JSON.stringify(argv)}: ${JSON.stringify(r)}`);
  if (pattern) assert.match(r.error, pattern);
}

// A sandbox HOME, so no real user config is read and the engine's walk stops inside it.
function sandbox(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-argv-home-'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-argv-cwd-'));
  t.after(() => {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(cwd, { recursive: true, force: true });
  });
  return { home, cwd, env: { ...process.env, HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home } };
}

const runEngine = (s, args) => spawnSync(process.execPath, [ENGINE, ...args], {
  cwd: s.cwd, env: s.env, encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, windowsHide: true,
});

// ---------------------------------------------------------------- refusals: the caller's flag is not on the engine's list

test('an unknown flag is refused by the engine itself, not passed on to the reader', () => {
  assertRefused(['--bogus'], /^unknown argument: --bogus$/);
});

test('the = form of a real flag is refused, not read as the flag with a value', () => {
  assertRefused(['--running=2'], /^unknown argument: --running=2$/);
  assertRefused(['--json=1'], /^unknown argument: --json=1$/);
});

test('--cpu-max and --mem-min keep the refusal that says they come from the config', () => {
  assertRefused(['--cpu-max', '99'], null);
  assert.equal(readerArgsOf(['--cpu-max', '99']).error, CONFIG_REFUSAL.replace(/^admission: /, ''));
  assert.equal(readerArgsOf(['--mem-min', '1']).error, CONFIG_REFUSAL.replace(/^admission: /, ''));
});

test('a bare word is an unknown argument', () => {
  assertRefused(['extra'], /^unknown argument: extra$/);
});

test('--running with no value, a non-integer, a negative or an out-of-range value is refused by the engine', () => {
  for (const argv of [['--running'], ['--running', 'x'], ['--running', '-1'], ['--running', '1000001'], ['--running', '1.5'], ['--running', '1e3'], ['--running', '--json']]) {
    assertRefused(argv, /^--running needs an integer 0-1000000$/);
  }
});

test('a repeated flag is refused, whether it takes a value or not', () => {
  assertRefused(['--running', '1', '--running', '2'], /given twice/);
  assertRefused(['--json', '--json'], /given twice/);
});

// ---------------------------------------------------------------- accepted: each real flag gives the exact reader argv

test('no flags: the reader runs with the two thresholds and nothing else', () => {
  assert.deepEqual(readerArgsOf([]).args, reader());
});

test('--running 0, 3 and 1000000 each pass the value through as a string', () => {
  for (const n of ['0', '3', '1000000']) {
    assert.deepEqual(readerArgsOf(['--running', n]).args, reader('--running', n));
  }
});

test('--json alone passes --json', () => {
  assert.deepEqual(readerArgsOf(['--json']).args, reader('--json'));
});

test('--running and --json together give one fixed order, whichever the caller typed first', () => {
  assert.deepEqual(readerArgsOf(['--running', '2', '--json']).args, reader('--running', '2', '--json'));
  assert.deepEqual(readerArgsOf(['--json', '--running', '2']).args, reader('--running', '2', '--json'));
});

// ---------------------------------------------------------------- help: printed by the engine, never spawned

test('-h and --help return a help result with no reader argv', () => {
  for (const argv of [['-h'], ['--help']]) {
    const r = readerArgsOf(argv);
    assert.equal(r.help, true, `${argv[0]} did not ask for help: ${JSON.stringify(r)}`);
    assert.equal(r.args, undefined);
  }
});

// ---------------------------------------------------------------- the real engine, end to end (one spawn each)

test('a bogus flag on the command line gets the engine\'s own error and usage, exit 64, and no reader text', (t) => {
  const r = runEngine(sandbox(t), ['--bogus']);
  assert.equal(r.status, 64, `exit ${r.status}, expected 64: ${r.stderr}`);
  assert.match(r.stderr, /^admission: unknown argument: --bogus$/m);
  assert.doesNotMatch(r.stderr, /machine-reading:/);
  assert.doesNotMatch(r.stderr, /--cpu-max N/);
  assert.equal(r.stdout, '', 'a reading was printed for a refused call');
});

test('--running 2 --json gives the reader\'s JSON verdict, exit 0 or 1, never a usage error', (t) => {
  const r = runEngine(sandbox(t), ['--running', '2', '--json']);
  let j = null;
  try { j = JSON.parse(r.stdout); } catch { /* no reading */ }
  assert.ok(j, `no JSON reading on stdout (exit ${r.status}): ${r.stderr}`);
  assert.ok(r.status === 0 || r.status === 1, `exit ${r.status}, expected 0 (BREATHE) or 1 (WAIT): ${r.stderr}`);
  assert.deepEqual(j.thresholds, T, 'the reader ran with thresholds other than the config defaults');
});

test('-h prints the engine\'s own usage on stdout and exits 0 without a reading', (t) => {
  const r = runEngine(sandbox(t), ['-h']);
  assert.equal(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  assert.match(r.stdout, /^admission: /m);
  assert.doesNotMatch(r.stdout, /machine-reading/);
});
