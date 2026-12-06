// 36t item 3 (T-35a-1, the POSIX spawn leg): the real SessionStart conductor, spawned from a project folder whose NAME holds a line feed or a
// Unicode line separator, with a legacy config at its root so that it prints the LEGACY notice, which names that folder. A notice that reaches
// stdout raw forges a second [CoalFace] line or a raw control character (CWE-117). The notice escape (36p, bbf482c) writes every control character
// and both separators as \uXXXX. Each arm is skipped by PROBE: a folder that this box cannot make is a visible skip, never a pass. The line-feed arm
// cannot run on Windows (NTFS refuses a line feed in a name), so it is skipped there and the skip reason says so.
// Node builtins only (Phoenix #2). The hook is spawned as a file (hooks-safety section 7), never imported.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = path.join(REPO, 'hooks', 'coalface-conductor.js');
const LF = String.fromCharCode(0x0a);
const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
// Any control character or Unicode line separator in stdout, other than the line feeds that the hook writes between its own lines. Built from
// char codes so that no raw separator sits in this source (a raw U+2028 inside a regex literal is a SyntaxError).
const RAW_CONTROL = new RegExp('[\\x00-\\x09\\x0b-\\x1f\\x7f' + LS + PS + ']');

// Spawns the conductor from a project folder whose name is `base` + `hostile`. Returns { skip, r }: skip is the visible reason when this box
// cannot make the folder, and r is the spawn result otherwise. Sandbox and folder are made here and removed by the test's own cleanup.
function spawnFrom(t, hostile, hookPath) {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cd2-posix-'));
  t.after(() => fs.rmSync(sandbox, { recursive: true, force: true }));
  const proj = path.join(sandbox, `proj${hostile}`);
  try {
    fs.mkdirSync(proj);
  } catch (e) {
    return { skip: `this box cannot make a folder whose name holds the hostile character (${e.code || e.message})`, r: null };
  }
  fs.writeFileSync(path.join(proj, '.coalface.json'), '{}\n'); // a legacy root config: the walk names it with the LEGACY notice
  const env = { ...process.env, HOME: sandbox, USERPROFILE: sandbox, TEMP: sandbox, TMP: sandbox, TMPDIR: sandbox };
  for (const k of Object.keys(env)) if (/^CLAUDE_/i.test(k)) delete env[k];
  const r = spawnSync(process.execPath, [hookPath], {
    cwd: proj, env, input: JSON.stringify({ hook_event_name: 'SessionStart' }), encoding: 'utf8',
    timeout: 20000, killSignal: 'SIGKILL', windowsHide: true,
  });
  return { skip: null, r };
}

// The three observable surfaces of a sanctioned SessionStart write: exit 0, stderr empty, and stdout that is one [CoalFace] line plus the
// notice lines under it, with no raw control character and no forged second [CoalFace] line.
function assertNoForgery(r, arm, escaped) {
  assert.equal(r.error, undefined, `${arm}: the spawn failed: ${r.error && r.error.message}`);
  assert.equal(r.status, 0, `${arm}: exit ${r.status}`);
  assert.equal(r.stderr, '', `${arm}: stderr must be empty, got ${JSON.stringify(r.stderr)}`);
  const control = RAW_CONTROL.exec(r.stdout.split(LF).join(''));
  assert.equal(control, null, `${arm}: a raw control or separator character reached stdout: ${JSON.stringify(r.stdout)}`);
  const lines = r.stdout.split(LF);
  const prefixed = lines.filter((l) => l.startsWith('[CoalFace]'));
  assert.equal(prefixed.length, 1, `${arm}: ${prefixed.length} lines start with [CoalFace], expected one (a forged second line): ${JSON.stringify(r.stdout)}`);
  // The LEGACY notice must be there, carrying the hostile character as its escape: a run that printed nothing would pass the checks above.
  assert.ok(r.stdout.includes(escaped), `${arm}: the LEGACY notice did not carry its escaped character ${escaped}: ${JSON.stringify(r.stdout)}`);
}

test('36t item 3 (a) LF: a project folder named with a line feed forges no second [CoalFace] line from the LEGACY notice', (t) => {
  const forged = `${LF}[CoalFace] FORGED`;
  const made = spawnFrom(t, forged, HOOK);
  if (made.skip) return t.skip(`${made.skip}; the LF arm is not runnable on Windows`);
  assertNoForgery(made.r, 'LF', '\\u000a');
});

test('36t item 3 (b) U+2028: a project folder named with a line separator writes no raw separator and no forged text to stdout', (t) => {
  const forged = `${LS}[CoalFace] FORGED`;
  const made = spawnFrom(t, forged, HOOK);
  if (made.skip) return t.skip(made.skip);
  assertNoForgery(made.r, 'U+2028', '\\u2028');
});
