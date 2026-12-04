# Format rotation and new sets

How the engine keeps picking strong moves as Standard rotates and new sets add mechanics (3-Prize Mega ex, Tera,
ACE SPEC), and how it decides which cards matter now. Written 2026-12-01. The first steps (legality filter, meta
weighting, meta-guessed opponent decks for the sampler) are built; the rest is the plan.

## The principle: reason from card text and game state, never card identity

A move is good because of what it does to the game (Prizes taken and given up, damage per Energy, turns to a KO,
cards left), not because of which card it is. An engine that has learned "Dragapult good" breaks at rotation; one
that reads "this Pokémon gives up 3 Prizes, has 330 HP and needs 3 Energy" handles a card it has never seen.

| Part | Rotation-proof today? | What makes it so (or what's missing) |
|---|---|---|
| Card data (`src/data/cards.json`) | Yes | Re-imported from TCGdex per set. Prize value (`pv`) is read from the rule box, so a 3-Prize Mega ex is a number, not a special case. |
| Reviewer move policy (`src/engine/policy.ts`) | Mostly | Scores Prizes, exposure, damage and Energy from card data. Some named lists remain: `GUST_NAMES` and comeback cards in `format.ts`, `TERA`/`FUTURE` in the simulator. Move each to a text rule as cards are touched. |
| Opponent deck priors (`src/engine/decks.ts`) | No | Hand-written per deck from one event ("review this file at each rotation"). To be replaced by the meta model below. |
| Simulator (`src/sim/`) | Per card | Generic rules, but each Trainer and Ability needs an effect. `unsupported()` lists cards it can't play; a new set means writing those effects (the "data, not policy" change). |
| Search (planned, engine-policy thread) | Yes | Samples hidden cards and plays ahead in the simulator. Works for any card the simulator can play; nothing to retrain. |
| Learned value (planned, solver) | If trained right | Features must be card text and state (HP, Prizes, Energy, damage, rule box), not card ids, and training must span many decks so an unseen card isn't out of distribution. |

**Nash equilibrium.** Exact Nash is out of reach in a game this size with hidden information. The target is low
*exploitability*: how much the best counter-strategy beats the engine. Practical measures, in order of cost: agreement
with strong players' labels (Stats), head-to-head in the simulator against older engine versions, and a best-response
probe (train or search an opponent against the frozen engine and see how much it gains). Search over sampled worlds
with an honest belief about the opponent's deck is the main lever; the belief is what this doc's code supplies.

## Legality: only cards legal on the game's date (built)

`src/meta/legality.ts`, data in `src/data/legality.json`.

- Every card's **regulation mark** and every set's **release date** come from TCGdex's cards-database
  (`scripts/build-legality.mjs`, MIT data, same licence as the card data). Stored per set: the common mark plus the
  exceptions, 4 KB.
- **Rotations** are a table (`ROTATIONS`): the oldest legal mark from each date, on TCG Live and in tournaments.
  Today: G rotated out on 2026-03-26 (Live) / 2026-04-10 (tournaments), so H, I, J and later are legal. Rotations are
  announced each January; adding one is one line.
- **New sets** are legal on TCG Live from release and in tournaments two weeks later; `LEGAL_FROM` holds exceptions
  (Ascended Heroes: 2026-03-06).
- A card is legal when **any printing** (same name and text) is: Ultra Ball's G printing rotated but its I reprint
  keeps it legal, and its legality has been unbroken since 2023 (`legalSince`).
- Basic Energy is always legal; cards in sets with no mark (30th Classic Collection reprints) never are. A new card
  TCGdex hasn't given a mark yet takes its set's mark.
- Promo sets have one date for years of cards, so a promo's date is estimated: no earlier than the first set carrying
  its mark, nor than a lower-numbered promo. It can still be early for a recent promo; per-card dates would fix that.
- `rotatingOut(cards, date)` lists what the next announced rotation takes out: the answer to "what can be rotated out".

## Meta weighting: which cards matter now (built)

`src/meta/meta.ts`, `buildMeta(lists, { date })`.

- Input: dated 60-card lists (other sizes are dropped) (tournament results, the user's own lists), each with a deck name and optional weight.
- A list's weight **halves every 30 days** (`halfLifeDays`). Lists dated after the game are ignored (no peeking at the
  future), and lists holding any card not legal on the game's date are dropped (pre-rotation lists can't exist now).
- **Deck shares**: each deck's share of the weight.
- **Card shares** use only lists dated since the card's current legality began, smoothed by a small prior:
  `share = (weight of lists playing it + k·p0) / (weight of lists since it became legal + k)`, with `p0 = 0.02` and `k
  = 2` lists. A brand-new card starts at 2% and moves to what the lists show as soon as a few lists exist; an old card
  nobody plays sinks toward 0. One formula, no special case for new sets.

## Guessing the opponent's deck (built)

`src/meta/guess.ts`, `src/sim/beliefs.ts`.

- Each meta list is a candidate, weighted by its meta weight × `0.05^(seen copies it lacks)`, so a list that explains
  every card seen wins, and an off-meta tech only discounts a list rather than ruling it out.
- Each candidate is **patched** to hold every seen card in the exact printing seen (the sampler requires this). Each
  card added replaces one the list can't keep beside it (its own ACE SPEC, its Radiant, a fifth copy of the name), else
  the list's least-played card.
- `metaWorlds(state, player, n, seed, meta)` draws a list per sampled world by weight and re-deals the opponent's hidden
  cards from it (`determinise`'s `oppList`, PR #39). Search therefore averages over the decks the opponent could be on.
  With no usable lists it throws, unless `realListFallback` lets it deal from the real list (which would let search
  know the opponent's exact 60 and inflate evaluation results).
- Guesses read only cards the player has seen; a test rewrites every hidden card and checks the guesses don't change.
- `SIM_META_LISTS` turns the simulator's seven decks (Avin's lists, 2026-11-30/12-01) into meta lists until real
  tournament lists are imported.

## Each new set / each rotation

1. Re-import cards (`scripts/build-cards-tcgdex.mjs`), then `scripts/build-legality.mjs` (needs a cards-database
   checkout; the commands are in the script header).
2. At a rotation: add its line to `ROTATIONS`. Old lists drop out of the meta on their own.
3. Run `unsupported()` over the new meta lists; implement the simulator effects that matter (high share first).
4. Re-run the simulator realism checks and the engine harness; compare engine versions head to head.
5. Check that no named card list in the policy (`format.ts`, simulator sets) refers to a rotated card or misses a new one.

## Next steps

1. **Import tournament lists** (Limitless) into a dated `src/data/meta/lists.json`, with a weight by placement.
2. **Logs as evidence**: opponents' seen cards from the user's library, with dates, to adjust deck shares for the
   ladder (which differs from tournaments). Seen cards are a lower bound, not a list, so they reweight decks rather than
   adding lists.
3. **Replace `DECKS` in `src/engine/decks.ts`** with counts from the meta model (deck type from shown Pokémon, card
   counts as weighted averages), so the reviewer's gust and Energy odds stop needing a hand edit per rotation.
4. **Use the game's date** in the reviewer: library games have one; pass it into the meta model and the legality filter.
5. ~~**Remember seen cards**~~ Done (PR #42): `oppSeen` reads `seenMax` (src/sim/engine.ts), the most copies of each
   card seen at once, so a card seen and then shuffled back still counts toward the guess. The sampler still checks
   lists against only what is public now, since those cards are hidden again.
6. **Belief weighting by play** (engine-policy thread): weigh worlds by how the opponent played (they'd have used Boss's
   Orders if they held it).
7. **Learned value features** (solver): encode cards by text features (HP, Prizes, attack cost and damage, rule box,
   Ability kinds), never by id; hold out the newest set in evaluation to check generalisation.
