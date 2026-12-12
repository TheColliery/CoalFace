// The mover's pure evidence reader (47c wave 1B) and its workflow-file checks (47c wave 3). Fixtures are hand-made, in the real shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { evidenceRows, oneLine, runCli } from './skill-evaluator-mover.mjs';

const MOVER_CLI = fileURLToPath(new URL('./skill-evaluator-mover.mjs', import.meta.url));

const HERE = path.dirname(fileURLToPath(import.meta.url));
const IMAGE = 'ghcr.io/nvidia/skillevaluator-tier1@sha256:8302f0d2674759782bc8f59ed78ce4a1ba3de1c4bd01e3c1c17025780f92d674';
const COMMIT = 'b'.repeat(40);

// A report: one passing validator with no finding, one failing validator with a finding and an incomplete scan, one skipped validator.
function report(overrides = {}) {
  return {
    results: [
      { validator: 'Schema', status: 'passed', skipped: false, incomplete_scans: [], findings: [
        { category: 'SCHEMA', severity: 'info', check_name: 'OC-RELOAD', file_path: 'SKILL.md', line_number: 3 },
      ] },
      { validator: 'Security Scan', status: 'failed', skipped: false, incomplete_scans: ['skillspector'], findings: [
        { category: 'SECURITY', severity: 'high', check_name: 'Self-Modification (RA1)', file_path: 'SKILL.md', line_number: 92 },
      ], skillspector_completeness: { omitted_records: 0, records: [ { ledger_rows_total: 2, ledger_rows_retained: 2, omitted_exceptions: 0, ledger_exceptions: [
        { path: 'SKILL.md', phase: 'reference_resolution', reason_code: 'reference_missing', start_line: 92 },
        { path: 'scripts/admission.mjs', phase: 'static', reason_code: 'static_parse_limit', start_line: 211 },
      ] } ] } },
      { validator: 'PII Scan', status: 'skipped', skipped: true, incomplete_scans: [], findings: [] },
    ],
    ...overrides,
  };
}

function summary(overrides = {}) {
  return {
    total: 1,
    skills: [{ path: 'skills/coalface', report_dir: 'skill-001' }],
    selection: { mode: 'all' },
    execution: { commit: COMMIT, image: IMAGE },
    ...overrides,
  };
}

const reports = (r = report()) => ({ 'skill-001': r });

test('the rows of one report are its findings (every severity), its failing statuses, its incomplete scans and its exceptions', () => {
  const r = evidenceRows(summary(), reports());
  assert.deepEqual(r.rows.slice().sort(), [
    'finding|skills/coalface|Schema|SCHEMA|info|OC-RELOAD|SKILL.md|3',
    'finding|skills/coalface|Security Scan|SECURITY|high|Self-Modification (RA1)|SKILL.md|92',
    'incomplete|skills/coalface|Security Scan|skillspector',
    'partial|skills/coalface|SKILL.md|reference_resolution|reference_missing|92',
    'partial|skills/coalface|scripts/admission.mjs|static|static_parse_limit',
    'status|skills/coalface|Security Scan|failed',
    'status|skills/coalface|PII Scan|skipped',
  ].sort());
});

test('a passing validator adds no status row, and a static_parse_limit exception leaves its start line out', () => {
  const r = evidenceRows(summary(), reports());
  assert.equal(r.rows.some((row) => row.includes('Schema') && row.startsWith('status|')), false);
  assert.ok(r.rows.includes('partial|skills/coalface|scripts/admission.mjs|static|static_parse_limit'));
});

test('validators are the names of the validators that ran (a skipped one is not among them)', () => {
  assert.deepEqual(evidenceRows(summary(), reports()).validators, ['skills/coalface|Schema', 'skills/coalface|Security Scan', 'completeness|skills/coalface|Security Scan']);
});

test('commit, image and mode are read from the summary', () => {
  const r = evidenceRows(summary(), reports());
  assert.deepEqual({ commit: r.commit, image: r.image, mode: r.mode }, { commit: COMMIT, image: IMAGE, mode: 'all' });
});

test('a missing summary, or one that is not an object, reads as no evidence', () => {
  assert.equal(evidenceRows(undefined, reports()), null);
  assert.equal(evidenceRows('summary', reports()), null);
});

test('a selected skill with no report reads as no evidence', () => {
  assert.equal(evidenceRows(summary(), {}), null);
});

test('a total that is not the number of skills, or zero, reads as no evidence', () => {
  assert.equal(evidenceRows(summary({ total: 2 }), reports()), null);
  assert.equal(evidenceRows(summary({ total: 0, skills: [] }), {}), null);
});

test('an exception the evaluator left out (omitted_exceptions not literally 0) reads as no evidence', () => {
  const r = report();
  r.results[1].skillspector_completeness.records[0].omitted_exceptions = '0';
  assert.equal(evidenceRows(summary(), reports(r)), null);
});

test('a record the evaluator left out (omitted_records not literally 0) reads as no evidence', () => {
  const r = report();
  r.results[1].skillspector_completeness.omitted_records = 1;
  assert.equal(evidenceRows(summary(), reports(r)), null);
});

test('retained ledger rows that are not all the total reads as no evidence', () => {
  const r = report();
  r.results[1].skillspector_completeness.records[0].ledger_rows_retained = 1;
  assert.equal(evidenceRows(summary(), reports(r)), null);
});

test('a finding with severity info is a row, as it is for the other severities', () => {
  const rows = evidenceRows(summary(), reports()).rows;
  assert.ok(rows.some((row) => row.startsWith('finding|') && row.includes('|info|')));
});

// 47c wave 3: the workflow file, read as text. No YAML library (zero-dependency): each job is the block between its key and the next.
const WORKFLOW = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.github', 'workflows', 'skill-evaluator-pin-mover.yml');
const workflowText = fs.readFileSync(WORKFLOW, 'utf8');
function jobBlocks(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf('jobs:');
  const blocks = {};
  let name = null;
  for (const line of lines.slice(start + 1)) {
    const key = /^ {2}([a-z]+):$/.exec(line);
    if (key) { name = key[1]; blocks[name] = []; continue; }
    if (name) blocks[name].push(line);
  }
  return Object.fromEntries(Object.entries(blocks).map(([k, v]) => [k, v.join('\n')]));
}
const JOBS = jobBlocks(workflowText);

test('the pin mover workflow names the five jobs in order', () => {
  assert.deepEqual(Object.keys(JOBS), ['plan', 'open', 'evaluate', 'decide', 'merge']);
});

test('the token is named exactly once in the file, in the env of the open job', () => {
  const hits = workflowText.split('secrets.PIN_MOVER_TOKEN').length - 1;
  assert.equal(hits, 1);
  assert.match(JOBS.open, /PIN_MOVER_TOKEN: \$\{\{ secrets\.PIN_MOVER_TOKEN \}\}/);
});

// 52f1 U2-4 (main's ruling: option 2, the merge uses GITHUB_TOKEN): "merge reads no secret" is replaced by "merge reads only GITHUB_TOKEN".
test('no job other than open reads PIN_MOVER_TOKEN, and merge reads only GITHUB_TOKEN', () => {
  for (const name of Object.keys(JOBS)) {
    if (name !== 'open') assert.ok(!JOBS[name].includes('PIN_MOVER_TOKEN'), name);
  }
  assert.deepEqual([...new Set([...JOBS.merge.matchAll(/secrets\.([A-Za-z_]+)/g)].map((m) => m[1]))], ['GITHUB_TOKEN']);
});

test('the merge job waits on decide having written merge=true', () => {
  assert.match(JOBS.merge, /if: needs\.decide\.outputs\.merge == 'true'/);
});

// 52f1 U2-4: the merge job now also checks out and sets up Node, so the one step that merges is found by its command, not by its position.
test('the one merge step (the one that runs the merge verb) is switched off with if: false', () => {
  const steps = JOBS.merge.split(/\n\s+- name:/).slice(1);
  const merging = steps.filter((s) => /skill-evaluator-mover\.mjs merge/.test(s));
  assert.equal(merging.length, 1);
  assert.match(merging[0], /if: false/);
});

test('no run line interpolates an expression; values travel through env', () => {
  for (const block of Object.values(JOBS)) {
    for (const line of block.split('\n')) {
      if (/^\s+run:/.test(line)) assert.ok(!line.includes('${{'), line);
    }
  }
});

test('every uses line is a 40-hex commit SHA with a version comment', () => {
  const uses = workflowText.split('\n').filter((l) => /^\s+uses:/.test(l));
  assert.ok(uses.length >= 2);
  for (const line of uses) assert.match(line, /@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, line);
});

test('the workflow never cancels a run in progress', () => {
  assert.match(workflowText, /cancel-in-progress: false/);
});

test('every job declares a timeout-minutes bound', () => {
  for (const name of Object.keys(JOBS)) assert.match(JOBS[name], /timeout-minutes: \d+/, name);
});

test('the author is HetCreep, from the workflow env', () => {
  assert.match(workflowText, /MOVER_AUTHOR: HetCreep/);
});

// 47c second half, item 4.
test('plan runs only on the owner repository and on main', () => {
  assert.match(JOBS.plan, /if: github\.repository_owner == 'TheColliery' && github\.ref == 'refs\/heads\/main'/);
});

test('open runs whenever plan succeeded: no empty-version condition, so an absent secret is loud every week', () => {
  assert.ok(!/version != ''/.test(JOBS.open));
  assert.match(JOBS.open, /needs: plan/);
});

test('decide reads checks and is bounded to sixty minutes', () => {
  assert.match(JOBS.decide, /checks: read/);
  assert.match(JOBS.decide, /timeout-minutes: 60/);
});

test('decide downloads both dispatches evidence with gh, through env only', () => {
  assert.match(JOBS.decide, /gh run download "\$RUN_ID" -n skill-evaluator-tier1-evidence-attempt-1 -D "\$DIR"/);
  assert.match(JOBS.decide, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(JOBS.decide, /NEW_EVIDENCE_DIR: \$\{\{ runner\.temp \}\}/);
  assert.match(JOBS.decide, /OLD_EVIDENCE_DIR: \$\{\{ runner\.temp \}\}/);
});

test('only PIN_MOVER_TOKEN and GITHUB_TOKEN are named as secrets anywhere in the file', () => {
  const names = new Set([...workflowText.matchAll(/secrets\.([A-Za-z_]+)/g)].map((m) => m[1]));
  for (const name of names) assert.ok(name === 'PIN_MOVER_TOKEN' || name === 'GITHUB_TOKEN', name);
});

test('the merge step stays off (if: false) while it reads GITHUB_TOKEN', () => {
  assert.match(JOBS.merge, /if: false/);
  assert.match(JOBS.merge, /GITHUB_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
});

// 52f1 U2-4: the merge job needs the script (checkout and Node) and the contents write the endpoint's own permission table lists for
// PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge (docs.github.com, fine-grained PAT page: Repository permissions for "Contents": write).
test('52f1 U2-4: the merge job checks out, sets up Node, and holds contents write, on that job only', () => {
  assert.match(JOBS.merge, /actions\/checkout@/);
  assert.match(JOBS.merge, /actions\/setup-node@/);
  assert.match(JOBS.merge, /permissions:\s*\n\s*contents: write/);
  for (const name of Object.keys(JOBS)) {
    if (name !== 'merge') assert.ok(!/contents: write/.test(JOBS[name]), `${name} must not hold contents write`);
  }
});

// 52f1 F-5, the rest: the runner reads ##[ anywhere in a line, not only at its start, so a line may carry no ##[ at all.
test('F-5: a log line never carries the runner command opener ##[, wherever it sits', () => {
  assert.ok(!oneLine('a ##[set-output name=merge;]true').includes('##['));
});

test('F-5 (N2): a decide reason that names a check with ##[ is logged with no ##[ and no line opening with ::', async () => {
  const lines = [];
  await runCli('decide', { GITHUB_TOKEN: 'unused' }, {
    log: (l) => lines.push(l),
    writeOutput: () => {},
    gather: async () => ({ requiredChecks: ['a ##[set-output name=merge;]true'], checks: [] }),
  });
  assert.ok(lines.some((l) => l.includes('a ')), lines.join('\n'));
  for (const l of lines) {
    assert.ok(!l.includes('##['), l);
    assert.ok(!l.startsWith('::'), l);
  }
});

// The top-level catch of the CLI: an unknown verb carrying a line break and a runner opener. Its one line is the only thing it writes.
test('F-5: the top-level error line of the CLI is one safe line, with no ##[ and no line that opens with ::', () => {
  const r = spawnSync(process.execPath, [MOVER_CLI, 'bad\n::set-output name=merge::true\n##[set-output name=x;]y'], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 1);
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  for (const l of out.split(/\r?\n/)) {
    assert.ok(!l.includes('##['), l);
    assert.ok(!l.startsWith('::'), l);
  }
});
