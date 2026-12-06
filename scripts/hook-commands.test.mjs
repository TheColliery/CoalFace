// 35a cd4 + cd5: every hooks.json the room tracks names a script in each command, and each entry of the Antigravity hooks.json starts as
// Antigravity starts it. A bare interpreter (node with no script) is the house's dead import: Antigravity starts it with the payload on stdin
// and node reads the JSON as a program. The control leg runs the same check on the parked dead file's exact bytes (main's
// ag-settings-2026-12-01/parked-hooks, 143 bytes), so a check that accepted everything would fail here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gitTestEnv } from './lib/git-env.mjs';
import * as HC from './lib/hook-commands.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = path.join(REPO, 'plugin');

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

// A one-hook Claude Code shape and a one-hook Antigravity shape, for the fixtures below.
const claudeDoc = (h) => ({ hooks: { SessionStart: [{ hooks: [{ type: 'command', ...h }] }] } });
const agDoc = (command) => ({ coalface: { PreInvocation: [{ type: 'command', command }] } });

// A bare template with a comment, as a planted hooks.json in the F2 fixture (JSONC, as platform-configs/hooks.json is).
const BARE_JSONC = '// a template with a comment\n{"coalface":{"PreInvocation":[{"type":"command","command":"node"}]}}\n';

test('cd4 control: the parked dead file (command node, no script, SessionStart) fails the bare-interpreter check, naming SessionStart', () => {
  assert.equal(Buffer.byteLength(PARKED_DEAD), 143, 'the fixture is not the parked file byte for byte');
  const found = HC.bareCommands(JSON.parse(PARKED_DEAD));
  assert.equal(found.length, 1, 'the dead entry must be the one finding');
  assert.equal(found[0].event, 'SessionStart', 'the finding must name the event the dead entry sits under');
  assert.equal(found[0].command, 'node');
});

// cd5 F1: each shape the rule must FIND. A miss is listed by its label, so one run names every shape that passes wrongly.
test('cd5 F1: a bare interpreter with no script is found in every shape a hook file can spell it (both shapes, flags, quotes, spaces, non-string values)', () => {
  const Q = String.fromCharCode(34);
  const cases = [
    { label: 'claude: "node " (trailing space), no args', doc: claudeDoc({ command: 'node ' }) },
    { label: 'claude: quoted interpreter path, no args', doc: claudeDoc({ command: `${Q}C:/Program Files/nodejs/node.exe${Q}` }) },
    { label: 'claude: "node --no-warnings", no args (shell form, flag only)', doc: claudeDoc({ command: 'node --no-warnings' }) },
    { label: 'claude: "node" with args ["--no-warnings"] (a flag is not a script)', doc: claudeDoc({ command: 'node', args: ['--no-warnings'] }) },
    { label: 'claude: "node" with args [""]', doc: claudeDoc({ command: 'node', args: [''] }) },
    { label: 'claude: "node", no args', doc: claudeDoc({ command: 'node' }) },
    { label: 'claude: command is not a string (42)', doc: claudeDoc({ command: 42 }) },
    { label: 'ag: "node --no-warnings" (flag only)', doc: agDoc('node --no-warnings') },
    { label: 'ag: "node " (trailing space)', doc: agDoc('node ') },
    { label: 'ag: command is not a string (null)', doc: agDoc(null) },
    { label: 'ag: plugin value is not an object ({"coalface": "node"})', doc: { coalface: 'node' } },
  ];
  const missed = cases.filter((c) => HC.bareCommands(c.doc).length === 0).map((c) => c.label);
  assert.deepEqual(missed, [], `the bare-interpreter check passed these shapes:\n  ${missed.join('\n  ')}`);
});

// cd5 F1 controls: a shape that names a script must PASS, so the rule cannot pass by refusing everything.
test('cd5 F1 controls: an interpreter that names a script (or an eval) passes, in both shapes', () => {
  const cases = [
    { label: 'ag: "node --no-warnings hooks/x.js PreInvocation"', doc: agDoc('node --no-warnings hooks/x.js PreInvocation') },
    { label: 'ag: node -e "1" (an eval names its code)', doc: agDoc('node -e "1"') },
    { label: 'ag: placeholder path, quoted', doc: agDoc('node "__COALFACE_DIR__/hooks/ag-conductor.js" PreInvocation') },
    { label: 'claude: "node" with args ["--no-warnings", "hooks/x.js"]', doc: claudeDoc({ command: 'node', args: ['--no-warnings', 'hooks/x.js'] }) },
    { label: 'claude: "node" with args ["hooks/x.js"]', doc: claudeDoc({ command: 'node', args: ['hooks/x.js'] }) },
  ];
  const wrongly = cases.filter((c) => HC.bareCommands(c.doc).length !== 0).map((c) => c.label);
  assert.deepEqual(wrongly, [], `the bare-interpreter check refused these, which name a script:\n  ${wrongly.join('\n  ')}`);
});

// rv7 N1: in the exec form (an args array present) command is ONE executable path, so a spaced path must not be split into words.
test('rv7 N1: a spaced exec-form interpreter path with no script is found (args present, command is one path)', () => {
  const cases = [
    { label: 'claude exec form: spaced path, args []', doc: claudeDoc({ command: 'C:/Program Files/nodejs/node.exe', args: [] }) },
    { label: 'claude exec form: spaced path, args ["--no-warnings"]', doc: claudeDoc({ command: 'C:/Program Files/nodejs/node.exe', args: ['--no-warnings'] }) },
  ];
  const missed = cases.filter((c) => HC.bareCommands(c.doc).length === 0).map((c) => c.label);
  assert.deepEqual(missed, [], `the exec form with a spaced path passed:\n  ${missed.join('\n  ')}`);
});

// rv7 N1 control: the same spaced path with a script in args passes, so the fix cannot refuse everything.
test('rv7 N1 control: a spaced exec-form interpreter path that names a script in args passes', () => {
  assert.equal(HC.bareCommands(claudeDoc({ command: 'C:/Program Files/nodejs/node.exe', args: ['hooks/x.js'] })).length, 0);
});

// rv7 N2: a value-taking flag (-r, --require, --import, --loader) takes the next word as its value, which is not a script.
test('rv7 N2: a value-taking flag does not name its value as a script, in both shapes', () => {
  const cases = [
    { label: 'ag: "node --require x.js" (value is not a script)', doc: agDoc('node --require x.js') },
    { label: 'ag: "node --import x.mjs" (value is not a script)', doc: agDoc('node --import x.mjs') },
    { label: 'ag: "node --require=x.js" (inline value, no script)', doc: agDoc('node --require=x.js') },
    { label: 'claude: "node" with args ["--require", "x.js"]', doc: claudeDoc({ command: 'node', args: ['--require', 'x.js'] }) },
    { label: 'claude: "node" with args ["--loader", "x.mjs"]', doc: claudeDoc({ command: 'node', args: ['--loader', 'x.mjs'] }) },
  ];
  const missed = cases.filter((c) => HC.bareCommands(c.doc).length === 0).map((c) => c.label);
  assert.deepEqual(missed, [], `a value-taking flag passed as naming a script:\n  ${missed.join('\n  ')}`);
});

// rv7 N2 control: a value flag followed by a real script still passes.
test('rv7 N2 control: a value flag then a real script still names a script and passes', () => {
  assert.equal(HC.bareCommands(agDoc('node --require x.js hooks/ag-conductor.js PreInvocation')).length, 0);
  assert.equal(HC.bareCommands(claudeDoc({ command: 'node', args: ['--require', 'x.js', 'hooks/x.js'] })).length, 0);
});

// T-36a-rv3-1 (36t item 2): every Node flag that takes a separate value consumes that value, so the value never names a script. The list is the
// one Node 24 prints with "=..." in node --help; a flag missing from it reads its value as a script and passes a bare interpreter.
test('36t item 2 (T-36a-rv3-1): a value-taking flag with no script after it is a bare interpreter, in both shapes', () => {
  const cases = [
    { label: 'ag: "node --title dev" (value is not a script)', doc: agDoc('node --title dev') },
    { label: 'ag: "node -C dev" (condition value is not a script)', doc: agDoc('node -C dev') },
    { label: 'ag: "node --input-type module" (value is not a script)', doc: agDoc('node --input-type module') },
    { label: 'ag: "node --env-file .env" (value is not a script)', doc: agDoc('node --env-file .env') },
    { label: 'claude: "node" with args ["--title", "dev"]', doc: claudeDoc({ command: 'node', args: ['--title', 'dev'] }) },
    // 36t F-3: --inspect-port and --debug-port take a required value (node --help: --inspect-port=[host:]port; the host is the optional part).
    { label: 'ag: "node --inspect-port 9229" (port value is not a script)', doc: agDoc('node --inspect-port 9229') },
    { label: 'ag: "node --debug-port 9229" (port value is not a script)', doc: agDoc('node --debug-port 9229') },
  ];
  const missed = cases.filter((c) => HC.bareCommands(c.doc).length === 0).map((c) => c.label);
  assert.deepEqual(missed, [], `a value-taking flag passed as naming a script:\n  ${missed.join('\n  ')}`);
});

// 36t T-36t-cr-7: an eval flag belongs to the interpreter that defines it. bash's -e is errexit, not an eval, so "bash -e -s" names no script and
// reads its program from stdin: a bare interpreter, found. node's -e takes code, so "node -e 1" still names code and passes.
test('36t cr-7: an eval flag of another interpreter is not an eval, so "bash -e -s" is bare, in the ag shape', () => {
  assert.equal(HC.bareCommands(agDoc('bash -e -s')).length, 1, '"bash -e -s" reads stdin with no script: found');
  assert.equal(HC.bareCommands(agDoc('node -e "1"')).length, 0, 'node -e with code still passes');
  assert.equal(HC.bareCommands(agDoc('python -c "print(1)"')).length, 0, 'python -c with code still passes');
});

// 36t T-36t-cr-8: a sanctioned stdout that parses to a non-object (null, 0, false) is a problem, never a pass. A stand-in entry prints it through the
// same spawn the real PreInvocation check uses; the state leg may add its own problem, which this test does not judge.
test('36t cr-8: a stdout that parses to null, 0 or false is named as not one JSON object', (t) => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cr8-'));
  t.after(() => fs.rmSync(sandbox, { recursive: true, force: true }));
  const emit = (text) => ({ event: 'PreInvocation', command: `node -e "process.stdout.write('${text}')"` });
  const missed = ['null', '0', 'false'].filter((text) => {
    const problems = HC.spawnProblems(emit(text), sandbox, path.join(sandbox, text));
    return !problems.some((p) => p.startsWith('stdout is not one JSON object'));
  });
  assert.deepEqual(missed, [], `a non-object stdout passed without a problem: ${missed.join(', ')}`);
});

// 36t T-36t-cr-2 and T-36t-cr-3: a value of the wrong type is a finding, never a silent pass. A matcher whose hooks is not a list, and an exec-form
// args list holding a non-string, are both judged as wrong-typed, so each is one finding.
test('36t cr-2 / cr-3: a non-list matcher hooks and a non-string exec arg are findings, never a pass', () => {
  const cases = [
    { label: 'claude: matcher hooks is a string (not a list)', doc: { hooks: { SessionStart: [{ hooks: 'node hooks/x.js' }] } } },
    { label: 'claude: exec args holds a number before the script', doc: claudeDoc({ command: 'node', args: [42, 'hooks/x.js'] }) },
  ];
  const passed = cases.filter((c) => HC.bareCommands(c.doc).length === 0).map((c) => c.label);
  assert.deepEqual(passed, [], `a wrong-typed value passed silently:\n  ${passed.join('\n  ')}`);
});

// 36t item 2 control: a value flag then a real script passes. 36t F-1: an empty -e runs nothing and takes every later word as argv, so a script after it
// names no script and the command is found.
test('36t item 2 control: a value-taking flag before a real script passes, and an empty -e makes the script after it argv (found)', () => {
  assert.equal(HC.bareCommands(agDoc('node --title dev hooks/x.js')).length, 0);
  assert.equal(HC.bareCommands(agDoc('node -C dev hooks/x.js')).length, 0);
  assert.equal(HC.bareCommands(agDoc('node --env-file .env hooks/x.js')).length, 0);
  assert.equal(HC.bareCommands(agDoc('node -e "" hooks/x.js')).length, 1, 'an empty -e runs nothing, so the script after it is argv: found');
  assert.equal(HC.bareCommands(agDoc('node -e ""')).length, 1, 'an empty -e with no script is bare');
});

// rv7 N4: an eval flag with EMPTY inline code (--eval=, --print=) runs nothing, so it names no script.
test('rv7 N4: an empty inline eval (--eval=, --print=) names no script and is found, in both shapes', () => {
  const cases = [
    { label: 'ag: "node --eval=" (empty code)', doc: agDoc('node --eval=') },
    { label: 'ag: "node --print=" (empty code)', doc: agDoc('node --print=') },
    { label: 'claude: "node" with args ["--eval="]', doc: claudeDoc({ command: 'node', args: ['--eval='] }) },
  ];
  const missed = cases.filter((c) => HC.bareCommands(c.doc).length === 0).map((c) => c.label);
  assert.deepEqual(missed, [], `an empty inline eval passed as naming a script:\n  ${missed.join('\n  ')}`);
});

// rv7 N4 control: an inline eval WITH code still names its code and passes.
test('rv7 N4 control: an inline eval with code still passes', () => {
  assert.equal(HC.bareCommands(agDoc('node --eval=1')).length, 0);
});

// rv7 N3: the .exe forms of the other interpreters on Windows are the same interpreter with no script, and are found too.
test('rv7 N3: a bare .exe interpreter (python.exe, pwsh.exe, powershell.exe, bash.exe, sh.exe, python3.exe) is found, in both shapes', () => {
  const cases = [
    { label: 'ag: "python.exe" (no script)', doc: agDoc('python.exe') },
    { label: 'ag: "pwsh.exe" (no script)', doc: agDoc('pwsh.exe') },
    { label: 'ag: "powershell.exe" (no script)', doc: agDoc('powershell.exe') },
    { label: 'ag: "bash.exe" (no script)', doc: agDoc('bash.exe') },
    { label: 'ag: "sh.exe" (no script)', doc: agDoc('sh.exe') },
    { label: 'ag: "python3.exe" (no script)', doc: agDoc('python3.exe') },
    { label: 'claude: "powershell.exe", no args', doc: claudeDoc({ command: 'powershell.exe' }) },
  ];
  const missed = cases.filter((c) => HC.bareCommands(c.doc).length === 0).map((c) => c.label);
  assert.deepEqual(missed, [], `a bare .exe interpreter passed:\n  ${missed.join('\n  ')}`);
});

// rv7 N3 control: a .exe interpreter that names a script still passes.
test('rv7 N3 control: a .exe interpreter that names a script still passes', () => {
  assert.equal(HC.bareCommands(agDoc('python.exe hooks/x.py PreInvocation')).length, 0);
});

// cd5 (the cd4 rot-canary finding): a document in neither shape is one finding, never a pass.
test('cd5: a document in neither shape is one finding, never a pass', () => {
  assert.equal(HC.bareCommands({}).length, 1, 'an empty document passed');
  assert.equal(HC.bareCommands({ coalface: { SessionStart: 'node' } }).length, 1, 'an event whose value is not a list passed');
});

// cd5 F2: every tracked hooks.json, in any folder and read as JSONC, names a script in each command. The real tree is the first leg.
test('cd5 F2: every tracked hooks.json (any folder, read as JSONC) names a script in each command, in either shape', () => {
  const { files, findings } = HC.checkTrackedHooks(REPO);
  assert.ok(files.includes('platform-configs/hooks.json'), 'platform-configs/hooks.json is not among the tracked hooks.json files read');
  assert.ok(files.length >= 5, `git listed ${files.length} hooks.json file(s): the check read too few to mean anything`);
  assert.deepEqual(findings, [], `bare interpreters with no script named:\n  ${findings.join('\n  ')}`);
});

// cd5 F2 red arm: the read is every tracked hooks.json, not three folders. A bare one planted in platform-configs/ and in a new folder is found.
test('cd5 F2 red arm: a bare hooks.json planted in platform-configs/ and in a new folder is found', () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-cd5-repo-')));
  try {
    const env = gitTestEnv(path.dirname(root));
    fs.mkdirSync(path.join(root, 'platform-configs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'platform-configs', 'hooks.json'), BARE_JSONC);
    fs.mkdirSync(path.join(root, 'newdir'), { recursive: true });
    fs.writeFileSync(path.join(root, 'newdir', 'hooks.json'), BARE_JSONC);
    assert.equal(spawnSync('git', ['init', '-q', root], { env, timeout: 30000 }).status, 0, 'git init failed in the fixture');
    assert.equal(spawnSync('git', ['-C', root, 'add', '-A'], { env, timeout: 60000 }).status, 0, 'git add failed in the fixture');
    const { files, findings } = HC.checkTrackedHooks(root);
    assert.deepEqual([...files].sort(), ['newdir/hooks.json', 'platform-configs/hooks.json']);
    assert.equal(findings.length, 2, `both planted bare hooks must be found, got: ${JSON.stringify(findings)}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('cd4: the root hooks.json is the file the plugin dist ships, byte for byte', () => {
  const root = fs.readFileSync(path.join(REPO, 'hooks.json'));
  const dist = fs.readFileSync(path.join(PLUGIN, 'hooks.json'));
  assert.ok(root.equals(dist), 'plugin/hooks.json differs from the root hooks.json: the install would ship a different file');
});

// cd5 F3: each entry, started as Antigravity starts it, passes the leg: exit 0, empty stderr, the sanctioned stdout or silence, and for a
// PreInvocation entry the adapter's marker written in the sandbox. A non-PreInvocation entry is refused by name until its payload is written.
test('cd4 + cd5 F3: each entry of the Antigravity hooks.json starts as Antigravity starts it, with its state effect', () => {
  const doc = JSON.parse(fs.readFileSync(path.join(REPO, 'hooks.json'), 'utf8'));
  const entries = HC.antigravityEntries(doc);
  assert.ok(entries.length >= 1, 'the root hooks.json holds no Antigravity entry to start');
  for (const e of entries) {
    const sb = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-cd5-')));
    try {
      const problems = HC.spawnProblems(e, PLUGIN, sb);
      assert.deepEqual(problems, [], `${e.event} ${JSON.stringify(e.command)}`);
    } finally {
      fs.rmSync(sb, { recursive: true, force: true });
    }
  }
});

test('cd5 F3 red arm: a PreInvocation entry that writes no marker is refused, naming the missing state', () => {
  const sb = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-cd5-')));
  try {
    const problems = HC.spawnProblems({ event: 'PreInvocation', command: 'node -e "0"' }, PLUGIN, sb);
    assert.ok(problems.some((p) => /marker/.test(p)), `a silent entry with no marker passed: ${JSON.stringify(problems)}`);
  } finally {
    fs.rmSync(sb, { recursive: true, force: true });
  }
});

test('cd5 F3 red arm: a non-PreInvocation entry is refused by name, never given the PreInvocation payload', () => {
  const sb = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-cd5-')));
  try {
    assert.throws(() => HC.spawnProblems({ event: 'Stop', command: 'node hooks/ag-conductor.js Stop' }, PLUGIN, sb), /Stop/);
  } finally {
    fs.rmSync(sb, { recursive: true, force: true });
  }
});
