#!/usr/bin/env node
// Checks the NVIDIA/SkillEvaluator reusable-workflow pin in a caller workflow: the commit in its uses: line must be the
// commit its own version comment names (or that release's bundle commit), and its image digest must be the digest that
// release's bundle ships. A source that cannot be read fails the check closed, never passes it. Node built-ins only.
// --move (29qo) writes that pin pair from one upstream release, and only when every refusal in planMove passes; it reads
// public upstream files with no token. Written to be copied to other repositories as it stands: nothing in it names a
// repository but the upstream it reads.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'NVIDIA/SkillEvaluator';
const DEFAULT_WORKFLOW = '.github/workflows/skill-checks.yml';
const TIMEOUT_MS = 30000;
const MAX_BODY_BYTES = 256 * 1024; // 29qo: a body over this is unreadable, so it is never read to the end
const RELEASE_LIST_BYTES = 1024 * 1024; // 47c second half: the release list of 18 releases is ~292 KB; its own bound, measured 2026-12-11
const DAY_MS = 86400000;
const MIN_COOLDOWN_DAYS = 7; // the law's floor: a release at least 7 days old (AGENTS.md §GitHub CARVE-OUT (2))
const USER_AGENT = 'skill-evaluator-pin'; // a generic client name: no house identity goes to an outside service
const SHA_RE = /^[0-9a-f]{40}$/;
const DIGEST_RE = /^[0-9a-f]{64}$/;
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const USES_RE = /^[ \t]*uses:[ \t]*NVIDIA\/SkillEvaluator\/\.github\/workflows\/evaluate-skills\.yml@([^\s#]+)(?:[ \t]+(#[^\r\n]*))?[ \t]*\r?$/m;
const VERSION_COMMENT_RE = /#[ \t]*v(\d+\.\d+\.\d+)[ \t]*$/;
const IMAGE_RE = /^[ \t]*image:[ \t]*ghcr\.io\/nvidia\/skillevaluator-tier1@sha256:([0-9a-f]{64})(?:[ \t]+(#[^\r\n]*))?[ \t]*\r?$/m; // 29iz: anchored as USES_RE is; 29jf: and ends where USES_RE ends; 29jk: a comment needs whitespace before its #, as YAML requires
// 29qo: the same grammar as USES_RE and IMAGE_RE, global, with the whole line captured so --move can rewrite it in place.
const USES_LINE_G = /^([ \t]*uses:[ \t]*NVIDIA\/SkillEvaluator\/\.github\/workflows\/evaluate-skills\.yml@)([^\s#]+)([^\r\n]*)(\r?)$/gm;
const IMAGE_LINE_G = /^([ \t]*image:[ \t]*ghcr\.io\/nvidia\/skillevaluator-tier1@sha256:)([0-9a-f]{64})((?:[ \t]+#[^\r\n]*)?[ \t]*)(\r?)$/gm;
const COOLDOWN_LINE_G = /^[ \t]*default-days:[ \t]*(\d+)[ \t]*\r?$/gm;
const DEPENDABOT_ITEM_G = /^[ \t]*-[ \t]+package-ecosystem:[ \t]*([^\s#]+)/gm;

const USAGE = [
  'usage: node scripts/skill-evaluator-pin.mjs [workflow.yml]',
  '       node scripts/skill-evaluator-pin.mjs --move <vX.Y.Z|X.Y.Z> [workflow.yml]',
  '       node scripts/skill-evaluator-pin.mjs --plan-latest [workflow.yml]',
  '  Checks the SkillEvaluator reusable-workflow pin of a caller workflow (default ' + DEFAULT_WORKFLOW + ').',
  '  --plan-latest prints the plan for the newest final release of the same MAJOR, and writes nothing.',
  '  Its uses: commit and image digest must match the release its version comment names. Reads only public upstream files.',
  '  --move writes the uses: commit (the release tag commit) and the image digest (the release bundle) from one release,',
  '  and writes nothing unless every check passes; the cooldown comes from ../dependabot.yml, relative to the workflow folder.',
  '  example: node scripts/skill-evaluator-pin.mjs ' + DEFAULT_WORKFLOW,
  '  example: node scripts/skill-evaluator-pin.mjs --move v1.2.1 ' + DEFAULT_WORKFLOW,
  '  report a problem at the issue tracker of the repository this script lives in.',
  '',
].join('\n');

const short = (value) => value.slice(0, 12);

function parseUses(text) {
  const m = USES_RE.exec(text);
  if (!m) return { sha: null, version: null };
  const sha = SHA_RE.test(m[1]) ? m[1] : null;
  const c = m[2] ? VERSION_COMMENT_RE.exec(m[2]) : null;
  return { sha, version: c ? c[1] : null };
}

export function parseCaller(text) {
  const digest = IMAGE_RE.exec(text);
  return { ...parseUses(text), digest: digest && DIGEST_RE.test(digest[1]) ? digest[1] : null };
}

function parseBundle(text) {
  const digest = IMAGE_RE.exec(text);
  return { sha: parseUses(text).sha, digest: digest && DIGEST_RE.test(digest[1]) ? digest[1] : null };
}

// 45c2: the SHAPE of a caller's pin pair, by the same grammar as checkPin (USES_LINE_G, IMAGE_LINE_G, SHA_RE, VERSION_COMMENT_RE).
// It asks nothing of the network: whether the pair matches the release it names is the bare check's and the skill-pin job's.
export function pinPairShape(text) {
  const problems = [];
  const uses = [...text.matchAll(USES_LINE_G)];
  const images = [...text.matchAll(IMAGE_LINE_G)];
  if (uses.length !== 1) problems.push(`the caller has ${uses.length} uses: line(s) for evaluate-skills.yml; exactly one is needed`);
  else {
    const [, , token, tail] = uses[0];
    if (!SHA_RE.test(token)) problems.push('the uses: ref is not a 40-hex commit');
    if (!VERSION_COMMENT_RE.test(tail)) problems.push('the uses: line has no "# vX.Y.Z" version comment');
  }
  if (images.length !== 1) problems.push(`the caller has ${images.length} image: line(s) for the tier-1 image; exactly one is needed`);
  return { ok: problems.length === 0, problems };
}

// Pure check. Returns { ok, problems }: ok only when every problem list is empty.
export function checkPin({ workflowText, tagCommit, bundleText }) {
  const problems = [];
  const caller = parseCaller(workflowText);
  if (!caller.sha) problems.push('no uses: line pins NVIDIA/SkillEvaluator evaluate-skills.yml to a 40-hex commit');
  if (!caller.version) problems.push('the uses: line has no same-line "# vX.Y.Z" version comment');
  if (!caller.digest) problems.push('no image: line pins ghcr.io/nvidia/skillevaluator-tier1 to a sha256 digest');
  if (!tagCommit) problems.push('the tag commit could not be read (fail closed)');
  if (!bundleText) problems.push('the release bundle could not be read (fail closed)');
  const bundle = bundleText ? parseBundle(bundleText) : null;
  if (bundle && (!bundle.sha || !bundle.digest)) problems.push('the release bundle names no workflow commit or no image digest (fail closed)');
  if (caller.sha && tagCommit && bundle && bundle.sha && caller.sha !== tagCommit && caller.sha !== bundle.sha) {
    problems.push(`uses: pins ${short(caller.sha)}, but v${caller.version} is ${short(tagCommit)} and its release bundle pins ${short(bundle.sha)}`);
  }
  if (caller.digest && bundle && bundle.digest && caller.digest !== bundle.digest) {
    problems.push(`image digest sha256:${short(caller.digest)}, but v${caller.version} ships sha256:${short(bundle.digest)}`);
  }
  return { ok: problems.length === 0, problems };
}

// 29qo: the release.json of one bundle. Its workflow_ref is a 40-hex commit; its image is a reference ending in a
// sha256 digest (or the bare digest). Anything else is malformed, and the caller refuses.
export function parseReleaseJson(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const ref = typeof data.workflow_ref === 'string' && SHA_RE.test(data.workflow_ref) ? data.workflow_ref : null;
  const image = typeof data.image === 'string' ? /(?:^|@sha256:)([0-9a-f]{64})$/.exec(data.image) : null;
  return ref && image ? { workflowRef: ref, digest: image[1] } : null;
}

// 29qo: the one default-days value inside the github-actions entry's own block (from its item line to the next item); a
// missing, duplicated or value-less entry is no reading, and another ecosystem's value is never taken.
export function parseCooldownDays(text) {
  if (!text) return null;
  const items = [...text.matchAll(DEPENDABOT_ITEM_G)];
  const blocks = items.map((m, i) => ({
    ecosystem: m[1],
    body: text.slice(m.index, i + 1 < items.length ? items[i + 1].index : text.length),
  }));
  const own = blocks.filter((b) => b.ecosystem === 'github-actions');
  if (own.length !== 1) return null;
  const values = [...own[0].body.matchAll(COOLDOWN_LINE_G)].map((m) => Number(m[1]));
  return values.length === 1 ? values[0] : null;
}

// 29qo: a response body read as chunks, refused past its bound. Pure over any async iterable of chunks.
export async function readCapped(chunks, bound = MAX_BODY_BYTES) {
  const parts = [];
  let total = 0;
  for await (const chunk of chunks) {
    total += chunk.byteLength;
    if (total > bound) return null;
    parts.push(Buffer.from(chunk));
  }
  return Buffer.concat(parts).toString('utf8');
}

// 29qo: every decision of --move, pure. It refuses (ok false, text null) on any problem, and it returns the planned
// text only when that text itself passes the bare check. Callers pass what they read; nothing here reads a file or a URL.
export function planMove({ workflowText, version, release, bundleText, releaseJsonText, tagCommit, blobAtTag, blobAtRef, cooldownDays, now }) {
  const problems = [];
  if (!VERSION_RE.test(String(version))) problems.push(`version "${version}" is not X.Y.Z`);
  if (problems.length) return { ok: false, text: null, problems };
  const label = `v${version}`;

  // The release: readable, neither a draft nor a prerelease, and past the cooldown.
  const cooldownOk = Number.isInteger(cooldownDays) && cooldownDays >= 0;
  if (!cooldownOk) problems.push('the cooldown is not readable from .github/dependabot.yml (fail closed)');
  if (!release) {
    problems.push(`the release ${label} could not be read (fail closed)`);
  } else if (release.draft === true || release.prerelease === true) {
    problems.push(`${label} is a draft or a prerelease`);
  } else if (release.draft !== false || release.prerelease !== false) {
    problems.push(`${label}'s draft and prerelease flags are not readable as false`);
  } else {
    const published = Date.parse(String(release.published_at));
    if (!Number.isFinite(published)) problems.push(`${label}'s published_at is not a date`);
    else if (cooldownOk && Number.isFinite(now) && now - published < cooldownDays * DAY_MS) {
      problems.push(`${label} was published ${Math.floor((now - published) / DAY_MS)} day(s) ago, under the ${cooldownDays}-day cooldown`);
    }
  }

  // The bundle and release.json must be one release's pair.
  const bundle = bundleText ? parseBundle(bundleText) : null;
  if (!bundleText) problems.push('the release bundle could not be read (fail closed)');
  else if (!bundle.sha || !bundle.digest) problems.push('the release bundle names no workflow commit or no image digest (fail closed)');
  if (!releaseJsonText) problems.push('release.json could not be read (fail closed)');
  const rj = releaseJsonText ? parseReleaseJson(releaseJsonText) : null;
  if (releaseJsonText && !rj) problems.push('release.json is malformed: workflow_ref must be 40 hex and image must end in a sha256 digest');
  if (bundle && bundle.sha && rj && bundle.sha !== rj.workflowRef) {
    problems.push(`the bundle's uses: commit ${short(bundle.sha)} is not release.json's workflow_ref ${short(rj.workflowRef)}`);
  }
  if (bundle && bundle.digest && rj && bundle.digest !== rj.digest) {
    problems.push(`the bundle's image digest sha256:${short(bundle.digest)} is not release.json's image digest sha256:${short(rj.digest)}`);
  }

  // The tag commit, and the evaluate-skills.yml blob at it and at workflow_ref: pinning the tag is safe only when they match.
  if (!tagCommit) problems.push('the tag commit could not be read (fail closed)');
  if (!SHA_RE.test(blobAtTag || '')) problems.push('evaluate-skills.yml could not be read at the tag commit (fail closed)');
  if (!SHA_RE.test(blobAtRef || '')) problems.push('evaluate-skills.yml could not be read at workflow_ref (fail closed)');
  else if (SHA_RE.test(blobAtTag || '') && blobAtTag !== blobAtRef) {
    problems.push(`evaluate-skills.yml differs: blob ${short(blobAtTag)} at the tag commit, ${short(blobAtRef)} at workflow_ref`);
  }

  // The caller: exactly one uses: line and exactly one image: line to rewrite.
  const usesLines = [...workflowText.matchAll(USES_LINE_G)].length;
  const imageLines = [...workflowText.matchAll(IMAGE_LINE_G)].length;
  if (usesLines !== 1) problems.push(`the caller has ${usesLines} uses: line(s) for evaluate-skills.yml; exactly one is needed`);
  if (imageLines !== 1) problems.push(`the caller has ${imageLines} image: line(s) for the tier-1 image; exactly one is needed`);

  if (problems.length) return { ok: false, text: null, problems };

  // One planned text: the uses: commit becomes the tag commit with its version comment, the image digest becomes the
  // bundle's; every other byte, including line endings and the image line's own comment, is kept.
  const text = workflowText
    .replace(USES_LINE_G, (line, head, token, tail, cr) => `${head}${tagCommit} # v${version}${cr}`)
    .replace(IMAGE_LINE_G, (line, head, digest, tail, cr) => `${head}${bundle.digest}${tail}${cr}`);
  const check = checkPin({ workflowText: text, tagCommit, bundleText });
  if (!check.ok) {
    return { ok: false, text: null, problems: check.problems.map((p) => `the planned file would not pass the bare check: ${p}`) };
  }
  return { ok: true, text, problems: [] };
}

// 45c2: the merge decision of CARVE-OUT (2) of AGENTS.md §GitHub (card BB-753; design scratchpad/45c/mover-design.md). Pure: nothing
// here reads a file, the network or the clock, so `now` is passed in. Every condition must hold; each failed one adds its own reason.
// The evaluation is judged by its rows, never by its conclusion alone: a failure with readable rows is not a refusal by itself.
const RUN_EVENTS = new Set(['push', 'pull_request', 'pull_request_review', 'pull_request_target', 'deployment', 'deployment_status']);
const HEX40 = /^[0-9a-f]{40}$/;
const WORKFLOW_FILE = '.github/workflows/skill-checks.yml';

// One check run is a pass only on its own event, completed and successful as a run, and on the PR head commit (checks and runs alike).
function checkRunOk(c, head) {
  return c.status === 'completed' && c.conclusion === 'success' && RUN_EVENTS.has(c.event)
    && c.runStatus === 'completed' && c.runConclusion === 'success' && head !== null && c.headSha === head && c.runHeadSha === head;
}

function countRows(rows) {
  const counts = new Map();
  for (const key of rows) counts.set(key, (counts.get(key) || 0) + 1);
  return counts;
}

export function decideMerge(input) {
  const { now, cooldownDays, oldVersion, newVersion, release, bundleOk, requiredChecks, checks, evaluation, pr, expected } = input && typeof input === 'object' ? input : {};
  const reasons = [];
  // 47c bounce F-4: the seven-day floor is in the machine, not only in the file that happens to carry it.
  const cooldownValid = Number.isInteger(cooldownDays) && cooldownDays >= MIN_COOLDOWN_DAYS;
  if (!cooldownValid) reasons.push(`the cooldown is under the ${MIN_COOLDOWN_DAYS}-day floor, or is not an integer (fail closed)`);
  if (!Number.isFinite(now)) reasons.push('the clock is not finite (fail closed)');
  if (!release || typeof release !== 'object') {
    reasons.push('the release could not be read (fail closed)');
  } else {
    if (release.draft === true || release.prerelease === true) reasons.push('the release is a draft or a prerelease');
    else if (release.draft !== false || release.prerelease !== false) reasons.push("the release's draft and prerelease flags are not literally false (fail closed)");
    const published = Date.parse(String(release.published_at));
    if (!Number.isFinite(published)) reasons.push("the release's published_at is not a date (fail closed)");
    else if (cooldownValid && Number.isFinite(now) && now - published < cooldownDays * DAY_MS) {
      reasons.push(`the release was published ${Math.floor((now - published) / DAY_MS)} day(s) ago, under the ${cooldownDays}-day cooldown`);
    }
  }
  if (bundleOk !== true) reasons.push('the bundle check did not pass literally true (fail closed)');

  if (!VERSION_RE.test(String(oldVersion)) || !VERSION_RE.test(String(newVersion))) {
    reasons.push(`the versions are not both X.Y.Z (old "${oldVersion}", new "${newVersion}")`);
  } else if (oldVersion.split('.')[0] !== newVersion.split('.')[0]) {
    reasons.push(`a MAJOR change (${oldVersion} to ${newVersion}) waits for a person`);
  }

  const head = pr && typeof pr === 'object' && typeof pr.headSha === 'string' ? pr.headSha : null;
  if (!Array.isArray(requiredChecks) || requiredChecks.length === 0) {
    reasons.push('the required checks list is missing or empty (fail closed)');
  } else if (!Array.isArray(checks)) {
    reasons.push('the check list could not be read (fail closed)');
  } else {
    for (const name of requiredChecks) {
      const runs = checks.filter((c) => c && c.name === name);
      if (runs.length === 0) {
        reasons.push(`required check ${name} has no run at the head`);
      } else {
        const bad = runs.find((c) => !checkRunOk(c, head));
        if (bad) {
          reasons.push(`required check ${name} has a run that is not a success on the head commit: ${JSON.stringify({ event: bad.event, status: bad.status, conclusion: bad.conclusion, runStatus: bad.runStatus, runConclusion: bad.runConclusion })}`);
        }
      }
    }
  }

  // The evaluation is two runs of the evaluator, the replaced pin and the new one. Both must have finished, and their rows are compared by count.
  const sides = evaluation && typeof evaluation === 'object' ? evaluation : null;
  const old = sides && sides.old && typeof sides.old === 'object' ? sides.old : null;
  const nw = sides && sides.new && typeof sides.new === 'object' ? sides.new : null;
  if (!sides) reasons.push('the evaluation is absent (fail closed)');
  if (sides && !old) reasons.push('the old evaluation is absent (fail closed)');
  if (sides && !nw) reasons.push('the new evaluation is absent (fail closed)');
  for (const [label, side] of [['old', old], ['new', nw]]) {
    if (!side) continue;
    if (side.status !== 'completed') reasons.push(`the ${label} evaluation has not completed (status ${side.status})`);
    if (side.conclusion !== 'success' && side.conclusion !== 'failure') {
      reasons.push(`the ${label} evaluation conclusion ${side.conclusion} is neither success nor failure (fail closed)`);
    }
    if (side.mode !== 'all') reasons.push(`the ${label} evaluation ran in mode ${side.mode}, not all`);
    if (!Array.isArray(side.rows) || !Array.isArray(side.validators)) {
      reasons.push(`the ${label} evaluation rows and validators are not readable as arrays (fail closed)`);
    }
  }
  if (nw && pr && typeof pr === 'object' && nw.commit !== pr.headSha) {
    reasons.push(`the new evaluation ran at ${nw.commit}, not the PR head ${pr.headSha}`);
  }
  if (old && pr && typeof pr === 'object' && !(Array.isArray(pr.parents) && pr.parents.length === 1 && pr.parents[0] === old.commit)) {
    reasons.push('the PR head is not exactly one commit on top of the replaced pin: its parent is not the old evaluation commit');
  }
  if (old && expected && typeof expected === 'object' && old.image !== expected.oldImage) {
    reasons.push(`the old evaluation ran image ${old.image}, not ${expected.oldImage}`);
  }
  if (nw && expected && typeof expected === 'object' && nw.image !== expected.newImage) {
    reasons.push(`the new evaluation ran image ${nw.image}, not ${expected.newImage}`);
  }
  if (old && nw && Array.isArray(old.rows) && Array.isArray(nw.rows)) {
    const before = countRows(old.rows);
    for (const [key, n] of countRows(nw.rows)) {
      const extra = n - (before.get(key) || 0);
      if (extra > 0) reasons.push(`the new evaluation raises a new row the replaced pin does not raise (${extra} more): ${key}`);
    }
  }
  // 52f1 U2-3: a replaced pin that concluded success and a new pin that concluded failure is a worse outcome, whatever the rows say.
  if (old && nw && old.conclusion === 'success' && nw.conclusion === 'failure') {
    reasons.push('the new evaluation concluded failure where the replaced pin concluded success (fail closed)');
  }
  // 52f1 U2-2: the two evaluations must report the same result shape per skill and validator; a shape the other side lacks is refused by name.
  if (old && nw && (!Array.isArray(old.shapes) || !Array.isArray(nw.shapes))) {
    reasons.push('the result shapes are not readable as arrays on both sides (fail closed)');
  } else if (old && nw) {
    const oldShapes = new Set(old.shapes);
    const newShapes = new Set(nw.shapes);
    for (const s of oldShapes) if (!newShapes.has(s)) reasons.push(`a result shape the replaced pin had is not in the new evaluation: ${s}`);
    for (const s of newShapes) if (!oldShapes.has(s)) reasons.push(`a result shape the new evaluation has is not in the replaced pin's: ${s}`);
  }
  if (old && nw && Array.isArray(old.validators) && Array.isArray(nw.validators)) {
    for (const v of old.validators) {
      if (!nw.validators.includes(v)) reasons.push(`validator ${v} ran on the replaced pin and not on the new one`);
    }
  }

  if (!pr || typeof pr !== 'object' || !expected || typeof expected !== 'object') {
    reasons.push('the pull request could not be read (fail closed)');
  } else {
    if (!(typeof pr.headSha === 'string' && HEX40.test(pr.headSha))) reasons.push('the PR head SHA is not 40 hex (fail closed)');
    if (pr.state !== 'open') reasons.push(`the pull request is ${pr.state}, not open`);
    if (pr.headRef !== expected.headRef) reasons.push(`the headRef is ${pr.headRef}, not ${expected.headRef}`);
    if (pr.headRepo !== expected.repo) reasons.push(`the head repository is ${pr.headRepo}, not ${expected.repo}`);
    if (pr.baseRef !== 'main') reasons.push(`the base is ${pr.baseRef}, not main`);
    if (pr.author !== expected.author) reasons.push(`the author is ${pr.author}, not ${expected.author}`);
    if (typeof pr.body !== 'string' || !pr.body.includes(expected.marker)) reasons.push('the body does not carry the mover marker');
    const files = Array.isArray(pr.files) ? pr.files : null;
    if (!files || files.length !== 1 || files[0] !== WORKFLOW_FILE) {
      reasons.push(`the pull request touches files other than ${WORKFLOW_FILE}: ${JSON.stringify(files)}`);
    }
  }

  return { merge: reasons.length === 0, reasons };
}

// 45c2: the newest release --plan-latest may take: a final release (draft and prerelease literally false), the same MAJOR as the
// current pin, and newer than it. Compared by numbers, never by text. Pure over the list it is handed.
// 47c second half: with a cooldown (an integer, in days) a release still inside it is skipped, and a release whose publish time or
// clock cannot be read counts as inside. Without one, the newest is picked as before; planMove still refuses an unreadable cooldown.
export function pickLatest(releases, currentVersion, { now, cooldownDays } = {}) {
  if (!Array.isArray(releases) || !VERSION_RE.test(String(currentVersion))) return null;
  const [major, minor, patch] = currentVersion.split('.').map(Number);
  let best = null;
  for (const release of releases) {
    const m = /^v?(\d+\.\d+\.\d+)$/.exec(String(release && release.tag_name));
    if (!m || release.draft !== false || release.prerelease !== false) continue;
    const [a, b, c] = m[1].split('.').map(Number);
    if (a !== major || !(b > minor || (b === minor && c > patch))) continue;
    if (Number.isInteger(cooldownDays) && insideCooldown(release, now, cooldownDays)) continue;
    if (!best || b > best.b || (b === best.b && c > best.c)) best = { version: m[1], b, c, release };
  }
  return best ? { version: best.version, release: best.release } : null;
}

// 47c second half: true while a release is inside the cooldown, or when its publish time or the clock cannot be read (fail closed).
function insideCooldown(release, now, cooldownDays) {
  const published = Date.parse(String(release.published_at));
  return !Number.isFinite(published) || !Number.isFinite(now) || now - published < cooldownDays * DAY_MS;
}

async function readTagCommit(version) {
  try {
    // 52f1 F-17: the child reads a public tag and needs no house environment. An allowlist of the names git needs, written here as named
    // keys, so the token (and every other name) never reaches it. The shared helper of the real-repo reads is not used: it keeps every name
    // that is not a GIT_ one.
    const out = execFileSync('git', ['ls-remote', `https://github.com/${REPO}`, `refs/tags/v${version}`, `refs/tags/v${version}^{}`], {
      encoding: 'utf8',
      timeout: TIMEOUT_MS,
      env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, TEMP: process.env.TEMP, TMP: process.env.TMP, LC_ALL: 'C', LANGUAGE: 'C', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const rows = out.split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'));
    const peeled = rows.find(([, ref]) => ref === `refs/tags/v${version}^{}`);
    const plain = rows.find(([, ref]) => ref === `refs/tags/v${version}`);
    const sha = (peeled || plain || [])[0];
    return SHA_RE.test(sha || '') ? sha : null;
  } catch {
    return null;
  }
}

// One public GET, bounded and timed. Any failure, including an over-bound body, is null.
async function fetchCapped(url, headers = {}, bound = MAX_BODY_BYTES) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok || !res.body) return null;
    return await readCapped(res.body, bound);
  } catch {
    return null;
  }
}

async function readBundle(version) {
  return fetchCapped(`https://raw.githubusercontent.com/${REPO}/v${version}/ci/bundles/${version}/skill-checks.yml`);
}

async function readReleaseJson(version) {
  return fetchCapped(`https://raw.githubusercontent.com/${REPO}/v${version}/ci/bundles/${version}/release.json`);
}

async function readRelease(version) {
  const text = await fetchCapped(`https://api.github.com/repos/${REPO}/releases/tags/v${version}`, { Accept: 'application/vnd.github+json' });
  if (!text) return null;
  try {
    const data = JSON.parse(text);
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

// The blob sha of evaluate-skills.yml at one commit, read through the contents API.
async function readBlobSha(ref) {
  if (!SHA_RE.test(ref || '')) return null;
  const text = await fetchCapped(`https://api.github.com/repos/${REPO}/contents/.github/workflows/evaluate-skills.yml?ref=${ref}`, { Accept: 'application/vnd.github+json' });
  if (!text) return null;
  try {
    const sha = JSON.parse(text).sha;
    return SHA_RE.test(sha || '') ? sha : null;
  } catch {
    return null;
  }
}

// 29qo INSPECT: the cooldown is the one in the workflow's own repository (../dependabot.yml from the workflow's folder),
// never the one in the working directory.
export function readCooldownDays(workflowFile) {
  try {
    return parseCooldownDays(fs.readFileSync(path.resolve(path.dirname(workflowFile), '../dependabot.yml'), 'utf8'));
  } catch {
    return null;
  }
}

// 29qo INSPECT: temp-then-rename (node/runtime.md §5). A failed rename leaves the target as it was, and no temp file behind.
// 29sj N1: the exclusive open comes first and sits outside the try, so a temp file this run did not create is refused and left as it was.
export function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'wx');
  try {
    try { fs.writeFileSync(fd, text); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

// 45c2: every reading a plan needs for one version. Shared by --move and --plan-latest; nothing here decides anything.
export async function readPlanInputs(version) {
  const release = await readRelease(version);
  const bundleText = await readBundle(version);
  const releaseJsonText = await readReleaseJson(version);
  const tagCommit = await readTagCommit(version);
  const rj = releaseJsonText ? parseReleaseJson(releaseJsonText) : null;
  const blobAtTag = await readBlobSha(tagCommit);
  const blobAtRef = rj ? await readBlobSha(rj.workflowRef) : null;
  return { release, bundleText, releaseJsonText, tagCommit, blobAtTag, blobAtRef };
}

// 47c: the one plan, shared by --plan-latest (which prints it) and the mover's plan verb (which reads it). The newest final release of
// the current MAJOR that planMove accepts; a newer MAJOR is named as waiting for a person. Writes nothing. Returns { exitCode, lines, version, text }.
export async function planLatest(file = DEFAULT_WORKFLOW) {
  let workflowText;
  try {
    workflowText = fs.readFileSync(file, 'utf8');
  } catch {
    return { exitCode: 1, lines: [`FAIL skill-evaluator plan: cannot read ${file}`] };
  }
  const current = parseCaller(workflowText).version;
  if (!current || !VERSION_RE.test(current)) return { exitCode: 1, lines: ['FAIL skill-evaluator plan: the caller has no readable version comment'] };
  // 47c second half: the list is read under a 1 MiB bound, not the 256 KB every other read keeps. Measured live on 2026-12-11: the upstream's
  // 18 releases answer 292,092 bytes at any page size, so the 256 KB bound failed the list closed every time.
  const listText = await fetchCapped(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { Accept: 'application/vnd.github+json' }, RELEASE_LIST_BYTES);
  let releases = null;
  try {
    releases = listText ? JSON.parse(listText) : null;
  } catch {
    releases = null;
  }
  if (!Array.isArray(releases)) return { exitCode: 1, lines: ['FAIL skill-evaluator plan: the releases list could not be read (fail closed)'] };
  // 47c second half: the newest release outside the cooldown; a newer one still inside it is named, never planned.
  const cooldownDays = readCooldownDays(file);
  const now = Date.now();
  const picked = pickLatest(releases, current, { now, cooldownDays });
  if (!picked) {
    const currentMajor = Number(current.split('.')[0]);
    const newerMajor = releases.some((r) => {
      const m = /^v?(\d+)\.\d+\.\d+$/.exec(String(r && r.tag_name));
      return m && Number(m[1]) > currentMajor && r.draft === false && r.prerelease === false;
    });
    if (newerMajor) return { exitCode: 0, lines: [`WAITS for a person: a MAJOR above v${current} is published; no plan`] };
    const held = pickLatest(releases, current);
    if (held) {
      const published = Date.parse(String(held.release.published_at));
      const ago = Number.isFinite(published) ? `published ${Math.floor((now - published) / DAY_MS)} day(s) ago` : 'with an unreadable publish time';
      return { exitCode: 0, lines: [`PASS skill-evaluator plan: v${held.version} is inside the ${cooldownDays}-day cooldown (${ago}); no plan`] };
    }
    return { exitCode: 0, lines: [`PASS skill-evaluator plan: nothing newer than v${current} in its MAJOR`] };
  }
  const version = picked.version;
  const inputs = await readPlanInputs(version);
  const result = planMove({ workflowText, version, ...inputs, cooldownDays, now });
  if (!result.ok) return { exitCode: 1, lines: result.problems.map((p) => `FAIL skill-evaluator plan: ${p}`) };
  const digest = parseCaller(result.text).digest;
  return {
    exitCode: 0,
    lines: [`PLAN skill-evaluator: v${version} ${short(inputs.tagCommit)} ${short(digest)} (nothing written)`],
    version,
    oldVersion: current,
    text: result.text,
  };
}

// 45c2: --plan-latest prints the plan for the newest final release of the current MAJOR, and writes nothing.
async function planLatestMain(args) {
  const unknown = args.find((a) => a.startsWith('-'));
  if (unknown || args.length > 1) {
    process.stderr.write(`${unknown ? `unknown option: ${unknown}` : '--plan-latest takes at most one workflow file'}\n${USAGE}`);
    process.exitCode = 64;
    return;
  }
  const r = await planLatest(args[0] || DEFAULT_WORKFLOW);
  for (const line of r.lines) process.stdout.write(`${line}\n`);
  process.exitCode = r.exitCode;
}

async function moveMain(args) {
  const unknown = args.find((a) => a.startsWith('-'));
  if (unknown || args.length < 1 || args.length > 2) {
    process.stderr.write(`${unknown ? `unknown option: ${unknown}` : '--move takes one version and at most one workflow file'}\n${USAGE}`);
    process.exitCode = 64;
    return;
  }
  const [rawVersion, file = DEFAULT_WORKFLOW] = args;
  const version = rawVersion.replace(/^v/, '');
  // The version must be X.Y.Z before it reaches a URL or argv.
  if (!VERSION_RE.test(version)) {
    process.stderr.write(`the version must be X.Y.Z or vX.Y.Z, got "${rawVersion}"\n`);
    process.exitCode = 64;
    return;
  }
  let workflowText;
  try {
    workflowText = fs.readFileSync(file, 'utf8');
  } catch {
    process.stdout.write(`FAIL skill-evaluator move: cannot read ${file}\n`);
    process.exitCode = 1;
    return;
  }
  const inputs = await readPlanInputs(version);
  const result = planMove({ workflowText, version, ...inputs, cooldownDays: readCooldownDays(file), now: Date.now() });
  if (!result.ok) {
    for (const problem of result.problems) process.stdout.write(`FAIL skill-evaluator move: ${problem}\n`);
    process.exitCode = 1;
    return;
  }
  try {
    writeAtomic(file, result.text);
  } catch (e) {
    process.stdout.write(`FAIL skill-evaluator move: cannot write ${file} (${e.code || e.message}); the file is unchanged\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`PASS skill-evaluator move: v${version} ${short(inputs.tagCommit)} ${short(parseCaller(result.text).digest)} written to ${file}\n`);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) {
    process.stdout.write(USAGE);
    return;
  }
  if (argv.includes('--move')) {
    await moveMain(argv.filter((a) => a !== '--move'));
    return;
  }
  if (argv.includes('--plan-latest')) {
    await planLatestMain(argv.filter((a) => a !== '--plan-latest'));
    return;
  }
  const unknown = argv.find((a) => a.startsWith('-'));
  if (unknown || argv.length > 1) {
    process.stderr.write(`${unknown ? `unknown option: ${unknown}` : 'one workflow file at most'}\n${USAGE}`);
    process.exitCode = 64;
    return;
  }
  const file = argv[0] || DEFAULT_WORKFLOW;
  let workflowText;
  try {
    workflowText = fs.readFileSync(file, 'utf8');
  } catch {
    process.stdout.write(`FAIL skill-evaluator pin: cannot read ${file}\n`);
    process.exitCode = 1;
    return;
  }
  const caller = parseCaller(workflowText);
  // The version is read from the caller's own comment, and must be X.Y.Z before it reaches a URL or argv.
  const version = caller.version && VERSION_RE.test(caller.version) ? caller.version : null;
  let tagCommit = null;
  let bundleText = null;
  if (version) {
    tagCommit = await readTagCommit(version);
    bundleText = await readBundle(version);
  }
  const result = checkPin({ workflowText, tagCommit, bundleText });
  if (result.ok) {
    process.stdout.write(`PASS skill-evaluator pin: v${version} ${short(caller.sha)} ${short(caller.digest)}\n`);
  } else {
    for (const problem of result.problems) process.stdout.write(`FAIL skill-evaluator pin: ${problem}\n`);
  }
  process.exitCode = result.ok ? 0 : 1;
}

// 30a bounce 1 (macOS CI red on ed996dd): Node realpaths the entry module, argv[1] keeps the caller's spelling (a link's), so the two sides go through one
// resolver; where a real path cannot be resolved, file identity (stat follows a link); last, the plain resolved paths. A path that names no file matches
// nothing, so an import never runs the check. Shape of scripts/front-door-links.mjs (28e), not a lexical compare, which a folder link made false.
// dev:ino of what a path names, or null where the volume gives none (a zero inode is no identity)
function fileIdentity(p) {
  try {
    const s = fs.statSync(p, { bigint: true });
    return s.ino === 0n ? null : `${s.dev}:${s.ino}`;
  } catch {
    return null;
  }
}
function isMainModule(url) {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(url);
  try {
    return fs.realpathSync.native(self) === fs.realpathSync.native(process.argv[1]);
  } catch {
    const a = fileIdentity(self);
    const b = fileIdentity(process.argv[1]);
    return a !== null && b !== null ? a === b : path.resolve(self) === path.resolve(process.argv[1]);
  }
}

if (isMainModule(import.meta.url)) {
  main().catch(() => {
    process.stdout.write('FAIL skill-evaluator pin: the check could not run. Run it again; if it repeats, report it at the issue tracker of the repository this script lives in.\n');
    process.exitCode = 1;
  });
}
