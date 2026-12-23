# Prize check: plan and impact

Written 2026-12-23, with `main` at engine 36. Avin asked for the change behind PR 117 to be written up as a plan and
reviewed by Scratchy, because it sits next to the engine and the solver. Part 1 is built in PR 117 (merged 2026-12-23).
Part 2 is built in its own engine PR (`whole-deck-searches`).

## The need

In a real game, a player who searches their deck can work out which cards are in their Prizes. Avin asked for the same
check in the reviewer, knowing a battle log limits what can be shown. The log never lists the deck.

## Part 1: the Prize check (PR 117, display only)

A card in the replay's Prizes tab and on the Mistake hand-check page. For the moment shown, it sorts the player's cards:

| Group | Rule |
| --- | --- |
| Definitely prized | The player takes the card as a Prize later, and the log names it. |
| Definitely not prized | The copy turns up any other way, before or after this moment. After a Prize is taken unnamed, later copies prove nothing: one may be that Prize. |
| Not known | Every other Prize. With a saved deck list, the copies that could be there, with odds: each open copy is equally likely. |

- **It reads later turns, on purpose.** What a deck search would have shown can only be recovered from what happens
  later. So it opens on request, and only once the player has searched their whole deck. The replay also has "Show
  anyway".
- **On the hand-check it waits for the blind rating.** It names Prizes by when they are taken later, so it also gives away
  that the player goes on to take them. A real search doesn't. The cost: a reviewer rates without the Prize knowledge the
  player had.
- **What counts as a search:** `wholeDeckSearches` in `src/engine/prizeCheck.ts` reads the card's text ("Search your
  deck") and checks that the log shows it happened.
- **A new set of Prizes** (Redeemable Ticket, Team Rocket's Bother-Bot, a card put into the Prizes, Sudden Death) cuts
  the facts off: nothing is carried across it.

Coverage: at 1,604 of the player's turn starts in 300 fullbench training games outside the engine regression set, the
log names 61% of the Prizes left (PR 117 at `1c4d359`).

## Impact of Part 1

| Part | Impact |
| --- | --- |
| Engine labels and best lines | None. Nothing in the engine imports `prizeCheck.ts`; only `src/components/PrizeCheck.tsx` does. No change file, no new version. |
| Solver | None. `src/solver/encode.ts` and `scripts/solver-dataset.ts` don't read it, and no feature is added. |
| Sim | None. Bots know their own Prizes from the simulator's state (`prizesSeen` in `src/sim/toEngine.ts`). |
| Existing Prize odds and + / - marks | Unchanged (`prizeCandidates`). Hidden while the check is open. |
| Hand-check answers | Blind ratings don't change: the check opens after the rating is locked. It can inform the agree or disagree answer. |

**A rule to keep:** `prizeFacts` must not become an engine score term, a solver feature or a bot input as it stands. It
reads the rest of the log, and it doesn't stop itself before the first search: the view does that.

## Part 2: when the engine thinks the player knows their Prizes

The engine uses the same idea: `knownPrizes` in `src/engine/policy.ts` takes the Prizes named later as known once
`deckSearchEvents` (`src/engine/prizes.ts`) finds a search. Until engine ENGINE_NEXT:whole-deck-searches that function
was too loose and too strict at once:

- **Too loose:** it counted cards that only draw or look at part of the deck, such as Teal Dance, Recon Directive and Bug
  Catching Set. The engine then used Prizes the player couldn't have known.
- **Too strict:** it missed some real searches, such as Hilda, Cyrano, Talon Hunt and Fan Call.

Now the card's text decides ("Search your deck"), and the ratings, the replay's search dots and the Prize check share the
rule. `knownPrizes` also starts over at a new set of Prizes (`newPrizeSets`), as the Prize check already did.

Measured 2026-12-23, `36` against `36+whole-deck-searches`. The dev games are the 419 fullbench training games outside
the engine regression set. The first search moves in 103 of them (73 later, 30 earlier); those and 3 games that may hold
a new set of Prizes were reviewed both ways (106 games, 550 turns).

| Check | Result |
| --- | --- |
| Dev games, no deck list | 0 labels, 2 best lines, 11 gaps change |
| Dev games, guessed deck list, with the order and draw-Supporter checks | 3 labels change, all down: Best to Good, Best to Inaccuracy, Inaccuracy to Mistake |
| Engine regression set (976 turns) | 2 labels change, both in one game: Best to Inaccuracy, Good to Inaccuracy |
| Mistake hand-check (30 turns) | 1 label changes: turn 13, Best to Inaccuracy (one of the two above) |
| `scripts/solver-dataset.ts`, the 106 games, without conceded games | 251 rows both times, the same turns left out; 8 rows change, in `term.followUp`, `look.followPrizes`, `term.pressure` and `look.followWin` |
| The same with `--conceded`, as stage 1's fit and the gate use it (P1-Q9) | 495 rows both times, the same turns left out; 14 rows change, in `term.followUp`, `look.followPrizes`, `term.pressure`, `look.followWin` |
| Moved searches read by hand | All 15 cards behind the 103 moves, against their text and a log of each: every one is on the right side |

**Known side effect.** The engine may now search for a card that was really in the Prizes, because the player couldn't
have known. That is the intended rule. On hand-check turn 13 it also shows an older fault: the line finds Boss's Orders
with Meowth ex and then plays Lillie's Determination, which shuffles it away, yet the line is scored as still holding it.
That is a separate engine fix.

No timing around solver training is needed: like any engine change it gets a new version, so datasets are rebuilt and
stage 1 baselines refit (`docs/training-loop-mac.md`). Rows from before and after it shouldn't be mixed in one fit.

## Changes

- 2026-12-23, after Scratchy's round 1 review: on the hand-check, the check opens only after the blind rating is locked
  (before: after the first deck search). Copies seen after an unnamed Prize take no longer count as "definitely not
  prized" (before: they did). Part 2 gained three checks and no longer waits on training timing (before: open questions).
- 2026-12-23: Avin asked for Part 2 as its own PR, and it is built (before: a proposal).
