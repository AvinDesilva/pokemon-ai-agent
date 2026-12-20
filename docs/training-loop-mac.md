# Plan: running the engine's training loop on a Mac

Status: plan (2026-12-18, `main` at engine 35). The training stages themselves are in
[docs/solver-aws.md](solver-aws.md); this file says how to run them on the training Mac without getting in the way
of anyone using it. The brief for the agent that oversees this work is [training-loop-brief.md](training-loop-brief.md).

## What "training" means here
The learned solver in `docs/solver-aws.md`, trained on the Mac (an Apple M3 Pro, 18 GB):

| Stage | Trains on | Needs | Compute |
| --- | --- | --- | --- |
| 1. Value net | Real games: the fullbench bundle plus library exports | Nothing new | Seconds (numpy) |
| 2. Behaviour cloning + value | Real games replayed in the simulator | A simulator worker the Python side can drive | Hours (PyTorch on the GPU through MPS) |
| 3. League self-play | Simulator games | Stage 2's nets, MCTS, `league.py` | Many hours (Node workers on the CPU cores) |

Nothing here changes a label. The hand-tuned engine stays the judge until a learned model beats it on the gold set.

## Data
- **fullbench:** 737 real TCG Live games (docs/fullbench-dataset.md). `prepared/bundle.json` is a Battle Review export.
  It lives in the project files, not in the repo. Since engine 16 (#46) only 14 of its 992 turns are left Unrated on the
  test games, so nearly every turn is usable.
- **Library exports:** Battle logs → Export from the app.
- **The simulator:** `src/sim/`, seven decks, about 150,000 decisions a second on one core (docs/simulator.md).
- No games are collected by automating TCG Live. Its terms forbid it, and fullbench plus the simulator replace it.

## When it runs: weekdays 09:00 to 15:00
The Mac's owner has a day job, so it trains while they're away and never while they work on it.

- **Start:** a launchd job at 09:00, Monday to Friday. It runs the job under `caffeinate`, with `ProcessType`
  Background, from its own git worktree at a pinned commit (never the dev checkout).
- **Stop at a breakpoint:** a run stops cleanly when any of these happens:
  - it is 15:00;
  - the keyboard or mouse was used in the last 5 minutes (`ioreg` HIDIdleTime, checked every minute);
  - the file `~/solver-runs/STOP` exists (to keep the Mac free for a day);
  - the Mac is on battery.
- **What "cleanly" means:** finish the current self-play game or training step, write a checkpoint, then exit. A
  run also checkpoints every 15 minutes, so a crash or sleep loses at most that.
- **Resume:** the next weekday's run starts from the newest checkpoint. A run is a series of windows, not one
  sitting.
- **Power:** the Mac stays plugged in and awake at home on weekdays (lid open or on a stand, set never to sleep on
  power). `pmset repeat wakeorpoweron MTWRF 08:55:00` wakes it if it slept.
- **Report:** each window ends by writing `~/solver-runs/<run>/report.md`: what ran, the checkpoint, the held-out
  numbers, and why it stopped. Nothing pops up during the day; one notification only if a run failed.

## Files outside the repo
`~/solver-runs/` holds `datasets/`, `checkpoints/`, `replays/`, `logs/` and one folder per run. Raw fullbench logs and
library exports never go in the repo. Each run records the commit, `ENGINE_VERSION` and the dataset's fingerprint.

## Engine versions
The value net learns from the engine's own features (`src/solver/encode.ts`), and `fit_value.py` refuses rows from
different feature schemas. When an engine PR merges, rebuild the datasets before the
next fit. Stages 2 and 3 depend on the simulator rather than the review engine, but record the version anyway.

## Stage 2 gate: does stage 2 beat stage 1?
Owner's design decisions from 2026-12-19. None of this is in code yet.

- **One held-out list.** The value net and the win chart are scored on the same games: an ids file, `heldout.json`,
  written by a new list-only script, `heldout.ts`, and passed to both. A routine checks it against the engine version
  and the set of readable games. The list is rebuilt when an engine PR merges. `heldout.ts` takes a `maxGames`
  option and has no 2,000-game cap; the app keeps `WINFIT.maxGames` at 2,000.
- **The hash rule.** Every number carries the hash of the list it was measured on, and numbers from different lists
  are never compared. If the hash or the game subset doesn't match, the gate refuses and queues a job to re-run the
  baseline on the current list.
- **Whole games only.** Stage 2 is scored on held-out games the simulator replays fully (no divergence in
  `CheckResult`), not on single positions. Only about 6 such games replayed as of 2026-12-19. To get more, add
  simulator decks to a replay-only registry kept apart from `DECKS`, so the bots' meta model (`SIM_META_LISTS`)
  doesn't change.
- **The rule (Q10): a paired 95% interval, checked once.** Score stage 1 and stage 2 on the same list and take the
  per-game log loss gain (stage 1 minus stage 2). Stage 2 passes only if the 95% interval of the mean gain lies
  above 0. The check runs once per list, with no peeking or stopping early, and nothing carries over to the next
  list. With fewer than 30 games on the list, the gate reports "not enough games" rather than a fail.
- **How it is built (owner's decisions, 2026-12-20).** The list is the val split alone; stage 2 tunes on a slice of
  train games. The list hash covers the engine version, the sorted ids and the sorted ids of the games that replay
  fully, so a crawl re-cut or a change in which games replay gives a new list, and a deck that replays nothing new
  does not. One verdict per hash, and the record notes how many games were on the last checked list. Both models
  score exactly stage 1's rows for each game (the turns `scripts/solver-dataset.ts` keeps), and the gate refuses if
  the turns or the simulator commit differ. The gate script waits for the daytime runner, which reruns a stale
  stage 1 baseline from a queue file. Approving the runner's pinned commit is the owner's standing go-ahead for
  those stage 1 baseline refits only; stage 2 and stage 3 runs still need a go-ahead each time. Open: whether a list
  that overlaps the last checked one needs a minimum share of new games.
- **Why not the others.** Fixed minimums like `WINFIT.gate` don't account for noise. A sequential check with preset
  bounds needs a running record, but the hash rule restarts that record at every list rebuild.
- **What to expect.** On a train-window proxy (engine 36, 243 held-out games, 2026-12-09 to 12-13), per-game gains
  over stage 1 had a standard deviation of about 0.11 nats, and the best alternative led stage 1 by about 0.02. A lead
  that size needs about 120 whole games to clear the interval, so stage 2 can't pass until the replay-only decks grow
  the list. The proxy doesn't cover stage 2's fuller encoding or simulator data, so the real lead may be larger.

## Order
1. **Stage 1 now.** No new code, no window needed: build the dataset from the fullbench bundle and a library export,
   fit it, and compare it with the win chart (`winfit.ts`) on the same held-out games.
2. **The daytime runner:** the launchd job, the stop rules and the checkpoint contract above, tried on a dummy job.
3. **The simulator worker:** a Node process speaking JSON lines that implements `solver/train/env.py`, plus the
   Python adapter. Measure games per hour.
4. **Stage 2,** in the windows.
5. **Stage 3,** in the windows. Only if a week of windows stops being enough games, consider the optional AWS
   Batch queues; that's the owner's decision.

## PRs that touch this
- **#72 (deck comparison in the simulator):** adds cards and the trust check. Useful for stages 2 and 3, not needed
  for stage 1.
- **#84 (engine 35):** merged 2026-12-18. Build stage 1's first dataset on engine 35.
