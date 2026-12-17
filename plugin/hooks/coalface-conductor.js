#!/usr/bin/env node
'use strict';
// CoalFace conductor — a Phoenix-13 hook: fail-silent, zero-dependency (node builtins
// only), no network, no spawn, no process.exit. SessionStart ONLY (lean): it injects the
// standing fan-out-discipline directive (mode-aware) + a self-update directive when due,
// on the one sanctioned SessionStart context-injection channel (Phoenix #13). The model
// does everything else (scout/partition/QC/apply live in SKILL.md).

const fs = require('fs');
const os = require('os');
const path = require('path');

function readStdin() { try { return fs.readFileSync(0, 'utf8'); } catch { return ''; } }
function lc(s) { return String(s == null ? '' : s).toLowerCase(); }

// String-aware JSONC strip (the CoalMine #12 fix: a value ending in a backslash before a
// later // must not desync the comment stripper) + prototype-pollution guard: drop
// __proto__/constructor/prototype via the JSON.parse reviver so an untrusted PROJECT
// config can't pollute the merged config's prototype through the Object.assign in
// readCfg (OWASP prototype pollution; series-consistent with CoalBoard/CoalHearth).
// The return shape widened from a bare cfg to { cfg, reason } so a CALLER
// can tell "parsed to {}" apart from "failed to parse" -- the reviver above is untouched
// (never weakened for this). `reason` is 'malformed JSON' when JSON.parse threw, or null
// on any other outcome, INCLUDING valid JSON that is not a plain object (`[1,2]`/`"x"`/
// `3`): the flock's UNREADABLE string names only three reasons and "malformed JSON"
// would be FALSE for that fourth shape, so it stays silently {} exactly as before this
// change (a pending flock question, named in the coder's return, never resolved here).
function parseJsonc(text) {
  try {
    const clean = String(text).replace(/"(?:\\[\s\S]|[^"\\])*(?:"|\\?$)|\/\/.*|\/\*[\s\S]*?(\*\/|$)/g, (m, close) => (m[0] === '"' || (m[1] === '*' && close !== '*/') ? m : ''));
    const p = JSON.parse(clean, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));
    return { cfg: (p && typeof p === 'object' && !Array.isArray(p)) ? p : {}, reason: null };
  } catch { return { cfg: {}, reason: 'malformed JSON' }; }
}

// The largest config read. The library carries the same number (scripts/lib/repo-fs.mjs), and the
// witness test keeps the two equal. An oversize config reads as the defaults, silently.
const MAX_CONFIG_BYTES = 1024 * 1024;

// ino 0 on either side means the volume reports no file identity: the compare is skipped, as the old name check was.
function sameFileId(a, b) {
  return a.ino === 0n || b.ino === 0n || (a.dev === b.dev && a.ino === b.ino);
}

function changedError() {
  const e = new Error('the file changed between the check and the read');
  e.code = 'ECHANGED';
  return e;
}

// The pin of a PROJECT candidate, and the identity it takes. Returns the name's bigint lstat when the candidate is admitted, else null (fail closed).
// The lstat is taken BEFORE the realpath: a name replaced after this realpath resolves to the new file, but the identity already taken is the admitted file's, and the
// reader's compare refuses the new one. A link at the name is refused here, as the realpath equality always refused it (its lstat is the link itself).
// The expectation stays the hand-joined literal (the allowlist form); only the candidate is canonicalised. Any throw is a refusal.
function pinProjectFile(lvl, file) {
  try {
    if (typeof lvl !== 'string' || typeof file !== 'string' || !lvl || !file) return null;
    const rel = path.relative(lvl, file);
    if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
    const id = fs.lstatSync(file, { bigint: true });
    if (id.isSymbolicLink()) return null; // a link at the name is never admitted; a directory is the reader's own refusal (EISDIR), never this one
    return fs.realpathSync.native(file) === path.join(fs.realpathSync.native(lvl), rel) ? id : null;
  } catch { return null; }
}

// One descriptor: the file type and the size are judged on it, then the same descriptor is read.
// A PINNED read (the project config) compares both its lstat and its opened handle with the identity the pin took, never with an identity taken
// here. A link at the name is refused (the pin never admits one). Without a pin (the global config, the user's own folder) the name's own identity is judged and a link
// is followed, as before. A file swapped in after the pin is refused with ECHANGED, which readConfigFile already treats as an unreadable config: the hook stays silent
// (Phoenix #4, #13). The lstat and the open of the name stay in this one function.
// A folder in the config's chain swapped for a link AFTER the pin is followed by the open, and the compare with the pin's identity refuses it when the link leads to
// a different file (a hard link to the same file it cannot see). Node's file API has no open relative to a folder handle on Windows or macOS. See SECURITY.md, Planted Links.
function readBoundedConfig(file, pin) {
  const named = fs.lstatSync(file, { bigint: true });
  let expected;
  if (pin) {
    if (named.isSymbolicLink() || !sameFileId(named, pin)) throw changedError();
    expected = pin;
  } else {
    expected = named.isSymbolicLink() ? fs.statSync(file, { bigint: true }) : named;
  }
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));
  try {
    const id = fs.fstatSync(fd, { bigint: true });
    if (!sameFileId(id, expected)) throw changedError();
    const st = fs.fstatSync(fd);
    if (!st.isFile()) {
      const e = new Error('not a regular file');
      e.code = st.isDirectory() ? 'EISDIR' : 'ENOTFILE';
      throw e;
    }
    if (st.size > MAX_CONFIG_BYTES) {
      const e = new Error('config is larger than the bound');
      e.code = 'ECONFIGTOOLARGE';
      throw e;
    }
    const buf = Buffer.alloc(st.size);
    let got = 0;
    while (got < st.size) {
      const n = fs.readSync(fd, buf, got, st.size - got, got);
      if (n === 0) break;
      got += n;
    }
    return buf.subarray(0, got).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

// Read + parse ONE candidate config file, returning { cfg, reason }. The
// read and the parse are two separate failure sites -- readBoundedConfig opens the file,
// judges its type and size on the descriptor (a DIRECTORY or a non-file, an oversize file),
// and only then reads it, so a DIRECTORY or a permission failure is caught here, before
// parseJsonc ever sees any text, and never reaches parseJsonc's own catch (which only ever
// sees a genuine parse failure). Branches on the fs error's CODE, never its message
// (node/runtime.md §7: `error.message` is not a stable API). Any OTHER fs error (a race,
// an exotic code) stays silent -- unchanged behaviour, never a fourth reason invented for it.
function readConfigFile(file, pin) {
  let text;
  try {
    text = readBoundedConfig(file, pin);
  } catch (e) {
    if (e && e.code === 'EISDIR') return { cfg: {}, reason: 'a directory' };
    if (e && e.code === 'ECONFIGTOOLARGE') return { cfg: {}, reason: null };
    // Windows reports an ACL-denied read as EPERM, not EACCES (libuv;
    // chmod cannot deny a read on NTFS, which is why the capability probe below falls
    // back to an icacls-based one). Both are the same user-facing fact -- unreadable.
    if (e && (e.code === 'EACCES' || e.code === 'EPERM')) return { cfg: {}, reason: 'unreadable' };
    return { cfg: {}, reason: null };
  }
  return parseJsonc(text);
}

// realpath a dir to its PHYSICAL path, falling back to a lexical resolve if realpath
// throws (an absent dir has no realpath) — so the stop-at-home compare is like-for-like.
// macOS's os.tmpdir() (and any symlinked HOME) is a symlink: process.cwd() returns the
// realpath (/private/var/...) while os.homedir() returns the raw HOME env (/var/...), so
// a lexical `dir === home` NEVER matches and the walk escapes above home (CoalHearth
// beta.3 realpath-both-sides lesson). Resolve BOTH sides before comparing, through `.native`:
// plain realpathSync does NOT expand a Windows 8.3 short name, so a cwd and a USERPROFILE spelling one
// directory two ways never compared equal and the walk escaped ABOVE home onto a foreign config
// (node/runtime.md section 4 -- an identity compare, so both sides through one resolver; the allowlist
// case in that section does not apply here). Exported so configure.mjs spells cwd the same way.
function physical(p) {
  try { return fs.realpathSync.native(p); } catch { return path.resolve(p); }
}

// The shape the owner designated on 2026-08-08: per-project config now
// lives under an agent dir, never bare at the project root. Fixed fallback order (first
// found wins) -- .gemini has no current consumer in this room, probed only for
// flock-consistency (every room checks the same three, so a project's choice of agent dir
// never depends on which room's config is being read).
// Exported so scripts/lib/pointer-check.mjs's caller DERIVES the pointer gate's
// agent-home roots from this array rather than hand-copying it -- the exact CoalTipple
// failure mode, which also applies to a DIFFERENT hand-kept list: ourRoots.
const AGENT_DIR_ORDER = ['claude', 'agents', 'gemini'];

// The agent-dir list for one walk: the EXECUTING agent's own dir first (own-dir may be
// absent from AGENT_DIR_ORDER's fixed positions -- e.g. a 4th agent this room doesn't
// otherwise probe -- so it is prepended, not looked up in the fixed list), then the fixed
// fallback order (own dir deduped out so it is never checked twice). The dedup has no
// OBSERVABLE behavior (checking one path twice changes nothing) -- it is correct by
// TRACE, not by test; no case in hooks.test.mjs proves it, none can.
function agentDirsFor(ownAgentDir) {
  return ownAgentDir ? [ownAgentDir, ...AGENT_DIR_ORDER.filter((d) => d !== ownAgentDir)] : AGENT_DIR_ORDER;
}

// The flock's ONE canonical project-config path, shown verbatim in every migration /
// ignored-file notice below (every room names the same path).
const CANONICAL_PATH = '.claude/coal/coalface.json';

// Ordered per-level candidate list for one directory, first existing file wins (the flock's unified legacy list). Three tiers, each in agent-dir order:
//   1. CANONICAL  <dir>/.<agent>/coal/coalface.json
//   2. LEGACY (nested)  <dir>/.<agent>/.coalface.json   -- the pre-2026-08-08 shape written
//      inside an agent dir; built over the SAME agent-dir list as tier 1 (head ruling),
//      so `.claude` is covered as the row requires and `.agents`/`.gemini` come along
//      consistently (no shipped room ever wrote those two nested shapes -- they are
//      honoured only for flock-consistency, the same reason `.gemini` is probed at all).
//   3. LEGACY (root)    <dir>/.coalface.json
// Canonical beats both legacies at the same level; the nested legacy beats the root one.
// `legacy` marks tiers 2-3 so a hit can be NOTED (loadCfg) without a second path parse.
function candidatesFor(dir, ownAgentDir) {
  const dirs = agentDirsFor(ownAgentDir);
  return [
    ...dirs.map((d) => ({ file: path.join(dir, `.${d}`, 'coal', 'coalface.json'), legacy: false })),
    ...dirs.map((d) => ({ file: path.join(dir, `.${d}`, '.coalface.json'), legacy: true })),
    { file: path.join(dir, '.coalface.json'), legacy: true },
  ];
}

// The NON-CANDIDATE paths worth naming at one directory level -- a `.coalface.json` (or
// its dotless twin) a user might reasonably write and the walk would otherwise pass over
// in silence. Defined as: ONE path component away from a real candidate, at a level the
// walk already visits --
//   <dir>/coalface.json                     dotless typo of the root legacy
//   <dir>/.<agent>/coalface.json            missing the `coal/` segment (or the dot)
//   <dir>/.<agent>/coal/.coalface.json      the legacy dot-name inside the canonical dir
// Seven paths for the CC hook (three agent dirs). NOT probed, by design: an agent dir
// outside the three (would need a directory listing -- a crawl, not a probe); case
// variants (a case-insensitive volume already matches them as candidates, a
// case-sensitive one is a different file); any level the walk does not visit (above the
// winning level, at or above home); and the GLOBAL layer (~/.claude/), out of scope.
function strayPathsFor(dir, ownAgentDir) {
  const dirs = agentDirsFor(ownAgentDir);
  return [
    path.join(dir, 'coalface.json'),
    ...dirs.map((d) => path.join(dir, `.${d}`, 'coalface.json')),
    ...dirs.map((d) => path.join(dir, `.${d}`, 'coal', '.coalface.json')),
  ];
}

// Walk UP from cwd (a hook cwd may be a SUBDIR, not the project root — Phoenix #10),
// checking the full candidate list (canonical -> nested legacy -> root legacy, own agent
// dir first inside each tier) AT EACH LEVEL before moving to the parent — so a new-shape
// config one level down always wins over a legacy config further up, matching the
// pre-migration nearest-wins behavior. STOP at the home dir: its config is the GLOBAL
// (read separately from ~/.claude/), and nothing above home is "this project" (also keeps
// a hermetic test sandboxed under the real home from leaking upward — the CoalBoard
// v1.5.1 lesson). ownAgentDir: the executing agent's own identity ('claude' for the CC
// hook, 'agents' for the Antigravity adapter) — undefined falls back to the fixed order
// alone (defensive; every real caller in this file passes one explicitly).
// Returns { file, legacy, strays }: `strays` is filled ONLY when probeStrays is true and
// only for levels the walk actually reads (the winning level included, nothing above it),
// so a caller that does not report (findProjectHit, the configure.mjs write path) pays
// nothing for the probe (Phoenix #3: the probe is 7 existsSync per visited level).
// The folders come from project-walk.cjs (the one walk the engine and configure.mjs also ask); `root` is where a new config is written, `outside` says the start is outside home.
function walkProject(ownAgentDir, probeStrays) {
  const out = { file: null, legacy: false, strays: [], dir: null, root: null, outside: false }; // dir: the level the winning file sits at (the pin containedProjectFile checks against)
  try {
    const { projectLevels } = require('../skills/coalface/scripts/project-walk.cjs');
    const walk = projectLevels({ cwd: process.cwd(), home: os.homedir(), projectDir: process.env.CLAUDE_PROJECT_DIR });
    out.root = walk.root;
    out.outside = walk.outside;
    for (const dir of walk.levels) {
      if (probeStrays) {
        for (const s of strayPathsFor(dir, ownAgentDir)) if (fs.existsSync(s)) out.strays.push(s);
      }
      for (const c of candidatesFor(dir, ownAgentDir)) {
        if (fs.existsSync(c.file)) { out.file = c.file; out.legacy = c.legacy; out.dir = dir; return out; }
      }
    }
  } catch {}
  return out;
}

// The whole walk result ({ file, legacy, dir, ... }) for a caller that must know the LEVEL the file sits at
// (scripts/configure.mjs pins its containment check to it). Same walk, no notices, no stray probe.
function findProjectHit(ownAgentDir) {
  return walkProject(ownAgentDir, false);
}

// hooks-safety.md section 6 row 10, as amended 2026-10-04, and node/runtime.md section 4 bind this read. The project config ARRIVES WITH A CLONED REPO, so a link
// planted at the candidate file, or at a folder above it under its level (a junction on Windows, a symlink on POSIX), would make this hook read a file OUTSIDE the project.
// A candidate is accepted only when its realpath is EXACTLY the literal location the walk built: the level's realpath joined with the candidate's relative path. Only the
// candidate is canonicalised; the expectation is the hand-joined literal (the allowlist form, never "both sides through one resolver", which would let a link move the
// expectation with it). Both sides go through realpathSync.native (an 8.3 alias spells one folder two ways under plain realpath). Any throw is a refusal, never a lexical
// fallback (fail closed). A link to ANOTHER folder inside the project is refused too: the pin is the literal folder, not "inside the project". A differently cased
// spelling of an existing folder on a case-insensitive volume never matches the literal either, which is the safe direction (the config is not read, nothing is written).
// Residue, named: the swap of the NAME after the pin is closed, since the read compares the identity the pin took. What stays is a folder in the chain
// swapped in the same window (SECURITY.md, Planted Links), which the compare refuses unless the link leads to a hard link of the same file.
function containedProjectFile(lvl, file) {
  return pinProjectFile(lvl, file) !== null;
}

// The write twin, for a target that may not exist yet (scripts/configure.mjs): every entry from the level down to the target that EXISTS must resolve to its literal
// location, so a link at the file, at a folder between, or one that dangles (its realpath throws) refuses the write. The first entry that is absent ends the walk with
// true: everything below it is created by the caller under a parent already verified. Same literal pin, same fail-closed rules, same named residue as above.
function containedWriteTarget(lvl, target) {
  try {
    if (typeof lvl !== 'string' || typeof target !== 'string' || !lvl || !target) return false;
    const rel = path.relative(lvl, target);
    if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return false;
    let cur = lvl;
    let literal = fs.realpathSync.native(lvl);
    for (const part of rel.split(path.sep)) {
      cur = path.join(cur, part);
      literal = path.join(literal, part);
      try {
        fs.lstatSync(cur);
      } catch (e) {
        if (e && e.code === 'ENOENT') return true; // absent: nothing below it exists either
        return false;
      }
      if (fs.realpathSync.native(cur) !== literal) return false;
    }
    return true;
  } catch { return false; }
}

// The fourth UNREADABLE reason (the flock's other three: malformed JSON / a directory / unreadable). A refused project candidate contributes {} exactly like an absent file,
// so the clamp then holds the global; the SELECTION is unchanged (a refused candidate still wins the walk, as an unreadable one does).
const OUTSIDE_REASON = 'it resolves outside its folder';
// A component of the path that is a regular FILE (an lstat or realpath under it reads ENOTDIR on POSIX) is refused by the pin too, and "outside its folder (a link ...)"
// named the wrong cause for it. One place computes the reason, refusalReason below, for the read-side report and for scripts/configure.mjs's FAIL line alike.
const NOT_FOLDER_REASON = 'a component of the path is not a folder';

// Why a candidate was refused, for the report only (nothing is read either way). A file the user's own permissions deny cannot be resolved (the ACL or mode that blocks the
// read blocks the realpath too), and calling that "outside its folder" would be false: it keeps the flock's third reason, "unreadable". A component that is a file (ENOTDIR) is
// NOT_FOLDER_REASON. Any other failure is the outside reason. (Windows reads a path under a file as ENOENT, so there the pin passes it and the folder walk of configure.mjs refuses it.)
function refusalReason(file) {
  try {
    fs.realpathSync.native(file);
  } catch (e) {
    if (e && (e.code === 'EACCES' || e.code === 'EPERM')) return 'unreadable';
    if (e && e.code === 'ENOTDIR') return NOT_FOLDER_REASON;
  }
  return OUTSIDE_REASON;
}

// Config-cascade clamp (hooks-safety.md §9): the project .coalface.json ARRIVES
// WITH A CLONED REPO -- untrusted. A plain project-wins overlay lets it ESCALATE
// a consent-bearing enum past what the user's own global config explicitly
// chose (off -> on = unsolicited fan-out spawning; off -> auto on updateMode =
// an unsolicited networked update check). Index 0 = safest/quietest. Precedents,
// same shape verbatim (one flock, one color): CoalMine `updateMode`
// (hooks/_shared/node-config.js) · CoalWash `mergeSafety` (scripts/lib/config-load.mjs).
//
// The two orderings are DELIBERATELY DIFFERENT (station-3 verified 2026-07-27,
// per-key -- do NOT "fix" them to match): for coalfaceMode, `on` forces
// scouting EVERY prompt = max spend, so it is loudest and `auto` sits in the
// MIDDLE; for updateMode, `auto` genuinely IS the loudest (standing consent to
// check+offer unprompted), so it sits LAST. Derive loudest/quietest from what
// the value actually causes for THIS key, never assume a shared shape.
const SAFER_ENUM = {
  coalfaceMode: ['off', 'auto', 'on'],
  updateMode: ['off', 'remind', 'ask', 'auto'],
};
// A user who never wrote a global config is not thereby unprotected -- the
// schema's factory default IS their implicit stance. Must match modeOf()'s
// and updateDue()'s own hardcoded fallbacks below.
const SAFER_ENUM_DEFAULT = { coalfaceMode: 'auto', updateMode: 'ask' };

// ownAgentDir: which agent is executing right now ('claude' from the CC hook's own main()
// below, 'agents' from hooks/ag-conductor.js) -- see walkProject. The GLOBAL config
// home (~/.claude/.coalface.json) is UNCHANGED by this pass -- a scoping decision, not a
// settled fact: the design doc's opening paragraph implies every skill's global home moves
// to ~/.claude/coal/<skill>/, but this room's own checklist item 3 names only the
// update-check stamp, and CoalBoard's shipped precedent in the same namespace move made the
// identical narrower call. The doc itself is inconsistent here, and it was left open rather than resolved in this room.
// The merged config PLUS the notices a report-capable caller emits: one
// `LEGACY:` line when the winning project file is a legacy shape (this names the
// canonical path to migrate to; it deliberately does NOT claim the file was READ -- a
// directory or a malformed file at a legacy path is a hit that parses to nothing, and
// "still read" would then be false), one `IGNORED:` line per NON-candidate
// `.coalface.json` the walk passed over, one `UNREADABLE:` line per
// candidate that EXISTS but could not be read as a config (malformed JSON / a directory
// / unreadable) -- the SELECTION is unchanged (an unreadable candidate still wins the
// walk and still contributes {}, exactly as before this change); only the silence goes.
// `probeStrays` false = the read-only shape (readCfg): no probe, no notices, byte-
// identical to the read cost from before the stray-file probe existed -- the UNREADABLE check below costs nothing
// extra either (it reads the SAME caught error's own `.code`, no new stat).
// The NOT READ notice (57f3-b): when the project folder is now another folder than the rule before this version would have read, one line names the folder
// that was passed over. Three forms: a .git the runner cannot confirm as its own; a .git that is its own but is not the project folder; no .git at all.
function notReadNotice(ownAgentDir, root) {
  try {
    const { oldRoot } = require('../skills/coalface/scripts/project-walk.cjs');
    const { ownedByRunner } = require('../skills/coalface/scripts/project-root.cjs');
    const home = os.homedir();
    const old = oldRoot({ cwd: process.cwd(), home, hasConfig: (dir) => candidatesFor(dir, ownAgentDir).some((c) => fs.existsSync(c.file)) });
    if (!old || physical(old) === physical(root)) return null;
    const oldGit = path.join(old, '.git');
    if (fs.existsSync(oldGit)) {
      if (!ownedByRunner(old, oldGit)) return `NOT READ: ${old} has a .git but could not be confirmed as yours, so no config is read from it; the project folder is now ${root}. If ${old} is your project, start the session in it.`;
      return `NOT READ: ${old} is not the project folder, so no config is read from it; the project folder is now ${root}. If ${old} is your project, start the session in it.`;
    }
    const topOfDisk = path.dirname(physical(home)) === physical(home);
    const where = topOfDisk ? 'is not counted as inside your home folder, which is the top folder of the disk' : 'is outside your home folder';
    return `NOT READ: ${old} ${where}, so a config file there no longer marks the project; the project folder is now ${root}. If ${old} is your project, run git init in it and start the session there: its config then counts again. Otherwise put the config at ${CANONICAL_PATH} in the project folder.`;
  } catch { return null; }
}

function loadCfg(ownAgentDir, probeStrays) {
  let globalCfg = {};
  let projectCfg = {};
  const notices = [];
  try {
    const f = path.join(os.homedir(), '.claude', '.coalface.json');
    if (fs.existsSync(f)) {
      const r = readConfigFile(f);
      globalCfg = r.cfg;
      if (probeStrays && r.reason) notices.push(`UNREADABLE: ${f} exists but is not a readable config (${r.reason}); it was skipped — canonical = ${f}`); // The GLOBAL tier names its OWN path (no project location to move to)
    }
  } catch {}
  const hit = walkProject(ownAgentDir, probeStrays); // never throws (its own try/catch)
  try {
    if (hit.file && fs.existsSync(hit.file)) {
      const pin = pinProjectFile(hit.dir, hit.file); // The identity is taken by the pin, and the read compares with it
      const r = pin ? readConfigFile(hit.file, pin) : { cfg: {}, reason: refusalReason(hit.file) };
      projectCfg = r.cfg;
      if (probeStrays && r.reason) notices.push(`UNREADABLE: ${hit.file} exists but is not a readable config (${r.reason}); it was skipped — canonical = ${CANONICAL_PATH}`);
    }
  } catch {}
  if (hit.file && hit.legacy) notices.push(`LEGACY: ${hit.file} is a legacy config path; canonical = ${CANONICAL_PATH}`);
  for (const s of hit.strays) notices.push(`IGNORED: ${s} is not a config path; canonical = ${CANONICAL_PATH}`);
  if (probeStrays && hit.outside && hit.root) {
    const named = notReadNotice(ownAgentDir, hit.root);
    if (named) notices.unshift(named); // the first line of the notices
  }
  const out = { ...globalCfg, ...projectCfg }; // project overlays global per key
  for (const [key, order] of Object.entries(SAFER_ENUM)) {
    if (projectCfg[key] === undefined) continue; // no project override attempted -> nothing to clamp
    // Global's explicit choice is the floor; absent OR UNRECOGNIZED (a malformed
    // value is not an explicit choice either) -> the factory default is the floor
    // A silent/garbled global is not an open door (case 25/27/29).
    const globalSet = globalCfg[key] !== undefined && order.indexOf(String(globalCfg[key]).toLowerCase()) !== -1;
    const floor = globalSet ? globalCfg[key] : SAFER_ENUM_DEFAULT[key];
    const gi = order.indexOf(String(floor).toLowerCase()); // always valid: SAFER_ENUM_DEFAULT members are schema-valid
    const pi = order.indexOf(String(projectCfg[key]).toLowerCase());
    // pi === -1: the project value does not parse against the enum at all -- the
    // untrusted side is REJECTED outright, never passed through as the raw
    // shallow-merge value (that was the fail-open hole: a malformed project value
    // used to fall through `out` untouched instead of being clamped, case 30).
    out[key] = (pi !== -1 && pi <= gi) ? projectCfg[key] : floor; // project may not be LOUDER than the floor
  }
  return { cfg: out, notices };
}

// The read-only entry every existing caller uses: the merged config, nothing else.
function readCfg(ownAgentDir) {
  return loadCfg(ownAgentDir, false).cfg;
}

// Append notices to the FINAL message, one per line. The `[CoalFace]` prefix is supplied
// at the call site exactly like the update nudge and the language lock: only when the
// message would otherwise be empty, so a notice-only message still carries exactly ONE
// prefix and a notice never doubles one. Newline-separated so each notice is its
// own greppable line and the flock's exemplar `IGNORED: ...` shape stays verbatim.
// CWE-117: a notice carries a path a stranger's folder name can hold, so every control character and both Unicode line
// separators are written as a \uXXXX escape before the line is joined. A forged line then stays one visibly escaped line.
const RAW_NOTICE_CHAR = new RegExp('[\\x00-\\x1f\\x7f' + String.fromCharCode(0x2028, 0x2029) + ']', 'g');
const noticeEscape = (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0');
function appendNotices(msg, notices) {
  let m = msg;
  for (const n of notices) {
    const safe = String(n).replace(RAW_NOTICE_CHAR, noticeEscape);
    m += (m ? '\n' : '[CoalFace] ') + safe;
  }
  return m;
}

// Clamped reads: an out-of-range/wrong-type value silently degrades to the default,
// never misbehaves (hooks-safety: every numeric a hook reads is range-clamped).
function modeOf(cfg) {
  const m = lc(cfg.coalfaceMode || 'auto');
  return (m === 'on' || m === 'off') ? m : 'auto';
}
function floorOf(cfg) {
  const v = cfg.autoFanoutFloor;
  return (Number.isInteger(v) && v >= 1 && v <= 50) ? v : 4;
}

// Self-update is kind-1 (series-standard, mirrors the CoalHearth/CoalBoard conductors):
// the HOOK only SCHEDULES (a throttled, crash-safe stamp — written BEFORE the directive
// prints, so a crash never re-nags; no network ever, Phoenix #7); the AGENT verifies the
// latest tag online (the /coalface:update procedure) and offers the update.
// The machine-global half of the config-namespace move (see `walkProject`): the stamp's new home is
// ~/.claude/coal/coalface/update-check. Read-new-fallback-old (a pre-migration stamp's
// throttle window still holds -- no re-nag on the first post-migration run) /
// write-new-drop-old (every write lands only at the new path; an old-shape file found on
// a write is removed in the same operation -- no-old-version-leftover, never on a
// read-only path per Phoenix #5).
const OLD_STAMP = () => path.join(os.homedir(), '.claude', '.coalface-update-check');
const NEW_STAMP = () => path.join(os.homedir(), '.claude', 'coal', 'coalface', 'update-check');

// The stamp is written through a per-pid temp in the SAME folder, opened 'wx', then renamed over the stamp. A link planted at the
// stamp path is replaced as an entry, never written through; a failure removes the temp this write created and leaves the old stamp (no in-place
// fallback). A temp name that already stands is left alone: the open failed before this write made it, so the removal is not ours to make.
// Everything stays inside updateDue's catch (Phoenix #4: silent, exit 0).
function writeStampAtomic(file, text) {
  const temp = `${file}.${process.pid}.tmp`;
  let made = false;
  let renamed = false;
  try {
    const fd = fs.openSync(temp, 'wx');
    made = true;
    try { fs.writeFileSync(fd, text); } finally { fs.closeSync(fd); }
    fs.renameSync(temp, file);
    renamed = true;
  } finally {
    if (made && !renamed) { try { fs.rmSync(temp, { force: true }); } catch {} }
  }
}

function updateDue(cfg) {
  try {
    if (lc(cfg.updateMode || 'ask') === 'off') return false;
    // Clamp on read: updateCheckDays:0 must NOT mean "nag every session".
    const days = (Number.isInteger(cfg.updateCheckDays) && cfg.updateCheckDays >= 1 && cfg.updateCheckDays <= 365) ? cfg.updateCheckDays : 14;
    let last = 0;
    try { last = Number(String(fs.readFileSync(NEW_STAMP(), 'utf8')).trim()) || 0; } catch {}
    if (!last) { try { last = Number(String(fs.readFileSync(OLD_STAMP(), 'utf8')).trim()) || 0; } catch {} } // read-new-fallback-old
    const now = Date.now();
    if (last && now - last < days * 86400000) return false; // inside the window: not due
    try {
      fs.mkdirSync(path.dirname(NEW_STAMP()), { recursive: true });
      writeStampAtomic(NEW_STAMP(), String(now)); // schedule: stamp the check now, new home only (temp, then rename)
      fs.rmSync(OLD_STAMP(), { force: true }); // write-new-drop-old
    } catch {}
    return true; // due — first run (last === 0) or the window has elapsed
  } catch { return false; }
}

// The standing fan-out-discipline directive for a merged config — '' when the
// discipline is off. THE one copy of the text: the CC SessionStart path (main below)
// and the Antigravity adapter (hooks/ag-conductor.js) both emit exactly this string
// (the CoalHearth journal-step one-flock pattern: shared core, thin platform adapters).
function directiveFor(cfg) {
  const mode = modeOf(cfg);
  if (mode === 'auto') {
    return `[CoalFace] Fan-out discipline (auto). Any fan-out of >= ${floorOf(cfg)} units rides the /coalface contract instead of ad-hoc spawning: scout the worksite -> deterministic partition -> workers return anchor-edit orders as text -> QC scope+spec at collection -> single-writer sequential apply behind a pre-swarm snapshot + domain gate -> receipt. Wallet: DOLLAR cost stays ~solo only on cheaper worker tiers (raw tokens run HIGHER — fan-out xN the per-sub baseline), not tokens. Below the floor, ad-hoc spawns stay zero-ceremony; manual /coalface convenes it any time.`;
  }
  if (mode === 'on') {
    return '[CoalFace] Fan-out discipline FORCED (on). Scout EVERY prompt for decomposable work and fan it out via the /coalface contract (scout -> partition -> anchor-edit orders -> QC -> single-writer apply behind a snapshot -> receipt); only non-decomposable work runs solo. Wallet: DOLLAR cost stays ~solo only on cheaper worker tiers (raw tokens run HIGHER — fan-out xN the per-sub baseline), not tokens.';
  }
  return '';
}

// A clause for a LOCKED (non-auto) language value — '' on auto/absent/unrecognized
// (Phoenix #13 zero-noise: the factory default IS the behaviour, so a directive saying
// "follow the conversation" is pure noise; an unrecognized value clamps to auto exactly
// like modeOf/floorOf above, never a raw pass-through). Values hardcoded here rather than
// imported from scripts/lib/config-schema.mjs — a CJS hook cannot require() an ESM module
// (node/runtime.md §3), and every other clamp in this file (modeOf, floorOf) is already
// self-contained the same way.
//
// Applied to the FINAL non-empty message at BOTH emit sites (main() below,
// hooks/ag-conductor.js after its directiveFor(...) call) — NEVER folded into
// directiveFor alone. The hole that creates: directiveFor returns '' when
// coalfaceMode:off, but the self-update nudge in main() still fires (updateMode is its
// own off-switch, orthogonal) — a lock living only inside directiveFor would silently
// skip that nudge-only message.
// NO `[CoalFace]` PREFIX HERE — the prefix belongs at the CALL
// SITE, exactly like the self-update nudge below (`(msg ? ' ' : '[CoalFace] ') + '...'`).
// A prefix embedded in the return value doubles it whenever the message is already
// non-empty (directive+lock, or nudge+lock) — 3 of 5 reachable states, measured by
// Both call sites (main() below, hooks/ag-conductor.js) supply the prefix the
// same way the nudge does.
const LANGUAGE_VALUES = ['auto', 'th', 'en', 'ja', 'zh', 'es'];
function languageLock(cfg) {
  const v = lc(cfg.language || 'auto');
  if (v === 'auto' || !LANGUAGE_VALUES.includes(v)) return '';
  return `Reply language locked to '${v}'. Translate PROSE only -- commands, paths, identifiers, config keys, tier/effort/grade/model names and severity labels stay VERBATIM.`;
}

function main() {
  let input = {};
  try { const p = JSON.parse(readStdin() || '{}'); if (p && typeof p === 'object' && !Array.isArray(p)) input = p; } catch {}
  const event = input.hook_event_name || input.hookEventName || '';
  // SessionStart ONLY — any other/unknown event stays silent (Phoenix #13 zero-noise).
  if (event !== 'SessionStart') return;

  // probeStrays=true: this SessionStart line is the one place a NON-candidate config is
  // named -- on the already-sanctioned channel, never a new one.
  const { cfg, notices } = loadCfg('claude', true); // this hook only ever runs under Claude Code
  let msg = directiveFor(cfg);
  // mode 'off' -> no directive; self-update is ORTHOGONAL (its own off-switch is
  // updateMode), so it still fires when the discipline is off — the keys are independent.
  if (updateDue(cfg)) {
    // Per updateMode, like the sibling conductors: auto = the standing consent covers the CHECK (never the update itself), ask = offer the check, remind = one line, no check.
    const updateMode = lc(cfg.updateMode || 'ask');
    const nudge = updateMode === 'auto'
      ? '[self-update due] Standing consent (updateMode auto): run the /coalface:update check now: web-check the latest CoalFace tag vs the installed plugin.json version; if newer, OFFER `claude plugin update coalface@coalface` and never apply it unasked; if current, say "up to date"; if git/network is unavailable, say so and suggest updating manually later (never assume). The hook only scheduled it.'
      : updateMode === 'remind'
        ? '[self-update due] Reminder only (updateMode remind): tell the user in one line that a CoalFace update check is due and they can run /coalface:update when they like; do not web-check and do not ask.'
        : '[self-update due] Offer the /coalface:update check: web-check the latest CoalFace tag vs the installed plugin.json version; if newer, OFFER `claude plugin update coalface@coalface`; if current, say "up to date"; if git/network is unavailable, say so and suggest updating manually later (never assume). Consent-gated; the hook only scheduled it.';
    msg += (msg ? ' ' : '[CoalFace] ') + nudge;
  }
  // Applied to the FINAL message (after the update nudge), never to directiveFor's
  // own text alone — see languageLock's own comment for the hole this closes. Prefix at
  // the call site, same idiom as the update nudge two lines above.
  const lock = languageLock(cfg);
  if (lock) msg += (msg ? ' ' : '[CoalFace] ') + lock;
  // LEGACY / IGNORED notice lines ride LAST, on their own lines (see appendNotices).
  msg = appendNotices(msg, notices);
  if (msg) process.stdout.write(msg); // sanctioned SessionStart context-injection channel
}

// Shared core for the Antigravity adapter (hooks/ag-conductor.js): the config read +
// the directive text + the language-lock clause stay ONE implementation, never forked
// per platform. Exporting does NOT change the spawned-hook behavior (main still runs
// when this file is the entrypoint, below) — the hermetic tests keep spawning the real
// file (hooks-safety §7). `findProjectHit` exported so
// scripts/configure.mjs's WRITE path resolves through the SAME candidate-search-and-
// stop-at-home walk this hook's own READ path already uses -- the identical bridge
// pointer-check.mjs already crosses for AGENT_DIR_ORDER, not a second copy of the walk.
module.exports = { readCfg, loadCfg, appendNotices, directiveFor, languageLock, AGENT_DIR_ORDER, findProjectHit, containedProjectFile, pinProjectFile, containedWriteTarget, refusalReason, NOT_FOLDER_REASON, physical };

if (require.main === module) {
  try { main(); } catch { /* Phoenix #4: fail-silent, never crash the host */ }
}
// No process.exit() — Phoenix #4 (it would truncate the sanctioned stdout write above).
