// 30a class (i): the deadline a git child is given, and the verdict a failed git child gets. A deadline (a spawn error with code ETIMEDOUT, or
// a child that died to a signal) is a FAIL with its own named cause. The named skip stays for exactly two causes: git is not installed (ENOENT)
// and git's own "not a git repository" text on a 128 exit (any other 128 is a fatal error about the repository, and a FAIL). Pure, so the gate
// and its unit test read the same classifier.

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

// git's own wording for "not a repository", anchored at git's `fatal: ` prefix: a repository path or a config line that quotes the phrase is another fatal error.
// gitEnv() sets LC_ALL=C and LANGUAGE=C, so the text is English on every production path; gitTestEnv() does not, so a fixture that depends on the text sets them itself.
const NOT_A_REPOSITORY_TEXT = /^fatal: not a git repository\b/;

// The first non-blank stderr line of a failed git child, or '' when none came back (a child spawned with stderr ignored has none).
function firstStderrLine(e) {
  if (!e || e.stderr == null) return '';
  const line = String(e.stderr).split(/\r?\n/).find((l) => l.trim() !== '');
  return line ? line.trim() : '';
}

// Classifies the error (or the spawnSync result) of one git child. The order matters: a deadline is tested before the status, because a
// killed child has status null and must never read as "failed to spawn" or as a status at all. A 128 is a fatal error, and only git's own
// "not a git repository" text makes it the named non-repository skip; every other 128 is a failure that carries git's first stderr line.
export function classifyGitFailure(e) {
  if (e && e.code === 'ENOENT') return { kind: 'missing-git' };
  if (e && (e.code === 'ETIMEDOUT' || e.signal)) return { kind: 'deadline', signal: e.signal || null };
  const stderr = firstStderrLine(e);
  if (e && e.status === 128 && NOT_A_REPOSITORY_TEXT.test(stderr)) return { kind: 'not-a-repository' };
  return { kind: 'failed', status: e && typeof e.status === 'number' ? e.status : null, stderr };
}
