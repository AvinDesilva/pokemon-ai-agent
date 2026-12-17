# Plan: valuing draw Supporters

Status: built in engine 32 (2026-12-16), on top of engine 31 (PR 79, Meowth ex's Last-Ditch Catch). This is step 3 of
`docs/turn-order-and-resources-plan.md` ("draw-Supporter lines the engine can propose"). Results are under "Results"
below.

## The problem

Before engine 32 the engine gave a card in hand no value of its own. It scored the board each line leaves (`evalBoard`)
and looked two turns ahead (`evalDeep`). A held card counted only through next turn's outs (`outsFor`, engine 24): the
odds of a gust, Energy, a switch or an evolution for the follow-up attack. A held draw Supporter added its draws to those
odds. So:

| Situation | What the engine did |
|---|---|
| The player played Lillie's Determination | Engine lines got the cards it really drew. Lucky draws made the turn look good, unlucky ones bad. |
| The player held Lillie's and played Boss's Orders | The engine couldn't propose Lillie's, since it couldn't know what it would draw. |
| Meowth ex's Last-Ditch Catch (engine 31) | It never fetched a draw Supporter to play this turn (`wanted` gave them 0). |

## The idea

A draw Supporter is worth the average, over the hands it could draw, of the best way to finish the turn with that hand.
That value is in the engine's normal points, so a draw Supporter competes with Boss's Orders on equal terms, and the odds
do the weighting. No hand-set weight is needed.

## Decisions (Avin, 2026-12-16)

1. **Judge the choice, not the outcome.** A played draw Supporter is judged by its average over its possible draws.
   What the player did after drawing is judged on the real hand.
2. **Ship the label change directly.** No notes-only period. Afterwards, a review sample of the turns it moves goes to
   reviewers, with what they need to judge each decision themselves.
3. **Run in the background**, like the order check.

## As built

Code: `checkDrawSupporters` inside `reviewGame` (`src/engine/policy.ts`); types, the card reading (`drawCost`) and the
text in `src/engine/drawCheck.ts`; `orderCheckGame` (`src/engine/analyze.ts`) runs it with the order check, a turn at a
time, in the app's background worker (`src/orderWorker.ts`); `scripts/draw-check.ts` runs it on training games and
writes the review sample.

How a turn is checked:

1. **When.** Where the player played a draw Supporter, at that moment: the board and hand just before it (what they did
   earlier in the turn is fixed). Otherwise at the start of the turn. Not on the first turn of the game going first, or
   after a Supporter was already played.
2. **Which Supporters.** Each draw Supporter in hand (`supporterDraws` reads the draw count: Lillie's 6, or 8 at exactly
   6 Prize cards; Research 7; Iono one per Prize card; Judge 4; "draw until N"), and each one Meowth ex in hand could
   fetch with Last-Ditch Catch (with room on the Bench and the Ability unused). At most 3 (`DRAW.maxOptions`).
3. **Possible draws.** 16 hands (`DRAW.samples`) from the saved deck list, or one the meta guesser completes, less what
   the player could see (`deckPool`). Seeded per turn. Hands holding the same cards a line can use are merged.
4. **Cost first.** A Supporter whose cost takes the hand (Research discards it; Lillie's, Iono and Judge shuffle it away)
   is tried from the board as it is, and after the best 2 blind placements of commitments only (bench, attach, evolve,
   retreat, Rare Candy). A draw or search before it would use what it really found, which is hindsight. Meowth ex's
   options always bench it first.
5. **Best finish per hand.** `generate` plus the review's shortlist (`LOOK.top`), scored with `evalDeep`, with the
   Supporter spent. Iono and Judge's effect on the opponent's hand counts (`handDisruption`).
6. **Value.** The average over the hands, for the best placement. `beats` is the share of hands whose finish beats the
   best play without a draw Supporter by 15 points (`DRAW.edge`).
7. **The verdict.**
   - **Played one:** two gaps. The *finish gap* is how far the best review line that played the same Supporter (with the
     cards it really drew) beats the player's line. The *choice gap* is how far the best other choice beats the
     Supporter's average from the board as the player left it. Other choices: the same Supporter after other placements
     (evolve first, then Lillie's), another draw Supporter, or a play without one. A play without one counts only when it
     takes more Prize cards than the Supporter's finishes do on average (Boss's Orders for a Knock Out). The score has no
     term for the extra cards a draw gives beyond next turn's outs, so a quiet turn would otherwise rate "keep the hand"
     above drawing 8. The turn's gap is the larger of the two.
   - **Played none:** the best draw Supporter's average against the player's line. It can only raise the gap.
   - The label follows the usual gaps, the missed-KO floor and the blind-turn rules.
8. **What the player sees.** The check's sentence is the turn's first note, e.g. "Playing Lillie's Determination when you
   did was worth 326 points on average over its possible draws. Better: evolve Active Riolu into Mega Lucario ex and
   attach Basic Fighting Energy to Benched Riolu, then Lillie's Determination, worth 725 points." Where a draw
   Supporter is the engine's line, the plan reads "Lillie's Determination: draw 8 cards > Then the best play for what
   you draw (better than your line in 11 of 16 possible draws)".

### In the app

The first pass's labels don't change. The background worker (`useOrderCheck`) already runs when the app has a deck list
for the game (without one it skips, `drawSkipped: 'no deck list'`). When a turn finishes, its result replaces the turn's
label, gap, accuracy, plan, reason and notes, and the game's accuracy is worked out again (`GameScreen`). Results are
stored per game and engine version, as before.

### Limits

- The game list and the training pool still read the first pass's labels (`summaries.ts`, the dataset scripts).
- Cards a Supporter shuffles back aren't added to the cards it can draw (as in the order check).
- A finish can't use what the player's later searches found (Ultra Ball, Nest Ball): it plays from the hand at that
  moment plus the draw. This undervalues draw lines a little against a player line that searched.
- Team Rocket's Petrel and Transceiver don't fetch draw Supporters for this check; only Meowth ex does.
- The next-turn value of a draw Supporter kept in hand is still only `outsFor`'s. A weight-0 `drawNext` term (expected
  extra cards next turn) is the follow-up, for `tuning.ts` to fit.

## The review sample

`npx tsx scripts/draw-check.ts <prepared dir> --sample sample.json` picks up to 8 turns of each kind the check moved, one
per game, and 6 unchanged decoys:

- `should-have-drawn`: no draw Supporter played; one would have been worth more.
- `played-wrong-call`: the draw Supporter played cost points before the draw (wrong moment, or another play took more
  Prize cards).
- `played-right-call`: the first pass marked the turn down for what the draw brought; judged before the draw it was fine.

The page also carries ordinary turns, with no draw Supporter to play, so reviewers' blind ratings can tune the engine
beyond draw Supporters (Avin, 2026-12-16): `npx tsx scripts/handcheck-turns.ts <prepared dir> --out general.json --skip
sample.json` picks up to 8 turns of each engine label, one per game, from games not in the draw sample. Reviewers rate
those Best, Good, Inaccuracy or Mistake before they see the engine's rating.

Each item has what a reviewer needs to judge it blind: both boards and the hand at that moment, the cards the draw could
come from with their counts, the log lines of the turn, and the engine's verdict (hidden until answered).

## Results

Engine 32, 2026-12-16.

**Training games outside the regression set** (`scripts/draw-check.ts`, 419 games, 2,162 of the uploader's turns, guessed
deck lists):

- The check ran on 987 turns: 654 where a draw Supporter was played, 333 where one was held or Meowth ex could fetch one.
  2 turns skipped for want of a deck list.
- Labels moved on 124 turns (5.7%): 76 got a bigger gap, 48 a smaller one. By kind: 53 draw Supporters played at a
  cost before the draw, 27 turns that should have drawn, 44 draw Supporters the first pass had marked down for what they
  drew that were fine judged before the draw.
- Time per game, review plus the check: median 1.6 s, 90th percentile 4.4 s, slowest 18.5 s.

**Engine regression set** (`splits/engine-test.json`, 976 turns, `scripts/label-diff.ts --draw` against the first
pass): 52 labels move, 37 to a bigger gap and 15 to a smaller one. `fullbench-eval.ts` against the v31 baseline: no
change (it reads the first pass, which engine 32 leaves alone).

**Review sample:** 62 turns in the "Hand-check: rate the turns" page: 30 draw-Supporter turns (8 should-have-drawn,
8 wrong-call, 8 right-call, 6 unchanged decoys) and 32 ordinary turns (8 per engine label). The draw check's bar:
reviewers agree with at least 80% of the turns it moved.
