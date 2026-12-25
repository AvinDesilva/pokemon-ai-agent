# What Budew's Item lock is worth

Written 2026-12-24. Code: `src/sim/itemLock.ts`, `scripts/item-lock.ts`. The engine's score for it came after, in
ENGINE_NEXT:item-lock (last section).

Budew's Itchy Pollen stops the opponent from playing Items on their next turn. Engine 41 scored the attack's 10
damage and nothing for the lock, so a line that retreated Budew instead gave up nothing for losing the lock. This
measures what the lock is worth, on the engine's own scale.

## Result

**Recommended: about 100 points for a line that ends in Itchy Pollen when the opponent's next turn is their 2nd, 3rd or
4th, and 0 after that.** 100 points is 0.4 of a Prize card (`W.prizes` is 250), and more than the Good gap (60).

- On those turns the lock added 3.3 percentage points to the chance to win (95% interval 2.7 to 3.8; 24,223 locks). A
  Prize card taken in the same positions added 7.7 (7.1 to 8.3). So the lock is worth 0.42 of a Prize card, or 105
  points (87 to 126).
- From the opponent's 5th turn on, it added nothing that can be told from zero (-0.1 points of win chance, -1.2 to 1.0).
- A lower reading: the win chart (`WIN_WEIGHTS`, `src/engine/summary.ts`) says a Prize lead of 1 is worth 13 points of win
  chance in an even game, about twice what it was worth to the bots. On that scale the lock is worth about 60 points. So
  60 to 125 is the honest range.

## How it was measured

Played games can't answer this alone, because players lock when they have nothing better to do. So the simulator's bots
play a game until one of them uses Itchy Pollen, and the game is copied as the opponent's turn begins. The same bots play
each copy out on the same shuffles:

- **lock**: as it happened;
- **free**: the opponent may play Items after all (Budew's 10 damage stays);
- **prize**: as lock, but the player who locked has also just taken a Prize card.

Lock less free is the lock's worth, and prize less lock is a Prize card's. Intervals come from resampling whole games. A
later lock in the same game still happens in every copy, so this is the worth of one more turn of lock. A test checks
that the lock is worth exactly nothing against a deck without Items.

`npx tsx scripts/item-lock.ts sim --games 4000` (heuristic bots, simulator as of 858018d; under 10 minutes on 4 cores): Dragapult (2
Budew) and N's Zoroark (1 Budew) against each of the other six decks, 48,000 games, 28,777 locks.

| Locks | Count | Lock adds to win chance (points of %) | A Prize card adds (points of %) | Lock in engine points (Prize card = 250) |
| --- | --- | --- | --- | --- |
| All | 28777 | 2.7 (2.3 to 3.2) | 7.4 (6.9 to 8.0) | 92 (75 to 112) |
| Opponent's 2nd turn | 11021 | 3.2 (2.5 to 3.9) | 7.5 (6.7 to 8.4) | 106 (78 to 138) |
| 3rd turn | 8983 | 3.6 (2.9 to 4.4) | 7.8 (6.9 to 8.7) | 115 (86 to 149) |
| 4th turn | 4219 | 2.7 (1.7 to 3.9) | 8.0 (6.7 to 9.3) | 83 (49 to 132) |
| 5th turn or later | 4554 | -0.1 (-1.2 to 1.0) | 5.9 (4.9 to 7.0) | -4 (-48 to 44) |
| 0 Items in their hand | 7533 | 1.9 (1.2 to 2.5) | 7.5 (6.4 to 8.6) | 63 (38 to 90) |
| 1 Item | 9292 | 3.4 (2.6 to 4.1) | 7.3 (6.3 to 8.3) | 115 (84 to 153) |
| 2 Items | 6234 | 2.7 (1.7 to 3.8) | 7.7 (6.5 to 8.7) | 89 (51 to 135) |
| 3 or more | 5718 | 2.8 (1.6 to 4.0) | 7.3 (6.2 to 8.4) | 96 (50 to 148) |
| Played by Dragapult | 22072 | 3.0 (2.6 to 3.5) | 6.9 (6.3 to 7.6) | 110 (87 to 134) |
| Played by N's Zoroark | 6705 | 1.7 (0.6 to 2.7) | 9.1 (7.9 to 10.3) | 46 (15 to 78) |
| Against Dragapult | 928 | 6.9 (3.7 to 10.1) | 9.2 (5.8 to 12.4) | 188 (83 to 377) |
| Against N's Zoroark | 3901 | 2.2 (0.9 to 3.6) | 9.2 (7.5 to 10.6) | 61 (22 to 106) |
| Against Festival Lead | 5025 | 5.0 (4.0 to 6.3) | 4.1 (3.0 to 5.1) | 307 (212 to 459) |
| Against Kangaskhan/Rayquaza | 5324 | 1.2 (0.3 to 2.3) | 8.2 (6.8 to 9.6) | 38 (9 to 74) |
| Against Alakazam | 4488 | 1.4 (0.1 to 2.7) | 11.6 (10.1 to 12.9) | 30 (2 to 63) |
| Against Excadrill | 3800 | 4.1 (2.9 to 5.3) | 4.8 (3.3 to 6.2) | 213 (132 to 352) |
| Against Kangaskhan/Ogerpon | 5311 | 1.8 (0.9 to 2.7) | 6.7 (5.4 to 8.0) | 68 (32 to 115) |

The lock matters most against Dragapult, Festival Lead and Excadrill (4 to 7 points of win chance) and least against
Alakazam and the Kangaskhan decks (1 to 2). One flat value will be too low for the first group and too high for the
second. The engine could scale it by the opponent's deck type later; the bots' matchups aren't close enough to real ones
yet to fit that.

## Check against real games

`npx tsx scripts/item-lock.ts real <prepared dir>` on the 2026-12-19 fullbench crawl's train split less the engine
regression set: 2,185 games with 1,342 locked turns in 683 of them. Each locked turn is set beside unlocked turns by the same
deck on the same turn of the game (at least 5 of them; 1,256 locked turns have that). A game's unfinished last turn is left out.

| What the opponent did that turn | Real, locked | Real, not locked | Bots, locked | Bots, not locked |
| --- | --- | --- | --- | --- |
| Items played | 0.00 | 1.27 | 0.00 | 0.89 |
| Evolutions | 0.78 | 1.04 | 0.72 | 0.86 |
| Supporters | 0.74 | 0.78 | 0.67 | 0.70 |
| Attacked | 0.60 | 0.69 | 0.62 | 0.67 |
| Prize cards taken | 0.61 | 0.71 | 0.63 | 0.71 |

A real lock goes with the same losses as a simulated one, and somewhat larger ones: real players would have played more
Items than the bots do. If anything, the bots understate the lock. The win rates say nothing either way: the locked player
won 52% of the time, and players of the same deck on unlocked turns 51%. An effect of 3
points could easily be hidden by who chooses to lock: often the player without an attacker ready.

## What a value would change

`npx tsx scripts/item-lock.ts labels <prepared dir>` (engine 41, the same games): 606 rated turns on which the uploader
ended with Itchy Pollen, 5 of them left out because a rule set their label. The points go to the line played and to each
of the engine's lines that locks.

| Points | Best | Good | Inaccuracy | Mistake | Engine's best line locks, or the played one ties it |
| --- | --- | --- | --- | --- | --- |
| 0 (today) | 33% | 21% | 19% | 26% | 36% |
| 25 | 41% | 20% | 17% | 22% | 47% |
| 50 | 49% | 15% | 16% | 19% | 56% |
| 75 | 54% | 15% | 16% | 16% | 66% |
| 100 | 57% | 16% | 13% | 14% | 69% |
| 150 | 65% | 13% | 11% | 11% | 77% |
| 200 | 69% | 13% | 10% | 8% | 83% |

Today 45% of these turns are called an Inaccuracy or a Mistake; at 100 points it is 27%. For locks on the player's first
turn it goes from 31% to 11%, and for those on their third turn or later from 66% to 50%: there the engine usually sees
something better to do than lock. The table gives the points on every turn, so with nothing from the opponent's 5th turn
on, a few more of the late ones keep today's label.

This only looks at turns that locked. It doesn't count the turns where a player could have locked and didn't, whose
labels can get worse.

## Limits

- The bots are rule-of-thumb players. They don't plan for a lock, such as by playing Items a turn early.
- Only two decks in the simulator play Budew. In real games many others do.
- The cut after the opponent's 4th turn was chosen after seeing the table, not before.
- The table by Items in hand uses a hand the locking player can't see, so the engine must not use it.

## In the engine

Avin chose 100 points on 2026-12-24, so engine ENGINE_NEXT:item-lock scores it (`itemLock` in `ADDED_TERMS`,
`src/engine/policy.ts`): 100 for a line whose attack stops the opponent's Items, when their next turn is their 4th or
earlier (`ITEM_LOCK_TURNS`), and half for an attack that needs a coin flip. It is an exception to the rule that new terms
start at weight 0 until `tuning.ts` fits them, because this one was measured instead. The fit can still move it.

- It covers every attack with Itchy Pollen's wording. Abilities that stop Items while their Pokémon is Active (Daunting
  Gaze, Oceanic Curse) aren't scored yet.
- The engine now also plans Itchy Pollen when it does no damage (into Grass Resistance), which it couldn't before.
- An attack that locks is only planned when it is also the Active's hardest hitter, or when nothing else does damage. That
  is always so for Budew, which has one attack.

On 200 of the training games in which the uploader played Budew (1,059 turns), 118 labels got better, 20 got worse and
6 Unrated turns got a label. On 15 of the 20 the engine's best line now locks. Of the 601 turns that ended with Itchy
Pollen (the table above), 31% are now an Inaccuracy or a Mistake, down from 45%: more than the 27% the table gives,
because late locks score nothing and the engine now finds better lines that lock too.
