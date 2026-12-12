// 47c second half, item 1: the decide step's reading. Every GitHub answer, the evidence and the plan inputs are fakes; no network, no real sleep.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluateRuns, evidenceRows, gatherFacts, readEvidenceDir, runCli } from './skill-evaluator-mover.mjs';
import { decideMerge, planMove } from './skill-evaluator-pin.mjs';

const REPO = 'TheColliery/CoalFace';
const WF = '.github/workflows/skill-checks.yml';
const OLD_COMMIT = 'a'.repeat(40);
const TAG = 'e'.repeat(40);
const HEAD = 'b'.repeat(40);
const BLOB = 'f'.repeat(40);
const OLD_DIG = 'c'.repeat(64);
const NEW_DIG = 'd'.repeat(64);
const IMAGE = (digest) => `ghcr.io/nvidia/skillevaluator-tier1@sha256:${digest}`;
const NOW = Date.parse('2026-12-10T00:00:00Z');
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

const oldText = [
  'name: skill-checks', 'on: pull_request', 'jobs:', '  skill-checks:',
  `    uses: NVIDIA/SkillEvaluator/.github/workflows/evaluate-skills.yml@${OLD_COMMIT} # v1.2.1`,
  '    with:', `      image: ghcr.io/nvidia/skillevaluator-tier1@sha256:${OLD_DIG}`, '',
].join('\n');
const inputs = {
  release: { draft: false, prerelease: false, published_at: '2026-11-01T00:00:00Z' },
  bundleText: [`uses: NVIDIA/SkillEvaluator/.github/workflows/evaluate-skills.yml@${TAG} # v1.4.0`, `image: ghcr.io/nvidia/skillevaluator-tier1@sha256:${NEW_DIG}`, ''].join('\n'),
  releaseJsonText: JSON.stringify({ workflow_ref: TAG, image: IMAGE(NEW_DIG) }),
  tagCommit: TAG,
  blobAtTag: BLOB,
  blobAtRef: BLOB,
};
const planned = planMove({ workflowText: oldText, version: '1.4.0', ...inputs, cooldownDays: 7, now: NOW });
assert.equal(planned.ok, true, 'the fixture plan must be a valid plan');
const headText = planned.text;

const evidence = (commit, digest) => ({
  summary: { total: 1, skills: [{ path: 'skills/coalface', report_dir: 'skill-001' }], selection: { mode: 'all' }, execution: { commit, image: IMAGE(digest) } },
  reports: { 'skill-001': { results: [{ validator: 'v1', status: 'passed', skipped: false, findings: [], incomplete_scans: [] }] } },
});

// A fake GitHub: every route the reader reads, each answer overridable.
function world(over = {}) {
  return {
    pull: { state: 'open', head: { ref: 'skill-evaluator-pin/v1.4.0', sha: HEAD, repo: { full_name: REPO } }, base: { ref: 'main' }, user: { login: 'HetCreep' }, body: 'skill-evaluator-pin-mover: v1.4.0\n' },
    commit: { parents: [{ sha: OLD_COMMIT }] },
    files: [{ filename: WF }],
    rules: [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'gate' }] } }],
    checkRuns: [{ name: 'gate', status: 'completed', conclusion: 'success', head_sha: HEAD, check_suite: { id: 9 } }],
    totalCount: null,
    suiteRuns: { 9: { total_count: 1, workflow_runs: [{ event: 'pull_request', status: 'completed', conclusion: 'success', head_sha: HEAD }] } },
    texts: { [HEAD]: headText, [OLD_COMMIT]: oldText },
    runs: {
      100: { status: 'completed', conclusion: 'failure', path: '.github/workflows/skill-checks.yml', event: 'workflow_dispatch', head_sha: OLD_COMMIT },
      101: { status: 'completed', conclusion: 'failure', path: '.github/workflows/skill-checks.yml', event: 'workflow_dispatch', head_sha: HEAD },
    },
    ...over,
  };
}
function fakeGithub(w) {
  const calls = [];
  const api = async (method, route) => {
    calls.push(`${method} ${route.split('?')[0]}`);
    const url = new URL(route, 'https://api.github.test');
    const p = url.pathname;
    const notFound = () => Object.assign(new Error('Not Found'), { status: 404 });
    if (p === `/repos/${REPO}/pulls/42`) return w.pull;
    if (p === `/repos/${REPO}/pulls/42/files`) return w.files;
    if (p === `/repos/${REPO}/commits/${HEAD}`) return w.commit;
    if (p === `/repos/${REPO}/rules/branches/main`) return w.rules;
    if (p === `/repos/${REPO}/commits/${HEAD}/check-runs`) {
      if (Array.isArray(w.checkRunsSeq) && w.checkRunsSeq.length) return { total_count: w.checkRunsSeq[0].length, check_runs: w.checkRunsSeq.shift() };
      return { total_count: w.totalCount ?? w.checkRuns.length, check_runs: w.checkRuns };
    }
    if (p === `/repos/${REPO}/actions/runs`) {
      const id = url.searchParams.get('check_suite_id');
      if (!w.suiteRuns[id]) throw notFound();
      return w.suiteRuns[id];
    }
    if (p === `/repos/${REPO}/contents/${WF}`) {
      const ref = url.searchParams.get('ref');
      if (!w.texts[ref]) throw notFound();
      return { content: b64(w.texts[ref]) };
    }
    if (p.startsWith(`/repos/${REPO}/actions/runs/`)) {
      const run = w.runs[p.split('/').pop()];
      if (!run) throw notFound();
      return run;
    }
    throw notFound();
  };
  return { api, calls };
}
const readEvidence = (dir) => (dir === 'old-ev' ? evidence(OLD_COMMIT, OLD_DIG) : evidence(HEAD, NEW_DIG));
const ENV = { PLAN_VERSION: '1.4.0', PR_NUMBER: '42', HEAD_SHA: HEAD, GITHUB_REPOSITORY: REPO, MOVER_AUTHOR: 'HetCreep', OLD_RUN_ID: '100', NEW_RUN_ID: '101', OLD_EVIDENCE_DIR: 'old-ev', NEW_EVIDENCE_DIR: 'new-ev' };
function reader(w, over = {}) {
  const { api } = fakeGithub(w);
  let t = NOW;
  let slept = 0;
  return {
    opts: { api, env: ENV, readEvidence, readPlan: async () => inputs, cooldownDays: 7, now: () => (t += 1), sleep: async () => { slept++; }, pollMs: 1, timeoutMs: 1000, ...over },
    slept: () => slept,
  };
}
async function decided(w, over) {
  const r = reader(w, over);
  return decideMerge(await gatherFacts(r.opts));
}

test('the whole baseline, read from the raw answers, merges', async () => {
  const d = await decided(world());
  assert.equal(d.merge, true, d.reasons.join(' | '));
});

test('the image in the facts is the same form the evidence writes', async () => {
  const facts = await gatherFacts(reader(world()).opts);
  assert.equal(facts.expected.newImage, IMAGE(NEW_DIG));
  assert.equal(facts.expected.oldImage, IMAGE(OLD_DIG));
  assert.match(facts.expected.newImage, /^ghcr\.io\/nvidia\/skillevaluator-tier1@sha256:[0-9a-f]{64}$/);
});

test('a PR whose head is not HEAD_SHA is a failed read, never a fact', async () => {
  const w = world({ pull: { ...world().pull, head: { ref: 'skill-evaluator-pin/v1.4.0', sha: 'c'.repeat(40), repo: { full_name: REPO } } } });
  await assert.rejects(gatherFacts(reader(w).opts), /head/);
});

test('a closed pull request is refused by decideMerge, named', async () => {
  const d = await decided(world({ pull: { ...world().pull, state: 'closed' } }));
  assert.equal(d.merge, false);
  assert.ok(d.reasons.some((r) => /not open/.test(r)), d.reasons.join(' | '));
});

test('a check-run list shorter than its total_count fails the read', async () => {
  await assert.rejects(gatherFacts(reader(world({ totalCount: 3 })).opts), /short of total_count/);
});

test('a required check that finishes on the third poll merges, after two sleeps', async () => {
  const running = { name: 'gate', status: 'in_progress', conclusion: null, head_sha: HEAD, check_suite: { id: 9 } };
  const done = { name: 'gate', status: 'completed', conclusion: 'success', head_sha: HEAD, check_suite: { id: 9 } };
  const r = reader(world({ checkRunsSeq: [[running], [running], [done]] }));
  const d = decideMerge(await gatherFacts(r.opts));
  assert.equal(d.merge, true, d.reasons.join(' | '));
  assert.equal(r.slept(), 2);
});

test('a required check that never finishes is refused at the deadline', async () => {
  const running = { name: 'gate', status: 'in_progress', conclusion: null, head_sha: HEAD, check_suite: { id: 9 } };
  const r = reader(world({ checkRunsSeq: Array.from({ length: 50 }, () => [running]) }), { timeoutMs: 3 });
  const d = decideMerge(await gatherFacts(r.opts));
  assert.equal(d.merge, false);
});

test('two runs behind one check name leave its run facts undefined, and the check refuses', async () => {
  const w = world({ suiteRuns: { 9: { total_count: 2, workflow_runs: [{ event: 'pull_request', status: 'completed', conclusion: 'success', head_sha: HEAD }, { event: 'pull_request', status: 'completed', conclusion: 'success', head_sha: HEAD }] } } });
  const d = await decided(w);
  assert.equal(d.merge, false);
});

test('a bundle that differs from the planned text at the head refuses', async () => {
  const w = world({ texts: { [HEAD]: headText.replace('@' + TAG, '@' + 'a'.repeat(40)), [OLD_COMMIT]: oldText } });
  const d = await decided(w);
  assert.equal(d.merge, false);
  assert.equal((await gatherFacts(reader(w).opts)).bundleOk, false);
});

test('a PR with two parents reads bundleOk false and refuses', async () => {
  const w = world({ commit: { parents: [{ sha: OLD_COMMIT }, { sha: 'a'.repeat(39) + '1' }] } });
  assert.equal((await gatherFacts(reader(w).opts)).bundleOk, false);
});

test('a run that is not a skill-checks dispatch is a failed read', async () => {
  const w = world({ runs: { ...world().runs, 101: { ...world().runs[101], path: '.github/workflows/ci.yml' } } });
  await assert.rejects(gatherFacts(reader(w).opts), /not a skill-checks dispatch/);
});

test('evidence that cannot be read as whole is a failed read', async () => {
  const r = reader(world(), { readEvidence: () => ({ summary: { total: 2, skills: [], selection: { mode: 'all' }, execution: {} }, reports: {} }) });
  await assert.rejects(gatherFacts(r.opts), /evidence/);
});

test('a PR author other than MOVER_AUTHOR refuses', async () => {
  const r = reader(world(), { env: { ...ENV, MOVER_AUTHOR: 'someone-else' } });
  assert.equal(decideMerge(await gatherFacts(r.opts)).merge, false);
});

test('a read that throws reaches decide as merge=false, written first', async () => {
  const out = [];
  const api = async () => { throw new Error('GET /repos/x answered 500'); };
  const r = reader(world(), { api });
  const { decideRun } = await import('./skill-evaluator-mover.mjs');
  const res = await decideRun({ gather: () => gatherFacts(r.opts), writeOutput: (l) => out.push(l) });
  assert.equal(res.merge, false);
  assert.equal(res.failed, true);
  assert.deepEqual(out, ['merge=false']);
});

test('readEvidenceDir refuses a report_dir that is not skill-NNN, before it becomes a path', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '47c-facts-'));
  try {
    fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({ total: 1, skills: [{ path: 's', report_dir: '../escape' }], selection: { mode: 'all' }, execution: {} }));
    assert.throws(() => readEvidenceDir(dir), /report_dir/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('readEvidenceDir reads summary.json and each skill-NNN report of a real-shape folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '47c-facts-'));
  try {
    fs.mkdirSync(path.join(dir, 'skill-001'));
    fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({ total: 1, skills: [{ path: 's', report_dir: 'skill-001' }], selection: { mode: 'all' }, execution: { commit: HEAD, image: IMAGE(NEW_DIG) } }));
    fs.writeFileSync(path.join(dir, 'skill-001', 'skillevaluator-tier1.json'), JSON.stringify({ results: [] }));
    const got = readEvidenceDir(dir);
    assert.equal(got.summary.execution.commit, HEAD);
    assert.deepEqual(got.reports['skill-001'], { results: [] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('decide with the whole baseline, through the CLI, writes merge=true once', async () => {
  const out = [];
  const logs = [];
  const r = reader(world());
  // The CLI reads its own api from the token; this test calls runCli's decide path through its injected seam.
  const code = await runCli('decide', { ...ENV, GITHUB_TOKEN: 'x' }, { log: (l) => logs.push(l), writeOutput: (t) => out.push(t), gather: () => gatherFacts(r.opts) });
  assert.equal(code, 0, logs.join(' | '));
  assert.deepEqual(out, ['merge=true\n']);
});

test('a release that cannot be read is refused, never passed as a default', async () => {
  const r = reader(world(), { readPlan: async () => ({ ...inputs, release: null }) });
  const d = decideMerge(await gatherFacts(r.opts));
  assert.equal(d.merge, false);
  assert.ok(d.reasons.some((x) => /could not be read|release/.test(x)), d.reasons.join(' | '));
});

test('a rules answer that is not a list fails the read', async () => {
  const w = world();
  const { api } = fakeGithub(w);
  const broken = async (m, route) => (route.startsWith(`/repos/${REPO}/rules/branches/main`) ? { message: 'nope' } : api(m, route));
  await assert.rejects(gatherFacts(reader(w, { api: broken }).opts), /rules/);
});

test('an evaluation run still in progress is refused, named by its status', async () => {
  const w = world({ runs: { ...world().runs, 100: { ...world().runs[100], status: 'in_progress', conclusion: null } } });
  const d = await decided(w);
  assert.equal(d.merge, false);
  assert.ok(d.reasons.length >= 1, 'the refusal carries a reason');
});

// ---- 47c bounce (INSPECT F-1..F-9) ----

// F-3: the rules are read through every page, and a rule or a context that cannot be read is a failed read, never a dropped name.
test('F-3: a required context on the second page of the branch rules is read, not dropped', async () => {
  const w = world();
  const { api } = fakeGithub(w);
  const paged = async (m, route) => {
    if (route.startsWith(`/repos/${REPO}/rules/branches/main`)) {
      const page = Number(new URL(route, 'https://x.test').searchParams.get('page') || 1);
      if (page === 1) return Array.from({ length: 100 }, (_, i) => ({ type: 'filler', i }));
      if (page === 2) return [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'gate' }, { context: 'verify' }] } }];
      return [];
    }
    return api(m, route);
  };
  const facts = await gatherFacts(reader(w, { api: paged, timeoutMs: 3 }).opts);
  assert.ok(facts.requiredChecks.includes('verify'), JSON.stringify(facts.requiredChecks));
});

test('F-3: a required_status_checks rule whose list cannot be read fails the read', async () => {
  const w = world();
  const { api } = fakeGithub(w);
  const broken = async (m, route) => (route.startsWith(`/repos/${REPO}/rules/branches/main`)
    ? [{ type: 'required_status_checks', parameters: { required_status_checks: 'gate' } }]
    : api(m, route));
  await assert.rejects(gatherFacts(reader(w, { api: broken }).opts), /required_status_checks/);
});

test('F-3: a required context that is not a string fails the read', async () => {
  const w = world();
  const { api } = fakeGithub(w);
  const broken = async (m, route) => (route.startsWith(`/repos/${REPO}/rules/branches/main`)
    ? [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 7 }] } }]
    : api(m, route));
  await assert.rejects(gatherFacts(reader(w, { api: broken }).opts), /context/);
});

// F-4: the seven-day floor is in the machine, and an unreadable clock refuses.
test('F-4: a cooldown under the seven-day floor refuses, whatever the file says', async () => {
  const facts = await gatherFacts(reader(world(), { cooldownDays: 6 }).opts);
  const d = decideMerge(facts);
  assert.equal(d.merge, false);
  assert.ok(d.reasons.some((r) => /floor|under 7|7-day/.test(r)), d.reasons.join(' | '));
});

test('F-4: a clock that is not finite refuses', async () => {
  const facts = await gatherFacts(reader(world(), { now: () => NaN }).opts);
  const d = decideMerge(facts);
  assert.equal(d.merge, false);
  assert.ok(d.reasons.some((r) => /clock|not finite/.test(r)), d.reasons.join(' | '));
});

// F-9: each evaluation run's head_sha is the commit it was asked about: the parent for the replaced pin, the head for the new one.
test('F-9: a new evaluation run at another commit is a failed read', async () => {
  const w = world({ runs: { ...world().runs, 101: { ...world().runs[101], head_sha: 'c'.repeat(40) } } });
  await assert.rejects(gatherFacts(reader(w).opts), /head_sha/);
});

test('F-9: an old evaluation run at another commit than the parent is a failed read', async () => {
  const w = world({ runs: { ...world().runs, 100: { ...world().runs[100], head_sha: 'c'.repeat(40) } } });
  await assert.rejects(gatherFacts(reader(w).opts), /head_sha/);
});

// F-5: a logged line is one line; a reason carrying a line break and a workflow command starts no new line.
test('F-5: a reason carrying a line break and ::set-output is logged as one line', async () => {
  const facts = await gatherFacts(reader(world()).opts);
  facts.pr.headRef = 'x\n::set-output name=merge::true';
  const logs = [];
  await runCli('decide', ENV, { log: (l) => logs.push(l), writeOutput: () => {}, gather: async () => facts });
  assert.ok(logs.some((l) => l.includes('headRef')), JSON.stringify(logs));
  for (const l of logs) {
    assert.ok(!/[\r\n]/.test(l), JSON.stringify(l));
    assert.ok(!l.startsWith('::'), JSON.stringify(l));
  }
});

// F-7 (named by the verdict): the evaluate fixtures list the foreign runs first, and each foreign run alone must fail the wait.
// The run-list answers, in order: the branch dispatch's baseline, its polls (the last answer repeats), the main dispatch's baseline, its polls.
// The main side is valid in every case, so a test that fails is failing on the branch side alone.
const MAIN_OWN = { id: 63, event: 'workflow_dispatch', head_branch: 'main', head_sha: 'a'.repeat(40), status: 'completed', conclusion: 'failure' };
async function evaluateWith(runs, mainRuns = [MAIN_OWN]) {
  const seq = [{ workflow_runs: [{ id: 50, event: 'workflow_dispatch', head_branch: 'skill-evaluator-pin/v1.4.0', head_sha: HEAD, status: 'completed' }] }, { workflow_runs: runs }, { workflow_runs: [] }, { workflow_runs: mainRuns }];
  let clock = 0;
  const api = async (method, route) => {
    const p = route.split('?')[0];
    if (method === 'GET' && p.endsWith('/actions/workflows/skill-checks.yml/runs')) return seq.length > 1 ? seq.shift() : seq[0];
    if (method === 'POST') return {};
    if (method === 'GET' && p.endsWith('/git/ref/heads/main')) return { object: { sha: 'a'.repeat(40) } };
    throw new Error(`no fake for ${method} ${p}`);
  };
  return evaluateRuns({ api, env: { ...ENV, HEAD_SHA: HEAD }, now: () => (clock += 1), sleep: async () => {}, timeoutMs: 3, pollMs: 1 });
}
const own = { id: 60, event: 'workflow_dispatch', head_branch: 'skill-evaluator-pin/v1.4.0', head_sha: HEAD, status: 'completed', conclusion: 'failure' };
test('F-7: an older run alone (id below the dispatch baseline) does not stand in for the dispatch', async () => {
  await assert.rejects(evaluateWith([{ ...own, id: 40 }]), /did not finish/);
});
test('F-7: a run of another event alone does not stand in for the dispatch', async () => {
  await assert.rejects(evaluateWith([{ ...own, event: 'schedule' }]), /did not finish/);
});
test('F-7: a run on another branch alone does not stand in for the dispatch', async () => {
  await assert.rejects(evaluateWith([{ ...own, head_branch: 'main' }]), /did not finish/);
});
test('F-7: a run at another commit alone does not stand in for the dispatch', async () => {
  await assert.rejects(evaluateWith([{ ...own, head_sha: 'c'.repeat(40) }]), /did not finish/);
});
test('F-7: an unfinished run alone does not stand in for the dispatch', async () => {
  await assert.rejects(evaluateWith([{ ...own, status: 'in_progress' }]), /did not finish/);
});
test('F-7: the own run, listed after the foreign runs, is the one picked', async () => {
  const mainOwn = { id: 63, event: 'workflow_dispatch', head_branch: 'main', head_sha: 'a'.repeat(40), status: 'completed', conclusion: 'failure' };
  const r = await evaluateWith([{ ...own, id: 40 }, { ...own, event: 'schedule', id: 61 }, { ...own, head_sha: 'c'.repeat(40), id: 62 }, own], [mainOwn]);
  assert.equal(r.newRunId, 60);
  assert.equal(r.oldRunId, 63);
});

// F-7 (named by the verdict): a head file with one extra line that still passes checkPin is refused by the one-file wall.
test('F-7: a head file with one extra line, still passing checkPin, is refused', async () => {
  const w = world({ texts: { [HEAD]: headText + 'extra: line\n', [OLD_COMMIT]: oldText } });
  const facts = await gatherFacts(reader(w).opts);
  assert.equal(facts.bundleOk, false);
  assert.equal(decideMerge(facts).merge, false);
});

// F-2: validators are kept per skill, so a second skill's validator with the same name is a row of its own; a completeness block is recorded.
test('F-2: validators are kept as skill|validator pairs, not bare names', () => {
  const sum = { total: 2, skills: [{ path: 'skills/a', report_dir: 'skill-001' }, { path: 'skills/b', report_dir: 'skill-002' }], selection: { mode: 'all' }, execution: { commit: HEAD, image: IMAGE(NEW_DIG) } };
  const ok = { results: [{ validator: 'QUALITY', status: 'passed', skipped: false, findings: [], incomplete_scans: [] }] };
  const rows = evidenceRows(sum, { 'skill-001': ok, 'skill-002': ok });
  assert.ok(rows.validators.includes('skills/a|QUALITY'), JSON.stringify(rows.validators));
  assert.ok(rows.validators.includes('skills/b|QUALITY'), JSON.stringify(rows.validators));
});

test('F-2: a completeness block is recorded per (skill, validator), so its vanishing is a refusal', () => {
  const sum = { total: 1, skills: [{ path: 'skills/a', report_dir: 'skill-001' }], selection: { mode: 'all' }, execution: { commit: HEAD, image: IMAGE(NEW_DIG) } };
  const rep = { results: [{ validator: 'SEC', status: 'passed', skipped: false, findings: [], incomplete_scans: [], skillspector_completeness: { records: [], omitted_records: 0 } }] };
  const rows = evidenceRows(sum, { 'skill-001': rep });
  assert.ok(rows.validators.includes('completeness|skills/a|SEC'), JSON.stringify(rows.validators));
});

// ---- 47c bounce F-1: the four counted fields, one row per counted item, keyed on skill, validator and field name, never the text ----
const F1_SUM = { total: 1, skills: [{ path: 'skills/a', report_dir: 'skill-001' }], selection: { mode: 'all' }, execution: { commit: HEAD, image: IMAGE(NEW_DIG) } };
const withResult = (extra) => evidenceRows(F1_SUM, { 'skill-001': { results: [{ validator: 'QUALITY', status: 'passed', skipped: false, findings: [], incomplete_scans: [], ...extra }] } });
const countedRows = (rows, field) => (rows ? rows.rows.filter((r) => r.startsWith(`counted|${field}|`)) : null);

test('F-1: one new gate failure is one more counted row', () => {
  assert.equal(countedRows(withResult({ gate_failures: ['a'] }), 'gate_failures').length, 1);
  assert.equal(countedRows(withResult({ gate_failures: ['a', 'b'] }), 'gate_failures').length, 2);
});

test('F-1: one new legacy error is one more counted row, under legacy.errors', () => {
  assert.equal(countedRows(withResult({ legacy: { errors: ['x'] } }), 'legacy.errors').length, 1);
  assert.equal(countedRows(withResult({ legacy: { errors: ['x', 'y'] } }), 'legacy.errors').length, 2);
});

test('F-1: one new legacy warning is one more counted row, under legacy.warnings', () => {
  assert.equal(countedRows(withResult({ legacy: { warnings: ['w1'] } }), 'legacy.warnings').length, 1);
  assert.equal(countedRows(withResult({ legacy: { warnings: ['w1', 'w2'] } }), 'legacy.warnings').length, 2);
});

test('F-1: one new unscanned path is one more counted row', () => {
  assert.equal(countedRows(withResult({ tier1_unscanned_paths: ['p'] }), 'tier1_unscanned_paths').length, 1);
  assert.equal(countedRows(withResult({ tier1_unscanned_paths: ['p', 'q'] }), 'tier1_unscanned_paths').length, 2);
});

test('F-1: a counted field in an unknown shape reads as no evidence (null), never as a count', () => {
  assert.equal(withResult({ gate_failures: 'one text, not a list' }), null);
  assert.equal(withResult({ legacy: { errors: { count: 1 } } }), null);
  assert.equal(withResult({ tier1_unscanned_paths: [7] }), null);
});

// 52f1 U2-1 replaces the F-1 test "the same count with changed text gives the same rows, so text is never a key": at the same count a
// replaced text is a different finding (the auditor's witness: a schema warning swapped for another one passed), so the key is the text
// with its digits masked, and only a moved range (digits only) keeps the row.
test('U2-1: the same count with a changed text gives a different row, so a replaced finding refuses', () => {
  const a = withResult({ gate_failures: ['alpha'] }).rows;
  const b = withResult({ gate_failures: ['beta'] }).rows;
  assert.notDeepEqual(a, b);
  assert.equal(countedRows(withResult({ gate_failures: ['beta'] }), 'gate_failures').length, 1, 'the count is kept');
});

test('U2-1: a moved range (the same text with other digits) gives the same row, so the real pair stays clean', () => {
  const a = withResult({ gate_failures: ['range 12-40 is partial'] }).rows;
  const b = withResult({ gate_failures: ['range 13-41 is partial'] }).rows;
  assert.deepEqual(a, b);
});

test('U2-1: a replaced legacy warning at the same count is a new row, named under legacy.warnings', () => {
  const old = withResult({ legacy: { warnings: ['[SCHEMA-LOW] minor wording'] } });
  const nw = withResult({ legacy: { warnings: ['[SCHEMA-HIGH] The skill executes a remote script at load'] } });
  assert.ok(nw.rows.some((r) => !old.rows.includes(r)), 'the new text must be a row the old side lacks');
});

// 52f1 U2-2: each result's key set is a shape row, per skill and validator, so a dropped field and an unknown field both change it.
test('U2-2: a result shape is one row per skill and validator, its key names sorted', () => {
  const r = withResult({ extra_unknown: 1 });
  assert.equal(r.shapes.length, 1, 'one shape row for the one result');
  assert.ok(r.shapes[0].startsWith('shape|skills/a|QUALITY|') && r.shapes[0].includes('extra_unknown'), r.shapes[0]);
  assert.notEqual(r.shapes[0], withResult({}).shapes[0], 'an unknown key changes the shape');
});
