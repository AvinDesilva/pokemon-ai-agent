# Plan: card order, unknown draws and saving resources

Status: approved plan (PR 58). Step 2 is built (see "Step 2 as built" below). Written 2026-12-07 against main at engine 22.

## The problem

The engine scores the board at the end of a turn, plus a look-ahead of two turns (`evalBoard`, `lookAhead` and
`evalDeep` in `src/engine/policy.ts`). It never scores *how* the turn got there. Five things skilled players weigh are
therefore invisible to it:

| # | Gap | Example of a turn it gets wrong today |
|---|---|---|
| 1 | **Order within a turn.** Draw or search before committing. | Attaching to the Bench Pokémon, *then* playing the draw Supporter and drawing the Energy the Active needed. |
| 2 | **Value of unknown draws.** | A draw Supporter is worth only the cards it actually drew, so a draw Supporter that whiffed scores the same as not playing it. |
| 3 | **Deck thinning.** | Searching out Pokémon you don't need makes next turn's draws more likely to hit, which nothing rewards. |
| 4 | **Play safe cards first to see more.** | Ultra Ball discarding two cards before Nest Ball and the draw Supporter showed which cards were spare. |
| 5 | **Saving resources for later turns.** Only a held gust counts today (`gustNext`). | Spending the last Switch, the second Energy Retrieval or the last copy of a Supporter on a turn that didn't need it. |

Gaps 1, 2 and 4 are one problem: the value of information inside a turn. Gaps 3 and 5 are a second problem: what the
hand and deck you leave behind are worth next turn. The plan treats them as two parts.

## Step 0 results (2026-12-09)

`npx tsx scripts/order-patterns.ts <prepared dir>` counts the patterns on the value model's training games less the
engine regression set: 419 games, 2,218 of the uploader's turns. The held-out test bundle is not read. These are raw
patterns. Whether waiting was worth anything on a turn is for the engine to say in step 2.

| Pattern | Count |
|---|---|
| Turns with a draw or search (reveal) | 1,855 of 2,218 turns (84%) |
| Reveals per turn: 0 / 1 / 2 / 3 / 4 / 5+ | 363 / 468 / 499 / 386 / 239 / 263 turns |
| Turns with a commitment before the turn's last reveal | 1,509 of the 1,790 turns that have both (84%); 68% of all turns |
| Turns where every reveal comes before any commitment | 281 of 1,790 (16%) |
| Turns whose only commitment is a discard or whole-hand cost | 16 (left out of the two rows above) |
| Turns with Energy attached before a reveal | 801 (43% of turns with a reveal) |
| Turns with any discard or whole-hand cost (Ultra Ball, Earthen Vessel, Lillie's, Judge) before a pure reveal | 628 (34%) |
| Whole-hand cards played (plays, not turns): Lillie's Determination 560, Judge 103, Unfair Stamp 63, Carmine 17, Lucian 8, Larry's Skill 1 | 752 |
| ... plays that shuffled or threw away an Item or Basic Pokémon that could perhaps have been played first | 499 (66%), an upper bound |
| ... plays before any attachment that shuffled or threw away a Basic Energy | 56 |

What this means for the plan:
- **Part 1 will run on most turns.** 68% of all turns (84% of turns with both) put a commitment before a reveal, so the cost estimates in "Cost and
  speed" apply to most turns, not a few. The background check in the app is needed.
- **Deep chains are common.** 40% of turns have 3 or more reveals and 12% have 5 or more. A fixed limit of 2 would
  have cut off 40% of turns, which supports deepening until the verdict stops changing.
- **The raw rate is not the gate.** Players draw first on only 16% of these turns, but most early commitments don't
  matter (benching a Basic before Buddy-Buddy Poffin). The 50% gate is measured only on turns the engine flags at
  over 60 points, once step 2 exists.
- **Lillie's Determination is the main whole-hand card** in this format (560 of 752 plays). It shuffles the hand back rather than
  discarding it, so playing Items first matters less than with Research. Those cards can still be drawn later.
- **Not measured yet:** last-copy discards. They need deck lists (decision 3), so they are counted with Part 2.

## Ground rules

These come from the roadmap (`docs/engine-evaluation-roadmap.md`) and the project's earlier decisions.

- **Judge on what was knowable.** A line that draws or searches can't know what it will find. Today a line that plays
  the same draw Supporter you played gets the cards you actually drew. That is fine for comparing end boards, but it is
  hindsight for judging order. Order must be judged over *possible* draws, never over the real one.
- **New terms start at weight 0.** They appear as notes first. Labels change only when `tuning.ts` fits a weight and
  Avin adopts it.
- **One step, one PR, one new `ENGINE_VERSION`** (numbered at merge since 2026-12-19, `docs/engine-versions.md`). Each PR includes an eval against the last baseline.
- **Held-out data stays held out.** See "How to test" below.

## Part 1: information within a turn (gaps 1, 2 and 4)

### Idea

Split each turn into **commitments** and **reveals**.
- **Commitments** can't be taken back and spend options: the Energy attachment, evolving, benching, retreating, a
  discard cost (Ultra Ball, Professor's Research), and the attack.
- **Reveals** add cards to your hand or show you cards: draw Supporters and draw Abilities, searches (Nest Ball, Poffin,
  Ultra Ball's search half, Arven), looking at the top of the deck, and taking a Prize card.

A turn's value with a reveal in the middle is an average. For each hand the reveal *could* have produced, take the best
finish of the turn, then average over those hands. If a commitment came *before* the reveal, it is fixed in every one of
those hands. Otherwise the line can pick a different commitment per hand. The difference between the two orders is the
**value of waiting**. When it is large and you committed first, the order was a mistake, even when the real draw
happened to work out.

### How the engine does it

1. **Turn script.** Read the player's actual sequence from the log as a list of steps, each tagged *commit* or
   *reveal*. The reader already has every event in order (`reviewGame` walks `evs`). This step only labels them.
   `effects.ts` (`handOnly`, `tutor`, `energyAccel`) already says which cards only draw or search.
2. **Possible draws.** At each reveal, build the cards you couldn't see from `deckPool` (line 1997). It already removes
   your board, discard, known hand and known Prize cards. Draw K hands from it. Draw Supporters take K random cards.
   Searches take the best card per target, as `searchVariants` already does, so they need no sampling.
   - Use a fixed seed per turn, so a review always gives the same answer.
   - Start with K = 16. Hypergeometric odds (as in `ownGustOdds`) are exact for single questions like "do I hit an
     Energy?", so use them where one card decides the line, and sampling only where a combination does.
3. **Best finish per hand.** For each sampled hand, run the existing `generate` + `evalBoard` shortlist on the turn
   from that point, with the commitments already made held fixed. This is the costly step.
4. **Value of waiting.** Compare (a) your order: commitments fixed, averaged over hands, with (b) the reordered turn:
   reveals moved before the commitments that don't need to come first, averaged over hands. Commitments that must come
   first stay first: the Supporter that needs a discard, an evolution an Ability needs, or Energy that pays for the
   search. Both scores are in the engine's normal points, so the order gap sits beside the line gap.
5. **What the player sees.**
   - First version: a note only, such as "Playing Research before attaching would have let you choose the attachment
     after seeing 7 cards. In about 6 of 16 possible draws a different attachment was better."
   - Then a weight-0 term (`orderGap`) that `tuning.ts` can fit.
6. **Draws with unknown results (gap 2).** The same averaging values a draw Supporter by what it *could* find. A line
   that plays Research is scored as its average over hands, not as the one hand you got. An engine line that plays a
   draw Supporter you didn't play becomes possible for the first time (today `generate` can't value one). That is a
   real label change once a review sample agrees: it can make "you should have played Research instead of Boss" a valid verdict.
7. **Safe-first (gap 4).** This needs no extra machinery. Ultra Ball's discard is a commitment and Nest Ball's search is
   a reveal, so step 4 already finds that Nest Ball → draw → Ultra Ball beats the reverse. The note names the card to
   play first.

### Limits we accept

- **Opponent reveals** (their Judge, Iono-like shuffles) are already handled by `oppDisruption`. They stay as they are.
- **Coin flips** are already averaged where the engine models them. No change.
- **Draws the log never names**, such as a hidden hand refresh on a line you didn't play, are modelled only by the
  sampled hands, which is correct.
- **Deep chains** (draw → search → draw → attach) are handled by searching deeper only while it pays (next section),
  not by a fixed limit.

### How deep to look: deepen until the verdict stops changing

Avin chose (2026-12-08) not to fix a number of reveals. The engine looks as deep as is worthwhile and stops when going
deeper no longer changes the outcome. This is iterative deepening:

1. **Depth 1.** Sample hands only at the turn's first reveal. Every later reveal is valued the way it is today, with
   the cards it really found. Work out the order verdict: the best order, the value of waiting, and the note.
2. **Depth d+1.** Also sample at the next reveal, inside each hand from depth d. Work out the verdict again.
3. **Stop** when both hold between depth d and d+1:
   - the verdict is the same: the same best order, and the note would say the same thing;
   - the value of waiting moved by no more than 15 points. That is the Best gap (`LABEL_GAPS.best`), the smallest
     difference the engine already treats as meaningful.
4. **Stop anyway** at the turn's last reveal, because nothing deeper exists. There is no time limit (Avin,
   2026-12-09): in the app the search runs in the background until it finishes (see "Cost and speed").

Every review records the depth it stopped at. Step 1's eval reports how deep turns go: how many stop at depth 1, 2, 3
and more. If most turns stop by depth 3, that confirms Avin's guess that deeper
search rarely changes anything.

Deeper levels multiply the work, so they get cheaper samples:
- **Merge equal hands.** Two sampled hands that hold the same useful cards (the cards some line can use) give the same
  answer, so they are scored once and weighted by how often they came up. Most hands collapse into a few groups.
- **Fewer samples deeper down.** K = 16 at the first reveal, then 8, then 4.
- **Exact odds where one card decides**, as in `ownGustOdds`, instead of sampling.
- **Skip what can't matter.** A reveal after the last commitment of the turn can't change an order verdict, so the
  engine doesn't search below it.

## Part 2: what you leave for next turn (gaps 3 and 5)

### Idea

Today the look-ahead (`bestFollowUp`) asks "can you attack next turn?" with two hand inputs: one more Energy, and the
odds of a gust (held, or drawn by `ownGustOdds`). Widen that to **next turn's outs**: the odds that your hand at the
end of this turn, plus next turn's draw, gives each card the follow-up needs.

### How the engine does it

1. **Hand left by each line.** Each candidate already records `uses`. The hand a line leaves is `res` less `uses`, plus
   what it drew or searched. With Part 1, that is an average over sampled hands.
2. **Deck left by each line (gap 3).** `deckPool` less what the line searched out. The outs are hypergeometric over
   *this* pool, so thinning raises the odds of hitting by itself. No separate thinning term is needed.
   Expect a small effect, which is right: thinning matters most late in the game and for one-of cards.
3. **Outs the follow-up needs.** Generalise `gustNext` to a list, each with held/draw odds:
   - a gust (today);
   - a switch or retreat for the follow-up attacker (`escapeOdds`, already for the opponent);
   - the Energy it is missing, by type (today one Energy of any kind you play);
   - the Evolution card it is missing (Rare Candy plus the Stage 2);
   - a draw Supporter for next turn (the roadmap's `supporterNext`).

   Each out scales the follow-up attack it enables, exactly as the gust odds do now. Nothing new is scored on its own.
4. **Last copies.** The last-copy note (`copiesLeft`, `neededBy`) becomes a cost: discarding the last copy of a card
   the deck needs removes its out from every later turn. It starts as a weight-0 term, `retention`, from Phase E of
   the roadmap.
5. **Risk to the hand.** A held card is only worth something if it survives their turn. `oppDisruption` already gives
   the odds of a hand refresh and its draw count. Held outs are discounted by it, as the held gust is today.

### As built (engine 24, step 1)

- `Outs` in `policy.ts` carries the gust, switch, Energy (per Basic kind the user plays, plus any Special Energy held or
  left in the deck), Evolution (per Pokemon name: the next stage, or the Stage 2 with Rare Candy) and draw-Supporter odds.
  `bestFollowUp` weighs each follow-up attack by the odds of what it needs; when the user lacks it, the same Pokemon's
  attack without it counts instead. A switching Ability in play (Pecharunt ex) brings a Benched attacker up for free.
- **The hand a line keeps** is the user's real hand at the end of the turn, adjusted by how the line's board and Trainers
  differ from the user's. Not `res` less `uses`: `res` holds both the hand a draw Supporter shuffled away and what it
  drew, and `uses` leaves out the Pokemon and Energy a line plays. A card that drew or searched counts as played by both.
- **The deck it leaves** is `deckPool` less what a search line found, plus what the user's own search found and the line
  didn't. Without a saved deck list, `deckPool` holds only cards the game showed, so the unknown cards it can't account
  for are filled in like the shown ones (`withUnshown`, at most 4 copies of a name). Decision 3's guessed list should
  replace this once Part 1 builds it.
- **Draw Supporter** (`supporterDraws` in `effects.ts`): its draws add to every out but the gust, by the odds of having one.
- `retention` (ADDED, weight 0, unit 40): minus the last copies of needed cards the line discarded. Only the user's own
  line discards today, so engine lines score 0 on it.

### Limits we accept

- The look-ahead stays two turns. Saving a card for three turns from now is valued only through `retention`.
- The outs list is fixed and hand-written. A learned value of the whole hand waits for the solver (below).

## Can the simulator do this with rollouts?

Not yet. Reconsider after the rules-check thread ("Check simulator rules against real games") reports.

- **For:** `src/sim` plays whole games with real rules, and `sampler.ts` (`determinise`) already re-deals hidden cards
  fairly. Rollouts from a turn's board would value order, draws, thinning and saved cards all at once, with no
  hand-written outs list.
- **Against, today:**
  - **Card coverage.** `src/sim` knows the cards of 7 decks. The fullbench games use far more, and a rollout needs every
    card in both decks.
  - **Board import.** Nothing yet turns a replayed TCG Live board (`Snapshot`) into a simulator state.
  - **Playout quality.** The scripted bots deck out in 51% of games, against 0% of real games (realism baseline,
    PR #44). A rollout is only as good as the players in it.
  - **Speed.** Hundreds of whole games per decision is far slower than the engine's two-turn look-ahead.
- **Recommendation:** build Parts 1 and 2 inside the engine, where they are cheap and testable. Reuse one piece of the
  simulator now: share the hand-sampling code with `sampler.ts`, so both sample hidden cards the same way. Use rollouts
  later as a **cross-check** on a small set of turns for the decks the simulator covers. Where rollouts and the engine
  disagree on an order verdict, read the turn. In the long run, the learned solver's value (`learned-solver-aws`)
  could replace the hand-written outs list.

## How to test, without touching held-out data

| Set | Use in this work |
|---|---|
| `splits/test.bundle.json` (110 newest games; 471 games of 2026-12-15 to 12-19 since the 2026-12-19 re-cut) | **Never.** The value model's held-out set. Not read by any step here. |
| `splits/engine-test.json` (177 games; 171 Standard ones kept by the 2026-12-19 re-cut; compare a report with a baseline made before it over the 171 shared ids only, or save a new baseline) | Regression report only: run `fullbench-eval.ts` against `engine-baseline-v22.json` after each PR. Never pick thresholds, K or weights by looking at it. |
| Training games outside `engine-test.json` | Development: measuring, picking K, finding examples. |
| Hand-built scenario tests | One per behaviour, in the style of `policy-absol.test.ts`. They check direction, not size. |
| Stronger-player review page (the Mistake hand-check page) | A sample of order verdicts goes to reviewers before any weight is adopted. |

Measurements on each PR:
1. **How common the pattern is.** This is step 0, before any engine change: a script counts training turns with a
   commitment before a reveal, and turns that discard the last copy of a needed card. If a gap almost never happens,
   it drops down the list.
2. **Do skilled players agree?** fullbench uploaders are keen players. Count how often they draw before committing
   when the engine says waiting was worth something. If they mostly do, that supports the feature. If they mostly
   don't, our value-of-waiting is probably overstated.
3. **Label moves** against the v22 baseline, listed per turn, as in earlier PRs.
4. **Speed:** review time per game before and after.

## Expected label impact

These are guesses until step 0 measures the patterns.
- **Part 1, as notes:** no label change. Notes on a sizeable share of turns, since most turns play a draw or search card.
- **Part 1, the draw-Supporter line (step 6):** notes at first, then the first real label change once a review sample
  agrees. Some turns move from Best to Good or
  Inaccuracy where a draw Supporter beat the attack you made. A few Mistakes move the other way, where your draw
  Supporter whiffed but was the right play.
- **Part 2:** a small shift. It mostly separates lines that tie today, such as which of two Switch cards to keep, or
  whether to bench now or hold. The biggest effect is late in the game, near the last copies of key cards.
- **Weights:** `orderGap` and `retention` stay at 0 until enough labeled turns exist to fit them (`engine-tuning.md`).

## Cost and speed

- **Part 1:** depth 1 runs the shortlist once per distinct sampled hand, at most K = 16 times. Each deeper level
  multiplies that by its own sample count (8, then 4) before equal hands are merged. Without merging, depth 3 would be
  up to 16 × 8 × 4 = 512 times the current cost on that turn. Merging equal hands and stopping early should keep
  most turns far below that. Step 1 measures the real cost before any deeper level is switched on in the app.
  - Mitigations: sample only turns where a commitment comes before a reveal. Use exact odds where one card decides.
    Reuse results across samples that draw the same useful cards.
  - Today's speed, measured 2026-12-09 on 13 real games: a full review takes 0.1 to 4 seconds per game, usually
    under half a second. A phone is likely 2 to 3 times slower.
  - **In the app (Avin, 2026-12-09: no time limit):**
    - Labels and lines appear as fast as today. The order check is not part of that first pass.
    - Order notes then fill in in the background, in a web worker so the page never freezes. Turns most likely to have
      an order problem go first: a commitment before a reveal.
    - The page shows progress ("checking order: turn 5 of 12"). The check runs until every turn is done.
    - Finished results are saved with the game in the browser's storage, so a game is checked once per engine version.
  - **In scripts:** `fullbench-eval` and the dataset scripts run the full check on every turn. Unit and app tests keep
    it off by default, like `analyze({ checkWorlds })`, since app tests have timed out before.
- **Part 2:** cheap. It is a few more hypergeometric odds per shortlisted line.

## Order of work

| Step | PR | What | Changes labels? |
|---|---|---|---|
| 0 | script only | Measure how often each gap happens in training games | No |
| 1 | engine +1 | Next-turn outs (Part 2, items 1 to 3, 5), replacing the gust-only odds | Yes, small: eval, Avin checks ~10 moved turns |
| 2 | engine +1 | Turn script (commit/reveal tags), sampled hands with deepening, background order check, the order note (hidden until the gate passes), depth report | No |
| 3 | engine +1 | Draw-Supporter lines the engine can propose (step 6), plus safe-first notes. Built in engine 32 as the draw-Supporter check: see `docs/draw-supporter-plan.md` | Yes, in the background check (Avin, 2026-12-16) |
| 4 | engine +1 | `orderGap` and `retention` as weight-0 terms for the tuner | No |
| 5 | later | Rollout cross-check with the simulator, once the rules check and card coverage allow | No |

Part 2 goes before Part 1 (Avin, 2026-12-09): it is small, changes labels at once, and Part 1 scores each sampled hand
with the look-ahead Part 2 improves, so building Part 1 first would mean re-running its gate and review samples. No
stronger reviewers are available yet, so starting Part 1's review clock early gains nothing.

Step 0 takes about a day. Each later step is roughly a week, including the eval and a review sample.

## Step 2 as built

Code: `src/engine/order.ts` (tags, sampling, deepening, note text), `checkTurnOrder` inside `reviewGame` in
`src/engine/policy.ts` (the scoring), `orderCheckGame` in `src/engine/analyze.ts` (a whole game, a turn at a time),
`src/orderWorker.ts` and `src/useOrderCheck.ts` (the app's background run), `scripts/order-check.ts` (training-game
numbers and the gate). The review runs it only when asked (`analyze(..., { order })`), so labels and test speed don't
change.

How a turn is checked:
1. **Turn script.** `turnScript` tags each of the player's top-level steps up to the attack: commit (attach, Tool,
   evolve, bench, retreat, Stadium, other Trainers and Abilities), reveal, or mixed (a reveal with a cost). Reveals say
   how they find cards: `draw` (random), `search` or `look` (chosen), read from the card text.
2. **Which draw and which commitments.** The first random draw with a run of movable commitments (attach, Tool, evolve,
   bench, retreat) right before it: the player committed first. Else the first draw with movable commitments right
   after it, made with cards already held before it: the player drew first. A commitment the draw needs stays put (the
   Pokemon whose Ability draws). A commitment the draw's cost would have taken (Research's discard, Judge's shuffle) leaves
   no same-cards alternative, so that draw isn't checked (Decisions 6: cost first).
3. **Sampled hands.** From the saved deck list, else the meta guesser's completion of the cards the player had shown by
   then (Decisions 3), less what they could see (`deckPool`). The draw takes as many cards as it really drew. Seeded by
   game and turn. Hands that hold the same cards a line can use are merged and weighted.
4. **Both orders.** Drawing first: for each hand, the best finish from the board before the commitments, which must
   still play the same cards (they may go elsewhere). Committing first: the same cards placed blind, before the draw: the
   player's own placement and the two others `generate` finds for just those cards; the one best on average is
   that order's value. Drawing first may also take any of those placements per hand, so the value of waiting is the
   value of choosing after seeing, and can only be negative through a cost (the hand you could have used first). Each
   finish is `generate` plus the review's own shortlist (`LOOK.top` by `evalBoard`, one per plan), scored with
   `evalDeep`, so order points sit beside line points.
5. **Deepening.** Depth 1 samples that draw; later draws (before the turn's last commitment) keep what they really
   found. Each deeper level also samples the next draw (16, then 8, then 4 hands). Stop when the verdict holds and the
   value moved 15 points or less, or at the last draw. `TurnReview.order` records every level.
6. **Notes.** Over 60 points a note on the turn, from 15 to 60 a "small edge" in the turn's detail (`OrderNote`,
   `OrderDetail` in `Panels.tsx`). Both stay hidden while `ORDER.ship` is false (the gate). With it off, `?order=1` in
   the address turns the background check on for testing.

Results at engine 25 (on top of the next-turn outs, PR 64), all 419 training games, guessed deck lists
(`scripts/order-check.ts`, 2026-12-09):
- 580 turns checked: the player committed first on 310, drew first on 270. Search stopped at depth 1 on 463, depth 2
  on 116, deeper on 1.
- 16 turns would show a note (over 60 points), 22 a small edge in the detail, 542 nothing.
- **Gate: passed.** On the 38 turns where drawing first was worth over 60 points, the player drew first on 22 (58%).
  `ORDER.ship` is on. The 16 turns where they didn't are listed in the project files
  (`fullbench_battle_logs/order-check/gate-engine25.json`): mostly a draw Ability (Dudunsparce, Mega Kangaskhan ex's
  Run Errand, N's Zoroark ex) used after attaching or retreating.
- Reading the biggest flags of the first two runs found three bugs, fixed before this run: a retreat's board read
  before its new Active was named, a draw's own board change (Run Away Draw) applied to one order only, and the two
  orders' searches missing each other's lines. Committing first now only wins through a cost.
- Speed: median 2.8 s a game (review plus check), 90th percentile 33 s. Two games take about 25 minutes: big hands
  with Energy Switch and Crispin make each finish slow.
- Engine-test regression (177 games) against the v24 baseline: labels unchanged, nothing worse.

Limits of this version:
- Only random draws are sampled. Searches and look-at-the-top cards (Pokégear, Bug Catching Set) keep what they really
  found in both orders.
- Cards a whole-hand cost shuffles back into the deck aren't added to the sample pool (a few cards in a deck of dozens).
- Mid-turn starts know the turn's Supporter, Energy attachment and retreat are spent, but not which once-per-turn
  Abilities were already used.
- The app has no meta lists, so without a saved deck list the app skips the check (`orderSkipped: 'no deck list'`).
  Scripts build meta lists from training-game deck floors (`scripts/order-check.ts`). Shipping meta lists to the app is
  a follow-up.
- The worker carries its own copy of the card data (about 975 kB), fetched only when the check runs. The single-file
  build can't start a worker from disk and says so.

## Decisions (Avin, 2026-12-08 and 2026-12-09)

1. **Order verdicts are notes only** until stronger players have checked a sample and agree. Only then can `orderGap`
   be fitted and change labels. This plan applied the same rule to the draw-Supporter lines in step 2, since they come
   from the same sampled hands. Changed for draw Supporters (Avin, 2026-12-16): they change labels when they ship, and
   a review sample of the turns they move goes to reviewers afterwards (`docs/draw-supporter-plan.md`).
2. **No fixed limit on reveals.** The engine deepens until the verdict stops changing (see "How deep to look").
3. **Which cards the sampled draws come from.** With a saved deck list, that list (exact). Without one, a list the meta
   guesser completes (`src/meta/guess.ts`, run on the player's own seen cards), and the note says it is based on a
   guessed list and suggests saving the deck list. Today's fallback (every card the game ever showed) is not used:
   it leaks later turns and can never draw a card that never appeared.
4. **Note threshold.** An order note shows on the turn when the value of waiting is over 60 points (the Good gap).
   From 15 to 60 it appears only in the turn's detail, as a small edge. Under 15, nothing.
5. **Same cards only.** The order check reorders exactly the cards the player played, and may retarget the same card
   (the same Energy onto another Pokémon). Playing different cards stays the line verdict's job. Note wording:
   "Same cards, better order: play Research first, then attach."
6. **Cards that commit and reveal** (Ultra Ball, Professor's Research, Iono-style shuffles) split into their cost and
   their reveal, read from the card text in `effects.ts`. The cost always comes first and is a commitment that spends
   what it discards. This one rule covers "use your hand before Research" and "Nest Ball before Ultra Ball".
7. **Ship gate for order notes.** Step 0 and step 2 count fullbench training turns the engine flags at over 60
   points, and how often the player drew or searched first anyway. If players follow the engine's order on at
   least half of them, the notes ship. If not, they stay hidden: read 20 disagreeing turns for the pattern, and send
   a sample to the stronger-player review page. They ship once the cause is fixed or reviewers side with the engine.
8. **Part 2 changes labels directly**, like earlier engine versions: eval against the baseline, list the moved turns,
   Avin checks about 10, merge. `retention` still starts at weight 0.
9. **Order of work:** Part 2 before Part 1 (see "Order of work").
10. **No time limit** on the order check in the app; it runs in the background until done (see "Cost and speed").
