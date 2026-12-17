# Admission control — the MACHINE bound, by a live reading

> Loaded on-demand from WAVES (step 4, P29). Two bounds and one estimate compose, each answering a different question: the WALLET estimates **dollars**, about solo only on cheaper worker tiers, never a guarantee (§ Wallet) · `bandwidth` bounds **speed** (AIMD, agent-process width) · this bound asks **the machine**: is there room right now for the next apply-time DOMAIN-GATE run (main's own step-7 build/test, or a depth-1 nested conductor's own for its scope) or the next wave of heavy local work? It is separate from worker-wave width, which is `max(1, floor(platform width × bandwidth%))` alone (never above the platform width).

## Why a machine bound

10 lanes flew without a single file collision — the partition/QC/single-writer discipline held — and 13 live node runtimes drove the host to 82% CPU. Nothing before this bounded the MACHINE: the wallet answers "can we afford this in dollars", `bandwidth` answers "how many agent processes may the platform hold open", and neither one asks whether the box running the local gate steps has the room to do it.

## The reading

`node "<skill dir>/scripts/admission.mjs" [--running <n>] [--json]`, which reads the thresholds from the config and runs `machine-reading.mjs` with them, run by the agent before each domain-gate run and before each wave of heavy local work. Run it from the folder the session started in. Outside your home folder it reads the config of one folder: the folder it runs in (or the one `CLAUDE_PROJECT_DIR` names, when it runs inside that), or, when that has no `.git`, the nearest folder above that belongs to the user and holds a `.git` that does too (never on Windows). When the nearest folder that holds a config, from the folder it runs in upward, is not the one it reads, a `NOT READ:` line on stderr names it. The engine accepts only those flags (`-h`/`--help` prints its usage): any other argument, a repeated flag, an `=` form or a `--running` outside 0-1000000 is refused with its usage line and exit 64, before any reading. `--cpu-max` and `--mem-min` are refused with a one-line message: the thresholds come from the config. Each call is one fresh reading and keeps no state. Exit 0 = BREATHE (start), 1 = WAIT (hold, read again later), 64 = usage error, 2 = could not read.

- **CPU:** busy % from a delta of `os.cpus()` times over a short sample, judged over the k busiest logical CPUs of the WHOLE machine, where k = `os.availableParallelism()` when that is below the CPU count (a process confined by an affinity mask or a cpuset). `os.cpus()` cannot name the CPUs this process may use, so a confined process on a busy host also reads other tenants' load: it errs toward WAIT and never sticks, because `--running 0` is always admitted. On an unconfined box k is every CPU, so the reading is the whole-machine mean. Whether a cgroup v1 CPU quota with no affinity mask lowers `os.availableParallelism()` is not measured; if it does, the same over-read toward WAIT applies (the cgroup quota path reads v2 `cpu.max` only). Every logical CPU counts the same: a hybrid box (performance and efficiency cores) is not weighted by core class; that limit is not built yet and waits for a hybrid-box measurement. Where Linux cgroup v2 holds a quota (`cpu.max`), busy % of that quota from `cpu.stat` usage over the same sample. The output names its source: `cgroup`, `host` or `unmeasured`.
- **Memory:** free % from `process.availableMemory()` (it sees a container limit) over `process.constrainedMemory()` when that is a real limit, else `os.totalmem()`. A `constrainedMemory` of 0, at or above 2**63 (libuv returns UINT64_MAX for a cgroup with no limit) or above `os.totalmem()` is NO limit. Where `process.availableMemory` is absent (Node before 22.0.0) the axis is unmeasured; `os.freemem()` is never the fallback, because on macOS it counts free pages only. A throw from `process.availableMemory()` or `process.constrainedMemory()` ends the whole reading at exit 2, losing the CPU axis too.
- **GPU:** not read (no portable API); printed `N/A`.
- **Unmeasured never blocks.** An axis the machine cannot report (an empty CPU list, a container that hides its limit) reads as unmeasured and never holds a run on its own. Where `node` itself cannot run, the whole reading is unmeasured: run one unit at a time and never wait for it. When every axis reads unmeasured, only `--running 0` is admitted and a second unit WAITs (reason `every axis unmeasured`); with one axis measured the rule is unchanged.
- **At least one unit always runs.** `--running 0` admits the first unit regardless of the reading, so a queue never sticks. Pass the number of units you already hold for the second and later.
- **A WAIT line names its reasons** and the thresholds it crossed, e.g. `WAIT ... held: cpu 92% at or above 80%; mem free 5% below 10%`; a BREATHE line is unchanged.
- **WAIT queues, never denies.** A held run completes in full once the box breathes (P29, the same shape as P19's transient backoff).
- **The platform's own cap stays.** A Workflow's own process cap is the vendor's and is not ours to lift.

## The thresholds are OURS

`admitCpuBusyMaxPct` (WAIT at or above this busy percent, 1-100, default 80) and `admitMemFreeMinPct` (WAIT below this free percent, 0-99, default 10) are this room's own defaults, not a measurement of any machine: lower the first on a shared or slow box, raise the second on a box that swaps early. **A project config may only make admission STRICTER:** the engine (`skills/coalface/scripts/admission.mjs`) takes the lower CPU maximum and the higher memory minimum of the global value (the schema default when there is no global) and the project value. A cloned repo's file is not the machine's owner, and these two keys are the only bound between it and the user's machine. The engine reads both keys from the config itself and keeps only an in-range integer: any other value is ignored and the default stands, and no config value reaches a command line (the agent runs the engine with no threshold argument). The engine reads the project file only at the literal location the hook pins (a link at the config, or at a folder above it, is not read). It cannot tell which agent runs it, so it checks `.claude`, `.agents`, `.gemini` in that fixed order: on Antigravity, a project with both a `.claude` and an `.agents` config reads `.claude`'s, where the hook reads `.agents`'. `configure.mjs` validates at write (`validateValue` in `scripts/lib/config-schema.mjs`); a hand-edited file is validated only by the engine, which ignores what it cannot use. `maxLocalWorkers` stays plain project-wins: under the same reading a higher value only adds concurrency; 0 = no count, the reading decides; a positive number is the user's own ceiling on concurrent domain-gate runs, honoured as given.

## Exit codes, and what the agent does

- 0 BREATHE: start. 1 WAIT: hold, read again later.
- 2 (could not read the machine): treat as unmeasured, run one unit at a time, never block.
- 64 (a bad flag passed to the engine): fix the call; meanwhile one unit at a time. A bad threshold in the config never exits 64: the engine ignores it and the default stands.

## Retired: the cores formula

An earlier cap, retired in v0.5.0: `cap = max(1, min(16, floor((cores - 2) / 2)))`. Its `RESERVE = 2` was Claude Code's own constant, a vendor's, and its `WORKER_CORE_WEIGHT = 2` was one reading on one box; a tool built for every machine reads the machine instead.

## Watched, not built

A depth-1 nested conductor that runs its own apply gate is a second reader of the same machine, and two readers can both see BREATHE and both start. That race is WATCHED, not built; the reading is a courtesy to the box, not a lock.

## Composition with the Workflow engine

A Workflow script cannot import anything and its workers never run a build. Inside the script, worker waves size to `bandwidth` only (`references/workflow-engine.md` rule 1). The reading gates the conductor's own apply-time gate runs, which main takes OUTSIDE the script, after collection.
