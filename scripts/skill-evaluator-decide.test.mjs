// decideMerge (47c contract): one test per condition of AGENTS.md §GitHub CARVE-OUT (2). Each test changes ONLY its own condition
// from a baseline where every condition holds, and asserts merge false with exactly one reason naming it. Pure: no fs, network or clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decideMerge } from './skill-evaluator-pin.mjs';

const DAY = 86400000;
const NOW = Date.parse('2026-12-10T00:00:00Z');
const REPO = 'TheColliery/CoalFace';
const HEAD_REF = 'skill-evaluator-pin/v1.4.0';
const MARKER = 'skill-evaluator-pin-mover: v1.4.0';
const WF = '.github/workflows/skill-checks.yml';
const OLD = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const OLD_IMG = 'ghcr.io/nvidia/skillevaluator-tier1@sha256:459f7ab610d3c8a5afff5a3a602ae432fb5644e65a7e3c9a9ca9f89cff723399';
const NEW_IMG = 'ghcr.io/nvidia/skillevaluator-tier1@sha256:8302f0d2674759782bc8f59ed78ce4a1ba3de1c4bd01e3c1c17025780f92d674';
const ROW = 'finding|coalface|QUALITY|QUALITY|info|check|SKILL.md|1';
const SHAPE = 'shape|skills/coalface|QUALITY|completeness,findings,incomplete_scans,legacy,results';

// One check run at the head, every condition holding. `over` changes fields for one test.
const run = (name, over = {}) => ({
  name, status: 'completed', conclusion: 'success', headSha: HEAD, event: 'pull_request',
  runStatus: 'completed', runConclusion: 'success', runHeadSha: HEAD, ...over,
});

function base() {
  return {
    now: NOW,
    cooldownDays: 7,
    oldVersion: '1.2.1',
    newVersion: '1.4.0',
    release: { draft: false, prerelease: false, published_at: '2026-12-01T00:00:00Z' },
    bundleOk: true,
    requiredChecks: ['gate', 'verify'],
    checks: [run('gate'), run('verify')],
    evaluation: {
      old: { status: 'completed', conclusion: 'failure', commit: OLD, image: OLD_IMG, mode: 'all', rows: [ROW], validators: ['Schema', 'QUALITY'], shapes: [SHAPE] },
      new: { status: 'completed', conclusion: 'failure', commit: HEAD, image: NEW_IMG, mode: 'all', rows: [ROW], validators: ['Schema', 'QUALITY'], shapes: [SHAPE] },
    },
    pr: { state: 'open', headRef: HEAD_REF, headSha: HEAD, headRepo: REPO, parents: [OLD], baseRef: 'main', author: 'HetCreep', body: `${MARKER}\n`, files: [WF] },
    expected: { headRef: HEAD_REF, repo: REPO, author: 'HetCreep', marker: MARKER, oldImage: OLD_IMG, newImage: NEW_IMG },
  };
}

test('the baseline, where every condition holds, merges with no reason', () => {
  assert.deepEqual(decideMerge(base()), { merge: true, reasons: [] });
});

// [name, mutate(input), the reason that must name the failed condition]
const CONDITIONS = [
  ['a release under the cooldown refuses', (b) => { b.release.published_at = '2026-12-08T00:00:00Z'; }, /cooldown/],
  ['a cooldown that is not a non-negative integer refuses', (b) => { b.cooldownDays = '7'; }, /cooldown/],
  ['a published_at that is not a date refuses', (b) => { b.release.published_at = 'not-a-date'; }, /published_at/],
  ['a draft release refuses', (b) => { b.release.draft = true; }, /draft/],
  ['a prerelease refuses', (b) => { b.release.prerelease = true; }, /prerelease/],
  ['a draft flag that is not literally false refuses', (b) => { b.release.draft = 'false'; }, /literally false/],
  ['a bundle that is not ok refuses', (b) => { b.bundleOk = 'true'; }, /bundle/],
  ['a MAJOR change refuses', (b) => { b.newVersion = '2.0.0'; }, /major/i],
  ['a version that is not X.Y.Z refuses', (b) => { b.newVersion = 'v1.4.0'; }, /X\.Y\.Z/],
  ['a required check with no run at the head refuses', (b) => { b.checks = [run('gate')]; }, /verify/],
  ['a required run whose conclusion is not success refuses', (b) => { b.checks[1] = run('verify', { conclusion: 'failure', runConclusion: 'failure' }); }, /verify/],
  ['an empty requiredChecks refuses', (b) => { b.requiredChecks = []; }, /required/],
  ['a new row refuses', (b) => { b.evaluation.new.rows = [ROW, 'finding|coalface|SECURITY|SECURITY|high|RA1|SKILL.md|92']; }, /new row/],
  ['a head branch other than the expected one refuses', (b) => { b.pr.headRef = 'skill-evaluator-pin/v1.3.0'; }, /headRef/],
  ['an author other than the expected one refuses', (b) => { b.pr.author = 'someone-else'; }, /author/],
  ['a body without the marker refuses', (b) => { b.pr.body = 'a pull request\n'; }, /marker/],
  ['a PR that touches a file besides the workflow refuses', (b) => { b.pr.files = [WF, 'README.md']; }, /files/],
  // 47c: a required check's run is judged on its event, its run state, and the commit it ran on.
  ['a required run from workflow_dispatch refuses', (b) => { b.checks[1] = run('verify', { event: 'workflow_dispatch' }); }, /verify/],
  ['a required run from schedule refuses', (b) => { b.checks[1] = run('verify', { event: 'schedule' }); }, /verify/],
  ['a required run with no event refuses', (b) => { delete b.checks[1].event; b.checks[1].event = undefined; }, /verify/],
  ['a required run still waiting refuses', (b) => { b.checks[1] = run('verify', { runStatus: 'waiting' }); }, /verify/],
  ['a required run held for approval (action_required) refuses', (b) => { b.checks[1] = run('verify', { runConclusion: 'action_required' }); }, /verify/],
  ['a required check on another commit refuses', (b) => { b.checks[1] = run('verify', { headSha: OLD }); }, /verify/],
  ['a required run on another commit refuses', (b) => { b.checks[1] = run('verify', { runHeadSha: OLD }); }, /verify/],
  ['two runs of one required name, the second failing, refuse', (b) => { b.checks.push(run('verify', { conclusion: 'failure', runConclusion: 'failure' })); }, /verify/],
  ['a row raised twice where the replaced pin raised it once refuses', (b) => { b.evaluation.new.rows = [ROW, ROW]; }, /new row/],
  ['a validator the replaced pin ran and the new one lacks refuses', (b) => { b.evaluation.new.validators = ['Schema']; }, /QUALITY/],
  ['a PR head whose commit is not one commit on the replaced pin refuses', (b) => { b.pr.parents = [OLD, HEAD]; }, /parent/],
  ['a PR head whose parent is not the replaced pin refuses', (b) => { b.pr.parents = ['c'.repeat(40)]; }, /parent/],
  ['a new evaluation on another commit than the PR head refuses', (b) => { b.evaluation.new.commit = OLD; }, /PR head/],
  ['an old evaluation that ran another image refuses', (b) => { b.evaluation.old.image = 'x'; }, /old evaluation/],
  ['a new evaluation that ran another image refuses', (b) => { b.evaluation.new.image = 'x'; }, /new evaluation/],
  ['an evaluation in a mode other than all refuses', (b) => { b.evaluation.new.mode = 'changed'; }, /mode/],
  ['a head SHA that is not 40 hex refuses', (b) => {
    const bad = 'g'.repeat(40);
    b.pr.headSha = bad;
    b.checks = b.checks.map((c) => ({ ...c, headSha: bad, runHeadSha: bad }));
    b.evaluation.new.commit = bad;
  }, /40 hex/],
  ['a head repository other than the expected one refuses', (b) => { b.pr.headRepo = 'someone/CoalFace'; }, /head repository/],
  ['a base other than main refuses', (b) => { b.pr.baseRef = 'release'; }, /base/],
  ['an absent evaluation refuses', (b) => { delete b.evaluation; }, /evaluation/],
];

for (const [name, mutate, reason] of CONDITIONS) {
  test(name, () => {
    const input = base();
    mutate(input);
    const r = decideMerge(input);
    assert.equal(r.merge, false, `merged though: ${name}`);
    assert.equal(r.reasons.length, 1, `expected one reason, got ${JSON.stringify(r.reasons)}`);
    assert.match(r.reasons[0], reason);
  });
}

// An evaluation that never finished, or whose rows cannot be read, fails closed on EACH side. A failure conclusion with readable rows
// does not, by itself (the baseline).
for (const side of ['old', 'new']) {
  for (const status of ['in_progress', 'queued']) {
    test(`the ${side} evaluation still ${status} refuses`, () => {
      const b = base();
      b.evaluation[side].status = status;
      const r = decideMerge(b);
      assert.equal(r.merge, false);
      assert.equal(r.reasons.length, 1, JSON.stringify(r.reasons));
      assert.match(r.reasons[0], /evaluation/);
    });
  }
  for (const conclusion of ['cancelled', 'timed_out', 'skipped', 'action_required', null, 'neutral']) {
    test(`the ${side} evaluation with conclusion ${conclusion} refuses`, () => {
      const b = base();
      b.evaluation[side].conclusion = conclusion;
      const r = decideMerge(b);
      assert.equal(r.merge, false);
      assert.equal(r.reasons.length, 1, JSON.stringify(r.reasons));
      assert.match(r.reasons[0], /evaluation/);
    });
  }
  test(`the ${side} evaluation rows that are not an array refuse`, () => {
    const b = base();
    b.evaluation[side].rows = 'finding|x';
    const r = decideMerge(b);
    assert.equal(r.merge, false);
    assert.equal(r.reasons.length, 1, JSON.stringify(r.reasons));
    assert.match(r.reasons[0], /rows/);
  });
}

// Malformed input never throws: a refusal with a reason, whatever its shape.
test('input that is missing or the wrong type refuses and never throws', () => {
  for (const input of [undefined, null, 5, {}, { checks: 5, pr: null, evaluation: 'x', release: 'r', requiredChecks: 'v' }]) {
    const r = decideMerge(input);
    assert.equal(r.merge, false, `merged on ${JSON.stringify(input)}`);
    assert.ok(r.reasons.length > 0);
  }
});

// 52f1 U2-2: the two evaluations must report the same result shape (the same key set) per skill and validator. A field the new release
// drops, or a field the mover does not know, is refused before any row is counted.
test('U2-2: a result shape the new evaluation dropped is refused, named', () => {
  const input = base();
  input.evaluation.new.shapes = [];
  const r = decideMerge(input);
  assert.equal(r.merge, false);
  assert.ok(r.reasons.some((x) => /replaced pin had is not in the new evaluation: shape\|skills\/coalface\|QUALITY/.test(x)), JSON.stringify(r.reasons));
});

test('U2-2: a result shape the new evaluation carries and the replaced pin lacks is refused, named', () => {
  const input = base();
  input.evaluation.new.shapes = [SHAPE, 'shape|skills/coalface|QUALITY|completeness,findings,incomplete_scans,legacy,results,zzz_new_field'];
  const r = decideMerge(input);
  assert.equal(r.merge, false);
  assert.ok(r.reasons.some((x) => /new evaluation has is not in the replaced pin's: shape\|skills\/coalface\|QUALITY\|.*zzz_new_field/.test(x)), JSON.stringify(r.reasons));
});

// 52f1 U2-3: a replaced pin that concluded success and a new pin that concluded failure is a worse outcome, refused even when the rows are equal.
test('U2-3: the replaced pin concluded success and the new one failure, rows equal: refused', () => {
  const input = base();
  input.evaluation.old.conclusion = 'success';
  const r = decideMerge(input);
  assert.equal(r.merge, false);
  assert.ok(r.reasons.some((x) => /new evaluation concluded failure where the replaced pin concluded success/.test(x)), JSON.stringify(r.reasons));
});
