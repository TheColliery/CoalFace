# Worked example: one fan-out, scout to receipt

An invented job, traced step by step. Every step names the `SKILL.md` section it follows (`## The flow`, steps 1 to 8, unless noted). The numbers are an example; the job is not a real run.

## The job

Rename the helper `fmt` to `formatTime` where it is called in six files. In each file it is imported once and called several times. No other file is touched.

## 1 · SCOUT (`## The flow`, step 1)

A scout sub surveys the worksite and returns:
- **SPOT LIST:** six spots, one per file, each the whole set of that file's edits.
- **DEPENDENCY GRAPH:** none. No spot reads another spot's output.
- **INVARIANTS:** `fmt` is no longer called anywhere; `formatTime` is exported from the same module.
- **DOMAIN GATE:** the project's build and test command.
- **SWARM-MODE:** fan out.
- **SHARED-DIGEST:** the module's export line and the call sites of the six files, read once and shipped in every contract (P4).

## 2 · PARTITION (step 2)

The interval check finds no overlaps. Each spot is a whole file's set of edits, large enough to clear the min-unit floor, so no spot merges: six spots are six units, at or above `autoFanoutFloor` (4), so the job rides the contract.

## 3 · HEADS-UP (step 3)

Not shown. The job is no bigger than the prompt implies, so the heads-up line does not fire.

## 4 · WAVES (step 4)

Width is `max(1, floor(platform width × bandwidth%))`. With a platform width of 4 and `bandwidth` at 50, width is 2. Two units fit in one wave, so six units run in three waves.

## 5 · RETURN = ORDERS AS TEXT (step 5)

Each worker returns anchor-edits for its one file, not file writes. One unit's orders:

```text
import { fmt } from './time';   ->  import { formatTime } from './time';
fmt(start)                      ->  formatTime(start)
```

Nothing is written to the tree by a worker.

## 6 · QC AT COLLECTION (step 6)

Per return, two checks before any apply:
- **(a) SCOPE:** every anchor sits inside its assigned file. No foreign file appears.
- **(b) SPEC:** each order's old side names `fmt` and its new side names `formatTime`, inside its assigned file. The check reads the orders, not the tree: a correct order carries `fmt(` in its old side, so "no `fmt(` left" cannot be checked here.

All six units pass. Nothing is quarantined.

## 7 · APPLY, single writer (step 7)

The conductor is the single writer. It takes a pre-swarm snapshot first, then applies the accepted orders one at a time, in topological order. Before the domain gate it runs `node "<skill dir>/scripts/admission.mjs" --running 0` (step 4); with no unit held, the reading admits the first run. Then it greps the applied tree for `fmt(`: the invariant "no `fmt(` left" is checked here, on the applied tree, before the gate. A hit is a red gate, and the snapshot rolls back. The grep finds no hit, and build and test are green, so the swarm is kept.

## 8 · RECEIPT (step 8, `references/receipt.md`)

The receipt copies the shape of `references/receipt.md`. Values below are the example's own:

```text
[CoalFace] RECEIPT
Task        : rename fmt to formatTime in six call sites
Spots       : 6 found -> 6 units (merged 0 overlaps, 0 tiny)
Workers     : 6 spawned · 6 ok · 0 reworked once · 0 quarantined
```

The remaining fields follow `references/receipt.md`.
