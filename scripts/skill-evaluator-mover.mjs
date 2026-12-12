// 47c: the scheduled SkillEvaluator pin mover's verbs. Every REST call goes through an injected api, so the tests run on fakes: no network,
// no real sleep. The token reaches a verb only through its env, is never printed, and reaches no error text.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPin, decideMerge, parseCaller, planLatest, planMove, readCapped, readCooldownDays, readPlanInputs } from './skill-evaluator-pin.mjs';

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
      // 47c second half, item 2: one finished commit through the Git data API, then the branch ref LAST. A kill before the ref leaves no
      // branch; a kill after it leaves a right branch with no pull request, which the next run opens (the branch file already equals the plan).
      const main = await api('GET', `/repos/${repo}/git/ref/heads/main`);
      const base = await api('GET', `/repos/${repo}/git/commits/${main.object.sha}`);
      const blob = await api('POST', `/repos/${repo}/git/blobs`, { content: planned.text, encoding: 'utf-8' });
      const tree = await api('POST', `/repos/${repo}/git/trees`, { base_tree: base.tree.sha, tree: [{ path: WORKFLOW_FILE, mode: '100644', type: 'blob', sha: blob.sha }] });
      const made = await api('POST', `/repos/${repo}/git/commits`, {
        message: `ci: move the SkillEvaluator pin to v${version} (${MARKER})`,
        tree: tree.sha,
        parents: [main.object.sha],
      });
      await api('POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: made.sha });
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
  // 52f1 U2-2: one shape row per skill and validator: the sorted key names of the result. A field the new release drops, or one the mover
  // does not know, changes it, and decideMerge refuses before any row is counted.
  const shapes = [];
  for (const skill of skills) {
    const report = skill && typeof skill === 'object' ? reports[skill.report_dir] : undefined;
    if (!report || typeof report !== 'object' || !Array.isArray(report.results)) return null;
    const name = skill.path;
    for (const result of report.results) {
      if (!result || typeof result !== 'object' || !Array.isArray(result.findings) || !Array.isArray(result.incomplete_scans)) return null;
      const validator = result.validator;
      shapes.push(['shape', name, validator, Object.keys(result).sort().join(',')].join('|'));
      // 47c bounce F-2: a validator is kept per skill, so a second skill's validator of the same name is a row of its own.
      if (result.skipped !== true) validators.push(`${name}|${validator}`);
      // 47c bounce F-1: the evaluator's failures outside findings. One row per counted item, keyed on the field, the skill and the validator,
      // never the text (the gate text holds ranges that moved between pins). An absent field reads as it does on the real reports; a field in
      // any other shape is no evidence.
      let countedOk = true;
      for (const [field, value] of [
        ['gate_failures', result.gate_failures],
        ['tier1_unscanned_paths', result.tier1_unscanned_paths],
        ['legacy.errors', result.legacy ? result.legacy.errors : undefined],
        ['legacy.warnings', result.legacy ? result.legacy.warnings : undefined],
      ]) {
        if (value === undefined) continue;
        if (!Array.isArray(value) || value.some((x) => typeof x !== 'string')) { countedOk = false; break; }
        // 52f1 U2-1: the key is the text with every run of digits masked. A replaced finding at the same count is a new row; a moved range
        // (the same text with other digits) is not, so the real pair stays clean.
        for (const item of value) rows.push(['counted', field, name, validator, item.replace(/\d+/g, '#')].join('|'));
      }
      if (!countedOk) return null;
      if (result.status !== 'passed') rows.push(['status', name, validator, result.status].join('|'));
      for (const scanner of result.incomplete_scans) rows.push(['incomplete', name, validator, scanner].join('|'));
      for (const f of result.findings) {
        if (!f || typeof f !== 'object') return null;
        rows.push(['finding', name, validator, f.category, f.severity, f.check_name, f.file_path, f.line_number].join('|'));
      }
      const completeness = result.skillspector_completeness;
      if (completeness === undefined) continue;
      validators.push(`completeness|${name}|${validator}`); // F-2: the block itself is a thing that must not vanish unread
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
  return { commit: execution.commit, image: execution.image, mode: selection.mode, rows, validators, shapes };
}

// The thin CLI: one verb per workflow step. Inputs come from the environment; each output value is checked by its pattern before it is
// written to GITHUB_OUTPUT; the log gets one line per step, and a line never starts with text a workflow command could read.
const VALUE_RE = {
  version: /^(\d+\.\d+\.\d+)?$/,
  word: /^[a-z-]+$/,
  number: /^\d*$/,
  sha: /^([0-9a-f]{40})?$/,
  merge: /^(true|false)$/,
};

export function outputLine(name, value, re) {
  if (!re.test(String(value))) throw new Error(`output ${name} fails its pattern`);
  return `${name}=${value}\n`;
}

// 47c second half, item 1: the decide step's reading. Every fact is read through the injected api, evidence and plan source. A read that
// fails throws; nothing here turns a missing answer into a value that could pass. The shape it returns is decideMerge's input.
const WORKFLOW_PATH = '.github/workflows/skill-checks.yml';
const REPORT_DIR_RE = /^skill-\d{3}$/;
const PAGE = 100;
const MAX_PAGES = 30;
const imageOf = (digest) => `ghcr.io/nvidia/skillevaluator-tier1@sha256:${digest}`;

function decodeContent(answer) {
  if (!answer || typeof answer.content !== 'string') throw new Error('a contents answer carried no content');
  return Buffer.from(answer.content, 'base64').toString('utf8');
}

async function listPages(api, route) {
  const out = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const rows = await api('GET', `${route}${route.includes('?') ? '&' : '?'}per_page=${PAGE}&page=${page}`);
    if (!Array.isArray(rows)) throw new Error(`${route} did not answer a list`);
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
  throw new Error(`${route} runs past ${MAX_PAGES} pages; the read is refused`);
}

// The evidence of one dispatch, read from disk: summary.json, then each skill's report. A report folder is named only by the skill-NNN form.
export function readEvidenceDir(dir) {
  const summary = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
  const reports = {};
  const skills = Array.isArray(summary.skills) ? summary.skills : [];
  for (const skill of skills) {
    if (!skill || typeof skill.report_dir !== 'string' || !REPORT_DIR_RE.test(skill.report_dir)) {
      throw new Error('a skill names a report_dir that is not the skill-NNN form');
    }
    reports[skill.report_dir] = JSON.parse(fs.readFileSync(path.join(dir, skill.report_dir, 'skillevaluator-tier1.json'), 'utf8'));
  }
  return { summary, reports };
}

export async function gatherFacts({
  api,
  env,
  readEvidence = readEvidenceDir,
  readPlan = readPlanInputs,
  cooldownDays = readCooldownDays(WORKFLOW_PATH),
  now = Date.now,
  sleep = defaultSleep,
  pollMs = 20000,
  timeoutMs = 40 * 60000,
}) {
  const repo = repoOf(env);
  const version = versionOf(env);
  const head = need(env.HEAD_SHA, HEX40, 'HEAD_SHA');
  const number = env.PR_NUMBER;
  if (typeof number !== 'string' || !/^[1-9]\d*$/.test(number)) throw new Error('PR_NUMBER must be a pull request number');
  const branch = `skill-evaluator-pin/v${version}`;

  // The pull request, its one commit and its files. Its head must be the commit the run was asked about.
  const pull = await api('GET', `/repos/${repo}/pulls/${number}`);
  if (!pull || !pull.head || pull.head.sha !== head) throw new Error(`pull request #${number}'s head is not HEAD_SHA`);
  const commit = await api('GET', `/repos/${repo}/commits/${head}`);
  const parents = Array.isArray(commit.parents) ? commit.parents.map((p) => p && p.sha) : [];
  const files = (await listPages(api, `/repos/${repo}/pulls/${number}/files`)).map((f) => f && f.filename);
  const pr = {
    state: pull.state,
    headRef: pull.head.ref,
    headSha: pull.head.sha,
    headRepo: pull.head.repo ? pull.head.repo.full_name : undefined,
    parents,
    baseRef: pull.base ? pull.base.ref : undefined,
    author: pull.user ? pull.user.login : undefined,
    body: pull.body,
    files,
  };

  // The required checks: every context the default branch's ruleset names. None is an empty list, which decideMerge refuses.
  // 47c bounce F-3: every page of the rules is read, and a rule or a context that cannot be read is a failed read, never a dropped name.
  const rules = await listPages(api, `/repos/${repo}/rules/branches/main`);
  const requiredChecks = [];
  for (const rule of rules) {
    if (!rule || rule.type !== 'required_status_checks') continue;
    const contexts = rule.parameters ? rule.parameters.required_status_checks : undefined;
    if (!Array.isArray(contexts)) throw new Error('a required_status_checks rule has no readable list of checks (fail closed)');
    for (const c of contexts) {
      if (!c || typeof c.context !== 'string') throw new Error('a required check names no readable context (fail closed)');
      if (!requiredChecks.includes(c.context)) requiredChecks.push(c.context);
    }
  }

  // The check runs at the head, polled until each required name has a run and none is unfinished, or the deadline passes.
  const wanted = new Set(requiredChecks);
  async function readChecks() {
    const raw = [];
    let total = null;
    let seen = 0;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = await api('GET', `/repos/${repo}/commits/${head}/check-runs?per_page=${PAGE}&filter=all&page=${page}`);
      if (!body || !Array.isArray(body.check_runs) || !Number.isInteger(body.total_count)) throw new Error('the check runs did not answer a list');
      total = body.total_count;
      seen += body.check_runs.length;
      for (const run of body.check_runs) if (wanted.has(run.name)) raw.push(run);
      if (body.check_runs.length < PAGE) break;
    }
    if (seen < total) throw new Error(`the check runs read ${seen} of ${total}; short of total_count`);
    const entries = [];
    for (const c of raw) {
      let one = null;
      if (c.check_suite && Number.isInteger(c.check_suite.id)) {
        const runs = await api('GET', `/repos/${repo}/actions/runs?check_suite_id=${c.check_suite.id}`);
        const list = runs && Array.isArray(runs.workflow_runs) ? runs.workflow_runs : [];
        one = list.length === 1 ? list[0] : null;
      }
      entries.push({
        name: c.name,
        status: c.status,
        conclusion: c.conclusion,
        headSha: c.head_sha,
        event: one ? one.event : undefined,
        runStatus: one ? one.status : undefined,
        runConclusion: one ? one.conclusion : undefined,
        runHeadSha: one ? one.head_sha : undefined,
      });
    }
    return entries;
  }
  const deadline = now() + timeoutMs;
  let checks;
  for (;;) {
    checks = await readChecks();
    const named = new Set(checks.map((c) => c.name));
    const absent = requiredChecks.some((n) => !named.has(n));
    const unfinished = checks.some((c) => c.status !== 'completed');
    if ((!absent && !unfinished) || now() >= deadline) break;
    await sleep(pollMs);
  }

  // The bundle: the pin file at the head must equal planMove's text built from the pin file at the head's ONLY parent, and pass checkPin.
  const oldText = parents.length === 1 ? decodeContent(await api('GET', `/repos/${repo}/contents/${WORKFLOW_PATH}?ref=${parents[0]}`)) : null;
  const headText = decodeContent(await api('GET', `/repos/${repo}/contents/${WORKFLOW_PATH}?ref=${head}`));
  const planInputs = await readPlan(version);
  const planned = oldText ? planMove({ workflowText: oldText, version, ...planInputs, cooldownDays, now: now() }) : { ok: false, text: null };
  const bundleOk = Boolean(planned.ok && planned.text === headText && checkPin({ workflowText: headText, tagCommit: planInputs.tagCommit, bundleText: planInputs.bundleText }).ok);
  const expected = {
    headRef: branch,
    repo,
    author: env.MOVER_AUTHOR,
    marker: `${MARKER}: v${version}`,
    oldImage: oldText ? imageOf(parseCaller(oldText).digest) : undefined,
    newImage: planned.ok ? imageOf(parseCaller(planned.text).digest) : undefined,
  };

  // The two evaluations: each dispatch's run, then its evidence read whole.
  async function side(runId, dirEnv, expectSha) {
    if (typeof runId !== 'string' || !/^\d+$/.test(runId)) throw new Error('a run id must be digits');
    if (typeof env[dirEnv] !== 'string' || env[dirEnv] === '') throw new Error(`${dirEnv} is missing`);
    const run = await api('GET', `/repos/${repo}/actions/runs/${runId}`);
    if (!run || run.path !== WORKFLOW_PATH || run.event !== 'workflow_dispatch') throw new Error(`run ${runId} is not a skill-checks dispatch`);
    // 47c bounce F-9: the run must have been dispatched on the commit it is judged for (the parent for the replaced pin, the head for the new one).
    if (run.head_sha !== expectSha) throw new Error(`run ${runId}'s head_sha is not the commit it was asked about (fail closed)`);
    const bundle = readEvidence(env[dirEnv]);
    const rows = evidenceRows(bundle.summary, bundle.reports);
    if (!rows) throw new Error(`the evidence of run ${runId} cannot be read whole`);
    return { status: run.status, conclusion: run.conclusion, commit: rows.commit, image: rows.image, mode: rows.mode, rows: rows.rows, validators: rows.validators, shapes: rows.shapes };
  }
  const evaluation = {
    old: await side(env.OLD_RUN_ID, 'OLD_EVIDENCE_DIR', parents[0]),
    new: await side(env.NEW_RUN_ID, 'NEW_EVIDENCE_DIR', head),
  };

  return {
    now: now(),
    cooldownDays,
    oldVersion: oldText ? parseCaller(oldText).version : undefined,
    newVersion: version,
    release: planInputs.release,
    bundleOk,
    requiredChecks,
    checks,
    evaluation,
    pr,
    expected,
  };
}

// 47c bounce F-5: a log line is one line. Every control character is escaped, so no text from a file or an answer starts a new line.
// 52f1 F-5 (N2): the runner reads a workflow command opener, ##[, anywhere in a line, not only at its start, so the opener is escaped too
// (its second # becomes the escape #, which the runner does not read as the opener).
// 52f1 U2-4, U2-5: the one sentence a verb gives when its token is empty. It names the secret and says nothing was done; no request is made.
export function missingTokenMessage(name) {
  return `FAIL pin mover: ${name} is missing or empty; nothing was done, and no request was made`;
}

export function oneLine(text) {
  return String(text)
    .replace(/[\u0000-\u001f\u007f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
    .replace(/##\[/g, '#\\u0023[');
}

export async function runCli(verb, environment, sink) {
  const io = { ...sink, log: (line) => sink.log(oneLine(line)) };
  if (verb === 'plan') {
    const r = await planLatest();
    for (const line of r.lines) io.log(line);
    if (r.exitCode !== 0) return 1;
    io.writeOutput(outputLine('version', r.version || '', VALUE_RE.version));
    return 0;
  }
  if (verb === 'open') {
    // 52f1 U2-5: the token is looked at first, before the plan is read, so a week with no token names the secret in every case.
    if (!environment.PIN_MOVER_TOKEN) {
      io.log(missingTokenMessage('PIN_MOVER_TOKEN'));
      return 1;
    }
    const api = makeApi(environment.PIN_MOVER_TOKEN);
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
    const gather = io.gather || (() => gatherFacts({ api: makeApi(environment.GITHUB_TOKEN || ''), env: environment }));
    const r = await decideRun({ gather, writeOutput: (line) => io.writeOutput(outputLine('merge', line.slice('merge='.length), VALUE_RE.merge)) });
    for (const reason of r.reasons) io.log(`${r.merge ? 'PASS' : 'REFUSE'} skill-evaluator decide: ${reason}`);
    return r.failed ? 1 : 0;
  }
  if (verb === 'merge') {
    // 52f1 U2-4: the merge runs with the workflow's GITHUB_TOKEN. An empty token refuses first, before any request.
    if (!environment.GITHUB_TOKEN) {
      io.log(missingTokenMessage('GITHUB_TOKEN'));
      return 1;
    }
    const r = await mergePr({ api: makeApi(environment.GITHUB_TOKEN), env: environment });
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
      process.stdout.write(`${oneLine(`FAIL pin mover: ${e.message}`)}\n`);
      process.exitCode = 1;
    });
}
