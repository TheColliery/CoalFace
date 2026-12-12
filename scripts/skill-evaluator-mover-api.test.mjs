// The mover's verbs (47c wave 2): every call goes through an injected api fake, so there is no network and no real sleep.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApi, openPin, evaluateRuns, decideRun, mergePr, runCli } from './skill-evaluator-mover.mjs';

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

test('an absent secret refuses even when the version is empty: the token is checked first, so it is loud every week', async () => {
  const { api, calls } = fakeApi([]);
  const r = await openPin({ api, env: env({ PIN_MOVER_TOKEN: '', PLAN_VERSION: '' }), planned: PLANNED });
  assert.equal(r.status, 'refused');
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
    [is('GET', `/repos/${REPO}/git/commits/${MAIN}`), { tree: { sha: '9'.repeat(40) } }],
    [is('POST', `/repos/${REPO}/git/blobs`), { sha: '8'.repeat(40) }],
    [is('POST', `/repos/${REPO}/git/trees`), { sha: '7'.repeat(40) }],
    [is('POST', `/repos/${REPO}/git/commits`), { sha: '6'.repeat(40) }],
    [is('POST', `/repos/${REPO}/git/refs`), {}],
    [is('POST', `/repos/${REPO}/pulls`), { number: 7, head: { sha: HEAD } }],
  ]);
  const r = await openPin({ api, env: env(), planned: PLANNED });
  assert.equal(r.status, 'opened');
  assert.equal(r.number, 7);
  assert.deepEqual(calls, [
    `GET /repos/${REPO}/pulls`,
    `GET /repos/${REPO}/git/ref/heads/${BR}`,
    `GET /repos/${REPO}/git/ref/heads/main`,
    `GET /repos/${REPO}/git/commits/${MAIN}`,
    `POST /repos/${REPO}/git/blobs`,
    `POST /repos/${REPO}/git/trees`,
    `POST /repos/${REPO}/git/commits`,
    `POST /repos/${REPO}/git/refs`,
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
      old: { status: 'completed', conclusion: 'failure', commit: MAIN, image: 'old-img', mode: 'all', rows: ['r'], validators: ['v'], shapes: ['s'] },
      new: { status: 'completed', conclusion: 'failure', commit: HEAD, image: 'new-img', mode: 'all', rows: ['r'], validators: ['v'], shapes: ['s'] },
    },
    pr: { state: 'open', headRef: BR, headSha: HEAD, headRepo: REPO, parents: [MAIN], baseRef: 'main', author: 'HetCreep', body: 'skill-evaluator-pin-mover: v1.4.0\n', files: [WF] },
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

// A stateful GitHub for the two kills: the branch exists only once its ref is written, and the first ref write can be made to die.
function gitWorld({ refFails = false, branchAt = null } = {}) {
  const refs = new Map();
  if (branchAt) refs.set(BR, branchAt);
  let failNext = refFails;
  const log = [];
  const notFound = () => Object.assign(new Error('Not Found'), { status: 404 });
  const api = async (method, route, body) => {
    const p = route.split('?')[0];
    log.push(`${method} ${p}`);
    if (method === 'GET' && p === `/repos/${REPO}/pulls`) return [];
    if (method === 'GET' && p === `/repos/${REPO}/git/ref/heads/main`) return refOf(MAIN);
    if (method === 'GET' && p === `/repos/${REPO}/git/commits/${MAIN}`) return { tree: { sha: '9'.repeat(40) } };
    if (method === 'POST' && p === `/repos/${REPO}/git/blobs`) return { sha: '8'.repeat(40) };
    if (method === 'POST' && p === `/repos/${REPO}/git/trees`) return { sha: '7'.repeat(40) };
    if (method === 'POST' && p === `/repos/${REPO}/git/commits`) return { sha: '6'.repeat(40) };
    if (method === 'POST' && p === `/repos/${REPO}/git/refs`) {
      if (failNext) { failNext = false; throw new Error('simulated kill before the ref landed'); }
      refs.set(BR, body.sha);
      return {};
    }
    if (method === 'GET' && p === `/repos/${REPO}/git/ref/heads/${BR}`) {
      if (!refs.has(BR)) throw notFound();
      return refOf(refs.get(BR));
    }
    if (method === 'GET' && p === `/repos/${REPO}/contents/${WF}`) return { content: b64(PLANNED.text) };
    if (method === 'POST' && p === `/repos/${REPO}/pulls`) return { number: 7, head: { sha: refs.get(BR) } };
    throw notFound();
  };
  return { api, log, refs };
}

test('a kill before the branch ref leaves no branch, and the next run opens a fresh one', async () => {
  const w = gitWorld({ refFails: true });
  await assert.rejects(openPin({ api: w.api, env: env(), planned: PLANNED }), /simulated kill/);
  assert.equal(w.refs.has(BR), false, 'no branch exists after the kill');
  const second = await openPin({ api: w.api, env: env(), planned: PLANNED });
  assert.equal(second.status, 'opened');
  assert.equal(w.log.filter((l) => l === `POST /repos/${REPO}/git/refs`).length, 2);
});

test('a kill after the branch ref, before the pull request, is resumed by opening that pull request only', async () => {
  const w = gitWorld({ branchAt: 'd'.repeat(40) });
  const r = await openPin({ api: w.api, env: env(), planned: PLANNED });
  assert.equal(r.status, 'opened');
  assert.deepEqual(w.log, [
    `GET /repos/${REPO}/pulls`,
    `GET /repos/${REPO}/git/ref/heads/${BR}`,
    `GET /repos/${REPO}/contents/${WF}`,
    `POST /repos/${REPO}/pulls`,
  ]);
});

// 52f1 U2-4, U2-5 and F-7. The stubs replace the global fetch (the default of makeApi and planLatest), so a red run makes no network call.
function stubFetch(calls, answer) {
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push(`${init && init.method ? init.method : 'GET'} ${url}`);
    return answer(url, init);
  };
  return () => { globalThis.fetch = previous; };
}

test('U2-4: the merge verb refuses first when GITHUB_TOKEN is empty, names it, and makes no request', async () => {
  const calls = [];
  const restore = stubFetch(calls, async () => new Response('{}', { status: 200 }));
  try {
    const lines = [];
    const code = await runCli('merge', { GITHUB_TOKEN: '', PR_NUMBER: '42', HEAD_SHA: HEAD, GITHUB_REPOSITORY: REPO }, { log: (l) => lines.push(l), writeOutput: () => {} });
    assert.equal(code, 1);
    assert.ok(lines.some((l) => l.includes('GITHUB_TOKEN')), lines.join('\n'));
    assert.deepEqual(calls, []);
  } finally {
    restore();
  }
});

test('U2-5: open with no token names the secret before it reads the plan, and makes no request', async () => {
  const calls = [];
  const restore = stubFetch(calls, async () => { throw new Error('offline'); });
  try {
    const lines = [];
    const code = await runCli('open', { PLAN_VERSION: '1.4.1' }, { log: (l) => lines.push(l), writeOutput: () => {} });
    assert.equal(code, 1);
    assert.ok(lines.some((l) => l.includes('PIN_MOVER_TOKEN')), lines.join('\n'));
    assert.deepEqual(calls, []);
  } finally {
    restore();
  }
});

test('F-7: the request bodies of a fresh open are the blob, the base tree, the one parent, the ref and the marker', async () => {
  const bodies = {};
  const { api } = fakeApi([
    [is('GET', `/repos/${REPO}/pulls?`), []],
    [is('GET', `/repos/${REPO}/git/ref/heads/${BR}`), notFound()],
    [is('GET', `/repos/${REPO}/git/ref/heads/main`), refOf(MAIN)],
    [is('GET', `/repos/${REPO}/git/commits/${MAIN}`), { tree: { sha: '9'.repeat(40) } }],
    [is('POST', `/repos/${REPO}/git/blobs`), (b) => { bodies.blob = b; return { sha: '8'.repeat(40) }; }],
    [is('POST', `/repos/${REPO}/git/trees`), (b) => { bodies.tree = b; return { sha: '7'.repeat(40) }; }],
    [is('POST', `/repos/${REPO}/git/commits`), (b) => { bodies.commit = b; return { sha: '6'.repeat(40) }; }],
    [is('POST', `/repos/${REPO}/git/refs`), (b) => { bodies.ref = b; return {}; }],
    [is('POST', `/repos/${REPO}/pulls`), (b) => { bodies.pr = b; return { number: 7, head: { sha: HEAD } }; }],
  ]);
  await openPin({ api, env: env(), planned: PLANNED });
  assert.deepEqual(bodies.blob, { content: PLANNED.text, encoding: 'utf-8' });
  assert.equal(bodies.tree.base_tree, '9'.repeat(40), 'the tree is built on main\'s own tree');
  assert.deepEqual(bodies.tree.tree, [{ path: WF, mode: '100644', type: 'blob', sha: '8'.repeat(40) }]);
  assert.deepEqual(bodies.commit.parents, [MAIN], 'one parent: main');
  assert.equal(bodies.commit.tree, '7'.repeat(40));
  assert.ok(bodies.commit.message.includes('skill-evaluator-pin-mover'), 'the commit carries the marker');
  assert.equal(bodies.ref.ref, `refs/heads/${BR}`);
  assert.equal(bodies.ref.sha, '6'.repeat(40), 'the ref points at the new commit');
  assert.equal(bodies.pr.head, BR);
  assert.equal(bodies.pr.base, 'main');
  assert.ok(bodies.pr.body.includes('skill-evaluator-pin-mover: v1.4.0'), 'the pull request body carries the marker');
});

test('F-7: the token never reaches an error message, through the real makeApi', async () => {
  const api = makeApi(TOKEN, {
    fetchImpl: async () => new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 }),
    sleep: async () => {},
  });
  await assert.rejects(api('POST', `/repos/${REPO}/git/blobs`, { content: 'x' }), (e) => {
    assert.equal(e.status, 401);
    assert.ok(!String(e.message).includes(TOKEN), 'the token is in no message');
    return true;
  });
});
