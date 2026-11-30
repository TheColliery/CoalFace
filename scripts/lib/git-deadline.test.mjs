// 30a class (i): a git child that hits its deadline (or dies to a signal) is a FAIL with its own named cause. Only a missing git (ENOENT) and a
// real non-repository status (git exits 128) keep the named SKIP. The classifier is pure, so the cases are driven in memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GIT_CHILD_TIMEOUT_MS, classifyGitFailure, GitDeadlineError } from './git-deadline.mjs';

test('30a (i): a spawn that hit its deadline (code ETIMEDOUT) classifies as a deadline, never a missing repository', () => {
  assert.equal(classifyGitFailure({ code: 'ETIMEDOUT', signal: 'SIGTERM', status: null }).kind, 'deadline');
});

test('30a (i): a child killed by a signal with no code classifies as a deadline (the signal is the cause)', () => {
  assert.equal(classifyGitFailure({ signal: 'SIGKILL', status: null }).kind, 'deadline');
});

test('30a (i): a missing git binary (ENOENT) keeps the named skip kind, not a deadline', () => {
  assert.equal(classifyGitFailure({ code: 'ENOENT' }).kind, 'missing-git');
});

test('30a (i): git exiting 128 (a real non-repository status) keeps the named skip kind', () => {
  assert.equal(classifyGitFailure({ status: 128 }).kind, 'not-a-repository');
});

test('30a (i): another non-zero status is a plain failure, never read as a non-repository', () => {
  assert.equal(classifyGitFailure({ status: 1 }).kind, 'failed');
});

test('30a (i): the deadline error names the bound it hit and carries a stable code', () => {
  assert.equal(GIT_CHILD_TIMEOUT_MS, 30000);
  const e = new GitDeadlineError('ls-files');
  assert.equal(e.code, 'GIT_DEADLINE');
  assert.match(e.message, /git ls-files did not answer within 30000 ms/);
});
