// The mover's verbs (47c wave 2): every call goes through an injected api fake, so there is no network and no real sleep.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApi, openPin, evaluateRuns, decideRun, mergePr } from './skill-evaluator-mover.mjs';

// A stand-in value, assembled at runtime so the file holds no secret-shaped literal; the tests only check that it never leaks.
const TOKEN = ['fake', 'token', 'value', '0001'].join('-');
const REPO = 'TheColliery/CoalFace';
const WF = '.github/workflows/skill-checks.yml';
const BR = 'skill-evaluator-pin/v1.4.0';
const HEAD = 'b'.repeat(40);
const MAIN = 'c'.repeat(40);
const OTHER = 'd'.repeat(40);
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const PLANNED = { text: 'uses: pinned\n', oldVersion: '1.2.1' };
const env = (over = {}) => ({ PIN_MOVER_TOKEN: TOKEN, GITHUB_REPOSITORY: REPO, PLAN_VERSION: '1.4.0', MOVER_AUTHOR: 'HetCreep', ...over });

// A fake api: the first matcher that answers wins; a function answer gets the body; an Error answer is thrown.
function fakeApi(table) {
  const calls = [];
  const api = async (method, route, body) => {
    calls.push(`${method} ${route.split('?')[0]}`);
    for (const [match, answer] of table) {
      if (match(method, route)) {
        if (answer instanceof Error) throw answer;
        return typeof answer === 'function' ? answer(body) : answer;
      }
    }
    throw Object.assign(new Error(`no fake for ${method} ${route}`), { status: 404 });
  };
  return { api, calls };
}
const is = (method, prefix) => (m, r) => m === method && r.startsWith(prefix);
const notFound = () => Object.assign(new Error('Not Found'), { status: 404 });
const contentsMain = { sha: 'f'.repeat(40) };
const refOf = (sha) => ({ object: { sha } });

test('an absent PIN_MOVER_TOKEN refuses before any api call, and names the secret', async () => {
  const { api, calls } = fakeApi([]);
  const r = await openPin({ api, env: env({ PIN_MOVER_TOKEN: '' }), planned: PLANNED });
  assert.equal(r.status, 'refused');
  assert.match(r.message, /PIN_MOVER_TOKEN/);
  assert.equal(calls.length, 0);
});

test('an empty version is nothing to move, with no api call', async () => {
  const { api, calls } = fakeApi([]);
  const r = await openPin({ api, env: env({ PLAN_VERSION: '' }), planned: PLANNED });
  assert.equal(r.status, 'nothing');
  assert.equal(calls.length, 0);
});

test('a fresh open makes the exact calls in order and opens one pull request', async () => {
  const { api, calls } = fakeApi([
    [is('GET', `/repos/${REPO}/pulls?`), []],
    [is('GET', `/repos/${REPO}/git/ref/heads/${BR}`), notFound()],
    [is('GET', `/repos/${REPO}/git/ref/heads/main`), refOf(MAIN)],
    [is('POST', `/repos/${REPO}/git/refs`), {}],
    [is('GET', `/repos/${REPO}/contents/${WF}`), contentsMain],
    [is('PUT', `/repos/${REPO}/contents/${WF}`), {}],
    [is('POST', `/repos/${REPO}/pulls`), { number: 7, head: { sha: HEAD } }],
  ]);
  const r = await openPin({ api, env: env(), planned: PLANNED });
  assert.equal(r.status, 'opened');
  assert.equal(r.number, 7);
  assert.deepEqual(calls, [
    `GET /repos/${REPO}/pulls`,
    `GET /repos/${REPO}/git/ref/heads/${BR}`,
    `GET /repos/${REPO}/git/ref/heads/main`,
    `POST /repos/${REPO}/git/refs`,
    `GET /repos/${REPO}/contents/${WF}`,
    `PUT /repos/${REPO}/contents/${WF}`,
    `POST /repos/${REPO}/pulls`,
  ]);
});

test('an open pull request whose file equals the plan is reused: no write call', async () => {
  const { api, calls } = fakeApi([
    [is('GET', `/repos/${REPO}/pulls?`), [{ number: 9, state: 'open', head: { sha: HEAD } }]],
    [is('GET', `/repos/${REPO}/git/ref/heads/${BR}`), refOf(HEAD)],
    [is('GET', `/repos/${REPO}/contents/${WF}`), { content: b64(PLANNED.text) }],
  ]);
  const r = await openPin({ api, env: env(), planned: PLANNED });
  assert.equal(r.status, 'reused');
  assert.equal(r.number, 9);
  assert.ok(!calls.some((c) => c.startsWith('POST') || c.startsWith('PUT')));
});

test('an existing branch whose file differs fails, and nothing is written', async () => {
  const { api, calls } = fakeApi([
    [is('GET', `/repos/${REPO}/pulls?`), []],
    [is('GET', `/repos/${REPO}/git/ref/heads/${BR}`), refOf(HEAD)],
    [is('GET', `/repos/${REPO}/contents/${WF}`), { content: b64('some other file\n') }],
  ]);
  await assert.rejects(openPin({ api, env: env(), planned: PLANNED }), /differs/);
  assert.ok(!calls.some((c) => c.startsWith('POST') || c.startsWith('PUT')));
});

test('a closed, unmerged pull request is not reopened and the run stops green', async () => {
  const { api, calls } = fakeApi([
    [is('GET', `/repos/${REPO}/pulls?`), [{ number: 4, state: 'closed', merged_at: null }]],
  ]);
  const r = await openPin({ api, env: env(), planned: PLANNED });
  assert.equal(r.status, 'closed');
  assert.equal(r.number, 4);
  assert.ok(!calls.some((c) => c.startsWith('POST') || c.startsWith('PUT') || c.startsWith('PATCH')));
});

test('a 403 from GitHub names PIN_MOVER_TOKEN as expired or short of a permission', async () => {
  const { api } = fakeApi([
    [is('GET', `/repos/${REPO}/pulls?`), Object.assign(new Error('Resource not accessible by personal access token'), { status: 403 })],
  ]);
  await assert.rejects(openPin({ api, env: env(), planned: PLANNED }), (e) => /PIN_MOVER_TOKEN/.test(e.message) && /permission|expired/.test(e.message));
});

test('the token value is in no output: not in a refusal, not in an error, not in a result', async () => {
  const refused = await openPin({ api: fakeApi([]).api, env: env({ PIN_MOVER_TOKEN: '' }), planned: PLANNED });
  assert.ok(!JSON.stringify(refused).includes(TOKEN));
  const { api } = fakeApi([
    [is('GET', `/repos/${REPO}/pulls?`), Object.assign(new Error('nope'), { status: 403 })],
  ]);
  let err = null;
  try { await openPin({ api, env: env(), planned: PLANNED }); } catch (e) { err = e; }
  assert.ok(err && !String(err.message).includes(TOKEN) && !String(err.stack).includes(TOKEN));
});

test('a version that fails its pattern throws before any api call', async () => {
  const { api, calls } = fakeApi([]);
  await assert.rejects(openPin({ api, env: env({ PLAN_VERSION: 'x.y' }), planned: PLANNED }), /X\.Y\.Z/);
  assert.equal(calls.length, 0);
});

test('a GET retries on a 500 and a POST never retries', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push(init.method);
    if (init.method === 'GET' && seen.length < 3) return new Response('{"message":"boom"}', { status: 500 });
    if (init.method === 'GET') return new Response('{"ok":true}', { status: 200 });
    return new Response('{"message":"boom"}', { status: 500 });
  };
  const api = makeApi(TOKEN, { fetchImpl, sleep: async () => {}, random: () => 0 });
  assert.deepEqual(await api('GET', `/repos/${REPO}`), { ok: true });
  assert.equal(seen.filter((m) => m === 'GET').length, 3);
  seen.length = 0;
  await assert.rejects(api('POST', `/repos/${REPO}/pulls`, {}), /500/);
  assert.equal(seen.length, 1, 'a POST is attempted once');
});

test('evaluate picks its own run: this branch, the dispatch event, the expected head, and not an older or foreign one', async () => {
  // The runs endpoint answers in sequence: before the branch dispatch, its polls, before the main dispatch, its polls.
  const preBranch = [{ id: 11, event: 'workflow_dispatch', head_branch: BR, head_sha: HEAD, status: 'completed' }];
  const polls = [
    { id: 12, event: 'workflow_dispatch', head_branch: BR, head_sha: HEAD, status: 'completed', conclusion: 'failure' },
    { id: 13, event: 'workflow_dispatch', head_branch: BR, head_sha: OTHER, status: 'completed', conclusion: 'failure' },
    { id: 14, event: 'workflow_dispatch', head_branch: 'main', head_sha: MAIN, status: 'completed', conclusion: 'failure' },
  ];
  const preMain = [{ id: 13, event: 'workflow_dispatch', head_branch: BR, head_sha: OTHER, status: 'completed' }];
  const answers = [{ workflow_runs: preBranch }, { workflow_runs: polls }, { workflow_runs: preMain }, { workflow_runs: polls }];
  let clock = 0;
  const { api } = fakeApi([
    [is('GET', `/repos/${REPO}/actions/workflows/skill-checks.yml/runs`), () => answers.shift()],
    [is('POST', `/repos/${REPO}/actions/workflows/skill-checks.yml/dispatches`), {}],
    [is('GET', `/repos/${REPO}/git/ref/heads/main`), refOf(MAIN)],
  ]);
  const r = await evaluateRuns({ api, env: env({ HEAD_SHA: HEAD }), now: () => (clock += 1), sleep: async () => {}, timeoutMs: 1000, pollMs: 10 });
  assert.equal(r.newRunId, 12);
  assert.equal(r.oldRunId, 14);
});

test('evaluate times out when no run of its own finishes', async () => {
  let t = 0;
  const { api } = fakeApi([
    [is('GET', `/repos/${REPO}/actions/workflows/skill-checks.yml/runs`), { workflow_runs: [] }],
    [is('POST', `/repos/${REPO}/actions/workflows/skill-checks.yml/dispatches`), {}],
    [is('GET', `/repos/${REPO}/git/ref/heads/main`), refOf(MAIN)],
  ]);
  await assert.rejects(evaluateRuns({ api, env: env({ HEAD_SHA: HEAD }), now: () => (t += 600000), sleep: async () => {}, timeoutMs: 1000000, pollMs: 10 }), /did not finish/);
});

test('decide writes merge=false first and fails when a fact cannot be read', async () => {
  const out = [];
  const r = await decideRun({ gather: async () => { throw new Error('checks API unreachable'); }, writeOutput: (l) => out.push(l) });
  assert.equal(r.merge, false);
  assert.equal(r.failed, true);
  assert.deepEqual(out, ['merge=false']);
});

test('decide writes merge=true once when every fact holds', async () => {
  const out = [];
  const facts = {
    now: Date.parse('2026-12-10T00:00:00Z'), cooldownDays: 7, oldVersion: '1.2.1', newVersion: '1.4.0',
    release: { draft: false, prerelease: false, published_at: '2026-12-01T00:00:00Z' }, bundleOk: true,
    requiredChecks: ['gate'], checks: [{ name: 'gate', status: 'completed', conclusion: 'success', headSha: HEAD, event: 'pull_request', runStatus: 'completed', runConclusion: 'success', runHeadSha: HEAD }],
    evaluation: {
      old: { status: 'completed', conclusion: 'failure', commit: MAIN, image: 'old-img', mode: 'all', rows: ['r'], validators: ['v'] },
      new: { status: 'completed', conclusion: 'failure', commit: HEAD, image: 'new-img', mode: 'all', rows: ['r'], validators: ['v'] },
    },
    pr: { headRef: BR, headSha: HEAD, headRepo: REPO, parents: [MAIN], baseRef: 'main', author: 'HetCreep', body: 'skill-evaluator-pin-mover: v1.4.0\n', files: [WF] },
    expected: { headRef: BR, repo: REPO, author: 'HetCreep', marker: 'skill-evaluator-pin-mover: v1.4.0', oldImage: 'old-img', newImage: 'new-img' },
  };
  const r = await decideRun({ gather: async () => facts, writeOutput: (l) => out.push(l) });
  assert.equal(r.merge, true);
  assert.deepEqual(out, ['merge=true']);
});

test('merge sends the decided head SHA with a squash, and only that', async () => {
  let sent = null;
  const { api } = fakeApi([
    [is('PUT', `/repos/${REPO}/pulls/21/merge`), (body) => { sent = body; return { merged: true }; }],
  ]);
  await mergePr({ api, env: env({ PR_NUMBER: '21', HEAD_SHA: HEAD }) });
  assert.deepEqual(sent, { sha: HEAD, merge_method: 'squash' });
});

test('merge refuses a PR number or a head SHA that fails its pattern', async () => {
  const { api, calls } = fakeApi([]);
  await assert.rejects(mergePr({ api, env: env({ PR_NUMBER: 'x', HEAD_SHA: HEAD }) }), /PR_NUMBER/);
  await assert.rejects(mergePr({ api, env: env({ PR_NUMBER: '21', HEAD_SHA: 'short' }) }), /HEAD_SHA/);
  assert.equal(calls.length, 0);
});
