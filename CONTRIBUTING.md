# Contributing to CoalFace

CoalFace is the fan-out discipline of the [TheColliery](https://github.com/TheColliery) series. We welcome issues, bug reports, and pull requests.

---

## 🤝 Proposing a Change

1. **Open an issue first** describing the problem, gap, or proposed feature (especially for changes to `skills/coalface/SKILL.md`—the swarm contract).
2. Make your change and keep the verification gates green.
3. For contract or conductor changes, **dogfood a real swarm** (a flat, many-spot worksite shows the discipline best) and document the behavior—including the receipt—in your PR.

---

## 💻 Developing & Testing

CoalFace is **zero-dependency** (Node.js built-ins only). No `npm install` and no `package.json`—the gates run directly:

```bash
node scripts/build-plugin.mjs   # regenerate plugin/ from source
node scripts/verify.mjs         # gate: files · manifest/marketplace · description-length caps ·
                                 #   factory config vs schema · lib imports · dist-sync (both
                                 #   directions) · version pins · config-key drift (CWK-060) ·
                                 #   pointer drift (CWK-079)
node scripts/test.mjs           # zero-dependency test suite (node --test, explicit file list)
```

CI runs the same two gates (`verify` → `test`) on Linux/Windows/macOS—deliberately **without** a build step, so a stale committed `plugin/` fails loud instead of being silently rebuilt. CI also runs a `skill-pin` check, part of the required `all-green` result, that fails when the SkillEvaluator image digest is not the one released with the pinned workflow version; Dependabot does not move that pin, since `.github/dependabot.yml` ignores that dependency (a named divergence in the file), so the pin is moved only by the mover below. Move it with `node scripts/skill-evaluator-pin.mjs --move vX.Y.Z` once an upstream release has left the Dependabot cooldown (`default-days` in `.github/dependabot.yml`). The mover reads that release over public HTTPS and rewrites, in `.github/workflows/skill-checks.yml`, the `uses:` commit (the release tag's commit, with its `# vX.Y.Z` comment) and the `image:` digest together, from the release's own bundle. It writes nothing unless every check passes; on a refusal it prints one `FAIL skill-evaluator move:` line per reason and exits 1. The reasons: the release, its bundle, its `release.json` or the tag commit cannot be read; `release.json` is malformed, or the bundle is not its pair; the release is a draft or a prerelease, or its flags are not readable as false; the release's `published_at` is not a date; the release is inside the cooldown, or the cooldown cannot be read (the cooldown is the `default-days` of the github-actions entry in `dependabot.yml`, read as `../dependabot.yml` relative to the workflow file's own folder: for the default workflow, `.github/dependabot.yml`); `evaluate-skills.yml` differs at the tag commit and at `workflow_ref`, or cannot be read at either; the caller has no `uses:` or `image:` line, or more than one; the planned file would not pass the bare check; the workflow file cannot be read (`cannot read <file>`); the file cannot be written (`cannot write <file> (<code>); the file is unchanged`). A version that is not X.Y.Z is a usage error, not a refusal: the mover exits 64 and prints one line to stderr naming the version it was given, with no FAIL line. A cooldown refusal means waiting for the release to age, never editing the pin by hand. Commit the result on a branch and open a pull request, never a push to `main`; read the `skill-checks` run on that pull request before merging. The bare check, `node scripts/skill-evaluator-pin.mjs` with no `--move`, reads public upstream files over the network and changes nothing. A separate `front-door-links` workflow fetches every outward link of the front-door docs (README, SECURITY, CONTRIBUTING and the like) when one of them changes and weekly; run it locally with `node scripts/front-door-links.mjs README.md SECURITY.md`. An advisory `skill-checks` workflow (NVIDIA SkillEvaluator Tier 1) runs on pull requests (or by hand), not on a push to `main`: a named divergence whose reason is in the workflow file; it is advisory, not a required check.

The pin also moves on a schedule. `.github/workflows/skill-evaluator-pin-mover.yml` runs on Thursdays at 04:30 UTC, and by hand on `main`: its plan job names the newest final release of the same MAJOR that is past the Dependabot cooldown, and a newer MAJOR waits for a person. Its open job checks the Actions secret `PIN_MOVER_TOKEN` before anything else and fails naming it while it is absent; otherwise it opens a pull request with that pin. The evaluate and decide jobs check both pins and print whether the pull request meets the merge conditions. The merge job would squash-merge with the workflow's own `GITHUB_TOKEN`, which holds contents write on that job alone, but its step is switched off (`if: false`), so a person merges. `node scripts/skill-evaluator-pin.mjs --plan-latest` prints the same plan and writes nothing.

### Development Rules

* **Rebuild the dist after a source change:** edit `skills/`, `hooks/`, `commands/`, or the manifest, then `node scripts/build-plugin.mjs` to re-sync `plugin/` (verify fails on a stale dist).
* **`scripts/lib/config-schema.mjs` is the single source of truth** for every `.coalface.json` key—`verify.mjs` validates the factory config against it, and the README key table mirrors it (update both together).
* **Keep the conductor Phoenix-pure:** zero dependencies, fail-silent (wrap in try/catch, never a non-zero exit, no `process.exit()`), no network, no child processes, silent except the sanctioned SessionStart channel.
* **Add tests:** every lib change gets a unit test; every conductor-behavior change gets a **hermetic spawn test** (spawn the real hook, sandbox TEMP + HOME). Register new test files in `scripts/test.mjs`—the runner fails loud on a listed-but-missing file AND on an on-disk orphan it doesn't list.
* **The house secret scan runs first on every commit and push** (`scripts/secret-gate.mjs`, called by `.githooks/pre-commit` and `pre-push` before the `verify` → `test` pair). `pre-commit` scans the staged tree; `pre-push` also scans the added lines of every pushed commit plus every pushed commit and annotated-tag message. It fails the hook when a scan cannot run, and a hit never prints its value. A known public value is acknowledged by its fingerprint in `secret-scan.acks`, which must travel in the same push. The scanner (`scripts/lib/secret-scan.mjs`), the gate (`scripts/secret-gate.mjs`) and their eight test files (`scripts/secret-scan*.test.mjs`, `scripts/secret-gate*.test.mjs`) are byte-identical copies of the org canon; both hooks come from it too: change them all in `TheColliery/.github`, never here. CI does not run the gate itself, only the hooks do.
* **Language & tone:** shipped source and docs stay in English.

---

## 🖥️ Supported Platforms

CoalFace is **cross-agent**—the contract runs on any platform with concurrent subagents (workers spawn via the platform's NATIVE subagent tool; no API, no keys). **Claude Code** is the validated platform and adds the conductor hook (the standing `auto`-mode directive) plus optional [CoalTipple](https://github.com/TheColliery/CoalTipple) worker tiering—a cost bonus, never a gate. Every other concurrent-subagent platform **works with** CoalFace (swarm unrun there by us): the contract degrades conservatively (unknown width → the conservative default; no fan-out at all → a sequential pipeline under the same discipline—never broken). If you run a platform we haven't verified, open an issue—verification follows access.

---

## 🗂️ Project Layout

| Path | Purpose |
|---|---|
| `skills/coalface/SKILL.md` | The resident fan-out contract (scout → partition → waves → QC → single-writer apply → receipt). |
| `skills/coalface/references/` | On-demand depth: `contract-template.md` (the 8-point worker contract) · `taxonomy.md` (per-domain units/invariants/gates) · `receipt.md` (receipt + heads-up formats) · `admission-control.md` (the MACHINE bound derivation) · `workflow-engine.md` (Workflow-tool wave/AIMD notes). |
| `hooks/coalface-conductor.js` · `hooks/ag-conductor.js` · `hooks/hooks.json` | Phoenix-pure SessionStart conductor (Claude Code), the Antigravity PreInvocation adapter, + the wiring both share. `hooks/project-root.cjs` (a byte-for-byte copy of CoalHearth's `lib/project-root.js`, never edited here) and `hooks/project-walk.cjs`; `skills/coalface/scripts/` holds the same two. |
| `commands/` | `update.md` (the `/coalface:update` self-update procedure—agent-side, the hook only schedules) · `stats.md` (the `/coalface:stats` measurement command, one of the flock's 5 Standard Systems). |
| `scripts/` | The three gates are listed under **Developing & Testing** above; `configure.mjs` is the settings CLI (`--help` for its own reference). `lib/` holds the shared core logic each of those consumes—most modules have a `.test.mjs` beside them (`ls scripts/lib/` for the current set); a few are tested from `scripts/` (`machine-reading`, `front-door-links`). |
| `plugin/` | Generated Claude Code plugin distribution—never hand-edit. |
| `platform-configs/.coalface.json` | Commented factory default configuration. |

---

## 🚀 Releasing (Maintainers)

Bump version in `.claude-plugin/plugin.json` ➡️ finalize the `CHANGELOG.md` entry (a one-line summary before its first `### ` section, then Keep-a-Changelog sections; a line that names a file the release deleted cites it with the tag it last lived in, `vX.Y.Z:path` (a real tag and a path that existed at that tag; the gate checks it with git, and prints a named SKIP in a clone without that tag), because a bare path to a deleted file fails the pointer gate in the top entry) ➡️ ensure `verify.mjs` and `test.mjs` pass ➡️ commit ➡️ create a signed git tag (`vX.Y.Z`) ➡️ push `--follow-tags`. The tag-push workflow is the sole GitHub Release creator from here—it derives the title and body from that CHANGELOG entry (stable tags only; a beta tag stays history-only, the one launch-form pre-release Release is posted by a `workflow_dispatch` with `launch_form=true` per the org's [RELEASE-PATTERN](https://github.com/TheColliery/.github/blob/main/RELEASE-PATTERN.md)). A maintainer's own job ends at the push: read the workflow run, then GET the Release it made and re-read the title/body against the entry.

---

## 📄 License & Conduct

Contributions are licensed under the [Apache License 2.0](LICENSE). Please assume good faith and be respectful. Report security issues per [SECURITY.md](SECURITY.md).
