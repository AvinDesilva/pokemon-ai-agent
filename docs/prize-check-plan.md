# Prize check: plan and impact

Written 2026-12-23, with `main` at engine 36. Status: **in review**. Avin asked for the change behind PR 117 to be
written up as a plan and reviewed by Scratchy, because it sits next to the engine and the solver. Part 1 is built in
PR 117. Part 2 is a proposal and isn't built.

## The need

In a real game, a player who searches their deck can work out which cards are in their Prizes. Avin asked for the same
check in the reviewer, knowing a battle log limits what can be shown. The log never lists the deck.

## Part 1: the Prize check (PR 117, display only)

A card in the replay's Prizes tab and on the Mistake hand-check page. For the moment shown, it sorts the player's cards:

| Group | Rule |
| --- | --- |
| Definitely prized | The player takes the card as a Prize later, and the log names it. |
| Definitely not prized | The copy turns up any other way, before or after this moment. |
| Not known | Every other Prize. With a saved deck list, the copies that could be there, with odds: each open copy is equally likely. |

- **It reads later turns, on purpose.** What a deck search would have shown can only be recovered from what happens
  later. So it opens on request, and only once the player has searched their whole deck. The replay also has "Show
  anyway"; the hand-check doesn't, so a blind rating uses only what the player could have known.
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
| Hand-check answers | Reviewers can now use Prize knowledge the player could have had. Answers given before it was added didn't have it. |

**A rule to keep:** `prizeFacts` must not become an engine score term, a solver feature or a bot input as it stands. It
reads the rest of the log, and it doesn't stop itself before the first search: the view does that.

## Part 2: when the engine thinks the player knows their Prizes (proposed)

The engine already uses the same idea. `knownPrizes` in `src/engine/policy.ts` takes the Prizes named later as known once
`deckSearchEvents` (`src/engine/prizes.ts`) finds a search. That function is too loose and too strict at once:

- **Too loose:** it counts cards that only draw or look at the top of the deck, such as Teal Dance, Recon Directive and
  Bug Catching Set. The engine then uses Prizes the player couldn't have known, which breaks the rule that a turn is
  judged only on what the player could know.
- **Too strict:** it misses some real searches, such as Hilda, Cyrano, Talon Hunt and Fan Call.

Trial: use `wholeDeckSearches` in its place (PR 117 at `1c4d359` plus that one swap, 419 fullbench training games outside
the engine regression set, no deck lists):

| What | Result |
| --- | --- |
| Games where the first search moves | 103: 73 where the engine knew too early, 30 where it knew too late |
| Player turns inside those gaps | 81 |
| Labels that change, in those 103 games (527 turns) | 0 |
| Best lines that change | 1 |
| Turns whose solver inputs change, on any line | 27 (`term.followUp`, `look.followPrizes`, and `term.pressure` on some) |

Not measured: games with a saved deck list (which turns on more of the engine's Prize rules), and the background order
and draw-Supporter checks, which also read `knownPrizes`.

Proposal: a separate Engine PR, with its own change file, label diff and cross-review. It would use one search rule for
the ratings, the replay's search dots and the Prize check. It stays out of PR 117 because it can move labels and it
changes solver inputs. Its timing against solver training is the main thing to settle: rows built before and after it
would differ on those inputs, though each row records its `engineVersion`.

## Questions for the review

1. Part 1: is there any path into the solver or the simulator that the impact table misses?
2. Part 1: are the three groups and the "only after a whole-deck search" rule right?
3. Part 2: do the changed solver inputs matter enough to time the fix around a training run or a dataset rebuild?
4. Part 2: should it be measured on anything else first, beyond the two gaps named above?

## Order of work

1. Scratchy reviews this plan and PR 117.
2. PR 116 merges, then PR 117 takes `main` in (both change the hand-check page).
3. PR 117 merges on Avin's word.
4. If Avin agrees to Part 2, it starts as its own PR.
