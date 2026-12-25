# A learned solver on AWS (AlphaStar-style), next to the Amplify site

Status: plan plus scaffolding. Training runs on a Mac (M3 Pro); AWS serves the model. Stage 0 (the API and the app's call to it, off by default) is on `main` (merged in PR #34). Nothing
here changes a label: the hand-tuned engine in `src/engine/policy.ts` stays the judge until a learned model beats it on
the gold set (`docs/training-pool-plan.md`).

## What AlphaStar did, and what carries over

DeepMind's AlphaStar (StarCraft II, 2019) had three ingredients:

1. **A policy and value network** over the game state: the policy says which action to take, the value says who is
   winning.
2. **Imitation first:** it was trained on human replays before any self-play. Pure self-play from random play never
   got off the ground.
3. **League training:** many agents play each other. Main agents learn to beat the whole league; *main exploiters* only
   try to beat the current main agents; *league exploiters* hunt for weaknesses across the league. Opponents are picked
   by **prioritised fictitious self-play (PFSP)**: mostly the ones you still lose to. That stops the strategy cycles plain
   self-play falls into (rock beats scissors beats paper...).

For the Pokémon TCG this maps well: imperfect information (hands, Prize cards, deck order), a long game, and a
rock-paper-scissors metagame between deck archetypes. The league becomes "one main agent per archetype, plus exploiters".
Two differences matter:

- **Search is cheap here.** A TCG turn has a few hundred legal lines, not StarCraft's real-time stream, so the learned
  network should guide a search (AlphaZero-style MCTS over determinised hidden cards, as in the Kaggle notebooks)
  rather than act alone. AlphaStar had no search; we should.
- **We already have the "human replays".** Every game pasted into Battle Review, the shared training pool and the human
  and AI turn labels are exactly AlphaStar's supervised stage.

## The one hard prerequisite: a game simulator

Self-play needs a forward model that plays whole games: shuffles, draws, every card's effect. Battle Review's engine is
**not** that. It replays a log and plans one turn ahead with the cards it can simulate. So stages 2 and 3 need one of:

| Option | For | Against |
| --- | --- | --- |
| **CABT**, the engine from The Pokémon Company's Kaggle *Pokémon TCG AI Battle Challenge* | Complete rules for the competition's ~1,300 cards; C++20 source with no dependencies, so it would build on a Mac with clang | **Its licence rules it out.** `LicenseRef-PTCG-ABC-Competition-Use-Only.txt` says to use it "only to build and test your competition entries, and only while the competition is running", not "for anything outside the competition", and to "delete your copies once the competition is over". The competition closed in September 2026 |
| **Write our own in TypeScript** on top of `src/engine/` (rules, `effects.ts`, the card data) | Same cards and ids as the app; one rules codebase shared by the review and the solver; runs in Node on the Mac's CPU cores | Months of rules work before the first self-play game. Start with the archetypes the pool has the most games of, and only their cards |
| An open-source simulator (e.g. keeshii/ryuu-play, TypeScript) | Open source | Older formats; would need today's cards |

**Recommendation:** our own TypeScript simulator, grown deck by deck. It has started: `src/sim/` plays seven decks (Dragapult ex, N's Zoroark ex and five more) with every card simulated ([docs/simulator.md](simulator.md)). Don't build on CABT: even a private, local copy
would break its licence now. Stages 0 and 1 pay off on their own while the simulator is built.

## Stages

Training runs on a laptop: an Apple M3 Pro (11–12 CPU cores, 18 GB unified memory) is enough for every stage at this
project's scale. AWS serves the model and stores it, and stays an optional place to train later.

| Stage | What | Where it trains | Labels change? |
| --- | --- | --- | --- |
| **0. Plumbing** (on `main`) | Inference API on Lambda with a stub model; the app sends a turn's candidate lines and shows the solver's win chance beside the engine's, behind `VITE_SOLVER_URL` | — | No |
| **1. Supervised value net** | A small MLP predicts "the player who chose this line went on to win" from the engine's own terms and board features, fitted to library and pool games. Compared with today's win chart (`winfit.ts`) on held-out games | Mac, numpy, seconds | No (shown only) |
| **2. Behaviour cloning + value on the simulator** | Policy and value nets over a full state encoding, trained on pool games replayed in the simulator. Then MCTS with the nets as priors | Mac: PyTorch on the GPU through MPS | Only after it beats the engine on the gold set |
| **3. League self-play** | AlphaStar league: main agent per archetype, main exploiters, league exploiters, PFSP matchmaking (`solver/train/league.py`). CPU workers play games, one learner trains | Mac: Node self-play workers on the CPU cores, PyTorch learner on MPS, overnight runs | Same gate |

Each stage gates the next. Stage 1 is worth doing even if stage 2 never happens: if a learned value cannot beat the
hand-tuned win chart on held-out games, self-play will not rescue it.

## Training on the Mac

**What fits.** The networks this needs are small: a policy/value net of 1–10 million parameters (an MLP or a small
transformer over the cards in play) uses well under 1 GB, so 18 GB leaves room for the self-play workers and their
replay buffer. AlphaStar's scale (thousands of TPUs) is not the target; the league idea is, at a size one machine runs.

**How a run is laid out (stage 3).**

```
Mac
 ├─ self-play workers (Node, one per performance core: ~5-6)
 │    simulator + current policy (ONNX Runtime on CPU)
 │    MCTS per decision → writes games to replays/
 ├─ learner (Python, PyTorch on MPS)
 │    reads replays/ → trains → exports ONNX to checkpoints/
 └─ league.py: who plays whom (PFSP), snapshots, exploiter resets
```

Workers reload the newest ONNX file between games. The simulator is the bottleneck, not the GPU: TypeScript games
playing ~100–1,000 decisions a second per core is the range to measure first, since it sets how many games a night gives.

**Setup.**

```sh
python3 -m venv .venv && source .venv/bin/activate
pip install -r solver/train/requirements.txt         # torch has native Apple Silicon wheels with MPS
python3 -c "import sys; sys.path.insert(0, 'solver/train'); from device import pick; print(pick())"   # mps
caffeinate -dimsu python3 ...                        # keep the Mac awake for an overnight run, on power
```

`solver/train/device.py` picks MPS on the Mac (CUDA on an NVIDIA box, else CPU), so the same code runs anywhere.

**Limits to know.**
- A few PyTorch operations aren't on MPS yet; `PYTORCH_ENABLE_MPS_FALLBACK=1` runs those on the CPU.
- Long runs heat the laptop and it may slow itself down. Run plugged in, lid open or on a stand, and checkpoint often
  so a sleep or reboot loses minutes, not the run.
- The Mac is busy while it trains. That's the trade for $0.

**When to move to AWS.** If one night of self-play stops being enough games (stage 3 with many archetypes), deploy the
optional Batch queues (`-c training=true`) and run the same code there; the costs are in the table below. Nothing in
the plan needs it.

## Architecture

```
Browser (rotomreview.app, Amplify)
  └─ engine runs in the browser as today (labels, lines, scores)
  └─ POST candidate lines' features ──► Lambda Function URL  (solver/serve/handler.py)
                                          ├─ loads model.json from S3 (cached per container)
                                          └─ returns { model, values: [{ key, pWin }] }
S3 bucket (named by CDK; the `SolverBucket` stack output)
  ├─ models/value/<version>/model.json   ← what Lambda serves (pointer: models/value/CURRENT)
  └─ datasets/…                          ← optional copies of training data
Your Mac
  └─ training (stages 1–3); uploads a finished model to S3
AWS Batch (optional, off unless deployed with -c training=true; scales to zero)
  ├─ CPU Spot queue: self-play workers
  └─ GPU Spot queue: learner
AWS Budgets: email at 80% and 100% of a monthly cap
```

Why these pieces:

- **Lambda, not a SageMaker endpoint.** A real-time SageMaker endpoint bills every hour it is up (about $35 a month for
  the smallest CPU one, hundreds for a GPU). Lambda bills per request, and at Battle Review's traffic sits inside the free
  tier. A small value net (thousands of weights) runs in milliseconds in plain Python. When the network grows (stage
  2), switch the function to a container image with ONNX Runtime; it still runs on CPU.
- **Function URL, not API Gateway.** One endpoint, CORS limited to the site's origins, no extra service. Reserved
  concurrency (`-c maxConcurrency=5`) caps how many copies run at once, so abuse cannot run up a bill. It is off by
  default: AWS only allows a reservation that leaves 100 executions unreserved, and new accounts often have a limit of
  10, so turn it on after asking AWS to raise the Lambda concurrency quota. Until then the small account limit and the
  budget alarm cap the cost. Add Supabase JWT checks if it is ever
  abused (the app already has the user's session).
- **The engine stays in the browser.** The server never sees logs or player names, only numeric features of candidate
  lines.
- **Training on the Mac.** Free, and the networks are small. Batch on Spot stays in the stack as an option.

## Costs (us-east-1, approximate; check the pricing pages before relying on them)

| Item | Price | At this scale |
| --- | --- | --- |
| Lambda inference | $0.20 per million requests + compute; 1M requests and 400,000 GB-s free each month | ~$0 |
| S3 | $0.023 per GB-month | < $1/month |
| Training on the Mac (stages 1–3) | electricity | ~$0 |
| *Optional:* stage 2 learner on AWS, g6.xlarge (1× L4) Spot | ~$0.30–0.45/h | ~$10–30 per run of a day or two |
| *Optional:* stage 3 league on AWS, 4× c7i.4xlarge Spot + 1 GPU | ~$1.5–2/h together | ~$250–350 for a week non-stop |
| Budgets alert | free (two budgets) | — |

Keep the monthly budget alarm (`budgetEmail`, `monthlyBudgetUsd` in `infra/`) on.

## What is on `main`

- `solver/serve/handler.py`: the Lambda. Dependency-free Python: validates the request, runs a small MLP stored as JSON,
  returns win chances. `solver/serve/model.json` is the **stub** model: a logistic of the engine's own score, so it
  agrees with the engine by construction. It exists to prove the plumbing, not to judge anything.
- `solver/train/fit_value.py`: stage 1. Fits a one-hidden-layer MLP (numpy) to the JSONL dataset, checks it on
  held-out games against the flat guess, and writes `model.json`. By default the latest games are held out by date;
  `--heldout heldout.json` holds out the shared list's games instead (`docs/training-loop-mac.md`, "Stage 2 gate"),
  leaves every row of them out of the fit, and records the list in the model's `heldout` field (hash, engine version,
  simulator commit, games listed and games found; a bare list records a null hash). It refuses rows from another
  engine version than the list's, and treats `fullbench-<id>` and `<id>` as the same game. With `--scores scores.json`
  it also writes the log loss of each held-out game, turn by turn and as the game's mean, for the stage 2 gate to pair
  with stage 2's. When the list has clean turn counts (`"turns": {"<id>": n}`), only each game's first `n` rows are
  scored; without them every turn is, and the file records `"cleanTurns": false`.
- `scripts/heldout.ts`: writes the shared list, `heldout.json`, from a prepared crawl's val split (`--out`), or checks a
  saved one against a fresh build (`--check`, exit 1 with the reason when it's stale). It replays each val game in the
  simulator with the replay-only decks and counts the stage 1 rows (`gameRows` in `scripts/solver-dataset.ts`, with
  conceded games) whose turn ends before the first action the simulator got wrong or couldn't replay (`from` in
  `src/sim/replayCheck.ts`). The file holds `engineVersion` (always), `ids`,
  `turns`, `fullyReplayed`, `hash`, and beside the hash `registryDigest` and `simCommit`. The hash is SHA-256 of the
  compact JSON `[engineVersion, sorted ids, [id, clean turns] pairs sorted by id]` (`listHash` in
  `src/solver/heldout.ts`); `fit_value.py` recomputes it and refuses a list with a hash it can't check or that doesn't
  match. A full build over the 2026-12-19 cut's 314 val games takes about 6 minutes.
- `solver/train/league.py`: stage 3's league bookkeeping: players, PFSP opponent choice, exploiter resets, Elo-style
  win-rate tracking. Pure Python, tested.
- `solver/train/env.py`: the environment interface self-play needs. No engine is vendored.
- `solver/train/device.py` and `requirements.txt`: PyTorch on MPS for the Mac, CUDA or CPU elsewhere.
- `scripts/solver-dataset.ts`: builds the stage 1 dataset from a Battle Review export (Battle logs → Export).
  Each row carries `turn`, the user's own turn number. `gameRows` is the one function that decides which turns count.
- `src/solver/`: the request encoding and the client. Off unless `VITE_SOLVER_URL` is set; failures and timeouts fall
  back silently to the engine alone.
- `infra/`: AWS CDK (TypeScript): the bucket, the Lambda and its URL, and the budget alarm. The Batch Spot queues
  are optional (`-c training=true`), for when the Mac is no longer enough.

## Deploying stage 0

```sh
cd infra
npm install
npx cdk bootstrap                       # once per account and region
npx cdk deploy -c budgetEmail=you@example.com -c monthlyBudgetUsd=20
```

Until a model is uploaded, the function serves the stub bundled with it (`solver/serve/model.json`). The output
`SolverUrl` goes into Amplify → Hosting → Environment variables as `VITE_SOLVER_URL` (and `.env.local` for
local development), then redeploy the site. Without it the app behaves exactly as before.

To ship a stage 1 model:

```sh
npx tsx scripts/solver-dataset.ts battle-review-export.json --out /tmp/value.jsonl
python3 solver/train/fit_value.py /tmp/value.jsonl --out /tmp/model.json
aws s3 cp /tmp/model.json s3://<SolverBucket>/models/value/v1/model.json
echo v1 | aws s3 cp - s3://<SolverBucket>/models/value/CURRENT
```

New Lambda containers pick it up; to switch at once, update the function's configuration (any change) or wait
~15 minutes.

## Open questions for Avin

1. ~~Which archetypes should the simulator start with?~~ Answered: Avin's Dragapult ex and N's Zoroark ex lists first
   (2026-11-30), then five more (2026-12-01); see [docs/simulator.md](simulator.md).
2. Region: the same region as the Amplify app is simplest.
