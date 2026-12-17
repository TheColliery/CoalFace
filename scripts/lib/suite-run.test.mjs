// suite-run.test.mjs -- the room's suite judge (scripts/lib/suite-run.mjs) and the TAP-names MUST of testing.md: "a gate judges a test run by the TAP test names it
// expects, never by exit code and pass count alone". The planted files are written to a scratch folder under os.tmpdir() and run for real through the canon wave runner.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATUS } from './wave-run.mjs';
import { expectProblems, judgeNames, applyFloor, runSuite, runPinned, cli } from './suite-run.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const LIMITS = { heapMb: 512, fileTimeoutMs: 30000, deadlineMs: 120000, serial: true };

function scratch(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cf09a-suite-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const plant = (dir, name, body) => fs.writeFileSync(path.join(dir, name), "import test from 'node:test';\n" + body);

const GOOD = "test('first', () => {});\ntest('second', () => {});\n";
const EXIT_BEFORE = "process.exit(0);\ntest('never registered', () => {});\n";
// Three planted files: a real pass of two tests, a file that exits 0 before any test registers, a file whose run is ended by an exit(0) while its third test is still running
// (the first two have reported, the last two never do: measured on Node 24.19, TAP "# tests 2 / # pass 2" and exit 0).
const EXIT_AFTER_TWO = "test('first', () => {});\ntest('second', () => { setTimeout(() => process.exit(0), 150); });\ntest('third', async () => { await new Promise((r) => setTimeout(r, 1000)); });\ntest('fourth', () => {});\n";

test('the manifest drifts loudly: a roster file with no entry, an entry for a file outside the roster, both lists for one file, a bad floor or an empty names list are each a problem', () => {
  const files = ['a.test.mjs', 'b.test.mjs'];
  assert.deepEqual(expectProblems({ floors: { 'a.test.mjs': 2 }, names: { 'b.test.mjs': ['x'] } }, files), []);
  assert.match(expectProblems({ floors: { 'a.test.mjs': 2 }, names: {} }, files).join('|'), /b\.test\.mjs has no entry/);
  assert.match(expectProblems({ floors: { 'a.test.mjs': 2, 'c.test.mjs': 1 }, names: { 'b.test.mjs': ['x'] } }, files).join('|'), /floors names c\.test\.mjs, which is not in the roster/);
  assert.match(expectProblems({ floors: { 'a.test.mjs': 2, 'b.test.mjs': 1 }, names: { 'b.test.mjs': ['x'] } }, files).join('|'), /listed in both/);
  assert.match(expectProblems({ floors: { 'a.test.mjs': 0 }, names: { 'b.test.mjs': ['x'] } }, files).join('|'), /floor of a\.test\.mjs/);
  assert.match(expectProblems({ floors: { 'a.test.mjs': 1 }, names: { 'b.test.mjs': [] } }, files).join('|'), /names of b\.test\.mjs/);
  assert.match(expectProblems(null, files).join('|'), /"floors" object and a "names" object/);
});

test('the real manifest (scripts/test-expect.json) covers exactly the roster of scripts/test.mjs, in both directions', () => {
  const src = fs.readFileSync(path.join(repo, 'scripts', 'test.mjs'), 'utf8');
  const roster = [...src.matchAll(/^ {2}'((?:scripts|hooks)\/[^']+\.test\.(?:mjs|js))',?$/gm)].map((m) => m[1]);
  assert.ok(roster.length >= 25, `the roster read from test.mjs has only ${roster.length} files`);
  const expect = JSON.parse(fs.readFileSync(path.join(repo, 'scripts', 'test-expect.json'), 'utf8'));
  assert.deepEqual(expectProblems(expect, roster), []);
});

test('judgeNames is a multiset difference: a missing name, a name listed twice and reported once, and an unlisted extra', () => {
  assert.deepEqual(judgeNames(['a', 'b'], ['b', 'a']), { missing: [], extra: [] });
  assert.deepEqual(judgeNames(['a', 'b'], ['a']), { missing: ['b'], extra: [] });
  assert.deepEqual(judgeNames(['a', 'a'], ['a']), { missing: ['a'], extra: [] });
  assert.deepEqual(judgeNames(['a'], ['a', 'z']), { missing: [], extra: ['z'] });
});

test('applyFloor judges only a file that otherwise passed: below the floor is FAIL naming both numbers, at or above it is untouched, a red file keeps its status', () => {
  const pass = { file: 'f', status: STATUS.PASS, counts: { tests: 3 } };
  assert.equal(applyFloor(pass, 3), pass);
  const low = applyFloor(pass, 4);
  assert.equal(low.status, STATUS.FAIL);
  assert.match(low.reason, /ran 3 test\(s\), below its floor of 4/);
  const vac = { file: 'f', status: STATUS.VACUOUS, counts: null };
  assert.equal(applyFloor(vac, 4), vac);
  assert.equal(applyFloor({ file: 'f', status: STATUS.PASS, counts: null }, 1).status, STATUS.FAIL);
});

test('TAP-names MUST, layer 1 (measured): a file that calls process.exit(0) before its tests register exits 0 and the run is RED as VACUOUS', async (t) => {
  const dir = scratch(t);
  plant(dir, 'good.test.mjs', GOOD);
  plant(dir, 'early.test.mjs', EXIT_BEFORE);
  const files = ['good.test.mjs', 'early.test.mjs'];
  const run = await runSuite({ files, expect: { floors: { 'good.test.mjs': 2, 'early.test.mjs': 1 }, names: {} }, cwd: dir, ...LIMITS });
  assert.equal(run.exitCode, 1, 'the run must be red');
  const by = Object.fromEntries(run.results.map((r) => [r.file, r.status]));
  assert.deepEqual(by, { 'good.test.mjs': STATUS.PASS, 'early.test.mjs': STATUS.VACUOUS });
});

test('TAP-names MUST, layer 2 (the gap wave-run names open, closed here): a file that exits 0 in the middle of its run reads PASS to the runner and is FAIL against its floor', async (t) => {
  const dir = scratch(t);
  plant(dir, 'mid.test.mjs', EXIT_AFTER_TWO);
  const blind = await runSuite({ files: ['mid.test.mjs'], expect: { floors: { 'mid.test.mjs': 2 }, names: {} }, cwd: dir, ...LIMITS });
  assert.equal(blind.results[0].status, STATUS.PASS, 'control: with a floor of 2 the runner alone cannot see the test that never reported');
  assert.equal(blind.exitCode, 0);
  const judged = await runSuite({ files: ['mid.test.mjs'], expect: { floors: { 'mid.test.mjs': 4 }, names: {} }, cwd: dir, ...LIMITS });
  assert.equal(judged.exitCode, 1);
  assert.equal(judged.results[0].status, STATUS.FAIL);
  assert.match(judged.results[0].reason, /below its floor of 4/);
});

test('TAP-names MUST, layer 3: a file listed in the names manifest must report every listed top-level name; a missing one is FAIL, an unlisted one is reported and not a failure', async (t) => {
  const dir = scratch(t);
  plant(dir, 'named.test.mjs', GOOD);
  const ok = await runSuite({ files: ['named.test.mjs'], expect: { floors: {}, names: { 'named.test.mjs': ['first', 'second'] } }, cwd: dir, ...LIMITS });
  assert.equal(ok.exitCode, 0);
  assert.deepEqual(ok.extras, {});
  const missing = await runSuite({ files: ['named.test.mjs'], expect: { floors: {}, names: { 'named.test.mjs': ['first', 'second', 'third'] } }, cwd: dir, ...LIMITS });
  assert.equal(missing.exitCode, 1);
  assert.match(missing.results[0].reason, /expected test name\(s\) missing: third/);
  const extra = await runSuite({ files: ['named.test.mjs'], expect: { floors: {}, names: { 'named.test.mjs': ['first'] } }, cwd: dir, ...LIMITS });
  assert.equal(extra.exitCode, 0);
  assert.deepEqual(extra.extras, { 'named.test.mjs': ['second'] });
  plant(dir, 'mid.test.mjs', EXIT_AFTER_TWO);
  const gone = await runSuite({ files: ['mid.test.mjs'], expect: { floors: {}, names: { 'mid.test.mjs': ['first', 'second', 'third', 'fourth'] } }, cwd: dir, ...LIMITS });
  assert.equal(gone.exitCode, 1, 'a test that vanished mid-run is a missing name');
});

test('runPinned returns the top-level names of a passing file, which wave-run keeps only for a failing one', async (t) => {
  const dir = scratch(t);
  plant(dir, 'named.test.mjs', GOOD);
  const { result, names } = await runPinned({ file: 'named.test.mjs', cwd: dir, env: process.env, heapMb: 512, fileTimeoutMs: 30000, deadlineMs: 60000 });
  assert.equal(result.status, STATUS.PASS);
  assert.deepEqual(names, ['first', 'second']);
});

test('runPinned hands its child no GIT_* name, whatever env the caller passes (a GIT_DIR from a linked worktree hook re-points a fixture at the real repository)', async (t) => {
  const dir = scratch(t);
  plant(dir, 'gitname.test.mjs', "import assert from 'node:assert/strict';\ntest('no git name', () => {\n  assert.equal(process.env.GIT_DIR, undefined);\n  assert.equal(process.env.git_index_file, undefined);\n});\n");
  const env = { ...process.env, GIT_DIR: 'C:/planted', git_index_file: 'C:/planted/index' };
  const { result } = await runPinned({ file: 'gitname.test.mjs', cwd: dir, env, heapMb: 512, fileTimeoutMs: 30000, deadlineMs: 60000 });
  assert.equal(result.status, STATUS.PASS, result.detail || '');
});

test('an invalid manifest stops the run before any child starts (exit 1, the problems named)', async (t) => {
  const dir = scratch(t);
  plant(dir, 'a.test.mjs', GOOD);
  const run = await runSuite({ files: ['a.test.mjs'], expect: { floors: {}, names: {} }, cwd: dir, ...LIMITS });
  assert.equal(run.exitCode, 1);
  assert.equal(run.results.length, 0);
  assert.match(run.problems.join('|'), /a\.test\.mjs has no entry/);
});

test('scripts/test.mjs is wired to the judge with the room numbers: finite heap, per-test clock, per-file clock and whole-run deadline, and the manifest path', () => {
  const src = fs.readFileSync(path.join(repo, 'scripts', 'test.mjs'), 'utf8');
  const m = /const LIMITS = \{ heapMb: (\d+), fileTimeoutMs: (\d+), deadlineMs: (\d+), fileClockMs: (\d+) \};/.exec(src);
  assert.ok(m, 'scripts/test.mjs carries its LIMITS line');
  const [heap, perTest, deadline, perFile] = m.slice(1).map(Number);
  assert.equal(heap, 2048);
  // 29ix part 2, from the CI readings (PR run 44353088147, Node 22): secret-gate.test.mjs was cut at the 240 s per-file clock on windows-latest twice (240.1 s, job 134973769444;
  // 240.2 s, job 134977563923), about 45 of 56 tests done, so its real time is over 240 s; the same file ran 225.5 s on ubuntu and 158 s on macos. The clock per test must clear that cut with headroom.
  assert.ok(perTest >= 480000, 'the clock per test clears the Windows Node 22 cut of secret-gate.test.mjs at 240 s (CI run 44353088147), with headroom');
  assert.ok(perFile > perTest && perFile < deadline, 'a file clock above the per-test clock and below the whole-run deadline');
  assert.ok(deadline > perFile && deadline <= 15 * 60 * 1000, 'the whole-run deadline sits under the gate job timeout-minutes 15 (900000 ms)');
  assert.match(src, /expectFile: 'scripts\/test-expect\.json'/);
  assert.match(src, /import\('\.\/lib\/suite-run\.mjs'\)/);
});

// cli(): the entry point scripts/test.mjs calls. A temp "repo" stands in for the room.
function cliIn(dir, { tests, argv = [], env = process.env, expect = null } = {}) {
  if (expect) fs.writeFileSync(path.join(dir, 'test-expect.json'), JSON.stringify(expect));
  const lines = { out: [], err: [] };
  const io = { out: (s) => lines.out.push(String(s)), err: (s) => lines.err.push(String(s)) };
  return cli({ repo: dir, tests, dirs: ['.'], expectFile: 'test-expect.json', argv, limits: { heapMb: 512, fileTimeoutMs: 30000, deadlineMs: 120000, serial: true }, env, io }).then((code) => ({ code, ...lines }));
}

test('cli: the children get the GIT_* family stripped (any case) and the heap cap, whatever the caller env holds', async (t) => {
  const dir = scratch(t);
  plant(dir, 'env.test.mjs', "import assert from 'node:assert/strict';\ntest('child env', () => {\n  assert.equal(process.env.GIT_DIR, undefined);\n  assert.equal(process.env.git_index_file, undefined);\n  assert.match(process.env.NODE_OPTIONS, /--max-old-space-size=512/);\n});\n");
  const r = await cliIn(dir, { tests: ['env.test.mjs'], env: { ...process.env, NODE_OPTIONS: '', GIT_DIR: 'C:/planted', git_index_file: 'C:/planted/index' }, expect: { floors: { 'env.test.mjs': 1 }, names: {} } });
  assert.equal(r.code, 0, r.out.join('\n') + r.err.join('\n'));
});

test('cli: a listed file that is missing and a test file on disk that is not listed are each a red run before any child starts', async (t) => {
  const dir = scratch(t);
  plant(dir, 'a.test.mjs', GOOD);
  const missing = await cliIn(dir, { tests: ['a.test.mjs', 'gone.test.mjs'], expect: { floors: { 'a.test.mjs': 2, 'gone.test.mjs': 1 }, names: {} } });
  assert.equal(missing.code, 1);
  assert.match(missing.err.join('\n'), /1 listed test file\(s\) MISSING — gone\.test\.mjs/);
  plant(dir, 'orphan.test.mjs', GOOD);
  const orphan = await cliIn(dir, { tests: ['a.test.mjs'], expect: { floors: { 'a.test.mjs': 2 }, names: {} } });
  assert.equal(orphan.code, 1);
  assert.match(orphan.err.join('\n'), /1 on-disk test\(s\) NOT in the suite — \.\/orphan\.test\.mjs|NOT in the suite/);
});

test('cli: a green run prints the summary line and the per-test totals; an unknown argument is usage (64)', async (t) => {
  const dir = scratch(t);
  plant(dir, 'a.test.mjs', GOOD);
  const ok = await cliIn(dir, { tests: ['a.test.mjs'], expect: { floors: { 'a.test.mjs': 2 }, names: {} } });
  assert.equal(ok.code, 0);
  assert.match(ok.out.join('\n'), /wave-run: 1 file · pass 1 · fail 0/);
  assert.match(ok.out.join('\n'), /test runner: 2 test\(s\) · pass 2 · skipped 0/);
  const bad = await cliIn(dir, { tests: ['a.test.mjs'], argv: ['--bogus'], expect: { floors: { 'a.test.mjs': 2 }, names: {} } });
  assert.equal(bad.code, 64);
});

// 16e R3 (T6): a pinned file runs one child at a time after the waves, and its only clock was the whole-run deadline, so one that hangs before its first test (no test, so
// --test-timeout never fires) held the rest of the run until the deadline and starved the next pinned file into NOT-RUN. The per-file clock now bounds it too.
// 16f item 3 (E1 t133 finding 5): the pinned children see the scratch folder as HOME, USERPROFILE and the temp folders, never the operator's own.
const sandboxEnv = (dir) => ({ ...process.env, HOME: dir, USERPROFILE: dir, TEMP: dir, TMP: dir, TMPDIR: dir });
const HANG_BEFORE_TEST = "setInterval(() => {}, 1000);\nawait new Promise(() => {});\ntest('never registered', () => {});\n";
// 29mm: the good file (one node start and two tests, about 0.2 s on a quiet box) gets 6000 ms, not 1500: a loaded box stretched its start past 1.5 s and
// failed it with nothing wrong in the behaviour held (scratchpad/29mm/cd-flake.txt). The hang is still killed by the clock, which now reads 6000 ms.
test('a pinned file that hangs before its first test is killed at the file clock; the next pinned file still runs', async (t) => {
  const dir = scratch(t);
  plant(dir, 'hang.test.mjs', HANG_BEFORE_TEST);
  plant(dir, 'after.test.mjs', GOOD);
  const run = await runSuite({
    files: ['hang.test.mjs', 'after.test.mjs'], expect: { floors: {}, names: { 'hang.test.mjs': ['never registered'], 'after.test.mjs': ['first', 'second'] } },
    cwd: dir, env: sandboxEnv(dir), heapMb: 512, fileTimeoutMs: 30000, deadlineMs: 20000, fileClockMs: 6000,
  });
  const [hang, after] = run.results;
  assert.notEqual(hang.status, STATUS.PASS);
  assert.match(String(hang.reason), /file clock \(6000 ms\)/, 'the kill names the clock that fired');
  assert.equal(after.status, STATUS.PASS, 'the next pinned file was not starved into NOT-RUN');
  assert.equal(run.exitCode, 1);
});

// 29da: a skipped test is named on stdout, one SKIPPED line per skipped leg, before the summary line (the canon's CLI prints the same, skippedLines in wave-run.mjs).
test('cli: a skipped leg beside a real pass prints its SKIPPED line before the summary line -- RED before 2026-11-07c', async (t) => {
  const dir = scratch(t);
  plant(dir, 'skip.test.mjs', "test('runs', () => {});\ntest('platform leg', { skip: 'not on this platform' }, () => {});\n");
  const r = await cliIn(dir, { tests: ['skip.test.mjs'], expect: { floors: { 'skip.test.mjs': 2 }, names: {} } });
  assert.equal(r.code, 0, r.out.join('\n') + r.err.join('\n'));
  const skipAt = r.out.findIndex((l) => l === 'SKIPPED skip.test.mjs: "platform leg"');
  const summaryAt = r.out.findIndex((l) => l.startsWith('wave-run:'));
  assert.ok(skipAt >= 0, `no SKIPPED line on stdout: ${r.out.join(' | ')}`);
  assert.ok(summaryAt > skipAt, 'the SKIPPED line comes before the summary line');
});

// 29ix: a slow file prints its own wall time on BOTH paths: the waved file (its start and exit events) and the pinned file (runPinned's own clock).
import * as judge from './suite-run.mjs';

test('a slow file reports its own wall time through onFileTime on both paths, the waved file and the pinned one', async (t) => {
  const dir = scratch(t);
  plant(dir, 'waved.test.mjs', "test('slow waved', async () => { await new Promise((r) => setTimeout(r, 400)); });\n");
  plant(dir, 'pinned.test.mjs', "test('slow pinned', async () => { await new Promise((r) => setTimeout(r, 400)); });\n");
  const times = new Map();
  const run = await runSuite({
    files: ['waved.test.mjs', 'pinned.test.mjs'], expect: { floors: { 'waved.test.mjs': 1 }, names: { 'pinned.test.mjs': ['slow pinned'] } },
    cwd: dir, env: sandboxEnv(dir), heapMb: 512, fileTimeoutMs: 30000, deadlineMs: 60000, serial: true,
    onFileTime: (file, ms) => times.set(file, ms),
  });
  assert.equal(run.exitCode, 0, JSON.stringify(run.results.map((r) => [r.name, r.status, r.reason])));
  assert.ok(times.get('waved.test.mjs') >= 350, `waved file time was ${times.get('waved.test.mjs')}`);
  assert.ok(times.get('pinned.test.mjs') >= 350, `pinned file time was ${times.get('pinned.test.mjs')}`);
});

test('slowLine prints a TIME line at or over the threshold and nothing under it, with the threshold a named constant', () => {
  assert.equal(judge.SLOW_FILE_LOG_MS, 30000);
  assert.equal(judge.slowLine('a.test.mjs', 29999), null);
  assert.equal(judge.slowLine('a.test.mjs', 30000), 'TIME a.test.mjs 30.0 s');
  assert.equal(judge.slowLine('a.test.mjs', 82123), 'TIME a.test.mjs 82.1 s');
  assert.equal(judge.slowLine('a.test.mjs', 500, 400), 'TIME a.test.mjs 0.5 s');
});
