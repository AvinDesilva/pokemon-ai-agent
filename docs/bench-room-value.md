# What the last open Bench spot is worth

Written 2026-12-30. Code: `src/sim/benchRoom.ts`, `scripts/bench-room.ts`; in the engine, `benchRoom` in `ADDED_TERMS`
(`src/engine/policy.ts`).

A full Bench leaves no room for a Pokémon whose moment comes later, such as Fezandipiti ex after a Knock Out or Meowth ex
for a Supporter (players call it bench locking). The engine gave a line 15 points for each Benched Pokémon up to four
and nothing for a fifth, but took nothing away for filling the last spot. This measures what filling it costs.

## Result

**A full Bench costs 10 points while such a Pokémon is still to come.** It is small, and the simulator can't tell it from
nothing.

- Filling the last spot with an ordinary Pokémon, while one worth keeping it for was still to come, changed the chance to
  win by -0.3 percentage points (95% interval -0.7 to 0.2; 24,615 turns). On the engine's scale that is -8 points
  (-23 to 6), rounded to 10.
- With two or more still to come it cost 25 points (5 to 48). With one it cost nothing that can be measured (+11, -9 to 31).
  That split was one of several looked at after the run, so the engine doesn't use it.
- With none to come, filling the spot gained 49 points (28 to 71), much of it from one deck: without Festival Lead (`festival`) it is
  18 (-16 to 51). The engine still gives a fifth Pokémon nothing for that.
- Within the same deck and turn of the game, turns with such a Pokémon to come and turns without differ by -0.3 points of
  win chance (standard error 0.7): the right direction, but not proof.

## How it was measured

As the Item lock was (`docs/item-lock-value.md`): each time a simulator bot ends its turn with exactly one Bench spot
open, the game is copied as the opponent's turn begins, and the same bots play each copy out on the same shuffles:

- **open**: as it happened;
- **fill**: one of the Basic Pokémon left in the player's deck, picked at random, is on the Bench. It is never one worth
  keeping the spot for, and it costs no card, like the last pick of Buddy-Buddy Poffin;
- **full**: the spot is gone for the rest of the game, as if a Pokémon that does nothing stood in it;
- **prize**: as open, but the player has also just taken a Prize card.

Fill less open is what filling the spot now does, which is the engine's question. Open less full is what having the spot at
all is worth: about 55 points, and over 100 on the first turn. It is not the price of filling it, since a Pokémon put
there has a worth of its own. Intervals come from resampling whole games.

"Worth keeping a spot for" is `benchCaller` in `src/engine/effects.ts`: a Basic Pokémon whose Ability searches the deck as
it is benched, or draws after a Knock Out.

`npx tsx scripts/bench-room.ts --games 600 --json events.json` (heuristic bots, simulator as of f4668d7; about 12 minutes on
4 cores): each of the 7 decks against each other, 25,200 games. "Some" means at least one such Pokémon is still to come.
Not every turn had a Pokémon to fill the spot with, so the last two columns cover 31,312 of the turns.

| Turns | Count | Having the spot adds to win chance (points of %) | In engine points (Prize card = 250) | Filling it now adds (points of %) | In engine points |
| --- | --- | --- | --- | --- | --- |
| All | 35021 | 1.9 (1.6 to 2.2) | 55 (44 to 66) | 0.2 (-0.2 to 0.7) | 6 (-6 to 18) |
| None still to come | 8482 | 3.0 (2.4 to 3.6) | 79 (59 to 101) | 1.9 (1.1 to 2.8) | 49 (28 to 71) |
| Some still to come | 26539 | 1.6 (1.2 to 2.0) | 46 (34 to 60) | -0.3 (-0.7 to 0.2) | -8 (-23 to 6) |
| One still to come | 12723 | 1.4 (0.9 to 2.0) | 40 (24 to 58) | 0.4 (-0.3 to 1.1) | 11 (-9 to 31) |
| Two or more | 13816 | 1.7 (1.1 to 2.2) | 51 (32 to 71) | -0.8 (-1.5 to -0.2) | -25 (-48 to -5) |
| In hand | 8444 | 0.6 (0.0 to 1.2) | 18 (1 to 35) | -0.3 (-1.1 to 0.5) | -8 (-31 to 13) |
| Not in hand, in the deck or Prize cards | 18095 | 2.0 (1.5 to 2.5) | 60 (44 to 79) | -0.2 (-0.9 to 0.4) | -7 (-28 to 11) |
| Only Fezandipiti ex | 9894 | 1.2 (0.6 to 1.9) | 34 (16 to 55) | 0.1 (-0.6 to 0.9) | 4 (-18 to 26) |
| Only Meowth ex | 4719 | 1.5 (0.7 to 2.3) | 46 (19 to 76) | 0.8 (-0.4 to 2.0) | 23 (-11 to 55) |
| Both | 11926 | 1.8 (1.2 to 2.5) | 57 (35 to 79) | -1.0 (-1.7 to -0.2) | -29 (-54 to -7) |
| None, without festival | 4498 | 0.9 (0.2 to 1.7) | 26 (4 to 51) | 0.6 (-0.5 to 1.8) | 18 (-16 to 51) |
| None, other Basics to come | 8324 | 3.0 (2.3 to 3.7) | 80 (60 to 103) | 1.9 (1.1 to 2.8) | 49 (28 to 71) |
| Some, turn 1 | 3538 | 4.2 (2.8 to 5.7) | 123 (73 to 191) | -0.1 (-1.7 to 1.6) | -2 (-56 to 44) |
| Some, turn 2 | 4447 | 2.9 (1.6 to 4.1) | 71 (38 to 109) | -0.1 (-1.5 to 1.3) | -2 (-40 to 30) |
| Some, turn 3 | 3825 | 1.9 (0.8 to 3.0) | 54 (21 to 92) | -0.8 (-2.2 to 0.4) | -25 (-67 to 11) |
| Some, turn 4 | 5510 | 0.7 (0.0 to 1.3) | 21 (1 to 43) | -0.4 (-1.2 to 0.4) | -13 (-41 to 13) |
| Some, turn 5 | 4758 | 0.7 (0.1 to 1.2) | 21 (3 to 41) | -0.3 (-1.1 to 0.5) | -10 (-37 to 17) |
| Some, turn 6 or later | 4461 | -0.1 (-0.6 to 0.4) | -2 (-18 to 15) | 0.2 (-0.5 to 1.0) | 7 (-19 to 33) |
| Some, dragapult | 5127 | 1.3 (0.3 to 2.2) | 46 (11 to 88) | -0.5 (-1.7 to 0.6) | -20 (-68 to 21) |
| Some, zoroark | 4018 | 3.7 (2.5 to 4.9) | 117 (77 to 176) | 0.7 (-0.6 to 2.0) | 23 (-23 to 61) |
| Some, kangaskhanRayquaza | 6458 | 0.6 (-0.1 to 1.4) | 19 (-4 to 46) | -1.2 (-2.1 to -0.3) | -38 (-71 to -10) |
| Some, alakazam | 4156 | 0.2 (-0.9 to 1.3) | 4 (-19 to 33) | 0.8 (-0.4 to 2.2) | 20 (-11 to 50) |
| Some, excadrill | 3270 | 2.1 (1.1 to 3.0) | 66 (33 to 103) | -0.4 (-1.7 to 0.9) | -12 (-57 to 29) |
| Some, kangaskhanOgerpon | 3510 | 2.5 (1.6 to 3.5) | 58 (35 to 88) | -0.3 (-1.7 to 0.9) | -7 (-42 to 20) |

An earlier run without the fill copy (750 games a pair, other settings the same) gave the same worth for having the spot: 52 points (42 to 61).

## In the engine

Avin asked for a value sized by the simulator on 2026-12-30, so `ENGINE_NEXT:open-bench-spot` scores it. It is the second exception to
the rule that new terms start at weight 0. The fit can still move it.

- What is still to come is read from the player's deck list. Without a saved list only Pokémon already shown count.
- One Fezandipiti ex in play is enough, so a second isn't waited for. A second Meowth ex still searches.
- Benching such a Pokémon is what the spot is for, so it costs nothing, even as the fifth. If another one is still to
  come after it, a full Bench does cost.
- Discarding the last copy doesn't remove the cost, since what is to come is counted from the discard pile at the turn's
  start. The loss of the card itself is `retention`, still at weight 0.
- Under Area Zero Underdepths the Bench holds 8 for a player with a Tera Pokémon in play (`isTera`, a list of names that
  leaves out some Tera Pokémon, such as Dragapult ex) and 5 for one without.
- It is off in the simulator's planner (`planTurn`).

In Itchy's Mega Greninja ex game the engine's turn 3 line benched Budew as a fifth Pokémon for 7.5 points. With a list that
plays Fezandipiti ex and Meowth ex, it now keeps Budew in hand.

On 275 training games outside the engine regression set, given stand-in lists of the uploader's deck type (1,380 turns),
12 labels moved against engine 61: 7 milder, 5 harsher. The suggested line changed on 90 turns, and on 85 of them it
benches fewer Pokémon.

## Limits

- The bots are rule-of-thumb players. They rarely fill the last spot by choice, and they play Fezandipiti ex and Meowth
  ex by simple rules, so they may get less out of an open spot than a strong player does.
- The Pokémon that fills the spot is picked at random. A player picks a useful one, which makes filling it better.
