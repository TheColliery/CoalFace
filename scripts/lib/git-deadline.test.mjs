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

// T-t418-5 (31a cd2): git exits 128 for every fatal error, not only for "not a repository". The name "not a repository" is kept only for
// git's own "not a git repository" text, read under LC_ALL=C. The earlier witness here took any 128 as that name; that premise was wrong.
test('31a (T-t418-5): git exiting 128 with its own "not a git repository" text keeps the named skip kind', () => {
  const e = { status: 128, stderr: Buffer.from('fatal: not a git repository (or any of the parent directories): .git\n') };
  assert.equal(classifyGitFailure(e).kind, 'not-a-repository');
});

test('31a (T-t418-5): git exiting 128 for a bad config line is a failure that carries git\'s first stderr line, never a non-repository', () => {
  const e = { status: 128, stderr: 'fatal: bad config line 9 in file .git/config\nsecond line\n' };
  const v = classifyGitFailure(e);
  assert.equal(v.kind, 'failed');
  assert.equal(v.status, 128);
  assert.equal(v.stderr, 'fatal: bad config line 9 in file .git/config');
});

test('31a (T-t418-5): git exiting 128 with no stderr text at all is a failure, because a status alone proves no repository', () => {
  assert.equal(classifyGitFailure({ status: 128 }).kind, 'failed');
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

// 35a (T-t424-1): the "not a git repository" match is anchored at git's own `fatal: ` prefix. A repository's path or a line of config that contains the phrase is
// another fatal error, a FAIL that quotes git's first line; git's worktree form (`fatal: not a git repository: <path>`) keeps the named skip.
test('35a (T-t424-1): a fatal error whose text quotes the phrase inside a path is a failure, never the named skip (bad config)', () => {
  const v = classifyGitFailure({ status: 128, stderr: 'fatal: bad config line 1 in file /tmp/not a git repository/config\n' });
  assert.equal(v.kind, 'failed');
  assert.equal(v.stderr, 'fatal: bad config line 1 in file /tmp/not a git repository/config');
});

test('35a (T-t424-1): dubious ownership that quotes the phrase in its path is a failure, never the named skip', () => {
  const v = classifyGitFailure({ status: 128, stderr: "fatal: detected dubious ownership in repository at '/srv/not a git repository'\n" });
  assert.equal(v.kind, 'failed');
});

test('35a (T-t424-1): git\'s worktree form of the non-repository status keeps the named skip', () => {
  assert.equal(classifyGitFailure({ status: 128, stderr: 'fatal: not a git repository: /x/.git/worktrees/y\n' }).kind, 'not-a-repository');
});
