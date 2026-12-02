// 35a (rv1 item 5): the SECURITY.md Planted Links section states the check-then-act residue of the paths the conductor, the admission engine and the stamp
// writer touch, and the three fragments below are the sentences this unit pins. A doc edit that drops one of them goes red, on purpose: the pin is what
// makes the stated limit something a change cannot remove silently.
//
// CF_35A_SECURITY, when set, names the SECURITY.md to read instead of the committed one. It exists so the red proof can run these assertions against the
// previous text (scratchpad/35a/cd2-sec.red.txt); nothing else reads it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECURITY = process.env.CF_35A_SECURITY || path.join(REPO, 'SECURITY.md');

function text() {
  return fs.readFileSync(SECURITY, 'utf8');
}

test('35a: SECURITY.md keeps the sentence that states the folder-chain residue of the project config', () => {
  assert.ok(text().includes('What stays open is only the folder chain'), 'SECURITY.md no longer carries "What stays open is only the folder chain"');
});

test('35a: SECURITY.md keeps the sentence that states the timed-swap residue of the conductor read', () => {
  assert.ok(text().includes('only a timed swap'), 'SECURITY.md no longer carries "only a timed swap"');
});

test('35a: SECURITY.md states that the same check-then-act gap holds for three more paths', () => {
  assert.ok(text().includes('The same check-then-act gap holds for three more paths'), 'SECURITY.md no longer carries "The same check-then-act gap holds for three more paths"');
});
