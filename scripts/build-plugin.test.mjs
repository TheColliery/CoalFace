import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildDist, checkDist, filesMatch } from './build-plugin.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function mkTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'coalface-dist-test-'));
}

// EOL-agnostic on a TEXT_EXTS file: robust to whatever line-ending convention
// this checkout actually has (board #47's `.gitattributes` conform + local
// core.autocrlf means the real files on disk may be CRLF or LF) — flip
// relative to what the source bytes ACTUALLY are, never assume one direction.
function flipEol(buf) {
  const text = buf.toString('latin1');
  return Buffer.from(
    buf.includes(Buffer.from('\r\n')) ? text.replace(/\r\n/g, '\n') : text.replace(/\n/g, '\r\n'),
    'latin1'
  );
}

test('buildDist + checkDist round-trip clean against the real source', () => {
  const distRoot = mkTmp();
  buildDist(distRoot);
  assert.deepEqual(checkDist(distRoot), []);
  fs.rmSync(distRoot, { recursive: true, force: true });
});

test('checkDist flags a stale file', () => {
  const distRoot = mkTmp();
  buildDist(distRoot);
  fs.writeFileSync(path.join(distRoot, '.claude-plugin', 'plugin.json'), '{}');
  const drift = checkDist(distRoot);
  assert.ok(drift.some((d) => d.includes('stale')));
  fs.rmSync(distRoot, { recursive: true, force: true });
});

// CWK-120 finding #4: a test file committed directly into plugin/ (never through
// buildDist's own cpSync filter -- a stray manual edit or a bad merge) used to be
// excluded from BOTH traversal directions, so checkDist saw nothing to compare it
// against and reported clean. Planted only under distRoot (no source counterpart)
// to isolate the exact shape a stray committed test file takes.
test('checkDist flags a test file committed directly into plugin/ as forbidden, not silently excluded', () => {
  const distRoot = mkTmp();
  buildDist(distRoot);
  fs.mkdirSync(path.join(distRoot, 'skills', 'coalface'), { recursive: true });
  fs.writeFileSync(path.join(distRoot, 'skills', 'coalface', 'sneaky.test.js'), '// should never ship');
  const drift = checkDist(distRoot);
  assert.ok(drift.some((d) => d.includes('forbidden') && d.includes('sneaky.test.js')), `expected a forbidden-test entry, got: ${JSON.stringify(drift)}`);
  fs.rmSync(distRoot, { recursive: true, force: true });
});

test('checkDist flags an orphan top-level entry', () => {
  const distRoot = mkTmp();
  buildDist(distRoot);
  fs.mkdirSync(path.join(distRoot, 'scripts'));
  const drift = checkDist(distRoot);
  assert.ok(drift.some((d) => d.includes('orphan top-level')));
  fs.rmSync(distRoot, { recursive: true, force: true });
});

// board #59: a dist copy that differs from source ONLY by CRLF-vs-LF line
// endings (board #47's `.gitattributes` conform lets two checkouts of ONE
// commit differ this way for byte-identical content) must NOT read as stale —
// that was the false-positive checkDist reported before filesMatch existed.
test('a dist copy differing from source only by CRLF-vs-LF on a TEXT_EXTS file reads as in sync', () => {
  const distRoot = mkTmp();
  buildDist(distRoot);
  const rel = path.join('.claude-plugin', 'plugin.json');
  const srcBytes = fs.readFileSync(path.join(repoRoot, rel));
  const flipped = flipEol(srcBytes);
  assert.notDeepEqual(flipped, srcBytes, 'fixture setup: the flip must actually change the bytes');
  fs.writeFileSync(path.join(distRoot, rel), flipped);
  const drift = checkDist(distRoot);
  assert.ok(!drift.some((d) => d.includes(rel)), `expected no stale entry for ${rel}, got: ${JSON.stringify(drift)}`);
  fs.rmSync(distRoot, { recursive: true, force: true });
});

// board #59: a REAL content edit made under CRLF line endings must still fail
// loud. INSERTION-shaped deliberately (adding a token the original did not
// have) — a delete/replace-shaped edit can pass against a sabotaged predicate
// that only checks length or removal; an insertion is the shape that actually
// catches a broken equality check (CoalLedger's own INSPECT finding, ported).
test('a real content INSERTION under CRLF line endings still fails loud (stale, not silently accepted)', () => {
  const distRoot = mkTmp();
  buildDist(distRoot);
  const rel = path.join('.claude-plugin', 'plugin.json');
  const srcBytes = fs.readFileSync(path.join(repoRoot, rel));
  const eol = srcBytes.includes(Buffer.from('\r\n')) ? '\r\n' : '\n';
  // Insert a token the source does not have, on ITS OWN new line, so this is
  // unambiguously an addition (not a replace/delete of existing bytes).
  const withInsertion = Buffer.from(srcBytes.toString('latin1') + `// COALFACE-BOARD-59-CANARY-INSERTION${eol}`, 'latin1');
  fs.writeFileSync(path.join(distRoot, rel), withInsertion);
  const drift = checkDist(distRoot);
  assert.ok(drift.some((d) => d.includes('stale') && d.includes(rel)), `expected a stale entry for ${rel}, got: ${JSON.stringify(drift)}`);
  fs.rmSync(distRoot, { recursive: true, force: true });
});

// board #59 INSPECT (finding 2): filesMatch()'s latin1 decode is defended by a
// six-line comment ("utf8 would false-match a corrupted dist containing invalid
// UTF-8") that no test exercised — flipping latin1 -> utf8 stayed green under
// every other case in this file, because a SINGLE invalid byte against an
// otherwise-valid source decodes to a DIFFERENT string under utf8 too (U+FFFD
// vs the real char) and so still mismatches either way. The actual failure
// needs BOTH sides invalid at the same position with DIFFERENT byte values
// (0xFF vs 0xFE — both illegal in every UTF-8 position): utf8 collapses both
// to U+FFFD and would falsely MATCH; latin1 is a lossless 1:1 mapping and
// keeps them distinct (U+00FF vs U+00FE), so filesMatch() must return false.
test('two invalid-UTF-8 bytes that differ from EACH OTHER still fail loud (utf8 would collapse both to U+FFFD and false-match)', () => {
  const a = path.join(mkTmp(), 'a.md');
  const bDir = mkTmp();
  const b = path.join(bDir, 'a.md');
  fs.mkdirSync(path.dirname(a), { recursive: true });
  const prefix = Buffer.from('some shared text ', 'latin1');
  const suffix = Buffer.from(' more shared text', 'latin1');
  const bufA = Buffer.concat([prefix, Buffer.from([0xff]), suffix]);
  const bufB = Buffer.concat([prefix, Buffer.from([0xfe]), suffix]);
  assert.notDeepEqual(bufA, bufB, 'fixture setup: the two invalid bytes must actually differ');
  assert.equal(bufA.toString('utf8'), bufB.toString('utf8'), 'fixture precondition: utf8 must collapse both to the same string (both -> U+FFFD)');
  fs.writeFileSync(a, bufA);
  fs.writeFileSync(b, bufB);
  assert.equal(filesMatch(a, b), false, 'latin1 must keep 0xFF and 0xFE distinct — a utf8 decode would false-match these');
  fs.rmSync(path.dirname(a), { recursive: true, force: true });
  fs.rmSync(bDir, { recursive: true, force: true });
});

// board #59 INSPECT (finding 2, second half): the CRLF normalize is
// `replace(/\r\n/g, '\n')`, deliberately not a blanket `replace(/\r/g, '')` — a
// LONE bare \r (not followed by \n) is real content, not a line-ending
// artifact, and must still cause a mismatch. Isolated via filesMatch()
// directly: an appended-text version of this case would still mismatch on
// the appended bytes alone regardless of \r handling, so it can't tell the
// two regexes apart. Here the ONLY difference between the two buffers is one
// lone \r — under the correct regex neither buffer contains "\r\n" so both
// stay untouched and they compare unequal (correct: mismatch); under a
// blanket `\r`-strip regression, stripping the lone \r from one side makes
// the two buffers byte-identical text and would falsely MATCH.
test('a lone bare CR (not part of CRLF) makes two otherwise-identical files mismatch', () => {
  const distRoot = mkTmp();
  const a = path.join(distRoot, 'a.md');
  const b = path.join(distRoot, 'b.md');
  const bufA = Buffer.from('hello\rworld', 'latin1'); // lone CR, no following LF — real content
  const bufB = Buffer.from('helloworld', 'latin1'); // the CR is simply absent — genuinely different content
  assert.notDeepEqual(bufA, bufB, 'fixture setup: the two buffers must actually differ');
  fs.writeFileSync(a, bufA);
  fs.writeFileSync(b, bufB);
  assert.equal(filesMatch(a, b), false, 'a lone \\r must not be silently stripped — these are different content, not an EOL variant of each other');
  fs.rmSync(distRoot, { recursive: true, force: true });
});

// board #59 INSPECT (finding 3): checkDist() only ever walks real DIST_ITEMS
// (which today are all TEXT_EXTS), so it structurally cannot exercise the
// non-TEXT_EXTS branch — that coverage has to call filesMatch() directly.
// A non-text/unlisted extension (e.g. a future binary asset) must stay
// strict byte-compare even when it would "normalize equal" under the
// CRLF-fold — the exact case TEXT_EXTS's own comment names ("must not
// silently normalize a future binary asset").
test('filesMatch() stays strict byte-compare on a non-TEXT_EXTS extension (CRLF fallback does not fire)', () => {
  const distRoot = mkTmp();
  const a = path.join(distRoot, 'asset.bin');
  const b = path.join(distRoot, 'asset-copy.bin');
  const original = Buffer.from('line one\r\nline two\r\n', 'latin1');
  const flipped = flipEol(original);
  assert.notDeepEqual(flipped, original, 'fixture setup: the flip must actually change the bytes');
  fs.writeFileSync(a, original);
  fs.writeFileSync(b, flipped);
  assert.equal(filesMatch(a, b), false, 'a .bin pair differing only by EOL must NOT match — .bin is not in TEXT_EXTS');
  fs.rmSync(distRoot, { recursive: true, force: true });
});

// Sibling positive control for the same extension gate: two .md files (a real
// TEXT_EXTS member) differing only by EOL DO match — proves the gate is a
// real branch, not a helper that always returns false for a same-ext pair.
test('filesMatch() falls back to EOL-normalize on a TEXT_EXTS extension (.md)', () => {
  const distRoot = mkTmp();
  const a = path.join(distRoot, 'note.md');
  const b = path.join(distRoot, 'note-copy.md');
  const original = Buffer.from('# Title\r\nbody\r\n', 'latin1');
  const flipped = flipEol(original);
  assert.notDeepEqual(flipped, original, 'fixture setup: the flip must actually change the bytes');
  fs.writeFileSync(a, original);
  fs.writeFileSync(b, flipped);
  assert.equal(filesMatch(a, b), true, 'two .md files differing only by EOL must match — .md IS in TEXT_EXTS');
  fs.rmSync(distRoot, { recursive: true, force: true });
});

// CW-067 (order 29hf): buildDist removes and rewrites the root it is handed. A temp folder holding a .git entry is a repository
// root, not a dist, so it must be refused and its marker must survive. Red first against the unguarded build.
test('buildDist refuses a temp folder that holds a .git entry, and its marker survives (CW-067)', () => {
  const bait = mkTmp();
  try {
    fs.mkdirSync(path.join(bait, '.git'));
    fs.writeFileSync(path.join(bait, 'marker.txt'), 'keep');
    assert.throws(() => buildDist(bait), /refuses to remove or rebuild/);
    assert.equal(fs.readFileSync(path.join(bait, 'marker.txt'), 'utf8'), 'keep', 'a refused build must leave the marker in place');
  } finally {
    fs.rmSync(bait, { recursive: true, force: true });
  }
});

// CW-067 (order 29hf): a root whose parent folder does not exist cannot be resolved, so the build fails closed and creates nothing.
test('buildDist refuses a root whose parent folder does not exist, and creates nothing (CW-067)', () => {
  const parent = path.join(os.tmpdir(), `coalface-dist-missing-${process.pid}-${Date.now()}`);
  assert.throws(() => buildDist(path.join(parent, 'plugin')), /refuses to remove or rebuild/);
  assert.equal(fs.existsSync(parent), false, 'a refused build must not create the parent folder');
});

// 29mx: the listing icon sits at the plugin root in source and in dist, with equal bytes; both manifests name it with the icon key; no copy sits under .claude-plugin/.
test('the listing icon sits at the plugin root in source and dist with equal bytes, the manifests name it with the icon key, and no copy sits under .claude-plugin/', () => {
  const distRoot = mkTmp();
  buildDist(distRoot);
  const committedPlugin = path.join(repoRoot, 'plugin');
  const roots = [repoRoot, committedPlugin, distRoot];
  assert.ok(fs.existsSync(path.join(repoRoot, 'icon.png')), 'icon.png is missing at the source root');
  const srcIcon = fs.readFileSync(path.join(repoRoot, 'icon.png'));
  for (const root of [committedPlugin, distRoot]) {
    assert.ok(fs.existsSync(path.join(root, 'icon.png')), `icon.png is missing at the plugin root ${root}`);
    assert.ok(fs.readFileSync(path.join(root, 'icon.png')).equals(srcIcon), `the icon.png in ${root} differs from the source icon.png`);
  }
  for (const root of roots) {
    assert.equal(fs.existsSync(path.join(root, '.claude-plugin', 'icon.png')), false, `a copy of the icon sits under .claude-plugin/ in ${root}`);
    const manifest = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
    assert.equal(manifest.icon, './icon.png', `the manifest in ${root} does not name the icon with the icon key`);
  }
});

// ---------------------------------------------------------------- 30a bounce 1: the build's --check runs through a folder link (the same entry-guard class as the pin checker)
// Read-only leg: --check never writes plugin/. Through a link the old lexical guard answered "not the entry" and exited 0 with no line.
test('30a bounce 1: build-plugin.mjs --check run through a folder link prints its sync line (it runs; it does not stay silent)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-link-'));
  const link = path.join(dir, 'scripts-link');
  t.after(() => { try { fs.rmdirSync(link); } catch { try { fs.unlinkSync(link); } catch { /* not made */ } } fs.rmSync(dir, { recursive: true, force: true }); });
  try { fs.symlinkSync(path.dirname(fileURLToPath(import.meta.url)), link, process.platform === 'win32' ? 'junction' : 'dir'); } catch (e) { t.skip(`this volume or account cannot make a folder link: ${e.code}`); return; }
  const r = spawnSync(process.execPath, [path.join(link, 'build-plugin.mjs'), '--check'], { cwd: dir, encoding: 'utf8', timeout: 60000 });
  assert.match(r.stdout + r.stderr, /plugin\/ dist (in sync with source|OUT OF SYNC)/, `the build did not run through the link (exit ${r.status}): ${r.stdout}${r.stderr}`);
});
