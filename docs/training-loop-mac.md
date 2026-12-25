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
  Background, from its own git worktree (never the dev checkout). The worktree may move to a newer commit, for
  example after an engine merge; what the owner approves is the runner hash (Stage 2 gate, "Standing go-ahead").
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
library exports never go in the repo. Each run records the commit, the runner hash, `ENGINE_VERSION` and the dataset's
fingerprint.

## Engine versions
The value net learns from the engine's own features (`src/solver/encode.ts`), and `fit_value.py` refuses rows from
different feature schemas. When an engine PR merges, rebuild the datasets before the
next fit. Stages 2 and 3 depend on the simulator rather than the review engine, but record the version anyway.

## Stage 2 gate: does stage 2 beat stage 1?
The owner's (Avin's) design decisions, made 2026-12-19 and 2026-12-20. Tags such as P1-Q4 point at the questions
in handoff Packet 1 (2026-12-19); "Changes" at the end of this section lists what moved since that packet. As of
2026-12-24, the held-out list and its hash are in code (`scripts/heldout.ts`, `docs/solver-aws.md`); the gate script
and the daytime runner aren't.

- **One held-out list (P1-Q1 to Q3, Q6).** The value net and the win chart are scored on the same games: an ids
  file, `heldout.json`, written by a new list-only script, `heldout.ts`, and passed to both. The list is the val
  split alone; stage 2 tunes and stops early on a slice of train games, never on the list. A routine checks the
  list against the engine version and the set of readable games. `heldout.ts` takes a `maxGames` option and has no
  2,000-game cap; the app keeps `WINFIT.maxGames` at 2,000.
- **The hash rule (P1-Q4).** Every number carries the hash of the list it was measured on, and numbers from
  different lists are never compared. The hash covers the engine version, the sorted ids, and each scored game's id
  with its number of clean stage 1 turns (see P1-Q9; before 2026-12-21, the sorted ids of the games that replay
  fully). The turn counts pin what was measured: a simulator fix that moves a game's first divergence changes which
  turns are scored, so it changes the hash and queues a fresh baseline. The replay deck registry digest and the
  simulator commit are recorded beside it but not hashed, so a deck or simulator change that leaves every game's
  scored turns the same leaves the hash alone.
- **When the list is rebuilt (P1-Q3).** When an engine PR merges, when a crawl re-cut moves the val dates, or when a
  deck or simulator change alters which games or turns are scored. Each gives a new hash.
- **Clean prefixes, stage 1's turns, per game (P1-Q9).** Stage 2 is scored on each held-out game's turns before
  its first divergence in the simulator (`checkGame` in `src/sim/replayCheck.ts`), so a game no longer has to
  replay fully. Within those turns, both models score exactly stage 1's rows: the turns `scripts/solver-dataset.ts`
  keeps, with `--conceded`, so conceded games count, and stage 1 is fit with `--conceded` too. Each game counts once,
  as the mean gain over its clean turns, because its turns share one outcome. **A scored game** has at least one
  stage 1 row (with `--conceded`) whose turn ends before the game's first divergence; the turn the divergence
  happens in doesn't count. Every other bullet here means this by "scored game". The record also gives clean turns
  per game and the gain by turn bucket (early turns crowd the sample); the verdict stays on the whole set.
  Beside the verdict, the record also gives the paired gain and its interval on the scored games that replay fully,
  for information only: it is not part of the verdict. It uses the same per-game gains as the verdict, restricted to
  those games, and gives their number `n`. No floor applies to it, since it never feeds the verdict.
- **Deck coverage (P1-Q7, Q8).** The limit is decks, not divergence: as of 2026-12-21 only 32 of val's 314 games
  have both decks in the simulator; 13 of them replay fully and 31 are scored games (counting conceded games). With
  the replay-only decks of PR 106, as of 2026-12-25 (engine 41) 270 have both decks, 196 are scored games with 359 clean
  turns, and 21 replay fully, so "What to expect" below is out of date on games per cut. Add
  simulator decks to a replay-only registry kept apart from `DECKS`, so the bots' meta model
  (`SIM_META_LISTS`) doesn't change, starting with val's most-missed uploader decks: Ogerpon Meganium Hydrapple,
  Mega Venusaur and Slowking (about 55 val games with both sides covered).
- **The rule (P1-Q10): a paired 95% interval, one verdict per val cut.** Score stage 1 and stage 2 on the same
  list and take the per-game log loss gain (stage 1 minus stage 2). Stage 2 passes only if the 95% interval of the
  mean gain lies above 0. No peeking or stopping early, and nothing carries over to the next cut.
  - **One verdict per val cut,** pass or fail. A pass promotes stage 2 with no re-check on that cut; a fail waits
    for the next cut. Only one stage 2 checkpoint is checked per cut, since picking the best of several on the list
    is the same peeking.
  - **What counts as a new cut:** a crawl re-cut after which at least half of this list's scored games have ids that
    were in no earlier judged list's val split (scored or not), so the comparison set is all earlier judged lists
    combined, not each in turn. Only new game ids count. An engine merge, or a deck that makes more of the same val
    games scorable, gives a new hash but not a new cut. The gate record notes this new share, for the next check.
  - **Void:** a verdict found wrong because of a bug can be voided by the owner only, and is recorded as voided.
  - With fewer than 30 scored games, the gate stops before it scores stage 2 at all and reports "not enough
    games". That is not a verdict, so the cut can still get one if a later deck lifts it past 30, and stage 2 isn't
    promoted.
- **Refusals and baselines (P1-Q5).** The gate refuses if the hashes, the game subset, the per-game turns or the
  simulator commits of the two scores differ. On a stale baseline it writes a queue file, and the daytime runner
  refits stage 1 on the current list in its next window. The gate script waits until the runner exists.
- **Standing go-ahead (P1-Q4, Q5).** The owner's approval of the runner hash is a go-ahead for queued stage 1
  baseline refits only, until that hash changes. The runner hash covers what decides what runs on the Mac and when,
  not which features a refit learns:
  - **Files:** the runner itself, `solver/train/` (with its `requirements.txt`), `scripts/solver-dataset.ts`,
    `scripts/heldout.ts` (it builds the held-out list) and `package-lock.json`. The listed paths only, not what they
    import: `src/` (the engine, `src/solver/encode.ts`, `src/solver/heldout.ts`, `src/library.ts`) is left out on
    purpose, so a refit follows engine and feature changes. A dependency bump changes the hash and ends the go-ahead.
  - **Computed as** SHA-256 over the listed files sorted by path, each as its path and its contents, so either
    side can recompute it from a commit and check a report.
  - **The approved value** lives in a file in `~/solver-runs/` that only the owner writes, never the runner or a
    session. The runner writes its current hash into each report and refits nothing when it differs.
  - **What the runner accepts from the queue:** stage 1 baseline refit entries only. The gate script that writes the
    queue isn't hashed, so the runner refuses any other job kind or path.

  An engine merge that moves the runner's worktree to a newer commit keeps the go-ahead while those files are
  unchanged, and the refit runs on the new engine's list. Stage 2 and stage 3 runs still need a go-ahead each time.
  `CLAUDE.md` (Safety) carries the same exception.
- **Why not the others.** Fixed minimums like `WINFIT.gate` don't account for noise. A sequential check with preset
  bounds needs a running record, but the hash rule restarts that record at every list rebuild.
- **What to expect.** On a train-window proxy (engine 36, 243 held-out games, 2026-12-09 to 12-13), per-game gains
  over stage 1 had a standard deviation of about 0.11 nats, and the best alternative led stage 1 by about 0.02. A lead
  that size needs about 120 games to clear the interval. With one verdict per cut and about 30 to 60 scorable games a
  cut, the 95% half-width is about 0.03 to 0.04, so stage 2 needs a lead about twice the proxy's to pass on one cut.
  The proxy doesn't cover stage 2's fuller encoding or simulator data, so the real lead may be larger. If it isn't,
  a pre-registered rule that pools disjoint cuts is the next question for the owner (not decided).

Changes since Packet 1 (2026-12-19):

- 2026-12-19, P1-Q10: decided, the paired 95% interval with a 30-game floor (PR 95).
- 2026-12-20, P1-Q2/Q3: the list source is the val split; rebuilt also on a crawl re-cut or a change in which games
  replay fully. Was: rebuilt when an engine PR merges, source not set.
- 2026-12-20, P1-Q4: the hash is defined (engine version, ids, full-replay ids). Was: "the list's hash", undefined.
  This answers Packet 1's open question on comparing replayed games across rebuilds: they aren't compared.
- 2026-12-20, P1-Q5: the daytime runner reruns stale baselines under a standing go-ahead. Was: the gate queues a job.
- 2026-12-20, P1-Q9: within whole games, exactly stage 1's turns are scored.
- 2026-12-20, P1-Q10: one verdict per list hash; the record notes the overlap share.
- 2026-12-21, P1-Q4/Q5: the standing go-ahead is tied to the runner hash (the runner, `solver/train/`,
  `scripts/solver-dataset.ts`, `package-lock.json`; stored by the owner; queue limited to stage 1 refits). Was: tied
  to the runner's pinned repo commit, so moving the pin after an engine merge ended it (Itchy's post-merge review of
  PR 97, ops issue 4).
- 2026-12-21, P1-Q3/Q4 (follows Q9): the hash and the rebuild trigger use the scored games. Was: the games that
  replay fully. Also P1-Q7/Q8: replay-only decks start with Ogerpon Meganium Hydrapple, Mega Venusaur and Slowking.
- 2026-12-21, P1-Q10: one verdict per val cut; a new cut needs at least half new scored games against every judged
  list; one checkpoint per cut; owner-only voids. Was: one verdict per list hash, with the overlap share left open,
  so each engine merge allowed a fresh check on nearly the same games (Itchy's review of PR 97, ops issue 4).
- 2026-12-21, P1-Q9 (and Q2's floor): each game's clean prefix before its first divergence is scored, per game,
  with conceded games counted in both stage 1's fit and the gate. Was: only games that replay fully, without
  conceded games, which left about 8 of val's 314 games against the 30-game floor.
- 2026-12-23, P1-Q4 (Avin, Itchy's late review of PR 105, ops issue 36): the hash also covers each scored game's
  number of clean stage 1 turns, and the rebuild trigger says "games or turns". Was: ids only, so a simulator fix
  that moved a divergence left the hash unchanged.
- 2026-12-23, P1-Q9/Q10 wording (Itchy's late review of PR 105, ops issue 36; no decision changed): "scored game"
  defined once; "at least half new" is against the union of earlier judged lists' val ids; below 30 scored games the
  gate stops before scoring stage 2 and gives no verdict.
- 2026-12-23, P1-Q9 (Avin, ops issue 36 point 6): the gate record also gives the result on the scored games that
  replay fully, for information only. Was: the gain by turn bucket only, since PR 105 had left the full-replay result
  out.
- 2026-12-25, P1-Q4/Q5 (Avin): the runner hash also covers `scripts/heldout.ts`, which builds the held-out list. Was:
  the runner, `solver/train/`, `scripts/solver-dataset.ts` and `package-lock.json` only.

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
