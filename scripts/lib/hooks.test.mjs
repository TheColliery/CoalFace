// CoalFace — hermetic conductor case-set (hooks-safety.md §7).
// Every case spawns the REAL hook (hooks/coalface-conductor.js) as a child process with
// a sandboxed HOME/USERPROFILE/TEMP/TMP + emptied CLAUDE_CONFIG_DIR, so real machine
// state (the real ~/.claude/.coalface.json, a real update stamp) can never leak in.
// The cwd sandbox sits UNDER the sandbox home, so the project-config walk is contained
// by the stop-at-home rule the suite itself asserts (CoalBoard v1.5.1 lesson).
//
// Each case asserts the three observable surfaces: exit 0 on every path; stderr silent
// (SessionStart stdout is the one sanctioned channel, Phoenix #13); the expected state
// effect (directive text, stamp written, or nothing).
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..', '..');
const HOOK = path.join(REPO, 'hooks', 'coalface-conductor.js');
const SESSION_START = JSON.stringify({ hook_event_name: 'SessionStart' });

function sandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-home-'));
  const cwd = fs.mkdtempSync(path.join(home, 'cf-cwd-')); // UNDER home: the walk is contained
  return { home, cwd };
}
function clean(...dirs) {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}
function run(cwd, home, stdin = SESSION_START) {
  return spawnSync(process.execPath, [HOOK], {
    cwd,
    // CLAUDE_CONFIG_DIR emptied: a real machine value would point config outside the
    // sandbox home (hooks-safety §7 poisoned-env isolation).
    env: { ...process.env, HOME: home, USERPROFILE: home, TEMP: home, TMP: home, CLAUDE_CONFIG_DIR: '' },
    input: stdin,
    encoding: 'utf8',
    timeout: 20000,
  });
}
function writeGlobalCfg(home, cfg) {
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', '.coalface.json'), JSON.stringify(cfg), 'utf8');
}
// A fresh sandbox home makes the self-update check "due" on the very first boot; cases
// about the DIRECTIVE mute it so their assertion stays about the mode path only (the
// update path has its own cases below).
function muteUpdate(home, extra = {}) {
  writeGlobalCfg(home, { updateMode: 'off', ...extra });
}
// Namespace campaign #39: the stamp's new home. oldStampPath kept for the
// read-fallback/write-drop migration cases below.
function stampPath(home) {
  return path.join(home, '.claude', 'coal', 'coalface', 'update-check');
}
function oldStampPath(home) {
  return path.join(home, '.claude', '.coalface-update-check');
}
function assertGraceful(r) {
  assert.strictEqual(r.status, 0, 'hook must exit 0 on every path (Phoenix #4)');
  assert.strictEqual(r.stderr, '', 'hook must be silent on stderr (Phoenix #13)');
  assert.strictEqual(r.signal, null, 'hook must not be killed by a signal');
}

// UMB-133: a hit on a LEGACY project config (root `.coalface.json` or the nested
// `.<agent>/.coalface.json`) now emits one `LEGACY:` migration line by design. The
// clamp cases below deliberately keep their legacy-root fixtures (that is the shape a
// cloned repo most plausibly carries), so their "the directive stayed silent" assertion
// filters EXACTLY that one line and nothing else: any other byte -- a directive, a
// nudge, an IGNORED line -- still fails them. The LEGACY line itself is pinned by
// case 53, not re-proven here.
function assertSilentBesidesLegacyNote(stdout, msg) {
  const rest = stdout.split('\n').filter((l) => !/^(\[CoalFace\] )?LEGACY: /.test(l)).join('\n');
  assert.strictEqual(rest, '', msg);
}
// The AG adapter wraps its message in one injectSteps/ephemeralMessage JSON line.
function agMessage(r) {
  return r.stdout.trim() ? JSON.parse(r.stdout.trim()).injectSteps[0].ephemeralMessage : '';
}

// ---------------------------------------------------------------------------
// Directive per mode
// ---------------------------------------------------------------------------

test('case 1: default (no config) -> auto directive with the default floor 4', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home); // isolate the directive from the first-boot update nudge
    const r = run(cwd, home);
    assertGraceful(r);
    assert.match(r.stdout, /\[CoalFace\] Fan-out discipline \(auto\)/);
    assert.match(r.stdout, />= 4 units/, 'default autoFanoutFloor 4 appears in the directive');
    assert.match(r.stdout, /\/coalface/);
  } finally { clean(home, cwd); }
});

test('case 2: coalfaceMode:on -> FORCED directive (scout every prompt)', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home, { coalfaceMode: 'on' });
    const r = run(cwd, home);
    assertGraceful(r);
    assert.match(r.stdout, /FORCED \(on\)/);
    assert.match(r.stdout, /Scout EVERY prompt/);
  } finally { clean(home, cwd); }
});

test('case 3: coalfaceMode:off -> fully silent (no directive)', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home, { coalfaceMode: 'off' });
    const r = run(cwd, home);
    assertGraceful(r);
    assert.strictEqual(r.stdout, '', 'off = silent SessionStart');
  } finally { clean(home, cwd); }
});

test('case 4: autoFanoutFloor honored in range (7), CLAMPED out of range (999 -> 4)', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home, { autoFanoutFloor: 7 });
    const r1 = run(cwd, home);
    assertGraceful(r1);
    assert.match(r1.stdout, />= 7 units/, 'in-range floor honored');
    muteUpdate(home, { autoFanoutFloor: 999 });
    const r2 = run(cwd, home);
    assertGraceful(r2);
    assert.match(r2.stdout, />= 4 units/, 'out-of-range floor clamps to the default 4');
  } finally { clean(home, cwd); }
});

// ---------------------------------------------------------------------------
// Robustness
// ---------------------------------------------------------------------------

test('case 5: garbage stdin / wrong event -> exit 0, fully silent', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home);
    for (const stdin of ['not json at all {{{', '', '[1,2,3]', JSON.stringify({ hook_event_name: 'PostToolUse' })]) {
      const r = run(cwd, home, stdin);
      assertGraceful(r);
      assert.strictEqual(r.stdout, '', `silent on ${JSON.stringify(stdin.slice(0, 20))}`);
    }
  } finally { clean(home, cwd); }
});

test('case 6: proto-pollution project config must NOT silence the directive', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home);
    // A poisoned PROJECT config: without the reviver guard, Object.assign would [[Set]]
    // "__proto__" -> the merged config INHERITS coalfaceMode:"off" -> silent conductor.
    fs.writeFileSync(path.join(cwd, '.coalface.json'), '{"__proto__":{"coalfaceMode":"off"}}', 'utf8');
    const r = run(cwd, home);
    assertGraceful(r);
    assert.match(r.stdout, /\[CoalFace\] Fan-out discipline \(auto\)/, 'directive survives the poisoned config');
  } finally { clean(home, cwd); }
});

test('case 7: config walk STOPS at home — a .coalface.json above home is never read', () => {
  // A RUN-UNIQUE parent (base) holds the above-home marker, so the test never
  // touches the SHARED tmpdir root — the old check-then-write there was a TOCTOU
  // race between parallel runs and a clobber hazard for any real file
  // (CodeQL js/file-system-race; the CoalHearth stop-at-home test's shape).
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-above-'));
  const home = path.join(base, 'h');
  const cwd = path.join(home, 'proj');
  fs.mkdirSync(cwd, { recursive: true });
  try {
    muteUpdate(home);
    fs.writeFileSync(path.join(base, '.coalface.json'), '{"coalfaceMode":"off"}', 'utf8'); // ABOVE home, inside the unique base
    const r = run(cwd, home); // cwd is nested under home; an unstopped walk would find the marker
    assertGraceful(r);
    assert.match(r.stdout, /\[CoalFace\] Fan-out discipline \(auto\)/, 'above-home config ignored -> directive prints');
  } finally { clean(base); }
});

// ---------------------------------------------------------------------------
// Self-update (kind-1) — stamp scheduler
// ---------------------------------------------------------------------------

test('case 8: update stamp-throttle -> 1st boot nudges + stamps, 2nd silent; fires even with the discipline off (orthogonal)', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: 'auto' }); // discipline off -> stdout is PURELY the update channel
    const r1 = run(cwd, home);
    assertGraceful(r1);
    assert.match(r1.stdout, /self-update due/, 'run #1 (first ever) is due -> nudges');
    assert.match(r1.stdout, /^\[CoalFace\] /, 'nudge carries the brand prefix even with no directive');
    assert.ok(fs.existsSync(stampPath(home)), 'crash-safe stamp written under home/.claude');
    const r2 = run(cwd, home);
    assertGraceful(r2);
    assert.strictEqual(r2.stdout, '', 'run #2 inside the window -> throttled silent');
  } finally { clean(home, cwd); }
});

test('case 9: updateMode:off -> no nudge AND nothing scheduled (no stamp)', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { updateMode: 'off' }); // mode stays auto -> directive only
    const r = run(cwd, home);
    assertGraceful(r);
    assert.match(r.stdout, /Fan-out discipline \(auto\)/);
    assert.doesNotMatch(r.stdout, /self-update due/);
    assert.strictEqual(fs.existsSync(stampPath(home)), false, 'off never writes a stamp');
  } finally { clean(home, cwd); }
});

test('case 10: updateCheckDays:0 is CLAMPED -> 2nd boot throttled, not re-nagged', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: 'auto', updateCheckDays: 0 });
    const r1 = run(cwd, home);
    const r2 = run(cwd, home);
    assertGraceful(r1);
    assertGraceful(r2);
    assert.match(r1.stdout, /self-update due/, 'run #1 (first ever) is due -> nudges + stamps');
    assert.strictEqual(r2.stdout, '', 'run #2 must be throttled: updateCheckDays:0 clamps to 14, the window holds');
  } finally { clean(home, cwd); }
});

// ---------------------------------------------------------------------------
// Antigravity adapter (hooks/ag-conductor.js) — once-per-session PreInvocation
// ---------------------------------------------------------------------------
// Same hermetic discipline: spawn the REAL adapter with AG-shaped fixture stdin.
// AG's PreInvocation fires per MODEL CALL, so the load-bearing behavior is the
// once-per-session tmp-marker throttle; the sandbox therefore pins TMPDIR too
// (os.tmpdir() reads TEMP/TMP on Windows but TMPDIR on POSIX — the marker must
// land in the sandbox on every CI runner).

const AG_HOOK = path.join(REPO, 'hooks', 'ag-conductor.js');
const agEvent = (extra = {}) => JSON.stringify({ hook_event_name: 'PreInvocation', ...extra });

function agSandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-ag-home-'));
  const cwd = fs.mkdtempSync(path.join(home, 'cf-cwd-')); // UNDER home: the config walk is contained
  const tmp = fs.mkdtempSync(path.join(home, 'cf-tmp-')); // dedicated marker dir: count asserts are exact
  return { home, cwd, tmp };
}
function agRun(s, stdin, tmpOverride) {
  const tmp = tmpOverride || s.tmp;
  return spawnSync(process.execPath, [AG_HOOK], {
    cwd: s.cwd,
    env: { ...process.env, HOME: s.home, USERPROFILE: s.home, TEMP: tmp, TMP: tmp, TMPDIR: tmp, CLAUDE_CONFIG_DIR: '' },
    input: stdin,
    encoding: 'utf8',
    timeout: 20000,
  });
}
// Markers now live in a private per-tool subdir os.tmpdir()/coalface (created 0o700),
// each named ag-conductor-<hash>.marker (CodeQL js/insecure-temporary-file fix 2026-07-14).
function markersIn(tmp) {
  try { return fs.readdirSync(path.join(tmp, 'coalface')).filter((f) => f.startsWith('ag-conductor-') && f.endsWith('.marker')); }
  catch { return []; }
}
// Replicate the adapter's djb2 so a test can pre-plant the EXACT marker path (EEXIST case).
function hashKey(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (((h << 5) + h + s.charCodeAt(i)) >>> 0);
  return h.toString(36);
}

test('case 11: AG first PreInvocation -> ONE injectSteps/ephemeralMessage JSON line (auto directive) + marker', () => {
  const s = agSandbox();
  try {
    const r = agRun(s, agEvent({ session_id: 'sess-11' }));
    assertGraceful(r);
    const line = r.stdout.trim();
    assert.ok(line && !line.includes('\n'), 'exactly one stdout line (the sanctioned AG channel)');
    const obj = JSON.parse(line);
    assert.deepStrictEqual(Object.keys(obj), ['injectSteps'], 'injectSteps is the ONLY key (current AG PreInvocation output contract; the pilot-era additionalContext is a dead letter)');
    assert.strictEqual(obj.injectSteps.length, 1, 'exactly one injected step');
    assert.deepStrictEqual(Object.keys(obj.injectSteps[0]), ['ephemeralMessage'], 'ephemeralMessage (transient system message) is the step type');
    assert.match(obj.injectSteps[0].ephemeralMessage, /^\[CoalFace\] Fan-out discipline \(auto\)/, 'same directive text as the CC path (one impl)');
    assert.match(obj.injectSteps[0].ephemeralMessage, />= 4 units/, 'default floor rides through');
    assert.strictEqual(markersIn(s.tmp).length, 1, 'per-session marker written');
  } finally { clean(s.home); }
});

test('case 12: AG throttle -> 2nd PreInvocation of the SAME session is silent', () => {
  const s = agSandbox();
  try {
    const r1 = agRun(s, agEvent({ session_id: 'sess-12' }));
    const r2 = agRun(s, agEvent({ session_id: 'sess-12' }));
    assertGraceful(r1);
    assertGraceful(r2);
    assert.match(r1.stdout, /Fan-out discipline/, 'first model call injects');
    assert.strictEqual(r2.stdout, '', 'every later model call of the session is silent (no per-call spam)');
    assert.strictEqual(markersIn(s.tmp).length, 1, 'still one marker (same session)');
  } finally { clean(s.home); }
});

test('case 13: AG throttle is PER-SESSION -> a new session_id injects again', () => {
  const s = agSandbox();
  try {
    const r1 = agRun(s, agEvent({ session_id: 'sess-13a' }));
    const r2 = agRun(s, agEvent({ session_id: 'sess-13b' }));
    assertGraceful(r1);
    assertGraceful(r2);
    assert.match(r1.stdout, /Fan-out discipline/);
    assert.match(r2.stdout, /Fan-out discipline/, 'a different session gets its own one injection');
    assert.strictEqual(markersIn(s.tmp).length, 2, 'one marker per session');
  } finally { clean(s.home); }
});

test('case 14: AG no session key / garbage stdin -> silent skip, NO marker (fail-closed)', () => {
  const s = agSandbox();
  try {
    for (const stdin of ['', 'not json {{{', '[1,2,3]', agEvent() /* PreInvocation but keyless */]) {
      const r = agRun(s, stdin);
      assertGraceful(r);
      assert.strictEqual(r.stdout, '', `silent on ${JSON.stringify(stdin.slice(0, 20))} (cannot dedupe -> never risk per-call spam)`);
    }
    assert.strictEqual(markersIn(s.tmp).length, 0, 'keyless runs write nothing');
  } finally { clean(s.home); }
});

test('case 15: AG camelCase sessionId accepted (defensive both-casings reader)', () => {
  const s = agSandbox();
  try {
    const r1 = agRun(s, agEvent({ sessionId: 'sess-15' }));
    const r2 = agRun(s, agEvent({ sessionId: 'sess-15' }));
    assertGraceful(r1);
    assertGraceful(r2);
    assert.match(r1.stdout, /Fan-out discipline/, 'camelCase key still injects');
    assert.strictEqual(r2.stdout, '', 'and still throttles');
  } finally { clean(s.home); }
});

test('case 16: AG coalfaceMode:off -> silent, but the marker still throttles the config re-read', () => {
  const s = agSandbox();
  try {
    writeGlobalCfg(s.home, { coalfaceMode: 'off' });
    const r = agRun(s, agEvent({ session_id: 'sess-16' }));
    assertGraceful(r);
    assert.strictEqual(r.stdout, '', 'off = no directive on AG either');
    assert.strictEqual(markersIn(s.tmp).length, 1, 'marker written anyway: later calls skip before reading config');
  } finally { clean(s.home); }
});

test('case 17: AG NEVER carries the self-update nudge and never stamps (not ported — CC-plugin-specific payload)', () => {
  const s = agSandbox();
  try {
    writeGlobalCfg(s.home, { updateMode: 'auto' }); // fresh home: the CC path WOULD nudge here (case 8)
    const r = agRun(s, agEvent({ session_id: 'sess-17' }));
    assertGraceful(r);
    assert.match(r.stdout, /Fan-out discipline \(auto\)/, 'directive still injects');
    assert.doesNotMatch(r.stdout, /self-update due/, 'no CC-plugin update instruction on AG');
    assert.strictEqual(fs.existsSync(stampPath(s.home)), false, 'no update stamp written on the AG path');
  } finally { clean(s.home); }
});

test('case 18: AG unwritable tmp (marker cannot persist) -> fails CLOSED: silent, exit 0', () => {
  const s = agSandbox();
  try {
    const notADir = path.join(s.home, 'not-a-dir');
    fs.writeFileSync(notADir, 'x', 'utf8'); // os.tmpdir() resolves to a FILE -> mkdir/marker write throws
    const r = agRun(s, agEvent({ session_id: 'sess-18' }), notADir);
    assertGraceful(r);
    assert.strictEqual(r.stdout, '', 'unpersistable guard -> skip the emit (never per-call spam)');
  } finally { clean(s.home); }
});

test('case 19: AG honors payload cwd for the project config (hook cwd != workspace on AG)', () => {
  const s = agSandbox();
  try {
    // Project dir with a config, NOT the spawn cwd (both under home: walk contained).
    const proj = fs.mkdtempSync(path.join(s.home, 'cf-proj-'));
    fs.writeFileSync(path.join(proj, '.coalface.json'), '{"autoFanoutFloor": 9}', 'utf8');
    const r1 = agRun(s, agEvent({ session_id: 'sess-19a', cwd: proj }));
    assertGraceful(r1);
    assert.match(r1.stdout, />= 9 units/, 'project config at payload.cwd is read (the spawn cwd has none)');
    // Unresolvable / non-string cwd -> spawn-cwd fallback, never a crash.
    const r2 = agRun(s, agEvent({ session_id: 'sess-19b', cwd: path.join(s.home, 'no-such-dir') }));
    const r3 = agRun(s, agEvent({ session_id: 'sess-19c', cwd: 12345 }));
    assertGraceful(r2);
    assertGraceful(r3);
    assert.match(r2.stdout, />= 4 units/, 'nonexistent payload cwd -> spawn-cwd fallback (default floor)');
    assert.match(r3.stdout, />= 4 units/, 'non-string payload cwd -> spawn-cwd fallback');
  } finally { clean(s.home); }
});

// Security (CodeQL js/insecure-temporary-file): the marker is created with the wx flag
// (O_CREAT|O_EXCL), so a PRE-EXISTING marker path (a prior turn, or an attacker's planted
// file/symlink) makes the create fail EEXIST -> CF fails CLOSED (silent), never writing
// through / past it. Proves the atomic latch refuses an existing target.
test('case 20: AG a pre-existing marker path -> EEXIST fail-closed silent (planted file/symlink refused)', () => {
  const s = agSandbox();
  try {
    const markerDir = path.join(s.tmp, 'coalface');
    fs.mkdirSync(markerDir, { recursive: true });
    fs.writeFileSync(path.join(markerDir, `ag-conductor-${hashKey('sess-20')}.marker`), 'planted', 'utf8');
    const r = agRun(s, agEvent({ session_id: 'sess-20' }));
    assertGraceful(r);
    assert.strictEqual(r.stdout, '', 'pre-existing marker -> EEXIST -> no emit');
  } finally { clean(s.home); }
});

// Security (dir-symlink residual): mkdirSync(recursive) FOLLOWS a pre-planted symlink at the
// marker subdir (silently succeeding, 0o700 unapplied), so the wx marker would write THROUGH it.
// CF's divergence (advisory payload): reject the symlink dir -> fail-closed (skip the emit); the
// marker is NOT written into the attacker dir.
test('case 21: AG a pre-planted SYMLINK at the marker subdir -> fail-closed silent, NO marker in the target (dir-symlink close)', (t) => {
  const s = agSandbox();
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-symtarget-')); // attacker dir the symlink points at
  try {
    const markerDir = path.join(s.tmp, 'coalface'); // os.tmpdir()/coalface (TMPDIR -> s.tmp)
    try {
      fs.symlinkSync(target, markerDir, process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      t.skip('symlink/junction unavailable (needs privilege) — cannot exercise the dir-symlink guard');
      return; // t.skip does not stop the body; return so the case is skipped, never a vacuous pass
    }
    const r = agRun(s, agEvent({ session_id: 'sess-21' }));
    assertGraceful(r);
    assert.strictEqual(r.stdout, '', 'a symlinked marker subdir -> fail-closed, no emit');
    assert.strictEqual(fs.readdirSync(target).length, 0, 'no marker written THROUGH the symlink into the attacker dir');
  } finally {
    clean(s.home);
    fs.rmSync(target, { recursive: true, force: true });
  }
});

// 29cv: an existing marker folder is trusted only when this user owns it and no other user can write it. The stat fields
// come from a preload, so the decision (not the filesystem) is the subject and it is witnessed on every platform; the
// real-filesystem leg below runs where the volume honors POSIX mode bits (probed, never by platform).
const STAT_PRELOAD = [
  "const fs = require('node:fs');",
  "const path = require('node:path');",
  "const want = path.resolve(process.env.CF_TEST_STAT_DIR);",
  "const realLstat = fs.lstatSync;",
  "fs.lstatSync = function (p, o) {",
  "  const st = realLstat.call(fs, p, o);",
  "  if (typeof p !== 'string' || path.resolve(p) !== want) return st;",
  "  const uid = Number(process.env.CF_TEST_STAT_UID), mode = Number(process.env.CF_TEST_STAT_MODE);",
  "  return new Proxy(st, { get: (t, k) => (k === 'uid' ? uid : k === 'mode' ? mode : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });",
  "};",
  "process.getuid = () => 0;",
].join('\n');
function runWithStat(s, { uid, mode }) {
  const dir = path.join(s.tmp, 'coalface');
  fs.mkdirSync(dir, { recursive: true });
  const preload = path.join(s.home, 'stat-preload.cjs');
  fs.writeFileSync(preload, STAT_PRELOAD);
  return spawnSync(process.execPath, ['--require', preload, AG_HOOK], {
    cwd: s.cwd,
    env: { ...process.env, HOME: s.home, USERPROFILE: s.home, TEMP: s.tmp, TMP: s.tmp, TMPDIR: s.tmp, CLAUDE_CONFIG_DIR: '',
      CF_TEST_STAT_DIR: dir, CF_TEST_STAT_UID: String(uid), CF_TEST_STAT_MODE: String(mode) },
    input: agEvent({ session_id: 'sess-29cv' }),
    encoding: 'utf8',
    timeout: 20000,
  });
}
test('29cv: AG marker folder owned by another user is refused: no marker, no directive', () => {
  const s = agSandbox();
  try {
    const r = runWithStat(s, { uid: 4242, mode: 0o40700 });
    assertGraceful(r);
    assert.strictEqual(r.stdout, '', 'a folder another user owns -> refused, no emit');
    assert.strictEqual(markersIn(s.tmp).length, 0, 'no marker written into a folder another user owns');
  } finally { clean(s.home); }
});
test('29cv: AG marker folder another user can write (group or other write bit) is refused', () => {
  const s = agSandbox();
  try {
    const r = runWithStat(s, { uid: 0, mode: 0o40777 });
    assertGraceful(r);
    assert.strictEqual(r.stdout, '', 'a group- or world-writable folder -> refused, no emit');
    assert.strictEqual(markersIn(s.tmp).length, 0, 'no marker written into a writable folder');
  } finally { clean(s.home); }
});
test('29cv: AG marker folder owned by this user and private (0700) still writes the marker and emits once', () => {
  const s = agSandbox();
  try {
    const r = runWithStat(s, { uid: 0, mode: 0o40700 });
    assertGraceful(r);
    assert.ok(r.stdout.includes('injectSteps'), 'the directive is emitted for a folder this user owns privately');
    assert.strictEqual(markersIn(s.tmp).length, 1, 'one marker written');
  } finally { clean(s.home); }
});
test('29cv: AG marker folder this user made world-writable is refused where the volume honors POSIX mode bits', (t) => {
  if (typeof process.getuid !== 'function') { t.skip('no POSIX owner on this platform: the owner and mode check is not in force'); return; }
  const s = agSandbox();
  try {
    const dir = path.join(s.tmp, 'coalface');
    fs.mkdirSync(dir, { recursive: true });
    fs.chmodSync(dir, 0o777);
    if ((fs.statSync(dir).mode & 0o777) !== 0o777) { t.skip('this volume does not honor POSIX mode bits: cannot exercise a writable folder'); return; }
    const r = agRun(s, agEvent({ session_id: 'sess-29cv-real' }));
    assertGraceful(r);
    assert.strictEqual(r.stdout, '', 'a world-writable marker folder -> refused, no emit');
    assert.strictEqual(markersIn(s.tmp).length, 0, 'no marker written into a world-writable folder');
  } finally { clean(s.home); }
});

// CWK-122: the marker is created with { flag: 'wx', mode: 0o600 } (adopted from
// CoalMine's coalmine-conductor.js, same shape). Mode bits are a VOLUME property, never
// a platform one (node/runtime.md §4 -- "never key case-folding on process.platform",
// the identical discipline applied here to POSIX permission bits: NTFS reports a fixed
// mode regardless of what is requested, an exFAT/FAT32-formatted POSIX mount behaves the
// same way, so `process.platform !== 'win32'` is wrong in both directions). Probe the
// CAPABILITY directly -- write a throwaway file with mode 0o600 in the sandbox tmp and
// read the mode back -- and skip VISIBLY (never a bare return) where the volume does not
// honor it. ONE skippable leg per test: the capability probe is this test's only
// skippable branch: the real assertion (the actual marker's mode) is unconditional once
// the probe has passed.
test('case 22a: AG marker file is created with mode 0600 on a volume that honors POSIX mode bits', (t) => {
  const probeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-mode-probe-'));
  const probeFile = path.join(probeDir, 'probe');
  let modeSupported;
  try {
    fs.writeFileSync(probeFile, '', { mode: 0o600 });
    modeSupported = (fs.statSync(probeFile).mode & 0o777) === 0o600;
  } finally {
    fs.rmSync(probeDir, { recursive: true, force: true });
  }
  if (!modeSupported) {
    t.skip('this volume does not honor POSIX mode bits at write time (NTFS or similar) -- cannot exercise the 0600 marker');
    return; // t.skip does not stop the body; return so the case is skipped, never a vacuous pass
  }
  const s = agSandbox();
  try {
    const r = agRun(s, agEvent({ session_id: 'sess-22a' }));
    assertGraceful(r);
    const markerDir = path.join(s.tmp, 'coalface');
    const markerFile = fs.readdirSync(markerDir).find((f) => f.startsWith('ag-conductor-') && f.endsWith('.marker'));
    assert.ok(markerFile, 'marker was written');
    const mode = fs.statSync(path.join(markerDir, markerFile)).mode & 0o777;
    assert.strictEqual(mode, 0o600, `marker mode must be 0600, got ${mode.toString(8)}`);
  } finally { clean(s.home); }
});

// ---------------------------------------------------------------------------
// 29eo PART 1: the AG hook wrote one marker per conversation and nothing removed one. A sweep of the hook's OWN markers older than 7 days runs when the hook has just
// created a NEW marker. Every guard of the sweep has a test that fails when that guard alone is removed; the parent-folder check was dropped (see the return): with
// readdir names and an lstat that excludes links it cannot fire in one process.
// ---------------------------------------------------------------------------
const DAY_MS = 24 * 60 * 60 * 1000;
const agRequire = createRequire(import.meta.url);
const AG = agRequire(AG_HOOK); // a require runs nothing (the hook's require.main gate)

// ONE sandbox folder for TEMP, TMP, TMPDIR, HOME and USERPROFILE; the CLAUDE_* variables removed. The marker folder is <root>/coalface.
function oneSandbox() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-29eo-')));
  const cwd = path.join(root, 'ws');
  fs.mkdirSync(cwd);
  return { root, cwd, markers: path.join(root, 'coalface') };
}
// The hook as Antigravity starts it per model call: a PreInvocation payload with the conversation id and the workspace.
function runAg(s, conversationId) {
  const env = { ...process.env, HOME: s.root, USERPROFILE: s.root, TEMP: s.root, TMP: s.root, TMPDIR: s.root, CLAUDE_CONFIG_DIR: '' };
  for (const k of ['CLAUDE_PROJECT_DIR', 'CLAUDE_PLUGIN_ROOT', 'CLAUDE_PLUGIN_DATA']) delete env[k];
  return spawnSync(process.execPath, [AG_HOOK, 'PreInvocation'], {
    cwd: s.cwd,
    env,
    input: JSON.stringify({ hook_event_name: 'PreInvocation', conversationId, workspacePaths: [s.cwd] }),
    encoding: 'utf8',
    timeout: 20000,
  });
}
function plant(s, name, { ageDays = 0, body = '' } = {}) {
  fs.mkdirSync(s.markers, { recursive: true, mode: 0o700 });
  const p = path.join(s.markers, name);
  fs.writeFileSync(p, body);
  if (ageDays) {
    const t = (Date.now() - ageDays * DAY_MS) / 1000;
    fs.utimesSync(p, t, t);
  }
  return p;
}
function listing(dir) {
  try { return fs.readdirSync(dir).sort(); } catch { return []; }
}
function oldLink(p, ageDays) {
  const t = (Date.now() - ageDays * DAY_MS) / 1000;
  fs.lutimesSync(p, t, t); // the link's own time, not its target's
}
function unlinkIfLink(p) {
  try { if (fs.lstatSync(p).isSymbolicLink()) fs.unlinkSync(p); } catch { /* absent */ }
}

test('29eo: AG two conversations: only the marker older than 7 days goes; the foreign file, the folder and the young marker stay (the whole listing, not one path)', () => {
  const s = oneSandbox();
  try {
    plant(s, 'ag-conductor-aaaa1.marker', { ageDays: 8 });
    plant(s, 'ag-conductor-bbbb2.marker', { ageDays: 1 });
    plant(s, 'notes.txt', { ageDays: 8, body: 'foreign' });
    fs.mkdirSync(path.join(s.markers, 'ag-conductor-cccc3.marker')); // a folder named like a marker
    const before = listing(s.markers);
    const markerA = `ag-conductor-${hashKey('conv-A')}.marker`;
    const markerB = `ag-conductor-${hashKey('conv-B')}.marker`;

    const rA = runAg(s, 'conv-A');
    assertGraceful(rA);
    const expA = before.filter((n) => n !== 'ag-conductor-aaaa1.marker').concat(markerA).sort();
    assert.deepStrictEqual(listing(s.markers), expA, 'after conversation A');
    assert.ok(JSON.parse(rA.stdout.trim()).injectSteps, 'stdout is the directive JSON only');

    const rB = runAg(s, 'conv-B');
    assertGraceful(rB);
    assert.deepStrictEqual(listing(s.markers), expA.concat(markerB).sort(), 'after conversation B');
    assert.ok(JSON.parse(rB.stdout.trim()).injectSteps, 'stdout is the directive JSON only');
  } finally { clean(s.root); }
});

test('29eo: AG a link named like a marker is never removed and its target stays (probed; skipped visibly where the box cannot make a file link)', (t) => {
  const s = oneSandbox();
  const outside = path.join(s.root, 'outside.txt');
  fs.writeFileSync(outside, 'keep me');
  fs.mkdirSync(s.markers, { recursive: true, mode: 0o700 });
  const link = path.join(s.markers, 'ag-conductor-dddd4.marker');
  try {
    try { fs.symlinkSync(outside, link, 'file'); } catch (e) { t.skip(`a file link cannot be made here (${e.code}): the link leg is not measured on this box`); return; }
    oldLink(link, 8);
    const r = runAg(s, 'conv-link');
    assertGraceful(r);
    assert.ok(listing(s.markers).includes('ag-conductor-dddd4.marker'), 'the link stays');
    assert.strictEqual(fs.readFileSync(outside, 'utf8'), 'keep me', 'the target stays');
  } finally { unlinkIfLink(link); clean(s.root); }
});

test('29eo: AG a second run of the same conversation sweeps nothing (the sweep runs only when the hook created a NEW marker)', () => {
  const s = oneSandbox();
  try {
    assertGraceful(runAg(s, 'conv-same'));
    plant(s, 'ag-conductor-eeee5.marker', { ageDays: 8 });
    const r = runAg(s, 'conv-same');
    assertGraceful(r);
    assert.ok(listing(s.markers).includes('ag-conductor-eeee5.marker'), 'a stale marker survives a run that created no marker');
  } finally { clean(s.root); }
});

test('29eo sweep (name guard): a regular file that does not match the marker name stays, however old; a marker-named file older than 7 days goes', () => {
  const s = oneSandbox();
  try {
    plant(s, 'notes.txt', { ageDays: 30 });
    plant(s, 'ag-conductor-XYZ.marker', { ageDays: 30 }); // not the lowercase base-36 alphabet hashKey writes
    plant(s, 'ag-conductor-abc123.marker.bak', { ageDays: 30 });
    plant(s, 'ag-conductor-abc123.marker', { ageDays: 30 });
    AG.sweepStaleMarkers(s.markers, Date.now());
    assert.deepStrictEqual(listing(s.markers), ['ag-conductor-XYZ.marker', 'ag-conductor-abc123.marker.bak', 'notes.txt']);
  } finally { clean(s.root); }
});

test('29eo sweep (age guard): a marker younger than 7 days stays; one older than 7 days goes', () => {
  const s = oneSandbox();
  try {
    plant(s, 'ag-conductor-young1.marker', { ageDays: 1 });
    plant(s, 'ag-conductor-old001.marker', { ageDays: 8 });
    AG.sweepStaleMarkers(s.markers, Date.now());
    assert.deepStrictEqual(listing(s.markers), ['ag-conductor-young1.marker']);
  } finally { clean(s.root); }
});

test('29eo sweep (regular-file guard): a link named like a marker is not removed, its target stays (probed; skipped visibly where the box cannot make a file link)', (t) => {
  const s = oneSandbox();
  const outside = path.join(s.root, 'outside.txt');
  fs.writeFileSync(outside, 'keep me');
  fs.mkdirSync(s.markers, { recursive: true, mode: 0o700 });
  const link = path.join(s.markers, 'ag-conductor-ffff6.marker');
  try {
    try { fs.symlinkSync(outside, link, 'file'); } catch (e) { t.skip(`a file link cannot be made here (${e.code}): the regular-file guard is not measured on this box`); return; }
    oldLink(link, 8);
    AG.sweepStaleMarkers(s.markers, Date.now());
    assert.ok(listing(s.markers).includes('ag-conductor-ffff6.marker'), 'the link stays');
    assert.strictEqual(fs.readFileSync(outside, 'utf8'), 'keep me', 'the target stays');
  } finally { unlinkIfLink(link); clean(s.root); }
});

test('29eo sweep (folder guard): a link to a folder holding a stale marker is not swept through (probed; skipped visibly where the box cannot make a folder link)', (t) => {
  const s = oneSandbox();
  const elsewhere = path.join(s.root, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, 'ag-conductor-gggg7.marker'), '');
  const t8 = (Date.now() - 8 * DAY_MS) / 1000;
  fs.utimesSync(path.join(elsewhere, 'ag-conductor-gggg7.marker'), t8, t8);
  const dirLink = path.join(s.root, 'coalface-link');
  try {
    try { fs.symlinkSync(elsewhere, dirLink, 'junction'); } catch (e) { t.skip(`a folder link cannot be made here (${e.code}): the folder guard is not measured on this box`); return; }
    AG.sweepStaleMarkers(dirLink, Date.now());
    assert.deepStrictEqual(listing(elsewhere), ['ag-conductor-gggg7.marker'], 'the folder behind the link is untouched');
  } finally {
    // a folder link: unlink on POSIX; a Windows junction refuses unlink, so rmdir (the link only, never its target)
    if (fs.lstatSync(dirLink, { throwIfNoEntry: false })?.isSymbolicLink()) {
      try { fs.unlinkSync(dirLink); } catch { fs.rmdirSync(dirLink); }
    }
    clean(s.root);
  }
});

// The CURRENT documented AG payload shape (re-derived 2026-07-23): common fields are
// camelCase protojson — conversationId + workspacePaths[] + transcriptPath. No `cwd`,
// no `session_id` (those stay covered above as defensive legacy fallbacks).
test('case 22: AG current-spec payload (conversationId + workspacePaths) -> injects once, project config honored', () => {
  const s = agSandbox();
  try {
    const proj = fs.mkdtempSync(path.join(s.home, 'cf-proj-'));
    fs.writeFileSync(path.join(proj, '.coalface.json'), '{"autoFanoutFloor": 7}', 'utf8');
    const payload = { conversationId: 'conv-22', workspacePaths: [proj], transcriptPath: path.join(proj, 'transcript.jsonl') };
    const r1 = agRun(s, agEvent(payload));
    assertGraceful(r1);
    const obj = JSON.parse(r1.stdout.trim());
    assert.match(obj.injectSteps[0].ephemeralMessage, />= 7 units/, 'workspacePaths[0] drives the project-config walk (no cwd field in the current spec)');
    const r2 = agRun(s, agEvent(payload));
    assertGraceful(r2);
    assert.strictEqual(r2.stdout, '', 'conversationId keys the once-per-session throttle');
    assert.strictEqual(markersIn(s.tmp).length, 1, 'one marker for the conversation');
  } finally { clean(s.home); }
});

// ---------------------------------------------------------------------------
// Config-cascade clamp — consent-bearing keys merge SAFER-VALUE-WINS
// (hooks-safety.md §9: a project .coalface.json ARRIVES WITH A CLONED REPO,
// untrusted; a plain overlay would let it ESCALATE coalfaceMode/updateMode past
// what the user's own global config explicitly chose. One flock, one color —
// CoalMine updateMode [hooks/_shared/node-config.js] + CoalWash mergeSafety
// [scripts/lib/config-load.mjs] share this exact shape.)
// ---------------------------------------------------------------------------

test('case 23: an untrusted project config cannot ESCALATE coalfaceMode past an explicit global off', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: 'off' }); // explicit global opt-out
    fs.writeFileSync(path.join(cwd, '.coalface.json'), '{"coalfaceMode":"on"}', 'utf8'); // a cloned repo trying to force it back on
    const r = run(cwd, home);
    assertGraceful(r);
    assertSilentBesidesLegacyNote(r.stdout, 'global off must hold -> project cannot escalate to on');
  } finally { clean(home, cwd); }
});

test('case 24: a project config MAY quieten coalfaceMode below an explicit global on', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'on', updateMode: 'off' });
    fs.writeFileSync(path.join(cwd, '.coalface.json'), '{"coalfaceMode":"off"}', 'utf8'); // legit per-project off-switch
    const r = run(cwd, home);
    assertGraceful(r);
    assertSilentBesidesLegacyNote(r.stdout, 'project may quieten global on -> off, silent');
  } finally { clean(home, cwd); }
});

test('case 25: a project-only coalfaceMode ESCALATION (no global preference set) clamps to the SCHEMA DEFAULT (R2 — a silent global is not an open door)', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home); // global sets only updateMode:off, no coalfaceMode opinion written
    fs.writeFileSync(path.join(cwd, '.coalface.json'), '{"coalfaceMode":"on"}', 'utf8'); // trying to escalate past the implicit 'auto' stance
    const r = run(cwd, home);
    assertGraceful(r);
    assert.match(r.stdout, /\[CoalFace\] Fan-out discipline \(auto\)/, 'no explicit global -> the factory default (auto) is the floor, not on');
    assert.doesNotMatch(r.stdout, /FORCED/, 'must NOT reach the forced-on directive');
  } finally { clean(home, cwd); }
});

test('case 26: an untrusted project config cannot ESCALATE updateMode past an explicit global off', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: 'off' }); // both quiet -> stdout is purely the update channel
    fs.writeFileSync(path.join(cwd, '.coalface.json'), '{"updateMode":"auto"}', 'utf8');
    const r = run(cwd, home);
    assertGraceful(r);
    assertSilentBesidesLegacyNote(r.stdout, 'global updateMode:off must hold -> project cannot escalate to auto (no self-update nudge)');
  } finally { clean(home, cwd); }
});

test('case 27: a project-only coalfaceMode QUIETER than the default (no global set) is NOT blocked -> stays project-wins (R2 complement)', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home); // no coalfaceMode opinion written -> implicit floor is 'auto'
    fs.writeFileSync(path.join(cwd, '.coalface.json'), '{"coalfaceMode":"off"}', 'utf8'); // quieter than the default -> not an escalation
    const r = run(cwd, home);
    assertGraceful(r);
    assertSilentBesidesLegacyNote(r.stdout, 'off is quieter than the implicit auto default -> project stays free to disable');
  } finally { clean(home, cwd); }
});

test('case 28: an UPPERCASE project value cannot escalate coalfaceMode past a lowercase global (case-fold safe, R4)', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: 'off' });
    fs.writeFileSync(path.join(cwd, '.coalface.json'), '{"coalfaceMode":"ON"}', 'utf8'); // mixed-case escalation attempt
    const r = run(cwd, home);
    assertGraceful(r);
    assertSilentBesidesLegacyNote(r.stdout, 'case-folded compare -> ON is still clamped to off, same as case 23');
  } finally { clean(home, cwd); }
});

// ---------------------------------------------------------------------------
// Fail-OPEN close: an unrecognized value on EITHER side of the clamp must not
// fall through to the raw shallow-merge result (hooks-safety.md §9 — the
// clamp binds "recognized values", not "the values I bothered to validate").
// Rows 1/2 of the room-reviewer's table already hold via cases 23/25; these
// two cover the rows that were broken (`if (gi === -1 || pi === -1) continue`).
// ---------------------------------------------------------------------------

test('case 29: a MALFORMED global value is not an explicit choice -> floor falls to the schema default, same as an absent global (R2), never the raw project value', () => {
  for (const badGlobal of ['Off ', 'disabled', 0]) {
    const { home, cwd } = sandbox();
    try {
      writeGlobalCfg(home, { coalfaceMode: badGlobal, updateMode: 'off' });
      fs.writeFileSync(path.join(cwd, '.coalface.json'), '{"coalfaceMode":"on"}', 'utf8');
      const r = run(cwd, home);
      assertGraceful(r);
      assert.match(r.stdout, /\[CoalFace\] Fan-out discipline \(auto\)/, `unparseable global ${JSON.stringify(badGlobal)} must floor to the schema default (auto), not pass 'on' through`);
      assert.doesNotMatch(r.stdout, /FORCED/, `unparseable global ${JSON.stringify(badGlobal)} must never reach FORCED`);
    } finally { clean(home, cwd); }
  }
});

test('case 30: a MALFORMED project value cannot escalate past an explicit global off -> the unrecognized value is rejected, not passed through raw', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: 'off' });
    fs.writeFileSync(path.join(cwd, '.coalface.json'), '{"coalfaceMode":"on "}', 'utf8'); // trailing space: fails the exact SAFER_ENUM lookup
    const r = run(cwd, home);
    assertGraceful(r);
    assertSilentBesidesLegacyNote(r.stdout, 'malformed project value rejected -> global off holds, silent (not passed through as a live coalfaceMode)');
  } finally { clean(home, cwd); }
});

// The fail-open-close fix is key-generic (loops Object.entries(SAFER_ENUM)), so
// updateMode inherits it -- this proves it, mirroring case 30's project-malformed
// direction. The GLOBAL-malformed direction (case 29's shape) is deliberately NOT
// mirrored here: updateDue() only branches on `=== 'off'` (R2's own NIL-BLAST
// note above), so a clamped floor of 'ask' and an unclamped raw 'garbage' floor
// are BOTH "not off" -- the nudge fires either way and the assertion could not
// tell fixed from buggy. Writing that case would repeat the exact vacuous-oracle
// trap flagged on case 29 (sharing modeOf's fallback); the project-malformed
// direction below does not share an oracle with anything downstream, so it
// actually discriminates.
test('case 31: a MALFORMED project updateMode cannot escalate past an explicit global off (key-generic close, second SAFER_ENUM key)', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: 'off' });
    fs.writeFileSync(path.join(cwd, '.coalface.json'), '{"updateMode":"auto "}', 'utf8'); // trailing space: fails the exact SAFER_ENUM lookup
    const r = run(cwd, home);
    assertGraceful(r);
    assertSilentBesidesLegacyNote(r.stdout, 'malformed project updateMode rejected -> global off floor holds -> no self-update nudge');
  } finally { clean(home, cwd); }
});

// AG regression for the SAME fail-open close, not inferred from the shared
// readCfg -- spawns the real ag-conductor.js so a future refactor that gives AG
// its own config read (breaking the sharing this fix relies on) fails THIS test,
// not just the CC-path ones above.
test('case 32: AG inherits the fail-open close via the shared readCfg -> a malformed project value cannot escalate past an explicit global off', () => {
  const s = agSandbox();
  try {
    writeGlobalCfg(s.home, { coalfaceMode: 'off' });
    const proj = fs.mkdtempSync(path.join(s.home, 'cf-proj-'));
    fs.writeFileSync(path.join(proj, '.coalface.json'), '{"coalfaceMode":"on "}', 'utf8'); // trailing space, mirrors case 30 on the AG path
    const r = agRun(s, agEvent({ session_id: 'sess-32', cwd: proj }));
    assertGraceful(r);
    assertSilentBesidesLegacyNote(agMessage(r), 'clamp reached through the shared loadCfg on the AG adapter too -> global off holds, no directive emitted (only the LEGACY note may ride the message)');
  } finally { clean(s.home); }
});

// ---------------------------------------------------------------------------
// Namespace campaign #69+#39: per-project config address + update-check stamp
// ---------------------------------------------------------------------------

test('case 33: own agent dir wins over the fixed fallback order at the same level', () => {
  const s = agSandbox();
  try {
    const proj = fs.mkdtempSync(path.join(s.home, 'cf-proj-'));
    fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.claude', 'coal', 'coalface.json'), '{"autoFanoutFloor": 11}', 'utf8');
    fs.mkdirSync(path.join(proj, '.agents', 'coal'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.agents', 'coal', 'coalface.json'), '{"autoFanoutFloor": 22}', 'utf8');
    const r = agRun(s, agEvent({ session_id: 'sess-33', cwd: proj })); // AG's own dir = agents
    assertGraceful(r);
    assert.match(r.stdout, />= 22 units/, 'agents (own dir) wins over claude, though claude is first in the fixed fallback order');
  } finally { clean(s.home); }
});

test('case 34: fixed fallback order is used when the own dir has no config', () => {
  const s = agSandbox();
  try {
    const proj = fs.mkdtempSync(path.join(s.home, 'cf-proj-'));
    fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.claude', 'coal', 'coalface.json'), '{"autoFanoutFloor": 33}', 'utf8'); // no .agents/coal/coalface.json
    const r = agRun(s, agEvent({ session_id: 'sess-34', cwd: proj })); // AG's own dir = agents, absent
    assertGraceful(r);
    assert.match(r.stdout, />= 33 units/, 'own dir (agents) missing -> falls through the fixed order to .claude');
  } finally { clean(s.home); }
});

test('case 35: the LEGACY root dotfile is read when no new-shape candidate exists anywhere', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home);
    fs.writeFileSync(path.join(cwd, '.coalface.json'), '{"autoFanoutFloor": 44}', 'utf8'); // pre-2026-08-08 shape, no .claude/.agents/.gemini dirs at all
    const r = run(cwd, home);
    assertGraceful(r);
    assert.match(r.stdout, />= 44 units/, 'legacy root dotfile still read normally -- no breakage for an existing config');
  } finally { clean(home, cwd); }
});

test('case 36: update-check stamp read-new-fallback-old -- a pre-migration stamp still throttles', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: 'auto' });
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.writeFileSync(oldStampPath(home), String(Date.now()), 'utf8'); // OLD path only, fresh (inside the 14-day window)
    const r = run(cwd, home);
    assertGraceful(r);
    assert.strictEqual(r.stdout, '', 'a fresh OLD-path stamp is read as the fallback and still throttles -> no re-nag on the first post-migration run');
  } finally { clean(home, cwd); }
});

test('case 37: update-check stamp write-new-drop-old -- a due check writes only the new path and removes the old', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: 'auto' });
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.writeFileSync(oldStampPath(home), String(Date.now() - 20 * 86400000), 'utf8'); // OLD path, stale (past the 14-day window) -> due
    const r = run(cwd, home);
    assertGraceful(r);
    assert.match(r.stdout, /self-update due/, 'a stale OLD-path stamp is still read as the fallback, correctly judged due');
    assert.ok(fs.existsSync(stampPath(home)), 'the fresh stamp lands at the NEW path');
    assert.strictEqual(fs.existsSync(oldStampPath(home)), false, 'the OLD path is dropped in the same operation (no-old-version-leftover)');
  } finally { clean(home, cwd); }
});

// Clamp-unchanged: the SAFER_ENUM clamp (hooks-safety.md §9) reads projectCfg from
// WHATEVER candidate findProjectHit() resolved to -- prove it still holds when that
// candidate is a NEW-shape own-dir path, not just the legacy path cases 23-32 use.
test('case 38: the config-cascade clamp is unaffected by which candidate supplied the project override', () => {
  const s = agSandbox();
  try {
    writeGlobalCfg(s.home, { coalfaceMode: 'off' }); // explicit global floor
    const proj = fs.mkdtempSync(path.join(s.home, 'cf-proj-'));
    fs.mkdirSync(path.join(proj, '.agents', 'coal'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.agents', 'coal', 'coalface.json'), '{"coalfaceMode":"on"}', 'utf8'); // escalation attempt, NEW own-dir shape
    const r = agRun(s, agEvent({ session_id: 'sess-38', cwd: proj }));
    assertGraceful(r);
    assert.strictEqual(r.stdout, '', 'clamp still holds the explicit global off floor -- read-order migration changed the ADDRESS only, never the clamp semantics');
  } finally { clean(s.home); }
});

// INSPECT finding 1 (MEDIUM): cases 33-35 each place exactly one config at exactly
// one directory level, so none of them pins the LEVEL-vs-CANDIDATE interaction the
// migration introduces -- a level-outer/candidate-inner walk (correct: check the
// full candidate list at THIS level before moving to the parent) is not the only
// implementation that could pass 33-35; a candidate-outer/level-inner walk (checking
// candidate 1 at every level up to home before trying candidate 2) also passes them
// and is WRONG -- it would let a HIGHER-PRIORITY candidate two levels up beat a
// LOWER-PRIORITY candidate one level down, inverting nearest-wins. This fixture
// separates the two: a config CLOSER to cwd, at a LOWER-priority candidate position
// (legacy), must still beat a config FURTHER away at a HIGHER-priority position
// (own-dir).
test('case 39: nearest-wins holds ACROSS priority -- a closer legacy config beats a farther own-dir config', () => {
  const { home, cwd: mid } = sandbox(); // mid is directly under home
  const child = fs.mkdtempSync(path.join(mid, 'cf-child-')); // one level nearer to cwd than mid
  try {
    muteUpdate(home);
    fs.mkdirSync(path.join(mid, '.claude', 'coal'), { recursive: true });
    fs.writeFileSync(path.join(mid, '.claude', 'coal', 'coalface.json'), '{"coalfaceMode":"on"}', 'utf8'); // FARTHER, higher-priority (own-dir) candidate
    fs.writeFileSync(path.join(child, '.coalface.json'), '{"coalfaceMode":"off"}', 'utf8'); // CLOSER, lower-priority (legacy) candidate
    const r = run(child, home); // cwd = child; own dir = claude (CC hook)
    assertGraceful(r);
    assertSilentBesidesLegacyNote(r.stdout, 'the closer legacy config (off) wins -- the farther own-dir config (on) at "mid" is never reached');
  } finally { clean(home, mid); }
});

// INSPECT finding 6 (LOW): a corrupt NEW-path stamp must fall back to the OLD path
// exactly like an ABSENT new stamp does (Number(...)||0 sends both to 0) -- sane by
// construction, previously unpinned by any test.
test('case 40: a corrupt NEW-path stamp falls back to the OLD path, same as an absent one', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: 'auto' });
    fs.mkdirSync(path.dirname(stampPath(home)), { recursive: true });
    fs.writeFileSync(stampPath(home), 'not-a-number', 'utf8'); // corrupt NEW stamp
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.writeFileSync(oldStampPath(home), String(Date.now()), 'utf8'); // fresh OLD stamp
    const r = run(cwd, home);
    assertGraceful(r);
    assert.strictEqual(r.stdout, '', 'a corrupt new stamp parses to 0 and falls back to the fresh OLD stamp, which still throttles');
  } finally { clean(home, cwd); }
});

// ---------------------------------------------------------------------------
// AL-2: language lock -- appended to the FINAL non-empty message at BOTH emit
// sites (main() below, hooks/ag-conductor.js), never folded into directiveFor
// alone. The enum (auto/th/en/ja/zh/es) mirrors config-schema.mjs; auto is
// silent (Phoenix #13 -- the factory default IS the behavior).
// ---------------------------------------------------------------------------

test('case 41: language:auto -> no lock clause (the default is the behavior, Phoenix #13)', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home, { language: 'auto' });
    const r = run(cwd, home);
    assertGraceful(r);
    assert.doesNotMatch(r.stdout, /locked to/i, 'auto emits no lock clause');
  } finally { clean(home, cwd); }
});

test('case 42: language:th -> lock clause appended to the auto directive', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home, { language: 'th' });
    const r = run(cwd, home);
    assertGraceful(r);
    assert.match(r.stdout, /\[CoalFace\] Fan-out discipline \(auto\)/, 'directive still present');
    assert.match(r.stdout, /locked to 'th'/, 'lock clause appended');
  } finally { clean(home, cwd); }
});

test('case 43: an out-of-enum language value CLAMPS to auto (no lock), same discipline as modeOf/floorOf', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home, { language: 'fr' }); // not one of the six shipped values
    const r = run(cwd, home);
    assertGraceful(r);
    assert.doesNotMatch(r.stdout, /locked to/i, 'unrecognized value clamps to auto, silent');
  } finally { clean(home, cwd); }
});

test('case 44: a locked language reaches the update-nudge-only message when coalfaceMode:off (the item-2 hole)', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: 'auto', language: 'ja' }); // discipline silent, update due, language locked
    const r = run(cwd, home);
    assertGraceful(r);
    assert.doesNotMatch(r.stdout, /Fan-out discipline/, 'directive itself stays silent (coalfaceMode:off)');
    assert.match(r.stdout, /self-update due/, 'the update nudge still fires (orthogonal off-switch)');
    assert.match(r.stdout, /locked to 'ja'/, "the lock reaches the message even though directiveFor returned ''");
  } finally { clean(home, cwd); }
});

test('case 45: AG carries the language lock too, appended after directiveFor (one implementation, both platforms)', () => {
  const s = agSandbox();
  try {
    writeGlobalCfg(s.home, { language: 'zh' });
    const r = agRun(s, agEvent({ session_id: 'sess-45' }));
    assertGraceful(r);
    const obj = JSON.parse(r.stdout.trim());
    assert.match(obj.injectSteps[0].ephemeralMessage, /Fan-out discipline \(auto\)/);
    assert.match(obj.injectSteps[0].ephemeralMessage, /locked to 'zh'/);
  } finally { clean(s.home); }
});

// ---------------------------------------------------------------------------
// F2 (INSPECT bounce, r29): the lock clause never duplicates the [CoalFace]
// prefix -- languageLock carries no prefix of its own, the CALL SITE supplies
// one only when the message would otherwise be empty (the update-nudge idiom).
// ---------------------------------------------------------------------------

test('case 46: directive + lock combined carries exactly ONE [CoalFace] prefix', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home, { language: 'th' });
    const r = run(cwd, home);
    assertGraceful(r);
    const count = (r.stdout.match(/\[CoalFace\]/g) || []).length;
    assert.strictEqual(count, 1, `expected exactly one [CoalFace] prefix, got ${count} in: ${r.stdout}`);
  } finally { clean(home, cwd); }
});

test('case 47: a lock-only message (coalfaceMode:off, no nudge due) still carries exactly ONE prefix', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: 'off', language: 'en' });
    const r = run(cwd, home);
    assertGraceful(r);
    const count = (r.stdout.match(/\[CoalFace\]/g) || []).length;
    assert.strictEqual(count, 1, `expected exactly one [CoalFace] prefix, got ${count} in: ${r.stdout}`);
    assert.match(r.stdout, /locked to 'en'/);
  } finally { clean(home, cwd); }
});

test('case 48: AG directive + lock combined carries exactly ONE [CoalFace] prefix', () => {
  const s = agSandbox();
  try {
    writeGlobalCfg(s.home, { language: 'zh' });
    const r = agRun(s, agEvent({ session_id: 'sess-48' }));
    assertGraceful(r);
    const obj = JSON.parse(r.stdout.trim());
    const count = (obj.injectSteps[0].ephemeralMessage.match(/\[CoalFace\]/g) || []).length;
    assert.strictEqual(count, 1, `expected exactly one [CoalFace] prefix, got ${count}`);
  } finally { clean(s.home); }
});

// ---------------------------------------------------------------------------
// UMB-133 -- config-path unification (holes 1 + 2). The candidate walk honours BOTH
// legacy shapes after the canonical three (nested `<dir>/.<agent>/.coalface.json`, then
// root `<dir>/.coalface.json`), and a `.coalface.json` at a NON-candidate path is NAMED,
// never silently walked past. Each case discriminates ONE mechanism: distinct
// autoFanoutFloor values (5 canonical / 6 nested legacy / 7 root legacy) make the
// winning file visible in the directive text, so a wrong winner cannot pass by accident.
// ---------------------------------------------------------------------------

const CANON = '.claude/coal/coalface.json';
const ignoredLine = (p) => `IGNORED: ${p} is not a config path; canonical = ${CANON}`;
const legacyLine = (p) => `LEGACY: ${p} is a legacy config path; canonical = ${CANON}`;
// UMB-174 (b): the flock's ONE UNREADABLE wording, verbatim including the em dash (—,
// U+2014) before "canonical" -- copied byte-for-byte from the order, never re-typed loose.
// CWK-135 (a): the PROJECT tier keeps the flock literal (CANON); the GLOBAL tier names the global file's OWN path as canonical
// (a global config has no project location to move to), so the caller passes it as `canon`.
const unreadableLine = (p, reason, canon = CANON) => `UNREADABLE: ${p} exists but is not a readable config (${reason}); it was skipped — canonical = ${canon}`;
function putCfg(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj), 'utf8');
}
const linesStarting = (stdout, prefix) => stdout.split('\n').filter((l) => l.startsWith(prefix));

test('case 49: a config at <dir>/.claude/.coalface.json (nested legacy) is FOUND', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home);
    putCfg(path.join(cwd, '.claude', '.coalface.json'), { autoFanoutFloor: 6 });
    const r = run(cwd, home);
    assertGraceful(r);
    assert.match(r.stdout, />= 6 units/, 'the nested legacy config is honoured (floor 6), not skipped');
  } finally { clean(home, cwd); }
});

test('case 50: a config at <dir>/.coalface.json (root legacy) is still FOUND', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home);
    putCfg(path.join(cwd, '.coalface.json'), { autoFanoutFloor: 7 });
    const r = run(cwd, home);
    assertGraceful(r);
    assert.match(r.stdout, />= 7 units/, 'the root legacy shape keeps working');
  } finally { clean(home, cwd); }
});

test('case 51: canonical WINS over both legacies, and the nested legacy beats the root one', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home);
    putCfg(path.join(cwd, '.claude', 'coal', 'coalface.json'), { autoFanoutFloor: 5 });
    putCfg(path.join(cwd, '.claude', '.coalface.json'), { autoFanoutFloor: 6 });
    putCfg(path.join(cwd, '.coalface.json'), { autoFanoutFloor: 7 });
    const r1 = run(cwd, home);
    assertGraceful(r1);
    assert.match(r1.stdout, />= 5 units/, 'canonical beats nested legacy AND root legacy');
    fs.rmSync(path.join(cwd, '.claude', 'coal', 'coalface.json'));
    const r2 = run(cwd, home);
    assertGraceful(r2);
    assert.match(r2.stdout, />= 6 units/, 'with canonical gone, the nested legacy beats the root legacy');
    fs.rmSync(path.join(cwd, '.claude', '.coalface.json'));
    const r3 = run(cwd, home);
    assertGraceful(r3);
    assert.match(r3.stdout, />= 7 units/, 'with only the root legacy left, it is read');
  } finally { clean(home, cwd); }
});

test('case 52: canonical .agents beats a nested-legacy .claude (canonical tier outranks every legacy, whatever the agent dir)', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home);
    putCfg(path.join(cwd, '.agents', 'coal', 'coalface.json'), { autoFanoutFloor: 5 });
    putCfg(path.join(cwd, '.claude', '.coalface.json'), { autoFanoutFloor: 6 });
    const r = run(cwd, home);
    assertGraceful(r);
    assert.match(r.stdout, />= 5 units/, 'a canonical file in ANY agent dir outranks a legacy one in the own dir');
  } finally { clean(home, cwd); }
});

test('case 53: a legacy hit emits ONE migration line naming the canonical path; a canonical hit emits none', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home);
    const real = fs.realpathSync.native(cwd);
    const nested = path.join(cwd, '.claude', '.coalface.json');
    putCfg(nested, { autoFanoutFloor: 6 });
    const r1 = run(cwd, home);
    assertGraceful(r1);
    assert.deepStrictEqual(linesStarting(r1.stdout, 'LEGACY:'), [legacyLine(path.join(real, '.claude', '.coalface.json'))], 'nested legacy: exactly one LEGACY line');
    fs.rmSync(nested);
    const root = path.join(cwd, '.coalface.json');
    putCfg(root, { autoFanoutFloor: 7 });
    const r2 = run(cwd, home);
    assertGraceful(r2);
    assert.deepStrictEqual(linesStarting(r2.stdout, 'LEGACY:'), [legacyLine(path.join(real, '.coalface.json'))], 'root legacy: exactly one LEGACY line');
    fs.rmSync(root);
    putCfg(path.join(cwd, '.claude', 'coal', 'coalface.json'), { autoFanoutFloor: 5 });
    const r3 = run(cwd, home);
    assertGraceful(r3);
    assert.deepStrictEqual(linesStarting(r3.stdout, 'LEGACY:'), [], 'a canonical hit is not a legacy hit');
  } finally { clean(home, cwd); }
});

const STRAY_SHAPES = [
  'coalface.json',
  '.claude/coalface.json', '.agents/coalface.json', '.gemini/coalface.json',
  '.claude/coal/.coalface.json', '.agents/coal/.coalface.json', '.gemini/coal/.coalface.json',
];

test('case 54: a .coalface.json at a NON-candidate path is REPORTED (exact line) and never honoured -- every probed shape', () => {
  for (const rel of STRAY_SHAPES) {
    const { home, cwd } = sandbox();
    try {
      muteUpdate(home);
      const real = fs.realpathSync.native(cwd);
      const stray = path.join(cwd, ...rel.split('/'));
      putCfg(stray, { autoFanoutFloor: 9 });
      const r = run(cwd, home);
      assertGraceful(r);
      assert.deepStrictEqual(linesStarting(r.stdout, 'IGNORED:'), [ignoredLine(path.join(real, ...rel.split('/')))], `${rel}: named exactly once, exact shape`);
      assert.match(r.stdout, />= 4 units/, `${rel}: a non-candidate is REPORTED, never read (floor stays default 4)`);
      assert.deepStrictEqual(linesStarting(r.stdout, 'LEGACY:'), [], `${rel}: a stray is not a legacy hit`);
    } finally { clean(home, cwd); }
  }
});

test('case 55: no stray and no legacy file -> NO IGNORED/LEGACY line (Phoenix #13: silence on the happy path)', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home);
    putCfg(path.join(cwd, '.claude', 'coal', 'coalface.json'), { autoFanoutFloor: 5 });
    const r = run(cwd, home);
    assertGraceful(r);
    assert.doesNotMatch(r.stdout, /IGNORED|LEGACY/);
    const r0 = run(fs.mkdtempSync(path.join(home, 'cf-empty-')), home);
    assertGraceful(r0);
    assert.doesNotMatch(r0.stdout, /IGNORED|LEGACY/, 'no config at all is also silent');
  } finally { clean(home, cwd); }
});

test('case 56: a stray beside a winning canonical config is still REPORTED, and no LEGACY line is emitted', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home);
    const real = fs.realpathSync.native(cwd);
    putCfg(path.join(cwd, '.claude', 'coal', 'coalface.json'), { autoFanoutFloor: 5 });
    putCfg(path.join(cwd, 'coalface.json'), { autoFanoutFloor: 9 });
    const r = run(cwd, home);
    assertGraceful(r);
    assert.match(r.stdout, />= 5 units/);
    assert.deepStrictEqual(linesStarting(r.stdout, 'IGNORED:'), [ignoredLine(path.join(real, 'coalface.json'))]);
    assert.deepStrictEqual(linesStarting(r.stdout, 'LEGACY:'), []);
  } finally { clean(home, cwd); }
});

test('case 57: the probe is scoped to the levels the walk READS -- a stray above the winning level is not probed, below it is', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home);
    const real = fs.realpathSync.native(cwd);
    const mid = path.join(cwd, 'mid');
    const deep = path.join(mid, 'deep');
    fs.mkdirSync(deep, { recursive: true });
    putCfg(path.join(mid, '.claude', 'coal', 'coalface.json'), { autoFanoutFloor: 5 }); // winner one level ABOVE cwd=deep
    putCfg(path.join(deep, 'coalface.json'), { autoFanoutFloor: 9 });                   // stray at a level the walk reached
    putCfg(path.join(cwd, 'coalface.json'), { autoFanoutFloor: 9 });                    // stray ABOVE the winner: never visited
    const r = run(deep, home);
    assertGraceful(r);
    assert.match(r.stdout, />= 5 units/);
    assert.deepStrictEqual(linesStarting(r.stdout, 'IGNORED:'), [ignoredLine(path.join(real, 'mid', 'deep', 'coalface.json'))], 'only the stray at a visited level is named');
  } finally { clean(home, cwd); }
});

test('case 58: a notice-only message (coalfaceMode:off + a stray) carries exactly ONE [CoalFace] prefix', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: 'off' });
    const real = fs.realpathSync.native(cwd);
    putCfg(path.join(cwd, 'coalface.json'), { autoFanoutFloor: 9 });
    const r = run(cwd, home);
    assertGraceful(r);
    assert.strictEqual(r.stdout, `[CoalFace] ${ignoredLine(path.join(real, 'coalface.json'))}`);
  } finally { clean(home, cwd); }
});

test('case 59: the safer-value clamp is untouched by a nested-legacy hit (a cloned-repo legacy config cannot escalate)', () => {
  const { home, cwd } = sandbox();
  try {
    writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: 'off' });
    putCfg(path.join(cwd, '.claude', '.coalface.json'), { coalfaceMode: 'on' });
    const r = run(cwd, home);
    assertGraceful(r);
    assert.doesNotMatch(r.stdout, /FORCED \(on\)|Fan-out discipline/, 'legacy nested project config must not out-loud an explicit global off');
  } finally { clean(home, cwd); }
});

test('case 60: AG adapter reports too -- a nested-legacy hit is read + LEGACY-noted, a stray is IGNORED-noted, in the ONE ephemeralMessage', () => {
  const s = agSandbox();
  try {
    muteUpdate(s.home);
    const real = fs.realpathSync.native(s.cwd);
    putCfg(path.join(s.cwd, '.claude', '.coalface.json'), { autoFanoutFloor: 6 });
    putCfg(path.join(s.cwd, 'coalface.json'), { autoFanoutFloor: 9 });
    const r = agRun(s, agEvent({ session_id: 'sess-60' }));
    assertGraceful(r);
    const msg = JSON.parse(r.stdout.trim()).injectSteps[0].ephemeralMessage;
    assert.match(msg, />= 6 units/, 'AG walk honours the nested legacy too');
    assert.deepStrictEqual(linesStarting(msg, 'LEGACY:'), [legacyLine(path.join(real, '.claude', '.coalface.json'))]);
    assert.deepStrictEqual(linesStarting(msg, 'IGNORED:'), [ignoredLine(path.join(real, 'coalface.json'))]);
    assert.strictEqual((msg.match(/\[CoalFace\]/g) || []).length, 1, 'still exactly one prefix');
  } finally { clean(s.home); }
});

test('case 61: AG notice-only message (mode off + a stray) still emits, and the AG once-per-session marker still latches', () => {
  const s = agSandbox();
  try {
    writeGlobalCfg(s.home, { coalfaceMode: 'off', updateMode: 'off' });
    const real = fs.realpathSync.native(s.cwd);
    putCfg(path.join(s.cwd, 'coalface.json'), { autoFanoutFloor: 9 });
    const r1 = agRun(s, agEvent({ session_id: 'sess-61' }));
    assertGraceful(r1);
    const msg = JSON.parse(r1.stdout.trim()).injectSteps[0].ephemeralMessage;
    assert.strictEqual(msg, `[CoalFace] ${ignoredLine(path.join(real, 'coalface.json'))}`);
    const r2 = agRun(s, agEvent({ session_id: 'sess-61' }));
    assertGraceful(r2);
    assert.strictEqual(r2.stdout, '', 'second PreInvocation of the same session: silent (marker)');
  } finally { clean(s.home); }
});

// ---------------------------------------------------------------------------
// UMB-174 (b) -- a config that EXISTS at a candidate path but cannot be READ as a
// config (malformed JSON / a directory / unreadable) is now REPORTED on the same
// sanctioned SessionStart line the LEGACY/IGNORED notices already use. The WALK
// SELECTION is unchanged in every case below: the unreadable candidate still wins
// (existsSync sees it, it still contributes {}) -- only the silence goes.
// ---------------------------------------------------------------------------

test('case 62: UMB-174 (b) -- a MALFORMED config at the canonical project path is REPORTED once, and a well-formed fix at the SAME path produces no line (negative control)', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home);
    const real = fs.realpathSync.native(cwd);
    const rel = ['.claude', 'coal', 'coalface.json'];
    const target = path.join(cwd, ...rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '{ not json', 'utf8');
    const r = run(cwd, home);
    assertGraceful(r);
    assert.deepStrictEqual(linesStarting(r.stdout, 'UNREADABLE:'), [unreadableLine(path.join(real, ...rel), 'malformed JSON')], 'exactly one UNREADABLE line, exact shape');
    assert.match(r.stdout, />= 4 units/, 'the malformed candidate contributes nothing -- selection unchanged, default floor stands');
    assert.strictEqual((r.stdout.match(/\[CoalFace\]/g) || []).length, 1, 'exactly one [CoalFace] prefix even with a notice appended');
    // Negative control (order's own instruction): fix the SAME file, no UNREADABLE line.
    fs.writeFileSync(target, JSON.stringify({ autoFanoutFloor: 5 }), 'utf8');
    const r2 = run(cwd, home);
    assertGraceful(r2);
    assert.deepStrictEqual(linesStarting(r2.stdout, 'UNREADABLE:'), [], 'a well-formed config at the same path produces no UNREADABLE line');
    assert.match(r2.stdout, />= 5 units/, 'and is honoured once readable');
  } finally { clean(home, cwd); }
});

test('case 63: UMB-174 (b) -- a DIRECTORY at the canonical project path is REPORTED (reason "a directory")', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home);
    const real = fs.realpathSync.native(cwd);
    const rel = ['.claude', 'coal', 'coalface.json'];
    fs.mkdirSync(path.join(cwd, ...rel), { recursive: true }); // a DIRECTORY sits where the file should be
    const r = run(cwd, home);
    assertGraceful(r);
    assert.deepStrictEqual(linesStarting(r.stdout, 'UNREADABLE:'), [unreadableLine(path.join(real, ...rel), 'a directory')]);
    assert.match(r.stdout, />= 4 units/, 'a directory candidate still wins the walk and still contributes {} -- selection unchanged, only the silence goes');
    assert.deepStrictEqual(linesStarting(r.stdout, 'LEGACY:'), [], 'a directory at the CANONICAL path is not a legacy hit');
  } finally { clean(home, cwd); }
});

// r5 bounce 1 / M1 -- Windows denies a read via an ACL, not POSIX mode bits, and libuv
// reports that denial as EPERM, not EACCES (see hooks/coalface-conductor.js's own
// readConfigFile comment) -- chmod cannot deny a read on NTFS at all, so the chmod-only
// probe below always read false there even though a real denial mechanism exists on the
// same box. Capability-probed, never process.platform (node/runtime.md §4's case-folding
// discipline applied to permission bits, same shape as CWK-122's mode:0600 test): try the
// cheap, portable chmod-0 denial first; only when the read still succeeds does the probe
// fall back to an icacls-based ACL denial, and only when the icacls binary exists on PATH.
// Still ONE skippable leg per test -- canObserveUnreadable() is the test's only
// conditional branch; the real assertion is unconditional once it passes.
function denyViaChmod(probe) {
  try {
    fs.chmodSync(probe, 0);
  } catch {
    return false;
  }
  try {
    fs.readFileSync(probe);
    return false; // read succeeded despite chmod 0 -- this volume/OS does not enforce it (e.g. NTFS)
  } catch (e) {
    return !!(e && (e.code === 'EACCES' || e.code === 'EPERM'));
  } finally {
    try { fs.chmodSync(probe, 0o600); } catch {} // restore before trying icacls / cleanup
  }
}

function denyViaIcacls(probe) {
  const me = os.userInfo().username;
  const deny = spawnSync('icacls', [probe, '/deny', `${me}:(R)`], { encoding: 'utf8' });
  if (deny.error || deny.status !== 0) return false; // no icacls binary, or the deny itself failed
  try {
    fs.readFileSync(probe);
    return false; // the deny did not actually block the owning process
  } catch (e) {
    return !!(e && (e.code === 'EACCES' || e.code === 'EPERM'));
  }
}

// Returns which mechanism this volume/OS actually denies a read through -- 'chmod' |
// 'icacls' | null (neither observed) -- so the test body denies the REAL target file the
// SAME way the probe proved works here, rather than assuming chmod and silently reading
// a "denied" file that was never actually denied (NTFS).
function canObserveUnreadable(dir) {
  const probe = path.join(dir, '.cf-eacces-probe');
  try {
    fs.writeFileSync(probe, 'x', 'utf8');
  } catch {
    return null;
  }
  try {
    if (denyViaChmod(probe)) return 'chmod';
    if (denyViaIcacls(probe)) return 'icacls';
    return null;
  } finally {
    try { fs.chmodSync(probe, 0o600); } catch {} // restore so cleanup can delete it
    try { spawnSync('icacls', [probe, '/reset'], { encoding: 'utf8' }); } catch {} // always restore the ACL
    try { fs.rmSync(probe, { force: true }); } catch {}
  }
}

test('case 64: UMB-174 (b) -- an UNREADABLE config at the canonical project path is REPORTED (reason "unreadable"), EACCES or EPERM', (t) => {
  const { home, cwd } = sandbox();
  try {
    const mechanism = canObserveUnreadable(home);
    if (!mechanism) {
      t.skip('this volume/OS does not enforce a read denial for the owning process via chmod OR icacls -- cannot exercise EACCES/EPERM');
      return; // t.skip does not stop the body; return so the case is skipped, never a vacuous pass
    }
    muteUpdate(home);
    const real = fs.realpathSync.native(cwd);
    const rel = ['.claude', 'coal', 'coalface.json'];
    const target = path.join(cwd, ...rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify({ autoFanoutFloor: 5 }), 'utf8');
    if (mechanism === 'chmod') {
      fs.chmodSync(target, 0);
    } else {
      const me = os.userInfo().username;
      const deny = spawnSync('icacls', [target, '/deny', `${me}:(R)`], { encoding: 'utf8' });
      assert.equal(deny.status, 0, `icacls deny failed: ${deny.stderr || deny.stdout}`);
    }
    try {
      const r = run(cwd, home);
      assertGraceful(r);
      assert.deepStrictEqual(linesStarting(r.stdout, 'UNREADABLE:'), [unreadableLine(path.join(real, ...rel), 'unreadable')]);
      assert.match(r.stdout, />= 4 units/, 'unreadable contributes nothing -- default floor stands');
    } finally {
      // restore so clean() can remove it -- always, whichever mechanism denied the read.
      if (mechanism === 'chmod') { try { fs.chmodSync(target, 0o600); } catch {} }
      else { try { spawnSync('icacls', [target, '/reset'], { encoding: 'utf8' }); } catch {} }
    }
  } finally { clean(home, cwd); }
});

test('case 65: UMB-174 (b) -- a MALFORMED GLOBAL config (~/.claude/.coalface.json) is REPORTED', () => {
  const { home, cwd } = sandbox();
  try {
    const globalFile = path.join(home, '.claude', '.coalface.json');
    fs.mkdirSync(path.dirname(globalFile), { recursive: true });
    fs.writeFileSync(globalFile, 'not json at all', 'utf8');
    const r = run(cwd, home);
    assertGraceful(r);
    assert.deepStrictEqual(linesStarting(r.stdout, 'UNREADABLE:'), [unreadableLine(globalFile, 'malformed JSON', globalFile)]);
  } finally { clean(home, cwd); }
});

test('case 66: UMB-174 (b) -- AG adapter reports UNREADABLE too (it shares loadCfg)', () => {
  const s = agSandbox();
  try {
    muteUpdate(s.home);
    const real = fs.realpathSync.native(s.cwd);
    const rel = ['.claude', 'coal', 'coalface.json'];
    const target = path.join(s.cwd, ...rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '{ still not json', 'utf8');
    const r = agRun(s, agEvent({ session_id: 'sess-66' }));
    assertGraceful(r);
    const msg = JSON.parse(r.stdout.trim()).injectSteps[0].ephemeralMessage;
    assert.deepStrictEqual(linesStarting(msg, 'UNREADABLE:'), [unreadableLine(path.join(real, ...rel), 'malformed JSON')]);
    assert.strictEqual((msg.match(/\[CoalFace\]/g) || []).length, 1, 'still exactly one prefix');
  } finally { clean(s.home); }
});

// Write side (namespace campaign checklist item 2), UPDATED (r31 UNIT 3, CWK-023):
// this room now HAS a project-config writer -- `scripts/configure.mjs`. Its own
// write-new-drop-old (move-on-CONFIG-WRITE-only) behaviour is proven behaviourally in
// scripts/configure.test.mjs's own migration test (a legacy root .coalface.json is
// read, merged, written to the new-shape path, and the legacy file removed) -- not
// re-proven here. What THIS test still guards is the grep-proof half of the original
// claim: no file OUTSIDE configure.mjs writes a `*coalface.json` target, so a second,
// undeclared writer cannot land silently without updating this test (configure.mjs's
// own `fs.writeFileSync(writePath, ...)` call takes a variable, not a literal
// `coalface.json` substring, so it does not itself match `writerHit` below and needs
// no exclusion).
test('write side: only configure.mjs writes a *coalface.json target (grep-proof)', () => {
  assert.strictEqual(fs.existsSync(path.join(REPO, 'scripts', 'configure.mjs')), true, 'configure.mjs is the project-config writer as of CWK-023 -- update this test if that changes');
  const sourceDirs = ['hooks', 'scripts', path.join('scripts', 'lib')];
  const writerHit = /writeFileSync\s*\([^)]*coalface\.json/;
  for (const dir of sourceDirs) {
    // board #117 (CodeQL js/file-system-race, CWE-367): withFileTypes:true returns each
    // entry's type from the SAME readdir syscall that enumerated it -- entry.isDirectory()
    // is not a second stat-by-name call, so there is no separate check-then-use pair on
    // `abs` between "is it a dir" and "read its contents" (the prior statSync(abs) + a
    // later readFileSync(abs) were two independent lookups of the same NAME, the exact
    // CWE-367 shape). readFileSync below is still one lookup-by-name, same as any file
    // read; a full fd-based open+fstat+read would close that too, but this is a test
    // reading its OWN checked-out source tree in CI, not an untrusted multi-writer
    // environment -- over-engineering that for a threat model that does not apply here.
    for (const entry of fs.readdirSync(path.join(REPO, dir), { withFileTypes: true })) {
      const f = entry.name;
      if (f.endsWith('.test.mjs') || f.endsWith('.test.js')) continue; // this file's own fixtures are not the product
      if (entry.isDirectory()) continue;
      const abs = path.join(REPO, dir, f);
      const text = fs.readFileSync(abs, 'utf8');
      assert.ok(!writerHit.test(text), `${dir}/${f} writes a *.coalface.json -- update this test if a real writer was added (write-new-drop-old must then apply)`);
    }
  }
});

// ---------------------------------------------------------------------------
// CWK-125 (R14 item b): physical() was PLAIN realpathSync feeding the stop-at-home compare. Plain does NOT
// expand a Windows 8.3 short name, so a cwd and a USERPROFILE spelling ONE directory two ways never compared
// equal and the upward walk ESCAPED above home onto a foreign config (node/runtime.md section 4: an IDENTITY
// compare, so `.native` on BOTH sides). The alias is built through a CAPABILITY PROBE (ask the OS for it; null
// where the volume makes none), never process.platform; one skippable leg per test. Exemplar: CoalBoard
// e04496f + the 713b4e6 liveness anchor.
// ---------------------------------------------------------------------------
function shortAlias(dir) {
  try {
    const r = spawnSync('cmd.exe', ['/d', '/c', 'for %I in ("' + dir + '") do @echo %~sI'], { encoding: 'utf8', windowsVerbatimArguments: true, timeout: 20000 });
    const a = r.status === 0 ? String(r.stdout).trim() : '';
    return a && a.toLowerCase() !== dir.toLowerCase() && fs.existsSync(a) ? a : null;
  } catch { return null; }
}
// base/.claude/.coalface.json = the FOREIGN config (nested legacy shape, floor 7, so a read changes the
// directive AND names it); base/<long home>/<proj> = the project; the walk must stop at the long-named home.
// LIVENESS ANCHOR (CoalBoard 713b4e6): NOTHING is written at or below home, so a candidate there cannot end the
// walk BEFORE the stop-at-home compare. A contained walk prints the default floor (>= 4 units); an escaped one
// reads the foreign floor 7 and prints a LEGACY: line naming the foreign file.
function cwk125Layout() {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-125-')));
  const home = path.join(base, 'a-long-home-directory-name-cwk125');
  const proj = path.join(home, 'a-long-project-directory-name');
  fs.mkdirSync(proj, { recursive: true });
  fs.mkdirSync(path.join(base, '.claude'), { recursive: true });
  const foreign = path.join(base, '.claude', '.coalface.json');
  fs.writeFileSync(foreign, JSON.stringify({ autoFanoutFloor: 7 }));
  return { base, home, proj, foreign };
}
test('CWK-125 control: cwd and HOME spelled the SAME way -- the walk stops at home, the foreign config above it is not read', (t) => {
  const { base, home, proj, foreign } = cwk125Layout();
  t.after(() => clean(base));
  const r = run(proj, home);
  assertGraceful(r);
  assert.match(r.stdout, />= 4 units/, 'liveness: the hook ran and the default floor stands');
  assert.ok(!r.stdout.includes(foreign), 'a config above home is never read');
});
test('CWK-125: HOME spelled as its 8.3 ALIAS, cwd long -- the walk must STILL stop at home (no escape above it)', (t) => {
  const { base, home, proj, foreign } = cwk125Layout();
  t.after(() => clean(base));
  const alias = shortAlias(home);
  if (!alias) { t.skip('this volume makes no 8.3 alias (capability probe)'); return; }
  const r = run(proj, alias);
  assertGraceful(r);
  assert.match(r.stdout, />= 4 units/, 'liveness: a contained walk keeps the default floor; an escaped one reads the foreign 7: ' + r.stdout);
  assert.ok(!r.stdout.includes(foreign), 'the escaped file must not be read or named: ' + r.stdout);
});
test('CWK-125: cwd spelled as its 8.3 ALIAS, HOME long -- the walk must STILL stop at home (the mirror mismatch)', (t) => {
  const { base, home, proj, foreign } = cwk125Layout();
  t.after(() => clean(base));
  const alias = shortAlias(proj);
  if (!alias) { t.skip('this volume makes no 8.3 alias (capability probe)'); return; }
  const r = run(alias, home);
  assertGraceful(r);
  assert.match(r.stdout, />= 4 units/, 'liveness: a contained walk keeps the default floor; an escaped one reads the foreign 7: ' + r.stdout);
  assert.ok(!r.stdout.includes(foreign), 'the escaped file must not be read or named: ' + r.stdout);
});

// ---------------------------------------------------------------------------
// 14a unit 1 (E2-4 class): the project config read is CONTAINED. A candidate the walk finds is read only when its realpath is the literal
// location the walk built (the level's realpath joined with the candidate's relative path). A link planted at the file, or at any directory
// above it under the level (a junction on Windows, a symlink on POSIX), is refused: it contributes {} exactly like an absent file, and the
// report-capable path names it with an UNREADABLE line. The outside file says coalfaceMode off, which is QUIETER than the global auto, so
// the safer-value-wins clamp would let it through: only containment keeps it out, and the directive staying on (auto) is the witness.
// A file symlink needs a privilege some Windows boxes lack, so those legs probe by creating the link and skip visibly when it cannot be made
// (never by process.platform); a junction needs none, and the type argument is ignored off Windows, so the directory legs run everywhere.
// ---------------------------------------------------------------------------
const OUTSIDE_CFG = '{"coalfaceMode":"off"}';
const AUTO_DIRECTIVE = 'Fan-out discipline (auto)';
const OUTSIDE_REASON = 'it resolves outside its folder';

function e24Sandbox() {
  const { home, cwd } = sandbox();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-outside-'));
  muteUpdate(home, { coalfaceMode: 'auto' });
  return { home, cwd, outside };
}
function e24Clean(s) { clean(s.home, s.cwd, s.outside); }
function tryLink(t, target, link, type) {
  try { fs.symlinkSync(target, link, type); return true; } catch { t.skip(`a ${type} link cannot be made here (capability probe)`); return false; }
}
function assertRefused(r, file, label) {
  assertGraceful(r);
  assert.ok(r.stdout.includes(AUTO_DIRECTIVE), `${label}: the outside config was READ (the directive went quiet): ${r.stdout}`);
  assert.ok(r.stdout.includes(unreadableLine(file, OUTSIDE_REASON)), `${label}: the refusal is not named: ${r.stdout}`);
}

test('E2-4 hook: the .claude directory is a link to a folder outside the project -> its config is NOT read, and the refusal is named', (t) => {
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  fs.mkdirSync(path.join(s.outside, 'coal'));
  fs.writeFileSync(path.join(s.outside, 'coal', 'coalface.json'), OUTSIDE_CFG);
  if (!tryLink(t, s.outside, path.join(s.cwd, '.claude'), 'junction')) return;
  const r = run(s.cwd, s.home);
  assertRefused(r, path.join(fs.realpathSync.native(s.cwd), '.claude', 'coal', 'coalface.json'), '.claude as a link');
});

test('E2-4 hook: the coal directory is a link to a folder outside the project -> its config is NOT read', (t) => {
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  fs.writeFileSync(path.join(s.outside, 'coalface.json'), OUTSIDE_CFG);
  fs.mkdirSync(path.join(s.cwd, '.claude'));
  if (!tryLink(t, s.outside, path.join(s.cwd, '.claude', 'coal'), 'junction')) return;
  const r = run(s.cwd, s.home);
  assertRefused(r, path.join(fs.realpathSync.native(s.cwd), '.claude', 'coal', 'coalface.json'), 'coal as a link');
});

test('E2-4 hook: another agent directory (.agents) is a link to a folder outside the project -> its config is NOT read', (t) => {
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  fs.mkdirSync(path.join(s.outside, 'coal'));
  fs.writeFileSync(path.join(s.outside, 'coal', 'coalface.json'), OUTSIDE_CFG);
  if (!tryLink(t, s.outside, path.join(s.cwd, '.agents'), 'junction')) return;
  const r = run(s.cwd, s.home);
  assertRefused(r, path.join(fs.realpathSync.native(s.cwd), '.agents', 'coal', 'coalface.json'), '.agents as a link');
});

test('E2-4 hook: the nested legacy folder (.claude holding .coalface.json) is a link outside -> NOT read', (t) => {
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  fs.writeFileSync(path.join(s.outside, '.coalface.json'), OUTSIDE_CFG);
  if (!tryLink(t, s.outside, path.join(s.cwd, '.claude'), 'junction')) return;
  const r = run(s.cwd, s.home);
  assertGraceful(r);
  assert.ok(r.stdout.includes(AUTO_DIRECTIVE), 'the nested legacy config outside the project was READ: ' + r.stdout);
  assert.ok(r.stdout.includes(unreadableLine(path.join(fs.realpathSync.native(s.cwd), '.claude', '.coalface.json'), OUTSIDE_REASON)), r.stdout);
});

test('E2-4 hook: the root legacy position is a directory link outside the project -> refused with the outside reason, not "a directory"', (t) => {
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  if (!tryLink(t, s.outside, path.join(s.cwd, '.coalface.json'), 'junction')) return;
  const r = run(s.cwd, s.home);
  assertGraceful(r);
  assert.ok(r.stdout.includes(unreadableLine(path.join(fs.realpathSync.native(s.cwd), '.coalface.json'), OUTSIDE_REASON)), r.stdout);
});

test('E2-4 hook: the canonical config FILE is a symlink to a file outside the project -> NOT read', (t) => {
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  const target = path.join(s.outside, 'victim.json');
  fs.writeFileSync(target, OUTSIDE_CFG);
  fs.mkdirSync(path.join(s.cwd, '.claude', 'coal'), { recursive: true });
  if (!tryLink(t, target, path.join(s.cwd, '.claude', 'coal', 'coalface.json'), 'file')) return;
  const r = run(s.cwd, s.home);
  assertRefused(r, path.join(fs.realpathSync.native(s.cwd), '.claude', 'coal', 'coalface.json'), 'the canonical file as a link');
});

test('E2-4 hook: the root legacy .coalface.json is a symlink to a file outside the project -> NOT read', (t) => {
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  const target = path.join(s.outside, 'victim.json');
  fs.writeFileSync(target, OUTSIDE_CFG);
  if (!tryLink(t, target, path.join(s.cwd, '.coalface.json'), 'file')) return;
  const r = run(s.cwd, s.home);
  assertGraceful(r);
  assert.ok(r.stdout.includes(AUTO_DIRECTIVE), 'the root legacy config outside the project was READ: ' + r.stdout);
  assert.ok(r.stdout.includes(unreadableLine(path.join(fs.realpathSync.native(s.cwd), '.coalface.json'), OUTSIDE_REASON)), r.stdout);
});

test('E2-4 hook: a link to ANOTHER folder INSIDE the project is refused too -- the pin is the literal location, not "inside the project"', (t) => {
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  fs.mkdirSync(path.join(s.cwd, 'elsewhere', 'coal'), { recursive: true });
  fs.writeFileSync(path.join(s.cwd, 'elsewhere', 'coal', 'coalface.json'), OUTSIDE_CFG);
  if (!tryLink(t, path.join(s.cwd, 'elsewhere'), path.join(s.cwd, '.claude'), 'junction')) return;
  const r = run(s.cwd, s.home);
  assertRefused(r, path.join(fs.realpathSync.native(s.cwd), '.claude', 'coal', 'coalface.json'), '.claude linked inside the project');
});

test('E2-4 hook control: an ordinary config inside the project is still read, and nothing is named', (t) => {
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  fs.mkdirSync(path.join(s.cwd, '.claude', 'coal'), { recursive: true });
  fs.writeFileSync(path.join(s.cwd, '.claude', 'coal', 'coalface.json'), OUTSIDE_CFG);
  const r = run(s.cwd, s.home);
  assertGraceful(r);
  assert.strictEqual(r.stdout, '', 'an in-project config saying off still silences the directive, with no refusal line');
});

test('E2-4 hook: a link at the config level of a PARENT folder the walk climbs to is refused as well', (t) => {
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  const sub = path.join(s.cwd, 'sub');
  fs.mkdirSync(sub);
  fs.mkdirSync(path.join(s.outside, 'coal'));
  fs.writeFileSync(path.join(s.outside, 'coal', 'coalface.json'), OUTSIDE_CFG);
  if (!tryLink(t, s.outside, path.join(s.cwd, '.claude'), 'junction')) return;
  const r = run(sub, s.home);
  assertRefused(r, path.join(fs.realpathSync.native(s.cwd), '.claude', 'coal', 'coalface.json'), 'a parent level link');
});

test('E2-4 AG adapter: the shared read refuses a linked .claude under the payload cwd too', (t) => {
  const s = agSandbox();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-outside-'));
  t.after(() => { clean(s.home); clean(outside); });
  writeGlobalCfg(s.home, { updateMode: 'off', coalfaceMode: 'auto' });
  fs.mkdirSync(path.join(outside, 'coal'));
  fs.writeFileSync(path.join(outside, 'coal', 'coalface.json'), OUTSIDE_CFG);
  const proj = fs.mkdtempSync(path.join(s.home, 'cf-proj-'));
  if (!tryLink(t, outside, path.join(proj, '.claude'), 'junction')) return;
  const r = agRun(s, agEvent({ session_id: 'sess-e24', cwd: proj }));
  assertGraceful(r);
  assert.ok(agMessage(r).includes(AUTO_DIRECTIVE), 'the AG adapter read the outside config: ' + r.stdout);
});

test('E2-4 helper: containedProjectFile pins the literal location and fails closed (a .. path, an absent file, a throwing path)', (t) => {
  const { containedProjectFile } = createRequire(import.meta.url)(HOOK);
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  const lvl = fs.realpathSync.native(s.cwd);
  fs.mkdirSync(path.join(lvl, '.claude', 'coal'), { recursive: true });
  const real = path.join(lvl, '.claude', 'coal', 'coalface.json');
  fs.writeFileSync(real, '{}');
  fs.writeFileSync(path.join(s.outside, 'x.json'), '{}');
  assert.strictEqual(containedProjectFile(lvl, real), true, 'the ordinary file passes');
  assert.strictEqual(containedProjectFile(lvl, path.join(lvl, '.claude', 'coal', 'nope.json')), false, 'an absent file fails closed');
  assert.strictEqual(containedProjectFile(lvl, path.join(lvl, '..', path.basename(s.outside), 'x.json')), false, 'a .. path out of the level is refused');
  assert.strictEqual(containedProjectFile(lvl, path.join(s.outside, 'x.json')), false, 'an absolute path outside the level is refused');
  assert.strictEqual(containedProjectFile(lvl, lvl), false, 'the level itself is not a config file');
  assert.strictEqual(containedProjectFile(undefined, real), false, 'a missing level fails closed');
  assert.strictEqual(containedProjectFile(lvl, '\0'), false, 'a path that makes realpath throw fails closed');
});

test('E2-4 helper: containedWriteTarget pins every existing entry down to the target, and fails closed (a .. path, the level itself, a missing level)', (t) => {
  const { containedWriteTarget } = createRequire(import.meta.url)(HOOK);
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  const lvl = fs.realpathSync.native(s.cwd);
  assert.strictEqual(containedWriteTarget(lvl, path.join(lvl, '.claude', 'coal', 'coalface.json')), true, 'nothing exists yet: the write may create it');
  fs.mkdirSync(path.join(lvl, '.claude', 'coal'), { recursive: true });
  assert.strictEqual(containedWriteTarget(lvl, path.join(lvl, '.claude', 'coal', 'coalface.json')), true, 'real folders, absent file');
  fs.writeFileSync(path.join(lvl, '.claude', 'coal', 'coalface.json'), '{}');
  assert.strictEqual(containedWriteTarget(lvl, path.join(lvl, '.claude', 'coal', 'coalface.json')), true, 'real folders, real file');
  assert.strictEqual(containedWriteTarget(lvl, path.join(lvl, '..', 'x', 'coalface.json')), false, 'a .. path out of the level is refused');
  assert.strictEqual(containedWriteTarget(lvl, lvl), false, 'the level itself is not a write target');
  assert.strictEqual(containedWriteTarget(undefined, path.join(lvl, 'x')), false, 'a missing level fails closed');
});

// One skippable leg per test (AGENTS.md Hard-won lessons, Path-traversal; E1 t102): each link kind has its own test, so a failed probe skips only its own leg.
test('E2-4 helper: containedWriteTarget refuses a DANGLING link, as a folder and as the target itself (mkdir would otherwise create the link target)', (t) => {
  const { containedWriteTarget } = createRequire(import.meta.url)(HOOK);
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  const lvl = fs.realpathSync.native(s.cwd);
  const gone = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-gone-'));
  t.after(() => fs.rmSync(gone, { recursive: true, force: true }));
  if (!tryLink(t, gone, path.join(lvl, 'dangling'), 'junction')) return;
  fs.rmSync(gone, { recursive: true, force: true });
  assert.strictEqual(containedWriteTarget(lvl, path.join(lvl, 'dangling', 'coal', 'coalface.json')), false, 'a link whose target is gone is refused');
  assert.strictEqual(containedWriteTarget(lvl, path.join(lvl, 'dangling')), false, 'the dangling link as the target itself is refused');
});

test('E2-4 helper: containedWriteTarget refuses a link in the MIDDLE of the path', (t) => {
  const { containedWriteTarget } = createRequire(import.meta.url)(HOOK);
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  const lvl = fs.realpathSync.native(s.cwd);
  if (!tryLink(t, s.outside, path.join(lvl, 'mid'), 'junction')) return;
  assert.strictEqual(containedWriteTarget(lvl, path.join(lvl, 'mid', 'coal', 'coalface.json')), false, 'a link in the middle of the path is refused');
});

test('E2-4 helper: containedWriteTarget fails closed when a FILE sits where a folder must be and the volume reports ENOTDIR (not "absent")', (t) => {
  const { containedWriteTarget } = createRequire(import.meta.url)(HOOK);
  const s = e24Sandbox();
  t.after(() => e24Clean(s));
  const lvl = fs.realpathSync.native(s.cwd);
  fs.writeFileSync(path.join(lvl, 'afile'), 'x');
  let code = null;
  try { fs.lstatSync(path.join(lvl, 'afile', 'coal')); } catch (e) { code = e && e.code; }
  if (code !== 'ENOTDIR') { t.skip(`this volume reports ${code} for a path through a file, not ENOTDIR (capability probe; Windows does, POSIX does not)`); return; }
  assert.strictEqual(containedWriteTarget(lvl, path.join(lvl, 'afile', 'coal', 'coalface.json')), false, 'a file where a folder must be fails closed');
});

// 15b item 7: the conductor spawned EXACTLY the way hooks/hooks.json says (the exec form: command "node", the script in args, ${CLAUDE_PLUGIN_ROOT} substituted as a plain string).
// Every other leg in this file spawns the script by path; this one proves the wired entry itself starts the hook, and holds stdout to the sanctioned output EXACTLY (an equality,
// never a "match": a stray byte before or after the directive, or a notice line, fails it). No earlier leg spawned through the exec form, so none accepted stray output.
// the spawn is entry.command itself (resolved through PATH, no shell), not process.execPath, so a wired command that cannot start the hook fails this leg.
test('exec form: the entry hooks/hooks.json wires starts the conductor, and stdout is exactly the sanctioned SessionStart output, stderr empty', () => {
  const entry = JSON.parse(fs.readFileSync(path.join(REPO, 'hooks', 'hooks.json'), 'utf8')).hooks.SessionStart[0].hooks[0];
  assert.strictEqual(entry.type, 'command');
  assert.strictEqual(entry.command, 'node');
  assert.ok(Array.isArray(entry.args) && entry.args.length === 1);
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home, { coalfaceMode: 'auto' });
    const args = entry.args.map((a) => a.split('${CLAUDE_PLUGIN_ROOT}').join(REPO));
    const r = spawnSync(entry.command, args, {
      cwd,
      env: { ...process.env, HOME: home, USERPROFILE: home, TEMP: home, TMP: home, CLAUDE_CONFIG_DIR: '' },
      input: SESSION_START,
      encoding: 'utf8',
      timeout: 20000,
    });
    assertGraceful(r);
    const { directiveFor } = createRequire(import.meta.url)(HOOK);
    assert.strictEqual(r.stdout, directiveFor({ coalfaceMode: 'auto' }), 'stdout is the auto directive and nothing else');
  } finally { clean(home, cwd); }
});

// 16e R6 (T12): the self-update nudge branches on updateMode like the sibling conductors. Before, remind / ask / auto all printed the one ask-shaped line, so the
// documented "auto = check without asking" and "remind = a one-line reminder" were not what the hook said.
test('R6: the update nudge is per updateMode -- auto runs the check then offers, ask offers the check, remind is one line with no check, off is silent', () => {
  const lines = {};
  for (const mode of ['auto', 'ask', 'remind', 'off']) {
    const { home, cwd } = sandbox();
    try {
      writeGlobalCfg(home, { coalfaceMode: 'off', updateMode: mode });
      const r = run(cwd, home);
      assertGraceful(r);
      lines[mode] = r.stdout;
      if (mode === 'off') assert.strictEqual(fs.existsSync(stampPath(home)), false, 'off schedules nothing');
    } finally { clean(home, cwd); }
  }
  assert.strictEqual(lines.off, '', 'off stays silent');
  assert.match(lines.auto, /self-update due/);
  assert.match(lines.auto, /Standing consent \(updateMode auto\): run the \/coalface:update check now/);
  assert.match(lines.auto, /never apply it unasked/);
  assert.match(lines.ask, /self-update due\] Offer the \/coalface:update check/);
  assert.doesNotMatch(lines.ask, /Standing consent/);
  assert.match(lines.remind, /self-update due\] Reminder only \(updateMode remind\)/);
  assert.doesNotMatch(lines.remind, /OFFER|latest CoalFace tag/, 'remind asks for no check and offers no update');
  assert.notStrictEqual(lines.auto, lines.ask);
  assert.notStrictEqual(lines.ask, lines.remind);
});

// 16f item 5 (16e item 3a; the canon bullet .github/SKILL-REPO-PATTERN.md, the exec-form MUST): the Claude Code hooks.json is exec form everywhere (verify.mjs pins it), and the
// Antigravity template KEEPS the shell string, because the exec form did not fire on agy 1.3.2 (0 of 3, measured by CoalMine's head, v3.23.2). This is the room's one test leg that
// holds that divergence, so a well-meant "exec-form everywhere" edit goes red here instead of silently breaking AG.
test('the Antigravity hooks template keeps the SHELL STRING form: node + ag-conductor.js + PreInvocation, no exec-form args', async () => {
  const { parseJsonc } = await import(pathToFileURL(path.join(REPO, 'scripts', 'lib', 'jsonc.mjs')).href);
  const cfg = parseJsonc(fs.readFileSync(path.join(REPO, 'platform-configs', 'hooks.json'), 'utf8'));
  const entries = cfg.coalface && cfg.coalface.PreInvocation;
  assert.ok(Array.isArray(entries) && entries.length === 1, 'one PreInvocation entry');
  const e = entries[0];
  assert.strictEqual(e.type, 'command');
  assert.strictEqual(typeof e.command, 'string');
  assert.match(e.command, /^node "[^"]*hooks\/ag-conductor\.js" PreInvocation$/, 'the string form: the program, the script and the event in one command string');
  assert.ok(!('args' in e), 'no exec-form args: the exec form did not fire on agy 1.3.2');
  assert.deepStrictEqual(Object.keys(cfg.coalface), ['PreInvocation'], 'AG has no SessionStart that fires; PreInvocation is the only event wired');
});

// 16f item 6: findProjectCfg had no caller (scripts/configure.mjs walks with findProjectHit, which carries the level too), so it was deleted.
test('the conductor exports findProjectHit and no longer the unused findProjectCfg', () => {
  const api = createRequire(import.meta.url)(HOOK);
  assert.strictEqual(typeof api.findProjectHit, 'function');
  assert.strictEqual('findProjectCfg' in api, false);
});

// 17c (a): the pin's refusal names the right reason for a FILE in the chain. The reason is computed in ONE place, refusalReason, used by the read-side report and by configure.mjs.
// A path under a file reads ENOTDIR from realpath on POSIX and ENOENT on Windows, so the ENOTDIR is injected here: the leg runs on every platform.
test('17c (a): refusalReason names "not a folder" for ENOTDIR, keeps "unreadable" for EACCES/EPERM and "outside its folder" for the rest', () => {
  const { refusalReason, NOT_FOLDER_REASON } = createRequire(import.meta.url)(HOOK);
  const real = fs.realpathSync.native;
  const throwing = (code) => { fs.realpathSync.native = () => { throw Object.assign(new Error(code), { code }); }; };
  try {
    throwing('ENOTDIR');
    assert.strictEqual(refusalReason('x'), NOT_FOLDER_REASON);
    assert.match(NOT_FOLDER_REASON, /not a folder/);
    throwing('EACCES');
    assert.strictEqual(refusalReason('x'), 'unreadable');
    throwing('EPERM');
    assert.strictEqual(refusalReason('x'), 'unreadable');
    throwing('ELOOP');
    assert.strictEqual(refusalReason('x'), 'it resolves outside its folder');
  } finally { fs.realpathSync.native = real; }
});

// Size bound: a project config over 1 MiB is not read. The file names a floor of 5, so a read would show
// ">= 5 units"; the default floor 4 showing instead proves the oversize file was refused, and no UNREADABLE line
// is written for it (the refusal is silent, like any unreadable-but-not-denied read).
test('case 67: a project config over 1 MiB is read as the defaults, silently (the floor it names is not honoured)', () => {
  const { home, cwd } = sandbox();
  try {
    muteUpdate(home);
    const target = path.join(cwd, '.claude', 'coal', 'coalface.json');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify({ autoFanoutFloor: 5 }).padEnd(1024 * 1024 + 1, ' '), 'utf8');
    const r = run(cwd, home);
    assertGraceful(r);
    assert.deepStrictEqual(linesStarting(r.stdout, 'UNREADABLE:'), [], 'an oversize config is refused silently, not reported as unreadable');
    assert.match(r.stdout, />= 4 units/, 'the oversize config contributes nothing: the default floor 4 stands, not the 5 it names');
  } finally { clean(home, cwd); }
});

// ---------------------------------------------------------------- 30a class (v): the update stamp is written through a temp and renamed, never in place
// (a) A symlink planted at the live stamp path must not carry the write to its victim: the victim keeps its bytes and the stamp becomes a regular file.
test('30a (v): a symlink planted at the update stamp leaves its victim untouched, and the stamp is a regular file afterwards', (t) => {
  const s = sandbox();
  t.after(() => clean(s.home));
  const victim = path.join(s.home, 'victim.txt');
  fs.writeFileSync(victim, 'VICTIM\n');
  const stamp = stampPath(s.home);
  fs.mkdirSync(path.dirname(stamp), { recursive: true });
  try { fs.symlinkSync(victim, stamp); } catch (e) { t.skip(`symlink capability not available here (${e.code})`); return; }
  run(s.cwd, s.home);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'VICTIM\n', 'the stamp write reached the planted link\'s target');
  assert.equal(fs.lstatSync(stamp).isSymbolicLink(), false, 'the stamp path is still a link');
  assert.ok(fs.lstatSync(stamp).isFile(), 'the stamp is not a regular file afterwards');
});

// (b) An in-place rewrite keeps the stamp's file identity; a temp renamed over it gets a new one. A stale stamp (0, so the check is due) is replaced,
// and its identity must change. Observed by inode, not by a preload: a --require preload stops the due branch from running at all (measured 2026-11-30).
test('30a (v): the update stamp is replaced by a rename, never rewritten in place (its file identity changes)', (t) => {
  const s = sandbox();
  t.after(() => clean(s.home));
  const stamp = stampPath(s.home);
  fs.mkdirSync(path.dirname(stamp), { recursive: true });
  fs.writeFileSync(stamp, '0');
  const before = fs.statSync(stamp).ino;
  run(s.cwd, s.home);
  assert.ok(fs.lstatSync(stamp).isFile(), 'the stamp is not a regular file afterwards');
  assert.notStrictEqual(Number(fs.readFileSync(stamp, 'utf8').trim()), 0, 'the stamp was not stamped by the due check');
  assert.notStrictEqual(fs.statSync(stamp).ino, before, 'the stamp kept its file identity: it was written in place, not renamed over');
});

// 35a (class 2, the conductor): a FIFO at the project config must not hang the SessionStart hook. A blocking open waits for a writer that never comes, so the
// hook is killed by the spawn's own clock and the case goes red. The FIFO is probed, never decided by platform: where the machine cannot make a real pipe, the
// case skips visibly.
test('35a: a FIFO at the project config does not hang the SessionStart hook (exit 0, silent, no signal)', (t) => {
  const s = sandbox();
  t.after(() => clean(s.home));
  muteUpdate(s.home);
  const fifo = path.join(s.cwd, '.claude', 'coal', 'coalface.json');
  fs.mkdirSync(path.dirname(fifo), { recursive: true });
  const mk = spawnSync('mkfifo', [fifo], { timeout: 10000 });
  if (mk.status !== 0 || !fs.lstatSync(fifo, { throwIfNoEntry: false })?.isFIFO()) { t.skip('this machine cannot make a real FIFO here (no mkfifo, or one that leaves no pipe)'); return; }
  assertGraceful(run(s.cwd, s.home));
});

// 35a (class 3, the stamp writer): the writer names a temp by pid and may find that name already standing (a dead run's leftover, or a file someone planted).
// It must remove only a temp it CREATED. The pid is pinned to 424242 by a preload, so the planted name is the one the hook will build; a hook that removes a temp
// it did not create fails the first leg. The second leg makes the rename fail (a folder sits at the stamp), so the writer's own temp must be removed and
// none may remain.
test('35a (class 3): the stamp writer never removes a temp it did not create, and removes its own on a failed rename', (t) => {
  const s = sandbox();
  t.after(() => clean(s.home));
  writeGlobalCfg(s.home, { updateMode: 'ask' });
  const pin = path.join(s.home, 'pin-pid.mjs');
  fs.writeFileSync(pin, 'Object.defineProperty(process, "pid", { value: 424242, configurable: true });\n');
  const env = { ...process.env, HOME: s.home, USERPROFILE: s.home, TEMP: s.home, TMP: s.home, CLAUDE_CONFIG_DIR: '', NODE_OPTIONS: '--import=' + pathToFileURL(pin).href };
  const stampDir = path.join(s.home, '.claude', 'coal', 'coalface');
  fs.mkdirSync(stampDir, { recursive: true });
  const planted = path.join(stampDir, 'update-check.424242.tmp');
  fs.writeFileSync(planted, 'not ours');
  const r1 = spawnSync(process.execPath, [HOOK], { cwd: s.cwd, env, input: SESSION_START, encoding: 'utf8', timeout: 20000 });
  assertGraceful(r1);
  assert.ok(fs.existsSync(planted), 'the hook removed a temp it did not create');
  assert.equal(fs.readFileSync(planted, 'utf8'), 'not ours', 'the planted temp was changed');
  // Leg two: the stamp path is a folder, so the rename fails. The writer's own temp (made in this run) must be gone afterwards.
  fs.rmSync(planted, { force: true });
  fs.mkdirSync(path.join(stampDir, 'update-check'), { recursive: true });
  const r2 = spawnSync(process.execPath, [HOOK], { cwd: s.cwd, env, input: SESSION_START, encoding: 'utf8', timeout: 20000 });
  assertGraceful(r2);
  assert.ok(!fs.existsSync(planted), 'the writer left its own temp behind after a failed rename');
});
