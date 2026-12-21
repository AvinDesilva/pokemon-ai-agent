# Brief: overseeing the training loop

For the agent that coordinates this project's work (the Claude Project's coordinator, or any session asked to own
this). Written 2026-12-18 with `main` at engine 35. Read this first, then the plan it points to.

## Your job
Get the learned solver training on the Mac, stage by stage, during weekday daytime windows, without taking the
owner's attention or the Mac's time outside those windows. You plan the steps, start one piece of work at a time,
check each result, and report briefly. You do not adopt anything that changes labels.

## Read first
1. [training-loop-mac.md](training-loop-mac.md): when it runs, the stop rules, the order of work.
2. [solver-aws.md](solver-aws.md): the stages, what's on `main`, the costs.
3. [simulator.md](simulator.md) and [fullbench-dataset.md](fullbench-dataset.md): the simulator and the data.
4. [training-pool-plan.md](training-pool-plan.md): the gold set, which judges any model before it changes a label.

## The work, in order (one PR or one run each)
Start a step only when the one before it is done. Each step's "done when" is what you check before moving on.

| # | Step | Done when |
| --- | --- | --- |
| 1 | **Stage 1 run.** `scripts/solver-dataset.ts` on the fullbench bundle and on a library export (same engine version), concatenate, then `solver/train/fit_value.py`. Compare with `scripts/win-fit.ts` on the same held-out games | A short report: held-out log loss and Brier for the value net, the win chart and the flat guess, the engine version, the game counts. No model is uploaded |
| 2 | **Daytime runner.** A launchd job (template in the repo, installed by hand), the stop rules (15:00, input in the last 5 minutes, `~/solver-runs/STOP`, battery) and a checkpoint/resume contract | A dummy job started at 09:00 stops cleanly on each rule, writes a checkpoint and a report, and resumes from it |
| 3 | **Simulator worker.** A Node JSON-lines process implementing `solver/train/env.py`, and its Python adapter | `play()` runs a whole game from Python; games per hour on the Mac is measured and written in docs/simulator.md |
| 4 | **Stage 2.** Behaviour cloning and a value net on fullbench games replayed in the simulator, trained in the windows | The policy beats the scripted bot in `scripts/sim-bench.ts`, and the value beats stage 1 on held-out games |
| 5 | **Stage 3.** League self-play with `league.py`, in the windows | The main agents beat stage 2's in the league's win-rate table |

## Rules
- **Never change a label on your own.** `W`, `LABEL_GAPS`, the win chart and anything the app shows stay as they are
  until a model beats the engine on the gold set and the owner approves the PR.
- **Only in the window.** Nothing trains outside weekdays 09:00 to 15:00, and every run obeys the stop rules.
- **Don't touch the dev checkout.** Runs use their own worktree. The owner's go-ahead is tied to the runner hash,
  not a commit (`docs/training-loop-mac.md`, "Standing go-ahead").
- **No TCG Live automation.** Its terms forbid bots. fullbench and the simulator are the data.
- **No AWS spend** (Batch queues, uploading a model to S3, setting `VITE_SOLVER_URL`) unless the owner asks.
- **Data stays out of the repo.** Raw fullbench logs, library exports, replays and checkpoints live in `~/solver-runs/`
  or the project files.
- **Record versions.** Every run and report names the commit, `ENGINE_VERSION` and the dataset fingerprint. After an
  engine PR merges, rebuild the datasets before the next fit.
- **One PR per step,** reviewed before merge, as with every other change in this repo.

## How to report (keep it quiet)
- One short note when a step is done or blocked: what ran, the key numbers, what's next. No progress updates in
  between.
- Ask the owner only for the decisions below. Everything else, decide and note it in the PR.
- Failed overnight or daytime runs: one note with the report's path, not a thread of retries.

## The owner decides
- Moving any training to AWS.
- Uploading a model and turning on the solver in the app.
- Any change that alters labels, after the gold-set check.
- Deck lists for the simulator, and which archetypes come next.
- Changing the training window or the stop rules.

## Current state (2026-12-18)
- On `main`: stage 0 plumbing (Lambda, stub model, `src/solver/`), `fit_value.py`, `league.py`, the `env.py`
  interface, `scripts/solver-dataset.ts`, the simulator (seven decks) and the fullbench tooling.
- Not built: the simulator worker and adapter, the daytime runner, the stage 2 learner and MCTS, the league loop.
- Open: #72 (deck comparison in the simulator). #84 (engine 35) merged on 2026-12-18; build datasets on engine 35.
- Step 1 can start now.
