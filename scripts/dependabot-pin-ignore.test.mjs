// The github-actions entry of .github/dependabot.yml must ignore the SkillEvaluator reusable workflow. Dependabot moves its `uses:` ref
// but cannot move the paired `image: ...@sha256:` digest, so scripts/skill-evaluator-pin.mjs --move owns that pin alone (44c cd1).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEPENDABOT = path.join(HERE, '..', '.github', 'dependabot.yml');
const SKILL_EVALUATOR = 'NVIDIA/SkillEvaluator/.github/workflows/evaluate-skills.yml';

// The lines of the `github-actions` ecosystem entry: from its `  - package-ecosystem: github-actions` line to the next list item.
function githubActionsEntry(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => /^ {2}- package-ecosystem:\s*github-actions\s*$/.test(l));
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^ {2}- /.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end);
}

// The `dependency-name` values under the entry's `ignore:` key. The key sits at four spaces; its items sit deeper, and the block ends at the next key of the same depth.
function ignoredNames(entry) {
  const names = [];
  let inIgnore = false;
  for (const line of entry) {
    if (/^ {4}ignore:\s*$/.test(line)) { inIgnore = true; continue; }
    if (inIgnore && /^ {4}\S/.test(line)) inIgnore = false;
    if (!inIgnore) continue;
    const m = line.match(/dependency-name:\s*"?([^"\s#]+)"?/);
    if (m) names.push(m[1]);
  }
  return names;
}

// Control: the parser reads a named ignore out of a fixture, so a green leg below cannot be an empty-list accident.
test('control: the entry parser reads a dependency-name under the entry\'s ignore key', () => {
  const fixture = [
    'version: 2',
    'updates:',
    '  - package-ecosystem: github-actions',
    '    directory: /',
    '    ignore:',
    '      - dependency-name: "example/other"',
    '      - dependency-name: "NVIDIA/SkillEvaluator/.github/workflows/evaluate-skills.yml"',
    '  - package-ecosystem: npm',
    '    directory: /',
    '    ignore:',
    '      - dependency-name: "not/this-one"',
  ].join('\n');
  const entry = githubActionsEntry(fixture);
  assert.ok(entry, 'the fixture has a github-actions entry');
  assert.deepEqual(ignoredNames(entry), ['example/other', SKILL_EVALUATOR]);
});

test('the github-actions entry ignores the SkillEvaluator reusable workflow, so the pin mover alone moves its digest', () => {
  const entry = githubActionsEntry(fs.readFileSync(DEPENDABOT, 'utf8'));
  assert.ok(entry, 'no github-actions ecosystem entry in .github/dependabot.yml');
  assert.ok(
    ignoredNames(entry).includes(SKILL_EVALUATOR),
    `the github-actions entry must ignore ${SKILL_EVALUATOR}; its ignore names are ${JSON.stringify(ignoredNames(entry))}`,
  );
});
