// 36p cd1 item 1 (hooks-safety §9, the READ-FIRST amendment of 2026-11-28): the manual /coalface route has no read-first step, and the conductor
// prints nothing when coalfaceMode is off. The skill must order an OFF-STATE FIRST step before its first acting step (1 · SCOUT). The step names
// both files of the cascade and every off-state and consent-bearing mode, so the agent reads them whether or not a hook line appeared.
// A static tripwire: it proves the sentence exists in the right place, never that an agent follows it (that is the reviewer's walk).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL = path.join(REPO, 'skills', 'coalface', 'SKILL.md');
const FIRST_ACTING_STEP = '**1 · SCOUT';
const STEP_MARK = 'OFF-STATE FIRST';

// The text of the OFF-STATE FIRST step: from its marker up to the first acting step, which must come after it.
function offStateStep(text) {
  const scout = text.indexOf(FIRST_ACTING_STEP);
  assert.ok(scout >= 0, 'the flow has no "1 · SCOUT" acting step');
  const at = text.indexOf(STEP_MARK);
  assert.ok(at >= 0, 'the skill has no OFF-STATE FIRST step');
  assert.ok(at < scout, 'OFF-STATE FIRST must come before the first acting step (1 · SCOUT)');
  return text.slice(at, scout);
}

test('36p item 1: the skill orders an OFF-STATE FIRST read before its first acting step', () => {
  offStateStep(fs.readFileSync(SKILL, 'utf8'));
});

test('36p item 1: the OFF-STATE FIRST step names both config files of the cascade', () => {
  const step = offStateStep(fs.readFileSync(SKILL, 'utf8'));
  assert.ok(step.includes('~/.claude/.coalface.json'), 'the step does not name the global config file');
  assert.ok(step.includes('.claude/coal/coalface.json'), 'the step does not name the canonical project config file');
});

test('36p item 1: the OFF-STATE FIRST step names the coalfaceMode off-state and the updateMode values', () => {
  const step = offStateStep(fs.readFileSync(SKILL, 'utf8'));
  assert.ok(step.includes('coalfaceMode') && step.includes('off'), 'the step does not name the coalfaceMode off-state');
  for (const v of ['off', 'remind', 'ask', 'auto']) assert.ok(step.includes(v), `the step does not name updateMode value ${v}`);
  assert.ok(step.includes('updateMode'), 'the step does not name updateMode');
});

test('36p item 1: the OFF-STATE FIRST step holds whether or not a hook line appeared in the session', () => {
  const step = offStateStep(fs.readFileSync(SKILL, 'utf8'));
  assert.ok(/whether or not/i.test(step), 'the step does not say it holds whether or not a hook line appeared');
});
