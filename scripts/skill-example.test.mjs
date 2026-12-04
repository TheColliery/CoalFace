// 35a (T-t417-9): the skill's worked example must teach a job the rules say rides the contract, and must not claim a check it cannot make.
//
// The example's receipt line states a unit count; a job below the autoFanoutFloor default runs solo by the rules, so an example that fans out fewer units
// than the floor teaches the wrong thing. The floor's default is read from scripts/lib/config-schema.mjs (its help text states it; the schema has no
// structured default field), never copied here as a literal. The QC (b) line must not claim "grep-verified in the returned orders": a correct order
// carries the old name in its old side, so that check cannot be made on the orders.
//
// The tests read the committed files only: no environment override picks the file judged (35a rv2 F6).
// The factory config's autoFanoutFloor must equal the help default too: a doc default and the value the factory ships can drift apart (35a rv2 F7).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_SCHEMA } from './lib/config-schema.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLE = path.join(REPO, 'skills', 'coalface', 'references', 'example.md');
const FACTORY_CONFIG = path.join(REPO, 'platform-configs', '.coalface.json');

function autoFanoutFloorDefault() {
  const spec = CONFIG_SCHEMA.find((s) => s.key === 'autoFanoutFloor');
  assert.ok(spec, 'config-schema.mjs has no autoFanoutFloor key');
  const m = spec.help.match(/Range \d+-\d+, default (\d+)/);
  assert.ok(m, 'the autoFanoutFloor help no longer states its default ("Range a-b, default N"), so the floor cannot be read');
  return Number(m[1]);
}

// The factory config's value for autoFanoutFloor, read from the shipped file's text (it is JSONC; the key appears once).
function autoFanoutFloorFactory() {
  const m = fs.readFileSync(FACTORY_CONFIG, 'utf8').match(/"autoFanoutFloor"\s*:\s*(\d+)/);
  assert.ok(m, 'platform-configs/.coalface.json has no autoFanoutFloor value');
  return Number(m[1]);
}

// The literal that floorOf falls back to when the config value is out of range, read from the conductor's text (the hook cannot import the factory file).
function conductorFloorFallback(text) {
  const m = text.match(/function floorOf\(cfg\) \{[\s\S]*?: (\d+);\s*\}/);
  assert.ok(m, 'hooks/coalface-conductor.js: floorOf no longer ends in a numeric fallback, so the floor fallback cannot be read');
  return Number(m[1]);
}

// 35a rv3-2 (nit): the hook's own fallback literal must equal the factory floor it stands in for; a drift is the defect, not a comment.
test('35a rv3-2: the conductor floorOf fallback literal equals the factory autoFanoutFloor', () => {
  const conductor = fs.readFileSync(path.join(REPO, 'hooks', 'coalface-conductor.js'), 'utf8');
  assert.equal(conductorFloorFallback(conductor), autoFanoutFloorFactory(),
    'hooks/coalface-conductor.js floorOf falls back to a literal that differs from platform-configs/.coalface.json autoFanoutFloor');
});

function qcBLine(text) {
  const line = text.split('\n').find((l) => l.includes('**(b) SPEC:**'));
  assert.ok(line, 'the example has no QC (b) SPEC line');
  return line;
}

test('35a: the worked example fans out at least the autoFanoutFloor default (a job below the floor runs solo, so it teaches the wrong thing)', () => {
  const text = fs.readFileSync(EXAMPLE, 'utf8');
  const m = text.match(/-> (\d+) units/);
  assert.ok(m, 'the example has no receipt line "-> N units"');
  const floor = autoFanoutFloorDefault();
  assert.ok(Number(m[1]) >= floor, `the example's job is ${m[1]} units, below the autoFanoutFloor default ${floor}`);
});

test('35a: the factory config autoFanoutFloor equals the help default (the value the factory ships is the one the help states)', () => {
  assert.equal(autoFanoutFloorFactory(), autoFanoutFloorDefault(), 'platform-configs/.coalface.json autoFanoutFloor differs from the help default in config-schema.mjs');
});

test('35a: the QC (b) line does not claim the invariant is grep-verified in the returned orders', () => {
  const line = qcBLine(fs.readFileSync(EXAMPLE, 'utf8'));
  assert.ok(!line.includes('grep-verified in the returned orders'), 'the QC (b) line still claims a grep over the returned orders, which cannot check "no fmt( left"');
});

test('35a: the QC (b) line says the check reads the orders, not the tree', () => {
  const line = qcBLine(fs.readFileSync(EXAMPLE, 'utf8'));
  assert.ok(line.includes('The check reads the orders, not the tree'), 'the QC (b) line no longer says what the check reads');
});
