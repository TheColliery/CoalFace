// 31a: shipped text carries no HOUSE ID. A house ID (a round label, a card, a queue row, a board or sheet number, a CodeRabbit ticket, a
// finding code) means nothing to a stranger who reads the plugin, the skill or the hook from the claude.ai zip or the plugin cache. This file reads
// every tracked text file under plugin/, skills/coalface/ and hooks/ and fails on a house-ID pattern, naming file and line. The patterns are the label
// shapes this house uses; the controls below prove each one matches its own label shape and nothing ordinary, so a clean run means the scan read the
// text and found no label, not that it found nothing to read.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gitTestEnv } from './lib/git-env.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_PREFIXES = ['plugin', 'skills/coalface', 'hooks'];
const BINARY_PROBE_BYTES = 8000;

// One rule per label shape. Word boundaries keep a label inside a word, a URL segment or a version string out of the scan only where the shape cannot
// be a label; the controls below pin each rule's edges. Run-id shape (two digits and a letter run, as in a 29ny or a 14a) is the reviewer's seed.
const HOUSE_ID_RULES = [
  ['round label', /\bR\d{1,3}[a-z]?\b/],
  ['card', /\bBB-\d+\b/],
  ['series code', /\bCWK\d*-\d+\b/],
  ['umbrella row', /\bUMB\d*-\d+\b/],
  ['zone card', /\bCW-\d+\b/],
  ['finding code', /\bCF-[A-Z]+-\d+\b/],
  ['round tag', /\br\d{2}[a-z]?\b/],
  ['run id', /\b\d{2}[a-z]{1,2}\b/],
  ['board number', /\bboard #\d+/],
  ['owner sheet', /\bowner sheet\b/],
  ['CodeRabbit ticket', /\bt\d{3}\b/],
];

// A real non-ID token the rules above would hit, each with its one-line reason. Empty on 1792f66: the wider seed hit no non-ID token in any text file.
const ALLOW = [];

export function houseIdHits(text) {
  const hits = [];
  text.split('\n').forEach((line, i) => {
    for (const [kind, re] of HOUSE_ID_RULES) {
      const m = re.exec(line);
      if (m && !ALLOW.some((a) => a.token === m[0])) hits.push({ line: i + 1, kind, token: m[0] });
    }
  });
  return hits;
}

function trackedFiles() {
  const r = spawnSync('git', ['ls-files', '-z', '--', ...SCAN_PREFIXES], {
    cwd: REPO, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', windowsHide: true,
    maxBuffer: 16 * 1024 * 1024, env: gitTestEnv(path.dirname(REPO)),
  });
  if (r.status !== 0) throw new Error(`git ls-files failed in ${REPO}: ${r.stderr}`);
  return r.stdout.split('\0').filter((p) => p.length > 0);
}

// A binary file (a PNG icon) has no text to scan; git's own heuristic is a NUL byte in the first block.
function isBinary(buf) {
  return buf.subarray(0, BINARY_PROBE_BYTES).includes(0);
}

test('31a controls: each house-ID rule matches its own label shape and nothing ordinary', () => {
  const must = [
    ['round label', 'R18'], ['round label', 'R2'], ['card', 'BB-11'], ['series code', 'CWK2-025'], ['umbrella row', 'UMB4-116'],
    ['umbrella row', 'UMB-133'], ['zone card', 'CW-108'], ['finding code', 'CF-ID-1'], ['round tag', 'r29'], ['run id', '29ny'],
    ['run id', '14a'], ['board number', 'board #89'], ['owner sheet', 'owner sheet'], ['CodeRabbit ticket', 't418'],
  ];
  for (const [kind, token] of must) {
    const hits = houseIdHits(`plain words ${token} plain words`);
    assert.ok(hits.some((h) => h.kind === kind), `the ${kind} rule does not match ${token}`);
  }
  const ordinary = [
    'version 0.15.19 and bandwidth 30 and node 26',
    'the R&D budget and the BREATHE gate and SR18 and PR12',
    'a date 2026-12-01 and a range 3-5 rounds and an id x12-345',
    'see https://example.com/v0.15.19/release.md and the four-digit token t4180',
  ];
  for (const line of ordinary) {
    const hits = houseIdHits(line);
    assert.deepEqual(hits.map((h) => h.token), [], `an ordinary line was read as a house ID: ${line}`);
  }
});

test('31a: no tracked text file under plugin/, skills/coalface/ or hooks/ carries a house ID', () => {
  const files = trackedFiles();
  assert.ok(files.length > 0, 'git listed no tracked file under the scanned prefixes: the scan read nothing');
  const found = [];
  let scanned = 0;
  for (const rel of files) {
    const buf = fs.readFileSync(path.join(REPO, rel));
    if (isBinary(buf)) continue;
    scanned++;
    for (const h of houseIdHits(buf.toString('utf8'))) found.push(`${rel}:${h.line} ${h.kind} "${h.token}"`);
  }
  assert.ok(scanned > 0, 'every tracked file was binary: the scan read no text');
  assert.deepEqual(found, [], `house IDs in shipped text:\n  ${found.join('\n  ')}`);
});
