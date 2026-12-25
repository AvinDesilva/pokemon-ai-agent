# Plan: judge turns on realistic draws

Status: proposal, nothing built. Written 2026-12-25 against `main` at b2902e5 (engine 42). Avin asked for it after a review
said, in effect, "you should have drawn a better card". Avin's request: an audit, and a logical step that looks at the
turns the player could realistically get. It extends `docs/draw-supporter-plan.md` and
`docs/turn-order-and-resources-plan.md`.

## The problem

The turn: the player used N's Zoroark ex's Trade (discard a card, draw 2) three times, with Hilda between the second and
third, then attacked Electabuzz. It scored 6 out of 100. The engine's line, scored 100, played **one** Trade, "you get
Boss's Orders, Energy Retrieval", then used Boss's Orders to Knock Out Electivire. Nobody chooses what Trade draws.

The battle log isn't at hand, so it isn't known which Trade drew Boss's Orders. The two cases need different answers:

| Boss's Orders came from | What the player knew | Fair verdict |
| --- | --- | --- |
| Trade 1 or 2, before Hilda | They held it when they chose Hilda | The choice can be marked down. The review must say "you held Boss's Orders when you played Hilda", not "you get". |
| Trade 3, after Hilda | Hilda had used the turn's Supporter | Not a mistake because of that card. Hilda is judged by what the Trades *could* have drawn. |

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

### What is already right

- Next turn is judged by odds (`outsFor`, `bestFollowUp`), never by the card the player went on to draw.
- `lineHand` counts the player's unused draws for every line, so a line isn't ahead just for skipping a bad draw.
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
| Turns that end with a draw Ability in play that can be used again | 6,563 of 11,580 turn ends (57%) |

How to read these:
- Problem 1 here means an earlier random draw was skipped. Problem 2 means a different Supporter, or a different Energy
  attachment, from the one played before the draw. Other undone choices (a retreat, a discard) aren't counted, so 477 is
  on the low side.
- Also counting lines that skip an earlier *search* gives 571, and 618 changed bands. A search shuffles the deck, so the
  next draw isn't the same cards either.
- Dropping a line is a stand-in for judging it by odds, so 463 is not a forecast. Some of these turns are real mistakes.
- The last row includes Abilities with a condition (Flip the Script needs a Knock Out), so it's an upper bound.
- The bands come from the point gap alone, before the missed-Knock-Out rule.

## The rule

> **A choice is judged on what the player knew when they made it. A draw they hadn't seen yet counts as its possible
> cards, weighted by odds, for the engine's line and for the player's.**

The turn is cut into **stages** at each random draw. Each stage starts from the real board and hand at that moment:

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

The verdict on Hilda in the second case then asks: with one Trade left, was holding the Supporter for a possible Boss's
Orders worth more than playing Hilda now? With 2 copies among 30 unseen cards, one Trade finds one 13% of the time.

## Steps

One engine change per PR, each with its own `src/engine/changes/<slug>.md`.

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
- **Known gap until step 3:** some real mistakes made before a draw get a milder label.

### Step 2: next turn counts draw Abilities

In `outsFor`, add the cards that draw Abilities on the line's own board would draw next turn:

- The draw count and conditions come from the card text: Active only (Run Errand), needs an Energy to attach (Teal
  Dance), needs a Knock Out (Flip the Script, weighted by the reply's Knock Out odds), costs a card (Trade).
- Each one is weighted by the odds that the Pokémon survives their reply.
- These draws count for Boss's Orders too, because an Ability doesn't use up the Supporter. A draw Supporter's don't.
- No new score term: it corrects the odds that `bestFollowUp` already uses. The look-ahead stays at two turns.

This is the "future turns" half of the request: a line that keeps two Zoroark in play gets credit for what they will
realistically find.

### Step 3: value draws by odds (background check)

Widen `checkDrawSupporters` into a check of every stage that ends in a random draw:

1. **Unseen cards:** the saved deck list, less what the player could see at that moment (`deckPool`).
2. **Choices tried:** the player's, the best few from `generate` with commitments only, "draw first", and "keep the
   Supporter". At most 4 a stage.
3. **Costs first:** Trade's discard is chosen before the draw. Try the player's discard and the engine's best two.
4. **Draws in a row** with no choice between them (Trade, Trade) are sampled together.
5. **Same samples for every choice**, seeded per turn, so luck cancels out in the comparison. Start with 16 hands. When
   the gap is within two standard errors of a label boundary, go to 32, then 64. If it is still
   unclear, keep the milder label.
6. **Each hand's value** is the best finish from there (`generate`, then `evalDeep`). Later draws inside a finish follow the
   existing deepening rule (16, 8, 4).
7. **The turn's gap** is the largest single stage gap, as `checkDrawSupporters` does with its two halves.
8. **What the player sees:** "Trade: draw 2 (finds Boss's Orders 13% of the time)", then "with it: ...; without it: ...".
   Never a named card as if it were certain.

Without a saved deck list the app skips this check, as it skips the draw check today, and step 1's verdict stands.

## Limits

- **Order-only differences stay notes.** Avin decided on 2026-12-08 that order verdicts don't change labels
  (`turn-order-and-resources-plan.md`, Decisions 1). If the better choice plays the same cards in another order, step 3
  writes a note and leaves the label.
- Searches keep what the player really found when a line makes the same search. A search is a choice, not luck.
- Coin flips are already averaged where the engine models them.
- Two turns ahead stays the limit. A third would mostly multiply guesses.

## Tests

**Scenario tests** (in the style of `policy-absol.test.ts`):
1. Three Trades, Boss's Orders in the third, Hilda before it: no line plays that Boss's Orders, and Hilda isn't a Mistake
   because of it.
2. The same, with Boss's Orders in the first Trade: the Knock Out line is still found, and says the card was held.
3. A line with one Trade never gets the second or third Trade's cards.
4. Attach, then draw a better Energy: attaching first isn't marked down by the real draw.
5. A Knock Out available with cards held from the start is still a missed Knock Out.
6. A once-per-turn Ability used in an earlier stage isn't used again. A second copy's still is.
7. Two lines that differ only in keeping a Zoroark in play: next turn's odds are higher for the one that keeps it.

**The re-deal test.** Take a logged turn, swap a draw's cards for other cards from the unseen pool, and cut the log there.
The verdict on every stage *before* that draw must stay exactly the same. This checks the rule itself, for any card.

**On training games** (`trainingGames`; the held-out bundle is never read):
- Step 1: count the lines shown that use a card before it was drawn. It must be 0.
- Each step: a label diff on training games, and 30 moved turns read by hand, drawn from every direction of change.
- Regression set: a report only, no tuning on it.
- Speed: the first pass at most twice as slow (turns average 1.0 random draws). Step 3 reports median and 90th percentile
  per game, and runs in the background.

## Impact on other parts

| Part | Impact |
| --- | --- |
| Labels, best lines, accuracy | Steps 1 to 3 change them. Saved summaries are rebuilt by the new engine version. |
| Learned solver | Labels aren't training targets (`gameRows` uses the game's result). Step 2 changes look-ahead inputs, and step 1 may change which uncertain turns count as the same on every board. Each PR reports rows kept and rows changed. |
| Simulator | No rule or bot change planned. `planTurn` shares `generate`, so each PR checks its lines stay the same. |
| Hand-check answers | Saved with the engine version they were given against. Turns whose best line changes need a fresh look. |
| PR 143 (attack bonuses) | Touches damage, not draws. Whichever merges second re-runs its label diff. |

## Order and size

| Step | Ships | Why here |
| --- | --- | --- |
| 1 | First | Removes the verdicts that are plainly unfair, and gives the stages step 3 needs |
| 2 | Second | Small, separate, and step 3's finishes use it |
| 3 | Third | The largest and slowest part |

## Decisions for Avin

1. **Ship step 1 before step 3?** Recommended: yes. Until step 3, some real mistakes are rated too kindly, which is better
   than blaming luck.
2. **Largest stage gap, or the sum of all?** Recommended: the largest. A sum adds up small sampling errors, and it would
   rate long turns worse.
3. **Should next turn's draw Abilities change labels directly?** Recommended: yes, as next turn's odds did in engine 24.

## Questions for the reviewer

1. Is anything in the rule still hindsight, or too kind to a real mistake?
2. Step 1 treats a draw as unknown once a line skips an earlier search, because the deck is shuffled. Is that too strict?
3. Does step 2 upset anything in the solver's inputs or the stage gates?
4. Are 16 to 64 samples and at most 4 choices a stage enough, given what the simulator's sampler has shown?
