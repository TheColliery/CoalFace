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

// 36r (round 2, the 36q walk): the off answer is the user's task done plainly. The step must say what it IS NOT (no scout, no units or waves,
// no spawn), and say how to turn CoalFace on, so a user asking for those artifacts gets a true answer and no contract.
test('36r round 2: the off answer says it is NOT a scout, units or waves, or a spawn, and names how to turn it on', () => {
  const step = offStateStep(fs.readFileSync(SKILL, 'utf8'));
  assert.ok(/\b(no|not a?)\b[^.\n]{0,40}\bscout\b/i.test(step), 'the step does not say the off answer is not a scout');
  assert.ok(/\bunits\b/i.test(step) && /\bwaves\b/i.test(step), 'the step does not say the off answer is not units or waves');
  assert.ok(/\bspawn\b/i.test(step), 'the step does not say the off answer spawns nothing');
  assert.ok(/turn (it )?on/i.test(step), 'the step does not say how to turn CoalFace on');
  assert.ok(/project file/i.test(step), 'the turn-on line does not name the project file');
});

// 36s (round 3, the reviewer's F-1 on 36r): the turn-on line must name BOTH ways the off can arrive. A project off is changed in the project
// file; a global off is changed in the global file, because a project value cannot raise the mode past global's floor (item 4). Both: change both.
test('36s round 3: the turn-on line names the global file for a global off and the project file for a project off', () => {
  const step = offStateStep(fs.readFileSync(SKILL, 'utf8'));
  const at = step.indexOf('how to turn it on');
  assert.ok(at >= 0, 'the step has no turn-on line');
  const turn = step.slice(at, step.indexOf('\n4.'));
  assert.ok(turn.includes('~/.claude/.coalface.json'), 'the turn-on line does not name the global file for a global off');
  assert.ok(/global `off`/.test(turn), 'the turn-on line does not name a global off');
  assert.ok(/project `off`/.test(turn), 'the turn-on line does not name a project off');
});
