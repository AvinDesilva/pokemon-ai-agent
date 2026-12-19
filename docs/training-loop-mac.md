# Plan: running the engine's training loop on Avin's MacBook Pro

Status: plan only (2026-12-18). Nothing here is built yet.

The machine is an M3 Pro with 11 cores and 18 GB of memory. That is far more than the loop needs: the fit is small
(eight multipliers and three thresholds), and reviewing a game takes seconds. The real limits are how many games get
played, and how many turns the user labels.

## Decisions (2026-12-18)
- **Weekdays only, and never in the way of dev work.** The loop runs on weekday nights. See "Staying out of the way".
- **Opus 5.5 labels turns** (`claude-opus-5-5`), through the Message Batches API. See "Cost".
- **Start collecting now.** Engine Phase D goes on in parallel. Labels outlive engine versions: the fit and the pool
  job re-run the engine on saved games.
- **The shared pool.** The loop's games go into the training pool (docs/training-pool-plan.md), and the fit runs in
  pool mode on a frozen snapshot, judged on the gold set.
- **Native first.** The Node steps run with launchd and `tsx`, not in a container. A container can come later, to
  move them off the Mac. The desktop agent must stay native either way (computer use drives a macOS app).

## What "training" means here
This is not reinforcement learning, and there is no simulator (the validation plan settled both). The loop fits the
hand-set weights `W` and `LABEL_GAPS` in `src/engine/policy.ts`, and the win chart's weights, to judgments on real
games:

```
Mac, weekday nights                       Supabase + GitHub Actions          You
play (TCG Live) → ingest → share  ──────► pool (hourly checker job)
                 ↘ AI labels (Opus 5.5) ─► pool labels
                                          weekly: snapshot → pool fit ────► review proposal
                                                                            label sample + gold set
new ENGINE_VERSION  ◄──────────────────────────────────────────────────── hand edit, PR
```

## Hard limits that shape the plan
- **The gold set is the trust root.** In pool mode, the gate measures agreement on the gold set, which you label and
  the fit never sees. Opus 5.5's labels count only after it passes calibration on that set. So the gold set must be
  labeled before any pool fit can pass.
- **Agent games are kept apart.** Games the desktop agent plays are tagged `agent-live` and are always compared
  separately from games you played by hand (validation plan, Phase 3c).
- **Adoption is never automatic.** A proposal is a file. Changing `W` stays a reviewed code change with a new
  `ENGINE_VERSION` (docs/engine-tuning.md, "Adopting a proposal").
- **TCG Live's terms forbid bots** (§5(iii)). You accepted that risk for the agent. Keep its volume modest, so the
  account looks like an ordinary player's.
- **Only judge what the player knew.** The roadmap's rules for every phase still apply to anything the loop adds.

## Staying out of the way of dev work
- **Weekday nights only:** the agent plays Monday to Friday, 23:30 to 03:30. The batch and the report finish before
  morning. Nothing runs on weekends or during the day.
- **An idle guard:** before each game, the agent checks how long the Mac has had no keyboard or mouse input
  (`ioreg` HIDIdleTime). If you used it in the last 15 minutes, it finishes the current game and stops for the night.
- **A pause file:** while `~/battle-review-loop/PAUSE` exists, nothing starts. One `touch` keeps the loop off for a
  late coding night.
- **Low priority:** launchd starts the Node jobs with `ProcessType` Background and low-priority disk access.
- **A separate checkout:** the loop runs from its own git worktree at a pinned commit, never from your dev checkout,
  so it never changes your branch, files or `node_modules`.
- **Claude usage:** the agent runs in the Claude desktop app, so it uses your subscription's usage, the same usage
  your coding sessions draw on. The cap of 8 games a night, ending by 03:30, leaves the usage window time to reset
  before morning. Check the usage page after the first week; lower the cap if mornings feel tight.
- **Quiet output:** results go to a morning report file. The loop sends one notification only when something broke
  (a held game, a failed batch, a stuck agent).

## Cost (Opus 5.5 labels, Batches API)
Opus 5.5 costs $4 / $20 per million input / output tokens, and the Batches API halves that to $2 / $10. Its thinking
is always on (effort `medium` by default), and thinking tokens bill as output.

| Per game | Estimate |
| --- | --- |
| Prompt (the blind export; the three real sample games are 9–19k characters) | ~5k tokens in |
| Reply (labels as JSON for ~10 turns, plus thinking) | ~5–10k tokens out |
| Cost | ~$0.06–0.11 |

| Volume | Games a month | Estimate |
| --- | --- | --- |
| 8 games a night, weekdays (~22 nights) | ~175 | **~$10–20 a month** |
| The same, with every game labeled from both sides | ~350 | ~$20–40 a month |
| Labeling the gold set once (30 games) | 30 | ~$3 |

These are estimates; the first week's batches give the real figure. Set a monthly spend limit on the API key in the
Claude Console (for example $40), and have the report print each night's cost. The agent's own play is not in this
table: it uses your subscription, not the API.

## Stage 0: set up the Mac (one evening)
1. **A loop folder outside the repo**, for example `~/battle-review-loop/`, with `inbox/` (raw logs), `games/`,
   `labels/`, `reports/` and `logs/`. Real logs carry player names, so they never go in the repo.
2. **Power:** plugged in, with `pmset` set to wake the Mac at 23:25 on weekdays. The jobs hold a `caffeinate`
   assertion only while they run.
3. **Secrets in the Keychain:** the Claude API key, and the Supabase sign-in for your account (sharing uses your
   account through the `share_pool_game` RPC, like the app does). The Supabase secret key stays in GitHub Actions
   only and never comes to the Mac.
4. **Computer use** granted for TCG Live only (full tier). Browsers stay read-only to computer use.
5. **A loop worktree** of the repo on `main`, with `npm ci` done. Every file the loop writes records the commit and
   `ENGINE_VERSION`.

## Stage 1: play (the desktop agent, Phase 3c)
- A Claude desktop scheduled task starts the agent at 23:30 on weekdays. It opens TCG Live and plays with the pilot
  deck (Mega Absol ex / Munkidori / Pecharunt ex).
- After each game it copies the battle log and saves it as `inbox/<date>-<n>.txt`, with a sidecar: deck,
  `agent-live`, who went first, and the result.
- At most 8 games a night, and it obeys the idle guard and the pause file. It stops at the first error screen,
  disconnect or captcha, and never retries those (the agent may not solve captchas).
- Rotate in the reference decks when the account owns them (big attacker, 1-Prize, Stage 2), so per-deck checks have
  data.

## Stage 2: ingest and share (new script, `scripts/loop-ingest.ts`)
For each new log in `inbox/`:
1. Anonymise the names to Me/Opp, as the app does on upload.
2. Run the per-game log check (`health.ts`). Hold the game locally if it has more than 15% Unrated turns or unread
   lines, and list those in the report as parser work (done by hand, from real examples).
3. Add the game to your library (cloud sync), then share it to the pool with `share_pool_game`, under the current
   consent version, tagged `agent-live`. The pool's limit of 50 games a day per account is far above 8.
4. The hourly checker job approves, holds or rejects it, as for any player's game.

## Stage 3: AI labels (new script, `scripts/ai-label.ts`)
- Build the blind prompt with the existing `exportForAi` (per-turn board, hand, candidates shuffled, no verdicts).
- Submit one Batches API request per game with `claude-opus-5-5`, and collect the results at about 03:45.
- Parse the reply with `parseAiLabels`, save it as `ai:claude-opus-5-5`, and attach the labels to the pool game.
- Keep the model fixed. A different model needs its own calibration on the gold set.

## Stage 4: your part (by hand, in the app)
- **First, the gold set:** label about 30 gold games from your own library, blind, on /admin. Pick both hand-played
  and agent games, across decks. Then have Opus 5.5 label them (about $3), so its tier can be measured.
- **Then a sample:** label some turns of new games when you have time. In pool mode your labels feed the fit like
  any trusted labeler's; the gold set is what judges it.

## Stage 5: the pool fit (weekly, GitHub Actions, not on the Mac)
This is the rest of training pool part 5, still to build:
- **Snapshots:** freeze the approved pool games, with the engine version and a fingerprint.
- **Pool mode in `tuning.ts`:** each labeler weighted by their gold-set tier; the gate measured on the gold set, plus
  the leave-one-deck-out check.
- **A weekly workflow** (Saturday) that freezes a snapshot, runs the fit and the win fit, and uploads the proposals as
  a workflow artifact. It runs where the Supabase secret key already lives, so the Mac never holds it and does no
  fitting.
- **The caps need a change first.** The plan caps any one account at 10% of the fit's weight and AI models at 25%
  together. Today nearly every game is yours, so a 10% cap on one account can't be met. Proposal: apply the per-account
  cap only once there are 10 or more trusted accounts; until then your account is uncapped and AI models stay capped
  at 25%.

## Stage 6: adopt (by hand, as today)
When a proposal says **Ready for review**:
1. Read the labeler table and the turns whose labels would change.
2. Record labels with `scripts/label-diff.ts` before the change.
3. Edit `W` / `LABEL_GAPS`, raise `ENGINE_VERSION`, run the tests, and record and diff the labels again.
4. Open one PR for the change. After it merges, the checker job re-checks approved games under the new version.

## The weekday schedule
| Time (Mon–Fri) | Step |
| --- | --- |
| 23:25 | The Mac wakes (pmset); the pause file and idle guard are checked |
| 23:30–03:30 | Stage 1: the agent plays (at most 8 games) |
| After each game | Stage 2: ingest and share; Stage 3: submit that game's batch request |
| 03:45 | Collect the batches, attach the labels, write the morning report |
| Saturday (Actions) | Stage 5: snapshot and pool fit |

## Build order (one PR each)
Collection starts first, because it's useful before any fit exists.
1. `scripts/loop-ingest.ts`: anonymise, check and share to the pool. Works on hand-played games straight away.
2. `scripts/ai-label.ts` with the Batches API and the cost line in the report.
3. The weekday launchd jobs: wake, idle guard, pause file, morning report.
4. The desktop agent (Stage 1), last of the collection pieces because it carries the account risk.
5. Training pool part 5, the rest: snapshots, pool mode with the cap change, and the weekly fit workflow.

Meanwhile, by hand: label the gold set, then calibrate Opus 5.5 on it.

## Open questions
- **The account cap rule** above (10+ trusted accounts before the 10% cap applies) needs your OK, because it changes
  docs/training-pool-plan.md.
- **TCG Live's terms on sharing logs** are still an open point in the pool plan before the pool opens to the public.
  Your own games in your own pool are fine meanwhile.
