#!/usr/bin/env node
// CoalFace test runner — the canonical gate suite. Enumerates EVERY test file explicitly and FAILS LOUD on drift in BOTH directions (listed-but-missing,
// on-disk-but-unlisted), and the same for scripts/test-expect.json against the roster. Mirrors CoalTipple/CoalHearth's scripts/test.mjs.
//
// 09a: the suite is judged by what the TAP says, never by an exit code alone (testing.md: a gate judges a run by the TAP test names it expects).
//   - Each file runs as its own `node --test --test-reporter=tap --test-force-exit` child through scripts/lib/wave-run.mjs (the canon, BB-87, adopted by blob id), the next file
//     admitted only while a fresh machine reading says BREATHE; a file that exits 0 before its tests registered is VACUOUS, not a pass. The children carry the heap cap in
//     NODE_OPTIONS, the stdout-sync preload, the clock per test, the wall clock per file and the whole-run deadline that kills the TREE of every running child.
//   - scripts/test-expect.json holds a count FLOOR for every file, or, for the room census pins, the NAMES the file must report (scripts/lib/suite-run.mjs).
//   `node scripts/test.mjs --names <file>` prints the top-level test names of one file; `--counts` prints every file's test count (to keep the floors).
//
// SIZING (this room's own variables, never the canon's). BASIS: the CI readings of 2026-11-18, PR run 44353088147 on Node 22 (the TIME lines of 29ix part 1).
// scripts/secret-gate.test.mjs was cut at the 240 s per-file clock on windows-latest twice (240.1 s, job 134973769444; 240.2 s, job 134977563923), about 45 of 56 tests done, so its
// real time there was over 240 s (the raise was sized before a measured figure existed); the same file took 158.0 s and 148.1 s on macos and 159.5 s and 225.5 s on ubuntu. The CI test steps ran 170 to 274 s.
// MEASURED after the raise (PR run 44358429067, job 134992789394, green): windows-latest Node 22 secret-gate.test.mjs took 269.7 s (step 292 s).
// Since the canon at e7d7002 the secret-gate tests stand in five files (secret-gate.test.mjs to secret-gate-5.test.mjs), so the figures above are of the undivided file.
// 540000 ms per test (on Node 22 that clock is per FILE) is 2.0x that measured 269.7 s and 2.25x the 240 s cut that started the raise; 600000 ms per file sits above it; the whole run ends at 780000 ms,
// under the 900 s gate job (.github/workflows/ci.yml, timeout-minutes 15). SUPERSEDED: the 2026-10-08 basis (serial, heap-capped, verify.test.mjs 82.1 s, suite 154 s) measured a
// local box, and a local run is not the CI runner's clock. A file that outruns these is a defect to fix; the TIME lines (scripts/lib/suite-run.mjs, SLOW_FILE_LOG_MS) name it.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const TESTS = [
  'scripts/lib/config-schema.test.mjs',
  'scripts/machine-reading.test.mjs',
  'scripts/lib/jsonc.test.mjs',
  'scripts/lib/jsonc-linear.test.mjs',
  'scripts/agy-validate.test.mjs',
  // 29ch: the admission thresholds come from the config itself (the engine), and no shipped line hands a value to a shell.
  'scripts/admission.test.mjs',
  // 44c cd2 (rv2 F-1): the engine answers its own caller's flags and spawns the reader only from parsed values.
  'scripts/admission-argv.test.mjs',
  'scripts/shell-slot-class.test.mjs',
  'scripts/lib/hooks.test.mjs',
  'scripts/lib/desc-cap.test.mjs',
  'scripts/lib/claude-ai-trim.test.mjs',
  'scripts/lib/config-keys.test.mjs',
  'scripts/lib/pointer-check.test.mjs',
  // 30a class (i): the git deadline classifier (a deadline is a FAIL with its own cause, never a missing repository or tag).
  'scripts/lib/git-deadline.test.mjs',
  'scripts/lib/git-test-env.test.mjs',
  // CWK2-042: the parent-folder walk configure.mjs makes its folders with (a non-shipped scripts/lib module).
  'scripts/lib/repo-fs.test.mjs',
  // CWK-133 / CWK-136 / 09a: the canon git-spawn census (adopted by blob id from .github), wired into scripts/verify.mjs.
  'scripts/lib/git-env-census.test.mjs',
  // 09a: this room's side of the canon census: its pins, measured, over the room's real sources (git-env-census.mjs and its test are the canon's).
  'scripts/git-env-census-room.test.mjs',
  // R14 b1 L1: gitEnv() keeps GIT_INDEX_FILE for the gate's two real-repo reads (partial-commit proof).
  'scripts/lib/git-env.test.mjs',
  // R14 b1 H1: the suite child never inherits a hook's GIT_* family (the pinned secret-scan.test.mjs runs git init env-less).
  'scripts/lib/test-child-env.test.mjs',
  // 09a: the canon wave runner (BB-87) and this room's suite judge: floors and names against the TAP, the TAP-names MUST.
  'scripts/lib/wave-run.test.mjs',
  'scripts/lib/suite-run.test.mjs',
  // CWK-174: the house secret scan, adopted byte-identical from .github's templates/published-code/.
  'scripts/secret-scan.test.mjs',
  'scripts/secret-scan-2.test.mjs',
  'scripts/secret-scan-3.test.mjs',
  'scripts/secret-gate.test.mjs',
  'scripts/secret-gate-2.test.mjs',
  'scripts/secret-gate-3.test.mjs',
  'scripts/secret-gate-4.test.mjs',
  'scripts/secret-gate-5.test.mjs',
  // The project walk (one rule for the hook, the engine and configure.mjs), its cells, and the owner reads the walk's copy of project-root carries.
  'scripts/project-walk.test.mjs',
  'scripts/lib/project-root-owner.test.js',
  // 29il: the SkillEvaluator pin check (the caller's uses: commit and image digest against the release it names); a room tool, not canon.
  'scripts/skill-evaluator-pin.test.mjs',
  // 45c2: decideMerge (the merge decision of CARVE-OUT (2)) and pickLatest (--plan-latest's pick); pure, no network.
  'scripts/skill-evaluator-decide.test.mjs',
  'scripts/skill-evaluator-latest.test.mjs',
  // 47c: the mover's evidence reader and its workflow-file checks; the mover's verbs, through injected fakes only.
  'scripts/skill-evaluator-mover.test.mjs',
  'scripts/skill-evaluator-mover-api.test.mjs',
  // 47c second half: the decide step's reading (every fact through fakes) and the workflow's text checks.
  'scripts/skill-evaluator-mover-facts.test.mjs',
  // 44c cd1: the github-actions entry of .github/dependabot.yml ignores the SkillEvaluator workflow; the pin mover owns that pin.
  'scripts/dependabot-pin-ignore.test.mjs',
  'scripts/skill-houseid.test.mjs',
  'scripts/read-open-flags.test.mjs',
  // 35a cd4: no hooks.json names a bare interpreter with no script, and each Antigravity entry starts as Antigravity starts it.
  'scripts/hook-commands.test.mjs',
  'scripts/skill-example.test.mjs',
  'scripts/skill-offstate-first.test.mjs',
  'scripts/notice-escape.test.mjs',
  // 36t item 3 (T-35a-1): the SessionStart conductor spawned from a folder named with a line feed or a line separator (LF arm skipped on Windows).
  'scripts/conductor-spawn-posix.test.mjs',
  'scripts/security-doc.test.mjs',
  'scripts/build-plugin.test.mjs',
  'scripts/verify.test.mjs',
  'scripts/build-claude-ai-zips.test.mjs',
  'scripts/configure.test.mjs',
  // 29ko: the legacy-config migration keeps a legacy file that changed inside the migration window (the reviewer's witness, ported).
  'scripts/configure-migrate.test.mjs',
  // 29mm (CF-RD-1, CF-RD-2): a config that exists but cannot be read is left untouched and the run says so; a read-only target is refused by name.
  'scripts/configure-reader.test.mjs',
  // 29ng (T): the three config readers compare the opened handle with the file they checked (dev and ino); a swapped-in file is refused, never read.
  'scripts/reader-toctou.test.mjs',
  // 29ny (CF-ID-1): a pinned project read compares the opened file with the identity the PIN took; a file swapped in after the pin is refused (the seam legs, and the REAL-LINK leg where a symlink can be made).
  'scripts/reader-identity.test.mjs',
  'scripts/link-check.test.mjs',
  // 16f item 1: the canon's front-door-links (the outward half of the link check), adopted byte-identical from .github's templates/published-code/.
  'scripts/front-door-links.test.mjs',
  // CWK-124: the sole-creator release workflow, adopted byte-identical from
  // .github's templates/overlay-coal-skill/ (never a room-local variant).
  'scripts/decide-upload.test.mjs',
  'scripts/prune-release-zips.test.mjs',
  'scripts/release-notes.test.mjs',
  'scripts/verify-release-shape.test.mjs',
  'scripts/lib/asset-upload-mode.test.mjs',
  'scripts/lib/release-prune.test.mjs',
  'scripts/lib/release-shape.test.mjs',
];

const LIMITS = { heapMb: 2048, fileTimeoutMs: 540000, deadlineMs: 780000, fileClockMs: 600000 };

// CWK-071: process.exit() forces the process to exit before pending stdout writes flush (node/runtime.md §7) -- set process.exitCode and let the process exit naturally.
// The judge is imported inside main (node/runtime.md §1): a missing scripts/lib/suite-run.mjs is a clean message and a red exit, never a link-time stack.
async function main() {
  let suite;
  try {
    suite = await import('./lib/suite-run.mjs');
  } catch (e) {
    console.error(`test runner: cannot load scripts/lib/suite-run.mjs (${e && e.code ? e.code : e.message}). Restore it from git; the suite is not run without its judge.`);
    process.exitCode = 1;
    return;
  }
  process.exitCode = await suite.cli({ repo, tests: TESTS, dirs: ['scripts', 'scripts/lib', 'hooks'], expectFile: 'scripts/test-expect.json', argv: process.argv.slice(2), limits: LIMITS });
}

main().catch((e) => {
  console.error(`test runner: crashed (${e && e.message ? e.message : 'error'})`);
  process.exitCode = 1;
});
