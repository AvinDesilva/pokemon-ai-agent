# Plan: judge turns on realistic draws

Status: proposal, nothing built. Written 2026-12-25 against `main` at b2902e5 (engine 42). Scratchy's round 1 review
(PR 146) is worked in.

Avin asked for it after a review said, in effect, "you should have drawn a better card". Avin's request: an audit, and a
logical step that looks at the turns the player could realistically get. It extends `docs/draw-supporter-plan.md` and
`docs/turn-order-and-resources-plan.md`.

## The problem

The turn: the player used N's Zoroark ex's Trade (discard a card, draw 2) three times, with Hilda between the second and
third, then attacked Electabuzz. It scored 6 out of 100. The engine's line, scored 100, played **one** Trade, "you get
Boss's Orders, Energy Retrieval", then used Boss's Orders to Knock Out Electivire. Nobody chooses what Trade draws.

The battle log settles what happened (replayed on engine 42: Mistake, 684 points behind, 6 out of 100):

- Trades 1 and 2 drew no Boss's Orders. **Trade 3 did, after Hilda had used the turn's Supporter.**
- Trade 3 only existed because of Hilda, which found the third N's Zoroark ex. So this player could never have drawn that
  Boss's Orders and played it in the same turn. The engine's line is impossible, not just unlucky.
- The other half of the gap is a second fault: the engine warned that Electivire "can hit Greninja ex for about 600". That
  600 is the damage of an attack made **later in the game**, against another Pokémon with a Weakness to it. With the log
  cut before Electivire's first Voltaic Hammer, the same turn is rated **Best**.

If Boss's Orders had come from Trade 1 or 2, the choice of Hilda could fairly be marked down. The review would then have to
say "you held Boss's Orders when you played Hilda", not "you get Boss's Orders".

This is the rating engine (`src/engine/`). The learned solver is off and isn't involved.

## Audit

### What is wrong

1. **A line gets the player's real draw, whenever it wants it.** `orderLine` (`src/engine/drawOrder.ts`) writes the
   player's draws into engine lines. It picks the first draw that has a card the line needs (`runFind`) and doesn't check
   which draws came before it. Reproduced with three Trades: a line whose only Trade comes first is handed the *third*
   Trade's Boss's Orders. In a real game that Trade draws the first Trade's cards.
2. **A line can use a later draw to undo an earlier choice.** The player attaches, draws, and the engine attaches
   elsewhere because of what the draw brought. Or the player plays one Supporter, then draws another, and the line plays
   the second instead.
3. **Only draw Supporters are judged fairly.** `checkDrawSupporters` (`policy.ts`) values Lillie's Determination by its
   possible draws. Draw Abilities (Trade, Run Errand, Flip the Script, Teal Dance) aren't covered. Its "finish" half
   still uses lines with the later real draws, so problems 1 and 2 are in there too.
4. **Next turn ignores draw Abilities.** `outsFor` gives next turn one draw plus a draw Supporter's. Two Zoroark in play
   mean up to 4 more cards, and the engine counts none.
5. **The opponent's damage is read from later turns.** `knowledgeBefore` (`knowledge.ts`) limits what the log taught about
   HP to the turn's start, but not what it taught about attack damage. For an attack whose damage the card data can't work
   out (Voltaic Hammer: 60 for each Energy discarded), `bestAttack` takes the highest damage seen in the *whole* game.
   `CLAUDE.md` forbids reading a later part of the log.
6. **The player's own deck is too.** Without a saved list, next turn's odds come from every card the whole game showed
   (`poolEnd` and `withUnshown`).

### What is already right

- Next turn is judged by odds (`outsFor`, `bestFollowUp`), never by the card the player went on to draw.
- `lineHand` counts the player's unused draws for every line, so a line isn't ahead just for skipping a bad draw. It is still
  hindsight, though an even one: step 3 replaces it with odds for both sides, and until then it is a stated exception.
- The opponent's reply uses card odds and what they had shown.

### How often

Fullbench training games outside the regression set: 2,185 games, 11,266 turns, first-pass review, no draw check,
measured with throwaway counting code on `main` at b2902e5.

| Count | Turns |
| --- | --- |
| Turns with a random draw | 6,680 (59%) |
| ... with two or more | 2,973 |
| Rated Inaccuracy or Mistake, where the engine has a better line | 3,032 |
| ... whose best line uses a card from a random draw | 1,283 (42%) |
| ... whose best line has problem 1 or 2 | **477 (16%)** |
| Turns that change rating band if lines with problem 1 or 2 are dropped | 463 (4.1% of all turns) |
| Turns that end with a draw Ability in play that can be used again | 6,349 (56%) |

How to read these:
- Problem 1 here means an earlier random draw was skipped. Problem 2 means a different Supporter, or a different Energy
  attachment, from the one played before the draw. Other undone choices (a retreat, a discard) aren't counted, so 477 is
  on the low side.
- Also counting lines that skip an earlier *search* gives 571, and 618 changed bands. A search shuffles the deck, so the
  next draw isn't the same cards either.
- Dropping a line is a stand-in for judging it by odds, so 463 is not a forecast. Some of these turns are real mistakes.
- The last row includes Abilities with a condition (Flip the Script needs a Knock Out), so it's an upper bound.
- Every row counts the same 11,266 reviewed turns. The logs hold 314 more turns of the player's: the opponent conceded
  during each, before the player attacked or ended the turn, so the review skips them.
- Problem 5, on a quarter of the same games (547 games, 2,813 turns): leaving out damage seen after the turn changes 50
  labels (1.8%), 31 of them to a milder one. Problem 6 wasn't counted.
- The bands come from the point gap alone, before the missed-Knock-Out rule.

## The rule

> **A choice is judged on what the player knew when they made it. A draw they hadn't seen yet counts as its possible
> cards, weighted by odds, for the engine's line and for the player's.**

The turn is cut into **stages** at each random reveal: a draw, a look at the top of the deck (Bug Catching Set), and a Prize
card taken before the attack. Each stage starts from the real board and hand at that moment:

```
start ── choices A ──> Trade ── choices B ──> Trade ── Hilda ──> Trade ── choices C ──> attack
└───── stage 1 ─────┘ └──── stage 2 ───┘ └───── stage 3 ─────┘ └────── stage 4 ──────┘
```

- **Stages with a draw still to come:** compare the average value of the player's choice with the average value of the
  best other choice, over the same sampled draws.
- **The last stage:** no draw is left, so compare real finishes with the real hand. This is today's review, started from
  the board after the last draw.
- **Impossible cards can't appear.** A stage starts from the real board, so a Hilda already played stays played, and a
  later Trade's cards aren't there yet. No list of special cases is needed.

For the turn above, the question at stage 3 becomes: both Trades are used and no Boss's Orders is in hand, so was Hilda the
best Supporter to play now? At stage 1 it is: how likely are two Trades to find Boss's Orders? With 2 copies among 30
unseen cards, one Trade finds one 13% of the time.

## Steps

One engine change per PR, each with its own `src/engine/changes/<slug>.md`.

### Step 0: never read later turns

- Give each attack damage in `Knowledge` its place in the log, as `hpFacts` has, and let `knowledgeBefore` drop the later
  ones. What the player's own attack does this turn still counts.
- Work out "discard any amount of Energy, N damage for each" from the card text and the Energy attached. Otherwise the
  threat of Voltaic Hammer would vanish instead of being judged fairly. The real threat was on the board: Electivire had
  three Energy, and Magmortar's Buddy Boost could attach more.
- Count the Energy an opponent's Ability in play can attach next turn (Buddy Boost), by the odds they hold it.
- Without a saved deck list, take the player's cards shown *up to the turn's end*, not the whole game's.

These are two PRs: opponent damage (the first three points), then the player's own deck.

As built in the first PR (`45`): other attacks that count what is in play or in a hand
(Storm Emerald, Rumbling Bees, Resentful Refrain) are read from the board too, since their threat also rested on damage
seen later. Counts the board can't show (coins, cards from the hand or the deck) still use the damage seen so far.

### Step 1: no impossible draws (first pass)

- Record each draw's place in the log on `Find`, and its kind (random, search, look) from `turnScript` (`order.ts`).
- In `reviewGame`, generate lines from each stage's real board and hand, instead of once from the start with everything
  the turn found. A line may use only cards held at its stage, and what its own searches can find.
- A line that needs a card from a draw still to come can't set the turn's gap or be shown as the best line. Step 3 brings
  it back, valued by odds.
- Mid-turn starts must know what is used up: Supporter, attachment, retreat, and **once-per-turn Abilities**, which
  `generate` doesn't track today (`abilitiesUsed` lists the whole turn's, not those used by a given moment).
- Apply the same rule to the "finish" half of `checkDrawSupporters` and to `promoteCheck`.
- **Wording:** a line starts at its stage: "After your second Trade, holding Boss's Orders: ...". The words "you get X"
  stay only for draws already made at that point.
- No extra rule is needed for a line that skips an earlier search: a later draw isn't there at its stage.
- **Known gap until step 3:** some real mistakes made before a draw get a milder label.

As built (`48`): the turn is cut at each random draw, each look at the top of the deck and each
Prize card taken before the attack (`Stage` in `reviewGame`). Energy that such a look attached straight from the deck
(Ruler's Roar) and draws set off by a card being attached (Enriching Energy) open a stage too. A turn's gap is the largest
over its stages, and every stage's line is compared with the player's whole turn. The promote check looks only at the
turn's start. A bench Ability that looks at the top of the deck is still assumed to hit in a line that uses it, as
before; step 3 can value it by odds.

The hand a line attacks with (Powerful Hand) is its own stage's hand, less what it plays and with what its own searches
bring (`handAfterFrom`); the hand their reply finds is the one `lineHand` ends with. A search a coin decides (Poké Ball)
is a random reveal too. The draw check's and the order check's own lines also start with the Abilities and damage boosts
already used gone (`spentBy`).

### Step 2: next turn counts draw Abilities

In `outsFor`, add the cards that draw Abilities on the line's own board would draw next turn:

- The draw count and conditions come from the card text: Active only (Run Errand), needs an Energy to attach (Teal
  Dance), needs a Knock Out (Flip the Script, weighted by the reply's Knock Out odds), costs a card (Trade).
- `lookAhead` already splits their reply into branches and removes a Knocked Out Pokémon, so the draws are counted per
  branch. Flip the Script counts only in the Knock Out branch. The case where they disrupt the hand (`outsFor`) needs the
  draws too.
- These draws count for Boss's Orders too, because an Ability doesn't use up the Supporter. A draw Supporter's don't.
- No new score term: it corrects the odds that `bestFollowUp` already uses. The look-ahead stays at two turns.

This is the "future turns" half of the request: a line that keeps two Zoroark in play gets credit for what they will
realistically find.

As built (`49`): `drawAbility` (`effects.ts`) reads the count and conditions, `abilityDraws`
(`policy.ts`) adds them up for the board left after the opponent's reply, and `outsFor` gives its odds per reply
branch. An Energy cost is met by an Energy held, by an Item that finds one (`energyItem`), or by the odds of drawing
one. The average number of draws is rounded to whole cards. Not counted: a Pokémon that could evolve into a draw
Pokémon next turn, the draw of a Pokémon that only moves up after a Knock Out (Run Errand), and that a card or Energy
paid for a draw is then gone. A Pokémon the player put back into the deck this turn to draw (Run Away Draw) doesn't
count for a line that keeps it: the player's own draw is judged by the cards that came, so odds against it would judge
luck. Step 3 judges the draw itself. The simulator's `planTurn` keeps its own odds, without these draws.

### Step 3: value draws by odds (background check)

Widen `checkDrawSupporters` into a check of every stage that ends in a random draw:

1. **Unseen cards:** the saved deck list, less what the player could see at that moment (`deckPool`).
2. **Choices tried:** the player's, the best few from `generate` with commitments only, "draw first", and "keep the
   Supporter". At most 4 a stage.
3. **Costs first.** Trade's discard is chosen before its draw: try the player's and the engine's best two.
4. **Two Trades in a row** are sampled one after the other. The second discard may use what the first draw showed, and
   nothing from the second. It is picked by one fixed rule (the card worth least to the hand at that point).
5. **Pick on one set of samples, score on another.** Choosing the best alternative and scoring it on the same samples
   favours it by luck. All choices share each set, seeded per turn. Start with 16 hands a set. When the gap is within two
   standard errors of a label boundary, go to 32, then 64. If it is still unclear, keep the milder label. The first PR
   reports the standard errors on training turns before these sizes are fixed.
6. **Each hand's value** is the best finish from there (`generate`, then `evalDeep`). A finish knows only the draws made so
   far. It never gets the player's real later finds, and a choice before the second draw can't see the second draw. So the
   order check's `level` can't be reused as it is: it adds the real later finds to each hand (`realLater`), and gives all
   sampled draws at once.
7. **The turn's gap** is the largest single stage gap, as `checkDrawSupporters` does with its two halves.
8. **What the player sees:** "Trade: draw 2 (finds Boss's Orders 13% of the time)", then "with it: ...; without it: ...".
   Never a named card as if it were certain.

Without a saved deck list, the cards come from a guessed list, with a note saying so (`turn-order-and-resources-plan.md`,
Decisions 3). The scripts do this today. The app can't yet: its background worker has no lists to guess from, so it skips
the draw check, and would skip this one, until those lists ship. Step 1's verdict stands there.

As built (`50`): `checkStageDraws` (`policy.ts`) judges each draw of an Ability or an Item in
turn, next to `checkDrawSupporters`, and `TurnReview.draw` carries both.

- **Scope.** Draws only. A look at the top of the deck and a search a coin decides keep step 1's verdict, and so does
  a draw of cards the player had put on top of the deck (Ciphermaniac's Codebreaking), which is no chance.
- **Choices tried.** Another card for Trade's discard (two); other ways to place cards blind before the draw, since the
  last play that wasn't a placement, such as a search (two); the draw before a Supporter played ahead of it; and no draw
  at all, from the board just before the draw and from where its stage began, so a Knock Out given up before the draw
  still counts. That last one counts only when it takes more Prize cards, as for draw Supporters, because the score has
  no term for the cards a draw adds beyond next turn's outs. The missed Knock Out rule applies to it, whatever the draw
  then gave. Not judged: a placement made before a search in the same stage, when it gave up no Prize card.
- **The player's own line** is one more finish on every hand that has the cards it used, so a line the engine can't
  fully read isn't marked down. It can only raise the player's value. Each hand scores it with that hand's own
  leftovers, never the cards really drawn, so where the engine finds the line too, the real draw changes nothing.
  Where it can't, a draw that brought the player such a line can make the verdict on the draw milder, never harsher.
- **Later draws.** The other draw Abilities in play that cost nothing or a card are sampled one after the other. Those
  that cost an Energy (Teal Dance) aren't, because `generate` already decides where the Energy goes.
- **Samples.** 16 hands to pick the best other choice, then 16 new ones to score it, up to 64 while the gap is within
  two standard errors of a label boundary. A choice clearly no better on the first 16 isn't scored again.
- **After the last draw** the finish is judged on the real hand, as before. A line from before a draw is no longer
  compared with what the player ended with after it.

### Verdicts on single steps (notes only)

Requested in ops#82 (2026-12-28), and built on engine 57. `checkSteps` (`policy.ts`) runs with
step 3's check and fills `TurnReview.steps`. The review page lists the steps that cost points, with the better choice,
only after the player has rated the turn. No label, gap or score reads it. Your own line is marked there and on the split screen. A doubt that only comes up during a turn doesn't silence it, as it doesn't keep the turn from being rated.

- **Cost of a step** = the best finish from the board before it, less the best finish from the board after it, with only
  the hand held at that moment. A step is marked above 15 points (`STEP.edge`). What the player went on to do counts for
  every earlier step too, so one mistake is marked once.
- **After the last draw** both finishes use the real hand. All the marks together never add up to more than the review's
  own best line from there gains over the player's.
- **Before a draw** both finishes are averaged over the same sampled hands: 16 to pick the better choice, 16 new ones to
  score it. The difference must clear 15 points by two standard errors. The real draw changes nothing. The draws of
  Abilities and cards in the log are covered. A run of steps that ends at a Prize card or a look at the deck isn't graded.
- **An attack** is worth at least what the engine expects of it, so a missed coin flip or a bad card turned up costs
  nothing.
- **On 122 turns of 24 training games** (never the held-out set), measured 2026-12-28 on engine 57: 22 turns got marks,
  28 marks in all. Every label, gap and score stayed the same.
- **Quiet** on the first turn of the game, on a turn that starts on an uncertain board or has a TCG Live bug, and on a
  turn rated Best, where a
  costly step would contradict the label. Never graded: the draws, random searches, Stadiums, Abilities that aren't
  attacks, and Trainers the engine doesn't play.
- **Limit.** A step before a draw can cost more than the turn's gap: the gap is about how the turn went, the cost about
  what the step gave up on average. A mistake in a turn that is still rated Best isn't shown.

## Limits

- **Order-only differences stay notes.** Avin decided on 2026-12-08 that order verdicts don't change labels
  (`turn-order-and-resources-plan.md`, Decisions 1). If the better choice plays the same cards in another order, step 3
  writes a note and leaves the label.
- Searches keep what the player really found when a line makes the same search. A search is a choice, not luck.
- Coin flips are already averaged where the engine models them.
- Two turns ahead stays the limit. A third would mostly multiply guesses.

## Tests

**Scenario tests** (in the style of `policy-absol.test.ts`):
0. This game, with player names anonymised: the third Trade's Boss's Orders is in no line, and cutting the log after the
   turn doesn't change the turn's verdict.
1. Three Trades, Boss's Orders in the third, Hilda before it: no line plays that Boss's Orders, and Hilda isn't a Mistake
   because of it.
2. The same, with Boss's Orders in the first Trade: the Knock Out line is still found, and says the card was held.
3. A line with one Trade never gets the second or third Trade's cards.
4. Attach, then draw a better Energy: attaching first isn't marked down by the real draw.
5. A Knock Out available with cards held from the start is still a missed Knock Out.
6. A once-per-turn Ability used in an earlier stage isn't used again. A second copy's still is.
7. Two lines that differ only in keeping a Zoroark in play: next turn's odds are higher for the one that keeps it.

**The cut test (step 0).** Cut a log right after a turn. The opponent's threat against that turn must not change. Any
difference is something read from later. Two differences are allowed, because both players could see the answer at the
table: which printing a Pokémon in play is, and which of two same-named copies did something.

**The re-deal test (step 3).** Swap a draw's cards for others from the unseen pool. The verdict on every stage *before*
that draw must stay the same. In step 1 only the lines offered before the draw stay the same: the player's own score still
includes the real draw.

**On training games** (`trainingGames`; the held-out bundle is never read):
- Step 0: run the cut test over a sample of games.
- Step 1: count the lines shown that use a card before it was drawn. It must be 0.
- Each step: a label diff on training games, and 30 moved turns read by hand, drawn from every direction of change.
- Regression set: a report only, no tuning on it.
- Speed: the first pass at most twice as slow (turns average 1.0 random draws). Step 3 reports median and 90th percentile
  per game, and runs in the background.

## Impact on other parts

| Part | Impact |
| --- | --- |
| Labels, best lines, accuracy | Every step changes them. Saved summaries are rebuilt by the new engine version. |
| Learned solver | Labels aren't training targets (`gameRows` uses the game's result). Steps 0 and 2 change look-ahead inputs under the same names, so those PRs raise `SOLVER_SCHEMA`: an old model must not get new inputs. Every new engine version also means a new held-out list and a stage 1 refit. Each PR reports rows kept and changed. |
| Simulator | No rule or bot change planned. `planTurn` shares `generate`, so each PR checks its lines stay the same. |
| Hand-check answers | Saved with the engine version they were given against. Turns whose best line changes need a fresh look. |
| PR 143 (attack bonuses) | Changes the same damage code as step 0, so step 0 starts after it merges. |

## Order and size

| Step | Ships | Why here |
| --- | --- | --- |
| 0 | First | Clear bugs against a standing rule, and every later number depends on them |
| 1 | Second | Removes the impossible lines, and gives the stages step 3 needs |
| 2 | Third | Small, separate, and step 3's finishes use it |
| 3 | Last | The largest and slowest part |

## Decisions for Avin

1. **Ship step 1 before step 3?** Recommended: yes. Until step 3, some real mistakes are rated too kindly, which is better
   than blaming luck.
2. **Largest stage gap, or the sum of all?** Recommended: the largest. A sum adds up small sampling errors, and it would
   rate long turns worse.
3. **Should next turn's draw Abilities change labels directly?** Recommended: yes, as next turn's odds did in engine 24.
