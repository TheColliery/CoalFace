// decideMerge (45c2 wave 1): one test per condition of AGENTS.md §GitHub CARVE-OUT (2), each changing ONLY its own field from a
// baseline where every condition holds. Pure: no fs, no network, no clock (`now` is passed in).
import test from 'node:test';
import assert from 'node:assert/strict';
import { decideMerge } from './skill-evaluator-pin.mjs';

const DAY = 86400000;
const NOW = Date.parse('2026-12-10T00:00:00Z');
const HEAD = 'skill-evaluator-pin/v1.4.0';
const MARKER = 'skill-evaluator-pin-mover: v1.4.0';

// Every condition holds here. The evaluation's conclusion is `failure` on purpose: skill-checks is judged by its rows, not its conclusion.
function base() {
  return {
    now: NOW,
    cooldownDays: 7,
    oldVersion: '1.2.1',
    newVersion: '1.4.0',
    release: { draft: false, prerelease: false, published_at: '2026-12-01T00:00:00Z' },
    bundleOk: true,
    requiredChecks: ['gate', 'verify'],
    checks: [
      { name: 'gate', status: 'completed', conclusion: 'success' },
      { name: 'verify', status: 'completed', conclusion: 'success' },
    ],
    evaluation: { status: 'completed', conclusion: 'failure', oldRows: ['RA1|SKILL.md:12'], newRows: ['RA1|SKILL.md:12'] },
    pr: { headRef: HEAD, author: 'mover-bot', body: `${MARKER}\n`, files: ['.github/workflows/skill-checks.yml'] },
    expected: { headRef: HEAD, author: 'mover-bot', marker: MARKER },
  };
}

test('the baseline, where every condition holds, merges with no reason', () => {
  assert.deepEqual(decideMerge(base()), { merge: true, reasons: [] });
});

// [name, mutate(input), the reason that must name the failed condition]
const CONDITIONS = [
  ['a release under the cooldown refuses', (b) => { b.release.published_at = new Date(NOW - 2 * DAY).toISOString(); }, /cooldown/],
  ['a cooldown that is not a non-negative integer refuses', (b) => { b.cooldownDays = '7'; }, /cooldown/],
  ['a published_at that is not a date refuses', (b) => { b.release.published_at = 'not-a-date'; }, /published_at/],
  ['a draft release refuses', (b) => { b.release.draft = true; }, /draft/],
  ['a prerelease refuses', (b) => { b.release.prerelease = true; }, /prerelease/],
  ['a draft flag that is not literally false refuses', (b) => { b.release.draft = 'false'; }, /literally false/],
  ['a bundle that is not ok refuses', (b) => { b.bundleOk = 'true'; }, /bundle/],
  ['a MAJOR change refuses', (b) => { b.newVersion = '2.0.0'; }, /major/i],
  ['a version that is not X.Y.Z refuses', (b) => { b.newVersion = 'v1.4.0'; }, /X\.Y\.Z/],
  ['a required check missing from the checks refuses', (b) => { b.checks = [b.checks[0]]; }, /verify/],
  ['a required check whose conclusion is not success refuses', (b) => { b.checks[1].conclusion = 'failure'; }, /verify/],
  ['an empty requiredChecks refuses', (b) => { b.requiredChecks = []; }, /required/],
  ['a new row refuses', (b) => { b.evaluation.newRows = ['RA1|SKILL.md:12', 'RA2|SKILL.md:40']; }, /RA2/],
  ['a head branch other than the expected one refuses', (b) => { b.pr.headRef = 'skill-evaluator-pin/v1.3.0'; }, /headRef/],
  ['an author other than the expected one refuses', (b) => { b.pr.author = 'someone-else'; }, /author/],
  ['a body without the marker refuses', (b) => { b.pr.body = 'a pull request\n'; }, /marker/],
  ['a PR that touches a file besides the workflow refuses', (b) => { b.pr.files = ['.github/workflows/skill-checks.yml', 'README.md']; }, /files/],
];

for (const [name, mutate, reason] of CONDITIONS) {
  test(name, () => {
    const input = base();
    mutate(input);
    const r = decideMerge(input);
    assert.equal(r.merge, false, `merged though: ${name}`);
    assert.match(r.reasons.join('\n'), reason);
  });
}

// An evaluation that never finished, or whose rows cannot be read, fails closed. A failure conclusion with readable rows does not (baseline).
const EVALUATION_CASES = [
  ['an evaluation still in progress refuses', (b) => { b.evaluation.status = 'in_progress'; }, /evaluation/],
  ['an evaluation still queued refuses', (b) => { b.evaluation.status = 'queued'; }, /evaluation/],
  ['an evaluation cancelled refuses', (b) => { b.evaluation.conclusion = 'cancelled'; }, /evaluation/],
  ['an evaluation that timed out refuses', (b) => { b.evaluation.conclusion = 'timed_out'; }, /evaluation/],
  ['an evaluation skipped refuses', (b) => { b.evaluation.conclusion = 'skipped'; }, /evaluation/],
  ['an evaluation that needs action refuses', (b) => { b.evaluation.conclusion = 'action_required'; }, /evaluation/],
  ['an evaluation with no conclusion refuses', (b) => { b.evaluation.conclusion = null; }, /evaluation/],
  ['an evaluation with a conclusion outside success and failure refuses', (b) => { b.evaluation.conclusion = 'neutral'; }, /evaluation/],
  ['old rows that are not an array refuse', (b) => { b.evaluation.oldRows = 'RA1|SKILL.md:12'; }, /rows/],
  ['new rows that are not an array refuse', (b) => { b.evaluation.newRows = null; }, /rows/],
  ['an absent evaluation refuses', (b) => { delete b.evaluation; }, /evaluation/],
];

for (const [name, mutate, reason] of EVALUATION_CASES) {
  test(name, () => {
    const input = base();
    mutate(input);
    const r = decideMerge(input);
    assert.equal(r.merge, false, `merged though: ${name}`);
    assert.match(r.reasons.join('\n'), reason);
  });
}
