// 35a cd4 (unit 3): every hook file the room tracks names a script in each command, and each entry of the Antigravity hooks.json starts
// as Antigravity starts it. A bare interpreter (node with no script) is the house's dead import: Antigravity starts it with the payload
// on stdin and node reads the JSON as a program.
// The control leg runs the same check on the parked dead file's exact bytes (main's ag-settings-2026-12-01/parked-hooks, 143 bytes), so
// a check that accepted everything would fail here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gitTestEnv } from './lib/git-env.mjs';
import { bareCommands, antigravityEntries, runAntigravityEntry } from './lib/hook-commands.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The parked dead file, byte-exact (143 bytes): the interpreter with no script, under the Antigravity shape.
const PARKED_DEAD = `{
  "coalface": {
    "SessionStart": [
      {
        "type": "command",
        "command": "node",
        "timeout": 60
      }
    ]
  }
}`;

// Every hooks.json the room tracks at the root, in hooks/ and in plugin/ (both shapes), read from git's index.
function trackedHookFiles() {
  const r = spawnSync('git', ['ls-files', '-z', '--', 'hooks.json', 'hooks', 'plugin'], {
    cwd: REPO, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', windowsHide: true,
    maxBuffer: 16 * 1024 * 1024, env: gitTestEnv(path.dirname(REPO)),
  });
  if (r.status !== 0) throw new Error(`git ls-files failed in ${REPO}: ${r.stderr}`);
  return r.stdout.split('\0').filter((p) => path.basename(p) === 'hooks.json');
}

test('cd4 control: the parked dead file (command node, no script, SessionStart) fails the bare-interpreter check, naming SessionStart', () => {
  assert.equal(Buffer.byteLength(PARKED_DEAD), 143, 'the fixture is not the parked file byte for byte');
  const found = bareCommands(JSON.parse(PARKED_DEAD));
  assert.equal(found.length, 1, 'the dead entry must be the one finding');
  assert.equal(found[0].event, 'SessionStart', 'the finding must name the event the dead entry sits under');
  assert.equal(found[0].command, 'node');
});

test('cd4: every hooks.json the room tracks (root, hooks/, plugin/) names a script in each command, in either shape', () => {
  const files = trackedHookFiles();
  assert.ok(files.length >= 3, `git listed ${files.length} hooks.json file(s): the check read too few to mean anything`);
  const failures = [];
  for (const rel of files) {
    const doc = JSON.parse(fs.readFileSync(path.join(REPO, rel), 'utf8'));
    for (const f of bareCommands(doc)) failures.push(`${rel}: ${f.shape} shape, event ${f.event}, command ${JSON.stringify(f.command)}`);
  }
  assert.deepEqual(failures, [], `bare interpreters with no script named:\n  ${failures.join('\n  ')}`);
});

test('cd4: the root hooks.json is the file the plugin dist ships, byte for byte', () => {
  const root = fs.readFileSync(path.join(REPO, 'hooks.json'));
  const dist = fs.readFileSync(path.join(REPO, 'plugin', 'hooks.json'));
  assert.ok(root.equals(dist), 'plugin/hooks.json differs from the root hooks.json: the install would ship a different file');
});

// The spawn leg: each entry of the root hooks.json, started the way Antigravity starts it, with the plugin dist as the working folder.
test('cd4: each entry of the Antigravity hooks.json starts under Antigravity rules: exit 0, empty stderr, the sanctioned stdout or silence', (t) => {
  const sandboxRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-cd4-')));
  t.after(() => fs.rmSync(sandboxRoot, { recursive: true, force: true }));
  const doc = JSON.parse(fs.readFileSync(path.join(REPO, 'hooks.json'), 'utf8'));
  const entries = antigravityEntries(doc);
  assert.ok(entries.length >= 1, 'the root hooks.json holds no Antigravity entry to start');
  const pluginRoot = path.join(REPO, 'plugin');
  for (const e of entries) {
    const r = runAntigravityEntry(e.command, pluginRoot, sandboxRoot);
    const where = `${e.event} ${JSON.stringify(e.command)}`;
    assert.equal(r.error, undefined, `${where}: the spawn itself failed: ${r.error}`);
    assert.equal(r.status, 0, `${where}: exit ${r.status}, stderr ${JSON.stringify(r.stderr)}`);
    assert.equal(r.stderr, '', `${where}: stderr must be empty, got ${JSON.stringify(r.stderr)}`);
    const out = r.stdout.trim();
    if (out === '') continue;
    let obj;
    assert.doesNotThrow(() => { obj = JSON.parse(out); }, `${where}: stdout is not one JSON object: ${JSON.stringify(out)}`);
    assert.deepEqual(Object.keys(obj), ['injectSteps'], `${where}: the sanctioned output is injectSteps and nothing else`);
    assert.equal(typeof obj.injectSteps[0].ephemeralMessage, 'string', `${where}: injectSteps[0].ephemeralMessage must be a string`);
  }
});
