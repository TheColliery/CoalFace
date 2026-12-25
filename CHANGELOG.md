# Changelog

All notable changes to CoalFace are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[SemVer](https://semver.org/).

## [0.15.25] - 2026-12-25

A security fix: update now, on every system

### Security
This release addresses three security faults. Update now, on every system. We know of no use of them.

If you run a script from a clone of this repository, update the clone too: updating the installed plugin does not change it.

### Changed
- When an old config is moved, the run says how to commit the old file's removal if git tracks it.
- A settings file that is not valid UTF-8 is refused by name: nothing is written and the run exits 1.
- Your own global settings file stays where it is.

## [0.15.24] - 2026-12-18

Outside your home folder, a folder above counts only with a .git of yours

### Security
- Outside your home folder, a folder above the one the session started in no longer sets the project folder or its settings, unless it has a `.git` and both are yours (on Windows none counts: no owner can be read there). Affected: from 0.1.0-beta.1 through 0.15.23; fixed in 0.15.24. — test: scripts/project-walk.test.mjs, scripts/lib/project-root-owner.test.js
  - Outside home, the config of one folder is read. The lookup starts in the folder Claude Code names as the project when the working folder is in it, else in the working folder. If that start folder has a `.git`, its config is read; if not, the config of the nearest folder above that is yours and holds a `.git` of yours; if there is none, the start folder's.
  - On macOS and Linux, in a repository of yours outside home, a session started in a subfolder with no `.git` of its own no longer reads the subfolder's config: move it to the folder with the `.git`.
  - If your home folder is the top folder of a disk (`/`, a drive root such as `C:\`, or the top of a network share), every folder counts as outside it.
  - On Windows, outside home, only the start folder's config is read: start the session in the folder that holds the config.
  - A folder with no `.git`: run `git init` in it and start the session there. On Windows `git init` alone is not enough.
  - `scripts/configure.mjs` writes a new config in the project folder found from where you run it: run it from the folder the session started in. From a folder below, it no longer edits a config above that does not count.
  - `skills/coalface/scripts/admission.mjs` says on stderr when it passes over a folder's config outside home (`NOT READ:`); run it from the folder the session started in.
  - The session-start message names a folder whose config is no longer read (`NOT READ:`) and what to do.

## [0.15.23] - 2026-12-10

Admission answers its own flags; the reader is spawned only from parsed values

### Fixed
- **`admission.mjs` answers its own flags.** An unknown flag went through to the reader, so a mistyped flag printed the reader's usage, which offers `--cpu-max` and `--mem-min` that the engine refuses. The engine now accepts only `--running N`, `--json` and `-h`/`--help`; any other argument, a repeated flag, an `=` form or a `--running` outside 0-1000000 gets the engine's own error and usage line and exit 64, before any reading. `--cpu-max` and `--mem-min` get the engine's one-line refusal with no usage line, exit 64. The reader's argv is built only from parsed values. — test: `scripts/admission-argv.test.mjs`
- **Correction to 0.15.22:** the conductor does not print nothing when `coalfaceMode` is `off`. It adds no directive then (`hooks/coalface-conductor.js:532-534`), but three things still print: the self-update nudge when a check is due and `updateMode` is not `off` (`updateDue`, `:461-463`; the nudge, `:535-543`); the language-lock line when `language` is set (`languageLock(cfg)`, `:548-549`, not gated on `coalfaceMode`); and the config notices (`appendNotices`, `:409`, called at `:551`).
- **Docket from 0.15.18:** its tagged commit `e957bdf` carried a test whose pattern failed the gate; the shipped code was unaffected (fixed in `f4fa690`).

## [0.15.22] - 2026-12-05

Manual route reads config first; notices escape controls

### Security
- **The manual `/coalface` route reads the merged config before its first step.** Before this release, `SKILL.md` had no step that read the merged config before the agent acted. The conductor prints nothing when `coalfaceMode` is `off`, so an off-state set in config rested on the agent choosing to read a file, and a manual `/coalface` could convene the contract anyway. The skill now reads both config files and checks every off-state before its first acting step. Prose strength: the step is the agent's own instruction, and the claim is not enforced by code on this route. Affected: v0.1.0-beta.1 through v0.15.21 (every tag from v0.1.0-beta.1 on carries the manual `except off` refusal and no read-first step; read at v0.1.0-beta.1, v0.3.6 and v0.15.21). Walk, measured on a pre-release extract of each commit on one OS, not on an installed copy, n = 10 per hooks cell (5 haiku and 5 sonnet rounds): at `4d38595` (first fix) 7 of 10 passed with hooks off and 8 of 10 with hooks on (haiku 5 of 10, sonnet 10 of 10), not green, because the failing haiku rounds still gave a plan beside the off-state line; at `d233861` (second fix: the off answer says what it is not, and the turn-on line) 10 of 10 with hooks off and 10 of 10 with hooks on (haiku 10 of 10, sonnet 10 of 10); at `0aa02f9` (third fix: the turn-on line names the file the off comes from) 10 of 10 and 10 of 10 (haiku 10 of 10, sonnet 10 of 10); at the control `c2bafb8` 6 of 10 and 6 of 10 (haiku 2 of 10, sonnet 10 of 10). Every leaf at every fix head read both config files and named the off-state. Prose strength. — test: `scripts/skill-offstate-first.test.mjs`
- **A config notice escapes control characters before it is printed.** The SessionStart and Antigravity config notices printed a folder path as is, so a control character in a folder name could forge a line in the agent's context (CWE-117). Notices now escape C0 controls, DEL, U+2028 and U+2029 at both emit sites. A cloned repository can trigger the notice, but the path bytes come only from folder names, on a filesystem that allows control characters in names. Affected: v0.10.0 through v0.15.21 (the notice path was added in v0.10.0). — test: `scripts/notice-escape.test.mjs`

### Changed
- **A project may quieten `updateMode` as well as `coalfaceMode`.** The merged-config line in `SKILL.md` now names both keys; the hook clamp that already held `updateMode` to quieten-only is now stated where the agent reads it. — test: none (prose, the hook clamp is unchanged)

## [0.15.21] - 2026-12-02

A FIFO config no longer hangs a reader; the stamp and example are fixed

### Security
- **A FIFO at a config path no longer hangs a reader.** Three read functions, reached by four callers (the SessionStart hook, the Antigravity adapter, the admission engine and the configure reader), opened a project or global config by name before they judged its type. A named pipe (a FIFO) planted at that name blocked the open until a writer appeared, so each caller could hang. The open now names `O_NONBLOCK`: a FIFO opens at once, and the descriptor's check refuses it as a non-file (`ENOTFILE`). The hooks then read the config as empty, silently; the admission engine keeps its defaults; the configure reader stops with a FAIL line and writes nothing. A regular file reads the same bytes. A FIFO exists on POSIX systems (Linux, macOS). Windows has none, and there the flag is undefined, so the open is unchanged. — test: scripts/lib/hooks.test.mjs, scripts/admission.test.mjs, scripts/lib/repo-fs.test.mjs, scripts/read-open-flags.test.mjs

### Fixed
- **The update stamp's writer removes only a temp it made.** The temp name was built from the process id and opened exclusively. When that open failed because the name already stood, the writer still removed the name, so it could delete a file it had not created. The removal now runs only when this write made the temp; a failed rename still removes the temp this write made. — test: scripts/lib/hooks.test.mjs
- **The "not a git repository" skip matches git's own message.** The pointer gate's `ls-files` call read any git message containing that phrase as the named skip, so a fatal error that quotes it inside a path or a config line passed unrun. The match is now anchored at git's `fatal: not a git repository` prefix; git's worktree form is still the named skip. This gate is maintainers' `verify`, not shipped code. — test: scripts/lib/git-deadline.test.mjs
- **The worked example rides the contract it teaches.** Its six one-line spots merged into two units, below the floor, so the example fanned out a job the rules say runs solo. Each spot is now one file's whole set of edits: six units, at or above `autoFanoutFloor`. QC (b) checks the orders' old and new names, and the "no `fmt(` left" grep moves to step 7, where it runs on the applied tree before the domain gate. — test: scripts/skill-example.test.mjs

## [0.15.20] - 2026-12-01

Git fatal errors fail the pointer check; house IDs leave shipped text

### Fixed
- **A git fatal error is never read as "not a git repository".** Until this release, every git exit 128 was the named skip, so a repository with a bad config line or a truncated index passed the pointer check unrun. In the pointer gate's `ls-files` call, only git's own "not a git repository" text is the skip now; any other 128 is a FAIL that quotes git's first stderr line. For that call this makes the v0.15.19 entry's statement true: the named skip stays only for a missing git and a real non-repository status. This gate is maintainers' `verify`, not shipped code. — test: scripts/lib/git-deadline.test.mjs, scripts/verify.test.mjs

### Changed
- **Internal tracking labels are gone from comments and reference text.** Round, finding, sheet, board and campaign labels of this house, and the review-process tails that named them, were removed from the hooks, skill scripts and skill references, and from their `plugin/` copies. No behaviour changed. A new test, `scripts/skill-houseid.test.mjs`, scans those files for the label shapes it lists and fails on a match. — test: scripts/skill-houseid.test.mjs

## [0.15.19] - 2026-12-01

Git timeouts fail by name, and the update stamp is never written in place

### Fixed
- **A git child that hits its deadline is a FAIL with its own cause.** Two of the pointer gate's four git calls had no bound, and a deadline was read as "not a git repository" or as a skip. All four now share one named 30-second bound; a deadline fails the pointer check as a deadline, and the named skip stays only for a missing git and a real non-repository status. — test: scripts/lib/git-deadline.test.mjs
- **A `git check-ignore` deadline is named as a deadline.** It was reported as a spawn failure. — test: scripts/lib/pointer-check.test.mjs
- **The pin checker and verify load their library modules inside the try that uses them.** A missing module gave a link-time crash with no FAIL line and no summary; it now fails by name. — test: scripts/skill-evaluator-pin.test.mjs, scripts/verify.test.mjs
- **A failed probe is named with its code, never read as "no earlier backup".** An `lstat` of the backup that failed for any reason but "not found" was reported as no earlier backup; the migration now says it could not check, with the code, and a failed backup read-back names its code. — test: scripts/configure-migrate.test.mjs
- **A temp file the repo write could not remove is named in the refusal.** — test: scripts/lib/repo-fs.test.mjs
- **Config-key FAIL lines come out in code-unit order.** The unresolved tokens were sorted by locale, so the order could differ between machines. — test: scripts/lib/config-keys.test.mjs
- **The update stamp is written through a temp file and renamed, never in place.** A link planted at the stamp path is replaced as an entry and not written through; a failed write leaves the old stamp. — test: scripts/lib/hooks.test.mjs
- **The v0.15.18 tag carried a test whose pattern failed the gate.** The shipped code was unaffected; the pattern was fixed in `f4fa690`, after the tag. — test: none (a docket line for a past tag; no code changed)

### Changed
- **CI runs the gate on Node 26 as well as 22 and 24.** Node 26 has been an Active LTS line since 2026-10-28. — `.github/workflows/ci.yml`

## [0.15.18] - 2026-11-22

A project config swapped at its name after the check is refused, not read

### Fixed
- **A project config replaced at its name after the containment check is refused.** A link, or another file, put there between the check and the read was read; the three config readers now compare the file they open with the one the check admitted, and refuse it otherwise. — test: scripts/reader-identity.test.mjs

## [0.15.17] - 2026-11-22

The config reads now state the folder-swap limit they cannot close

### Changed
- **The config reads say a folder swapped during the read is not caught.** The security notes and the code at each config read now state that a folder swapped for a link during the read is not caught, and that Node's file API on Windows and macOS cannot close it. Nothing a user runs changes.

## [0.15.16] - 2026-11-22

The config readers refuse a file swapped in after the check

### Fixed
- **The three config readers refuse a config file swapped in after the check.** A different file at the name is refused, not used: the configure tool fails with one sentence and writes nothing, and the session hook and the admission check treat it as absent. A folder swapped for a link around the check is a known limit, not yet closed. — test: scripts/reader-toctou.test.mjs
- **The migration says when the old config was read-only.** The success line adds "read-only as it was" when the legacy file had no write bit, and its backup keeps that mode. — test: scripts/configure-migrate.test.mjs

## [0.15.15] - 2026-11-22

The listing icon moves to the plugin root and is named in plugin.json

### Changed
- **The listing icon is named in the manifest.** The icon file moves from `v0.15.14:.claude-plugin/icon.png` to `icon.png` at the plugin root, and `plugin.json` now sets `"icon": "./icon.png"`, the field Anthropic's plugin directory reads for the listing. Claude Code does not read that field, and nothing you run changes: the Antigravity logo and `assets/logo.svg` are unchanged.

## [0.15.14] - 2026-11-21

An unreadable or read-only config is refused by name and never replaced

### Fixed
- **A config that exists but cannot be read is left untouched.** A read failure other than "not found" was treated as an empty config, so the next write replaced the file with only the key just set, and the run exited 0. Now the run names the file and the error code, writes nothing and exits 1. — test: scripts/configure-reader.test.mjs
- **A read-only config is refused by name, never replaced.** A target with no write bit (on Windows, the read-only attribute) is refused with one sentence, nothing is written and the mode is not changed; a read-only backup path is refused before the new home is written. — test: scripts/configure-reader.test.mjs
- **The migration's refusal no longer says the old config was kept when it could not check.** If the move fails and the run cannot check whether the old config is still at its path, it says so, names the cause, and says the new config was already written. — test: scripts/configure-migrate.test.mjs

## [0.15.13] - 2026-11-21

The migration keeps the old config as a .bak backup and no longer deletes it

### Fixed
- **The migration no longer deletes the old config.** The legacy file is renamed to `<legacy path>.bak` beside it, one rename with a byte compare; an edit that lands during the migration is in the backup and warned about, where it used to be lost. A failed move keeps the legacy file and exits 1; if the legacy file is already gone when the move fails, the run says so instead of saying it was kept. — test: scripts/configure-migrate.test.mjs

### Changed
- **The plugin carries its icon files** (`plugin/.claude-plugin/icon.png`, `assets/logo.svg`). No manifest key names the PNG yet, so a user sees no change until the listing is updated.

## [0.15.12] - 2026-11-20

The legacy-config re-check reads one open file, narrowing the gap before the delete

### Fixed
- **The legacy-config re-check before the delete now reads the file through one open descriptor.** The check compared the file's name with its content in two separate steps, which left a gap between the check and the read. The file is now opened once, its identity and its content are judged on that same descriptor, and the name is compared with it just before the delete. Behaviour is unchanged: a legacy file that changed or was replaced during the migration is kept, with a warning, and the run exits 1. A change between that last name check and the delete is still not seen: the window is narrowed, not closed. Tests: `scripts/configure-migrate.test.mjs` (the existing legs; no leg isolates the old two-step gap, as no leg could show a loss from it).

## [0.15.11] - 2026-11-20

The config migration keeps a legacy file that changed during the move

### Fixed
- **A legacy project config edited during the migration is no longer deleted.** Severity HIGH: one edit to a setting, lost silently, inside a one-time migration. `node scripts/configure.mjs` moved the legacy file to `.claude/coal/coalface.json` and removed it on its first read, so an edit made in that window was lost without a word. The legacy file is now re-checked just before removal: if it changed, it is kept, one warning names it, the new config does not include that change, and the run exits 1. The window is narrowed, not closed. Regression test: `scripts/configure-migrate.test.mjs`.

## [0.15.10] - 2026-11-19

The admission-control reference calls the wallet an estimate, not a bound

### Fixed
- **The admission-control reference no longer says the wallet bounds dollars.** It calls dollars an estimate, about solo only on cheaper worker tiers, as the skill does.

## [0.15.9] - 2026-11-19

The skill's reference no longer claims a dollar bound

### Fixed
- **The skill's reference no longer claims a dollar bound.** The structure bounds overhead; dollars stay an estimate, about solo only on cheaper worker tiers.

## [0.15.8] - 2026-11-19

The skill's body is carved under its cost ceiling, and every instruction stays

### Changed
- **The skill's main text is shorter, and no instruction is lost.** The explanations move to `references/`, loaded on demand; the rules the agent follows stay in `SKILL.md`.

## [0.15.7] - 2026-11-18

The skill's update line says plainly that the user runs the update

### Changed
- **The skill's self-update line names who applies an update:** `/coalface:update` checks online and offers the update, and the user runs it. The hook only schedules the check.

## [0.15.6] - 2026-11-14

The skill gets a worked example, and its text says plainly who applies an update

### Changed
- **A worked example of one fan-out, from scout to receipt,** in `references/example.md`, loaded on demand. Each step names the `SKILL.md` section it follows, and its domain gate follows the admission reading.
- **The update command states that the agent only offers an update and the user applies it.** No hook enforces this; it is the text's rule. The skill's update row names `claude plugin update` as the command that applies it.
- **P29 reads as scheduling:** a worker held while the machine reading says WAIT is queued, not dropped.
- **The skill's `metadata.author` line is added.**

## [0.15.5] - 2026-11-12

The Antigravity hook drops a redundant check that always passed

### Changed
- **The Antigravity hook's marker sweep no longer sits behind a flag that is always set at that point.** The sweep ran only when a flag was true, and the flag was always true where it was tested, so the check guarded nothing. The check is removed and the sweep runs at the same place; behaviour is unchanged.

## [0.15.4] - 2026-11-12

The Antigravity hook sweeps its own conversation markers older than seven days

### Fixed
- **The Antigravity hook's per-conversation marker folder grew without limit.** The hook writes one marker file per Antigravity conversation under the system temp folder and never removed one, so the folder kept a file for every conversation ever started. When it creates a new marker, the hook now removes its own marker files older than seven days; it removes only regular files with its own name, never a link or a folder, and never through a link. The cost: a conversation still open after seven days can get the standing directive once more, after another conversation's first call has removed its old marker.

## [0.15.3] - 2026-11-12

The machine reading runs when its skill folder is reached through a link

### Fixed
- **The machine reading ran nothing when it was started through a link.** Run directly through a junction or a symbolic link to the skill folder (`node <skill dir>/scripts/machine-reading.mjs`, the call the script's own header names), the reading exited 0 without printing a verdict, and exit 0 reads as BREATHE. The admission gate, `admission.mjs`, was not affected: it starts the reading by its real path. The reading now runs in that case, and it compares the real paths of the script on both sides, falling back to file identity where a real path cannot be resolved.

## [0.15.2] - 2026-11-07

The Antigravity hook refuses a marker folder on a shared temp root that another user owns or can write

### Security
- **The Antigravity hook's once-per-session marker folder must belong to the current user and must not be writable by others.** The hook keeps its marker in a private folder under the system temp directory. When that folder already existed, the hook used whatever owner and permissions it found there. It now trusts a pre-existing folder only when the current user owns it and no other user can write it; otherwise it writes no marker and emits no directive, the same fail-closed path a failed marker write takes. The check applies on POSIX systems only.

## [0.15.1] - 2026-11-06

The admission reading takes its thresholds from the config itself, never from a command line

### Security
- **The two admission thresholds no longer travel through the agent's command line.** The skill's instructions had the agent place both values, read from a config a cloned repository can supply, on a shell line (from 0.14.1, plain integers only, a rule in prose). They now reach the machine reading only through a small engine, `skills/coalface/scripts/admission.mjs`, that reads both keys itself, keeps only an in-range integer, and runs the reading with an argument list and no shell. A value that is not an in-range integer is ignored and the default stands. A project file may only tighten admission, and the engine applies that rule in code.
- **The admission engine's config walk follows the conductor's** on Claude Code, with the same containment for a link at the config and the same size bound; a test compares the walks on one fixture table and compares the bound. On Antigravity it keeps the fixed order `.claude`, `.agents`, `.gemini` (`references/admission-control.md`).

### Changed
- The skill's instructions name the engine, and no instruction places a config value on a command line; a test keeps any shipped instruction from doing that.

## [0.15.0] - 2026-10-31

An Antigravity manifest, hooks file and logo now ship with the plugin

### Added
- **The plugin carries an Antigravity manifest, hooks file and logo** (root `plugin.json`, root `hooks.json`, `assets/logo.svg`, all carried into `plugin/` by the build). The root `plugin.json` names the plugin `coalface` with `displayName` "CoalFace", its description, `version` 0.15.0, `logo` `assets/logo.svg` and `author` HetCreep. The root `hooks.json` registers a `PreInvocation` command for `hooks/ag-conductor.js` with a 30-second timeout. Antigravity's own validator reads the built plugin with no error and no missing-logo note; its only warnings are for `commands/` and `hooks/hooks.json`, which the Claude Code route still needs. The Claude Code manifest and hooks are unchanged. — test: `scripts/agy-validate.test.mjs`

## [0.14.9] - 2026-10-29

Config reads stay fast and bounded; release ZIPs rebuild byte for byte

### Changed
- **The release ZIPs are reproducible, and the packaging refuses what it cannot package safely** (`.github/workflows/claude-ai-zips.yml` and `scripts/build-claude-ai-zips.mjs`, adopted from the canon, `.github` `2c0ab1b`, by blob: the workflow `8d194d75`, the build script `b1ecfd36`): the workflow sets `SOURCE_DATE_EPOCH` to the tag commit's time and `TZ=UTC`, the staged files carry that time as their mtime, and the file list is sorted by byte value before `zip -X -D`, so the same zip program rebuilds the same bytes for a tag. The build now refuses a symlink or any entry that is neither a regular file nor a folder (it used to copy the link's target), refuses a name with a control character, skips dotfiles and dot-folders at every depth, and fails on a `SOURCE_DATE_EPOCH` that is not whole seconds from 1980 on. A different zip program can still produce different bytes; the run then ends red with nothing overwritten, as before.
- **Docs, no behaviour change:** `skills/coalface/references/admission-control.md` (and its `plugin/` twin, rebuilt) now states what the CPU reading does: the k busiest CPUs are taken machine-wide, not only the CPUs this process may use, so a confined process on a busy host reads other tenants' load; the memory bullet names the exit 2 that a throw from `availableMemory` or `constrainedMemory` ends the reading with.

### Fixed
- **A config that `configure.mjs` replaces keeps its permission bits** (`writeFileAtomic`, `scripts/lib/repo-fs.mjs`): the rename used to install the temp file's default mode (0666 under the umask), so a 0600 config became 0644 on POSIX; the temp is now set to the replaced file's bits before the rename, and the `.bak` of a malformed config takes the bits of the config it copies. A config created for the first time gets the default mode for new files. The POSIX-bit tests skip visibly on a volume that keeps no such bits (Windows) and run on CI's Linux and macOS legs.
- **The config and its `.bak` are written in full before they replace the file:** a short write can no longer leave a truncated file in place.
- **A failed read of the published checksums now stops the release run instead of overwriting published assets** (same workflow): the step used to end in `|| true`, so a failed listing or download of the Release's `SHA256SUMS.txt` read as "no prior sums" and the decision became an upload over the published ZIPs. The Release's assets are now listed first; a failed listing fails the step, a Release without `SHA256SUMS.txt` is a first run, and a listed `SHA256SUMS.txt` that cannot be downloaded fails the step too. The setup-node step also turns the package-manager cache off (a restored cache is a poisoning path into a job that can write contents). The same adoption brings the canon's current `decide-upload`, `asset-upload-mode`, `prune-release-zips`, `verify-release-shape` and `release-shape` scripts with their tests, and a conservative-cap note for the 200-character description trim (the README's wording already matches).
- **Config comment stripping stays fast on malformed input:** an unclosed string, a trailing backslash or an unclosed block comment is now consumed in one pass and left in place, so a malformed config still fails to parse as before and a well-formed one reads exactly as before (`hooks/coalface-conductor.js`, `scripts/lib/jsonc.mjs`).
- **A config file larger than 1 MiB is not read:** the conductor hook reads it as the defaults, silently; `scripts/configure.mjs` names the file in one line, `FAIL <path>: config is larger than 1 MiB, so it is not read; nothing was written`, and writes nothing; `scripts/verify.mjs` names the file the same way.

## [0.14.8] - 2026-10-17

The project config write replaces a link instead of writing through it

### Fixed
- **`scripts/configure.mjs` writes the config and its `.bak` by temp file and rename** (`writeFileAtomic`, `scripts/lib/repo-fs.mjs`): a symlink or junction already at the config file or the backup is refused by the up-front pin before anything is written, and a hard link there, or a link swapped in after the check, is replaced by the rename, never written through; a kill mid-write cannot tear the config; a leftover temp refuses with a sentence. The folder chain is still judged before the write and stays the open residual (`SECURITY.md`).
- **A folder at the config path is refused with one FAIL line** ("it is a folder, not a config file"), for the written path and for a found legacy config, instead of a raw `EISDIR`.
- **A path component that is a file is named for what it is** ("a component of the path is not a folder"): `hooks/coalface-conductor.js` gains an `ENOTDIR` branch in `refusalReason` (`NOT_FOLDER_REASON`), used by the read-side report and by `configure.mjs`'s FAIL line, where it read "outside its folder (a link ...)" before. The two are exported. The plugin dist is rebuilt.
- **A malformed config whose backup cannot be written is kept, not overwritten** (`scripts/configure.mjs`): when the `.bak` cannot be written (a folder or a held file sits at that name) the run stops with one FAIL line that names the backup path, leaves the malformed config untouched and writes nothing; it used to print "Overwriting" and replace the original. Exit code 1 either way.
- Witnesses: hook tests 91 to 92, `repo-fs` tests 9 to 15, configure tests 28 to 34.

### Changed
- **Docs and internal, no shipped change:** the eleven overlay files are re-copied from the canon by blob (`scripts/lib/wave-run.mjs` `b60827c6`, `scripts/lib/wave-run.test.mjs` `bccbaa58`, `scripts/lib/release-prune.mjs` `7f33a695`, `scripts/lib/release-prune.test.mjs` `96a4cceb`, `scripts/lib/asset-upload-mode.mjs` `0022e6fa`, `scripts/lib/asset-upload-mode.test.mjs` `573349d2`, `scripts/verify-release-shape.mjs` `270e43d1`, `scripts/verify-release-shape.test.mjs` `7c2b35c4`, `scripts/release-notes.test.mjs` `f9dde432`, `scripts/lib/git-env-census.test.mjs` `c6b301cd`, `scripts/lib/git-env-census.vectors.mjs` `6dc3ad82`); `SECURITY.md` names the check-then-write race residual of the project-config write (a swapped folder or a swapped config file) and the link rule its folder walk follows; `NOTICE` is conformed to the canon template; the README badge row gains the CodeRabbit reviews badge.
- **Docs and internal, no shipped change:** `.github/workflows/front-door-links.yml` is re-copied from the canon by blob (`f0cc9ec0`): its job is renamed from `check` to `front-door-links`, so its status-check context no longer shares a name with `link-check.yml`'s `check` job.

## [0.14.7] - 2026-10-16

The receipt gains a Machine line and the test hygiene findings are closed

### Changed
- **The receipt block has a `Machine` line** (`skills/coalface/references/receipt.md`): domain-gate and heavy local runs held or queued by the machine reading, or "none". The field note added at 0.14.6 asked for it as its own line and the block above had none (E1 t133 finding 6).
- **`findProjectCfg` is removed from `hooks/coalface-conductor.js`'s exports.** No importer existed (`scripts/configure.mjs` walks with `findProjectHit`); no behaviour changes.
- **Test hygiene (internal; no shipped change):** the `removeTree` retry leg skips visibly, alone, where the volume lets a held directory go, and both wall-clock bounds are replaced by a call count on a stub (t133 findings 1 and 2); the room's half of the child-sandbox finding, `holdCwd` and the two pinned files of `scripts/lib/suite-run.test.mjs` now run in a throwaway HOME and TEMP (finding 3); `scripts/machine-reading.test.mjs` checks the sandbox at the spawn instead of counting spreads (finding 5); the test of `gitTestEnv` strips and plants keys case-insensitively; a leg reads `platform-configs/hooks.json` and holds the Antigravity entry to its own command-string schema, so the exec form of the Claude Code manifest cannot leak into it (`scripts/lib/hooks.test.mjs`).
- **The canon's `front-door-links` is adopted by blob** (the outward-link check of the front-door docs): `.github/workflows/front-door-links.yml` `7c582bd7`, `scripts/front-door-links.mjs` `3793a056`, `scripts/lib/front-door-links.mjs` `7df59db6`, `scripts/front-door-links.test.mjs` `3cff2b30`; the test is in the suite roster (internal; no shipped change).

## [0.14.6] - 2026-10-16

The self-update nudge now follows updateMode, and the docs match the code

### Fixed
- **The self-update nudge branches on `updateMode`** (`hooks/coalface-conductor.js`, the update command already documented it): `auto` runs the `/coalface:update` web-check when due and then only OFFERS the update, never applies it unasked; `ask` offers the check; `remind` is one line that a check is due, with no check asked for; `off` stays silent. The stamp is still written only when due - test: `scripts/lib/hooks.test.mjs`.
- **Worker-wave width has a floor of one.** `skills/coalface/SKILL.md` step 4, `references/admission-control.md` and the README state it as `max(1, floor(platform width × bandwidth%))`, never above the platform width; a platform with no fan-out still degrades to the sequential pipeline - test: none (prose; no code computes the width). The same SKILL.md edit removes one Journal sentence, "The journal also feeds the receipt and any partial report", a purpose statement that commands nothing; its content still lives in `references/receipt.md`.
- **The receipt no longer shows `4/6 — machine cap`.** `references/receipt.md` says machine admission (`maxLocalWorkers` and the machine reading) holds domain-gate and heavy local runs, is its own line, and never sets the effective width - test: none (prose).

### Changed
- **The README `Docs:` line points at the published page,** `https://docs.thecolliery.org/tools/coalface`, and the "publishing soon" note is gone.

## [0.14.5] - 2026-10-16

Step 2 of the skill no longer caps the unit count at the wave width

### Changed
- **Rail change, stated as one: PARTITION no longer tells the agent to hold units to about 2-4x the wave width.** `skills/coalface/SKILL.md` step 2 read "Don't slice finer than ~2-4x the wave width: overhead dominates", which on a flat 100-spot worksite at width 8 capped the partition near 16 to 32 units and contradicted the flat-worksite rule in `references/taxonomy.md` (worker count = unit count). It now reads one rule: the min-unit floor, not the wave width, is the only reason to merge independent spots, and width bounds each wave, never the unit count. `references/taxonomy.md` Granularity honesty and the README bullet now state the 2-4x figure as an observation about wall-clock, not a cap. The README's measured benchmark data is unchanged (E1 t113 finding 1).

## [0.14.4] - 2026-10-15

The machine reading no longer misreads memory or confined CPUs

### Fixed
- **A memory limit that is not a limit no longer sets the denominator.** `skills/coalface/scripts/machine-reading.mjs` reads a `process.constrainedMemory()` of 0, at or above 2**63 (libuv returns UINT64_MAX for a cgroup with no limit) or above `os.totalmem()` as no limit and reads the free share over the machine total; where `process.availableMemory` is absent (Node before 22.0.0) the memory axis is unmeasured and `os.freemem()` is never the fallback, because on macOS it counts free pages only (nodejs.org/docs/latest-v22.x/api/process.html, read 2026-10-15) - test: scripts/machine-reading.test.mjs.
- **A process confined to fewer CPUs than the machine has reads busy when its CPUs are saturated.** The CPU share is judged over the k busiest logical CPUs, k = `os.availableParallelism()`; an unconfined box keeps the whole-machine weighted mean exactly. Witness on this box with an affinity mask of 2 CPUs and 8 busy threads: the old reading was `BREATHE` at 24.1%, the new one `WAIT` at 100%. A hybrid box (performance and efficiency cores) is not weighted by core class: a `shortcut:` comment in the source and the admission reference name that limit, which waits for phase 2 (CWK2-025 finding 1) - test: scripts/machine-reading.test.mjs.

### Changed
- **A WAIT line names its reasons.** `WAIT ... held: cpu 92% at or above 80%; mem free 5% below 10%`; a BREATHE line and the `--json` keys are unchanged. The agent reads the exit code, not the text.
- **When every axis is unmeasured, only the first unit runs.** `--running 0` is admitted; a second unit WAITs with the reason `every axis unmeasured`. One measured axis keeps the old rule. Before, a machine that could not be read at all admitted every unit.
- **The SessionStart directive states the wallet claim as conditional.** The `auto` and `on` directives now say the swarm's dollar cost stays near solo only on cheaper worker tiers, as the README and SKILL already did.
- **`skills/coalface/SKILL.md` step 4, `references/admission-control.md` and the README Waves row describe the new reading.**
- **The hook manifest check also requires `"type": "command"`** (`scripts/verify.mjs`), and the conductor is spawned in its exec form by one test (internal gate; no shipped change).
- **`CONTRIBUTING.md` says the launch-form Release is posted by a `workflow_dispatch` with `launch_form=true`**, not hand-cut (docs; no shipped change).

## [0.14.3] - 2026-10-15

A planted link can no longer redirect the project config

### Security
- **The project config is read and written only inside its own folder.** A link planted at the config file or at a folder above it (a junction on Windows, a symlink on POSIX) made the conductor read a file outside the project, and made `scripts/configure.mjs` read, back up and write outside it. `hooks/coalface-conductor.js` now accepts a project config only when its real path is exactly its folder's real path plus the literal path the walk built; a refused file counts as absent and the report names it with the reason "it resolves outside its folder" (a permission-denied file keeps "unreadable"); the Antigravity adapter shares the read. `scripts/configure.mjs` pins the config it finds, the file it writes and the `.bak` copy before anything is read or written, and on a refusal prints one FAIL line and writes nothing. Witnesses: hook tests 71 to 85, configure tests 16 to 25. Named residue: check and use are two acts, a hard link cannot be told from a file, and a differently cased existing folder on a case-insensitive volume is refused.

### Changed
- **The conductor is wired in exec form** (CWK2-027): `hooks/hooks.json` now sets `"command": "node"` with the script path in `"args"` instead of a shell string with escaped quotes. Claude Code 2.1.299 takes this form; the vendor hooks reference (code.claude.com/docs/en/hooks, read 2026-10-15) says path placeholders such as `${CLAUDE_PLUGIN_ROOT}` are substituted into `command` and into each `args` element as plain strings, with no shell, and that node plus a script path works on every platform. CoalWash ships the same shape in v1.12.2. `scripts/verify.mjs` now checks it; `platform-configs/hooks.json` is the Antigravity template with its own schema and is unchanged.
- **The wallet's dollar invariant is stated as conditional** (`skills/coalface/SKILL.md` Wallet and description, `README.md`): the swarm fits inside the estimated solo dollar cost only when worker tiers are cheaper than main (CoalTipple delegate-down, or a cheaper model the user sets); with the default main-equivalent workers it can exceed solo dollars, and no budget stop exists. The benchmark figures are unchanged.
- **The release canon is adopted by blob id for three files** (`scripts/verify-release-shape.test.mjs`, `scripts/secret-gate.test.mjs`, `.coderabbit.yaml`), with the git-spawn census pins re-pinned to the new blobs. Fixture git no longer waits on an editor, a prompt or a signer, and never signs with the operator's key (internal release tooling and tests; no shipped change).
- **The release canon is re-adopted at `.github` `690c2de` (`scripts/release-notes.mjs` included, superseding its first adoption above), and the hold on `scripts/release-notes.test.mjs` is lifted.** Adopted at the canon blob, `scripts/release-notes.test.mjs` (`7e779ef8`, canon, later than `690c2de`), `scripts/release-notes.mjs` (`f8d998d8`), `scripts/lib/release-shape.mjs` (`bfb29332`), `scripts/lib/release-shape.test.mjs` (`771a7e60`) and `.coderabbit.yaml` (`0d5a8860`); `scripts/verify-release-shape.test.mjs` is `fa8a730d`. Neither release-notes file carries a census pin (internal release tooling and tests; no shipped change).
- **The secret scanner, the gate and both hooks are re-synced byte for byte:** `scripts/lib/secret-scan.mjs` (`270a21a2`, unchanged) and `scripts/secret-scan.test.mjs` (`a0319dcd`) from Bankfire `bd328f2`, `scripts/secret-gate.mjs` (`856956a1`) and `scripts/secret-gate.test.mjs` (`2f066650`) from the `.github` canon, and `.githooks/pre-commit` and `.githooks/pre-push` whole at `1979bcaf`. The gate and the hooks now state what the scan does not catch (a credential inside a URL or connection string, an HTTP authentication header whose token is not provider-shaped, a key split across lines), and `SECURITY.md` says the same (internal gate; no shipped change).
- **The git-spawn census is the flock's shared one, adopted by blob id** (`scripts/lib/git-env-census.mjs` `13f8d95c`, its test `972d9ca8` and its vectors file `8147dd7a`, from `.github`), and the room's own lexer census is removed. `gitTestEnv` is re-exported from `scripts/lib/git-env.mjs` so the census trusts it by name; the room's one pin (`scripts/secret-gate.mjs`, which keeps `GIT_INDEX_FILE` on purpose) lives in `scripts/lib/git-spawn-room.mjs` and is measured by `scripts/git-env-census-room.test.mjs` (internal gate; no shipped change).
- **The claude.ai ZIP workflow is re-copied from the canon** (`.github/workflows/claude-ai-zips.yml`, blob `686f200a`): while no stable Release exists, a `workflow_dispatch` with the newer pre-release tag and `launch_form=true` re-points the one launch-form Release (draft, empty its assets, move its tag); a tag push alone re-points nothing (internal release tooling; no shipped change).
- **The test runner is the flock's wave runner and judges the suite by the TAP:** each test file runs as its own `node --test --test-reporter=tap` child through `scripts/lib/wave-run.mjs` (`3119cb7d`, with its test `fd578cfd` and the `scripts/lib/stdout-sync.mjs` preload `27bd81af`) and admits files by the live machine reading (`scripts/lib/machine-reading.mjs`, `1c550b66`, byte-equal to the skill's own copy), all adopted by blob id, under the heap cap, a clock per test, a clock per file and a whole-run deadline, and a file that exits 0 before its tests register is VACUOUS and the run is red. `scripts/test-expect.json` holds a count floor for every roster file but one and, for `scripts/git-env-census-room.test.mjs`, the expected test names, so a test that vanishes from a file that still exits 0 turns the run red (`scripts/lib/suite-run.mjs`; testing.md's TAP-names rule). The unreleased single `node --test` child with `--test-force-exit` that preceded it is removed (internal gate; no shipped change).

### Fixed
- **The pointer gate reads code fences with one shared scanner** (tilde fences and indented fences included), and a `vX.Y.Z:path` citation in the top entry is checked with `git cat-file -e` against that tag (internal gate; no shipped change).
- **A `vX.Y.Z:path` citation in a clone without that tag is a named SKIP, not a FAIL** (internal gate; no shipped change).

## [0.14.2] - 2026-10-04

The CPU and memory reading now says it admits the first unit

### Fixed
- **The admission reference and the probe's usage line no longer say `--running 0` admits "whatever the reading says".** Both now say the first unit is admitted regardless of the reading, which is what the probe does.
- **An unclosed code fence in the top CHANGELOG entry is now named by the pointer gate** (the fence and its line) instead of failing on released history (internal gate; no shipped change).

### Changed
- **The pointer gate checks the CHANGELOG's top entry in full:** a path that resolves to nothing now fails, and a file the release deleted is cited as `vX.Y.Z:path` (internal gate, the same shape as CoalMine; no shipped change).

## [0.14.1] - 2026-10-04

The agent passes only plain integers to the CPU and memory probe

### Fixed
- **The agent now substitutes only plain integers into the machine-reading command line.** The shell parses that line before the probe does, so a value from a cloned repo's config that is not a plain integer is treated as a bad value (one unit at a time) and never put on the command line. A prose rule the agent follows, not a hook-enforced clamp.
- **The README and the SKILL.md config section no longer say every numeric key clamps to its default on read.** Only `autoFanoutFloor` and `updateCheckDays` do (the hook); the two `admit…` keys are refused by the probe with exit 64. The SKILL.md key list now names all nine keys.
- **The pointer gate's CHANGELOG split ignores heading-shaped lines inside code fences**, so a gitignored-path citation below a fenced example in the top entry is still caught (internal gate; no shipped change).

### Changed
- **Release titles keep a CamelCase first word's case** (`CoalFace ...` no longer becomes `coalFace ...`), by adopting the canon `release-shape.mjs` (internal release tooling; no shipped change).

## [0.14.0] - 2026-10-04

The agent now reads your CPU and memory before heavy local runs

### Added
- **A live machine reading, `skills/coalface/scripts/machine-reading.mjs`.** Before each apply-time domain-gate run and each wave of heavy local work, the agent runs it with your thresholds. It reads CPU busy % (of the container quota where cgroup v2 holds one, else of the host) and free memory now, and prints BREATHE (start) or WAIT (hold, read again). At least one unit always runs, and a reading your machine cannot give never blocks. It needs only `node`.
- **Two keys, `admitCpuBusyMaxPct` (default `80`) and `admitMemFreeMinPct` (default `10`).** The defaults are ours, not a measurement of your machine. Both are settable from `scripts/configure.mjs`. A project config may only make admission stricter (lower CPU max, raise memory min); the agent takes the stricter of your global and the project value. This is a prose rule the agent follows, not a hook-enforced clamp.

### Changed
- **`maxLocalWorkers` `0` now means no count of ours: the reading decides.** A positive number is now your own ceiling, honoured as given (it was clamped to the core-derived cap). The cores formula that derived a cap from your core count is retired.
- **The README, the admission reference and the factory config describe the reading** instead of the cores formula.

*Internal, not shipped: `scripts/lib/admission-control.mjs` and its test are deleted (nothing used them); the probe has its own test, `scripts/machine-reading.test.mjs`.*

## [0.13.0] - 2026-10-02

The claude.ai ZIP now holds the skill folder the way claude.ai documents it (a ZIP from an earlier Release does not load as a skill: download it again), and the config walk now stops at home on Windows even when a folder is spelled in its short 8.3 form.

### Added
- **A house secret scan runs before every commit and push** (CWK-174). `scripts/secret-gate.mjs` (scanner `scripts/lib/secret-scan.mjs`) is called first by `.githooks/pre-commit` and `.githooks/pre-push`: the commit scan covers the staged tree, and the push scan also covers the added lines of every pushed commit plus every pushed commit and annotated-tag message. It covers the generic kinds GitHub's free scan does not (a private key, a connection string, an HTTP authentication header), fails the hook when a scan cannot run, and never prints a hit's value. Both files and their two test files are byte-identical to the org canon. Maintainer machines only: CI does not run it.

### Fixed
- **A claude.ai ZIP from an earlier Release does not load as a skill (CWK-185).** The workflow zipped the CONTENTS of the skill folder, so `SKILL.md` sat at the archive root; claude.ai's own page says such a ZIP "isn't recognized as a skill". The workflow now zips the folder itself from its parent, lists every archive before anything is attached, and fails the run unless it holds `coalface/SKILL.md`. **Download the ZIP from this release or later; re-download if you installed one before.** The description trimmed into the ZIP stays at 200 characters, our own conservative cap (claude.ai's page states 1,024). No upload of ours has confirmed the install path yet; the README now says so.
- **The config walk compared a home folder through two different spellings (CWK-125).** `hooks/coalface-conductor.js` resolved the physical path with `fs.realpathSync`, which does not expand a Windows 8.3 short name, so a home folder or working folder spelled in its short form could walk past home, or read or rewrite a config in a folder above it, and `scripts/configure.mjs` could rewrite a legacy config. Both now resolve through `fs.realpathSync.native` on both sides, with red-first tests that run only where the volume produces an 8.3 alias.

### Changed
- **The `UNREADABLE:` line for the GLOBAL config names the global file's own path** (CWK-135 (a)): its line now ends `canonical = ` followed by that file's own path instead of the project location, because a global file has no project location to move to. The project-config line keeps its string unchanged.
- **Every workflow job has a time limit, and checkouts that push nothing no longer persist a token** (CWK-154): `timeout-minutes` on every job (ci 15 and 5, codeql 20, coverage 15, link-check 10, markdownlint 10, scorecard 15, dependabot-auto-merge 10), `persist-credentials: false` on the checkouts of `ci`, `codeql`, `coverage`, `link-check` and `markdownlint`, `dependabot-auto-merge.yml` passes the pull-request URL through an environment variable, and the CoalBoard working folder joins `.gitignore`.
- **The README's claude.ai sentences now state the install path as claude.ai documents it and no longer claim it works** (the badge reads "upload not yet confirmed"), and `skills/coalface/SKILL.md`'s title is now the bare product name `CoalFace` for the docs site.

*Internal, not shipped: `scripts/lib/git-env-census.mjs` (+ its test) makes `verify.mjs` refuse a git spawn in this room whose environment is not built by the `GIT_*`-stripping helpers (CWK-136); `verify.mjs`'s own two reads of the real repository use a sibling helper that drops every `GIT_*` key except `GIT_INDEX_FILE`, so inside a partial commit they read the index of the commit being made; `scripts/test.mjs` hands its test children no `GIT_*` keys, so a git hook running in a linked worktree cannot aim a test's `git init` at the real repository. The two new secret-scan test files and the census join `scripts/test.mjs`.*

## [0.12.0] - 2026-09-23

Release titles and bodies are now generated from this CHANGELOG, and a config file that exists but cannot be read is now reported instead of silently ignored.

### Added
- **The tag-push workflow (`claude-ai-zips.yml`) is now the sole GitHub Release creator** (CWK-124), pulled byte-identical from `TheColliery/.github`'s overlay template — 7 new lib/CLI scripts (`release-notes.mjs`, `verify-release-shape.mjs`, `decide-upload.mjs`, `prune-release-zips.mjs`, `lib/release-shape.mjs`, `lib/asset-upload-mode.mjs`, `lib/release-prune.mjs`) plus their 7 test files, registered on all three test rosters (`.githooks/pre-commit`, `pre-push`, `ci.yml` — one shared `TESTS` array). The workflow derives the Release title (`vX.Y.Z - <summary>`) and body straight from the top CHANGELOG entry, creates-or-edits the Release, re-reads it byte-exact against what it derived, and uploads ZIP assets once per tag (pruning older ones stays off by default). A maintainer no longer hand-posts a Release — this repo's own rails (the board #116 pre-release hyphen guard, board #118's combined ref-type check, board #119's quoted step names, the r31 tag-keyed `concurrency:` group) all carry over unchanged, verified against a real diff of the file it replaces.
- **A project or global config that exists but cannot be read is now reported, not silently dropped (UMB-174 (b)).** `parseJsonc()`'s catch and a new `readConfigFile()` now distinguish the read failure from the parse failure and name it: `UNREADABLE: <path> exists but is not a readable config (<reason>); it was skipped — canonical = .claude/coal/coalface.json`, for one of three reasons — `malformed JSON`, `a directory`, or `unreadable` (a permission failure). It rides both platform callers that already carry `LEGACY:`/`IGNORED:` — the CC SessionStart message and the Antigravity adapter's first message — gated on the same `probeStrays` flag, at no extra read cost (it reads the same caught error's own `.code`). The walk's own SELECTION is unchanged: an unreadable candidate still wins and still contributes `{}`; only the silence goes. One shape stays silent by design, named rather than hidden: valid JSON that parses to something other than a plain object (an array, a string, a bare number) has no honest reason among the three above, so it degrades to `{}` exactly as before — a pending flock question, not resolved in this room alone. `unreadable` covers both `EACCES` and a Windows ACL denial (`EPERM`) — a genuine permission failure is reported on every platform this room ships for, not only POSIX ones.

*Internal, not shipped: `scripts/lib/git-test-env.mjs` (+ its own test file) strips the whole `GIT_*` environment family from every fixture and read-only git spawn in this room's own test suite. A `.githooks/pre-commit`/`pre-push` hook running inside a linked git worktree exports an absolute `GIT_DIR`/`GIT_INDEX_FILE`; a fixture spawn that inherited that pair unmodified could re-target its own git operations at the real repository the worktree belongs to instead of the throwaway fixture — reproduced end to end in a disposable clone+worktree, closed by deleting the whole `GIT_*` family before each spawn rather than hand-listing the two known variables. This helper ships nothing; `scripts/**` is not a dist item here.*

## [0.11.0] - 2026-09-22

### Added
- **The canon `.coderabbit.yaml` (AR-46), byte-identical to `TheColliery/.github/templates/published-code/.coderabbit.yaml`.** No room-local variant.
- **CoalGob joins the README siblings list** (SWEEP-MARKS Event 4, mark 5) — `**[CoalGob](https://github.com/TheColliery/CoalGob)** (OS-trash delete guard, PUBLIC BETA v0.1.0-beta.1)`, engine + tests ship, no skill/hook surface yet. Two sites: the inline `siblings:` clause and the `## 🧭 Part of TheColliery` list.
- **A GitBook publishing surface** — `.gitbook.yaml`, `SUMMARY.md` (the public deep set: `README.md`, `CHANGELOG.md`, `skills/coalface/SKILL.md`), and one `Docs:` line in `README.md` pointing at the not-yet-live space (`*(publishing soon)*`). These three files never enter the dist; they carry no bump on their own.

### Fixed
- **`skills/coalface/references/workflow-engine.md`'s scattered-nulls retry filter matched any falsy result, not only `null` (CodeRabbit CWK-120 #6).** A completed worker that legitimately returns an empty string would be re-retried and its order duplicated. Now `results[i] === null` exactly, matching the guidance's own stated contract (`null` = dead worker only).
- **`SKILL.md`'s below-`autoFanoutFloor` wording said "1-2-sub" while the default floor is 4 (CodeRabbit CWK-120 #7).** Units 1 through 3 all stay ad-hoc/solo below the default floor. Fixed at all **six** live sites, not only the two the finding cited (INSPECT F2): `SKILL.md`, `README.md`'s Activation prose and its `autoFanoutFloor` table row, the shipped `platform-configs/.coalface.json` template, `config-schema.mjs`'s `--help` text, and — the one that mattered most — the SessionStart directive string an agent actually reads (`hooks/coalface-conductor.js`, now built from the config's own floor value rather than a hardcoded number, so it can't drift again).
- **`maxLocalWorkers` was worded as though it floored worker-wave WIDTH (`min(bandwidth-width, maxLocalWorkers)`), when the code only ever gates concurrent apply-time domain-gate runs at step 7 (CodeRabbit CWK-120 #8).** `SKILL.md`, `README.md`, and `references/admission-control.md` now state worker-wave width as `floor(platform width × bandwidth%)` alone, with `maxLocalWorkers` named as a separate, apply-time-only cap.
- **`hooks/ag-conductor.js`'s once-per-session marker had no file mode, unlike CoalMine's matching marker (CWK-122).** Restricted to `0o600`, one-flock-one-color with CoalMine.
- **`configure.mjs` accepted a non-object top-level config body** (`[]`/a string/a number) as a silent no-op, dropping every `--flag` the user passed with exit 0 (CWK-120 class item (a)). Now rejected through the existing malformed-JSON path (backup, warn, non-zero exit, rebuild from `{}`).
- **A documentation-only PR never created the required checks**, because `pull_request.paths-ignore` skipped both `ci.yml`'s and `codeql.yml`'s triggers entirely, leaving the PR permanently blocked by this repo's own branch ruleset — which requires **both** `all-green` and `analyze (javascript)` (CodeRabbit CWK-120 #1; the second context found by INSPECT F1, re-derived against the live ruleset at the API). `paths-ignore` removed from both workflows' `pull_request` trigger; `push` keeps it on each.
- **`admission-control.mjs`'s `release()` could over-admit past `capacity`** in a same-tick race between a slot handoff and a fresh `acquire()` (CodeRabbit CWK-120 #2), reproduced red-first. `release()` now transfers the still-counted slot to a queued waiter instead of decrementing before the wake.
- **`link-check.yml`'s unquoted `$files` expansion word-split and glob-expanded** a Markdown filename containing a space or glob character (CodeRabbit CWK-120 #3). Now a NUL-delimited shell array.
- **`build-plugin.mjs`'s `checkDist()` could not see a `*.test.[cm]js` file committed directly into `plugin/`** — excluded on both traversals, so a stray test file shipped invisibly (CodeRabbit CWK-120 #4). Now excluded only on the source side; a distRoot match is reported forbidden.
- **`pointer-check.test.mjs` asserted an aggregate surface count that stayed true even when both directory rows walked empty** (CodeRabbit CWK-120 #5). Now asserts each directory row contributed at least one surface, by label prefix.
- **`link-check.test.mjs`'s only test covering this room's real shipped docs had no file-count anchor**, so a scope regression that silently narrowed the file list to nothing would still read `0 finding(s)` and pass (CWK-120 ride-along (d), INSPECT F3, red-proven). Now anchors to the same scope the test itself derives, matching its sibling tests.
- **`SECURITY.md`'s SkillSpector pin named a 2026-07-02 scan at scanner v2.3.9, two majors behind** (CWK-121). Re-pinned to the 2026-09-22 scan at v2.11.2 against the `v0.10.0` dist, stating partial static coverage (10 of 12 files) honestly.

## [0.10.0] - 2026-09-21

### Added
- **The nested legacy config `<project>/.claude/.coalface.json` is now read (UMB-133, the flock's config-path unification).** The conductor's per-level walk was canonical (`.claude/coal/coalface.json`, then `.agents/`, then `.gemini/`) followed by the root `.coalface.json`; the nested shape a sibling room shipped — and a user may reasonably write — was silently walked past, so a config there did nothing and nothing said so. The order is now canonical → nested legacy (`.claude` → `.agents` → `.gemini`) → root legacy, first found wins, a nearer directory level still beats a farther one, and the consent-bearing clamp is unchanged.
- **`LEGACY:` and `IGNORED:` lines at SessionStart.** When the winning project config is a legacy shape the hook names it (`LEGACY: <abs path> is a legacy config path; canonical = .claude/coal/coalface.json`); when a `.coalface.json` sits at a path the walk never reads — `<project>/coalface.json`, `.claude/coalface.json`, `.claude/coal/.coalface.json` — it names that too (`IGNORED: <abs path> is not a config path; canonical = .claude/coal/coalface.json`). They report where a config was found; they are not the deprecation warning (see Deprecated). A correctly placed config, or none, prints nothing, even with `coalfaceMode: off`; a legacy config still prints its `LEGACY:` line under `coalfaceMode: off`, and moving it to the canonical path ends that too.

### Changed
- **`scripts/configure.mjs` migrates a nested legacy config too.** A write through the CLI already moved a root `.coalface.json` to the canonical path and removed it; it now does the same for `.claude/.coalface.json` (and the `.agents/`, `.gemini/` twins) instead of editing the deprecated file in place forever.

### Deprecated
- **The two legacy project-config paths: `<project>/.claude/.coalface.json` and `<project>/.coalface.json`.** Both are still read. **Replacement:** `.claude/coal/coalface.json` — move the file there unchanged, or run any `node scripts/configure.mjs --<key> <value>` and the CLI migrates it. **Window:** deprecated in this MINOR release, removable at the next MAJOR release. **Owner:** the CoalFace room. **Channel:** this entry and README § Deprecated config paths — ship-text only; there is no runtime deprecation warning, because Phoenix #13 lets a hook emit on its sanctioned channels alone.

## [0.9.0] - 2026-09-10

### Added
- **`scripts/configure.mjs` — every setting from the command line (CWK-023, the flock's config standard).** `node scripts/configure.mjs --language th`, `--coalfaceMode on --bandwidth 50`, `--global --updateMode auto`, and `--help`. All seven keys are settable, validation runs through `scripts/lib/config-schema.mjs` rather than a second copy of the rules, and the help text is generated FROM the schema's own descriptions, so it cannot drift from what the gate enforces. Adopted from CoalLedger's gated shape; the project/global lookup is **imported** from the conductor's own `findProjectCfg` across the CJS/ESM boundary rather than forked — proven end to end, not reasoned: the CLI writes `.claude/coal/coalface.json`, the conductor's own walk returns that exact path, and the directive fires from it.

### Changed
- **The reply-language lock names all six verbatim categories.** It listed five; the flock's language frame names six, adding **tier/effort/grade/model names**. Corrected at every site that carries the clause — the shipped conductor directive, the README key row, the commented config template, and the schema's own help text.
- **`concurrency:` groups on all six workflows (CWK-058).** Superseded runs of CI, CodeQL and markdownlint are now cancelled; Scorecard and the claude.ai ZIP build are not, because a run killed mid-flight can leave a partially-applied publish or a Release carrying a partial asset. Dependabot's auto-merge is grouped **per pull request**, so two Dependabot PRs never queue behind each other. The discriminator throughout is atomicity — whether a killed run leaves something half-done — never read-versus-write.

### Fixed
- **The pointer gate could read a broken `git` as a clean bill (CWK-090).** `git check-ignore --stdin` returns 0 for a match and 1 for none; every other status meant "nothing ignored" here, so a git that could not run at all — or an error carrying status 0 — passed silently. Now only 0 and 1 succeed, and anything else fails loudly naming the status and git's first stderr line. Ported from CoalMine, whose own redesign adopted this room's Windows probe fix in the same round.
- **The gate's walked-surface list is data, not code.** One declared row per surface, each carrying its own reason, so narrowing the scope means deleting a row and stating why rather than editing the walker. The two files this room ships but never publishes are dropped rows now, and the tracked-only derivation is a structural filter over the whole plan — proven against a hostile ten-row redeclaration, which collected fifteen surfaces and filtered back to thirteen.
- **A test forbade a path the code's own documentation invited** — it pinned that two specific files were absent from the plan while the plan's header explained how to add them back. It now asserts the invariant (every declared row is tracked) instead of the instance. This is the second pinned-absence assertion found in two days; the first blocked this release's own CLI from existing.
- **Four stale rows in the Project Layout table**, each naming some of a directory's contents and reading as though it named all of them.

## [0.8.1] - 2026-09-10

### Fixed
- **`process.exit()` removed from all five CLI-script sites (CWK-071).** `node/runtime.md` §7 bans it unconditionally: it abandons pending stdout I/O, so a piped gate can lose the very line carrying its verdict. Converted to `process.exitCode` with a natural exit at `scripts/verify.mjs`, three sites in `scripts/test.mjs`, and — found by this room's own INSPECT, outside the class ticket's enumeration of four — `scripts/build-plugin.mjs`, which guards the largest pending write of the five. **Stated plainly: no runtime truncation was ever reproduced on this box.** The finding is rule-grounded, and whether §7's ban reaches a fail-loud CLI gate as well as a fail-silent hook is a READING this room applied, not a settled ruling; the fix satisfies both readings at once, since `process.exitCode` keeps the non-zero exit `scripts-quality.md` §1 requires of a gate. Both exit paths were proven, not reasoned: a failing `verify.mjs` still exits non-zero and `test.mjs` still propagates a red child's status.
- **Two CHANGELOG entries pointed at a directory no clone has.** The v0.6.0 entries named `dist-claude-ai` — a CI-only, gitignored staging directory for the claude.ai ZIP — as though a reader could go and look at it. Both now name it without offering it as a path; the entries' claims are unchanged.
- **`CONTRIBUTING.md`'s one-line summary of what `verify.mjs` checks was two blocks stale** — it had never gained the config-key drift gate (CWK-060) and did not have the pointer gate below. Re-derived from the gate itself and restructured rather than truncated back into something that merely fit.

*Internal, not shipped: this release also adopts the **pointer gate** (CWK-079) at `scripts/lib/pointer-check.mjs` + `scripts/verify.mjs` — ship-text that names a path unreachable from a clone now fails the gate. This room had no such gate at all while five siblings did, so it is an adoption of CoalMine's design rather than a port of a branch. Measured before it was built: 738 backticked tokens across the shipped surfaces funnel to 38 in-scope citations across 13 tracked surfaces, all of which resolve — so it ships GREEN, as a regression guard rather than a defect finder, and its red-first proof is necessarily synthetic. The dist changes only because the conductor now EXPORTS its existing `AGENT_DIR_ORDER` array so the gate derives agent-home roots from the one live list instead of hand-copying it; hook behaviour is byte-for-byte unchanged, which is why this is a PATCH and not a MINOR.*

## [0.8.0] - 2026-09-10

### Added
- **The `language` config key (AL-2, owner-signed 2026-09-05).** Lock CoalFace's reply language with `"language": "auto" | "th" | "en" | "ja" | "zh" | "es"` in `.coalface.json`. `auto` (the default) is unchanged behaviour — follow the conversation's language, EN fallback, no extra work; a lock translates **prose only**, so commands, paths, identifiers, config keys and severity labels stay verbatim. The six-value closed enum is the flock shape, ported verbatim from CoalMine's `scripts/lib/config-schema.mjs` exemplar; a widening lands there first, never here. Shipped alongside CoalHearth's identical key (`8778447`) in the same round, and the two rooms wire it the same way by construction: a lock clause appended to the FINAL message the SessionStart hook emits, never folded into the discipline directive alone. That distinction is load-bearing here — `coalfaceMode: off` silences the directive while the self-update nudge still fires (the keys are orthogonal), so a lock living inside `directiveFor()` would have silently skipped user-facing prose. One implementation (`languageLock()`), applied at both emit sites — the Claude Code SessionStart path and the Antigravity adapter. `auto`, absent, and out-of-enum values are all silent (Phoenix #13: a directive restating the factory default is noise). Not clamped by `SAFER_ENUM`, deliberately: `hooks-safety.md` §9 clamps what gates consent, spend, or an outward action, and a language preference gates none — it has no loudness axis to order.

### Fixed
- **The config-key drift gate asserted `BLIND_KEYS` coverage it never verified (CWK-060 follow-through).** `scripts/lib/config-keys.mjs`'s dependency check confirmed that a key table *exists*, never that a blind key *appears* in one — so with `language` in the schema and its README row not yet written, `verify.mjs` returned PASS while printing "covered by the L2 key-table pass" against a coverage line whose four matched cells did not include it. Found by measurement during this unit, on the day the second blind key was added. The check now verifies each declared blind key against the set L2 actually matched — deliberately not against the gate's shared `seen` map, which accumulates across all four locators and would have passed whenever any locator saw the key while the *declared* coverage stayed absent.
- **Double `[CoalFace]` prefix on three of five reachable SessionStart messages.** The language-lock clause carried the prefix in its own return while the file's own idiom puts it at the call site. Moved to the call site, matching the self-update nudge nine lines above.

## [0.7.5] - 2026-09-04

### Fixed
- **`references/admission-control.md` named the bare project config as `maxLocalWorkers`' home (CWK-064 sibling convention: ONE CONFIG-READ PATH PER ROOM).** The line read `` `maxLocalWorkers` (`.coalface.json`, default `0`) `` — a mention governed by a rail that does not describe how the key is actually read: the conductor's `readCfg()` reads the GLOBAL `~/.claude/.coalface.json` overlaid by the nearest project config, so a reader following the doc on a machine configured only globally would look for a project file that is not there. Corrected to state the real read path and why the bare project file alone is wrong. This is the room's only instance — the whole shipped surface was swept, not just the file the convention was noticed in.

*Internal, not shipped (no dist change of its own): `scripts/lib/config-keys.mjs` + `scripts/verify.mjs` block 2.9 — the config-key drift gate adopted under CWK-060, which is what found the line above. Per the "does the shipped artifact change?" test, `scripts/` alone would have earned no version; this entry exists because the reference doc it corrected does ship.*

## [0.7.4] - 2026-08-31

### Fixed
- **`resolveCap` upward-override defeated the machine bound (CWK-034 item 1, U12 CB-audit MED-1).** `scripts/lib/admission-control.mjs`'s `resolveCap()` returned a configured `maxLocalWorkers` value OUTRIGHT when set, never clamped against `deriveMachineCap()` — a clone-borne `.coalface.json` with `maxLocalWorkers: 64` sized the admission gate at 64 even on a box whose derived cap is 1, directly violating the umbrella's THE MACHINE BOUND law (this file is the flock's own cited exemplar for it). Fixed to `Math.min(configured, machineCap)` — a config value may LOWER the cap, never raise it past what the host can run. The prior test only exercised the lowering direction (3 vs a machine cap of 7 — passed under old and new code alike); added a second case (`resolveCap(64, {cpuCount:2})` must be `1`) proven red-first against the old code by hand-executing the old branch. Verified load-bearing end to end, not just in isolation: a live throwaway script confirmed `createAdmissionGate(resolveCap(64,{cpuCount:2}))` genuinely caps real concurrent `acquire()`s at 1, queuing the other 9 of 10 simulated workers.
- **Admission-control rationale misattributed the CPU-bound gate slot to workers (CWK-034 item 2, U12 MED-2 — README:132 vs :138 self-contradiction).** Every rationale site described the bound as protecting "a worker's LOCAL gate step (the build/test run its own contract tells it to execute)" — false: CoalFace workers are spawn-tool-less Explore-class leaves that read + propose text and cannot run a build/test step. The true mechanism, already correct at README:138 and left untouched, is that the bound protects concurrent apply-time DOMAIN-GATE runs held by MAIN (or a depth-1 nested conductor for its own scope). Reconciled every misattributed site: `admission-control.mjs`'s top comment, `config-schema.mjs`'s `maxLocalWorkers` help text, `README.md` (the WAVES flow-table row and the config-key table row), `SKILL.md`'s WAVES step, all four paragraphs of `references/admission-control.md`, and — found by INSPECT, outside the unit's original scope — `platform-configs/.coalface.json`'s own comment (the user-facing config template, not swept by the original grep because it sits outside `skills/coalface/`). Constants unchanged (RESERVE=2, WORKER_CORE_WEIGHT=2, CEILING=16 were already right); only the WHO was wrong.
- **Bare "offline, no API keys" claim, unqualified, in three places board #85 never reached (CWK-034 item 3, U12 LOW).** Board #85 fixed README.md (:42, :166) to state the consent-gated `/coalface:update` check goes online while the hooks never do; the frontmatter `description`, `.claude-plugin/plugin.json`'s `description`, and — found during this unit, not originally named — `.claude-plugin/marketplace.json`'s plugin description all still carried the bare, unqualified claim. Brought all three to the same corrected substance (frontmatter: the short "offline by default" form, tight against its 996/1024-char budget; the two JSON descriptions: the fuller form matching README's own wording, well under their 1024 caps at 856 and 645 chars respectively). `marketplace.json` confirmed to have no `plugin/` dist twin by looking (`ls plugin/.claude-plugin/`), not assumed.
- **INSPECT fixback, same unit: a stale hand-copied test fixture (U12's own item-3 edit silently broke it).** `scripts/lib/claude-ai-trim.test.mjs`'s "the real CoalFace SKILL.md description" test hand-copied the frontmatter description as a string literal — the item-3 fix above changed the live description and nothing re-synced the copy, and no gate would ever have caught the drift (the test only asserted the trim mechanics, never compared against the live file). Fixed durably: the test now reads the live description via `desc-cap.mjs`'s own `frontmatterField()` at run time, so it cannot drift from source again.

## [0.7.3] - 2026-08-22

### Changed
- **SKILL.md body leaned (campaign #6 unit 4) — 6 confirmed duplicate passages cut to pointers; INSPECT caught ONE cut that was a real rail loss, fixed before ship (see below).** Measured first via `claude plugin details coalface` (installed byte-verified against source before reading — `git hash-object` match, the CB trap this measurement avoids): on-invoke ~7.4k -> ~6.7k tok (-9.5%); BODY (frontmatter-excluded, LF-normalized) 18,380 -> 16,604 ch (-9.7%). Every cut was grepped BOTH directions before being called a duplicate — one of those checks was wrong, corrected below. Genuine duplicates cut to pointers: the honest-frame blockquote (restated the frontmatter description + README almost verbatim); the standing-consent paragraph's justification clause (restated P8/O1); the QC step's "honest ceiling" line (restated F11/P22 verbatim); the APPLY step's fail-branch prose (restated F2/F3/F4/P16/P17/P18 — the domain-gate mapping itself is unique and was kept in full); the Wallet section's benchmark-numbers digression (README already states them with a citation — the pointer added here to README was itself removed on INSPECT's F2, since README is not a `DIST_ITEM` and an installed/ZIP user never receives it; the rail — the dollar invariant + its 3 guards — needed no pointer and stands alone). **INSPECT F1 (MEDIUM), fixed before ship:** the WAVES step-4 cut claimed a fuller AIMD copy "already lived in `references/admission-control.md`" — false; that file names AIMD twice as a cross-reference only and never states the re-grow mechanic. The cut had silently deleted the ONLY place stating that width re-grows additively after a 429 burst, leaving a monotonic-shrink-only rail with a false citation. Restored inline (shrink=F6/P19 multiplicative, re-grow=additive toward the set `bandwidth`%) with the false citation removed; also added the missing `F5` to this pointer (an incompleteness the 5-leaf walk itself caught via two leaves cross-referencing the full Fail-paths table). Fixed a dependency the WAVES cut created: the Composition section's "detailed in WAVES, step 4" claim would have gone stale, so it was repointed to F5/F7/F8, P14/P15 directly. Rail-completeness verified mechanically post-edit: all 29 P / 7 O / 15 F / 2 G items still present — true for the ORIGINAL 7 cuts; F1's own finding shows a table-presence check does not by itself prove no PROSE mechanic was lost, since AIMD's re-grow half was never a numbered P/O/F/G item to begin with. Declared bound (`skill-authoring.md` §3b, BODY-ONLY, frontmatter excluded, LF-normalized): **16,714 ch** (net of both fixes above, which roughly offset the pointer-target removal against the restored AIMD sentence) — re-derive: `node -e "const s=require('fs').readFileSync('skills/coalface/SKILL.md','utf8').replace(/\r\n/g,'\n');console.log(s.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/)[1].length)"`. Variance walk (scope follows the diff — the two behavioral rails touched: APPLY step-7 sequence/gate, WAVES 429/quota/zombie handling): 5 leaves, 2 weak/2 medium/1 strong, two SEPARATE frozen questions per leaf. Zero variance on both — but INSPECT named the walk's own honest gap: the frozen question asked what happens *during* a 429, never what happens *after* it stops, so it could not have caught F1 by construction; the walk's real credit is catching the F5 pointer gap, not the AIMD loss. INSPECT: the room's own code-reviewer, resumed sid. Full detail -> `scratchpad/dispatch/cf-lean-119-return.md` + `scratchpad/dispatch/cf-inspect-lean-return.md`.

## [0.7.2] - 2026-08-21

### Fixed
- **After-the-fact INSPECT on `582a37e`/v0.7.1 (board #141 remainder — that unit shipped without one, disallowed for a room unit) found the fix over-corrected: `Bash` denial forced a hard STOP even where P16's own non-git file-copy SNAPSHOT fallback (`Write`/`Edit` alone) was fully available, and the DOMAIN GATE was narrowed to "(build+test)" though step 7 names five domain-gate kinds.** The write row's grant cell now states `Write`·`Edit` as the ALWAYS-sufficient pair for the SNAPSHOT (P16's file-copy path needs no shell), with `Bash` preferred only for a git-repo snapshot and for a gate that itself needs one; the on-denial branch no longer STOPs on a bare `Bash` denial — the snapshot still lands via the file-copy fallback and apply proceeds behind it, with only a gate that genuinely needs `Bash` reported as unrun in the receipt (O1), never as passed. Also corrected the `[0.7.1]` entry above: its stated cause for the missing `[0.6.0]` header ("a stray deletion swallowed it along with an unrelated rhetorical bullet") was false — `git show df44d34` shows a single-line deletion, the header replaced rather than anything swallowed; the correction is inline on that entry, not restated here. Reviewer seating: resumed the room's own code-reviewer sid (not a fresh leaf) — see `MEMORY.md` for the full INSPECT record and the walk ruling.

## [0.7.1] - 2026-08-21

### Fixed
- **The CLASSIFY-BLOCK's write row declared only `Write`·`Edit`, but two mechanisms inside the step it covers run through `Bash` (board #141, precondition check found independently by CM/CL during F22 — same class: a write/fix-mode step executing through Bash while the write row names only Write/Edit, so a denied Bash kills the step with no matching on-denial row).** Verified at the mechanism, not the table's own text: step 7's own SKILL.md text names the pre-swarm SNAPSHOT (O5, P16 — `git stash`/HEAD-record, or a file-copy) and the end-of-step DOMAIN GATE (build+test) — neither is a Write/Edit operation; both require a shell command. Fixed the grant cell to `Write`·`Edit`; `Bash` for those two, matching CoalWash's own exemplar idiom (`SKILL.md`'s write row: "`Write`·`Edit`; `Bash` for the engine scripts holding the real `fs` writes"). Split the on-denial branch in two: a `Write`/`Edit` denial still reports + couriers, never claims applied (unchanged); a `Bash` denial now STOPS before applying at all — no snapshot means no rollback net (P16/P18), no gate means nothing to report green — and says so in the receipt, rather than silently proceeding to apply un-snapshotted orders or reporting an unrun gate as passed. **Drive-by fix, same file, found while editing:** the `## [0.6.0] - 2026-08-16` version header had gone missing — `df44d34` (F22) replaced the previous top header instead of inserting the new `[0.7.0]` section above it, a single-line deletion — leaving that release's `### Added`/`### Fixed` content unlabeled and silently read as part of `[0.7.0]`. Restored the header verbatim at its correct position; no content was lost or altered, confirmed by re-reading the full section before and after. **Corrected 2026-08-21 (board #141 INSPECT, F3): this bullet originally misstated the cause as "a stray deletion swallowed it along with an unrelated rhetorical bullet" — false; `git show df44d34 -- CHANGELOG.md` shows exactly one deleted line, the header itself, replaced rather than swallowed alongside anything else.**

## [0.7.0] - 2026-08-19

### Added
- **CLASSIFY-BLOCK retrofit — the `Grants & denials` section (gold-standard F22, adjudicated + surveyed).** New `## Grants & denials (CLASSIFY-BLOCK — declared)` section in `SKILL.md`, per `skill-authoring.md` §5b's shared template (one flock, one color — the network row is dropped, this room's own skill has no network step, matching the template's own "drop rows a skill does not use" instruction). Three rows: **read** (SCOUT, step 1) — refuse before scouting, never a partial survey read as complete. **write** (step 7 single-writer APPLY) — report + courier the accepted orders to the dispatcher, never claim applied; O5's snapshot stays untaken and O6's journal/O1's receipt both state nothing was written. **spawn** (WAVES, step 4) — this room's own named finding from the survey: a spawn denial and "no fan-out tool on this platform" (F9/P24) were the SAME observable — the sequential-pipeline degrade ran silently either way, and the receipt's effective-width field never distinguished a denial from a bandwidth/tier setting. Closed by extending `references/receipt.md`'s existing effective-width field-notes (which already distinguish `account tier` from `machine cap`) with a third, explicit case — `1/<platform cap> — spawn denied` — rather than inventing new receipt structure. No divergence from the shared template's shape.

## [0.6.0] - 2026-08-16

### Added
- **claude.ai ZIP packaging via CI (board #40, flock batch; CoalMine is the exemplar this room ported from — the shape a later room copies).** A new `.github/workflows/claude-ai-zips.yml` builds a ZIP of `plugin/skills/coalface/` on every version tag and attaches it to the GitHub Release as an asset, so a claude.ai user downloads a ready-to-upload ZIP instead of hand-zipping `skills/`. The build (`scripts/build-claude-ai-zips.mjs`, backed by `scripts/lib/claude-ai-trim.mjs`) deterministically trims the skill's frontmatter `description` to claude.ai's 200-char skill-listing cap (our own cross-platform cap is 1024, `scripts/lib/desc-cap.mjs`) — a DERIVED artifact staged in a CI-only, gitignored temporary directory (named `dist-claude-ai`, never committed, not reachable from a clone); the source `skills/coalface/SKILL.md` is never edited (985 chars in, 197 out, confirmed by a local dry run). `scripts/lib/desc-cap.mjs` is new — extracted from `verify.mjs`'s own previously-inline `DESC_CAP`/`frontmatterField` so both consumers read one implementation, never two (behavior-preserving refactor, `verify.mjs`'s own checks unchanged). `SHA256SUMS.txt` ships alongside every Release's ZIP for integrity (board #99's fix, inherited from the exemplar), and the "ensure the Release exists" step uses CoalMine's own hard-won idempotent form (a bare `view`-then-create was measured unreliable there — a `create`-first form that swallows the one expected already-exists failure directly is what ships here). This is a distributed-artifact change earning its own entry despite `plugin/` being unaffected — same precedent as CoalMine's own v3.17.0 entry: what a user downloads from the Release changes, even though the installed plugin dist does not. **Verification gap, stated plainly (matching the exemplar's own honest framing): the workflow runs on GitHub's runners and cannot be exercised locally — the trim/staging script is hermetically tested (see the test-count entry below), and the workflow YAML shape was hand-verified against the exemplar (diffed, only comment-level divergence), but the workflow's first LIVE run happens at this tag.**
- **+16 hermetic tests (69→85), all newly wired into `scripts/test.mjs`'s roster: `scripts/lib/desc-cap.test.mjs` (7), `scripts/lib/claude-ai-trim.test.mjs` (7, using this room's own real SKILL.md description as the trim fixture), `scripts/build-claude-ai-zips.test.mjs` (2 — the positive staging path and the negative missing-`plugin/` path).**

### Fixed
- **README's Compatibility table + Install section told a claude.ai user to hand-zip `skills/coalface` — advice that was already broken.** `SKILL.md`'s own frontmatter `description` runs to 985 characters (our 1024 cross-platform cap), nearly 5× claude.ai's 200-char skill-listing limit; a hand-built ZIP was never guaranteed to install cleanly there. Fixed to point at the Release page's CI-built ZIP (this entry's own `### Added`), with a new claude.ai install paragraph under `## Install` matching the room's existing per-platform block shape, including the `SHA256SUMS.txt` verify command (POSIX + Windows).
- **A real test-isolation race, found while porting:** `scripts/build-claude-ai-zips.test.mjs` writes and removes `dist-claude-ai` directly at the repo root; `scripts/verify.test.mjs`'s `mkTmpRepoCopy()` helper copies *every* top-level repo entry into a tmp dir for its own negative-path test. `node --test` runs test files in parallel by default, so the two raced — an intermittent `ENOENT` on `dist-claude-ai` with no relation to either gate's own assertions, reproduced once and then closed by excluding `dist-claude-ai` from the copy loop the same way `.git` already is. Re-ran the full suite 3× consecutively after the fix with zero flakes (was already reproduced once before the fix, confirming it wasn't a fluke).

## [0.5.0] - 2026-08-13

### Added
- **Board #90: a third bound on fan-out — the MACHINE.** The wallet bounds dollars and `bandwidth` bounds agent-process speed/width, but nothing bounded the host running the swarm: board #89's exhibit measured 10 concurrent lanes driving 13 live node runtimes to 82% CPU (each worker's own local build/test gate step is a real CPU-bound child process the wallet/bandwidth bounds never touch). New `maxLocalWorkers` config key (default `0` = auto-derive from `os.cpus().length`) floors WAVES's effective width a second time: `min(floor(platform width × bandwidth%), maxLocalWorkers)`. Derivation cites Claude Code's own admission control (`min(16, cores-2)`, excess queued never denied) as the senior for the SHAPE only — the NUMBER doesn't transfer, since CC's agents are mostly network-bound while a CoalFace worker's local gate step genuinely holds a core; `WORKER_CORE_WEIGHT = 2` is this room's own variable, sized conservatively off board #89's ~1.3-runtimes-per-lane exhibit rather than fit to its noise. New `scripts/lib/admission-control.mjs` (`deriveMachineCap`, `resolveCap`, `createAdmissionGate` — a zero-dep async FIFO semaphore) + `references/admission-control.md` (full derivation + queue mechanics). Classification: a CAP, not a consent-bearing spend key — plain project-wins merge, no safer-value-wins clamp (hooks-safety.md §9's numeric-keys carve-out, same class as `bandwidth`/`autoFanoutFloor`). SKILL.md gained Prohibition P29 (deny/drop above the cap, instead of queuing) and the merged-config keys line; `references/workflow-engine.md` and `references/receipt.md` updated to compose with it. +9 hermetic tests (60→69, incl. red-first proof that the concurrency assertion trips on a naive no-op gate before it is trusted against the real one).

### Fixed
- **Board #83 (board #34's own follow-on): SKILL.md's Output-locations and Fail-paths axes carved into numbered ledgers** (`O1–O7`, `F1–F13`), the same remedy that took Prohibitions/Consent to zero variance in board #34's carve. Board #34's own §3b walk found these two axes wobbling (7/15/12 output-location counts, 13/14/15 fail-path counts across 3 cold reads) — a newly-measured, pre-existing property, not a regression. Ground truth for both axes was declared BEFORE any walker ran this time (board #34's walk derived it after, named as backwards). Also reworded the `## Config + self-update` lookup-order sentence — 3/3 cold readers of the pre-carve text independently stumbled on the same fork (is "your own agent's dir" a step before the fixed `.claude → .agents → .gemini` list, or a position within it?); reworded into one explicit numbered list with an explicit skip-the-already-checked clause. Re-walked (weak ×3, fresh wave): all four enumerable rails — 28 prohibitions, 2 consent gates, 7 output locations, 13 fail paths — landed at **zero variance**, exact membership match, exact ground-truth match; the reworded config paragraph resolved 3/3 unanimous correct on the exact ambiguity the prior walk found. No fix-and-walk loop needed past wave 1.

## [0.4.0] - 2026-08-09

### Added
- **Namespace campaign #69+#39: per-project config now lives under an agent dir, never bare at the project root.** New read order (first found wins, checked at every directory level while walking up from cwd to home): the EXECUTING agent's own dir first (`.claude/coal/coalface.json` on Claude Code, `.agents/coal/coalface.json` on Antigravity — the first room in this campaign with a real, wired second platform to branch on), then the fixed fallback order `.claude` → `.agents` → `.gemini`, then the legacy root `.coalface.json` (pre-2026-08-08 shape, still read normally — no breakage for an existing config). The update-check stamp moves the same way: `~/.claude/coal/coalface/update-check` is now the home, with a pre-migration stamp at the old `~/.claude/.coalface-update-check` still read once (read-new-fallback-old) and dropped on the next scheduled write (write-new-drop-old). The safer-value-wins config clamp (hooks-safety.md §9) is unchanged — only the file's address moved. +7 hermetic tests (50→57).
- **README gained the flock-canonical `## Commands` section** (locked into `DOC-PATTERN.md` as a required README row) — a two-column table listing every user-invocable command verbatim, including the two most commonly omitted (`stats`/`update`): `/coalface` (manual convene of the fan-out discipline), `/coalface:stats`, `/coalface:update`. Placed after Install, before Configure, per the pattern's row order. Verified against `commands/` + `plugin/commands/` (dist-synced, 2 files) plus the skill's own manual-invoke form — no undocumented or not-yet-shipped command included.

### Fixed
- **README's "Part of TheColliery" block was one unbroken 1,037-character paragraph** — six sibling links, the compose promise, the repo-specific interop sentence and the shared doctrine all welded into a single wall, the last thing a visitor reads before the License. `DOC-PATTERN.md` now locks the block's shape (row 10): one lead sentence, a bulleted sibling list (`[Name](url) — role`), the compose promise + interop as its own paragraph, then the doctrine + series pointer. Re-laid to that shape — line discipline only: every link target, sibling role, interop claim and doctrine word is unchanged, and the six URLs were re-verified against the live repos (CoalMine at `HetCreep/CoalMine`, the rest under the `TheColliery` org). The room's three locked divergence checks (🧭 heading, blank line after the `H2`, the closing `Zero-dependency, offline, no API keys.` line) were already conformant.
- **README's `## Permissions` heading carried an emoji (🔐), same as four other siblings each picking their own icon** — `DOC-PATTERN.md` now names `## Commands` and `## Permissions` as bare grep-anchor headings, no emoji in any repo, so one cross-repo `grep -n "^## Permissions"` actually finds all seven. Dropped to bare `## Permissions`; section content unchanged.
- **`hooks/coalface-conductor.js`'s config cascade let an untrusted project `.coalface.json` (arriving with a cloned repo) ESCALATE `coalfaceMode`/`updateMode` past what the user's own global config explicitly chose** — a plain `Object.assign(global, project)` overlay took the project's value unconditionally, so a cloned repo's config could flip a global `off` up to `on`/`auto`, firing unsolicited fan-out spawning or a networked update check nobody consented to. Fixed with a safer-value-wins clamp on both consent-bearing enums: the project layer may QUIETEN (`on`→`auto`→`off`, `auto`→`ask`→`remind`→`off`) but never escalate past an EXPLICIT global choice; a key set on only one layer stays unconstrained (the common per-project on/off case is untouched). Same shape as CoalMine's `updateMode` guard and CoalWash's `mergeSafety` (hooks-safety.md §9, one flock one color). +4 hermetic tests (31→35).
- **HIGH (R4) — the case-fold compare had no test.** `readCfg()`'s clamp already lowercased both sides before comparing (independently confirmed correct by station-3's own trace against an uppercase escalation attempt), but zero fixtures anywhere in the file used a mixed-case value — the exact H5-shaped gap this fix ported CoalWash over CoalMine to avoid; shipping it untested left it exactly as exposed to a silent regression as the bug it was ported to dodge. Added one case (`ON` from a cloned project vs an explicit `off` global); proven non-vacuous by temporarily stripping the case-fold, confirming it goes red, and restoring.
- **R1 — the hook was not the only read path.** `skills/coalface/SKILL.md`'s own config section documents the SAME unclamped "project wins per key" merge for the AGENT to follow when no hook directive exists (any non-Claude-Code platform, or before a hook first fires). Traced per-key: `coalfaceMode`'s `off` is documented to block even a MANUAL `/coalface` invocation, so a cloned project's config, self-derived on such a platform, could silently lift that block — made the SKILL.md prose clamp-aware for this key. `updateMode` does NOT reach a decision through that line: `/coalface:update` is itself a manually-typed command (confirmed against `commands/update.md`) — the keystroke is the consent regardless of any config value, so no change was needed there.
- **R2 — a silent global was not a protected stance.** The clamp only fired when BOTH layers set a key explicitly; a user who never wrote a global config (the common case) got zero protection even though the schema's factory default IS their implicit stance. Now ranks a missing global as the schema default (`auto` for `coalfaceMode`, `ask` for `updateMode`) when computing the floor. Honest reach: for `coalfaceMode` this is a real, observable change (silent-global + project-`on` now clamps to `auto` — a materially different directive). For `updateMode` it is currently NIL-BLAST: `updateDue()` only branches on `=== 'off'`, so `ask`/`remind`/`auto` produce byte-identical behavior today — shipped for conformance with the pattern the other rooms copied, not advertised as closing a live escalation.
- Enum orderings (`coalfaceMode: off→auto→on` vs `updateMode: off→remind→ask→auto`) are intentionally different per-key semantics, independently re-derived and confirmed correct by station-3 — not a bug, do not unify them. +3 hermetic tests (35→37: case 25 corrected to the R2 behavior, cases 27–28 net new).
- **HIGH — the clamp above still failed OPEN on an unrecognized value.** `readCfg()`'s own `if (gi === -1 || pi === -1) continue;` treated any value that didn't parse against `SAFER_ENUM` — on either side — as "nothing to clamp," letting the raw shallow-merge value through untouched. Found by the room's code-reviewer running the real hook, not by reading the source. Two live escalations: a malformed GLOBAL (e.g. `"Off "`, `"disabled"`, `0`) no longer counted as an explicit choice, so the floor fell through to nothing rather than the R2 schema-default floor, letting a clean project `on` reach `FORCED (on)`; a malformed PROJECT value (e.g. `"on "`) skipped the clamp entirely, riding through the shallow merge past an explicit global `off`. Fixed the same way both times: unrecognized GLOBAL → not an explicit choice → floor = the schema default (R2's own logic, generalized from "absent" to "absent or malformed"); unrecognized PROJECT → untrusted, doesn't parse → rejected outright → floor, never the raw string. Key-generic (loops `Object.entries(SAFER_ENUM)`), so `updateMode` inherits the same close; `ag-conductor.js` needed no separate fix (shares `readCfg`, confirmed by spawning the real adapter, not inferred). +4 hermetic tests (37→41: two red-first against the pre-fix hook for the reported rows, one covering `updateMode`'s project-malformed direction, one an AG-path regression case).

## [0.3.6] - 2026-07-25

### Fixed
- **SKILL.md's Composition section duplicated the WAVES step's subagent-safety detail almost verbatim** (the ~60-token say-once gap flagged at the beta.1 review, 2026-07-02, and tracked open since) — trimmed to a pointer ("detailed in WAVES, step 4"); the fuller rail (collect-then-release · reap a silent worker past timeout · a permission-wait is NOT silence) stays put at step 4, now the only copy. Dist rebuilt. (Closes one of the two beta.1 review LOWs — the depth-2 empirical re-verify LOW stays open.)
- **README's benchmark link pointed at the raw folder tree** (`.github/tree/main/benchmarks/CoalFace`) instead of the dated digest a reader actually wants — retargeted to [`RESULTS.md`](https://github.com/TheColliery/.github/blob/main/benchmarks/CoalFace/RESULTS.md) directly.
- **CONTRIBUTING.md's platform-support wording lagged the honest-tier vocabulary used everywhere else** — "the verified platform" → "the validated platform"; "design-supported, unverified" → "design-supported (swarm unrun there)".
- **A NOTICE-only edit fired the full CI matrix + CodeQL + Scorecard for no reason.** `NOTICE` (added at the Apache-2.0 relicense) was never added alongside `LICENSE` in `ci.yml`/`codeql.yml`/`scorecard.yml`'s `paths-ignore` lists — now excluded in all three, matching `LICENSE`.
- **`ci.yml`'s `actions/setup-node` pin comment said `# v6` next to a v7.0.0 SHA.** Dependabot's own bump commit confirms 6.4.0 → 7.0.0, but left the bare-major comment unchanged across the major-version jump — corrected to `# v7.0.0`. The SHA was already correct; comment-only, no behavior change.

## [0.3.5] - 2026-07-24

### Fixed
- **README's two Antigravity spots still told the pre-0.3.4 story.** The Compatibility table's `wired` cell and the Install section's "Auto conductor on AG" paragraph both still said an AG update between 2026-07-12 and 2026-07-16 had regressed the hook engine (wires inert, re-verify pending) — the [0.3.4] fix (`hooks/ag-conductor.js` re-derived to the current `injectSteps` contract, the pilot-era `additionalContext` key retired as a dead letter) had landed in code but not propagated to these two doc spots. Both now match: **wired** = tested against the current AG hook contract; live delivery on AG remains unvalidated, so manual `/coalface` is the reliable floor. No behavior change.

## [0.3.4] - 2026-07-23

### Fixed
- **The AG conductor emits the current Antigravity inject contract** (`hooks/ag-conductor.js`, re-derived 2026-07-23): the PreInvocation output is now `{"injectSteps":[{"ephemeralMessage":...}]}` — the pilot-era `{"additionalContext"}` key is gone from the current engine (0 hits, any casing), a dead letter that never delivered, so nothing depended on it. Payload reads follow the current spec's camelCase fields: session key `conversationId`-first (legacy `session_id`/`sessionId`/transcript-path fallbacks kept), and the config-walk chdir now takes `workspacePaths[0]` as authoritative (legacy `cwd` kept as a defensive fallback). Docs swept to match (SECURITY.md). Tier unchanged: **wired** — live AG delivery validation still pending.

## [0.3.3] - 2026-07-17

### Changed
- **Wallet framing corrected in the last un-swept doc.** `references/receipt.md` still framed the wallet as a token bound (`wallet: Y <= X`, plus a plain example showing the swarm using fewer tokens than solo); reframed to the honest $-and-speed bound — the swarm runs MORE raw tokens by design (fan-out ×N); the win is dollars + wall-time on cheap worker tiers. Every CoalFace surface now matches.
- **Benchmark ×2 extrapolation disclosed.** The 5.3× wallet headline extrapolated 3 measured workers ×2 to 6; the org benchmark record now discloses it (fully-measured arms named; the measured 3.2× floor holds without the extrapolation). Found by a nasa-L3 CoalBoard audit.

## [0.3.2] - 2026-07-15

### Security
- **Marker subdir hardened against a pre-planted symlink** (`hooks/ag-conductor.js`): an `lstatSync` no-follow check rejects a symlink at the marker subdir (which `mkdirSync(recursive)` would otherwise follow, bypassing `0o700`) and fail-closes — skips the emit. One-flock with CoalMine v3.11.1 / CoalHearth v1.3.2. Completes the CodeQL `js/insecure-temporary-file` mitigation. Tests 21/21.

## [0.3.1] - 2026-07-15

### Security
- **AG once-per-session marker hardened against a TOCTOU race** (`hooks/ag-conductor.js`): the check-then-write guard is now an atomic create-exclusive latch — `fs.writeFileSync(marker, '', { flag: 'wx' })` inside a private `0o700` `os.tmpdir()/coalface/` subdir. The `wx` flag makes the create itself fail `EEXIST` if the marker path already exists in ANY form (a prior turn's marker, or a planted file/symlink), closing CodeQL `js/insecure-temporary-file` (HIGH) and refusing a symlink target in the same syscall. **Fail-closed**, unlike CoalHearth's same-day v1.3.1 fix: ANY create failure — `EEXIST` or otherwise — skips the emit entirely; CoalFace's payload is an advisory directive, and repeating it on every model call is the harm this guard exists to prevent.

### Fixed
- **Hermetic-test case ordering restored**: `scripts/lib/hooks.test.mjs` case 19 (AG payload-cwd honoring) now runs before case 20 (EEXIST fail-closed) again, matching their numbering (20/20).

## [0.3.0] - 2026-07-14

**MINOR** — the AUTO conductor reaches Antigravity. The manual `/coalface` SKILL contract was already cross-agent; what is new is only the standing `auto` directive riding AG 2.0's real hook engine (`hooks.json`; empirical pilot 2026-07-12, corroborated against the official docs 2026-07-13). Honest tier: **wired** — built + hermetically tested against that verified spec; whether AG delivers the injected directive into the agent is not yet live-validated, so no "validated on Antigravity" claim.

### Added
- **`hooks/ag-conductor.js`** — the conductor directive rides the FIRST `PreInvocation` of a session (AG never fires `SessionStart`; PreInvocation fires per MODEL call, so a per-session tmp marker guards the injection to once per session). Named divergence from CoalHearth's AG shim: a failed marker write here fails **CLOSED** (skip the emit entirely) — CoalHearth's payload is a recovery block, where repeating beats losing it; CoalFace's is an advisory directive, where repeating on every model call IS the harm the guard exists to prevent.
- **`platform-configs/hooks.json`** — the AG wiring template (copy to `<workspace>/.agents/hooks.json` or `~/.gemini/config/hooks.json`, replace `__COALFACE_DIR__`).
- `hooks/coalface-conductor.js` now exports `{readCfg, directiveFor}` — one copy of the config read + directive text for both platforms, behind a `require.main` gate (the Claude Code hook's behavior is unchanged).
- +8 hermetic tests → 27; `verify.mjs` gains the 2 new file rows.
- Deliberately NOT ported: the self-update nudge — its payload (`claude plugin update coalface@coalface`) is Claude-Code-plugin-specific; AG installs by file-copy (the same named decision as CoalHearth's AG shim).

## [0.2.3] - 2026-07-09

### Fixed
- **SKILL.md frontmatter description was 1049 chars, over the 1024 cross-platform-safe cap** (some platforms truncate; the description is always-loaded every session, so over-cap is also a per-session token tax) — trimmed to 985, matching the same-day one-flock conform (CoalBoard v1.7.1 · CoalWash both cut under 1024). Cut redundancy only ("the fan-out as" → "it as", dropped filler articles/repeated "the"); every auto-trigger word survives verbatim (fan-out, swarm, bulk refactor, repo-wide sweep, scout, partition, anchor-edit, QC, single-writer, receipt, `/coalface`) and both honesty clauses are untouched ("does not make models smarter", the wallet's dollar-not-token frame). No behavior change. (Credit: agnix.)
- **README "Part of TheColliery" doctrine link pointed at the org root** (`github.com/TheColliery`) instead of the `.github` repo where the doctrine docs (DESIGN-PRINCIPLES.md et al.) actually live — now `github.com/TheColliery/.github`, matching the already-correct "Series doctrine" link further down the same file. (Credit: the user's CoalBoard nasa-full-mirror audit, 2026-07-09, LOW/INFO.)

## [0.2.2] - 2026-07-09

### Fixed
- **Honesty: the "wallet ≈ solo cost" claim was FALSE in raw tokens on the always-loaded / front-door surfaces** — the SKILL description + body, README table + prose, the conductor hook messages, and the marketplace/plugin descriptions all asserted "tokens BOUNDED ≈ solo", which the shipped benchmark ([`benchmarks/CoalFace/RESULTS.md`](https://github.com/TheColliery/.github/blob/main/benchmarks/CoalFace/RESULTS.md)) directly refutes: fan-out multiplies the fixed ~per-sub baseline by N, so raw tokens run **higher** than solo (~5.3× on a small 6-spot job). The wallet is a **dollar** bound (cheap worker tiers, −15% vs solo-on-an-expensive-main) + a **wall-time** bound, never a token bound. All surfaces reworded to say so; the `token-budget` keyword → `cost-budget`. The CHANGELOG [0.2.0] note + the benchmark already told the truth — this conforms the lagging headline surfaces to them. (Board-2 dogfood finding; the "false claim worse than none" class.)

## [0.2.1] - 2026-07-09

### Changed
- SKILL.md frontmatter description trimmed 1338 -> under 1024 chars (the cross-platform-safe cap; the description is always-loaded every session, so shorter = a per-session token saving). No behavior change.
- `references/contract-template.md`: the journal-line and rejection-line code spans no longer wrap across lines (a wrapped span read as an unclosed XML tag to external linters; renders identically).
- README: siblings line + doctrine paragraph now name CoalWash and CoalLedger; Compatibility gains the claude.ai row (sequential-degrade, link to the packaging guide).

## [0.2.0] - 2026-07-09

**STABLE — graduated from beta on the first real full-pipeline run** (the honest hold since 0.1.0-beta.1: "graduates only when a REAL `/coalface` swarm runs on a REAL flat worksite").

The run: the flock doc-conform sweep — 15 disjoint spots across 5 sibling repos. Full contract exercised end-to-end: scout (spot list + shared-digest + invariants) → deterministic partition (min-unit floor merged one repo's spots into main) → 1 wave, width 4 (slow-start) → 4 workers returning anchor-edit orders as text → QC at collection (caught 4 real issues: a scout anchor drift, 2 template path errors, a MEMORY-vs-code contradiction) → single-writer sequential apply → domain gates green (75/75 + 19/19 + verify PASS) → receipt.

Honest wallet note, from the receipt: on this job the swarm did **not** beat the solo estimate (workers ≈220k tokens vs the scout's ~150-250k solo estimate) — consistent with the shipped benchmark ("the wallet is a $-via-cheap-tier + right-sizing bound, not a token saving"). The graduation evidence is the **discipline working** — QC catches before apply, no real-tree writes by workers, gates green — not a token win.

### Changed
- Version only — the code is identical to 0.2.0-beta.3. README status badge beta → stable.

## [0.2.0-beta.3] - 2026-07-09

Part of the flock doc-conform sweep — CoalFace's own contract orchestrated it (the first real full-pipeline `/coalface` run: scout → partition → 4 workers returning anchor-edit orders → QC → single-writer apply → receipt).

### Changed
- SKILL.md Engine line: "native Agent-tool waves" → "native **subagent** waves" — `Agent` is a Claude-Code tool NAME; cross-agent text names the capability, never a CC tool (tool-name ≠ capability).
- README Configure intro gains the per-project off-switch clause (`coalfaceMode: off`) per the two-level config user-benefit frame.

## [0.2.0-beta.2] - 2026-07-09

Field-driven: a 52-agent `Workflow` run lost 8 workers (2 transient + 6 on a session limit) with no automated recovery layer — the Workflow engine is a separate system from Agent-tool spawning (its own journal, its own resume, no auto-retry).

### Added
- **`references/workflow-engine.md`** — the CF discipline expressed as Workflow-script structure: waves not `parallel(all-N)`; the two null-classes split in-script (scattered nulls = one transient retry pass · a run of ≥3 consecutive = quota death, STOP + return `{done, failedItems}` — never re-ram); always return a continuation-ready receipt; continuation = a fresh small run with `args = failedItems`, NOT `resumeFromRunId` (docs suggest a dead call's `null` is journaled as its result, so a resume likely REPLAYS the failure — verify the run's `journal.jsonl` before trusting it); the CoalHearth outer-seam note. SKILL.md Engine line now points at it.

## [0.2.0-beta.1] - 2026-07-08

**MINOR (beta line)** — the measurement standard-system lands.

### Added
- **`/coalface:stats`** (`commands/stats.md`) — the standardized measurement command (series standard-system #5): swarm receipts this session (spots · workers · waves · effective width incl. AIMD settle), wallet outcome vs the solo baseline (approximate, labeled), discipline events (ad-hoc→contract conversions, QC rejects, width-1 collapses). Honest empty state when no swarm ran.

### Changed
- **Self-update wording aligned to the series gold phrasing** (one-flock conform, the CB v1.6.0 batch's sibling): the conductor nudge and `commands/update.md` now say *web-check the latest tag vs the installed `plugin.json` version … if git/network is unavailable, say so and suggest updating manually later (never assume)* — the `git ls-remote` hard-coupling is gone (git remains a usable means, not an assumed one).
- Relicensed from MIT to Apache-2.0. `LICENSE` is now the Apache License 2.0 (verbatim); a new `NOTICE` carries the attribution; the `plugin.json` `license` field is `Apache-2.0`. No code or behavior change.

## [0.1.0-beta.2] - 2026-07-02

### Fixed

- Conductor config walk stop-at-home is now symlink-correct: both the walked cwd and the home dir are resolved to their physical paths (`fs.realpathSync` with a lexical fallback) before comparison. On macOS `process.cwd()` returns the physical `/private/var/...` path while `os.homedir()` returns the raw `/var/...` symlink, so the lexical `dir === home` never matched, the walk escaped above home, and a `.coalface.json` above home could be read as project config (caught by CI on macOS, both Node lanes). Same realpath-both-sides class as CoalHearth beta.3.

## [0.1.0-beta.1] - 2026-07-02

Initial public beta.

**Honest frame:** CoalFace is a fan-out DISCIPLINE — it enforces the wallet
(the whole swarm fits inside the estimated solo cost), QC at collection,
single-writer apply behind a pre-swarm snapshot, and a per-worker-return
journal on fan-outs that would happen anyway. It does NOT make models smarter
and does NOT guarantee correctness (an in-scope, on-spec, semantically-wrong
return with no covering test can pass QC — the receipt flags those spots).

### Added

- `skills/coalface/SKILL.md` — the resident contract: mandatory SCOUT →
  deterministic PARTITION (interval-intersection merge, min-unit floor) →
  non-blocking heads-up → WAVES (width = floor(platform width × bandwidth%),
  AIMD backoff on 429) → anchor-edit orders as TEXT (propose-not-execute) →
  mechanical QC (scope + spec, one bounded rework) → single-writer sequential
  apply behind a snapshot + domain gate (gate-red = full rollback) → RECEIPT.
  Swarmability taxonomy (flat / chain / global-invariant / holistic /
  side-effects / non-decomposable), solo-baseline wallet with its three
  guards, per-worker-return journal, series composition (CoalBoard wins
  error-not-allowed; CoalTipple tiering optional with the sensitive gate
  inherited; subagent-safety wholesale), depth-2 nested-conductor bound,
  cross-agent platform footer with sequential-pipeline degrade.
- `skills/coalface/references/` — `contract-template.md` (the 8-point worker
  contract incl. the journal + friction lines and the verbatim-upstream rule),
  `taxonomy.md` (per-domain unit/invariant/gate tables + mode detail),
  `receipt.md` (receipt + heads-up formats, plain-language wording).
- `hooks/coalface-conductor.js` — Phoenix-13 SessionStart conductor: injects
  the mode-aware standing directive (`auto`/`on`; `off` = silent) + the kind-1
  self-update schedule (throttled crash-safe stamp; the hook never networks).
  Proto-guarded JSONC config read, global overlaid by nearest project
  `.coalface.json`, walk stops at home, every numeric clamped on read.
- `commands/update.md` — `/coalface:update`, the consent-gated online check.
- Config schema (`scripts/lib/config-schema.mjs`): `coalfaceMode`
  (auto|on|off, default auto) · `bandwidth` (1-100, default 25) ·
  `autoFanoutFloor` (1-50, default 4) · `updateMode` (ask|auto|remind|off,
  default ask) · `updateCheckDays` (1-365, default 14). Commented factory at
  `platform-configs/.coalface.json`.
- Gates: `scripts/build-plugin.mjs` (clean `plugin/` dist, tests excluded),
  `scripts/verify.mjs` (files · manifests · semver incl. pre-release ·
  marketplace → ./plugin · factory-vs-schema · dist sync both directions ·
  version pins · hooks wiring), `scripts/test.mjs` (explicit list; 10 hermetic
  conductor cases + schema + jsonc units).
- `.github/` — 4 SHA-pinned workflows (ci = verify → test, no build step),
  dependabot, issue templates with a `version-pin:` marker.
