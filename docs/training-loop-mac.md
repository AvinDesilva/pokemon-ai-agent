# Plan: running the engine's training loop on Avin's MacBook Pro

Status: plan only (2026-12-18). Nothing here is built yet.

The machine is an M3 Pro with 11 cores and 18 GB of memory. That is far more than the loop needs: the fit is small
(eight multipliers and three thresholds), and reviewing a game takes seconds. The real limits are how many games get
played, and how many turns the user labels.

## What "training" means here
This is not reinforcement learning, and there is no simulator (the validation plan settled both). The loop fits the
hand-set weights `W` and `LABEL_GAPS` in `src/engine/policy.ts`, and the win chart's weights, to judgments on real
games:

```
play (TCG Live)  →  ingest log  →  AI labels (blind)  →  your labels on a sample (blind)
      ↑                                                              ↓
 new ENGINE_VERSION  ←  you review and hand-edit  ←  fit + gate (tuning.ts, winfit.ts)  ←  nightly
```

The Mac runs every step except two that stay with the user: labeling the trust-root turns, and adopting a proposal.

## Hard limits that shape the plan
- **Your labels are the trust root.** The fit's gate counts only your own labeled turns: at least 150 turns, with
  30+ in each of 3 decks. AI labels add pairwise signal but are capped, and can never pass the gate alone. So the plan
  budgets your labeling time, not CPU.
- **Agent games are kept apart.** Games the desktop agent plays are tagged `agent-live` and are always compared
  separately from games you played by hand (validation plan, Phase 3c).
- **Adoption is never automatic.** A proposal is a file. Changing `W` stays a reviewed code change with a new
  `ENGINE_VERSION` (docs/engine-tuning.md, "Adopting a proposal").
- **TCG Live's terms forbid bots** (§5(iii)). You accepted that risk for the agent. Keep its volume modest, so the
  account looks like an ordinary player's.
- **Only judge what the player knew.** The roadmap's rules for every phase still apply to anything the loop adds.

## Stage 0: set up the Mac (one evening)
1. **A loop folder outside the repo**, for example `~/battle-review-loop/`, with `inbox/` (raw logs), `games/`
   (accepted games as a Battle Review export), `labels/`, `proposals/` and `logs/`. Real logs carry player names, so
   they never go in the repo.
2. **Keep awake at night:** `caffeinate -s` for the run, or the Claude app's keep-awake setting, with the Mac on power.
3. **An API key for the AI labeler**, stored in the macOS Keychain and read by the script. You add it yourself; the
   loop never prints it.
4. **Computer use** granted for TCG Live only (full tier). Browsers stay read-only to computer use.
5. **The repo on `main`**, with `npm ci` done. The loop runs the code at a fixed commit, and records the commit and
   `ENGINE_VERSION` in every file it writes.

## Stage 1: play (the desktop agent, Phase 3c)
- A Claude desktop scheduled task runs the agent in the evening. It opens TCG Live and plays ranked or casual games
  with the pilot deck (Mega Absol ex / Munkidori / Pecharunt ex).
- After each game it copies the battle log to the clipboard and saves it as `inbox/<date>-<n>.txt`, with a small
  JSON sidecar: deck, `agent-live`, who went first, and the result.
- Cap it at about 8 games a night. Stop at the first error screen, disconnect or captcha, and never retry those (the
  agent may not solve captchas).
- Rotate in the reference decks when the account owns them (big attacker, 1-Prize, Stage 2), so the 3-deck gate can
  be met.

**Done when:** a week of nights leaves about 40 logs in `inbox/` with no stuck sessions.

## Stage 2: ingest (new script, `scripts/loop-ingest.ts`)
For each new log in `inbox/`:
1. Anonymise the names to Me/Opp, as the app does on upload.
2. Run the per-game log check (`health.ts`): unread lines, unknown cards, Unrated reasons.
3. Accept the game into `games/export.json` (the same `Bundle` schema the app imports and `win-fit.ts` reads) when
   its Unrated share is 15% or less. Otherwise move it to `inbox/held/`.
4. Write a morning report: games accepted or held, and every unread line. Unread lines become parser work, done by
   hand from real examples (never guess formats).

## Stage 3: AI labels (new script, `scripts/ai-label.ts`)
- Build the blind prompt with the existing `aiLabels.ts` (per-turn board, hand, candidates shuffled, no verdicts).
- Send it to the Claude API. Use the Message Batches API overnight: it costs half as much and nothing waits on it.
- Parse the JSON reply with the existing parser and save the labels as `ai:<model>` in `labels/`.
- Label each game once per model and engine version. Keep the model fixed during a collection window, so its
  calibration on the gold set stays valid.

## Stage 4: your labels (by hand, in the app)
- Each morning, import `games/export.json` into the app (Battle logs → Import), and label the turns blind.
- Budget: about 20 turns a day reaches 150 turns in under two weeks. Spread them across decks: the gate needs 30+ in
  each of 3.
- Label manual games too, not only agent games, so the two can be compared.
- Export the library after each session into `labels/` so the nightly fit sees your labels.

## Stage 5: fit and gate (nightly, new script `scripts/tune-fit.ts`)
- A CLI twin of Stats → "Refine the engine", built like `scripts/win-fit.ts`: read the export, run
  `buildDataset` and `propose` from `tuning.ts` with your labeler as the reference, and print the validation numbers.
- Run `scripts/win-fit.ts` on the same export for the win chart (its gate: 60+ games, 15+ held out).
- Write both proposals to `proposals/<date>/`, with the data's fingerprint, the commit and `ENGINE_VERSION`.
- Report agent and manual games separately, and per deck.
- Schedule it with a launchd job (or a Claude desktop scheduled task) at about 2:00, after Stage 3's batch returns.

## Stage 6: adopt (by hand, as today)
When a proposal says **Ready for review**:
1. Read the labeler table and the turns whose labels would change.
2. Record labels with `scripts/label-diff.ts` before the change.
3. Edit `W` / `LABEL_GAPS`, raise `ENGINE_VERSION`, run the tests, and record and diff the labels again.
4. Open one PR for the change. After it merges, the loop picks up the new version, and Stage 3 relabels with it.

## The nightly order
| Time | Step |
| --- | --- |
| 19:00–23:00 | Stage 1: the agent plays (cap 8 games) |
| 23:15 | Stage 2: ingest, then Stage 3: submit the AI batch |
| 02:00 | Collect the batch, then Stage 5: fit both models, write the report |
| Morning | You read the report, label about 20 turns, export |

## Build order (one PR each)
1. `scripts/tune-fit.ts`. It is useful at once on your current library, and it is the smallest piece.
2. `scripts/loop-ingest.ts` and the loop folder layout.
3. `scripts/ai-label.ts` with the Batches API.
4. The nightly launchd job and the morning report.
5. The desktop agent (Stage 1). It is last, because Stages 2–5 are worth having on hand-played games too, and the
   agent carries the account risk.

## Open questions
- **Which model labels, and the monthly budget.** About 8 games a night with ~10 turns each is ~2,400 turns a month.
- **Phase D first, or the loop first?** Labels outlive engine versions (the fit re-runs the engine on saved games),
  but each new term starts at weight 0 and needs labeled data to move. Starting collection now loses nothing.
- **Pool or personal?** This plan fits in personal mode. Shared-pool fitting (training pool part 5) is not built
  yet. The loop's games could also be shared to the pool later, under your admin account.
