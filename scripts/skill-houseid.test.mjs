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

// The review-code shape (a bare F2, M1, L1 in a comment) is a house label only in CODE: the skill's own SKILL.md and references define their ledgers
// (F1 to F15, P1 to P29, O1 to O7, G1), so those are not house IDs there. The scope is the hooks and the skill's scripts, source and dist.
const CODE_SCOPE = /^(plugin\/)?(hooks|skills\/coalface\/scripts)\//;

// One rule per label shape. Word boundaries keep a label inside a word, a URL segment or a version string out of the scan only where the shape cannot
// be a label; the controls below pin each rule's edges. A rule may carry a third element, a scope the file path must match.
const HOUSE_ID_RULES = [
  ['round label', /\bR\d{1,3}[a-z]?\b/],
  ['card', /\bBB-\d+\b/],
  ['series code', /\bCWK\d*-\d+\b/],
  ['umbrella row', /\bUMB\d*-\d+\b/],
  ['zone card', /\bCW-\d+\b/],
  ['finding code', /\bCF-[A-Z]+-\d+\b/],
  ['round tag', /\br\d{1,3}[a-z]?\b/],
  ['run id', /\b\d{2}[a-z]{1,2}\b/],
  // A board or campaign number ("Board #89", "campaign #39") is the house's own numbering, whichever word it sits beside.
  ['board number', /\b(board|campaign) #\d+/i],
  ['owner sheet', /\bowner sheet\b/],
  ['CodeRabbit ticket', /\bt\d{3}\b/],
  ['sheet code', /\b[A-Z]{2,3}-\d+\b/],
  ['review code', /\b[FMNHL]\d\b/, CODE_SCOPE],
  // A chief round ("c224") and a room ticket ("R-002"). Each is a shape the house's own queues use; both were probed on the tree before they were added.
  ['chief round', /\bc\d{3}\b/],
  ['room ticket', /\bR-\d{3}\b/],
];

// A real non-ID token the rules above would hit, each with its one-line reason. Matched by the whole token, so an allowed token never hides a second
// hit on the same line (the scan takes every match, not the first).
const ALLOW = [
  { token: 'UTF-8', reason: 'the character encoding name' },
  { token: 'SHA-256', reason: 'the hash algorithm name' },
  { token: 'CWE-117', reason: 'the CWE weakness identifier for log injection' },
  { token: 'ISO-8601', reason: 'the date and time standard name' },
];

function isAllowed(token) {
  return ALLOW.some((a) => a.token === token);
}

// Every match of every rule on every line. `rel` is the file's path from the repository root, used only by a rule's scope.
export function houseIdHits(text, rel = '') {
  const hits = [];
  text.split('\n').forEach((line, i) => {
    for (const [kind, re, scope] of HOUSE_ID_RULES) {
      if (scope && !scope.test(rel)) continue;
      const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
      for (const m of line.matchAll(new RegExp(re.source, flags))) {
        if (!isAllowed(m[0])) hits.push({ line: i + 1, kind, token: m[0] });
      }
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
    ['umbrella row', 'UMB-133'], ['zone card', 'CW-108'], ['finding code', 'CF-ID-1'], ['round tag', 'r29'], ['round tag', 'r5'],
    ['run id', '29ny'], ['run id', '14a'], ['board number', 'board #89'], ['board number', 'Board #89'], ['owner sheet', 'owner sheet'],
    ['CodeRabbit ticket', 't418'], ['sheet code', 'AL-2'], ['sheet code', 'AR-45'], ['sheet code', 'AW-23'], ['sheet code', 'TG-029'],
    ['sheet code', 'ARK-047'], ['board number', 'campaign #39'], ['board number', 'campaign #69'], ['chief round', 'c224'],
    ['room ticket', 'R-002'],
  ];
  for (const [kind, token] of must) {
    const hits = houseIdHits(`plain words ${token} plain words`, 'hooks/x.js');
    assert.ok(hits.some((h) => h.kind === kind), `the ${kind} rule does not match ${token}`);
  }
  const ordinary = [
    'version 0.15.19 and bandwidth 30 and node 26',
    'the R&D budget and the BREATHE gate and SR18 and PR12',
    'a date 2026-12-01 and a range 3-5 rounds and an id x12-345',
    'see https://example.com/v0.15.19/release.md and the four-digit token t4180',
    'encode as UTF-8, hash with SHA-256, cite CWE-117 and the ISO-8601 date',
    'a value c999y, a code R-1234, a run of R-00, and the word campaign with no number',
  ];
  for (const line of ordinary) {
    const hits = houseIdHits(line, 'hooks/x.js');
    assert.deepEqual(hits.map((h) => h.token), [], `an ordinary line was read as a house ID: ${line}`);
  }
});

test('31a controls: the review-code rule fires in hooks and skill scripts and nowhere else, and an allowed token never hides a second hit', () => {
  assert.deepEqual(houseIdHits('a note F2 here', 'hooks/coalface-conductor.js').map((h) => h.token), ['F2']);
  assert.deepEqual(houseIdHits('a note M1 here', 'plugin/skills/coalface/scripts/admission.mjs').map((h) => h.token), ['M1']);
  assert.deepEqual(houseIdHits('a ledger F2 here', 'skills/coalface/SKILL.md'), [], 'the skill ledger in SKILL.md is not a house ID');
  assert.deepEqual(houseIdHits('a ledger P12 here', 'skills/coalface/references/workflow-engine.md'), [], 'a reference ledger is not counted');
  const both = houseIdHits('encoded as UTF-8 beside AL-2', 'hooks/x.js').map((h) => h.token);
  assert.deepEqual(both, ['AL-2'], 'the allowed UTF-8 must not hide AL-2 on the same line');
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
    for (const h of houseIdHits(buf.toString('utf8'), rel)) found.push(`${rel}:${h.line} ${h.kind} "${h.token}"`);
  }
  assert.ok(scanned > 0, 'every tracked file was binary: the scan read no text');
  assert.deepEqual(found, [], `house IDs in shipped text:\n  ${found.join('\n  ')}`);
});
