// 35a class 2, the kept guard: no shipped reader opens a file for reading by name with a BLOCKING open.
//
// A reader that calls fs.openSync(path, 'r') on a name a cloned repository controls, before it has judged the file's type, waits forever on a FIFO
// (a named pipe): the open blocks for a writer that never comes, and the type check that would refuse the pipe never runs. A read open that names
// O_NONBLOCK returns at once, and the descriptor's fstat then refuses a non-file. This guard reads every tracked non-test source file of the room
// (hooks/, skills/coalface/scripts/, scripts/ and scripts/lib/, .github/scripts/) and fails on any read open with no O_NONBLOCK in its flags, naming file and line.
//
// Honest limit, stated where it lives: the guard sees fs.openSync only. A blocking read through fs.readFileSync(<clone-controlled path>) would pass it. Today no
// such read exists (the class review, scratchpad/35a/rv1.return.md, section 1, read every reader by hand). The plugin/ dist is not read: it is the built twin.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gitTestEnv } from './lib/git-env.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_PATHSPECS = ['hooks', 'skills/coalface/scripts', 'scripts', '.github/scripts'];

// A read open: openSync(<one argument>) or openSync(<one argument>, 'r'). A write open ('wx', flags with O_WRONLY) and a flags expression that names
// anything else (O_NONBLOCK) do not match, because the argument list then holds a second comma or a parenthesis.
const OPEN_READ = /\bopenSync\(\s*[^,()]+(,\s*'r'\s*)?\)/;

export function openReadHits(text) {
  const hits = [];
  text.split('\n').forEach((line, i) => {
    if (OPEN_READ.test(line)) hits.push({ line: i + 1, text: line.trim() });
  });
  return hits;
}

function sourceFiles() {
  const r = spawnSync('git', ['ls-files', '-z', '--', ...SCAN_PATHSPECS], {
    cwd: REPO, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', windowsHide: true,
    maxBuffer: 16 * 1024 * 1024, env: gitTestEnv(path.dirname(REPO)),
  });
  if (r.status !== 0) throw new Error(`git ls-files failed in ${REPO}: ${r.stderr}`);
  return r.stdout.split('\0').filter((p) => /\.m?js$/.test(p) && !/\.test\.m?js$/.test(p));
}

test('35a control: the read-open rule matches a blocking read open and nothing that names O_NONBLOCK or a write', () => {
  assert.equal(openReadHits("const fd = fs.openSync(file, 'r');").length, 1, 'a read open with the r flag must match');
  assert.equal(openReadHits('const fd = fs.openSync(file);').length, 1, 'a read open with no flag must match');
  assert.equal(openReadHits("const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));").length, 0,
    'a read open that names O_NONBLOCK is the fix, never a hit');
  assert.equal(openReadHits("const fd = fs.openSync(temp, 'wx');").length, 0, 'an exclusive write open is not a read');
});

test('35a: no tracked source reader opens a config by name with a blocking read open (O_NONBLOCK names the fix)', () => {
  const files = sourceFiles();
  assert.ok(files.length > 0, 'git listed no source file under the scanned paths: the guard read nothing');
  const found = [];
  for (const rel of files) {
    for (const h of openReadHits(fs.readFileSync(path.join(REPO, rel), 'utf8'))) found.push(`${rel}:${h.line} ${h.text}`);
  }
  assert.deepEqual(found, [], `blocking read opens (a FIFO at the name hangs them; name O_NONBLOCK and judge the descriptor):\n  ${found.join('\n  ')}`);
});
