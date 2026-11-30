# A learned solver on AWS (AlphaStar-style), next to the Amplify site

Status: plan plus scaffolding. Stage 0 (the API and the app's call to it, off by default) is in this branch. Nothing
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
| **CABT**, the engine from The Pokémon Company's Kaggle *Pokémon TCG AI Battle Challenge* (Python `cg` package over a closed C++ library, `libcg.so`) | Complete rules for the competition's card list, a Python agent API (`agent(obs) -> [option indices]`), reference RL and MCTS notebooks, a community that already trains on it | Not open source; its licence for use outside the competition is not confirmed. Its card list (about 1,300 cards) is not all of Standard, and its card ids differ from TCG Live's |
| **Write our own** on top of `src/engine/effects.ts` | Same card data and ids as the app; one codebase | Months of rules work before the first self-play game |
| An open-source simulator (e.g. keeshii/ryuu-play, TypeScript) | Open | Older formats; would need today's cards |

**Recommendation:** read CABT's licence first (the `LICENSES` folder in the competition's `sample_submission`). If it
allows private, non-commercial training, train against CABT and serve only *our* model weights (never the engine) from
AWS. Bridge the two worlds with a shared state encoding (`solver/train/env.py`), not by porting card logic. If the
licence does not allow it, stages 0 and 1 still pay off on their own, and stage 2 waits for our own simulator.

## Stages

| Stage | What | Where it runs | Labels change? |
| --- | --- | --- | --- |
| **0. Plumbing** (this branch) | Inference API on Lambda with a stub model; the app sends a turn's candidate lines and shows the solver's win chance beside the engine's, behind `VITE_SOLVER_URL` | Lambda + S3 | No |
| **1. Supervised value net** | A small MLP predicts "the player who chose this line went on to win" from the engine's own terms and board features, fitted to library and pool games. Compared with today's win chart (`winfit.ts`) on held-out games | Laptop (numpy); Lambda serves it | No (shown only) |
| **2. Behaviour cloning + value on a simulator** | Policy and value nets over a full state encoding, trained on pool games replayed in the simulator. Then MCTS with the nets as priors | 1 GPU spot instance (learner) | Only after it beats the engine on the gold set |
| **3. League self-play** | AlphaStar league: main agent per archetype, main exploiters, league exploiters, PFSP matchmaking (`solver/train/league.py`). Many CPU actors play, one GPU learner trains | AWS Batch on Spot: CPU actors + 1 GPU learner | Same gate |

Each stage gates the next. Stage 1 is worth doing even if stage 2 never happens: if a learned value cannot beat the
hand-tuned win chart on held-out games, self-play will not rescue it.

## Architecture

```
Browser (rotomreview.app, Amplify)
  └─ engine runs in the browser as today (labels, lines, scores)
  └─ POST candidate lines' features ──► Lambda Function URL  (solver/serve/handler.py)
                                          ├─ loads model.json from S3 (cached per container)
                                          └─ returns { model, values: [{ key, pWin }] }
S3 bucket (rotom-solver-…)
  ├─ models/value/<version>/model.json   ← what Lambda serves (pointer: models/value/CURRENT)
  ├─ datasets/…                          ← JSONL from scripts/solver-dataset.ts
  └─ checkpoints/, replays/              ← stage 2–3 training output
AWS Batch (stage 2–3, scales to zero)
  ├─ CPU Spot queue: self-play actors (simulator + current policy)
  └─ GPU Spot queue: learner (PyTorch), writes checkpoints and exports model.json / ONNX to S3
AWS Budgets: email at 80% and 100% of a monthly cap
```

Why these pieces:

- **Lambda, not a SageMaker endpoint.** A real-time SageMaker endpoint bills every hour it is up (about $35 a month for
  the smallest CPU one, hundreds for a GPU). Lambda bills per request, and at Battle Review's traffic sits inside the free
  tier. A small value net (thousands of weights) runs in milliseconds in plain Python. When the network grows (stage
  2), switch the function to a container image with ONNX Runtime; it still runs on CPU.
- **Function URL, not API Gateway.** One endpoint, CORS limited to the site's origins, no extra service. Reserved
  concurrency caps how many copies run at once, so abuse cannot run up a bill. Add Supabase JWT checks if it is ever
  abused (the app already has the user's session).
- **The engine stays in the browser.** The server never sees logs or player names, only numeric features of candidate
  lines. That keeps the privacy page true as written.
- **Batch on Spot for training.** Compute environments with a minimum of 0 vCPUs cost nothing when idle; Spot is
  typically 60–70 % below on-demand. Self-play is CPU-bound (the simulator), learning is GPU-bound, so they get separate
  queues.

## Costs (us-east-1, approximate; check the pricing pages before relying on them)

| Item | Price | At this scale |
| --- | --- | --- |
| Lambda inference | $0.20 per million requests + compute; 1M requests and 400,000 GB-s free each month | ~$0 |
| S3 | $0.023 per GB-month | < $1/month |
| Stage 1 training | laptop | $0 |
| Stage 2 learner, g6.xlarge (1× L4) Spot | ~$0.30–0.45/h (on-demand ~$0.80/h) | ~$10–30 per run of a day or two |
| Stage 3 league, 4× c7i.4xlarge Spot actors + 1 GPU learner | ~$1.5–2/h together | ~$250–350 for a week running non-stop; budget for 2–3 short runs first |
| Budgets alert | free (two budgets) | — |

Keep the monthly budget alarm (`budgetEmail`, `monthlyBudgetUsd` in `infra/`) on before starting any training run.

## What is in this branch

- `solver/serve/handler.py`: the Lambda. Dependency-free Python: validates the request, runs a small MLP stored as JSON,
  returns win chances. `solver/serve/model.json` is the **stub** model: a logistic of the engine's own score, so it
  agrees with the engine by construction. It exists to prove the plumbing, not to judge anything.
- `solver/train/fit_value.py`: stage 1. Fits a one-hidden-layer MLP (numpy) to the JSONL dataset, checks it on
  held-out games against the flat guess, and writes `model.json`.
- `solver/train/league.py`: stage 3's league bookkeeping: players, PFSP opponent choice, exploiter resets, Elo-style
  win-rate tracking. Pure Python, tested.
- `solver/train/env.py`: the environment interface self-play needs, with notes for a CABT adapter. No engine is
  vendored.
- `scripts/solver-dataset.ts`: builds the stage 1 dataset from a Battle Review export (Battle logs → Export).
- `src/solver/`: the request encoding and the client. Off unless `VITE_SOLVER_URL` is set; failures and timeouts fall
  back silently to the engine alone.
- `infra/`: AWS CDK (TypeScript): the bucket, the Lambda and its URL, the Batch Spot queues (stage 2–3, idle at $0),
  and the budget alarm.

## Deploying stage 0

```sh
cd infra
npm install
npx cdk bootstrap                       # once per account and region
npx cdk deploy -c budgetEmail=you@example.com -c monthlyBudgetUsd=20
```

The output `SolverUrl` goes into Amplify → Hosting → Environment variables as `VITE_SOLVER_URL` (and `.env.local` for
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

1. CABT licence: can it be used for private training outside Kaggle? This decides stage 2's route.
2. Which archetypes should the league start with? Two or three that the pool has the most games for is the cheapest
   start.
3. Region: the same region as the Amplify app is simplest.
