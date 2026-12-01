import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gitTestEnv } from './lib/git-env.mjs';
import { testChildEnv } from './lib/test-child-env.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 29eo PART 2 (CW-060): the copy holds the TRACKED files only. Copying the gitignored scratchpad/ (about 75 MB in this room) made each of the callers below
// slower and was never part of what verify.mjs checks. The list comes from git itself, through gitTestEnv (the GIT_* family stripped, so a hook's GIT_DIR never
// reaches this spawn), with a timeout. dist-claude-ai/ is untracked, so it is never copied either: board #40's race (build-claude-ai-zips.test.mjs writes and
// removes it at the repo root while test files run in parallel) cannot reach this copy.
function trackedFiles(root) {
  const r = spawnSync('git', ['ls-files', '-z'], {
    cwd: root, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', windowsHide: true,
    maxBuffer: 64 * 1024 * 1024, env: gitTestEnv(path.dirname(root)),
  });
  if (r.status !== 0) throw new Error(`git ls-files failed in ${root}: ${r.stderr}`);
  return r.stdout.split('\0').filter((p) => p.length > 0);
}
function mkTmpRepoCopy(root = repo) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coalface-verify-test-'));
  for (const rel of trackedFiles(root)) {
    const src = path.join(root, rel);
    if (!fs.existsSync(src)) continue; // tracked but deleted from the working tree: not part of the copy
    const dst = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  return tmp;
}

// 29eo PART 2 (CW-060): the copy holds the TRACKED files and nothing else. A fixture repository under the temp folder (so the leg holds on every runner) with a tracked file,
// a tracked file in a subfolder, an untracked file and a gitignored scratchpad: the copy's listing must equal the fixture's git ls-files, exactly.
function listFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of fs.readdirSync(d)) {
      const p = path.join(d, name);
      if (fs.lstatSync(p).isDirectory()) walk(p);
      else out.push(path.relative(dir, p).split(path.sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}
test('29eo: the repo copy holds the tracked files and nothing else (a fixture repository: an untracked file and a gitignored scratchpad are left out)', (t) => {
  const fx = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coalface-verify-fx-')));
  t.after(() => fs.rmSync(fx, { recursive: true, force: true }));
  const put = (rel, body = 'x') => {
    const p = path.join(fx, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  };
  put('.gitignore', 'scratchpad/\n');
  put('tracked.md');
  put('sub/tracked.js');
  put('untracked.md');
  put('scratchpad/probe.txt');
  const g = (args) => {
    const r = spawnSync('git', args, { cwd: fx, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', env: gitTestEnv(path.dirname(fx)) });
    assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r;
  };
  g(['init', '-q']);
  g(['add', '--', '.gitignore', 'tracked.md', 'sub/tracked.js']);
  const expected = g(['ls-files', '-z']).stdout.split('\0').filter(Boolean).sort();
  const copy = mkTmpRepoCopy(fx);
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  assert.deepStrictEqual(listFiles(copy), expected, 'the copy must hold exactly the fixture\'s tracked files');
});

function runVerify(tmp) {
  // r34b FOLD R1 -- verify.mjs's own git spawns (check-ignore et al.) inherited no ceiling; a
  // tmpdir sitting under a real repository let its NAMED-SKIP-vs-real-repo tests read the wrong
  // premise. Pinned here so the child process's own git calls carry the ceiling by inheritance.
  // r5 -- and never the ambient GIT_* family either (gitTestEnv, see that file's own header):
  // a linked-worktree hook exports an ABSOLUTE GIT_DIR/GIT_INDEX_FILE that overrides both cwd
  // and this ceiling, and this spawn's env is what verify.mjs's OWN child git spawns inherit.
  return spawnSync(process.execPath, [path.join(tmp, 'scripts', 'verify.mjs')], {
    encoding: 'utf8',
    env: gitTestEnv(path.dirname(tmp)),
  });
}

// board #64: verify.mjs's DESC_CAP gate walked skill/command frontmatter only —
// .claude-plugin/plugin.json's own description field was unchecked. This pins
// the fix: a real over-cap value must FAIL the gate, a clean one must PASS.
test('verify.mjs negative path: an over-cap .claude-plugin/plugin.json description FAILs the gate', () => {
  const tmp = mkTmpRepoCopy();
  try {
    const clean = runVerify(tmp);
    assert.equal(clean.status, 0, `pristine copy must PASS, got:\n${clean.stdout}${clean.stderr}`);

    const pjPath = path.join(tmp, '.claude-plugin', 'plugin.json');
    const pj = JSON.parse(fs.readFileSync(pjPath, 'utf8'));
    pj.description = 'x'.repeat(1025);
    fs.writeFileSync(pjPath, JSON.stringify(pj, null, 2) + '\n', 'utf8');

    const over = runVerify(tmp);
    assert.equal(over.status, 1, 'a plugin.json description over 1024 chars must FAIL with exit 1');
    assert.match(over.stdout, /\.claude-plugin\/plugin\.json: description 1025 chars exceeds the 1024-char cap/,
      'the FAIL line names the file, the exact length, and the cap');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// CW-015(a) — NO TEST ABOVE EVER RAN verify.mjs INSIDE A GIT REPO: mkTmpRepoCopy() builds a
// plain file/dir copy with no `.git`, so the `pointer drift:` block's whole wiring (CWK-079's
// ignoredRoots probe, CWK-090's fail-open close, the DEFAULT_SURFACE_PLAN walk) took its NAMED
// SKIP in every spawned-verify test above and nothing exercised it — every line in that block
// was deletable with the suite staying green (proven below, RED-FIRST).
//
// r34 ITEM A — THE FIXTURE RAIL. CORRECTED r34b: this block first blamed a git FIXTURE for the
// umbrella's 2026-09-10 `core.bare` incident; that story was wrong (dispatch-transport.md's own
// sixth amendment, corrected in the umbrella's `2c31e54`, names it by name). The real write was
// a HEAD's own Bash call — a `node -e "…"` with backticks inside a DOUBLE-QUOTED bash string,
// run from `TheColliery/scratchpad` — which bash command-substituted and executed against the
// nearest repository the cwd could walk up to: the umbrella's. No fixture was involved.
//
// The rail below stands on its OWN evidence regardless of that incident: `git init` can fail
// (a path that cannot be created, a `git` binary that is missing or misbehaving), and this
// fixture used to proceed straight to `git config` on any outcome, scoped only by `cwd: tmp` —
// which is exactly what a broken init defeats, since git's own directory walk-up would then take
// every subsequent `config`/`add`/`commit` call to the nearest ANCESTOR repository instead of
// failing. Fixed: assert BOTH the spawn's own exit status AND `tmp/.git`'s existence immediately
// after `init`, and FAIL LOUD before any `config` call ever runs. `-C tmp` is now explicit on
// every call too (belt-and-suspenders alongside `cwd: tmp`, so intent reads at the call site,
// not only in the spawn options object).
//
// r34b BOUNCE 1 L1/L2 (CONFIRMED, fixed) — INSPECT proved the assertions above were correct but
// UNDEFENDED: a mutation matrix showed stripping the `.git`-exists check alone left all 5 tests
// green, because the only broken shape any test drove was init exiting non-zero, which the STATUS
// assertion already catches first. Worse, the ordering test's own regression detector shelled out
// to REAL git against a `.git`-less `tmp` the moment the guard regressed -- performing the exact
// walk-up hazard it exists to catch. `GIT_CEILING_DIRECTORIES` pinned to `tmp`'s own parent below
// makes gitInit()'s own calls structurally incapable of reaching an ancestor repository, whatever
// state any assertion is in -- belt-and-suspenders on top of the assertions, not a replacement
// for them (git still refuses cleanly; the assertions still name WHY to a human reading the test
// output).
//
// r34b FOLD R1 (CONFIRMED, fixed) — RE-INSPECT caught this comment overstating its own reach: the
// pin above covered gitInit() only, and two other fixture git spawns in this file carried none --
// the `core.bare` write below (a `.git`-less `tmp`, under the exists-assertion-stripped mutation,
// let that write reach a real ancestor repository, reproducing the exact 2026-09-10 incident value)
// and `runVerify()`'s own child spawn. Both are pinned now; every fixture git spawn in this file --
// enumerate them: gitInit()'s init/config/config/add/commit, the `core.bare` write below, and
// runVerify()'s child -- every one carries the ceiling, so "every fixture call" is now true rather
// than aspirational.
//
// `spawn` is DI'd (defaults to the real `spawnSync`) so a test can prove the ORDERING itself —
// that a failed init is never followed by a single `config`/`add`/`commit` spawn — without
// needing a genuinely broken git binary.
function gitInit(tmp, { spawn } = {}) {
  // R14 / CWK-136: ONE spawn call, with its env: inline, so the git-spawn census (scripts/lib/git-env-census.mjs) can
  // read the property it enforces (env from gitTestEnv() alone) at the call, rather than through a shared opts object.
  // r34b bounce1 L2 — no fixture call can walk up past `tmp`'s own parent, structurally,
  // regardless of what `.git` does or does not exist inside `tmp` itself.
  // r5 -- AND no fixture call may inherit an ambient GIT_DIR/GIT_INDEX_FILE either: those
  // override BOTH cwd and the ceiling above, which is exactly how THIS repo's own `.git`
  // got flipped to `core.bare = true` at 2026-09-23 00:17:49 +07 when a linked worktree's
  // hook ran this very function. gitTestEnv() strips the whole GIT_* family before
  // re-adding the ceiling.
  // 05a F2: a finite clock (testing.md); a fixture git that stalls is killed, never waited on.
  // 09a: the canon census cannot follow a spawner bound as a default (spawn = spawnSync), so the real call is written out beside the DI one, each with its env inline.
  const run = (args) => (spawn
    ? spawn('git', args, { cwd: tmp, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', env: gitTestEnv(path.dirname(tmp)) })
    : spawnSync('git', args, { cwd: tmp, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', env: gitTestEnv(path.dirname(tmp)) }));
  const init = run(['init', '-q', '.']);
  assert.equal(init.status, 0, `fixture git init failed (exit ${init.status}): ${init.stderr || ''}`);
  assert.ok(fs.existsSync(path.join(tmp, '.git')),
    'fixture .git must exist before any git config runs against it -- a fixture whose init only ' +
    'LOOKS to have succeeded is one config write away from landing on the nearest real repository ' +
    'a directory walk-up finds (r34 ITEM A)');
  // Throwaway LOCAL identity — never touches the operator's own global git config.
  run(['-C', tmp, 'config', 'user.email', 'ci@coalface.invalid']);
  run(['-C', tmp, 'config', 'user.name', 'coalface-verify-test']);
  run(['-C', tmp, 'add', '-A']);
  run(['-C', tmp, 'commit', '-q', '-m', 'fixture']);
}

test('gitInit(): a failed init FAILs LOUD before any git config/add/commit spawn -- the ordering, not just the failure', () => {
  const tmp = mkTmpRepoCopy();
  try {
    // args[0] is 'init' for the first call, but '-C' for every call after (this fix's own
    // explicit `-C tmp` addition) -- verb() reads the real subcommand either shape.
    const verb = (args) => (args[0] === '-C' ? args[2] : args[0]);
    const calls = [];
    // r34b bounce1 L2 -- NEVER shells out to real git, for ANY verb: a regression detector
    // must not itself perform the hazard it exists to catch. Before this fix, a regressed
    // guard made this line run real `git -C <tmp> config …` against a `.git`-less `tmp`,
    // which is exactly the walk-up this whole rail exists to close.
    const brokenSpawn = (cmd, args) => {
      calls.push(verb(args)); // 'init' | 'config' | 'add' | 'commit'
      if (verb(args) === 'init') return { status: 1, stderr: 'synthetic init failure (red-first)' };
      return { status: 0 }; // fake success -- no child process, no real git, ever
    };
    assert.throws(() => gitInit(tmp, { spawn: brokenSpawn }), /fixture git init failed/,
      'a failed init must throw at the assertion, never proceed');
    assert.deepEqual(calls, ['init'],
      'zero config/add/commit spawns may run after a failed init -- proves the ORDER, not only that it eventually failed');
    assert.ok(!fs.existsSync(path.join(tmp, '.git')), 'no real .git was ever created by the intercepted init');

    // Green direction, same fixture, the REAL spawnSync: init succeeds, every step runs in order.
    calls.length = 0;
    const spy = (cmd, args, opts2) => { calls.push(verb(args)); return spawnSync(cmd, args, opts2); };
    gitInit(tmp, { spawn: spy });
    assert.deepEqual(calls, ['init', 'config', 'config', 'add', 'commit']);
    assert.ok(fs.existsSync(path.join(tmp, '.git')), 'a successful init leaves a real .git behind');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// r34b bounce1 L1 -- the case the original order named had NO test: init exits 0 (so the
// STATUS assertion is satisfied) but `.git` is never actually created (a pathological or
// misbehaving git binary). INSPECT's mutation matrix proved the exists-assertion was
// UNDEFENDED without this case: stripping it alone left every prior test green.
test('gitInit(): an init that exits 0 but creates NO .git still FAILs LOUD at the .git-exists assertion, zero further spawns', () => {
  const tmp = mkTmpRepoCopy();
  try {
    const verb = (args) => (args[0] === '-C' ? args[2] : args[0]);
    const calls = [];
    // Reports SUCCESS without ever running real git for any verb -- so `tmp/.git` never
    // materializes, driving exactly the branch the exists-assertion exists to catch.
    const fakeInit = (cmd, args) => { calls.push(verb(args)); return { status: 0 }; };
    assert.throws(() => gitInit(tmp, { spawn: fakeInit }),
      /fixture \.git must exist before any git config runs/,
      'a fake init reporting success with no real .git must still throw, at the EXISTS assertion');
    assert.deepEqual(calls, ['init'],
      'zero config/add/commit spawns may run when .git never materialized -- proves the ordering, not only the eventual failure');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('verify.mjs pointer-drift block RUNS under a real git repo (no NAMED SKIP)', () => {
  const tmp = mkTmpRepoCopy();
  try {
    gitInit(tmp);
    const r = runVerify(tmp);
    assert.equal(r.status, 0, `a pristine committed fixture must PASS, got:\n${r.stdout}${r.stderr}`);
    assert.doesNotMatch(r.stdout, /pointer drift NOT CHECKED/,
      'a real git repo must not take the no-.git NAMED SKIP');
    assert.match(r.stdout,
      /ok {3}every path this room points at resolves to a TRACKED file/,
      `the pointer-drift ok line must print once the block actually ran, got:\n${r.stdout}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('verify.mjs pointer-drift block FAILs LOUD when git check-ignore cannot run, never a silent pass', () => {
  const tmp = mkTmpRepoCopy();
  try {
    gitInit(tmp);
    // core.bare=true AFTER the commit: `git ls-files` keeps answering from the already-built
    // index (the tracked list stays correct — this is not the untracked-noise shape), while
    // `git check-ignore --stdin` refuses outright — "fatal: this operation must be run in a
    // work tree", exit 128. Real, portable git behaviour, no PATH shim needed (a bare
    // spawnSync with no shell:true resolves the real git.exe regardless of PATH order, so a
    // shim git on PATH would never be reached anyway — measured, not re-derived here).
    // r34b FOLD R1 -- pinned like every other fixture spawn: `tmp` has no ancestor .git of its
    // own concern here, but a `.git`-less `tmp` (the exists-assertion-stripped mutation) would
    // otherwise let this specific write land on whatever real repository os.tmpdir() sits under.
    // r5 -- and stripped of the ambient GIT_* family too, for the same reason as gitInit()/
    // runVerify() above: this exact write (`config core.bare true`) is the literal value the
    // 2026-09-23 00:17:49 +07 incident produced on THIS repo when an inherited GIT_DIR
    // redirected it there.
    spawnSync('git', ['config', 'core.bare', 'true'], {
      cwd: tmp,
      encoding: 'utf8',
      env: gitTestEnv(path.dirname(tmp)),
    });

    const r = runVerify(tmp);
    assert.equal(r.status, 1,
      `a check-ignore spawn that cannot run must FAIL the whole gate, got exit ${r.status}:\n${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /VERIFY: FAIL/);
    assert.doesNotMatch(r.stdout, /VERIFY: PASS/,
      'the gate must never report a clean pass when the check-ignore probe could not run at all');
    assert.match(r.stdout,
      /FAIL git check-ignore --stdin exited 128 -- fatal: this operation must be run in a work tree -- cannot tell which cited roots are gitignored/,
      "the classifier's own message must reach stdout, naming the exit status and the reason — not a swallowed failure");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('verify.mjs pointer-drift block NAMED SKIPs (never FAILs) when the tree has no .git', () => {
  // Deliberately NO gitInit() here — mkTmpRepoCopy() already excludes .git, so this is the
  // git-less path the two tests above no longer leave uncovered.
  const tmp = mkTmpRepoCopy();
  try {
    const r = runVerify(tmp);
    assert.equal(r.status, 0, `a git-less pristine copy must still PASS overall, got:\n${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /pointer drift NOT CHECKED: this directory is not a git repository/,
      'without .git the pointer-drift block must print a NAMED SKIP, never silently skip and never FAIL');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('31a (T-t418-5): a repository whose git index is truncated FAILs the pointer-drift block, never a NAMED SKIP as "not a git repository"', () => {
  const tmp = mkTmpRepoCopy();
  try {
    gitInit(tmp);
    // A truncated index makes `git ls-files` exit 128 with "index file smaller than expected": a fatal error, not a missing repository.
    fs.truncateSync(path.join(tmp, '.git', 'index'), 8);
    const r = runVerify(tmp);
    assert.equal(r.status, 1, `a repository git cannot read must FAIL the gate, got exit ${r.status}:\n${r.stdout}${r.stderr}`);
    assert.doesNotMatch(r.stdout, /this directory is not a git repository/,
      'a fatal git error must never be named "not a git repository"');
    assert.match(r.stdout, /FAIL pointer drift NOT CHECKED: git ls-files exited 128 -- fatal: .git\/index: index file smaller than expected/,
      `the FAIL line must quote git's own first stderr line, got:\n${r.stdout}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// r5 -- reproduces the REAL 2026-09-23 00:17:49 +07 hazard safely, in a sandbox this test
// owns end to end (this repo's own incident -- NOT the umbrella's separate 2026-09-10
// `core.bare` incident cited above, a different mechanism entirely). `S` plays the role of
// "the real repository a linked worktree's hook exports GIT_DIR/GIT_INDEX_FILE for" --
// gitInit() must build fixture `F`'s own .git without ever touching S, whatever an ambient
// GIT_DIR points at. In short: a pre-commit hook inside a linked worktree exports an absolute
// GIT_DIR, and a fixture that spread process.env into git flipped this repository to core.bare=true.
test('gitInit(): a planted ambient GIT_DIR/GIT_INDEX_FILE (the linked-worktree shape) never reaches the fixture spawn', () => {
  const sandboxParent = fs.mkdtempSync(path.join(os.tmpdir(), 'coalface-gitenv-sandbox-'));
  const f = fs.mkdtempSync(path.join(os.tmpdir(), 'coalface-gitenv-fixture-'));
  try {
    const s = path.join(sandboxParent, 'S');
    fs.mkdirSync(s);
    // A real, independent repo -- built under the CURRENT env, before anything is planted.
    gitInit(s);
    const sConfigBefore = fs.readFileSync(path.join(s, '.git', 'config'), 'utf8');
    assert.doesNotMatch(sConfigBefore, /bare\s*=\s*true/i, 'sandbox setup sanity: S must not start bare');

    const savedGitDir = process.env.GIT_DIR;
    const savedGitIndexFile = process.env.GIT_INDEX_FILE;
    let caught = null;
    try {
      // The absolute values a linked worktree's own pre-commit/pre-push hook exports (the r5
      // incident's real shape) -- planted ONLY here, scoped to S's own tmp tree, NEVER this
      // repo or anywhere outside this test's own tmp (r5's own rail).
      process.env.GIT_DIR = path.join(s, '.git');
      process.env.GIT_INDEX_FILE = path.join(s, '.git', 'index');
      try {
        gitInit(f);
      } catch (e) {
        // gitInit()'s OWN r34 .git-exists rail can fire first, when init silently targets S
        // instead of f -- itself a RED signal; caught here so the S-corruption assertions
        // below still run either way, never masked by an uncaught exception.
        caught = e;
      }
    } finally {
      if (savedGitDir === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = savedGitDir;
      if (savedGitIndexFile === undefined) delete process.env.GIT_INDEX_FILE; else process.env.GIT_INDEX_FILE = savedGitIndexFile;
    }

    const sConfigAfter = fs.readFileSync(path.join(s, '.git', 'config'), 'utf8');
    assert.equal(sConfigAfter, sConfigBefore,
      'S — the planted GIT_DIR target — must be byte-identical after building an unrelated fixture' +
      (caught ? ` (gitInit(f) also threw: ${caught.message})` : ''));
    assert.doesNotMatch(sConfigAfter, /bare\s*=\s*true/i,
      'S must never flip core.bare — the exact 2026-09-23 00:17:49 +07 incident value, reproduced safely in a sandbox');
    assert.ok(fs.existsSync(path.join(f, '.git')),
      'the fixture must get its own independent .git regardless of what an ambient GIT_DIR points at');
  } finally {
    fs.rmSync(sandboxParent, { recursive: true, force: true });
    fs.rmSync(f, { recursive: true, force: true });
  }
});

// R14 CWK-136 -- the git-spawn census is WIRED into the gate, not only unit-tested. Red-first: plant a fixture source
// file holding a git spawn whose env: spreads process.env (the pre-R5 shape that reopens the linked-worktree
// GIT_DIR hazard) and verify.mjs must FAIL, naming the census and the planted file:line; the pristine copy PASSes.
// The planted text is BUILT, never written as a literal call: this file is itself scanned by the census.
test('verify.mjs git-spawn census: a planted git spawn with env: process.env FAILs the gate, naming file:line', () => {
  const tmp = mkTmpRepoCopy();
  try {
    const clean = runVerify(tmp);
    assert.equal(clean.status, 0, `pristine copy must PASS, got:\n${clean.stdout}${clean.stderr}`);
    assert.match(clean.stdout, /ok {3}git spawn census: every one of \d+ git spawn\(s\)/);

    const GIT = "'git'";
    const planted = 'import { spawnSync } from ' + "'node:child_process'" + ';\nspawnSync(' + GIT + ", ['status'], { env: process.env });\n";
    fs.writeFileSync(path.join(tmp, 'scripts', 'planted-spawn.mjs'), planted, 'utf8');
    const red = runVerify(tmp);
    assert.equal(red.status, 1, 'a git spawn taking env from process.env must FAIL the gate');
    assert.match(red.stdout, /FAIL .*git spawn census: finding 1\/1: scripts\/planted-spawn\.mjs:2 spawnSync\('git', \.\.\.\) env: holds process\.env without gitEnv\(\)/);
    assert.match(red.stdout, /VERIFY: FAIL/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// R18b item 5 -- only RELEASED CHANGELOG history is exempt from the gitignored-root pointer check: published history is never
// fixed forward, and an entry written before `scratchpad/` was ignored cited it on a day it was ordinary. The TOP entry (the
// text the next Release body is built from) is checked as an ordinary surface, and so is any non-history surface.
const CITE = '\nSee `scratchpad/dispatch/old-return.md` for the detail.\n';
function ignoreScratchpad(tmp) {
  fs.appendFileSync(path.join(tmp, '.gitignore'), '\nscratchpad/\n');
}
// a new top entry [Unreleased] inserted above the first released heading, carrying the citation
function citeInTopEntry(tmp) {
  const p = path.join(tmp, 'CHANGELOG.md');
  const t = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  const at = t.search(/^## \[/m);
  fs.writeFileSync(p, t.slice(0, at) + '## [Unreleased]\n' + CITE + '\n' + t.slice(at));
}
// the citation appended to the LAST (oldest, released) entry
function citeInReleasedEntry(tmp) {
  fs.appendFileSync(path.join(tmp, 'CHANGELOG.md'), CITE);
}

function verifyAfter(plant) {
  const tmp = mkTmpRepoCopy();
  try {
    ignoreScratchpad(tmp);
    plant(tmp);
    gitInit(tmp);
    return runVerify(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('verify.mjs: a citation of a gitignored scratchpad path inside a RELEASED CHANGELOG entry PASSES the pointer gate', () => {
  const r = verifyAfter(citeInReleasedEntry);
  assert.equal(r.status, 0, `released history is exempt, got:\n${r.stdout}${r.stderr}`);
  assert.doesNotMatch(r.stdout, /FAIL CHANGELOG\.md cites/);
});

test('verify.mjs: the same citation in a NEW [Unreleased] top entry FAILs (the next Release body is built from it)', () => {
  const r = verifyAfter(citeInTopEntry);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /FAIL CHANGELOG\.md cites `scratchpad\/dispatch\/old-return\.md`, which lives under the gitignored `scratchpad`/);
});

test('verify.mjs: a NON-history surface (README) citing a gitignored scratchpad path still FAILs, naming it', () => {
  const r = verifyAfter((tmp) => fs.appendFileSync(path.join(tmp, 'README.md'), CITE));
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /FAIL README\.md cites `scratchpad\/dispatch\/old-return\.md`, which lives under the gitignored `scratchpad`/);
});

// R19 N-1 -- a `## [` line inside a fenced code block of the top entry is NOT a heading: it must not move the split early
// (case E: the citation below the fence is still in the top entry, so it must FAIL).
function citeBelowFenceInTopEntry(fenceChar) {
  return (tmp) => {
    const fence = fenceChar.repeat(3);
    const p = path.join(tmp, 'CHANGELOG.md');
    const t = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
    const at = t.search(/^## \[/m);
    const top = ['## [Unreleased]', '', 'Example of a heading:', fence, '## [9.9.9] - example', fence, CITE, ''].join('\n');
    fs.writeFileSync(p, t.slice(0, at) + top + '\n' + t.slice(at));
  };
}

test('verify.mjs: a citation below a ``` fence holding a heading-shaped line, inside the top entry, still FAILs', () => {
  const r = verifyAfter(citeBelowFenceInTopEntry('`'));
  assert.notEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /FAIL CHANGELOG\.md cites `scratchpad\/dispatch\/old-return\.md`, which lives under the gitignored `scratchpad`/);
});

test('verify.mjs: the same with a ~~~ fence still FAILs', () => {
  const r = verifyAfter(citeBelowFenceInTopEntry('~'));
  assert.notEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /FAIL CHANGELOG\.md cites `scratchpad\/dispatch\/old-return\.md`, which lives under the gitignored `scratchpad`/);
});

// R20 (UMB-427 4 = a, ONE FLOCK ONE COLOR with CoalMine 82a55cc) -- the CHANGELOG top entry gets the FULL pointer check:
// the resolve check as well as the gitignored-root check. A dead path in a new entry must fail before it ships.
function topEntryWith(line) {
  return (tmp) => {
    const p = path.join(tmp, 'CHANGELOG.md');
    const t = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
    const at = t.search(/^## \[/m);
    fs.writeFileSync(p, t.slice(0, at) + '## [Unreleased]\n\n' + line + '\n\n' + t.slice(at));
  };
}

test('verify.mjs: a new [Unreleased] top entry citing a path that resolves to nothing FAILs the pointer gate', () => {
  const r = verifyAfter(topEntryWith('See `scripts/lib/nowhere.mjs` for the detail.'));
  assert.notEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /FAIL CHANGELOG\.md cites `scripts\/lib\/nowhere\.mjs`, which does not resolve in this repo/);
});

// THE CONVENTION for a Removed/Changed line that names a file the release deleted: cite it with the tag it last lived in,
// `v0.13.0:scripts/lib/admission-control.mjs`. The gate reads that as a path into another revision: it is not resolved
// against this tree, it is checked against the tag (a typo FAILs, a tag missing from a shallow clone is a named SKIP).
test('verify.mjs: a top entry naming a deleted file with the tag form (vX.Y.Z:path) PASSES; the bare path FAILs and the message states the convention', () => {
  const ok = verifyTagged('Removed `v0.0.1:scripts/verify.mjs`, the cores formula.');
  assert.equal(ok.status, 0, `the tag form is skipped, got:\n${ok.stdout}${ok.stderr}`);
  const bad = verifyAfter(topEntryWith('Removed `scripts/lib/admission-control.mjs`, the cores formula.'));
  assert.notEqual(bad.status, 0);
  assert.match(bad.stdout, /FAIL CHANGELOG\.md cites `scripts\/lib\/admission-control\.mjs`, which does not resolve in this repo/);
  assert.match(bad.stdout, /does not resolve in this repo[.] If this names a file this release deleted: cite it with the tag it last lived in, `vX\.Y\.Z:path`/);
});

test('verify.mjs: a released (second and later) entry naming a missing path still PASSES (history is never fixed forward)', () => {
  const r = verifyAfter((tmp) => fs.appendFileSync(path.join(tmp, 'CHANGELOG.md'), '\nSee `scripts/lib/nowhere.mjs`.\n'));
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

// R20 L-3 -- an UNCLOSED fence in the top entry hides every later heading, so the whole file would be checked as the top
// entry and fail on released history with no word about the fence. The gate now names the fence and where it opened.
test('verify.mjs: an unclosed code fence in the CHANGELOG top entry FAILs naming the unclosed fence and its line', () => {
  const r = verifyAfter((tmp) => {
    const p = path.join(tmp, 'CHANGELOG.md');
    const t = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
    const at = t.search(/^## \[/m);
    fs.writeFileSync(p, t.slice(0, at) + '## [Unreleased]\n\nAn example that never closes:\n' + '`'.repeat(3) + '\nsome text\n\n' + t.slice(at));
  });
  assert.notEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /FAIL CHANGELOG\.md has an unclosed code fence opened at line \d+/);
});

// 05a L-2, through the real gate: the fixture repo is tagged v0.0.1 after its first commit, so `v0.0.1:scripts/verify.mjs`
// existed at that tag and `v0.0.1:scripts/typo-nowhere.mjs` never did.
function verifyTagged(line) {
  const tmp = mkTmpRepoCopy();
  try {
    topEntryWith(line)(tmp);
    gitInit(tmp);
    const t = spawnSync('git', ['-c', 'tag.gpgsign=false', 'tag', 'v0.0.1'], { cwd: tmp, encoding: 'utf8', env: gitTestEnv(path.dirname(tmp)) });
    assert.equal(t.status, 0, `fixture tag: ${t.stderr}`);
    return runVerify(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('verify.mjs: a top-entry vX.Y.Z:path citation that existed at the tag PASSES; a typo inside the form FAILs naming the tag', () => {
  const ok = verifyTagged('Removed `v0.0.1:scripts/verify.mjs`.');
  assert.equal(ok.status, 0, `${ok.stdout}${ok.stderr}`);
  const bad = verifyTagged('Removed `v0.0.1:scripts/typo-nowhere.mjs`.');
  assert.notEqual(bad.status, 0);
  assert.match(bad.stdout, /FAIL CHANGELOG\.md cites `v0\.0\.1:scripts\/typo-nowhere\.mjs`, but that file did not exist at v0\.0\.1/);
});

// 05a F1: CI checks out depth 1 with NO tags. A valid citation then cannot be answered, and the gate must say the TAG is
// missing (a named SKIP, exit 0), never that the author's path did not exist. Four cases: tag absent, tag present + file
// present, tag present + file absent (above), no .git (the pre-existing skip).
test('verify.mjs: a vX.Y.Z:path citation in a clone WITHOUT that tag is a named SKIP, not a FAIL (05a F1)', () => {
  const tmp = mkTmpRepoCopy();
  try {
    topEntryWith('Removed `v0.0.1:scripts/verify.mjs`.')(tmp);
    gitInit(tmp); // a committed fixture with no tag at all: CI's shape
    const r = runVerify(tmp);
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /--\s+CHANGELOG\.md cites `v0\.0\.1:scripts\/verify\.mjs`; tag v0\.0\.1 is not in this clone, so the file was not checked \(git fetch --tags checks it\)/);
    assert.ok(!/did not exist at v0\.0\.1/.test(r.stdout), 'the missing tag is not blamed on the file');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('verify.mjs: a vX.Y.Z:path citation with no .git at all stays skipped, exit 0 (05a F1, the no-git leg)', () => {
  const tmp = mkTmpRepoCopy();
  try {
    topEntryWith('Removed `v0.0.1:scripts/verify.mjs`.')(tmp);
    const r = runVerify(tmp); // no gitInit: no .git
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.ok(!/did not exist at v0\.0\.1/.test(r.stdout));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// 15b item 7 (E1 t105, CoalHearth's class in this room): the gate pins the exec form of hooks/hooks.json, command "node" + args, AND the entry's type. An entry with no type, or a
// "prompt" entry (a hook whose decision is a model's judgment, hooks-safety.md section 9), must FAIL; the plugin/ twin is changed in step so only the shape is under test.
for (const [label, mutate] of [
  ['with no type', (e) => { delete e.type; }],
  ['of type "prompt"', (e) => { e.type = 'prompt'; }],
]) {
  test(`verify.mjs: a hooks.json SessionStart entry ${label} FAILs the exec-form check (the control keeps type command and passes it)`, (t) => {
    const tmp = mkTmpRepoCopy();
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const control = runVerify(tmp);
    assert.match(control.stdout, /ok {3}hooks\.json wires SessionStart in exec form/);
    for (const rel of [['hooks', 'hooks.json'], ['plugin', 'hooks', 'hooks.json']]) {
      const p = path.join(tmp, ...rel);
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      mutate(j.hooks.SessionStart[0].hooks[0]);
      fs.writeFileSync(p, JSON.stringify(j, null, 2) + '\n');
    }
    const r = runVerify(tmp);
    assert.notEqual(r.status, 0, r.stdout);
    assert.match(r.stdout, /FAIL hooks\.json does not wire the conductor in exec form/);
  });
}

// ---------------------------------------------------------------- 30a class (ii): the gate ALONE in an empty tree names its failures
// node/runtime.md section 1: a gate's own top-level imports link before its first try/catch exists, so an absent lib is a link-time crash with no
// FAIL line and no summary. Copied ALONE into an empty tree, the gate must exit non-zero, print at least one FAIL line and its summary, and
// print no module-link error and no stack frame.
test('30a (ii): verify.mjs copied ALONE into an empty tree exits non-zero with FAIL lines and the summary, never a link error', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coalface-verify-alone-'));
  try {
    fs.mkdirSync(path.join(tmp, 'scripts'), { recursive: true });
    fs.copyFileSync(path.join(repo, 'scripts', 'verify.mjs'), path.join(tmp, 'scripts', 'verify.mjs'));
    const r = spawnSync(process.execPath, [path.join(tmp, 'scripts', 'verify.mjs')], {
      encoding: 'utf8', timeout: 120000, killSignal: 'SIGKILL', windowsHide: true, env: testChildEnv(),
    });
    assert.notEqual(r.status, 0, 'a gate with missing libs must exit non-zero');
    assert.match(r.stdout, /^ {2}FAIL /m, 'at least one enumerated FAIL line on stdout');
    assert.match(r.stdout, /^VERIFY: FAIL \(\d+\)$/m, 'the summary line');
    assert.doesNotMatch(r.stdout + r.stderr, /ERR_MODULE_NOT_FOUND/, 'no link-time module error');
    assert.doesNotMatch(r.stdout + r.stderr, /\n\s+at .+\(.+:\d+:\d+\)/, 'no stack frame');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
