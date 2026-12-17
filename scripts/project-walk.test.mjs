// The project walk, cell by cell (57f3-b). One rule, read by the hook, the engine and configure.mjs: a folder outside home counts as the
// project only by a .git (in the start folder any .git; above it only one the runner owns); inside home the config decides and the walk
// stops below home. Every cell makes its folders with mkdtemp under the OS temp folder, sends HOME, USERPROFILE and the temp names into
// that folder, deletes CLAUDE_* and GIT_* names from the child, and gives every spawn a kill-timeout. The owner reads are stood in for by
// skills-independent owner-stand-in.cjs where a cell needs an owner.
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
const IS_WIN = process.platform === 'win32';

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
    cfg(above, { coalfaceMode: 'off' });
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
    cfg(start, { coalfaceMode: 'off' });
    const out = runHook(hook, start, childEnv(sb));
    assert.equal(out.includes('FORCED'), false, 'the start folder config (off) applies');
    assert.equal(out.includes('NOT READ'), false, out);
  });

  test(`${label}: outside home, a .git in the start folder stops the walk: the config above it is not read`, (t) => {
    const sb = sandbox(t);
    const above = mk(path.join(sb.out, 'above'));
    cfg(above, { coalfaceMode: 'off' });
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
    cfg(proj, { coalfaceMode: 'off' });
    const start = mk(path.join(proj, 'sub'));
    cfg(start, { coalfaceMode: 'on' });
    const out = runHook(hook, start, childEnv(sb, { NODE_OPTIONS: ownerOptions(sb, {}) }));
    assert.equal(out.includes('FORCED'), false, `the project config (off) applies: ${out}`);
    assert.ok(out.includes(`NOT READ: ${real(start)} is outside your home folder`), out);
  });

  test(`${label}: outside home, a .git above the start folder that is not the runner's is not read; the notice says it could not be confirmed as yours`, (t) => {
    const sb = sandbox(t);
    const proj = mk(path.join(sb.out, 'proj'));
    mk(path.join(proj, '.git'));
    cfg(proj, { coalfaceMode: 'off' });
    const start = mk(path.join(proj, 'sub'));
    const env = childEnv(sb, { NODE_OPTIONS: ownerOptions(sb, { [real(proj)]: OTHER, [path.join(real(proj), '.git')]: OTHER }) });
    const out = runHook(hook, start, env);
    assert.ok(out.includes('FORCED'), `the folder above is not read: ${out}`);
    assert.ok(out.includes(`NOT READ: ${real(proj)} has a .git but could not be confirmed as yours`), out);
  });

  test(`${label}: outside home, on Windows, with no owner stand-in a .git above the start folder is not confirmed as the runner's`, (t) => {
    if (!IS_WIN) { t.skip('POSIX: the fixture folder belongs to the runner, so the owner read confirms it; the Windows cell proves the refusal'); return; }
    const sb = sandbox(t);
    const proj = mk(path.join(sb.out, 'proj'));
    mk(path.join(proj, '.git'));
    cfg(proj, { coalfaceMode: 'off' });
    const start = mk(path.join(proj, 'sub'));
    const out = runHook(hook, start, childEnv(sb));
    assert.ok(out.includes('FORCED'), `nothing above the start folder counts on Windows: ${out}`);
    assert.ok(out.includes(`NOT READ: ${real(proj)} has a .git but could not be confirmed as yours`), out);
  });

  test(`${label}: inside home, a config between the start folder and home is read, past a .git below it`, (t) => {
    const sb = sandbox(t);
    const proj = mk(path.join(sb.home, 'proj'));
    cfg(proj, { coalfaceMode: 'off' });
    mk(path.join(proj, 'sub', '.git'));
    const start = mk(path.join(proj, 'sub', 'deeper'));
    const out = runHook(hook, start, childEnv(sb));
    assert.equal(out.includes('FORCED'), false, `the project config (off) applies: ${out}`);
    assert.equal(out.includes('NOT READ'), false, 'no notice inside home');
  });

  test(`${label}: inside home, a config above home is not read`, (t) => {
    const sb = sandbox(t);
    cfg(sb.base, { coalfaceMode: 'off' });
    const start = mk(path.join(sb.home, 'proj'));
    const out = runHook(hook, start, childEnv(sb));
    assert.ok(out.includes('FORCED'), `the config above home is not read: ${out}`);
    assert.equal(out.includes('NOT READ'), false, 'no notice inside home');
  });

  test(`${label}: a start folder at home reads no project config (the global config is the only one that applies)`, (t) => {
    const sb = sandbox(t);
    cfg(sb.home, { coalfaceMode: 'off' });
    const out = runHook(hook, sb.home, childEnv(sb));
    assert.ok(out.includes('FORCED'), `home holds no project config for this walk: ${out}`);
    assert.equal(out.includes('NOT READ'), false, out);
  });

  test(`${label}: CLAUDE_PROJECT_DIR outside home: the project folder's config is read; with the variable unset the start folder alone is used and a NOT READ line names the folder above`, (t) => {
    const sb = sandbox(t);
    const proj = mk(path.join(sb.out, 'proj'));
    cfg(proj, { coalfaceMode: 'off' });
    const start = mk(path.join(proj, 'sub'));
    const withVar = runHook(hook, start, childEnv(sb, { CLAUDE_PROJECT_DIR: proj }));
    assert.equal(withVar.includes('FORCED'), false, `the project folder's config (off) applies: ${withVar}`);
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
    cfg(proj, { coalfaceMode: 'off' });
    const start = mk(path.join(proj, 'sub'));
    const out = runHook(hook, start, childEnv({ ...sb, home: link }));
    assert.equal(out.includes('FORCED'), false, `the project config (off) applies through the link: ${out}`);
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

// ---------------------------------------------------------------- junction and 8.3 names, one of each where the volume offers it


// ---------------------------------------------------------------- configure.mjs: writes under the start folder, not above it

test('configure.mjs outside home below a folder with a legacy config writes under the start folder and leaves the folder above byte-equal; the hook then applies it', (t) => {
  const sb = sandbox(t);
  const above = mk(path.join(sb.out, 'above'));
  const legacy = path.join(above, '.coalface.json');
  fs.writeFileSync(legacy, JSON.stringify({ coalfaceMode: 'off' }) + '\n');
  const before = fs.readFileSync(legacy);
  const start = mk(path.join(above, 'start'));
  const r = spawnSync(process.execPath, [CONFIGURE, '--coalfaceMode', 'off'], { cwd: start, env: childEnv(sb), encoding: 'utf8', timeout: SPAWN_MS, windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readFileSync(legacy), before, 'the folder above is byte-equal');
  assert.equal(fs.existsSync(path.join(above, '.claude')), false, 'no entry added above');
  const written = path.join(start, '.claude', 'coal', 'coalface.json');
  assert.equal(JSON.parse(fs.readFileSync(written, 'utf8')).coalfaceMode, 'off');
  const out = runHook(HOOKS[0][1], start, childEnv(sb));
  assert.equal(out.includes('FORCED'), false, out);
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

// ---------------------------------------------------------------- the shipped copies load and run from a type-module project

for (const [label, copy] of [
  ['room', path.join(ROOM, 'skills', 'coalface', 'scripts')],
  ['plugin', path.join(ROOM, 'plugin', 'skills', 'coalface', 'scripts')],
]) {
  test(`${label}: project-root.cjs and project-walk.cjs load, and the engine runs, from a project whose package.json says "type": "module"`, (t) => {
    const sb = sandbox(t);
    const proj = mk(path.join(sb.out, 'esm'));
    fs.writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ type: 'module' }) + '\n');
    const probe = path.join(proj, 'probe.mjs');
    fs.writeFileSync(probe, "import { createRequire } from 'node:module';\nconst r = createRequire(import.meta.url);\nconst walk = r(process.argv[2]);\nconst root = r(process.argv[3]);\nconsole.log(typeof walk.projectLevels === 'function' && typeof root.physical === 'function' ? 'LOADED' : 'MISSING');\n");
    const probeRun = spawnSync(process.execPath, [probe, path.join(copy, 'project-walk.cjs'), path.join(copy, 'project-root.cjs')], { cwd: proj, env: childEnv(sb), encoding: 'utf8', timeout: SPAWN_MS });
    assert.equal(probeRun.stdout.trim(), 'LOADED', probeRun.stderr);
    const engineRun = spawnSync(process.execPath, [path.join(copy, 'admission.mjs'), '--json'], { cwd: proj, env: childEnv(sb), encoding: 'utf8', timeout: SPAWN_MS });
    assert.doesNotThrow(() => JSON.parse(engineRun.stdout), engineRun.stderr);
  });
}

// ---------------------------------------------------------------- 8.3 name: the walked branch answers the canonical spelling

test('the walked branch returns the canonical spelling when the start folder is named by its 8.3 short name', (t) => {
  if (!IS_WIN) { t.skip('8.3 short names are a Windows volume property'); return; }
  const sb = sandbox(t);
  const above = mk(path.join(sb.out, 'proj'));
  mk(path.join(above, '.git'));
  const start = mk(path.join(above, 'sub'));
  const shortOf = (p) => {
    const r = spawnSync('cmd', ['/d', '/c', `for %A in ("${p}") do @echo %~sA`], { encoding: 'utf8', timeout: 15000, windowsVerbatimArguments: true });
    return (r.stdout || '').trim();
  };
  const shortStart = shortOf(start);
  if (!shortStart.includes('~')) { t.skip('this volume has no 8.3 name for the folder'); return; }
  const { projectLevels } = require(path.join(ROOM, 'skills', 'coalface', 'scripts', 'project-walk.cjs'));
  const restore = stand.install(fs, { runner: RUNNER, owner: () => RUNNER });
  try {
    const r = projectLevels({ cwd: shortStart, home: sb.home, projectDir: null });
    assert.equal(r.root, real(above));
  } finally { restore(); }
});

// ---------------------------------------------------------------- byte checks: the copied files and their plugin twins

function gitBlobId(buf) {
  return crypto.createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${buf.length}\0`), buf])).digest('hex');
}

test('byte check: the three copied files are the CoalHearth blobs, and each plugin twin is the same bytes as its source', () => {
  const pairs = [
    [path.join(ROOM, 'skills', 'coalface', 'scripts', 'project-root.cjs'), '4dadee89b4af21d5641769d3f355dc790b104814'],
    [path.join(ROOM, 'scripts', 'lib', 'project-root-owner.test.js'), '7ac5bf07746bcb853018d7582077271ac247c7fc'],
    [path.join(ROOM, 'scripts', 'lib', 'owner-stand-in.cjs'), '8aa05acf2574beddebb5175bd26a9ff3d2fb32a8'],
  ];
  for (const [file, id] of pairs) assert.equal(gitBlobId(fs.readFileSync(file)), id, path.relative(ROOM, file));
  for (const name of ['project-root.cjs', 'project-walk.cjs', 'machine-reading.mjs', 'admission.mjs']) {
    const source = path.join(ROOM, 'skills', 'coalface', 'scripts', name);
    const twin = path.join(ROOM, 'plugin', 'skills', 'coalface', 'scripts', name);
    assert.deepEqual(fs.readFileSync(twin), fs.readFileSync(source), `plugin twin of ${name}`);
  }
  for (const name of ['coalface-conductor.js', 'ag-conductor.js']) {
    assert.deepEqual(fs.readFileSync(path.join(ROOM, 'plugin', 'hooks', name)), fs.readFileSync(path.join(ROOM, 'hooks', name)), `plugin twin of ${name}`);
  }
});
