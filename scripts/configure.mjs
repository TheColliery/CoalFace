#!/usr/bin/env node
// CoalFace configurator — edit .coalface.json from the command line.
// Flags, parsing, validation, and help all come from one table
// (scripts/lib/config-schema.mjs, shared with verify.mjs): a key added there
// is automatically settable, validated, and documented here.
//
// r31 UNIT 3 (CWK-023, owner-signed ใบ D — configure.mjs is a flock standard: config
// must be CLI-settable, not merely documented, per the 5-standard-systems requirement).
// Exemplars read BOTH: CoalLedger's scripts/configure.mjs (94e994f, the ADOPTER shape)
// and CoalMine's original. CoalLedger's GATED shape taken as the pattern; adaptations
// from it, named:
//   - THE IMPORT RAIL IS THE SHARP ONE HERE, and it is a DIFFERENT split from
//     CoalLedger's: CoalLedger built its own ESM scripts/lib/config-load.mjs because its
//     script and lib are both ESM. This room's config WALK lives in
//     hooks/coalface-conductor.js, which is CJS (node/runtime.md §3 — a CJS file cannot
//     be `require()`d from ESM the way an ESM one can, and the extension IS the module
//     system). Building a second, ESM copy of the walk would be a second source of
//     truth for the same logic — the exact defect config-load.mjs's own header warns
//     against, one level over. So the walk is IMPORTED across the CJS/ESM boundary via
//     the SAME bridge scripts/verify.mjs already crosses for AGENT_DIR_ORDER
//     (`await import(pathToFileURL(...).href)`, cjs-module-lexer resolving
//     `module.exports` into real named exports) — `findProjectHit` is now exported
//     alongside it for exactly this. No local re-walk of candidate dirs here.
//   - parse via OUR parseJsonc(content) (jsonc.mjs), which already carries the
//     proto-pollution guard verify.mjs's own config check relies on — the same file,
//     not a second implementation.
//   - `parseValue` covers ONLY 'int' and 'enum' (config-schema.mjs's own two live
//     types) — no 'bool'/'number'/'strArr' branches ported: this room's schema has
//     never had those types, and porting dead cases would be migrating a type space
//     this room never had (the same "no legacy-key migration block" reasoning
//     CoalLedger's own header gives for skipping CoalMine's rename-migration branch).
//   - no legacy-key migration block, same reason: `git log -p --follow -- scripts/lib/
//     config-schema.mjs` shows every removed line is a `help:` reword, never a rename
//     or a deletion.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CONFIG_SCHEMA, validateValue } from './lib/config-schema.mjs';
import { parseJsonc } from './lib/jsonc.mjs';
import { mkdirRepoParents, writeFileAtomic, refuseIfReadOnly, RepoWriteRefused, readConfigBounded, readConfigBoundedBuffer } from './lib/repo-fs.mjs';
import { execFileSync } from 'node:child_process';
import { gitEnv } from './lib/git-env.mjs';

// BB-533: does git track this file? Asked from the file's own folder, with every GIT_* variable stripped and a timeout. Git absent or the probe failing
// means false, so no sentence is added. It is read BEFORE the move: after it the name no longer exists.
function trackedByGit(file) {
  try {
    const stripped = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
    const env = gitEnv(stripped);
    execFileSync('git', ['ls-files', '--error-unmatch', '--', path.basename(file)], { cwd: path.dirname(file), env, timeout: 10000, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function printHelp() {
  const lines = [
    'CoalFace Configurator Utility',
    'Usage: node scripts/configure.mjs [options]',
    '',
    'Options:',
  ];
  for (const spec of CONFIG_SCHEMA) {
    const flags = [`--${spec.key}`, ...(spec.flags || [])].join(', ');
    lines.push(`  ${flags.padEnd(24)} ${spec.help}`);
  }
  lines.push(`  ${'--global'.padEnd(24)} Write ~/.claude/.coalface.json (the global layer) instead of the project config`);
  lines.push(`  ${'--help, -h'.padEnd(24)} Show this help message`);
  lines.push('');
  lines.push('Examples:');
  lines.push('  node scripts/configure.mjs --coalfaceMode on --bandwidth 50');
  lines.push('  node scripts/configure.mjs --language th');
  lines.push('  node scripts/configure.mjs --global --updateMode auto');
  console.log(lines.join('\n'));
}

// Parse one raw CLI value against a spec. Returns { value } or { error }. Only 'int'
// and 'enum' — config-schema.mjs's own two live types (see the file header for why
// no other case is ported).
function parseValue(spec, raw) {
  switch (spec.type) {
    case 'int': {
      // Number(), not parseInt — a float ("5.9") or a garbage tail ("50abc") is
      // REJECTED outright rather than silently truncated. validateValue then runs the
      // SAME int+range contract verify.mjs enforces on the JSON value, so the CLI
      // parser and the JSON validator cannot drift apart.
      const n = Number(raw);
      const err = validateValue(spec, n);
      if (err) return { error: `${spec.key} ${err}` };
      return { value: n };
    }
    case 'enum': {
      const v = (raw || '').toLowerCase();
      if (!spec.values.includes(v)) {
        return { error: `${spec.key} must be one of: ${spec.values.join(', ')}` };
      }
      return { value: v };
    }
    default:
      return { error: `internal: unknown spec type '${spec.type}'` };
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    printHelp();
    return;
  }

  // The bridge (see the file header): this room's config WALK is not re-implemented
  // here. `findProjectHit('claude')` is the IDENTICAL search hooks/coalface-conductor.js
  // itself runs for `readCfg('claude')` — own agent dir first, then the fixed
  // AGENT_DIR_ORDER fallback, then the LEGACY root dotfile, stopping at home. Running
  // configure.mjs under Claude Code is the only supported entry today (same assumption
  // the hook's own `main()` makes at its one call site), so 'claude' is hardcoded here
  // exactly as it is there.
  const { findProjectHit, containedWriteTarget, pinProjectFile, refusalReason, NOT_FOLDER_REASON, AGENT_DIR_ORDER, physical } = await import(pathToFileURL(path.join(repo, 'hooks', 'coalface-conductor.js')).href);

  // --global targets ~/.claude/.coalface.json (readCfg's own hardcoded global home);
  // default targets the project config. The hook merges the two per key
  // (SAFER_ENUM-clamped for consent-bearing keys) — this tool edits exactly ONE layer
  // per invocation, never the merged view.
  const globalIdx = args.indexOf('--global');
  const isGlobal = globalIdx !== -1;
  if (isGlobal) args.splice(globalIdx, 1);

  // The ONE spelling of cwd for this whole run (CWK-125): findProjectHit returns paths built from physical(startDir)
  // (the .native spelling), and the write level is built from it, so a raw process.cwd()
  // spelled as a Windows 8.3 alias (the runner profile path, RUNNER~1) never matched and a legacy config was written back IN
  // PLACE, never migrated (CoalBoard 5733c20: a CI red on a runner whose username is long enough to alias).
  const cwd = physical(process.cwd());
  const globalPath = path.join(os.homedir(), '.claude', '.coalface.json');
  const hit = isGlobal ? null : findProjectHit('claude'); // the walk the hook reads with, plus the level the file sits at
  const foundProjectPath = hit ? hit.file : null;
  const readPath = isGlobal ? globalPath : foundProjectPath;
  // Both LEGACY shapes the hook reads at this level (UMB-133): the root dotfile and the
  // nested `.<agent>/.coalface.json`. A config found at either migrates on this write.
  // 16e R7: read from the walk's own verdict (hit.legacy), so a legacy config found at a PARENT level migrates at that level too, not only one at cwd.
  const readIsLegacy = !isGlobal && !!hit && hit.file !== null && hit.legacy;
  // WRITE goes back to wherever the config was found, EXCEPT a config found at a
  // LEGACY shape (root dotfile or nested) migrates on this write — to the FIRST agent dir the project
  // ALREADY HAS on disk (never a bare .claude planted into a project that only uses
  // .agents/.gemini), falling back to .claude only when the project has none of the
  // three (move-on-CONFIG-WRITE-only, Phoenix #5 — a hook never performs this move on
  // a mere read; this is a CLI script the user/agent explicitly runs).
  const writePath = isGlobal
    ? globalPath
    : readPath === null ? ownDirDefault(hit.root ?? cwd, AGENT_DIR_ORDER) : readIsLegacy ? ownDirDefault(hit.dir, AGENT_DIR_ORDER) : readPath;

  // 14a unit 1 (E2-4 class): the project config sits in a folder a cloned repo supplies, so a link planted at the file or at a folder above it would send the read, the .bak
  // copy and the write outside the project. Every project path this run touches is pinned to its literal location BEFORE anything is read or written (the check lives in
  // hooks/coalface-conductor.js beside the read-side twin): the config found by the walk is checked against the level the walk found it at, the write target against the level it
  // will be created under (cwd for a new config, the found level for a migrated one). A refused path writes nothing, removes nothing, and ends the run with one clean FAIL line. The global file is the
  // user's own and is not a project path. Residue, named (29ny): the project config's read compares the opened file with the identity its pin took, so a name swapped between the pin and the read is refused; a folder in the chain swapped in that window is refused too, unless the link leads to a hard link of the same file (29nr).
  // 17c (a): the reason comes from the conductor's refusalReason, the one place that names it (a file in the chain is not "a link").
  const refuse = (p) => {
    const why = refusalReason(p);
    const text = why === NOT_FOLDER_REASON
      ? `${NOT_FOLDER_REASON} -- make that path a real folder inside the project (remove the file that sits there) and re-run`
      : why === 'unreadable'
        ? 'it could not be inspected (permission denied) -- fix the permissions on that path and re-run'
        : 'it resolves outside its folder (a link at the file or at a folder above it)';
    console.error(`FAIL ${p}: ${text}; nothing was written`);
    process.exitCode = 1;
  };
  const writeLvl = readPath === null ? (hit.root ?? cwd) : (hit && hit.dir); // a new config goes under the project root the walk found, never a folder above it
  // 29ny (CF-ID-1): the project config's identity is taken by its pin, BEFORE the name is resolved again; the read below compares the opened file with it. The global
  // config is the user's own file and has no pin (its read follows a link, as before).
  let readPin = null;
  if (!isGlobal) {
    if (readPath !== null) {
      readPin = pinProjectFile(hit.dir, readPath);
      if (!readPin) {
        // A name the walk found and that is gone by the pin (removed or moved in between) is not a link: say so, never the link sentence.
        let gone = false;
        try { fs.lstatSync(readPath); } catch (e) { gone = !!e && e.code === 'ENOENT'; }
        if (gone) {
          console.error(`FAIL ${readPath}: it is no longer at that path (removed or moved during the run); nothing was written`);
          process.exitCode = 1;
          return;
        }
        return refuse(readPath);
      }
      if (!containedWriteTarget(hit.dir, readPath)) return refuse(readPath);
    }
    if (!containedWriteTarget(writeLvl, writePath)) return refuse(writePath);
  }

  // 17c (b): a DIRECTORY at the config path (the file it would write, or the legacy file it found) is refused with a reason, never a raw EISDIR. A link is the pin's, above.
  if (!isGlobal) {
    for (const p of new Set([writePath, readPath])) {
      let st = null;
      try { st = p === null ? null : fs.lstatSync(p); } catch { /* 30a R-002: st stays null; the read or write below reports the cause itself */ }
      if (st && st.isDirectory()) {
        console.error(`FAIL ${p}: it is a folder, not a config file -- remove or rename that folder and re-run; nothing was written`);
        process.exitCode = 1;
        return;
      }
    }
  }

  let cfg = {};
  let hadComments = false;
  let rawConfig = null;
  // The legacy file's text as the seeding read saw it (before the BOM strip): the migration compares its backup with this, never removes anything.
  let legacySnapshot = null;
  // 29ng: the first read's judged bytes, kept so the malformed-config backup is made from them and not from a second open of the name.
  let firstBytes = null;
  if (readPath !== null) {
    try {
      firstBytes = readConfigBoundedBuffer(readPath, readPin); // 29ny: a project read compares with the identity its pin took (null for the global config)
      let content = firstBytes.toString('utf8');
      if (readIsLegacy) legacySnapshot = content;
      if (content.charCodeAt(0) === 0xfeff) content = content.slice(1);
      rawConfig = content;
    } catch (e) {
      // Only "does not exist" means an empty config. Any other failure to read a config that is there refuses the run BEFORE anything is written: its bytes
      // were never seen, and an empty fallback would let the write replace them (29mm, CF-RD-1). An oversize config is a refusal of its own, with its own sentence.
      if (e.code === 'ECONFIGTOOLARGE') {
        console.error(`FAIL ${readPath}: config is larger than 1 MiB, so it is not read; nothing was written`);
        process.exitCode = 1;
        return;
      }
      if (e.code !== 'ENOENT') {
        console.error(`FAIL ${readPath}: could not be read (${e.code || e.message}); nothing was written`);
        process.exitCode = 1;
        return;
      }
    }
  }
  if (rawConfig !== null) {
    try {
      hadComments = rawConfig.includes('//');
      const parsed = parseJsonc(rawConfig);
      // CWK-120 ride-along (a), THE CONFIG-PARSE CLASS: `parsed || {}` alone lets a
      // top-level array/string/number config body through unguarded -- `[] || {}` and
      // `"x" || {}` and `42 || {}` are all truthy, so cfg would become the array/string/
      // number itself. Every downstream `cfg[spec.key] = parsed.value` (below) then
      // silently no-ops on it (arrays only keep index keys, primitives take none in
      // non-strict mode), and JSON.stringify(cfg) writes back the ORIGINAL malformed
      // body with every --flag the user passed dropped, exit 0, no error. Route the
      // same non-object shape into the existing malformed-config path (backup + warn +
      // rebuild from {}) instead of a silent, undetectable no-op.
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`config must be a JSON object, got ${Array.isArray(parsed) ? 'an array' : typeof parsed}`);
      }
      cfg = parsed;
    } catch (e) {
      // Fail loud (scripts-quality §1): a malformed config we silently overwrite is a
      // partial failure the user must notice — flag the non-zero exit even though the
      // run continues from defaults (the old config is backed up where possible).
      process.exitCode = 1;
      if (!isGlobal && !containedWriteTarget(hit.dir, readPath + '.bak')) return refuse(readPath + '.bak'); // the backup is a write too (it sits beside the found file): a link at .bak must not carry it outside
      try {
        // 17c (d): the backup goes through the same temp-then-rename route as the config (writeFileAtomic), never a copyFileSync that follows a link at the destination after the pin.
        // 29mm (Z): a read-only config is refused before its backup is written, so the FAIL line's "nothing was written" is true.
        if (writePath === readPath) refuseIfReadOnly(readPath);
        writeFileAtomic(readPath + '.bak', firstBytes, readPath); // the backup takes the mode of the config it copies, as copyFileSync did; 29ng: its bytes are the first read's
        console.warn(`Warning: existing config is malformed — backed it up to ${readPath}.bak and rebuilding.`);
      } catch (e) {
        // 17c bounce LOW-2: a config we cannot back up is NOT overwritten. The malformed original may be the only copy the user can repair, so the run refuses, writes nothing and
        // leaves the original byte for byte; the FAIL line names the backup path and how to recover.
        const why = e instanceof RepoWriteRefused ? e.message : `${readPath}.bak: the backup could not be written (${e && e.code ? e.code : e.message}) -- free that path and re-run`;
        console.error(`FAIL ${why}; the malformed config ${readPath} was left untouched and nothing was written`);
        return;
      }
    }
  }

  const flagMap = new Map();
  for (const spec of CONFIG_SCHEMA) {
    flagMap.set(`--${spec.key}`, spec);
    for (const f of spec.flags || []) flagMap.set(f, spec);
  }

  for (let i = 0; i < args.length; i++) {
    const spec = flagMap.get(args[i]);
    if (!spec) {
      console.error(`Error: Unrecognized option '${args[i]}'`);
      printHelp();
      process.exitCode = 1;
      return;
    }
    const parsed = parseValue(spec, args[++i]);
    if (parsed.error) {
      console.error(`Error: ${parsed.error}`);
      process.exitCode = 1;
      return;
    }
    cfg[spec.key] = parsed.value;
  }

  try {
    // CWK2-042: the parent folder is made only after the chain from the write root is judged (a link or a file on the way is refused with a sentence, nothing is made beyond a
    // checked component). The user-global config has no project root and keeps the plain recursive make.
    // 29mm (Z): a migration's backup path that exists read-only (or cannot be inspected) is refused before anything is written, the new home included.
    try { if (readIsLegacy && writePath !== readPath) refuseIfReadOnly(readPath + '.bak'); } catch (e) {
      if (!(e instanceof RepoWriteRefused)) throw e;
      console.error(`FAIL ${e.message}`);
      process.exitCode = 1;
      return;
    }
    try { mkdirRepoParents(path.dirname(writePath), isGlobal ? null : writeLvl); } catch (e) {
      if (!(e instanceof RepoWriteRefused)) throw e;
      console.error(`FAIL ${e.message}`);
      process.exitCode = 1;
      return;
    }
    try { writeFileAtomic(writePath, JSON.stringify(cfg, null, 2) + '\n'); } catch (e) {
      if (!(e instanceof RepoWriteRefused)) throw e;
      console.error(`FAIL ${e.message}`);
      process.exitCode = 1;
      return;
    }
    // BB-533 (signed 2026-11-21): the migration MOVES the legacy file aside and removes nothing. Its bytes stay whole in <legacy>.bak beside it, so a write
    // that lands in the window is in the backup and is never lost with a delete. The move is one rename, after the new home is written. Each step that cannot
    // be done says so and exits 1: a refused move keeps the legacy file, a backup that cannot be read back is said to be unchecked, and the success line
    // prints only when the backup reads back equal to what the migration read.
    if (readIsLegacy && writePath !== readPath) {
      const bak = readPath + '.bak';
      if (legacySnapshot === null) {
        console.error(`Error: the legacy config ${readPath} was gone when the run read it, so there was nothing to move. The new config at ${writePath} was written without its settings: merge them by hand.`);
        process.exitCode = 1;
        return;
      }
      const tracked = trackedByGit(readPath);
      // 29ng (N): the legacy file's mode is read BEFORE the move, for the one success line. An unreadable mode says nothing; it is never a guess.
      let legacyReadOnly; // set on both paths below: an unreadable mode is false, a read mode is the test (29ng F3)
      try { legacyReadOnly = (fs.lstatSync(readPath).mode & 0o222) === 0; } catch { legacyReadOnly = false; }
      // 29md F2: hadBak is read one step before the rename below, which replaces whatever sits at .bak by then. A .bak made in that gap is replaced and this
      // line still says "no earlier backup": a stated limit, reported here, not closed (the form's replace is the sanctioned act).
      // 30a (iv): only a missing backup is "no earlier backup". Any other lstat code is kept and named, never read as absent.
      let hadBak = false;
      let bakProbeCode = null;
      try { fs.lstatSync(bak); hadBak = true; } catch (e) { if (e.code !== 'ENOENT') bakProbeCode = e.code || e.message; }
      try {
        fs.renameSync(readPath, bak);
      } catch (e) {
        // 29md round 3: three states, each decided by the lstat itself. "kept" is said only when the lstat finds the legacy file at its path; "no longer at
        // that path" only when it finds nothing; when the lstat throws, the run says it could not check. No verdict is set before the check that decides it.
        const cause = e.code || e.message;
        let present;
        let checkCode = null;
        try { present = fs.lstatSync(readPath, { throwIfNoEntry: false }) !== undefined; } catch (le) { checkCode = le.code || le.message; }
        console.error(checkCode !== null
          ? `Error: could not move the legacy config ${readPath} aside (${cause}), and the run could not check whether it is still at that path (${checkCode}). The new config at ${writePath} was already written: compare the two, then check ${readPath} by hand.`
          : present
            ? `Error: could not move the legacy config ${readPath} aside (${cause}); it was kept. The new config at ${writePath} was already written: compare the two, then move ${readPath} by hand.`
            : `Error: the legacy config ${readPath} is no longer at that path (moved or removed by something else during the run), so this run moved nothing (${cause}). The new config at ${writePath} was already written: compare it with what the other writer left.`);
        process.exitCode = 1;
        return;
      }
      let backupText = null;
      let backupReadCode = null; // 30a R-002: the code the read failed with is kept and named, never dropped
      try { backupText = readConfigBounded(bak); } catch (e) { backupReadCode = e.code || e.message; }
      if (backupText === null) {
        console.error(`Error: the backup ${bak} could not be read back${backupReadCode ? ` (${backupReadCode})` : ''}, so it could not be checked against the migrated config ${writePath}. The moved bytes are in ${bak}.`);
        process.exitCode = 1;
        return;
      }
      if (backupText !== legacySnapshot) {
        console.error(`Warning: the backup ${bak} holds a change the new config ${writePath} does not have (written after the move). Merge it by hand; the backup is yours to keep or delete.`);
        process.exitCode = 1;
      } else {
        const bakNote = bakProbeCode !== null ? ` (could not check for an earlier backup: ${bakProbeCode})` : hadBak ? ' (replaced an earlier backup)' : ' (no earlier backup)';
        console.log(`Migrated the project config to ${writePath}; the old file is kept as ${bak}${bakNote}${legacyReadOnly ? ', read-only as it was' : ''}.`);
        if (tracked) console.log(`${readPath} is tracked by git: commit its removal (git add -A -- ${readPath}). ${bak} is untracked and yours to keep or delete.`);
      }
    }
    if (hadComments) {
      console.warn('Note: inline comments were stripped (this tool writes plain JSON). Every key stays documented in platform-configs/.coalface.json.');
    }
    console.log(`Successfully updated configuration in: ${writePath}`);
    console.log(JSON.stringify(cfg, null, 2));
  } catch (e) {
    console.error(`Error: Failed to write to config file: ${e.message}`);
    process.exitCode = 1;
  }
}

// The FIRST agent dir the project ALREADY HAS on disk (checked in AGENT_DIR_ORDER's own
// order, so a project probes .claude before .agents before .gemini exactly like the
// hook's own read path does) — never a bare `.claude` guess. Falls back to `.claude`
// only when the project has NONE of the three yet, because configure.mjs's one
// supported entry today is Claude Code itself (same assumption as `findProjectHit`'s
// hardcoded 'claude' above).
function ownDirDefault(root, agentDirOrder) {
  for (const d of agentDirOrder) {
    if (fs.existsSync(path.join(root, '.' + d))) return path.join(root, '.' + d, 'coal', 'coalface.json');
  }
  return path.join(root, '.claude', 'coal', 'coalface.json');
}

main().catch((e) => { console.error(`Error: ${e.message}`); process.exitCode = 1; });
