// 47c: the scheduled SkillEvaluator pin mover's verbs. Every REST call goes through an injected api, so the tests run on fakes: no network,
// no real sleep. The token reaches a verb only through its env, is never printed, and reaches no error text.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decideMerge, planLatest, readCapped } from './skill-evaluator-pin.mjs';

const WORKFLOW_FILE = '.github/workflows/skill-checks.yml';
const WORKFLOW_NAME = 'skill-checks.yml';
const MARKER = 'skill-evaluator-pin-mover';
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const HEX40 = /^[0-9a-f]{40}$/;
const MAX_ANSWER = 1024 * 1024;
const REQUEST_MS = 30000;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function need(value, re, name) {
  if (typeof value !== 'string' || !re.test(value)) throw new Error(`${name} fails its pattern`);
  return value;
}
function repoOf(env) {
  if (typeof env.GITHUB_REPOSITORY !== 'string' || !REPO_RE.test(env.GITHUB_REPOSITORY)) throw new Error('GITHUB_REPOSITORY fails its pattern');
  return env.GITHUB_REPOSITORY;
}
function versionOf(env) {
  if (typeof env.PLAN_VERSION !== 'string' || !VERSION_RE.test(env.PLAN_VERSION)) throw new Error('PLAN_VERSION must be X.Y.Z');
  return env.PLAN_VERSION;
}

// One REST client per verb, holding that verb's own token. GET retries twice on a 5xx or a network error; a write is never retried.
// A refusal throws an Error with `status` and GitHub's own message: never a header, a request body or the token.
export function makeApi(token, { fetchImpl = globalThis.fetch, sleep = defaultSleep, random = Math.random } = {}) {
  return async function api(method, route, body) {
    const attempts = method === 'GET' ? 3 : 1;
    for (let i = 0; i < attempts; i++) {
      if (i > 0) await sleep(200 * i + Math.floor(random() * 200));
      let res;
      try {
        res = await fetchImpl(`https://api.github.com${route}`, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'skill-evaluator-mover',
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(REQUEST_MS),
        });
      } catch {
        if (method !== 'GET' || i === attempts - 1) throw new Error(`${method} ${route} failed before an answer`);
        continue;
      }
      if (res.status >= 500 && method === 'GET' && i < attempts - 1) continue;
      const text = res.body ? await readCapped(res.body, MAX_ANSWER) : '';
      if (!res.ok) {
        let message = '';
        try { message = JSON.parse(text || '{}').message || ''; } catch { message = ''; }
        const err = new Error(`${method} ${route} answered ${res.status} ${JSON.stringify(String(message).slice(0, 200))}`);
        err.status = res.status;
        throw err;
      }
      if (text === null) throw new Error(`${method} ${route}: the answer is over its bound`);
      try {
        return text ? JSON.parse(text) : null;
      } catch {
        throw new Error(`${method} ${route}: the answer is not JSON`);
      }
    }
    throw new Error(`${method} ${route}: no answer`);
  };
}

// open: the one step that opens a pull request for the planned pin. An existing branch is reused only when its file equals the plan;
// a closed pull request is never reopened; nothing is forced, updated or deleted.
export async function openPin({ api, env, planned }) {
  if (!env.PIN_MOVER_TOKEN) {
    return {
      status: 'refused',
      message: 'FAIL pin mover: the Actions secret PIN_MOVER_TOKEN is missing or empty. The repository owner creates it (a fine-grained token for this repository: Contents, Pull requests and Workflows read and write, with an expiry); no pull request was opened.',
    };
  }
  if (env.PLAN_VERSION === '') return { status: 'nothing', message: 'PASS skill-evaluator open: nothing to move' };
  const version = versionOf(env);
  const repo = repoOf(env);
  const owner = repo.split('/')[0];
  const branch = `skill-evaluator-pin/v${version}`;
  try {
    const pulls = await api('GET', `/repos/${repo}/pulls?state=all&head=${encodeURIComponent(`${owner}:${branch}`)}`);
    const merged = pulls.find((p) => p.merged_at);
    if (merged) return { status: 'already-merged', number: merged.number, message: `PASS skill-evaluator open: pull request #${merged.number} for ${branch} is already merged` };
    const closed = pulls.find((p) => p.state === 'closed');
    if (closed) return { status: 'closed', number: closed.number, message: `PASS skill-evaluator open: pull request #${closed.number} for ${branch} was closed without merging; not reopened` };
    const open = pulls.find((p) => p.state === 'open');

    let branchExists = true;
    try {
      await api('GET', `/repos/${repo}/git/ref/heads/${branch}`);
    } catch (e) {
      if (e.status !== 404) throw e;
      branchExists = false;
    }
    if (branchExists) {
      const existing = await api('GET', `/repos/${repo}/contents/${WORKFLOW_FILE}?ref=${encodeURIComponent(branch)}`);
      if (Buffer.from(existing.content, 'base64').toString('utf8') !== planned.text) {
        throw new Error(`the branch ${branch} holds a ${WORKFLOW_FILE} that differs from the plan; nothing was touched`);
      }
    }
    if (open) return { status: 'reused', number: open.number, headSha: open.head.sha, message: `PASS skill-evaluator open: reusing pull request #${open.number}` };

    if (!branchExists) {
      const main = await api('GET', `/repos/${repo}/git/ref/heads/main`);
      await api('POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: main.object.sha });
      const mainFile = await api('GET', `/repos/${repo}/contents/${WORKFLOW_FILE}?ref=main`);
      await api('PUT', `/repos/${repo}/contents/${WORKFLOW_FILE}`, {
        message: `ci: move the SkillEvaluator pin to v${version} (${MARKER})`,
        content: Buffer.from(planned.text, 'utf8').toString('base64'),
        branch,
        sha: mainFile.sha,
      });
    }
    const pr = await api('POST', `/repos/${repo}/pulls`, {
      title: `ci: move the SkillEvaluator pin to v${version}`,
      head: branch,
      base: 'main',
      body: `${MARKER}: v${version}\nOld pin: v${planned.oldVersion}\nNew pin: v${version}\n`,
    });
    return { status: 'opened', number: pr.number, headSha: pr.head.sha, message: `PASS skill-evaluator open: pull request #${pr.number} for ${branch}` };
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      throw new Error(`${e.message}: PIN_MOVER_TOKEN may have expired or may lack a permission (Contents, Pull requests, Workflows); no pull request was opened`);
    }
    throw e;
  }
}

// evaluate: one dispatched skill-checks run on the branch (the new pin) and one on main (the replaced pin). Each is the newest run of its own
// dispatch, on its own ref and commit, and it must finish within the bound. The clock and the sleep are injected.
export async function evaluateRuns({ api, env, now = Date.now, sleep = defaultSleep, timeoutMs = 30 * 60000, pollMs = 20000 }) {
  const repo = repoOf(env);
  const version = versionOf(env);
  const head = need(env.HEAD_SHA, HEX40, 'HEAD_SHA');
  const branch = `skill-evaluator-pin/v${version}`;
  const runsRoute = `/repos/${repo}/actions/workflows/${WORKFLOW_NAME}/runs?event=workflow_dispatch&per_page=30`;
  const dispatchRoute = `/repos/${repo}/actions/workflows/${WORKFLOW_NAME}/dispatches`;

  async function dispatchAndWait(ref, expectSha) {
    const before = await api('GET', runsRoute);
    const lastId = before.workflow_runs.reduce((m, r) => Math.max(m, r.id), 0);
    await api('POST', dispatchRoute, { ref });
    const deadline = now() + timeoutMs;
    for (;;) {
      const list = await api('GET', runsRoute);
      const run = list.workflow_runs.find((r) => r.id > lastId && r.event === 'workflow_dispatch' && r.head_branch === ref && r.head_sha === expectSha);
      if (run && run.status === 'completed') return run.id;
      if (now() >= deadline) throw new Error(`the ${WORKFLOW_NAME} run on ${ref} did not finish in time`);
      await sleep(pollMs);
    }
  }

  const main = await api('GET', `/repos/${repo}/git/ref/heads/main`);
  const newRunId = await dispatchAndWait(branch, head);
  const oldRunId = await dispatchAndWait('main', main.object.sha);
  return { newRunId, oldRunId };
}

// decide: every fact is read first; a read that fails writes merge=false, and the step fails. Otherwise decideMerge's answer is written once.
export async function decideRun({ gather, writeOutput }) {
  let facts;
  try {
    facts = await gather();
  } catch (e) {
    writeOutput('merge=false');
    return { merge: false, reasons: [`a fact could not be read: ${e.message}`], failed: true };
  }
  const r = decideMerge(facts);
  writeOutput(`merge=${r.merge}`);
  return r;
}

// merge: the squash merge of THAT pull request, at the head SHA that was decided on, so a later push makes GitHub refuse it.
export async function mergePr({ api, env }) {
  const repo = repoOf(env);
  if (typeof env.PR_NUMBER !== 'string' || !/^[1-9]\d*$/.test(env.PR_NUMBER)) throw new Error('PR_NUMBER must be a pull request number');
  const sha = need(env.HEAD_SHA, HEX40, 'HEAD_SHA');
  const answer = await api('PUT', `/repos/${repo}/pulls/${env.PR_NUMBER}/merge`, { sha, merge_method: 'squash' });
  if (!answer || answer.merged !== true) throw new Error(`the merge of #${env.PR_NUMBER} was not confirmed`);
  return { status: 'merged', number: Number(env.PR_NUMBER) };
}

// 47c: the evaluator's own JSON evidence as the rows the no-new-flag rule compares. Pure: no fs, no network, no clock.
// A report that does not hold what the rule needs, or a summary that leaves something out, reads as no evidence (null).
export function evidenceRows(summary, reports) {
  if (!summary || typeof summary !== 'object' || !reports || typeof reports !== 'object') return null;
  const skills = Array.isArray(summary.skills) ? summary.skills : null;
  if (!skills || skills.length === 0 || summary.total !== skills.length) return null;
  const selection = summary.selection;
  const execution = summary.execution;
  if (!selection || typeof selection !== 'object' || !execution || typeof execution !== 'object') return null;

  const rows = [];
  const validators = [];
  for (const skill of skills) {
    const report = skill && typeof skill === 'object' ? reports[skill.report_dir] : undefined;
    if (!report || typeof report !== 'object' || !Array.isArray(report.results)) return null;
    const name = skill.path;
    for (const result of report.results) {
      if (!result || typeof result !== 'object' || !Array.isArray(result.findings) || !Array.isArray(result.incomplete_scans)) return null;
      const validator = result.validator;
      if (result.skipped !== true) validators.push(validator);
      if (result.status !== 'passed') rows.push(['status', name, validator, result.status].join('|'));
      for (const scanner of result.incomplete_scans) rows.push(['incomplete', name, validator, scanner].join('|'));
      for (const f of result.findings) {
        if (!f || typeof f !== 'object') return null;
        rows.push(['finding', name, validator, f.category, f.severity, f.check_name, f.file_path, f.line_number].join('|'));
      }
      const completeness = result.skillspector_completeness;
      if (completeness === undefined) continue;
      if (!completeness || typeof completeness !== 'object' || !Array.isArray(completeness.records) || completeness.omitted_records !== 0) return null;
      for (const record of completeness.records) {
        if (!record || typeof record !== 'object' || record.omitted_exceptions !== 0) return null;
        if (record.ledger_rows_retained !== record.ledger_rows_total) return null;
        if (!Array.isArray(record.ledger_exceptions)) return null;
        for (const e of record.ledger_exceptions) {
          // The static_parse_limit range moved between pins on unchanged text, so its start line is not part of the key.
          const parts = ['partial', name, e.path, e.phase, e.reason_code];
          if (e.reason_code !== 'static_parse_limit') parts.push(e.start_line);
          rows.push(parts.join('|'));
        }
      }
    }
  }
  return { commit: execution.commit, image: execution.image, mode: selection.mode, rows, validators };
}

// The thin CLI: one verb per workflow step. Inputs come from the environment; each output value is checked by its pattern before it is
// written to GITHUB_OUTPUT; the log gets one line per step, and a line never starts with text a workflow command could read.
const VALUE_RE = {
  version: /^(\d+\.\d+\.\d+)?$/,
  word: /^[a-z-]+$/,
  number: /^\d*$/,
  sha: /^([0-9a-f]{40})?$/,
  merge: /^merge=(true|false)$/,
};

export function outputLine(name, value, re) {
  if (!re.test(String(value))) throw new Error(`output ${name} fails its pattern`);
  return `${name}=${value}\n`;
}

// The live fact gather is not built yet (47c wave 2's open item). Until it is, decide refuses, which is what a WATCHED step must do.
async function gatherFacts() {
  throw new Error('the live fact gather is not built yet; the merge decision stays false');
}

export async function runCli(verb, environment, io) {
  if (verb === 'plan') {
    const r = await planLatest();
    for (const line of r.lines) io.log(line);
    if (r.exitCode !== 0) return 1;
    io.writeOutput(outputLine('version', r.version || '', VALUE_RE.version));
    return 0;
  }
  if (verb === 'open') {
    const api = makeApi(environment.PIN_MOVER_TOKEN || '');
    let planned;
    if (environment.PLAN_VERSION) {
      const r = await planLatest();
      if (r.exitCode !== 0 || r.version !== environment.PLAN_VERSION) throw new Error('the plan on main does not match PLAN_VERSION; nothing was opened');
      planned = { text: r.text, oldVersion: r.oldVersion };
    }
    const r = await openPin({ api, env: environment, planned });
    io.log(r.message);
    if (r.status === 'refused') return 1;
    io.writeOutput(outputLine('status', r.status, VALUE_RE.word));
    io.writeOutput(outputLine('pr_number', r.number === undefined ? '' : r.number, VALUE_RE.number));
    io.writeOutput(outputLine('head_sha', r.headSha || '', VALUE_RE.sha));
    return 0;
  }
  if (verb === 'evaluate') {
    const runs = await evaluateRuns({ api: makeApi(environment.GITHUB_TOKEN || ''), env: environment });
    io.log(`PASS skill-evaluator evaluate: new run ${runs.newRunId}, replaced-pin run ${runs.oldRunId}`);
    io.writeOutput(outputLine('new_run_id', runs.newRunId, VALUE_RE.number));
    io.writeOutput(outputLine('old_run_id', runs.oldRunId, VALUE_RE.number));
    return 0;
  }
  if (verb === 'decide') {
    const r = await decideRun({ gather: gatherFacts, writeOutput: (line) => io.writeOutput(outputLine('merge', line.slice('merge='.length), VALUE_RE.merge)) });
    for (const reason of r.reasons) io.log(`${r.merge ? 'PASS' : 'REFUSE'} skill-evaluator decide: ${reason}`);
    return r.failed ? 1 : 0;
  }
  if (verb === 'merge') {
    const r = await mergePr({ api: makeApi(environment.PIN_MOVER_TOKEN || ''), env: environment });
    io.log(`PASS skill-evaluator merge: #${r.number}`);
    return 0;
  }
  throw new Error(`unknown verb "${verb}"; the verbs are plan, open, evaluate, decide and merge`);
}

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && fs.realpathSync.native(process.argv[1]) === fs.realpathSync.native(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) {
  const io = {
    log: (line) => process.stdout.write(`${line}\n`),
    writeOutput: (text) => {
      if (!process.env.GITHUB_OUTPUT) throw new Error('GITHUB_OUTPUT is not set');
      fs.appendFileSync(process.env.GITHUB_OUTPUT, text);
    },
  };
  runCli(process.argv[2], process.env, io)
    .then((code) => { process.exitCode = code; })
    .catch((e) => {
      process.stdout.write(`FAIL pin mover: ${e.message}\n`);
      process.exitCode = 1;
    });
}
