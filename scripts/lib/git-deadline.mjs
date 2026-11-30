// 30a class (i): the deadline a git child is given, and the verdict a failed git child gets. A deadline (a spawn error with code ETIMEDOUT, or
// a child that died to a signal) is a FAIL with its own named cause. The named skip stays for exactly two causes: git is not installed (ENOENT)
// and a real non-repository status (git exits 128). Pure, so the gate and its unit test read the same classifier.

// The bound every git child in the pointer gate is given. Named, so the number is one place to read and one place to change.
export const GIT_CHILD_TIMEOUT_MS = 30000;

// Thrown by a gate callback that cannot answer because git hit its deadline, so the gate reports "NOT CHECKED" as a FAIL instead of
// turning the deadline into a SKIP about a tag or a repository. The string code lets a caller in another scope test it without an import.
export class GitDeadlineError extends Error {
  constructor(what) {
    super(`git ${what} did not answer within ${GIT_CHILD_TIMEOUT_MS} ms (a deadline or a signal, not a missing repository or tag)`);
    this.name = 'GitDeadlineError';
    this.code = 'GIT_DEADLINE';
  }
}

// Classifies the error (or the spawnSync result) of one git child. The order matters: a deadline is tested before the status, because a
// killed child has status null and must never read as "failed to spawn" or as a status at all.
export function classifyGitFailure(e) {
  if (e && e.code === 'ENOENT') return { kind: 'missing-git' };
  if (e && (e.code === 'ETIMEDOUT' || e.signal)) return { kind: 'deadline', signal: e.signal || null };
  if (e && e.status === 128) return { kind: 'not-a-repository' };
  return { kind: 'failed', status: e && typeof e.status === 'number' ? e.status : null };
}
