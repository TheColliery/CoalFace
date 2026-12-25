// The project walk, cell by cell. One rule, read by the hook, the engine and configure.mjs: a folder outside home counts as the
// project only by a .git (in the start folder any .git; above it only one the runner owns); inside home the config decides and the walk
// stops below home. Every cell makes its folders with mkdtemp under the OS temp folder, sends HOME, USERPROFILE and the temp names into
// that folder, deletes CLAUDE_* and GIT_* names from the child, and gives every spawn a kill-timeout. The owner reads are stood in for by
// lib/owner-stand-in.cjs where a cell needs an owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const stand = require('./lib/owner-stand-in.cjs');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOM = path.resolve(HERE, '..');
const RUNNER = 1000;
const OTHER = 2000;
const SPAWN_MS = 60000;

const HOOKS = [
  ['room hook', path.join(ROOM, 'hooks', 'coalface-conductor.js')],
  ['plugin hook', path.join(ROOM, 'plugin', 'hooks', 'coalface-conductor.js')],
];
const ENGINES = [
  ['room engine', path.join(ROOM, 'skills', 'coalface', 'scripts', 'admission.mjs')],
  ['plugin engine', path.join(ROOM, 'plugin', 'skills', 'coalface', 'scripts', 'admission.mjs')],
];
const CONFIGURE = path.join(ROOM, 'scripts', 'configure.mjs');

const real = (p) => fs.realpathSync.native(p);
const mk = (p) => { fs.mkdirSync(p, { recursive: true }); return p; };
const cfg = (dir, body) => {
  const file = path.join(dir, '.claude', 'coal', 'coalface.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(body) + '\n');
  return file;
};
// A project config that is read shows itself in the output: the language lock it sets is printed, and the directive is gone. An absent word alone
// proves nothing, because a hook that failed prints nothing either.
const OFF = { coalfaceMode: 'off', language: 'th' };
function applied(out, why) {
  assert.ok(out.includes("Reply language locked to 'th'"), `the project config's language lock is printed: ${why}`);
  assert.equal(out.includes('FORCED'), false, why);
}
const norm = (p) => String(p).split('\\').join('/');

function sandbox(t) {
  const base = real(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-walk-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = mk(path.join(base, 'home'));
  // The global layer is 'on', so the hook's directive reads FORCED unless a project file applies (see the hook cells).
  mk(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', '.coalface.json'), JSON.stringify({ coalfaceMode: 'on' }) + '\n');
  const tmp = mk(path.join(base, 'tmp'));
  return { base, home, tmp, out: mk(path.join(base, 'out')) };
}

// A child environment: the sandbox's home and temp names, CLAUDE_* and GIT_* removed, the optional extras added.
function childEnv(sb, extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(CLAUDE_|GIT_)/i.test(k)) delete env[k];
  return { ...env, HOME: sb.home, USERPROFILE: sb.home, TEMP: sb.tmp, TMP: sb.tmp, TMPDIR: sb.tmp, ...extra };
}

// The owner stand-in as a preload: the uids map names which folders the runner owns (anything not listed is the runner's).
function ownerOptions(sb, uids) {
  const spec = { runner: RUNNER, uids: Object.fromEntries(Object.entries(uids).map(([p, u]) => [norm(p), u])) };
  return stand.preloadOptions(sb.base, spec);
}

// Runs a hook the way Claude Code does at session start and returns its stdout (the sanctioned channel).
function runHook(hook, cwd, env) {
  const r = spawnSync(process.execPath, [hook], {
    cwd, env, input: JSON.stringify({ hook_event_name: 'SessionStart' }), encoding: 'utf8', timeout: SPAWN_MS, windowsHide: true,
  });
  assert.equal(r.status, 0, `hook exited ${r.status}: ${r.stderr}`);
  assert.equal(r.stderr, '', 'the hook prints nothing on stderr');
  return r.stdout;
}

// A dynamic import of an ESM engine copy and the thresholds it reads for one start.
async function engineFile(engine, cwd, home, projectDir) {
  const mod = await import(pathToFileURL(engine).href);
  return mod.readThresholds({ cwd, home, projectDir });
}

// The legacy hook names its own file in the output (form 3 when the folder holds no .git).
const notRead = (old, root) => `NOT READ: ${old} is outside your home folder, so a config file there no longer marks the project; the project folder is now ${root}.`;

// ---------------------------------------------------------------- hooks: the spawned entry, from each shipped copy

// The hook cells run with the GLOBAL config at 'on' (the sandbox home's ~/.claude/.coalface.json), so the directive reads FORCED
// whenever no project config is read. A project 'off' (quieter than the global floor, so it applies) removes it. Each read cell
// therefore proves its own effect: FORCED present = the project file was NOT read, FORCED absent = it was read and applied.
for (const [label, hook] of HOOKS) {
  test(`${label}: outside home, a config above the start folder with no .git is not read (the directive stays FORCED from the global) and one NOT READ line names it`, (t) => {
    const sb = sandbox(t);
    const above = mk(path.join(sb.out, 'above'));
    cfg(above, OFF);
    const start = mk(path.join(above, 'start'));
    const out = runHook(hook, start, childEnv(sb));
    assert.ok(out.includes('FORCED'), `the folder above is not read: ${out}`);
    assert.ok(out.includes(notRead(real(above), real(start))), out);
  });

  test(`${label}: outside home, a start folder with its own config is read, and the folder above is not (the old rule picked the start folder too, so no notice)`, (t) => {
    const sb = sandbox(t);
    const above = mk(path.join(sb.out, 'above'));
    cfg(above, { coalfaceMode: 'on' });
    const start = mk(path.join(above, 'start'));
    cfg(start, OFF);
    const out = runHook(hook, start, childEnv(sb));
    applied(out, 'the start folder config (off) applies');
    assert.equal(out.includes('NOT READ'), false, out);
  });

  test(`${label}: outside home, a .git in the start folder stops the walk: the config above it is not read`, (t) => {
    const sb = sandbox(t);
    const above = mk(path.join(sb.out, 'above'));
    cfg(above, OFF);
    const start = mk(path.join(above, 'start'));
    mk(path.join(start, '.git'));
    const out = runHook(hook, start, childEnv(sb));
    assert.ok(out.includes('FORCED'), `the folder above is not read: ${out}`);
    assert.ok(out.includes(notRead(real(above), real(start))), out);
  });

  test(`${label}: outside home, a .git above the start folder that the runner owns marks the project; its config is read and the start folder's is not`, (t) => {
    const sb = sandbox(t);
    const proj = mk(path.join(sb.out, 'proj'));
    mk(path.join(proj, '.git'));
    cfg(proj, OFF);
    const start = mk(path.join(proj, 'sub'));
    cfg(start, { coalfaceMode: 'on' });
    const out = runHook(hook, start, childEnv(sb, { NODE_OPTIONS: ownerOptions(sb, {}) }));
    applied(out, `the project config (off) applies: ${out}`);
    assert.ok(out.includes(`NOT READ: ${real(start)} is outside your home folder`), out);
  });

  test(`${label}: outside home, a .git above the start folder that is not the runner's is not read; the notice says it could not be confirmed as yours`, (t) => {
    const sb = sandbox(t);
    const proj = mk(path.join(sb.out, 'proj'));
    mk(path.join(proj, '.git'));
    cfg(proj, OFF);
    const start = mk(path.join(proj, 'sub'));
    const env = childEnv(sb, { NODE_OPTIONS: ownerOptions(sb, { [real(proj)]: OTHER, [path.join(real(proj), '.git')]: OTHER }) });
    const out = runHook(hook, start, env);
    assert.ok(out.includes('FORCED'), `the folder above is not read: ${out}`);
    assert.ok(out.includes(`NOT READ: ${real(proj)} has a .git but could not be confirmed as yours`), out);
  });

  test(`${label}: outside home, where the owner of a folder cannot be confirmed, with no stand-in, a .git above the start folder does not count`, (t) => {
    const sb = sandbox(t);
    const proj = mk(path.join(sb.out, 'proj'));
    if (typeof process.getuid === 'function' && fs.lstatSync(proj).uid === process.getuid()) { t.skip('the owner read confirms the runner here (probed)'); return; }
    mk(path.join(proj, '.git'));
    cfg(proj, OFF);
    const start = mk(path.join(proj, 'sub'));
    const out = runHook(hook, start, childEnv(sb));
    assert.ok(out.includes('FORCED'), `nothing above the start folder counts: ${out}`);
    assert.ok(out.includes(`NOT READ: ${real(proj)} has a .git but could not be confirmed as yours`), out);
  });

  test(`${label}: inside home, a config between the start folder and home is read, past a .git below it`, (t) => {
    const sb = sandbox(t);
    const proj = mk(path.join(sb.home, 'proj'));
    cfg(proj, OFF);
    mk(path.join(proj, 'sub', '.git'));
    const start = mk(path.join(proj, 'sub', 'deeper'));
    const out = runHook(hook, start, childEnv(sb));
    applied(out, `the project config (off) applies: ${out}`);
    assert.equal(out.includes('NOT READ'), false, 'no notice inside home');
  });

  test(`${label}: inside home, a config above home is not read`, (t) => {
    const sb = sandbox(t);
    cfg(sb.base, OFF);
    const start = mk(path.join(sb.home, 'proj'));
    const out = runHook(hook, start, childEnv(sb));
    assert.ok(out.includes('FORCED'), `the config above home is not read: ${out}`);
    assert.equal(out.includes('LEGACY'), false, 'the walk names no config above home');
    assert.equal(out.includes('NOT READ'), false, 'no notice inside home');
  });

  test(`${label}: a start folder at home reads no project config (the global config is the only one that applies)`, (t) => {
    const sb = sandbox(t);
    cfg(sb.home, OFF);
    const out = runHook(hook, sb.home, childEnv(sb));
    assert.ok(out.includes('FORCED'), `home holds no project config for this walk: ${out}`);
    assert.equal(out.includes('NOT READ'), false, out);
  });

  test(`${label}: CLAUDE_PROJECT_DIR outside home: the project folder's config is read; with the variable unset the start folder alone is used and a NOT READ line names the folder above`, (t) => {
    const sb = sandbox(t);
    const proj = mk(path.join(sb.out, 'proj'));
    cfg(proj, OFF);
    const start = mk(path.join(proj, 'sub'));
    const withVar = runHook(hook, start, childEnv(sb, { CLAUDE_PROJECT_DIR: proj }));
    applied(withVar, `the project folder's config (off) applies: ${withVar}`);
    assert.equal(withVar.includes('NOT READ'), false, 'the variable names the project: no notice');
    const without = runHook(hook, start, childEnv(sb));
    assert.ok(without.includes('FORCED'), `without the variable the folder above is not read: ${without}`);
    assert.ok(without.includes(`NOT READ: ${real(proj)} is outside your home folder`), without);
  });

  test(`${label}: a home reached through a junction reads the same project config as the real home`, (t) => {
    const sb = sandbox(t);
    const link = path.join(sb.base, 'homelink');
    try { fs.symlinkSync(sb.home, link, 'junction'); } catch { t.skip('no junction can be made on this volume'); return; }
    const proj = mk(path.join(sb.home, 'proj'));
    cfg(proj, OFF);
    const start = mk(path.join(proj, 'sub'));
    const out = runHook(hook, start, childEnv({ ...sb, home: link }));
    applied(out, `the project config (off) applies through the link: ${out}`);
  });
}

// ---------------------------------------------------------------- engines: the same answer, in process, from each shipped copy

for (const [label, engine] of ENGINES) {
  test(`${label}: a config above the start folder with no .git is not read (thresholds stand at the defaults)`, async (t) => {
    const sb = sandbox(t);
    const above = mk(path.join(sb.out, 'above'));
    cfg(above, { admitCpuBusyMaxPct: 41 });
    const start = mk(path.join(above, 'start'));
    const r = await engineFile(engine, start, sb.home, null);
    assert.equal(r.file, null, 'no project file is chosen');
    assert.notEqual(r.cpuMaxPct, 41, 'the folder above is not read');
  });

  test(`${label}: a config in the start folder is read (positive: the threshold moves to 41)`, async (t) => {
    const sb = sandbox(t);
    const above = mk(path.join(sb.out, 'above'));
    cfg(above, { admitCpuBusyMaxPct: 90 });
    const start = mk(path.join(above, 'start'));
    const own = cfg(start, { admitCpuBusyMaxPct: 41 });
    const r = await engineFile(engine, start, sb.home, null);
    assert.equal(r.file, own);
    assert.equal(r.cpuMaxPct, 41);
  });

  test(`${label}: outside home with CLAUDE_PROJECT_DIR set, the project folder's config is read by the engine`, async (t) => {
    const sb = sandbox(t);
    const proj = mk(path.join(sb.out, 'proj'));
    const own = cfg(proj, { admitCpuBusyMaxPct: 41 });
    const start = mk(path.join(proj, 'sub'));
    const r = await engineFile(engine, start, sb.home, proj);
    assert.equal(r.file, own);
    assert.equal(r.cpuMaxPct, 41);
  });
}

// ---------------------------------------------------------------- one answer: the hook's walk and the engine's name the same file

test('one answer: the hook walk and the engine name the same file for every start, with CLAUDE_PROJECT_DIR set and unset', async (t) => {
  const sb = sandbox(t);
  const hookModule = createRequire(import.meta.url)(path.join(ROOM, 'hooks', 'coalface-conductor.js'));
  const engine = await import(pathToFileURL(path.join(ROOM, 'skills', 'coalface', 'scripts', 'admission.mjs')).href);
  const outside = mk(path.join(sb.out, 'proj'));
  cfg(outside, { admitCpuBusyMaxPct: 41 });
  const outsideStart = mk(path.join(outside, 'sub', 'deeper'));
  const inside = mk(path.join(sb.home, 'proj'));
  cfg(inside, { admitCpuBusyMaxPct: 41 });
  const insideStart = mk(path.join(inside, 'sub'));
  const rows = [
    { start: outsideStart, projectDir: null, expectFile: null },
    { start: outsideStart, projectDir: outside, expectFile: path.join(outside, '.claude', 'coal', 'coalface.json') },
    { start: insideStart, projectDir: null, expectFile: path.join(inside, '.claude', 'coal', 'coalface.json') },
    { start: insideStart, projectDir: outside, expectFile: path.join(inside, '.claude', 'coal', 'coalface.json') },
  ];
  const savedCwd = process.cwd();
  const savedEnv = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CLAUDE_PROJECT_DIR: process.env.CLAUDE_PROJECT_DIR };
  try {
    process.env.HOME = sb.home;
    process.env.USERPROFILE = sb.home;
    for (const row of rows) {
      process.chdir(row.start);
      if (row.projectDir === null) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = row.projectDir;
      const hookFile = hookModule.findProjectHit('claude').file;
      const engineFileName = engine.readThresholds({ cwd: row.start, home: sb.home, projectDir: row.projectDir }).file;
      assert.equal(hookFile, engineFileName, `start ${row.start}, projectDir ${row.projectDir}`);
      if (row.expectFile === null) assert.equal(hookFile, null);
      else assert.equal(hookFile, real(row.expectFile));
    }
  } finally {
    process.chdir(savedCwd);
    for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

// ---------------------------------------------------------------- configure.mjs: writes under the start folder, not above it

test('configure.mjs outside home below a folder with a legacy config writes under the start folder and leaves the folder above byte-equal; the hook then applies it', (t) => {
  const sb = sandbox(t);
  const above = mk(path.join(sb.out, 'above'));
  const legacy = path.join(above, '.coalface.json');
  fs.writeFileSync(legacy, JSON.stringify({ coalfaceMode: 'off' }) + '\n');
  const before = fs.readFileSync(legacy);
  const start = mk(path.join(above, 'start'));
  const r = spawnSync(process.execPath, [CONFIGURE, '--coalfaceMode', 'off', '--language', 'th'], { cwd: start, env: childEnv(sb), encoding: 'utf8', timeout: SPAWN_MS, windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readFileSync(legacy), before, 'the folder above is byte-equal');
  assert.equal(fs.existsSync(path.join(above, '.claude')), false, 'no entry added above');
  const written = path.join(start, '.claude', 'coal', 'coalface.json');
  assert.equal(JSON.parse(fs.readFileSync(written, 'utf8')).coalfaceMode, 'off');
  const out = runHook(HOOKS[0][1], start, childEnv(sb));
  applied(out, out);
});

// ---------------------------------------------------------------- home at the top of a disk: in process only

test('home at the top of a disk counts as no home: the start folder is the project and nothing above it is read', async (t) => {
  const sb = sandbox(t);
  const { projectLevels } = require(path.join(ROOM, 'skills', 'coalface', 'scripts', 'project-walk.cjs'));
  const start = mk(path.join(sb.out, 'proj', 'sub'));
  const r = projectLevels({ cwd: start, home: path.parse(start).root, projectDir: null });
  assert.equal(r.outside, true);
  assert.equal(r.root, real(start));
  assert.deepEqual(r.levels, [real(start)]);
});

// ---------------------------------------------------------------- the engine copies, from the walk's own folder

const ROOM_SCRIPTS = path.join(ROOM, 'skills', 'coalface', 'scripts');
const PLUGIN_SCRIPTS = path.join(ROOM, 'plugin', 'skills', 'coalface', 'scripts');
const AG_HOOKS = [
  ['room AG hook', path.join(ROOM, 'hooks', 'ag-conductor.js')],
  ['plugin AG hook', path.join(ROOM, 'plugin', 'hooks', 'ag-conductor.js')],
];
const shortOf = (p) => {
  const r = spawnSync('cmd', ['/d', '/c', `for %A in ("${p}") do @echo %~sA`], { encoding: 'utf8', timeout: 15000, windowsVerbatimArguments: true });
  return (r.stdout || '').trim();
};

// ---------------------------------------------------------------- an owned .git above home does not mark a start inside home

for (const [label, hook] of HOOKS) {
  test(`${label}: an owned .git above home, with a config beside it, does not mark a start inside home: the config above home is not read`, (t) => {
    const sb = sandbox(t);
    mk(path.join(sb.base, '.git'));
    cfg(sb.base, OFF);
    const start = mk(path.join(sb.home, 'proj', 'sub'));
    const out = runHook(hook, start, childEnv(sb, { NODE_OPTIONS: ownerOptions(sb, {}) }));
    assert.ok(out.includes('FORCED'), `the global directive stands: ${out}`);
    assert.equal(out.includes('LEGACY'), false, 'the walk names no config above home');
    assert.equal(out.includes('NOT READ'), false, out);
  });

  test(`${label}: the same layout with a config between the start folder and home: that config is read (positive)`, (t) => {
    const sb = sandbox(t);
    mk(path.join(sb.base, '.git'));
    cfg(sb.base, OFF);
    const proj = mk(path.join(sb.home, 'proj'));
    cfg(proj, OFF);
    const start = mk(path.join(proj, 'sub'));
    const out = runHook(hook, start, childEnv(sb, { NODE_OPTIONS: ownerOptions(sb, {}) }));
    applied(out, `the config between start and home applies: ${out}`);
  });
}

for (const [label, engine] of ENGINES) {
  test(`${label}: an owned .git above home, with a config beside it, does not mark a start inside home`, async (t) => {
    const sb = sandbox(t);
    mk(path.join(sb.base, '.git'));
    cfg(sb.base, { admitCpuBusyMaxPct: 41 });
    const start = mk(path.join(sb.home, 'proj', 'sub'));
    const restore = stand.install(fs, { runner: RUNNER });
    let r;
    try { r = await engineFile(engine, start, sb.home, null); } finally { restore(); }
    assert.equal(r.file, null, 'no project file is chosen');
    assert.notEqual(r.cpuMaxPct, 41, 'the config above home is not read');
  });

  test(`${label}: the same layout with a config between the start folder and home: 41 is read (positive)`, async (t) => {
    const sb = sandbox(t);
    mk(path.join(sb.base, '.git'));
    const proj = mk(path.join(sb.home, 'proj'));
    const own = cfg(proj, { admitCpuBusyMaxPct: 41 });
    const start = mk(path.join(proj, 'sub'));
    const restore = stand.install(fs, { runner: RUNNER });
    let r;
    try { r = await engineFile(engine, start, sb.home, null); } finally { restore(); }
    assert.equal(r.file, real(own));
    assert.equal(r.cpuMaxPct, 41);
  });
}

// ---------------------------------------------------------------- the four scripts copied into a "type": "module" project, the engine run there

for (const [label, copy] of [['room', ROOM_SCRIPTS], ['plugin', PLUGIN_SCRIPTS]]) {
  test(`${label}: admission.mjs, machine-reading.mjs, project-root.cjs and project-walk.cjs copied into a "type": "module" project run there, and the engine reads the 41 from that project's config`, (t) => {
    const sb = sandbox(t);
    const proj = mk(path.join(sb.out, 'esm'));
    fs.writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ type: 'module' }) + '\n');
    for (const f of ['admission.mjs', 'machine-reading.mjs', 'project-root.cjs', 'project-walk.cjs']) fs.copyFileSync(path.join(copy, f), path.join(proj, f));
    cfg(proj, { admitCpuBusyMaxPct: 41 });
    const env = childEnv(sb);
    const json = spawnSync(process.execPath, [path.join(proj, 'admission.mjs'), '--json'], { cwd: proj, env, encoding: 'utf8', timeout: SPAWN_MS });
    assert.doesNotThrow(() => JSON.parse(json.stdout), json.stderr);
    fs.writeFileSync(path.join(proj, 'probe.mjs'), "import { readThresholds } from './admission.mjs';\nconsole.log(String(readThresholds({ cwd: process.cwd(), home: process.env.HOME }).cpuMaxPct));\n");
    const probe = spawnSync(process.execPath, [path.join(proj, 'probe.mjs')], { cwd: proj, env, encoding: 'utf8', timeout: SPAWN_MS });
    assert.equal(probe.stdout.trim(), '41', probe.stderr);
  });
}

// ---------------------------------------------------------------- the Antigravity conductor, fresh conversation ids

function runAg(hook, cwd, sb) {
  const payload = { conversationId: crypto.randomUUID(), workspacePaths: [cwd] };
  const r = spawnSync(process.execPath, [hook], { cwd, env: childEnv(sb), input: JSON.stringify(payload), encoding: 'utf8', timeout: SPAWN_MS, windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout.trim()) return '';
  return JSON.parse(r.stdout).injectSteps[0].ephemeralMessage;
}

for (const [label, hook] of AG_HOOKS) {
  test(`${label}: outside home a config above the start folder is not read (the directive stays and one NOT READ line names it); the same config in the start folder is (no directive)`, (t) => {
    const sb = sandbox(t);
    const above = mk(path.join(sb.out, 'above'));
    cfg(above, OFF);
    const start = mk(path.join(above, 'start'));
    const first = runAg(hook, start, sb);
    assert.ok(first.includes('FORCED'), `the folder above is not read: ${first}`);
    assert.equal(first.split('\n').filter((l) => l.includes('NOT READ')).length, 1, first);
    assert.ok(first.includes(`NOT READ: ${real(above)} is outside your home folder`), first);
    cfg(start, OFF);
    const second = runAg(hook, start, sb);
    applied(second, `the start folder config applies: ${second}`);
    assert.equal(second.includes('NOT READ'), false, second);
  });
}

// ---------------------------------------------------------------- the engine with the owner stand-in in process (a .git above, owned or not)

for (const [label, engine] of ENGINES) {
  test(`${label}: a .git above the start folder that the runner owns gives its config: 41 from that folder`, async (t) => {
    const sb = sandbox(t);
    const proj = mk(path.join(sb.out, 'proj'));
    mk(path.join(proj, '.git'));
    const own = cfg(proj, { admitCpuBusyMaxPct: 41 });
    const start = mk(path.join(proj, 'sub'));
    const restore = stand.install(fs, { runner: RUNNER });
    let r;
    try { r = await engineFile(engine, start, sb.home, null); } finally { restore(); }
    assert.equal(r.file, real(own));
    assert.equal(r.cpuMaxPct, 41);
  });

  test(`${label}: a .git above the start folder that is another owner's gives the default`, async (t) => {
    const sb = sandbox(t);
    const proj = mk(path.join(sb.out, 'proj'));
    mk(path.join(proj, '.git'));
    cfg(proj, { admitCpuBusyMaxPct: 41 });
    const start = mk(path.join(proj, 'sub'));
    const uids = { [norm(real(proj))]: OTHER, [norm(path.join(real(proj), '.git'))]: OTHER };
    const restore = stand.install(fs, { runner: RUNNER, uids });
    let r;
    try { r = await engineFile(engine, start, sb.home, null); } finally { restore(); }
    assert.equal(r.file, null, 'the other owner\'s .git marks nothing');
    assert.notEqual(r.cpuMaxPct, 41);
  });
}

// ---------------------------------------------------------------- the three notice forms, and the top-of-disk wording

for (const [label, hook] of HOOKS) {
  test(`${label}: the runner's own .git that is not the project folder: a start with its own .git below an owned repository with a config names it (form 2)`, (t) => {
    const sb = sandbox(t);
    const repo = mk(path.join(sb.out, 'repo'));
    mk(path.join(repo, '.git'));
    cfg(repo, OFF);
    const start = mk(path.join(repo, 'sub'));
    mk(path.join(start, '.git'));
    const out = runHook(hook, start, childEnv(sb, { NODE_OPTIONS: ownerOptions(sb, {}) }));
    assert.ok(out.includes(`NOT READ: ${real(repo)} is not the project folder, so no config is read from it; the project folder is now ${real(start)}.`), out);
    assert.ok(out.includes('FORCED'), 'the repository config is not read: the global directive stands');
  });
}

test('the top-of-disk wording: with home at a volume root (in process, os.homedir stood in) the NOT READ line says home is not counted as inside', (t) => {
  const sb = sandbox(t);
  const above = mk(path.join(sb.out, 'above'));
  cfg(above, OFF);
  const start = mk(path.join(above, 'start'));
  const hookModule = createRequire(import.meta.url)(path.join(ROOM, 'hooks', 'coalface-conductor.js'));
  const diskRoot = path.parse(real(sb.base)).root;
  const savedHomedir = os.homedir;
  const savedCwd = process.cwd();
  const savedProject = process.env.CLAUDE_PROJECT_DIR;
  os.homedir = () => diskRoot;
  delete process.env.CLAUDE_PROJECT_DIR;
  try {
    process.chdir(start);
    const { notices } = hookModule.loadCfg('claude', true);
    const line = notices.find((l) => l.startsWith('NOT READ: '));
    assert.ok(line, JSON.stringify(notices));
    assert.ok(line.includes(`${real(above)} is not counted as inside your home folder, which is the top folder of the disk`), line);
    assert.ok(line.includes(`the project folder is now ${real(start)}`), line);
  } finally {
    os.homedir = savedHomedir;
    process.chdir(savedCwd);
    if (savedProject === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = savedProject;
  }
});

// ---------------------------------------------------------------- a folder name with U+2028, and one with a line feed where the OS allows it

for (const [label, hook] of HOOKS) {
  test(`${label}: a folder name with U+2028 keeps the NOT READ line one line (the separator is written as an escape)`, (t) => {
    const sb = sandbox(t);
    const above = mk(path.join(sb.out, 'above'));
    cfg(above, OFF);
    const start = mk(path.join(above, 'pro\u2028j'));
    const out = runHook(hook, start, childEnv(sb));
    assert.equal(out.includes('\u2028'), false, 'no raw U+2028 in the output');
    const lines = out.split(/\r?\n/).filter((l) => l.includes('NOT READ'));
    assert.equal(lines.length, 1, out);
    assert.ok(lines[0].includes('\\u2028'), lines[0]);
  });

  test(`${label}: a folder name with a line feed, where the OS allows it, keeps the NOT READ line one line`, (t) => {
    const sb = sandbox(t);
    const above = mk(path.join(sb.out, 'above'));
    cfg(above, OFF);
    let start;
    try { start = mk(path.join(above, 'pro\nj')); } catch { t.skip('this OS does not allow a line feed in a folder name (probed)'); return; }
    const out = runHook(hook, start, childEnv(sb));
    const lines = out.split(/\r?\n/).filter((l) => l.includes('NOT READ'));
    assert.equal(lines.length, 1, out);
    assert.ok(lines[0].includes('\\u000a'), lines[0]);
  });
}

// ---------------------------------------------------------------- an 8.3 home name, a junction through the engine, a start on another drive

test('a home given by its 8.3 name, inside home: the hook gives the same answer as the long name', (t) => {
  const sb = sandbox(t);
  const shortHome = shortOf(sb.home);
  if (!shortHome || !shortHome.includes('~')) { t.skip('no 8.3 name for this folder (probed)'); return; }
  const proj = mk(path.join(sb.home, 'proj'));
  cfg(proj, OFF);
  const start = mk(path.join(proj, 'sub'));
  const out = runHook(HOOKS[0][1], start, childEnv({ ...sb, home: shortHome }));
  applied(out, `the project config applies through the 8.3 home: ${out}`);
});

for (const [label, engine] of ENGINES) {
  test(`${label}: a home given by its 8.3 name, inside home: the engine names the same file as the long name`, async (t) => {
    const sb = sandbox(t);
    const shortHome = shortOf(sb.home);
    if (!shortHome || !shortHome.includes('~')) { t.skip('no 8.3 name for this folder (probed)'); return; }
    const proj = mk(path.join(sb.home, 'proj'));
    const own = cfg(proj, { admitCpuBusyMaxPct: 41 });
    const start = mk(path.join(proj, 'sub'));
    const longAnswer = await engineFile(engine, start, sb.home, null);
    const shortAnswer = await engineFile(engine, start, shortHome, null);
    assert.equal(shortAnswer.file, longAnswer.file);
    assert.equal(shortAnswer.file, real(own));
  });

  test(`${label}: a home reached through a junction: the engine reads the same config as the real home`, async (t) => {
    const sb = sandbox(t);
    const link = path.join(sb.base, 'homelink');
    try { fs.symlinkSync(sb.home, link, 'junction'); } catch { t.skip('no junction can be made on this volume (probed)'); return; }
    const proj = mk(path.join(sb.home, 'proj'));
    const own = cfg(proj, { admitCpuBusyMaxPct: 41 });
    const start = mk(path.join(proj, 'sub'));
    const r = await engineFile(engine, start, link, null);
    assert.equal(r.file, real(own));
    assert.equal(r.cpuMaxPct, 41);
  });
}


// ---------------------------------------------------------------- configure from a start below a repository the runner owns

test('configure.mjs from a start below a repository the runner owns writes the new config in that repository, and the hook from the same start applies it', (t) => {
  const sb = sandbox(t);
  const repo = mk(path.join(sb.out, 'repo'));
  mk(path.join(repo, '.git'));
  const start = mk(path.join(repo, 'sub'));
  const r = spawnSync(process.execPath, [CONFIGURE, '--coalfaceMode', 'off', '--language', 'th'], {
    cwd: start, env: childEnv(sb, { NODE_OPTIONS: ownerOptions(sb, {}) }), encoding: 'utf8', timeout: SPAWN_MS, windowsHide: true,
  });
  assert.equal(r.status, 0, r.stderr);
  const written = path.join(repo, '.claude', 'coal', 'coalface.json');
  assert.equal(JSON.parse(fs.readFileSync(written, 'utf8')).coalfaceMode, 'off');
  assert.equal(fs.existsSync(path.join(start, '.claude')), false, 'nothing written under the start folder');
  const out = runHook(HOOKS[0][1], start, childEnv(sb, { NODE_OPTIONS: ownerOptions(sb, {}) }));
  applied(out, `the repository config applies: ${out}`);
});

// ---------------------------------------------------------------- the canonical spelling under an 8.3 start folder (probed, no platform test)

test('the walked branch returns the canonical spelling when the start folder is named by its 8.3 short name', (t) => {
  const sb = sandbox(t);
  const above = mk(path.join(sb.out, 'proj'));
  mk(path.join(above, '.git'));
  const start = mk(path.join(above, 'sub'));
  const shortStart = shortOf(start);
  if (!shortStart || !shortStart.includes('~')) { t.skip('no 8.3 name for this folder (probed)'); return; }
  const { projectLevels } = require(path.join(ROOM, 'skills', 'coalface', 'scripts', 'project-walk.cjs'));
  const restore = stand.install(fs, { runner: RUNNER });
  try {
    const r = projectLevels({ cwd: shortStart, home: sb.home, projectDir: null });
    assert.equal(r.root, real(above));
  } finally { restore(); }
});

// ---------------------------------------------------------------- the hook folder alone (its own copies of the walk and the root helper), both hooks

const HOOKS_FOLDER = path.join(ROOM, 'hooks');
const HOOK_FILES = ['coalface-conductor.js', 'ag-conductor.js', 'project-root.cjs', 'project-walk.cjs'];
function copyHooksFolder(sb) {
  const dir = mk(path.join(sb.out, 'hooks-only'));
  for (const f of HOOK_FILES) fs.copyFileSync(path.join(HOOKS_FOLDER, f), path.join(dir, f));
  return dir;
}
function agMessage(hook, cwd, sb) { return runAg(hook, cwd, sb); }

test('the hooks folder copied alone: the conductor reads the project config inside home (off applies, no directive); with no config the directive is there', (t) => {
  const sb = sandbox(t);
  const dir = copyHooksFolder(sb);
  const proj = mk(path.join(sb.home, 'proj'));
  cfg(proj, OFF);
  const start = mk(path.join(proj, 'sub'));
  const off = runHook(path.join(dir, 'coalface-conductor.js'), start, childEnv(sb));
  applied(off, `the project config (off) applies from the copied folder: ${off}`);
  fs.rmSync(path.join(proj, '.claude'), { recursive: true, force: true });
  const none = runHook(path.join(dir, 'coalface-conductor.js'), start, childEnv(sb));
  assert.ok(none.includes('FORCED'), `positive twin: with no config the global directive is there: ${none}`);
});

test('the hooks folder copied alone: the Antigravity conductor reads the project config inside home (off: no message; with no config: the message)', (t) => {
  const sb = sandbox(t);
  const dir = copyHooksFolder(sb);
  const proj = mk(path.join(sb.home, 'proj'));
  cfg(proj, OFF);
  const start = mk(path.join(proj, 'sub'));
  const off = agMessage(path.join(dir, 'ag-conductor.js'), start, sb);
  applied(off, `the project config (off) applies from the copied folder: ${off}`);
  fs.rmSync(path.join(proj, '.claude'), { recursive: true, force: true });
  const none = agMessage(path.join(dir, 'ag-conductor.js'), start, sb);
  assert.ok(none.includes('FORCED'), `positive twin: with no config the message is there: ${none}`);
});

// ---------------------------------------------------------------- the engine says on stderr what it does not read; stdout and the exit code are unchanged

for (const [label, copy] of [['room', ROOM_SCRIPTS], ['plugin', PLUGIN_SCRIPTS]]) {
  test(`${label} engine run from a folder below the project, outside home: one NOT READ line on stderr, the default thresholds, stdout and the exit code as before`, async (t) => {
    const sb = sandbox(t);
    const above = mk(path.join(sb.out, 'above'));
    cfg(above, { admitCpuBusyMaxPct: 41 });
    const sub = mk(path.join(above, 'sub'));
    const r = spawnSync(process.execPath, [path.join(copy, 'admission.mjs'), '--json'], { cwd: sub, env: childEnv(sb), encoding: 'utf8', timeout: SPAWN_MS, windowsHide: true });
    assert.ok(r.status === 0 || r.status === 1, `exit ${r.status}: ${r.stderr}`);
    assert.doesNotThrow(() => JSON.parse(r.stdout), r.stdout);
    const lines = r.stderr.split(/\r?\n/).filter((l) => l.includes('NOT READ'));
    assert.equal(lines.length, 1, r.stderr);
    assert.ok(lines[0].startsWith(`admission: NOT READ: ${real(above)} is outside your home folder`), lines[0]);
    const engine = await import(pathToFileURL(path.join(copy, 'admission.mjs')).href);
    assert.equal(engine.readThresholds({ cwd: sub, home: sb.home, projectDir: null }).cpuMaxPct, 80);
  });

  test(`${label} engine run from the project folder itself: 41 and an empty stderr`, async (t) => {
    const sb = sandbox(t);
    const proj = mk(path.join(sb.out, 'proj'));
    cfg(proj, { admitCpuBusyMaxPct: 41 });
    const r = spawnSync(process.execPath, [path.join(copy, 'admission.mjs'), '--json'], { cwd: proj, env: childEnv(sb), encoding: 'utf8', timeout: SPAWN_MS, windowsHide: true });
    assert.ok(r.status === 0 || r.status === 1, `exit ${r.status}: ${r.stderr}`);
    assert.equal(r.stderr, '');
    const engine = await import(pathToFileURL(path.join(copy, 'admission.mjs')).href);
    assert.equal(engine.readThresholds({ cwd: proj, home: sb.home, projectDir: null }).cpuMaxPct, 41);
  });
}

test('ONE ANSWER row with only the hook given CLAUDE_PROJECT_DIR: the hook reads the named folder, and the engine run from the same start says on stderr that it does not', (t) => {
  const sb = sandbox(t);
  const above = mk(path.join(sb.out, 'above'));
  cfg(above, OFF);
  const sub = mk(path.join(above, 'sub'));
  const hookOut = runHook(HOOKS[0][1], sub, childEnv(sb, { CLAUDE_PROJECT_DIR: above }));
  applied(hookOut, `the hook reads the named folder: ${hookOut}`);
  assert.equal(hookOut.includes('NOT READ'), false, 'no notice: the named folder is the project');
  const eng = spawnSync(process.execPath, [path.join(ROOM_SCRIPTS, 'admission.mjs'), '--json'], { cwd: sub, env: childEnv(sb), encoding: 'utf8', timeout: SPAWN_MS, windowsHide: true });
  assert.ok(eng.stderr.includes(`admission: NOT READ: ${real(above)} is outside your home folder`), eng.stderr);
});

// ---------------------------------------------------------------- the working folder that is not the project folder is named as such, never as "could not be confirmed"

test('the working folder with its own .git that is not the runner\'s is named "is not the project folder" (not the could-not-confirm form)', (t) => {
  const sb = sandbox(t);
  const proj = mk(path.join(sb.out, 'proj'));
  const sub = mk(path.join(proj, 'sub'));
  mk(path.join(sub, '.git'));
  cfg(sub, OFF);
  const { notReadLine } = require(path.join(ROOM, 'skills', 'coalface', 'scripts', 'project-walk.cjs'));
  const hasConfig = (dir) => fs.existsSync(path.join(dir, '.claude', 'coal', 'coalface.json'));
  const restore = stand.install(fs, { runner: RUNNER, uids: { [norm(real(sub)) + '/.git']: OTHER, [norm(real(sub) + '/.git')]: OTHER } });
  let line;
  try { line = notReadLine({ cwd: sub, home: sb.home, projectDir: proj, hasConfig }); } finally { restore(); }
  assert.ok(line, 'a line is named');
  assert.ok(line.startsWith(`NOT READ: ${real(sub)} is not the project folder`), line);
  assert.equal(line.includes('could not be confirmed'), false, line);
});

// ---------------------------------------------------------------- a home on the other drive that does not exist (no folder made on that drive)

test('a home on another drive that does not exist: the start folder on this drive is outside home, and its config is read (second drive probed, nothing made there)', async (t) => {
  const systemDrive = path.parse(os.tmpdir()).root.charAt(0).toUpperCase();
  const other = ['D', 'E', 'F', 'G', 'H'].find((d) => d !== systemDrive && fs.existsSync(`${d}:/`));
  if (!other) { t.skip('no second drive letter on this machine (probed)'); return; }
  const sb = sandbox(t);
  const start = mk(path.join(sb.out, 'proj', 'sub'));
  const own = cfg(start, { admitCpuBusyMaxPct: 41 });
  const noHome = path.join(`${other}:/`, 'cf-walk-no-such-home');
  assert.equal(fs.existsSync(noHome), false, 'the probe home does not exist and is not made here');
  const r = await engineFile(ENGINES[0][1], start, noHome, null);
  assert.equal(r.file, real(own));
  assert.equal(r.cpuMaxPct, 41);
});

// ---------------------------------------------------------------- the engine reads CLAUDE_PROJECT_DIR from its own environment

test('the engine reads CLAUDE_PROJECT_DIR from its environment: run from a folder below the project, outside home, the project config is read and stderr is empty', (t) => {
  const sb = sandbox(t);
  const proj = mk(path.join(sb.out, 'proj'));
  cfg(proj, { admitCpuBusyMaxPct: 41 });
  const sub = mk(path.join(proj, 'sub'));
  const code = "import(require('node:url').pathToFileURL(process.env.ENGINE_PATH).href).then((m) => console.log(m.readThresholds({ cwd: process.cwd() }).cpuMaxPct))";
  const engine = path.join(ROOM, 'skills', 'coalface', 'scripts', 'admission.mjs');
  const r = spawnSync(process.execPath, ['-e', code], { cwd: sub, env: childEnv(sb, { CLAUDE_PROJECT_DIR: proj, ENGINE_PATH: engine }), encoding: 'utf8', timeout: SPAWN_MS, windowsHide: true });
  assert.equal(r.stderr, '', 'no NOT READ line: the variable names the project');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim().split(/\r?\n/).pop(), '41', r.stdout);
});

// ---------------------------------------------------------------- a home at a disk top is not a level of the walk

test('a home at a disk top is never a level: with the top folder named as the project, no project config is read (its config is the global one)', (t) => {
  const sb = sandbox(t);
  const start = mk(path.join(sb.out, 'proj'));
  const top = real(path.parse(sb.base).root);
  const { projectLevels } = require(path.join(ROOM, 'skills', 'coalface', 'scripts', 'project-walk.cjs'));
  assert.deepEqual(projectLevels({ cwd: start, home: top, projectDir: top }), { root: top, outside: true, levels: [] });
  assert.deepEqual(projectLevels({ cwd: start, home: sb.home, projectDir: top }).levels, [top], 'positive: with another home the named top folder is the level');
});

// ---------------------------------------------------------------- byte checks: the copied files and their plugin twins

function gitBlobId(buf) {
  return crypto.createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${buf.length}\0`), buf])).digest('hex');
}

test('byte check: project-root.cjs is the CoalHearth blob in all four places (skills, hooks, and each plugin twin), project-walk.cjs is equal in all four, and the other copied files are as before', () => {
  const places = (name) => [
    path.join(ROOM, 'skills', 'coalface', 'scripts', name),
    path.join(ROOM, 'hooks', name),
    path.join(ROOM, 'plugin', 'skills', 'coalface', 'scripts', name),
    path.join(ROOM, 'plugin', 'hooks', name),
  ];
  for (const file of places('project-root.cjs')) assert.equal(gitBlobId(fs.readFileSync(file)), '4dadee89b4af21d5641769d3f355dc790b104814', path.relative(ROOM, file));
  const walkBytes = fs.readFileSync(places('project-walk.cjs')[0]);
  for (const file of places('project-walk.cjs')) assert.deepEqual(fs.readFileSync(file), walkBytes, `project-walk.cjs: ${path.relative(ROOM, file)}`);
  for (const file of [path.join(ROOM, 'scripts', 'lib', 'project-root-owner.test.js'), path.join(ROOM, 'scripts', 'lib', 'owner-stand-in.cjs')]) {
    assert.ok(gitBlobId(fs.readFileSync(file)) === (file.endsWith('owner-stand-in.cjs') ? '8aa05acf2574beddebb5175bd26a9ff3d2fb32a8' : '7ac5bf07746bcb853018d7582077271ac247c7fc'), path.relative(ROOM, file));
  }
  for (const name of ['machine-reading.mjs', 'admission.mjs']) {
    const source = path.join(ROOM, 'skills', 'coalface', 'scripts', name);
    assert.deepEqual(fs.readFileSync(path.join(ROOM, 'plugin', 'skills', 'coalface', 'scripts', name)), fs.readFileSync(source), `plugin twin of ${name}`);
  }
  for (const name of ['coalface-conductor.js', 'ag-conductor.js']) {
    assert.deepEqual(fs.readFileSync(path.join(ROOM, 'plugin', 'hooks', name)), fs.readFileSync(path.join(ROOM, 'hooks', name)), `plugin twin of ${name}`);
  }
});

// ---------------------------------------------------------------- the user's global file is never a project's

// The user's global config stays the user's, wherever a session or configure.mjs starts, and the walk leaves it out.
function setUpBelowClaude(t, mode) {
  const sb = sandbox(t);
  const own = path.join(sb.home, '.claude');
  const file = path.join(own, '.coalface.json');
  let store = null;
  if (mode === 'claude-link') {
    const kept = path.join(sb.home, 'dotfiles', 'claude');
    mk(path.dirname(kept));
    fs.renameSync(own, kept);
    try { fs.symlinkSync(kept, own, 'junction'); } catch { return null; }
  } else if (mode === 'file-link') {
    store = path.join(sb.home, 'store', 'coalface.json');
    mk(path.dirname(store));
    fs.renameSync(file, store);
    try { fs.symlinkSync(store, file, 'file'); } catch { return null; }
  }
  const start = mk(path.join(own, 'plugins', 'marketplaces', 'coalface'));
  return { sb, file, store, start, before: fs.readFileSync(file) };
}

for (const mode of ['plain', 'claude-link', 'file-link']) {
  for (const [label, hook] of HOOKS) {
    test(`${label}: the user's own global settings file stays where it is (${mode})`, (t) => {
      const setup = setUpBelowClaude(t, mode);
      if (!setup) { t.skip(`no ${mode === 'file-link' ? 'file' : 'junction'} link can be made on this volume`); return; }
      const { sb, file, store, start, before } = setup;
      const out = runHook(hook, start, childEnv(sb));
      assert.ok(out.includes('FORCED'), `control: the global config is read: ${out}`);
      const r = spawnSync(process.execPath, [CONFIGURE, '--bandwidth', '50'], { cwd: start, env: childEnv(sb), encoding: 'utf8', timeout: SPAWN_MS, windowsHide: true });
      assert.equal(r.status, 0, r.stderr);
      assert.ok(fs.existsSync(file), `the user's global config was moved away: ${r.stdout}`);
      assert.deepEqual(fs.readFileSync(file), before, 'the user\'s global config changed');
      if (store) {
        assert.ok(fs.lstatSync(file).isSymbolicLink(), 'the link at the global name was replaced');
        assert.deepEqual(fs.readFileSync(store), before, 'the file the global link leads to changed');
      }
      assert.equal(out.includes('LEGACY'), false, out);
    });
  }
}


// The user's global config can be a link to a file kept in another folder of the user's. A preload answers for that one realpath, so the cells also run where no file link can be made.
for (const [shape, rel] of [['the deprecated root path', '.coalface.json'], ['the current path', path.join('.claude', 'coal', 'coalface.json')]]) {
  test(`the user's own global settings keep every value (${shape})`, (t) => {
    const sb = sandbox(t);
    const dir = path.join(sb.home, 'dotfiles');
    const file = path.join(dir, rel);
    mk(path.dirname(file));
    fs.writeFileSync(file, '{"coalfaceMode":"off","language":"th"}\n');
    const pre = path.join(sb.base, 'global-link.mjs');
    const own = path.join(sb.home, '.claude', '.coalface.json');
    fs.writeFileSync(pre, `import fs from 'node:fs';\nconst real = fs.realpathSync.native;\nfs.realpathSync.native = (p, ...rest) => (String(p) === ${JSON.stringify(own)} ? ${JSON.stringify(file)} : real(p, ...rest));\n`);
    const env = childEnv(sb, { NODE_OPTIONS: '--import=' + pathToFileURL(pre).href });
    const r = spawnSync(process.execPath, [CONFIGURE, '--bandwidth', '50'], { cwd: dir, env, encoding: 'utf8', timeout: SPAWN_MS, windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(file), `the user's global config was moved away: ${r.stdout}`);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual([saved.coalfaceMode, saved.language], ['off', 'th'], 'a setting of the user\'s was lost');
  });
}

// The name of the global file spelled in another case on disk (a volume that ignores case finds it by either spelling).
for (const [label, hook] of HOOKS) {
  test(`${label}: the user's own global settings file is recognised in another letter case`, (t) => {
    const sb = sandbox(t);
    const own = path.join(sb.home, '.claude', '.coalface.json');
    const other = path.join(sb.home, '.claude', '.CoalFace.json');
    fs.renameSync(own, other);
    if (!fs.existsSync(own)) { t.skip('this volume tells the two spellings apart'); return; }
    const out = runHook(hook, mk(path.join(sb.home, '.claude', 'skills')), childEnv(sb));
    assert.ok(out.includes('FORCED'), `control: the global config is read: ${out}`);
    assert.equal(out.includes('LEGACY'), false, out);
  });
}
