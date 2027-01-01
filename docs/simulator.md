# Our own game simulator

Status: the rules core, every card in seven decks, and a hidden-card sampler for search, in `src/sim/`. Built 2026-11-30 for self-play (stages 2 and 3 of
`docs/solver-aws.md`). It plays whole games, fast, and is the forward model the learned solver trains against.

## Why our own

Self-play needs a simulator that plays whole games with every rule and card effect, millions of times. The options
and why they don't fit:

- **Driving a web simulator through a browser agent** (Claude in Chrome): every decision costs a page read and a model
  call, about seconds and cents each, so $5–15 and 5–15 minutes a game. Self-play needs hundreds of thousands of games.
  Most web simulators (ptcg-sim) are sandboxes that don't enforce the rules, and automating TCG Live breaks its terms.
- **CABT**, the Kaggle competition's engine: its licence allows competition use only, while the competition ran.
- **Ours** (this): reuses the app's card data and its TypeScript, plays games in about a millisecond, and copies at any
  decision for search.

## First decks

Avin's averaged meta lists (2026-11-30), rounded to 60 cards, in `src/sim/decks.ts`:

- **Dragapult ex** (19 Pokémon, 32 Trainers, 9 Energy): 4 Dreepy, 4 Drakloak, 3 Dragapult ex, 2 Munkidori, 2 Budew,
  Meowth ex, Fezandipiti ex, Dudunsparce, Dunsparce; 4 Lillie's Determination, 4 Buddy-Buddy Poffin, 4 Poké Pad,
  4 Crushing Hammer, 3 Ultra Ball, 3 Boss's Orders, 3 Night Stretcher, 2 Crispin, 2 Risky Ruins, Judge, Unfair Stamp,
  Rosa's Encouragement; 3 each Fire, Psychic and Darkness Energy.
- **N's Zoroark ex** (18 Pokémon, 34 Trainers, 8 Energy): 4 N's Zorua, 4 N's Zoroark ex, 2 N's Zekrom, 2 Munkidori,
  Pecharunt ex, N's Reshiram, Budew, Meowth ex, Fezandipiti ex, Yveltal; 4 Lillie's Determination, 4 Buddy-Buddy Poffin,
  4 Boss's Orders, 3 N's PP Up, 3 Ultra Ball, 3 Poké Pad, 2 Night Stretcher, 2 Cyrano, 2 Team Rocket's Watchtower,
  2 Binding Mochi, 2 N's Castle, Judge, Black Belt's Training, Janine's Secret Art; 8 Darkness Energy.

Cards under about 0.5 copies on average were left out; the rest were rounded, then trimmed to 60.

## More decks (2026-12-01)

Avin's lists of 2026-12-01, in `src/sim/decks.ts` under `DECKS`, their effects in `src/sim/cards2.ts`: `festival`
(Grookey, Thwackey and Dipplin with Festival Grounds), `kangaskhanRayquaza` (Mega Kangaskhan ex, Mega Rayquaza ex,
Ethan's Ho-Oh ex), `alakazam`, `excadrill` (Mega Excadrill ex, Metang, Genesect ex) and `kangaskhanOgerpon` (Mega
Kangaskhan ex, Teal Mask Ogerpon ex, Area Zero Underdepths). Only one list came to 60 as sent. The fills, which Avin
asked to favour Supporters and Tools with at most 4 copies, are: festival −1 Sacred Ash (61); kangaskhanRayquaza
+1 each Crispin, Boss's Orders, Lillie's Determination (until 2026-12-27, now an average of Regionals lists, see "Festival and
Excadrill attack sooner"); alakazam +1 each Boss's Orders, Lillie's Pearl; excadrill +1
each Brock's Scouting, Judge, Boss's Orders; kangaskhanOgerpon +1 each Boss's Orders, Cyrano.

They brought rules the first two decks didn't need, now in the engine: Special Energy (what it provides, effects when
attached from the hand, Growing Grass Energy's HP, Mist Energy), a Bench of 8 under Area Zero Underdepths (and discarding
down when it or the last Tera Pokémon goes), attacking twice with Festival Lead (the opponent promotes in between),
Abilities used from the hand (Excited Dive), on-evolve Abilities (Psychic Draw) and Rare Candy, evolving the turn a
Pokémon was played (Forest of Vitality), Ability lockouts (Legendary Pyroduct, Iron Thorns ex), Bench protection
(Flower Curtain, Spherical Shield, Battle Cage), Weakness changes (Fairy Zone), damage boosts (Brave Bangle, Gladion's
Final Battle, Kieran), damage reduction (Protect Charge), Retreat Cost changes (Air Balloon, Skyliner), HP changes
(Gravity Mountain), Special Conditions blocked (Festival Grounds), fewer Prize cards (Lillie's Pearl), ACE SPEC lock
(Genesect), and cards put on the top or bottom of the deck. `npx tsx scripts/sim-bench.ts --a festival --b alakazam`
pits any two of them.

The card data doesn't mark Tera or Future Pokémon, so `TERA` and `FUTURE` in `engine.ts` list the ones in these decks.

## Sampling hidden cards

Search must not see cards a player can't. `determinise(state, player, seed)` (`src/sim/sampler.ts`) returns a copy of
the game in which every card hidden from that player is re-dealt at random among the places it could be, and the
random seed is replaced (the real one would reveal future shuffles and coin flips). `sampleWorlds(state, player, n,
seed)` gives n of them, the worlds a search averages over.

What stays fixed is what `observe(state, player)` shows. To make that complete, the state now records what each player
has seen: cards in a hand the opponent saw arrive (`shown`: searched and revealed, taken back from the discard pile or
from play), whether a player has looked through their deck since the Prize cards were set (`prizesSeen`: then they
know which cards are prized), and cards a player put on the top or bottom of their deck (`top`, `bottom`, until it is
shuffled). Everything else (the player's own deck order and unseen Prize cards, the opponent's deck, Prize cards and
unseen hand) is shuffled together per player and dealt back into zones of the same sizes.

The opponent's deck list is assumed known (their real list), as against a known archetype. For the review engine,
`determinise(..., { oppList })` takes a guessed list instead: the opponent's hidden cards become the guess minus every
card of theirs seen so far, and it refuses a guess that can't explain what was seen. Samples are uniform over the deals
consistent with what the player has seen; weighing them by how the opponent played is the belief model's job (engine
policy). It runs at a main-menu decision only, since other questions can list hidden cards as their options.

**Evidence memory.** `seenMax(state, player)` gives, for each of that player's cards, the most copies the opponent has
seen at once, counting cards seen and later shuffled back (a hand shuffled away by Lillie's Determination, Pokémon
returned by Sacred Ash). Belief models use it to rule deck lists in or out; the sampler deliberately doesn't check
guessed lists against it, because those cards may be hidden again. It is kept up to date at the few moves that hide
public cards, so it costs nothing per decision.

## Design

**State is plain data.** `GameState` (`src/sim/types.ts`) holds numbers, arrays and small objects only. Cards are
numbers; `keys[uid]` is the TCGdex key of the exact printing, so HP, costs, damage, Weakness and Retreat come from
`src/data/cards.json`, the same data the review engine uses. A game copies with `structuredClone` and serialises to
JSON.

**Decisions, not a script.** The simulator runs until someone must choose, then `state.pending` holds a `Choice`: who
decides, a prompt, a list of options with readable labels, and how many to pick (`min`..`max`). `step(state, picks)`
answers and runs on. Every decision in the game goes through this one shape: the main menu (bench, evolve, attach,
play a Trainer, use an Ability, retreat, attack, end the turn), and the questions inside a card (which card to search
for, where to put damage counters, who to promote). It is the same interface as `solver/train/env.py`, so a Python
learner drives it through a small worker process.

**Continuations are data.** A card that asks a question names the handler that takes the answer (`{ fn, d }`); work
that must happen afterwards (the end of an attack) waits on `state.stack`. No closures, so a copied state resumes
exactly where it was. That is what search (MCTS) needs: copy, try a line, throw the copy away.

**Rules core** (`src/sim/engine.ts`): setup (shuffle, 7 cards, mulligans and their extra draws, choosing the Active and
Bench, the coin flip and going first or second, 6 Prize cards); turns (draw or lose, one Energy, one Supporter but not
on the first player's first turn, one Stadium, one retreat, no evolving on your first turn or a Pokémon played this
turn, no attack on the first turn of the game); attacks (costs, Weakness ×2, Resistance −30, damage boosts, Confusion's
coin flip); Pokémon Checkup (Poison, Burn, Sleep, Paralysis); Knock Outs after an attack finishes, Prize cards (2 for a
Pokémon ex), promotion, and the three ways to win. Seeded randomness lives in the state.

**Cards** (`src/sim/cards.ts`): one entry per Trainer, Ability and attack with text. `unsupported(deck)` lists anything
a deck list has that the simulator doesn't do; the tests require it to be empty for both decks. Adding a deck means
adding its missing entries. Most effects reuse a few helpers (search the deck, pick a Pokémon, attach from the discard
pile), so a typical Trainer is 3–10 lines.

**What a player may know.** `observe(state, player)` returns the board, their own hand, the cards in the opponent's
hand they have seen, their own Prize cards once known, the cards they put on top or bottom of their deck, and only
counts of other hidden cards. Agents and the network read observations; the full state is the simulator's. The scripted
and random agents still get the full state (they only read their own hand and the board).

## Simplifications (known, to revisit)

- Prize cards are taken from the top (they are face down, so this changes nothing a player could know).
- After a mulligan the other player draws every extra card (the rules say "up to"; drawing is the usual play).
- Night Joker can't copy another Zoroark's Night Joker (copying a copying attack would only loop).
- If both players meet a win condition at once, a tiebreaker game starts (rulebook 2026, p. 21): every card back in its
  owner's deck, 6 Prize cards, and the first Prize card taken wins (`startTiebreaker`). TCG Live calls it Sudden Death
  and sets out 1 Prize card (fullbench games 6RRd and nkr2); the first Prize card wins either way.
- Lillie's Pearl counts a Knock Out as "by an attack" when the Pokémon took attack damage that turn on the opponent's
  turn. Orichalcum Fang counts any Knock Out on the opponent's last turn, Checkup ones included.
- Mulligan hands are revealed in the real game; the sampler doesn't use that (the cards are back in the deck).
- The sampler keeps the order of the known bottom cards, though Metal Maker and Ruler's Roar shuffle them first.
- A turn limit (120 game turns) ends a game as a draw, a guard against agents that never attack.
- Meganium's Wild Growth makes a Basic Grass Energy provide GrassGrass for attack costs and for "each Energy attached"
  counts (Myriad Leaf Shower, Giant Bouquet, Psychic), but it still pays 1, not 2, toward a Retreat Cost.
- Searches may fail on purpose, as the rules allow; identical cards are offered once per copy that could be taken, so
  four Dreepy in the deck don't make four identical choices.

## Speed

`npx tsx scripts/sim-bench.ts --games 1000` plays the two decks against each other with the scripted beginner agents:
about **770 games a second on one core** of the cloud machine (about 600 since the 2026-12-01 rules, which check
more effects on every hit; the new decks run 600–740) (~200 decisions a game, ~150,000 decisions a second).
The M3 Pro's performance cores should be similar or faster, and a self-play run uses one worker per core. With a
neural network choosing moves, the network, not the simulator, sets the pace.

The scripted agents are weak (most of their games end with a deck running out), so their win rates say nothing about
the matchup yet. They are baselines and sparring partners, not the policy.

## Realism

`npx tsx scripts/sim-realism.ts <prepared dir>/games.jsonl` compares the shape of real games (the fullbench dataset,
`docs/fullbench-dataset.md`) with simulated games between the same decks. First run, 2026-12-03 (74 real games whose
two decks we simulate, 737 in all; 1,322 simulated):

| games | prizes | no Pokémon | conceded | deck-out | median turns | median first KO turn | first player won |
|---|---|---|---|---|---|---|---|
| real, all | 42% | 3% | 53% | 0% | 10 | 4 | 52% |
| real, simulated pairings | 43% | 0% | 57% | 0% | 11 | 4 | 42% |
| simulated, scripted agents | 46% | 3% | 0% | 51% | 28 | 11 | 51% |
| simulated, random agents | 4% | 3% | 0% | 93% | 51 | 27 | 47% |
| simulated, heuristic agents (2026-12-12, second round) | 84% | 9% | 0% | 7% | 17 | 6 | 52% |
| simulated, heuristic agents (2026-12-12, third round) | 88% | 9% | 0% | 4% | 17 | 6 | 54% |
| simulated, heuristic agents (2026-12-12, Excadrill round) | 88% | 9% | 0% | 2% | 14 | 6 | 51% |
| simulated, heuristic agents (2026-12-19, Basic Box round) | 92% | 6% | 0% | 2% | 14 | 6 | 54% |

Real games are decided by Prize cards (or a concession) around half-turn 10, with the first Knock Out on half-turn 4
and essentially no deck-outs. The scripted agents take nearly three times as long, first Knock Out on half-turn 11, and
half their games end with a deck running out: they don't set up an attacker early or press for Prizes. Win rates by
matchup mean nothing until these numbers come close. The benchmark for an agent is this table: deck-outs near 0%,
median turns near 10 to 11, first Knock Out near 4.

`heuristicAgent` (`src/sim/agents.ts`, 2026-12-12, `--agent heuristic`) keeps the scripted bot's habits but picks its
attacker: Energy goes where it pays toward the hardest hitter's attack (by type), a stuck Active gets Energy to retreat,
it retreats for a Benched Pokémon that can hit harder now, promotes and switches in the strongest ready Pokémon, plays
Boss's Orders only for a Knock Out and aims gusts and Bench damage at Knock Outs worth the most Prizes (since 2026-12-26 with
the rules under "Boss's Orders brings up what matters"). It cut deck-outs
from 53% to 15% and games from 28 to 19 turns. What's left is mostly decks starved of Supporters (Zoroark, Festival)
drawing one card a turn with nothing to do, and no planning across turns; real games also end by concession, which the
bots never do. Next levers: a one-move lookahead on copied states, or the learned solver.

Second round (Avin, 2026-12-12: win rates over 70% looked like the losing decks being misplayed): the bot now works out
an attack's real damage on the board (`damageNow` runs the simulator's own damage rule with the random state put back;
Alakazam's Powerful Hand counts the hand), values a Pokémon by the best attack in its evolution line, copies the
strongest attack with Night Joker, discards its least useful cards, takes the most useful ones from searches and
recoveries, puts Tools on its attacker, starts with a Pokémon worth few Prizes, develops before retreating, and uses
switching Abilities (Subjugating Chains) only to free a stuck Active. Deck-outs 15% → 7%, first Knock Out turn 8 → 6.
Zoroark and Festival still win only a quarter to a third of their games against the other meta decks, so the bots
still misplay them (Zoroark needs N's Pokémon benched for Night Joker before it can hit; Festival needs Thwackey's
search every turn); the comparison flags them (calibration, below).

Third round (Avin, 2026-12-12: the sim may be tuned to Ogerpon, so check it against real win rates), from Zoroark's and
Festival's games: Energy goes only toward attacks the deck's Energy types can pay for (N's Zekrom's Lightning attack in
a Darkness deck isn't a target, `payable`); a Pokémon not ready to attack is worth its best attack only as far as its
missing Energy allows, less a Retreat Cost it can't pay (`asActive`); an attack that locks the next turn (Rampaging
Thunder) costs nothing with another ready attacker on the Bench, a fifth with one nearly ready, else half
(`lockShare`); Night Joker weighs the copied attack's real damage (Powerful Rage); the last Bench spot goes to an N's
Pokémon Night Joker can copy, and a full Bench to a deck whose attack counts it (Do the Wave); Festival Lead's second
attack is always taken (both bots: the scripted one skipped it half the time) and counts double while Festival Grounds
is in play or in the hand; the Active a deck's Abilities need (Festival Lead for Boom Boom Groove) is preferred;
searches take a Stadium an Ability in play names; Adrena-Brain gets its Darkness Energy and moves 3 counters onto a
Knock Out or the Active; Janine's Secret Art picks both targets; Switch, switching Abilities and "this turn, more
damage" Supporters wait for a turn they help; Lillie's Determination and Judge still draw a full hand that can't
attack. Deck-outs 7% → 4%. Then Phantom Dive's six counters, which the bot had placed at random (the scripted bot still does): onto a Benched
Pokémon the counters left can Knock Out (most Prizes first), else the one with the least HP left.

Excadrill round (Avin, 2026-12-12), from Excadrill's games: attacking ends the turn, so an attack now scores below
every useful move (it used to outscore Energy when it could Knock Out, so Mega Excadrill ex hit with Undermine and
never reached Maximum Drilling's five Energy); Energy an effect attaches (Metal Maker, Crispin) goes where attaching
from the hand would (`energyScore`), counting the extra Energy an attack asks for (`fullCost`); evolving picks the
Pokémon with the most Energy, the Active on a tie; a Pokémon that can't attack is a worse wall the more Prizes it is
worth, and a free retreat swaps it out (Mega Skarmory ex sat Active); a search after this turn's Supporter (Team
Rocket's Petrel) prefers an Item to another Supporter, and Bench-filling Items while the Bench is short. Deck-outs
4% → 2%, median turns 17 → 14.

Basic Box round (Avin, 2026-12-19), from Kangaskhan/Ogerpon's games against Dragapult (fullbench's "Basic Box"): real
players attacked on 70% of their turns, first on their second, and took 3.1 Prizes by game turn 8; the bots attacked on
36%, first on their fifth, and took 0.5, so Dragapult had time to set up. Three causes, fixed: the bot's `weakTo` read
printed Weakness only, so Lillie's Clefairy ex's Full Moon Rondo looked half as strong against Dragons under Fairy Zone
(the engine doubles it); Energy Switch moved a random Energy to a random Pokémon (`switchPlan` now moves one only where
it brings an attack closer without costing the giver, and the card waits otherwise); and while no Pokémon can attack,
Energy goes first to the attack it completes, then to the one fewest Energy short (`energyScore`; only for an attack at
least half the side's best, so a Basic's small attack doesn't take it). Kangaskhan/Ogerpon against Dragapult 18% → 35%
(real 77% in 22 games, 60% on fullbench's whole-format page). Excadrill: its Drilbur and Beldum were Knocked Out in
the Active Spot about 1.5 times a game (real: 0.3), mostly a third Drilbur that Dragapult's Boss's Orders pulled up;
a Basic only worth evolving now stays in the hand once as many copies are in play as evolutions are left
(`spareBasic`). Excadrill against Dragapult 40% → 45% (real 82% in 17); Drilbur in the Active lost 0.82 → 0.62 a game.

Per-pair check after this round (1,000 games a pair, train-window records): 4 of 16 pairs miss, Dragapult beating
Kangaskhan/Ogerpon (bots 66%, real 23 ±18) and Excadrill (55%, real 18 ±18), and Festival beating both Kangaskhan
lists. Pooled: Dragapult 58% (real 44 ±10), Kangaskhan/Ogerpon 38% (68 ±13), Excadrill 49% (65 ±13) still miss.

Turn-one pressure (Avin, 2026-12-19, after LittledarkfuryTCG's Slop Box guide of 2026-11-15: the deck beats Dragapult by
attacking first and taking early Prizes): an attack's Knock Out on the Bench (Torrential Pump's 120) counts like one on
the Active, in the attack's score and in `potential`; Torrential Pump gives up its 3 Energy only for that Knock Out; and
Crispin goes ahead of other Supporters (Cyrano) when its Energy readies an attacker (`crispinReadies`). The list is
Avin's (3 Psychic Energy, 2 Cyrano). Kangaskhan/Ogerpon's first attack comes on its fourth turn at the median (was
fifth); against Dragapult 36% → 38% (real 77% in 22); pooled 42% (real 68 ±13). Still 4 of 16 pairs miss: the
heuristic tweaks have flattened out for this deck.

Openings and Dragapult (2026-12-19): the bot opened with Meowth ex (fewest Prizes, cheapest retreat), which loses
Last-Ditch Catch and hands Dragapult two Prizes; real Basic Box players open with Mega Kangaskhan ex in 37% of games and
Meowth ex in 3%. The opening Active now counts an Ability that works only from the Active Spot (Run Errand, +15) and
against one that works only when played onto the Bench (−10). The Dragapult list is Avin's (1 Moltres, 2 Darkness
Energy). Kangaskhan/Ogerpon against Dragapult 38% → 43%; Festival's misses against both Kangaskhan lists cleared, but
Kangaskhan/Rayquaza, which opens the same way, is now 64% pooled (real 49 ±13). Dragapult's bots match the real records
within the margin against Zoroark, Festival, Kangaskhan/Rayquaza and Alakazam; it is off only against Basic Box (bots 57%,
real 23 ±18) and Excadrill (56%, real 18 ±18), so those gaps sit with how those two decks are played.

Split re-cut (2026-12-19, Avin's decision C): `REAL_RECORDS` now come from the train window of the 2026-12-19 crawl
(190 games between two simulated decks, 2026-10-14 to 2026-12-13; 16 of the 21 pairs have 5 or more), not from the
55 games before 2026-12-02. Same bots (as merged in PR 72), 1,000 games a pair, each pair with 5+ real games checked on its
own against `realTarget`'s margin for that pair's games:

| Records | Pairs checked (5+ games) | Pairs missing | Decks missing pooled |
|---|---|---|---|
| Before 2026-12-02 (55 games) | 4 | 1: Dragapult over Kangaskhan/Ogerpon (bots 58, real 20 ±35) | Kangaskhan/Ogerpon (bots 45, real 75 ±30) |
| Train window to 2026-12-13 (190 games) | 16 | 4: Dragapult over Kangaskhan/Ogerpon (58, real 23 ±18) and over Excadrill (58, real 18 ±18), Kangaskhan/Rayquaza over Excadrill (bots 72, real 40 ±30), Zoroark over Festival (41, real 14 ±26) | Dragapult (57, real 45 ±10), Excadrill (46, 65 ±13), Kangaskhan/Ogerpon (46, 68 ±13), Kangaskhan/Rayquaza (63, 48 ±13) |

More pairs and narrower margins turn misses the old records hid into misses: with the old records only Dragapult's
pairs had 5 games, and Excadrill's pooled miss sat inside a ±28 margin. Zoroark over Festival sits on its edge (bots
41, limit 40): it passed in the PR 72 thread's 1,000-game run and misses in this one.

## Planner-guided bot (2026-12-19)

An attempt to make the bots plan a turn like the review engine, so Basic Box (Kangaskhan/Ogerpon) and Excadrill play
closer to their real records. Three pieces, all in this repo:

- **The board as the engine sees it** (`src/sim/toEngine.ts`): `toSnapshot(state, player)` turns a sim `GameState` into
  the engine's `Snapshot` from one player's seat, `simKnowledge` gives the engine's `Knowledge` pinned to the sim's
  printings (`simCardIds`), and `ownCards` the player's hand and their unseen cards as counts. The opponent's hand is
  named only as far as the player saw it (`shown`), their Prize cards and deck only as counts. Tests
  (`src/sim/__tests__/toEngine.test.ts`) check the board against the sim's, against the log reader's board on real games
  replayed through the simulator (`CheckInput.onBoard`), and that dealing the hidden cards again (`determinise`) leaves
  the converted board unchanged.
- **The planner on that board** (`planTurn`, `src/engine/policy.ts`): the review's own search (generate the turn's
  lines, shortlist 12 by the one-turn score, re-rank with the look-ahead), without what only a log can feed. No label
  uses it, so `ENGINE_VERSION` stays. `npx tsx scripts/planner-bench.ts` measures it on bot games: 15 to 60 ms a turn on
  average (median 6 to 18 ms, worst about 2 s), against 0.5 to 1.2 s for a full review turn, which also parses and runs
  the draw and order checks.
- **The bot** (`plannerAgent`, `src/sim/plannerAgent.ts`): `heuristicAgent`, unchanged, steered by the planner's best
  line, planned once a turn and again when the hand gains cards. It bends the heuristic choices toward the line: Energy
  from the hand to the line's Pokémon, the line's Supporter, Energy Switch move, effect Energy targets (Crispin, Teal
  Dance), gust target, attacker and attack, and before the turn ends what the line still has to do (bench, attach,
  gust, retreat or switch). Everything else stays the heuristic bot's.

**Result: it doesn't close the gaps.** `npx tsx scripts/planner-calibrate.ts --planner <decks>` (`REAL_RECORDS` from PR 91, the
2026-12-19 crawl's train window; per pair with 5 or more real games; same seeds for both bots):

| Bots | Pairs missing (of 16) | K/O v Dragapult (real 77%) | Excadrill v Dragapult (real 82%) | Pooled K/O (68%) | Pooled Excadrill (65%) | Pooled Dragapult (45%) |
|---|---|---|---|---|---|---|
| heuristic, 100 a pair | 5 | 42% | 39% | 44% | 44% | 56% |
| planner for K/O and Excadrill, 100 a pair | 4 | 34% | 37% | 41% | 44% | 59% |
| heuristic, 40 a pair | 5 | — | — | 47% | 47% | 53% |
| planner for every deck, 40 a pair | 3 | — | — | 46% | 51% | 66% |

Rows of 40 games a pair are rough (about ±15 points a pair). The one pair fewer at 100 is Festival v K/O moving inside its wide margin (6 real games), not the target pairs. Planned on
every deck, Dragapult gains most (66%), so the planner suits Dragapult's plan better than Basic Box's, as the heuristic
bot did. Why: the planner rates a turn by what the board can do with the cards in hand; it doesn't play draw and search
cards (it can't see what they find), and its lines attack on fewer turns than the heuristic bot does (47% against 53%
of K/O's turns; real players 70%). Basic Box's tempo comes from those draws and searches, so steering by the planner
can't add it. The planner costs about 25 ms a planned turn (100 a pair: 4 minutes on 4 cores for the 11 planned
pairs).

What this leaves for calibration: the heuristic bot stays the default and the planner bot is an option, not a fix.
The converter and `planTurn` are the pieces a search bot would reuse (one-turn rollouts on determinised copies, which
the simulator can afford at about 1 ms a game), and the list drift in the diagnosis (real K/O lists play Passimian,
Prism Energy, Tera Orb) is still unexplored.

## Search bot (2026-12-19)

After the planner-guided bot (above) didn't help, Avin picked search on the simulator itself. `searchAgent`
(`src/sim/searchAgent.ts`) answers each main-menu decision by flat Monte Carlo: for each move (up to 12, the heuristic
bot's own pick first) it plays the move on 8 copies of the game in which the cards it can't see are dealt again
(`determinise`), the same 8 copies for every move, plays each copy out to the end with `heuristicAgent` on both sides,
and takes the move that wins most often; the heuristic bot's move wins ties. Every other question stays the heuristic
bot's, and `heuristicAgent` is unchanged. Its notion of good play comes from game outcomes under the heuristic bots, not
from the review engine, so the calibration doesn't check the engine against itself.

Cost: about 3.3 ms a playout, 137 ms a decision, 5 s a game for the searching side. `npx tsx
scripts/planner-calibrate.ts --bot search --planner kangaskhanOgerpon,excadrill`, 100 games a pair: 26 minutes on 4 cores.

Calibration on `REAL_RECORDS` (the 2026-12-19 re-cut, PR 91), same seeds as the heuristic run (100 games a pair):

| Bots | Pairs missing (of 16) | K/O v Dragapult (real 77%) | Excadrill v Dragapult (real 82%) | Pooled K/O (68%) | Pooled Excadrill (65%) | Pooled Dragapult (45%) | Pooled K/Rayquaza (48%) | Decks missing pooled |
|---|---|---|---|---|---|---|---|---|
| heuristic | 5 | 42% | 39% | 44% | 44% | 56% | 64% | 4 of 7 |
| search for K/O and Excadrill | 3 | 52% | 60% | 55% | 61% | 50% | 60% | 0 of 7 |

The two Dragapult pairs still miss (by 7 and 4 points past their ±18 margin) and Zoroark v Festival, which no change
here touches, misses as before. Only the two decks under calibration searched; a searching pilot is a stronger pilot, so
the open check is every deck searching (about 4 times the cost), to see whether Dragapult then pulls ahead again.

## Strong bot (2027-01-01)

Itchy's goal of 2026-12-30 is a bot that plays at the level of a strong player. Itchy chose on 2027-01-01 to add it beside the
others: `heuristicAgent` and its target, the average Regionals player, stay as they are (the realistic opponents), and the
strong bot is judged on Day 2 results and by strong players reviewing its turns. It is a measuring tool like the rest of the
simulator and isn't in the app.

`strongAgent` (`src/sim/strongAgent.ts`) starts from the search bot's idea: play each candidate move out to the end on copies of
the game with the hidden cards dealt again, heuristic bots on both sides. Four things differ:

- **Every move is a candidate.** `searchAgent` tries the first 12 options, and the menu lists attacks and End turn last, so on a
  turn with many cards to play it never tries the attacks unless the heuristic bot picked one.
- **The questions inside cards and attacks are searched too**: what to search for, discard, gust, promote, where damage counters
  go. `redealAt` deals the hidden cards again in the middle of a turn, and keeps the cards the question shows the player.
- **Playouts go where they matter.** The weaker half of the candidates is dropped after 6 deals, and again after 12. The best one
  left must then beat the heuristic bot's move by a standard error on 24 fresh deals, or that move is played.
- **A win on the spot is taken.** When every other answer also wins its playouts, the scores tie and the heuristic bot's answer
  stands, and it answers some yes or no questions at random. So it once turned down the extra damage that won the game. A move
  that ends the game in a win on every deal of the first round is now played at once. Added after the results below.

What it still assumes: the opponent's real 60-card list is known (not their hand, deck order or Prize cards), and both players
go on like heuristic bots after the move. It leaves the coin flip and the opening set-up to the heuristic bot.

`npx tsx scripts/strong-ladder.ts --a strong --b heuristic --seed <fresh>` measures it: every pair of decks, mirrors included, with
each bot on each side, so two equal bots score 50% whatever the decks. A round is 98 games.

First results, 98 games each, fresh seeds, ± is a 95% margin. They were measured on the commit that adds this section (ebbe300), before the win on the
spot rule:

| Strong bot against | It wins | Seed |
|---|---|---|
| Heuristic bot | 82% ±8 | 141000001 |
| Search bot, 8 worlds | 83% ±8 | 143000001 |
| Itself, without the questions inside cards (`inside: false`) | 51% ±10 | 145000001 |

So it is well ahead of both older bots, and the gain comes from the menu: searching inside cards shows no gain at this size, which
rules out a large one. Which of the other two changes matters more wasn't separated. It changes the heuristic bot's move at 8 to 9%
of menu decisions, and takes 30 to 50 s a game on one core for one side.

**What this doesn't show.** Beating our own bots is not playing like a strong person: every playout is heuristic bots, so what they
never do (hold a card for two turns, play around a card) is undervalued. In N's Zoroark v Kangaskhan/Rayquaza, strong bots on both
sides gave 51% ±8 where Regionals gives 76% (160 games on 2026-12-31, the draft of this bot on b86900a). Strong players haven't
looked at its turns yet.

### Day 2 results

Labs' matchup pages have a Day 2 filter (`?d2`). Stuttgart (0082) and Las Vegas (0083) together have 647 matches between our seven
decks, so most of the 21 matchups have too few to judge alone: only Dragapult's with N's Zoroark, Excadrill and Kangaskhan/Ogerpon
have 60 or more decided matches. Where there are enough, they are close to the full field's.

| Matchup (first deck's match wins, ties left out) | Day 2 | Everyone |
|---|---|---|
| Dragapult v Kangaskhan/Ogerpon | 36% of 115 | 42% of 527 |
| Dragapult v N's Zoroark | 45% of 80 | 44% of 381 |
| Dragapult v Excadrill | 43% of 60 | 47% of 382 |
| Excadrill v Kangaskhan/Ogerpon | 53% of 45 | 58% of 189 |
| N's Zoroark v Kangaskhan/Ogerpon | 58% of 36 | 61% of 206 |

## Opening plans (2026-12-20)

Real players spend their first turns putting their deck's engine and win-condition Pokémon into play; the heuristic bot
searched and benched by raw attack strength, so it skipped Pokémon whose value is an Ability (Genesect ex's Metallic
Signal) and fetched Buddy-Buddy Poffin where real Excadrill players fetch Precious Trolley. `SETUP_PLANS`
(`src/sim/setup.ts`) gives each deck the board its real players build: the Pokémon, with copies, in play after their
second turn, measured on train-window sides (games of 2026-10-14 to 12-13, train split, validation and engine-test games
left out; 1,403 sides, read with `parseLog` and `replay`). A plan also says whether the deck goes first or second on
winning the coin flip, where real players clearly choose (Excadrill second in 152 of 192, Kangaskhan/Rayquaza second in
150 of 216, Festival and Alakazam first), and can add Pokémon against an opponent (Kangaskhan/Ogerpon wants Lillie's
Clefairy ex against a deck with Dragapult ex).

The bot (`heuristicAgent`) uses the plan through its third turn: a Pokémon the plan still wants is worth taking from any
search (`cardValue`, in the plan's order, one pick at a time so a search stops at the planned copies), is benched whatever
the Bench holds, and isn't a "spare" Basic; a Trainer that puts more of the missing Pokémon into play ranks higher
(`planFill`: Precious Trolley over Poffin), and so does a Supporter that finds such a Trainer (Team Rocket's Petrel).
After the third turn the plan is off, so a Basic it named that was Knocked Out isn't put down again for its own sake.
Dragapult's plan names Budew, Dunsparce and Munkidori too; with the plan on for the whole game the bot kept re-benching
them as free Prizes (Dragapult 40% pooled), which the three-turn limit fixed (45%).

Openings against real ones (bots, 30 games a deck against each other deck, end of the player's turn; real from the
train window):

| Deck | Bots | Real |
|---|---|---|
| Excadrill, going second, turn 1 | 4.6 Pokémon in play, Beldum on 93%, Genesect ex on 45% | 5.2, Beldum 97%, Genesect ex 82% |
| Excadrill v Dragapult, turn 3 | 1.2 Metang, 3.2 Energy on Mega Excadrill ex (was 0.5 and 1.3) | 2.35 Metang, 4.1 Energy |
| N's Zoroark, turn 3 | N's Zekrom in play on 79 to 81% | 80 to 81% |
| Alakazam, turn 2 | Kadabra on 70 to 79% | 79 to 81% |
| Kangaskhan/Rayquaza, turn 2 | Talonflame ex on 71 to 74% | 61 to 74% |

Calibration (`REAL_RECORDS`, heuristic bots on both sides, 300 games a pair, same seeds):

| Bots | Pairs missing (of 16) | Decks missing pooled | Dragapult v Excadrill (real 18%) | Pooled Dragapult (45%) | Pooled Excadrill (65%) |
|---|---|---|---|---|---|
| heuristic, before | 5 | 4: Dragapult, Excadrill, Kangaskhan/Rayquaza, Kangaskhan/Ogerpon | 61% | 57% | 44% |
| heuristic with opening plans | 3 | 2: Kangaskhan/Rayquaza (65%, real 48 ±13), Kangaskhan/Ogerpon (43%, real 68 ±13) | 29% | 45% | 64% |

Still missing: Dragapult over Kangaskhan/Ogerpon (57%, real 23 ±18) and under Kangaskhan/Rayquaza (37%, real 69 ±23),
and Festival v Kangaskhan/Ogerpon (6 real games). What is left is attacker choice, not set-up: both Kangaskhan decks'
bots attack with Mega Kangaskhan ex about 2.2 times a game, where real Kangaskhan/Rayquaza players attack with
Talonflame ex (1.44 a side) and Mega Rayquaza ex (1.03; Kangaskhan 0.34), and real Kangaskhan/Ogerpon players use
Lillie's Clefairy ex's Full Moon Rondo against Dragapult (17 times in 21 games, 11 of the 14 Dragapult ex they Knocked
Out). Genesect ex also still lands on the first turn less often than for real players.

## Attacker choice for the Kangaskhan decks (2026-12-20)

With the opening plans in, both Kangaskhan bots still attacked with Mega Kangaskhan ex about 2.2 times a game. Real
games (train window; 216 Kangaskhan/Rayquaza and 145 Kangaskhan/Ogerpon sides, 1,826 own turns) show Kangaskhan/Rayquaza
treating Kangaskhan as a draw engine: it starts the turn Active for Run Errand and pivots out for free (Latias ex), the
Energy from the hand skips an empty Kangaskhan while Talonflame ex or Mega Rayquaza ex still lacks Energy (96% of 431),
Talonflame ex attacks on turns 1 to 3 (Talon Hunt on 93% of those turns when it is ready), Mega Rayquaza ex after, and
Kangaskhan attacks only when its 200 Knocks Out or nothing else is ready (96% of its 74 attacks).

A plan can now name `engine` Pokémon and an ordered `attackers` list (`src/sim/setup.ts`). The bot gives an engine
Pokémon its first Energy only once no listed attacker in play lacks Energy (`energyScore`), and ranks attackers
(`attackRank`, used for retreating and promoting): a Knock Out first, by the list's order with the engine last; without
one, an attacker inside its turn window (Talonflame ex on turns 1 to 3), then damage. The bot also no longer peeks at
coin flips: "200+, flip until tails" counts at its printed 200 (`damageNow`), as real players do.

Kangaskhan/Rayquaza's bots now attack like the real ones (per game: Talon Hunt 1.5, Storm Emerald 1.3, Rapid-Fire Combo
0.65; real per side 1.44, 1.03, 0.34). Kangaskhan/Ogerpon is different: Kangaskhan is its most used real attacker, and
starving it for the others took the bots from 44% to 32% pooled, so at that step the plan ordered the attackers (Lillie's
Clefairy ex first) without an engine. It names one now, under a milder Energy rule ("Kangaskhan as the wall", below).

Calibration (300 games a pair, same seeds as above):

| Bots | Pairs missing (of 16) | Decks missing pooled | Pooled Kangaskhan/Rayquaza (real 48 ±13) | Pooled Kangaskhan/Ogerpon (68 ±13) |
|---|---|---|---|---|
| opening plans | 3 | 2 | 65% | 43% |
| opening plans and attacker choice | 4 | 1 | 58% | 42% |

The pairs missing: Dragapult under Kangaskhan/Rayquaza (46%, limit 46), Dragapult over Kangaskhan/Ogerpon (58%, real 23
±18), Festival under Kangaskhan/Rayquaza (32%, limit 29) and over Kangaskhan/Ogerpon (47%, limit 47; 6 real games).
Kangaskhan/Ogerpon still plays too weakly against Dragapult: real players won 17 of 22, closing with Full Moon Rondo
(21 of 21 Knocked Out), and the real lists are broader than the simulator's (Passimian, Raging Bolt and Iron Leaves
builds share the label).

### Rebuilding the plans, and what they change for the search bot (2026-12-20)

`npx tsx scripts/sim-openings.ts <prepared dir>` recounts the plans from a crawl. It gives the Pokémon in play at the end
of each side's second own turn, the coin-toss choices and the real records. On the 2026-12-19 re-cut's train window, it
reproduces every side count above and every pair of `REAL_RECORDS`. Its board rule (in play on 50%+ of sides, at the
median copies) differs from the hand-written plans in three places:

- Dragapult's Dunsparce and Munkidori are just under 50%.
- Excadrill's turn-2 median is 1 Drilbur. The plan's 2 comes from going-second turn-1 boards.
- The coin-toss choices may not match the plan's `choose` for Zoroark, Kangaskhan/Rayquaza and Excadrill. The first
  count credited some choices to the player who only called the flip, so these need recounting with the fixed script.

Lillie's Clefairy ex against Dragapult rests on the attack evidence (Full Moon Rondo), not on board counts. The bot adds
it only once the opponent has shown a Dragon Pokémon (`seenMax`), not from their deck or hand.

The plans are read from the same train-window games the calibration checks against, so they may fit the gate. The
validation split (2026-12-14 to 12-15) has 26 games between two simulator decks, too few to check on.

`searchAgent` plays out with `heuristicAgent`, so the plans change it too. Its calibration with Kangaskhan/Ogerpon and
Excadrill searching (same command and seeds as above, 100 games a pair, about 33 minutes on 4 cores):

| Bots | Pairs missing (of 16) | Decks missing pooled | Pooled K/O (68%) | Pooled Excadrill (65%) | Pooled K/Rayquaza (48%) |
|---|---|---|---|---|---|
| search, PR 92 (main before this PR) | 3 | 0 | 55% | 61% | 60% |
| search, opening plans only (a step of this PR) | 4 | 1 | 57% | 71% | 64% |
| search, this PR before 13d2b3e (plans and attacker choice) | 4 | 0 | 56% | 74% | 56% |
| search, plans, attacker choice and the Kangaskhan wall (moved to PR 100) | 4 | 2 | 53% | 72% | 63% |
| search, this PR after 13d2b3e (review fixes) | 3 | 2 | 50% | 72% | 61% |
| search, plus the Kangaskhan wall (PR 100 at 036d55b) | 2 | 1 | 56% | 70% | 67% |
| search, plus the Dragapult fixes below (PR 100 at cb6b1c2) | 2 | 2 | 48% | 66% | 63% |

The review fixes (2026-12-20) let the bots bench a planned Basic from the hand even when that copy is the only one, and
score flip-until-tails attacks through their damage rule with the coin on tails. With them, the heuristic calibration
(300 games a pair) has 3 of 16 pairs and 2 of 7 decks missing (Kangaskhan/Rayquaza 62%, limit 61; Kangaskhan/Ogerpon
45%). Before the fixes, with the plans and attacker choice, the search run's missing pairs were Dragapult v Kangaskhan/Rayquaza (45%, limit 46), Dragapult v
Kangaskhan/Ogerpon (41%, real 23 ±18), Zoroark v Excadrill (15%, limit 16) and Festival v Kangaskhan/Rayquaza (35%, limit
29). The plans fixed two of PR 92's misses (Excadrill v Dragapult and Zoroark v Festival) and brought these in. Keeping
Mega Kangaskhan ex Active as a wall, as real players do, made Kangaskhan/Rayquaza's bots stronger still (pooled 63%, 2
of 7 decks missing); see "Kangaskhan as the wall" below.

### Kangaskhan as the wall (2026-12-20)

Real games (same window and sides) show Mega Kangaskhan ex as both decks' wall as well as their draw engine. It ends
own turn 1 Active on 56% (Kangaskhan/Rayquaza) and 52% (Kangaskhan/Ogerpon) of sides, with no Energy 77% and 59% of the
time, using Run Errand 96 to 100% of those turns and attacking 2 to 5%. Before another Pokémon's first attack it ends
65% and 74% of the turns Active and takes 53% of the opponent's hits after turn 1. Players switch it out for a Pokémon
that is ready to attack (83% and 71% of switches), mostly by a free retreat with Latias ex in play.

The bots now follow this:

- An `engine` Pokémon leads (`setupActive`).
- It isn't retreated for a wall or a half-built attacker. It retreats only when a Benched attacker ranks higher
  (`switchFirst`). A badly damaged Kangaskhan (120 HP or less) also comes out when the retreat is free (added
  2026-12-23): of 41 such Kangaskhan/Rayquaza turns real players moved it out on 29.
- It waits for its first Energy only while that Energy would bring a planned attacker closer to its attack, so the
  Energy no longer goes to Latias ex instead.
- Kangaskhan/Ogerpon's plan now names Kangaskhan as its engine too. The earlier rule, no Energy for the engine while any
  planned attacker lacked some, took these bots from 44% to 32% pooled; at PR 100 it gives 37%, the current rule 43%, and
  no engine 44%.

What the Kangaskhan/Rayquaza bots now do, against real games:

| Measure | Bots | Real |
|---|---|---|
| Kangaskhan Active at the end of own turn 1 | 56% (was 43%) | 56% |
| Kangaskhan attacks, of the turns it ends Active | 36% (was 39%) | 24% |
| Kangaskhan's share of the damage taken | 28% | 26% |

Kangaskhan/Ogerpon's bots still attack with Kangaskhan on 56% of the turns it ends Active (real 37%). Their first
attack with another Pokémon comes on own turn 5 at the median, where real players' comes by turn 3 on 85% of sides.
Real players power Teal Mask Ogerpon ex with Teal Dance (45% of the early Energy), but the simulator's list has 2 Teal
Mask Ogerpon ex and 6 Grass Energy. That is a gap in the list, not in play.

Calibration (300 games a pair, heuristic bots, PR 100 at 036d55b): 2 of 16 pairs miss, and 2 of 7 decks miss pooled.
Kangaskhan/Rayquaza is at 68% (real 48 ±13) and Kangaskhan/Ogerpon at 43% (real 68 ±13). On `main` at 2c827a1 (PR 98)
the same run gives 3 pairs, 2 decks, 62% and 45%. With Kangaskhan/Ogerpon and Excadrill searching (100 games a pair, at 036d55b), 2 of 16 pairs miss and
1 of 7 decks: Kangaskhan/Rayquaza is at 67% and Kangaskhan/Ogerpon at 56% (PR 98 at 13d2b3e: 3 pairs, 2 decks, 61% and
50%). Playing Kangaskhan/Rayquaza more like real players
makes its bots stronger than real players' results. A likely reason is that the opponents' bots don't punish an empty
wall and a Bench still being built the way real players do. Real Dragapult beat Kangaskhan/Rayquaza 11 of 16, and the
heuristic bots' Dragapult wins 33%.

### Dragapult as the opponent (2026-12-23)

Compared on the train window (216 Kangaskhan/Rayquaza sides, 29 of them against Dragapult; 676 Dragapult sides), the
largest difference from the sim at PR 100 ce7f7f6 was the sim's Dragapult: it had Dragapult ex ready by the end of its
own turn 3 in 5% of games (real 48%). The bots now:

- search for Drakloak and Dragapult ex once their Basic is down, ahead of the plan's other Basics (`evolve`);
- put an Energy their line still needs on the Dreepy line first (`load`);
- put Phantom Dive counters that can't Knock Out yet on the Pokémon worth the most Prizes, then the most damaged one
  (replaced by "Phantom Dive's counters", below).

| Sim Dragapult against Kangaskhan/Rayquaza, heuristic bots (PR 100 at cb6b1c2, 200 games) | Before | After | Real |
|---|---|---|---|
| Dragapult ex in play by the end of own turn 3 | 30% | 46% | 48% |
| Dragapult ex ready to attack by then | 5% | 17% | 48% |
| Games with no Phantom Dive | 44% | 34% | 10% |

Calibration at cb6b1c2: heuristic bots (300 games a pair), 2 of 16 pairs and 3 of 7 decks miss pooled
(Kangaskhan/Rayquaza 64%, Kangaskhan/Ogerpon 39%, Dragapult 56% against 45 ±10). With Kangaskhan/Ogerpon and Excadrill
searching (100 games a pair), 2 of 16 pairs and 2 of 7 decks: Kangaskhan/Rayquaza 63% (real 48 ±13) and
Kangaskhan/Ogerpon 48% (real 68 ±13). Kangaskhan/Rayquaza is closer but still misses. A truer Dragapult also beats the
Kangaskhan/Ogerpon and Excadrill bots more often than real players do, so those two bots are the next gap.

Not yet followed: real Dragapult's Boss's Orders often takes no Knock Out (9 of 24), its Unfair Stamp answers a big
opposing hand, and its Energy is still ready later than real players'.

### Phantom Dive's counters (2026-12-24)

Real Dragapult players use the six counters to set up later Knock Outs. Train window (engine-test games left out), 620
Phantom Dives onto a Bench:

- 325 could Knock Out nothing on the Bench. On 252 of them (78%) the counters left a Pokémon on 60 HP or less, where the
  next Phantom Dive's counters finish it, or took one from over 200 HP to 200 or less, where its damage does. Of the 119
  whose outcome the log shows, 98 lost such a Pokémon within the player's next two turns.
- Against the two Kangaskhan decks it was 35 of 42 (Mega Kangaskhan ex, Ethan's Ho-Oh ex and Mega Rayquaza ex most).
- The rule before this ("most Prizes, then most damaged") did it on 43% of the same boards.
- Boss's Orders took no Knock Out on 169 of 383 plays; the bots play it only for one. Not changed here.

These counts, and the 57% below, come from throwaway scripts (`real-dives.mts` and `compare-rules.py`, kept in the Itchy
project's files, not in this repo). Run again on 2026-12-24, they give the same numbers.

The heuristic bot now picks the split of the counters that is worth most by `counterScore`: Knock Outs now, then the
Pokémon left in one of those two ranges, by Prizes, then the one nearest a Knock Out. On the 325 boards it puts 57% of
the counters where the real player did (38% before); these are the boards the weights were chosen on. `searchAgent` also looks ahead: when the attack it
chose places counters, it plays out the 12 best splits on its re-dealt copies and takes the one that wins most.

It doesn't change who wins. Dragapult's win rate, 300 games a pair, the other deck on the heuristic bot:

| Dragapult's bot | v Kangaskhan/Rayquaza (real 69%) | v Kangaskhan/Ogerpon (23%) | v Excadrill (18%) |
|---|---|---|---|
| heuristic, PR 100 at 0894fe3 | 46% | 64% | 38% |
| heuristic, new counter rule | 47% | 64% | 40% |
| the same, look-ahead on counters (8 copies) | 47% | 64% | 40% |
| the same, look-ahead on counters (24 copies) | 48% | 64% | 41% |

The look-ahead kept the rule's split on 489 of 522 Phantom Dives. The bots do follow up: 65 to 72% of the set-up
Pokémon whose outcome is known were Knocked Out within two turns. What is missing is the attack itself. In games with a
Phantom Dive the bots make about as many as real players (2.2 v Kangaskhan/Rayquaza; real 1.9 v both Kangaskhan decks), but they never make one in
36% of games (real 10%, above). Getting Dragapult ex ready sooner is the next lever.

Letting Dragapult search its main moves too gave 36% v Kangaskhan/Rayquaza over 100 games, with or without the counter
look-ahead; the heuristic bot wins 34% of the same 100. These runs used an earlier tie-break in the counter rule.

Calibration with the new rule (heuristic bots, 300 games a pair): 2 of 16 pairs and 3 of 7 decks miss pooled, as before.
Dragapult is at 58% (56% before; real 45 ±10), Kangaskhan/Rayquaza 64% and Kangaskhan/Ogerpon 39%, both unchanged. The
search run is in "Kangaskhan/Ogerpon's real record: the same list only" below, against that new record.

### Getting Dragapult ex ready sooner (2026-12-24)

Before is PR 122 at 7858d90, after is PR 132 at 8962a25. Real sides are the opening plans' 434 train-window Dragapult
sides; the bots' are
480 games (80 against each other deck, heuristic bots). "Ready" is a Dragapult ex holding Fire and Psychic Energy at the
end of the player's own turn.

| | Real | Bots before | Bots after |
|---|---|---|---|
| Ready by turn 3 | 40% | 28% | 39% |
| Ready by turn 4 | 62% | 45% | 63% |
| No Phantom Dive all game | 24% | 24% | 18% |

What changed, each from a gap against real play:

- **Recon Directive kept a random card of the two.** The bot had no rule for the question. It now takes the more useful
  one (`cardValue`).
- **Recon Directive before Dragapult ex.** Real players used it first on 505 of the 534 turns they evolved into Dragapult
  ex; the bots did on 325 of 776, losing the Ability's card. Now 698 of 800 (counted before the first fix above).
- **The Energy type the Dreepy line lacks** is searched for ahead of a new Basic (`loadCost` in `setup.ts`).
- **Budew holds the Active Spot** through turn 3 until a Dragapult ex is ready (`hold` in `setup.ts`). With Budew in play
  and none ready, real players ended turns 1, 2 and 3 with it Active 82%, 88% and 81% of the time; the bots 62%, 52% and
  33%, now 72%, 58% and 56%.

Effect on the pooled check. The search run is the gate's (100 games a pair, search bots for Kangaskhan/Ogerpon and
Excadrill); only the six Dragapult pairs were replayed, since the others play the same games as before, and the pooled
rates were recombined from the rounded pair rates. The heuristic run is 300 games a pair.

| Deck | Real | Search before | Search after | Heuristic before | Heuristic after |
|---|---|---|---|---|---|
| Dragapult | 49% | 50% | 58% | 57% | 65%, miss |
| N's Zoroark | 48% | 35%, miss | 32%, miss | 37% | 35% |
| Festival | 40% | 36% | 36% | 39% | 38% |
| Kangaskhan/Rayquaza | 49% | 64%, miss | 60% | 64%, miss | 62%, miss |
| Alakazam | 42% | 41% | 39% | 43% | 41% |
| Excadrill | 69% | 67% | 66% | 61% | 57% |
| Kangaskhan/Ogerpon | 49% | 52% | 48% | 40% | 35%, miss |

In the gate's run Kangaskhan/Rayquaza now passes and N's Zoroark is the only deck that misses, by more than before.
Dragapult passes there (limit 60%) but is over its target with heuristic bots everywhere (65%): it now sets up as fast as
real players and wins more than they do, so the decks across from it still play too weakly.

### N's Zoroark's opening (2026-12-24)

Before is PR 132 at 8962a25, after is PR 132 at 1922cba. Real sides are the train-window N's Zoroark sides (233 with
mirror matches counted twice); the bots' are 360 games, 60 against each other deck. "Ready" is an N's Zoroark ex holding
two Energy at the end of the player's own turn.

| | Real | Bots before | Bots after |
|---|---|---|---|
| Ready by turn 3 | 70% | 30% | 54% |
| Ready by turn 4 | 86% | 46% | 72% |
| Night Joker used by turn 3 | 66% | 29% | 47% |

What changed, with the pooled N's Zoroark rate after each step (heuristic bots, 300 games a pair, 35% before):

- **Energy goes on the N's Zorua line first**, two of them, and N's Zoroark ex is searched for once its Basic is down
  (`load`, `loadCost` and `evolve` in `setup.ts`): 40%.
- **N's PP Up goes on the line.** The bot had no rule for the question and picked at random, so 49% went on N's Zekrom or
  N's Reshiram, which never attack; real players put 98% of 384 on the line: 43%.
- **Janine's Secret Art** picks its targets like an Energy from the hand: 43%.
- **Trade keeps N's Zoroark ex and N's PP Up**, and discards an Energy for N's PP Up to attach or a Buddy-Buddy Poffin the
  Bench has little room for: 43%.

Tried and left out, since none raised the win rate or the ready rate clearly: holding Ultra Ball until turn 2, an order
for the draw Supporters, and Subjugating Chains for Binding Mochi's 40 damage. The bots still hold fewer cards than real
players (3.8 against 6.6 after turn 3), which is probably most of the gap that is left. (Subjugating Chains for Binding
Mochi went in later, with PR 133.)

**The gate now passes**, with the changes above on top of PR 122 (search bots for Kangaskhan/Ogerpon and Excadrill, 100 games a
pair). The first column recombines the earlier run with the Zoroark pairs replayed; the second is every pair on fresh
seeds (`--seed 500001`), run in parts and pooled from the rounded pair rates.

| Deck | Real | Allowed | Same seeds | Fresh seeds | Heuristic bots, before | Heuristic bots, after |
|---|---|---|---|---|---|---|
| Dragapult | 49% | 39 to 60% | 58% | 58% | 65%, miss | 65%, miss |
| N's Zoroark | 48% | 35 to 60% | 39% | 40% | 35% | 43% |
| Festival | 40% | 25 to 55% | 34% | 33% | 38% | 37% |
| Kangaskhan/Rayquaza | 49% | 36 to 62% | 58% | 61% | 62%, miss | 60% |
| Alakazam | 42% | 26 to 58% | 37% | 38% | 41% | 39% |
| Excadrill | 69% | 56 to 81% | 65% | 63% | 57% | 55%, miss |
| Kangaskhan/Ogerpon | 49% | 36 to 63% | 46% | 44% | 35%, miss | 33%, miss |
| Pairs that miss | | 3 of 18 | 2 | 0 | 3 | 4 |

It passes narrowly: on fresh seeds Kangaskhan/Rayquaza is within a point of its limit and Dragapult within two. With
heuristic bots for every deck, three decks still miss.

### Kangaskhan/Ogerpon's real record: the same list only (2026-12-24)

`REAL_RECORDS` had counted two builds of Kangaskhan/Ogerpon as one deck. The simulator plays the Crispin build. The other
(Tera Orb, Bug Catching Set, Prism Energy) won 13 of 15 against the simulator's decks, nearly all of its games from the
uploader's side and from four days. The record now holds only games with the Crispin build (`sameList`), and adds the ones
played on fullbench from 2026-12-20 to 12-24 (`LATER_RECORDS`):

| Crispin games against the simulator's decks | Won |
|---|---|
| Train window, Crispin shown | 16 of 26 |
| Train window, neither card shown but Energy types that fit | 2 of 4 |
| 2026-12-20 to 12-24 | 8 of 23 |
| Together | 26 of 53 (49 ±13) |

The other six decks' real lists match the simulator's closely (87 to 100% of the cards a side showed, at the median), so
their games all still count. About 90 games would bring the margin to ±10.

Calibration against this record (PR 122):

| Bots | Pairs missing | Decks missing pooled | K/Ogerpon (real 49 ±13) | K/Rayquaza (49 ±13) | Dragapult (49 ±10) | Zoroark (48 ±13) |
|---|---|---|---|---|---|---|
| heuristic, 300 games a pair | 1 of 18 | 1 of 7 | 40% | 64% | 57% | 37% |
| K/Ogerpon and Excadrill searching, 100 games a pair | 1 of 18 | 2 of 7 | 52% | 64% | 50% | 35% |

Kangaskhan/Ogerpon passes. Kangaskhan/Rayquaza still misses, and in the search run N's Zoroark misses by under a point,
so the gate still fails. Two more pairs now have 5 real games, so 18 pairs are checked, and P2-Q5's rule allows 3 misses.

Three limits (from the review of PR 122):

- The later games matter. Without them the Crispin record is 18 of 30 (60%): the search bots still pass (51%), the
  heuristic bots miss (39%). Measured by Scratchy at 7858d90, in the review.
- `sameList` goes by the cards a game showed, so a short game that showed too few is dropped, whichever build it was.
- The deck's opening plan (`SETUP_PLANS`) and `REAL_WIN_RATES` still count both builds.

Changes:

- 2026-12-24 (Avin): Kangaskhan/Ogerpon's real record counts only games with the simulator's build, and includes the games
  of 2026-12-20 to 12-24. Before, it counted every Kangaskhan/Ogerpon game of the train window (32 of 47, 68%).

### The gate (`P2-Q5`, 2026-12-24)

What the bots must match, checked by `scripts/planner-calibrate.ts` (`src/sim/gate.ts`). Avin accepted these rules on 2026-12-24.

**The bots pass** when, at 400 games a matchup on seeds not used to make the change:

1. every deck is within 10 points of its Regionals rate over all its opponents;
2. no matchup is more than 5 points off after noise is taken off (with under 100 Regionals matches, only if online
   tournaments show it too: "The online check" below);
3. each deck's pace is within 10 points of real players', by the end of its own third turn: an attacker ready, a first attack
   with one, a first Knock Out (`src/sim/pace.ts`).

The target is the average Regionals player (`REGIONAL_RECORDS`; "Regionals as a second target" below says where it comes
from). Our own real games are printed for context and decide nothing. Online tournaments never set the target. With fewer games, missing matchups or no pace, the
report gives no verdict.

**The bots judged** are the heuristic bot for every deck (`GATE_BOTS`), and what the script plays unless told otherwise. Runs with stronger bots get no
verdict. Of the three setups tried with all seven decks alike, it is the closest to Regionals: at 400 games a matchup on
`--seed 4000001`, the mean gap was 10.5 points with heuristic bots, 14.9 with every deck searching, and 14.1 with a search that
checks each change on 16 fresh deals first (that check isn't in the code). The search runs were at 1e739ff, [on
GitHub](https://github.com/AvinDesilva/pokemon-ai-agent/actions/runs/51718951991).

**Noise.** A gap's margin holds the luck of both sides: the bot games and the Regionals matches (through the best-of-three
conversion). What is left is the gap less that 95% margin. A gap is worth fixing when it is 5 points or more, clears its
own margin, and passes Benjamini-Hochberg over all matchups (about 1 in 10 flagged gaps is expected to be luck). The deck
with the most left over its flagged matchups comes first. Noise can't show an unfair comparison, such as different lists.

**The online check** (`P2-Q5`). 10 of the 21 matchups have under 100 Regionals matches (`THIN_MATCHES`), four of them under 50, where
the margin is about 10 points. There a gap is worth fixing, or fails the bots, only if online tournaments show it too: the bots 5 points
or more off there as well, on the same side. With 100 matches or more, Regionals decides alone. The online results are
`ONLINE_RECORDS` (`src/sim/compare.ts`): 119 to 788 decided games a matchup from play.limitlesstcg.com since Delta Reign came out on
2026-11-06, read on 2026-12-28. They need reading again when the Regionals change. Four things to know:

- They are single games. Of the players in the 120 largest tournaments since November, 96% played best-of-one rounds; only top cuts are longer.
- They sit close to Regionals: 3.5 points apart on average over the 21 matchups. The furthest are Festival v Kangaskhan/Ogerpon
  (51% online, 39% at Regionals) and N's Zoroark v Kangaskhan/Rayquaza (68% v 76%).
- The set matters. Alakazam beat N's Zoroark in 56% of games under the set before (Pitch Black), and in 49% since.
- The check only takes gaps away, and seldom: it is not a looser rule for thin matchups. A thin matchup already needs a gap of about 12 to
  16 points to fail, so online has to differ from Regionals by about as much. With the bots' rate swept from 0 to 100% in each thin
  matchup (400 games, the others as on seed 81000001), it drops a failure in one, Festival v Kangaskhan/Ogerpon with the bots at 53 to
  55%, and a gap worth fixing in four, over 2 to 8 points of the bots' rate. Found by Scratchy in the review of PR 175.
- Kangaskhan/Ogerpon online is the simulator's build too: of 1,426 published "Basic Box" lists in the 150 largest tournaments since Delta
  Reign came out, 1,366 play Crispin and 8 Tera Orb.

On the bots of 9d84b00 (1,500 games a matchup, seeds 81000001 and 83000001) it changes nothing: online shows every flagged gap too.

**A change to the bots may go ahead** when the mean gap shrinks and no deck, matchup or pace mark gets worse by more than
noise can explain. Save a run with `--json`, then give it to the next with `--before`, on the same seed. Anything else is Avin's call.
A matchup counts as worse past 2.8 standard errors, which keeps false alarms over the 21 matchups to about 1 run in 20.

**On GitHub.** The `Bot check` workflow (`.github/workflows/bot-check.yml`) plays a check on eight machines and joins the
parts (`--merge`), with a second version to compare with if asked. It is started by hand, needs no secrets and only reports.

**A PR that changes how the bots play can't change this check**, its limits, its targets or its pace numbers.

**Pace.** `scripts/sim-pace.ts` counts real sides in the train window (2026-10-14 to 12-13), without the validation,
held-out and engine-regression games. Only attacks with a deck's main attackers count (`PACE_ATTACKERS`), so chip damage and
Itchy Pollen don't hide a slow start. Four limits: these are online games, not Regionals; real sides
count against every opponent, the bots only against the simulator's six other decks; fullbench keeps only games
of six turns or more, so only simulated games that long count too; and with 90 to 434 sides a deck, the real shares carry a margin of
about ±5 to ±10 points, which the 10-point limit doesn't widen for.

First run (heuristic bots for every deck, 400 games a matchup, `--seed 2000001`), on `main` at 2339b8b and on PR 133 at a49c96e:

| | main | PR 133 |
|---|---|---|
| Decks more than 10 points off | 3 of 7 | 2 of 7 |
| Matchups more than 5 points off after noise | 11 of 21 | 6 of 21 |
| Mean gap | 13.9 | 9.9 |
| Pace marks more than 10 points off | 18 of 21 | 9 of 21 |

Both fail. PR 133 closes most gaps but opens one by more than noise: N's Zoroark v Alakazam, 3 to 14 points.

Changes:

- 2026-12-27 (Avin, `P2-Q5`): a matchup with under 100 Regionals matches counts as off only if online tournaments agree. Before, Regionals
  alone decided every matchup.
- 2026-12-25 (Avin, `P2-Q5`): the gate judges the heuristic bot for every deck. Before, it judged the search bot for
  Kangaskhan/Ogerpon and Excadrill and the heuristic bot for the other five.
- 2026-12-24 (Avin, `P2-Q5`): the gate is the three checks above. Before, it checked the bots against our own real games
  (`REAL_RECORDS`): every deck within 10 points or its record's margin, and at most as many of the pairs with 5 or more
  real games missing as chance allows 95% of the time (3 of 18). It counted only the real side's noise, had no set number
  of games, and didn't look at pace.

### Regionals as a second target (2026-12-24)

Real players' level may matter (Avin: Dragapult could be a deck average players misplay), and our own real records are
thin: 3 to 20 games a pair. So `planner-calibrate.ts` now also prints a check against matches at two Regional
Championships, Stuttgart (2026-11-28 to 11-29) and Las Vegas (2026-12-04 to 12-06), from labs.limitlesstcg.com
(events 0082 and 0083; `REGIONAL_RECORDS` in `src/sim/compare.ts`): 37 to 527 decided matches a pair. It was
first printed beside the gate; since later that day it is the gate's target (see "The gate" above). In this section and those
before "The gate", "the gate" means the old one, on our own games.

- **The lists are close.** A sample of 26, from high to low finishers, shares this many of 60 cards with the simulator's:
  Dragapult 56 to 59, N's Zoroark 53 to 55, Festival 54 to 56, Kangaskhan/Rayquaza 48 to 57, Alakazam 53 to 57, Excadrill
  48 to 54, Kangaskhan/Ogerpon ("Basic Box") 53 to 57. All six Basic Box lists are the Crispin build. Archetype records
  can't be filtered list by list.
- **Best of three.** A better deck wins a match more often than a game, so match rates are turned into single-game rates
  (`gameRate`). Ties (unfinished matches) are left out. Pairs may be off by 10 points, or their own margin if wider.
- Variants the site lists apart are left out: Dragapult with Blaziken, Dusknoir or Dudunsparce, and "Seaking Festival Lead".

| Deck | Regionals | Matches | Our games | Search bots (gate run, fresh seeds) | Heuristic bots |
|---|---|---|---|---|---|
| Dragapult | 51% | 1,908 | 49% | 58% | 66%, miss |
| N's Zoroark | 53% | 942 | 48% | 39%, miss | 44% |
| Festival | 45% | 415 | 40% | 33%, miss | 36% |
| Kangaskhan/Rayquaza | 43% | 633 | 49% | 59%, miss | 57%, miss |
| Alakazam | 46% | 590 | 42% | 39% | 41% |
| Excadrill | 53% | 908 | 69% | 65%, miss | 57% |
| Kangaskhan/Ogerpon | 51% | 1,252 | 49% | 42% | 31%, miss |
| Pairs that miss | | | | 15 of 21 | 11 of 21 |

The bots' rates differ a little from the gate's because each target weighs opponents by its own matches. The largest gaps:
Dragapult v N's Zoroark (bots 71%, Regionals 46%), Festival v Kangaskhan/Rayquaza (24% v 50%), Kangaskhan/Rayquaza v
Alakazam (76% v 51%).

### Playing closer to Regionals (2026-12-24)

Avin chose Regionals as what the bots must match before ops issue 40 closes. This round fixed how the heuristic bots
play, not any deck list:

- **Damage boosts count.** Black Belt's Training, Kieran, Gladion's and Binding Mochi with Subjugating Chains are played
  when they make a Knock Out.
- **No more random answers** to yes/no questions (Psychic Draw, Last-Ditch Catch), attach targets, Crispin and Rare Candy.
- **Less waste.** Energy stays off weak support Pokémon, a stuck Active gets Energy to retreat, a Stadium that switches off
  the bot's own Abilities is replaced, and Bench size follows the real limit.
- **Opening plans** for Excadrill and Kangaskhan/Ogerpon were tightened (`SETUP_PLANS`).

Heuristic bots for every deck, against the Regionals rates; limit 10 points. Before is PR 132 at ea8cc09 (seed 300000),
now is PR 133 at 09bb873 (seed 5000000):

| Deck | Regionals | Before (200 a pair) | Now (600 a pair, fresh seeds) | Check |
|---|---|---|---|---|
| Dragapult | 51% | 64% | 60% | ok, just |
| N's Zoroark | 53% | 44% | 46% | ok |
| Festival | 45% | 39% | 37% | ok |
| Kangaskhan/Rayquaza | 43% | 54% | 62% | **miss** |
| Alakazam | 46% | 42% | 53% | ok |
| Excadrill | 53% | 62% | 53% | ok |
| Kangaskhan/Ogerpon | 51% | 30% | 32% | **miss** |

Pairs off by more than their limit: 13 of 21.

With the look-ahead (search) bot for Kangaskhan/Ogerpon only, also at 09bb873, 100 games a pair, seed 700001, and the table's
rates for the
other pairs, Kangaskhan/Ogerpon wins 41%, 10.3 points under Regionals, so a narrow miss. Kangaskhan/Rayquaza still misses
(60%), and beating Kangaskhan/Ogerpon less often puts N's Zoroark (42%) and Festival (34%) 1 to 2 points outside too.
Again 13 of 21 pairs miss. At 100 games a pair a pair's rate is good to about ±10 points.

**What is left.** Kangaskhan/Rayquaza is as fast as in real games, and its card effects check out. Its opponents are the
gap: on their turns 2 to 4 they do about 30, 95 and 125 damage a turn to it, against 81, 141 and 181 in our real
train-window games (every opponent there, also decks the simulator lacks).
Kangaskhan/Ogerpon attacks on its second turn in 47% of games; real players do in 77%, though that count includes the
Tera Orb build.

### Kangaskhan/Rayquaza's opponents (2026-12-24)

Kangaskhan/Rayquaza won too much because its opponents hit too softly on their turns 2 to 4. Two causes, both checked
against the train-window games (engine-test games left out):

- **Legendary Pyroduct** (Evolution Pokémon have no Abilities) was played on about 40% of the turns it would turn
  something off; real players do on 18%. They play it most against Festival and Alakazam, from turn 3. The deck's
  plan now says so (`stadium` in `SETUP_PLANS`); "Checked again" below has the rates with the card in hand.
- **Slow second turns.** Festival spread its Energy over Pokémon that don't attack; Alakazam's plan didn't name its line;
  Excadrill left a ready Mega Excadrill ex behind an Active it couldn't retreat; Kangaskhan/Ogerpon never looked for
  Talonflame ex and put Energy on Latias ex. Special Energy (Growing Grass, Telepathic Psychic) now counts toward a line
  too.

In both tables, before is PR 133 at 09bb873 and now is PR 133 at cb7d522.

| Attack on the second turn | Real | Before | Now |
|---|---|---|---|
| Festival | 61% | 33% | 49% |
| Excadrill | 62% | 45% | 59% |
| Kangaskhan/Ogerpon | 77% | 47% | 50% |

Heuristic bots for every deck against Regionals, 600 games a pair, on seeds not used while tuning (before 5000000, now
47000000):

| Deck | Regionals | Before | Now | Check |
|---|---|---|---|---|
| Dragapult | 51% | 60% | 61% | on the limit (10.04 points; 9.1 and 9.4 in two other runs) |
| N's Zoroark | 53% | 46% | 44% | ok |
| Festival | 45% | 37% | 44% | ok |
| Kangaskhan/Rayquaza | 43% | 62% | 54% | **miss**, by 1.6 points |
| Alakazam | 46% | 53% | 51% | ok |
| Excadrill | 53% | 53% | 55% | ok |
| Kangaskhan/Ogerpon | 51% | 32% | 35% | **miss** |
| Pairs that miss | | 13 of 21 | 10 of 21 | |

**Checked again the same day** (the four places PR 133's cross-review block names). Before is PR 133 at b9e7bf6, which plays
like cb7d522; now is PR 133 at a49c96e:

- **Do real players hold Legendary Pyroduct, or just not have it?** They hold it. A log shows the hand of the player who
  exported it, so on 95 of those sides (train window, engine-test games left out) the card is known to be in the hand:

  | With the card in hand and something to turn off | Real | Bots before | Bots now |
  |---|---|---|---|
  | Festival, Alakazam and Dudunsparce, turns 1 and 2 | 0 of 7 | 46% | 0% |
  | The same, later | 13 of 21 | 90% | 58% |
  | Other Pokémon, turns 1 and 2 | 4 of 17 | 42% | 42% |
  | Other Pokémon, turns 3 and 4 | 21 of 56 | 34% | 34% |
  | Other Pokémon, later | 8 of 36 | 12% | 12% |

  The first two rows were off, so the plan now waits for turn 3 against those Pokémon and then plays it 60% of the time
  (`intoShare`). It is a copy of what average players do, not the strongest play: bots that never hold it win 4 to 5 points
  more with the deck (400 games a pair).
- **`koPlan`** picked Subjugating Chains or the Supporter first at random when it needed both; with Chains first, the
  Pokémon switched in was chosen without the Supporter's damage. The Supporter now goes first. Its Supporters made the
  Knock Out 86 times in 86 (3,150 games).
- **Powerful Hand** was rated with Weakness and Resistance, which damage counters ignore. Fixed; it is rare.
- **`energyScore` and `energyToCome`**: no bug found. On 230 turns Excadrill counted on more Energy to retreat a stuck
  Active, and attacked on 98% of them.

On the same fresh seeds (61000000, 600 games a pair) Kangaskhan/Rayquaza goes from 55.3% to 54.4% (Regionals 43%), its
Alakazam matchup from 69% to 60% (51%) and its Festival one from 69% to 65% (50%). The mean gap over the 21 pairs goes from
11.0 to 10.4 points; 9 pairs miss before and after. The table above is from before this check.

The search bots have not been run on this version. The largest gaps left are Kangaskhan/Ogerpon's: it attacks on its second
turn far less than real players do.

## Deck comparison

Added 2026-12-12 for Avin's two Teal Mask Ogerpon ex lists. `compareDecks` (`src/sim/compare.ts`) plays two or more
lists against the same opponent decks with the same seeds (each list takes each seat half the time) and reports, per
matchup, the win rate with a 95% Wilson interval (a draw counts half), the difference between the first two lists with
a 95% interval, and a win rate over the opponents weighted by their meta share (`simMeta`, today Avin's lists in
`DECKS`, equal weight). It returns numbers only, no boards or moves, so it can run in a worker in the app.

```
npx tsx scripts/deck-compare.ts --a ogerponMeganium --b ogerponRegigigas --games 2000 [--md report.md] [--json r.json]
```

`--a`/`--b` take a TCG Live deck export file (read by `deckKeys`, `src/sim/deckList.ts`: set code and number pick
the printing, `SET_CODES` maps TCG Live codes to TCGdex sets, the name is the fallback) or a name in `COMPARE_LISTS`
or `DECKS` (`src/sim/decks.ts`). The lists under test stay out of `DECKS`, so they don't join the meta model.

**How far to trust it** (`CompareReport.trust`): a list with any card the simulator can't play is not rated
(`coverage().unsupported`); effects played by another card's text (`ALIASES`) and simplifications that touch the list
(`SIM_GAPS`) are listed; and the bots' games are measured against real ones (`REAL_GAMES`, from "Realism" above:
deck-outs, median turns, first Knock Out). Deck-outs over 25% make the trust low; over 10%, or games 1.5 times as long
as real ones, medium. Each matchup also splits wins and losses that came from a deck running out. One card is
held back as average players do, not played for the most wins: Legendary Pyroduct in a list with Mega Kangaskhan ex and
Mega Rayquaza ex (`stadium` in `SETUP_PLANS`), so such a list is rated as an average player would play it.

**Calibration** (`calibrate`, default 100 games a pair in the script): the opponent decks play a round robin with the
same bots, and each deck's bot win rate is checked against its real record against the other decks in the comparison
(`REAL_RECORDS`, `realTarget`: since 2026-12-19 the train window of the 2026-12-19 crawl's split, games played
2026-10-14 to 2026-12-13, both sides, mirrors, the validation games and the held-out test games left out; made by
`scripts/fullbench-split.ts` as `splits/sim-records.json`; since 2026-12-24 Kangaskhan/Ogerpon counts only its Crispin
build and adds later games, see "Kangaskhan/Ogerpon's real record"). The bots' rate is weighted like the real record, by real games a pair (`botRate`), so both face
the same mix of opponents. A deck more than 10 points off, or more than its real record's 95% margin when that is wider,
is one the bots play badly (or too well): its matchups are flagged and a second meta-weighted line leaves it out. A
deck with no real games against the others is checked, over an even mix, against 50% ± 15 (`MISPLAY_GAP`). Until
2026-12-12 the target was each deck's rate against the whole field (`REAL_WIN_RATES`, kept for context); Avin chose
the head-to-head records after Dragapult turned out to be 46% against everyone but 16–16 against the sim's decks (its
losses were to Mew Box, Slowking and Ogerpon/Hydrapple, which the sim doesn't have). The records are small (36 to 91
games a deck since 2026-12-24, 8 to 32 before the re-cut), so the margins are wide.

First run, 2026-12-12, 2,000 games a matchup. With the scripted beginner on both sides: Venusaur/Meganium 67.4%,
Venusaur/Tera Orb/Regigigas 69.4% over the seven decks (−2.1 points), trust low (31% deck-outs). With the first heuristic
bot: 66.3% and 74.8% (−8.5), trust medium. With the second-round bot and calibration: 67.7% and 76.6% (−8.8; −10.4
against only the evenly played decks), trust medium; Regigigas ahead in every matchup. Calibration flags Zoroark
(25% against the other meta decks), Festival (31%), Alakazam (70%) and Dragapult (66%). Against the evenly played
decks (Kangaskhan/Rayquaza, Excadrill, Kangaskhan/Ogerpon) the lists win 58–80%: either Avin's lists are strong or the
bots suit Ogerpon's simple plan (attach, Teal Dance, hit) better than these decks'; the numbers can't tell which.

Third-round bot, checked against real win rates (2,000 games a matchup, 200 a calibration pair): Venusaur/Meganium
61.2%, Venusaur/Tera Orb/Regigigas 71.7% (−10.5; −10.6 against only the evenly played decks), trust medium;
Regigigas ahead in every matchup. Bots against real: Dragapult 62% (real 46%), Zoroark 57% (68%), Festival 42% (52%),
Kangaskhan/Rayquaza 52% (51%), Alakazam 58% (59%), Excadrill 41% (59%), Kangaskhan/Ogerpon 38% (45%). Flagged:
Dragapult (too strong), Excadrill, and Zoroark by 0.2 points over its 11-point margin (59% in a second 200-a-pair run).

Against head-to-head records, with Phantom Dive's counters aimed (2026-12-12): Meganium 61.3%, Regigigas 71.5% (−10.2;
−10.8 against only the evenly played decks), trust medium. Bots against real (games): Dragapult 67% (50%, 32),
Zoroark 53% (50%, 12), Festival 40% (37%, 19), Kangaskhan/Rayquaza 47% (38%, 13), Alakazam 56% (50%, 8), Excadrill 30%
(70%, 10) ⚠︎, Kangaskhan/Ogerpon 28% (75%, 8) ⚠︎. Both flags come from Dragapult: real Excadrill beat it 5–2 and
Kangaskhan/Ogerpon 4–1, where the bots' Dragapult wins 75% and 80%.

Excadrill round (2026-12-12): Meganium 56.7%, Regigigas 60.0% (−3.3, −4.4 to −2.2; −2.9 against only the evenly
played decks), trust medium. The gap shrank from 10 points once no bot attacked before powering up; Meganium is now
ahead against Excadrill (+3.2) and even against Alakazam. Bots against real (games): Dragapult 63% (50%, 32), Zoroark
44% (50%, 12), Festival 43% (37%, 19), Kangaskhan/Rayquaza 47% (38%, 13), Alakazam 51% (50%, 8), Excadrill 51% (70%,
10; 41% → 55% over an even mix), Kangaskhan/Ogerpon 27% (75%, 8) ⚠︎, the only deck still flagged.

The cards these lists brought (`src/sim/cards3.ts`): Wild Growth, Solar Transfer ("as often as you like":
`AbilityImpl.repeat`), Jungle Dump, Giant Bouquet, Push Down, Growl (`Mon.weakTurn`), Bug's Cannon, Mountain Stroll,
Ogre Comeback, Traverse Time, Wood Hammer, Jewel Breaker, Max Rod, Scoop Up Cyclone. The scripted bot uses Solar
Transfer only to move Grass Energy from the Bench to an Active Pokémon that can't attack yet (both bots).

## Rules check

`npx tsx scripts/sim-rules-check.ts <prepared dir> [--md report.md] [--out report.json] [--game <id>]` replays real
fullbench games through the simulator, move by move, and stops at the first place the simulator disagrees with the log
(`src/sim/replayCheck.ts`). It reads the log with the app's own reader (`parseLog`, `replay`), so the reader's board
after each line is what the simulator's board is checked against. It uses the simulator split
(`splits/sim-games.jsonl`, games whose two decks we simulate) and always leaves out the engine test set
(`splits/engine-test.json`). `--game` prints the simulator's own log with each question it answered.

How a game is set up and steered:

- **Decks.** Each side's deck is the cards its log showed (`decks.jsonl` floors), filled to 60 from the matching
  `DECKS` list. Printings come from the log's set ids where it has them.
- **Hidden cards.** Shuffles and draws are random in the simulator, so before each move the card the log names is
  swapped into the hand (or onto the top of the deck for a draw, or into a search's options). These swaps are not
  disagreements; `swaps` counts them.
- **Coins.** The log's coin flips are fed to the simulator in order (`GameState.coins`); a flip too many or too few
  is a `coins` disagreement.
- **Questions inside a card** are answered from the lines under it: the cards found, discarded, attached, the
  Pokémon hit or switched in, the mode the log says was chosen. Among same-named copies the harness tries each and keeps
  the one closest to the reader's board.
- **Same-named copies.** Where the log never says which copy got something and the reader guessed differently from the
  simulator, the harness re-shares the copies' cards the reader's way (`copySyncs`). Where the log attacks with a copy
  the reader left on the Bench, the Active is swapped with it (`readerCopyGuesses`); the review engine guesses wrong
  there.
- **Unnamed Abilities.** A switch line on its own ("X was switched with Y to become the Active Pokémon.", Pecharunt
  ex's Subjugating Chains as fullbench logs it) is replayed as the Ability on the menu that fits (`unnamedAbilities`).
- **The board check** compares, after every move, each side's Pokémon in play (name, damage, Energy by type, Tool,
  which one is Active), Prize cards left and the Stadium with the reader's board.

Kinds of disagreement: `unsupported` (a card or attack the simulator doesn't have yet), `not offered` (the logged move
isn't on the menu), `no option` (a question the log answers with nothing the simulator offers), `missing card`,
`board`, `coins`, `game over`, `error` (the simulator broke an invariant).

First run, 2026-12-08 (61 games): 15 replayed to the end; 51% of actions before the first disagreement. Fixed along
the way: Ruler's Roar may find nothing (it forced an attach); Terapagos ex counts as Tera (Glass Trumpet); the card
data lacked Weakness and Resistance for every Black Bolt and White Flare Pokémon (`scripts/fill-weakness-ptcg.mjs`,
engine 23); the review reader put Phantom Dive's counters on an Active copy (engine 23). The rest of the report:
cards not simulated yet (Tera Orb, Jamming Tower, Punk Helmet, Prime Catcher, Dusk Ball, Handheld Fan, Hero's Cape,
Prism Energy, Moltres, Chi-Yu, Mega Zeraora ex, Dudunsparce ex and others), and board differences that are mostly
which copy got an Energy or counters when the log doesn't say.

Second run, after tracing every stop to a cause (fullbench_battle_logs/sim-rules-check/causes.md): 30 of 61 to the
end, 70% of actions. About half of the first stops were bugs: Risky Ruins hit Stage 1 Pokémon; Phantom Dive could hit
a Pokémon under Spherical Shield; same-named attacks shared one effect (Alakazam's Psychic did Rabsca's 30 per Energy,
not 50; these effects now read their numbers from the card's text); the reader put a second Risky Ruins hit and
Phantom Dive's per-line counters on the wrong copy; and harness bugs in following the log. Added: Tera Orb, Dusk Ball,
Ethan's Adventure, Explorer's Guidance, Prime Catcher, Hero's Cape, Maximum Belt, Jamming Tower (Tools off,
`toolIs`), Restart, Teleportation Burst, Fighting Wings, Tenacious Tail, Destructive Drill, Thunderous Fist, Zepto Turn.

**Older cards by their text** (`src/sim/aliases.ts`): an attack, Ability, Trainer or Special Energy the simulator
doesn't know by name plays as a simulated one whose text is the same once the card's own name is taken out (attacks
also match on damage, or on the kind of damage, "30+" vs "30", for effects that don't work it out themselves).
A name with several wordings is linked only when every wording maps to the same effect. `ALIASES` lists them (206).
Older-set cards real decks use but the card data lacked are imported with their text by
`node scripts/import-legacy-ptcg.mjs` (pokemon-tcg-data Sword & Shield and Sun & Moon sets).
**Copy picks settled later.** Which same-named copy got an Energy, a hit or an Evolution often shows only later (a
Knock Out only one copy's damage adds up to, an Ability only an unused copy can still use). When the replay stops on the
board or a missing move, `checkGame` reruns the game with an earlier copy pick made the other way (latest first, up
to 30 picks, 3 rounds) and keeps a rerun that gets further (`rewinds` lists the lines). syncCopies then keeps the
simulator's share-out of that name's cards, since the reader's was the guess the later line disproved.

**Third run, 2026-12-11** (main at engine 26, before: 36 of 61, 73%): 46 of 61 to the end, 88% of actions. Added the
cards the stops named, all of which the fullbench training games show in use: Mew ex's Memory Helix (the Benched
Pokémon's attacks on the menu), Prism Energy (any type on a Basic Pokémon, `energyNames`), Nighttime Mine (`attackCost`),
Lively Stadium (`hpOf`), Survival Brace (in `hit`), Punk Helmet, Lucky Helmet and Handheld Fan (they act once the attack
is done, even if their Pokémon was Knocked Out: `onHitTool`), Tool Scrapper, N's Plan, Eri, Transformation Tome (2
copies at once; the check counts 2 per logged play), Energy Retrieval, Damp, Coordinated Throwing, Unified Beatdown.
Harness: Torrential Pump's "No" was read as "Yes" from the Prize card lines after a Knock Out. Left: board stops on
copy picks, the reader not following Transformation Tome's swap (izV5) or a Bench cut to 5 when Area Zero Underdepths
leaves (XhVX), and the two "not offered" stops from earlier copy picks (axAC, vziU).

**TCG Live bugs.** Where the log breaks a card's rule because TCG Live did (Poison kept on a Pokémon with Energy under
Festival Grounds, game jm0Y; a known TCG Live bug), the simulator keeps the rule and the check adds the log's counters
so the replay goes on (`logBreaksRule`). The review reader flags those boards (`Snapshot.liveBug`): the turn gets a
note and is left out of training. One game in the 737 has it.
`node scripts/audit-cards-ptcg.mjs` compares every printing's HP, types, attacks, Weakness and Resistance with
pokemon-tcg-data.

**Replay-only decks (2026-12-21).** Most real games have a side the bots don't play (32 of val's 314 had both decks in
the simulator on 2026-12-21). `src/sim/replay-decks.json` holds lists for those decks, read by `src/sim/replayDecks.ts`
and kept out of `DECKS`, so the bots' meta model and the calibration pairs don't change (P1-Q7, Q8). `deckFor` takes
one as the fill under a game's shown cards, as it does a `DECKS` list. They are generated, never typed in:

```
npx tsx scripts/limitless-fetch.ts --out ~/solver-runs/limitless-<date>.json --from <date>   # on the Mac
npx tsx scripts/replay-decks.ts <prepared dir> --limitless ~/solver-runs/limitless-<date>.json --md replay-decks.md
npx tsx scripts/sim-rules-check.ts <prepared dir> --replay-decks --md rules-check.md
```

`limitless-fetch.ts` saves Standard lists from Limitless's online tournaments (`play.limitlesstcg.com/api`, no key; no
player names kept). `replay-decks.ts` takes each fullbench deck name the bots don't play with at least 5 train sides, and
picks the Limitless list, legal on the deck's median train date, that holds the most of the cards those sides showed
(`pickList`). Below 80% it keeps the better of that list and one built from the games' own cards (`logsList`),
which fills up with Basic Energy; the report shows both coverages. Under 50% neither is that deck, so it gets none. Printings come from `DECKS` and the card data, not
from the file being rebuilt, so a rebuild on the same inputs gives the same lists. Only train games outside
the engine regression set are read, so val games never pick their own lists. Its report ranks the cards those decks need that the simulator doesn't
simulate yet, by train sides: the to-do list for `src/sim/cards*.ts`. `fullbench-split.ts` counts the games per set
whose two decks are then known (`manifest.replayGames`). The rules check replays train and val games only.

## Tests

`src/sim/__tests__/sampler.test.ts`: at hundreds of decisions in whole games, a sampled world shows the player exactly
the same observation and keeps every card, while the opponent's hand, Prize cards and deck vary; revealed cards, known
Prize cards and the known bottom stay; sampled worlds play on to the end; guessed lists. `cards2.test.ts`: the new
decks (60 cards, at most 4 of a card, fully simulated), whole games between every pair of the seven decks, and the new
rules on set-up boards.

`src/sim/__tests__/sim.test.ts`: both decks fully simulated; 40 whole games with random and scripted agents, checking
after every move that all 60 cards of each player are in exactly one place; the same seed replays the same game and a
mid-game copy plays on identically; and rules on set-up boards (Phantom Dive's counters and the Knock Outs after it,
Weakness, Prize cards for a Pokémon ex, the first turn's limits, Itchy Pollen, Risky Ruins, Confusion, Night Joker with
Shred through Dig's shield, Checkup, Adrena-Brain).

`src/sim/__tests__/ogerpon-venusaur.test.ts`: the Ogerpon lists' cards on set-up boards and whole games against every deck.
`src/sim/__tests__/agents.test.ts`: the heuristic bot's attacker picks, fewer deck-outs than the scripted one, Night
Joker's copy when Rampaging Thunder locks, Energy only toward payable attacks, Festival Lead's second attack, and Phantom
Dive's counters aimed at Knock Outs, Energy before the attack, an Ability's Energy put where it pays, Fairy Zone's
Weakness in the bot's damage, Energy Switch finishing the Active's attack, a spare Drilbur kept off the Bench, Torrential Pump only for a Bench
Knock Out, Crispin ahead of Cyrano when it readies an attacker, Mega Kangaskhan ex opening over Meowth ex, damage
boosts played for a Knock Out, and the choices that used to be random.
`src/sim/__tests__/compare.test.ts`: deck exports, the comparison's intervals and weights, and lists it won't rate.

`src/sim/__tests__/replayCheck.test.ts`: two real games from the simulator split (`fixtures/rules-check/`) replay to
the end, one with Subjugating Chains logged only as a switch line. `cards2.test.ts` also holds the rules the check
caught (Ruler's Roar finding nothing, Terapagos ex as Tera).

## Next steps

1. **Check it against real games.** Started: the rules check above. Next, the cards it reports as not simulated, then
   the board differences it still finds.
2. **Worker protocol.** A Node worker that reads choices from stdin and writes observations to stdout (JSON lines), and
   the Python `Env` adapter for `solver/train/env.py`.
3. **State encoding** for the network: a fixed-size tensor from an observation (cards in play as embeddings, counts,
   conditions), shared with the app's request encoding where they overlap.
4. **Behaviour cloning** on the pool's games (stage 2), then MCTS over sampled worlds (`sampleWorlds`), then the
   league (stage 3).
5. **More decks**, the ones the pool has the most games of, each adding its cards to `cards2.ts` or a new file.

### Kangaskhan/Ogerpon holds back what it seldom uses (2026-12-25)

First try of the tuning loop on Kangaskhan/Ogerpon, the deck with the most gap left. Its bot benched whatever Basic it drew:
after its first turn it had each of Koraidon ex, Chien-Pao, Iron Leaves ex, Raging Bolt ex and Wellspring Mask Ogerpon ex in play
on 14 to 17% of sides. By the end of turn 2 real players have the first three on 3% each, Raging Bolt ex on 18%, Fezandipiti ex on
25% and Wellspring Mask Ogerpon ex on 26% (99 train-window sides of the same list). Each one is a Prize target, and takes a Bench
spot and Energy. The plan now lists those six as Pokémon that wait (`wait` in `SETUP_PLANS`): the opening set-up leaves them in the
hand, and searches pass them over. They come down against an Active weak to their type or onto an empty Bench, and Fezandipiti ex
also right after a Knock Out, to draw three. No deck here is weak to Raging Bolt ex's Dragon type, so it only reaches an empty
Bench; letting it down freely didn't help (Scratchy's review of PR 156).

Heuristic bots, 400 games a matchup, before at 162171d. Neither seed was used while tuning. Holding them back at set-up too came
from the review, after the first two columns of 12000001 were known, and 14000001 was first played with it:

| Seed | | Regionals or limit | Before | Held back after set-up only | Now |
|---|---|---|---|---|---|
| 12000001 | Kangaskhan/Ogerpon | 51% | 35% | 40% | 42% |
| | Mean gap over the 21 matchups | | 10.5 | 8.8 | 8.4 |
| | Pace marks more than 10 points off | 0 | 9 of 21 | 7 of 21 | 7 of 21 |
| 14000001 | Kangaskhan/Ogerpon | 51% | 32% | 36% | 39% |
| | Mean gap over the 21 matchups | | 10.7 | 9.4 | 8.7 |
| | Pace marks more than 10 points off | 0 | 8 of 21 | 7 of 21 | 7 of 21 |

On both seeds nothing got worse than before by more than noise can explain, so the change may go ahead. The gate still fails.

Tried on other seeds and left out: attaching Energy only after the searches (sooner attacks, no more wins), keeping Grass
Energy for Teal Dance, less Energy on Mega Kangaskhan ex, and holding back Area Zero Underdepths or Meowth ex (no gain).

### N's Zoroark reaches more Knock Outs (2026-12-26)

First try of the tuning loop on N's Zoroark, the deck with the most gap left. The bots attack about as soon as real players (a
first attack by turn 3 on 62% of sides against 66%), but fewer of their Night Jokers Knock Out:

| Night Joker against the other six decks | Real (train window) | Bots, 480 games |
|---|---|---|
| First of the game Knocks Out | 90% of 49 | 74% of 434 |
| All of them Knock Out | 91% of 114 | 82% of 1,483 |

Real players often reach the Knock Out with 40 more from Binding Mochi (290 or 330 damage on 26% of attacks) or with
Munkidori's three counters: against Dragapult they used Adrena-Brain on 44% of fourth turns (18 sides), the bots on under 4%.
Two changes:

- **Munkidori's first Energy** comes before a second attacker's once a fully evolved one is ready and there is damage to move, but
  not before an Energy that lets the Active attack (any plan with a `load` line, so Dragapult too).
- **Binding Mochi** stays in the hand until it makes a Knock Out, on the Active or on a Pokémon Boss's Orders can bring up. The bot used to put it on a Pokémon that wasn't Poisoned.

Heuristic bots on seeds not used while tuning, before at 55bf1bb:

| Seed | | Regionals or limit | Before | Now |
|---|---|---|---|---|
| 20000001, 400 games a matchup | N's Zoroark | 53% | 44% | 46% |
| | Dragapult v N's Zoroark | 46% | 64% | 60% |
| | Mean gap over the 21 matchups | | 7.8 | 7.5 |
| | Pace marks more than 10 points off | 0 | 7 of 21 | 7 of 21 |
| 22000001, 1,500 games a matchup, its six only | N's Zoroark | 53% | 43.3% | 44.7% |

The gain is small, and the 0.3 points of mean gap alone could be luck. Nothing got worse by more than noise can explain. The gate
still fails, with 12 reasons against 11 before (Kangaskhan/Ogerpon, 41% both times when rounded, moved just past its limit).

Tried on seeds 17000001 and 18000001 and left out. No clear gain: using Subjugating Chains before the draw Trainers, a
shuffle-draw Supporter with up to 7 cards in the hand, Budew holding the Active Spot, another opening Active than N's Zorua, and a
Munkidori in the opening plan. Worse: three N's Zorua in the plan, attaching the Energy before Trade so N's PP Up finds one in the
discard pile (1.5 points), and holding back N's Reshiram (6 points). Holding back Fezandipiti ex added about half a point, which
could be luck.

### N's Zoroark plays N's PP Up sooner (2026-12-26)

Second try on N's Zoroark. From turn 2 on, with N's Zekrom or N's Reshiram on the Bench, the bots had no N's Zoroark ex holding
two Energy on 29% of turns, real players on 19%. Attachments from the hand were the same; N's PP Up made the difference. It
attaches from the discard pile, and the bots often held it with no Energy there. Three rules, for this deck only:

- **Trade and Ultra Ball discard an Energy for N's PP Up** even when it is the only one in the hand, if a Benched
  N's Zorua or N's Zoroark ex still needs one.
- **N's PP Up is played before a Supporter** that could shuffle it back.
- **Lillie's Determination comes before Cyrano** when both are in the hand.

| End of the player's own turn | Real (233 sides) | Bots before (480) | Bots after (480) |
|---|---|---|---|
| Energy on the N's Zorua line, turn 2 | 1.46 | 1.28 | 1.36 |
| Turn 3 | 2.30 | 1.77 | 1.94 |
| N's PP Up played on turn 2 | 28% | 8% | 16% |
| Turn 3 | 45% | 22% | 31% |

Heuristic bots on seeds not used while tuning, before at b0aa951:

| Seed | | Regionals | Before | Now |
|---|---|---|---|---|
| 30000001, 1,500 games a matchup, its six only | N's Zoroark | 53% | 44.2% | 45.6% |
| 28000001, 400 games a matchup | N's Zoroark | 53% | 46% | 47% |
| | Mean gap over the 21 matchups | | 8.1 | 8.0 |

The gain is small again. Nothing got worse by more than noise can explain, and the gate still fails for 16 reasons, as before.

Both tries together, against 55bf1bb (`--seed 32000001`, 400 games a matchup): N's Zoroark 45% to 48%, Dragapult v N's Zoroark 64%
to 58% (Regionals 46%), and the mean gap 9.0 both times when rounded. The gate fails for 14 reasons both times.

Scratchy's review of PR 160 found four cases where these rules misplayed (the conditions on Munkidori, N's PP Up and Binding Mochi
above). With those fixed, the numbers hold. Against 55bf1bb on unused seeds:

| Seed | | Regionals | Before | Now |
|---|---|---|---|---|
| 38000001, 1,500 games a matchup | N's Zoroark | 53% | 43% | 46% |
| | Dragapult v N's Zoroark | 46% | 65% | 60% |
| | Mean gap over the 21 matchups | | 8.6 | 8.3 |
| | Reasons the gate fails | 0 | 16 | 14 |
| 36000001, 1,500 games a matchup, its six only | N's Zoroark | 53% | 43.0% | 45.7% |
| 34000001, 400 games a matchup | N's Zoroark | 53% | 45% | 44% |
| | Mean gap over the 21 matchups | | 7.9 | 8.3 |

The 400-game run went the other way, within noise, so the same comparison was repeated with 1,500 games. At 400 games a change this
small can't be told from luck.

Tried on seed 24010001 and left out, with no clear gain: Night Stretcher only for a Pokémon worth taking, Lillie's Determination with
up to 7 cards in the hand, Ultra Ball only from turn 2, `counterScore` (Phantom Dive's counters) for Adrena-Brain's targets, and
Rampaging Thunder without counting the turn it costs.

### Boss's Orders brings up what matters (2026-12-26)

Dragapult and Kangaskhan/Rayquaza beat N's Zoroark too often, but neither bot plays better than real players do. What differed was
how every bot used Boss's Orders: whenever anything on the Bench could be Knocked Out, even with the Active there to be Knocked Out
for as many Prizes, and always on the Pokémon with the least HP. So Meowth ex was Knocked Out constantly and the attackers weren't.

In the train window (engine-test games left out), real players made 583 Knock Outs with an attack after Boss's Orders. On 204 of them
the attack couldn't have Knocked Out the Active, on 153 the Benched Pokémon was worth more Prizes, and on 193 as many. Those last ones
mostly left a Budew for a Drakloak, or a Dipplin for a Thwackey.

- **A Knock Out has a worth** (`koWorth`): Prizes first, then the Energy on the Pokémon, its stage, its attack, and an Ability that
  works every turn from the Bench. Boss's Orders and Bench damage aim at the highest.
- **Boss's Orders is played only for a Knock Out worth more than the Active's**, by about an Energy (`GUST_MARGIN`), counting what
  Phantom Dive's counters take from the Bench either way (`gustWorth`).
- **Alakazam holds Battle Cage back** (`stadium` in `SETUP_PLANS`). 43 of 101 real sides ever played one, 3 on turn 1; the bot played
  it on a third of its first turns.
- **Judge is played against a hand of eight or more that an attack counts** (Powerful Hand), after the Items and Energy it would
  shuffle away and in place of the other Supporters. Real players use Judge on 9.8% of turns against Alakazam and 6.0% against
  others; the bots used it on 3% of both.

The last two are here because the rest made Alakazam win too often: 49% to 56% without the Judge rule and 53% with it (Regionals 46%,
seed 49000001). Its bot had wasted the most Supporters on Boss's Orders, on 37 to 43% of its turns 3 to 5.

| Boss's Orders | Real | Bots before | Bots now |
|---|---|---|---|
| Kangaskhan/Ogerpon's Pokémon Knocked Out after it, per 100 games | 36 | 86 | 56 |
| Kangaskhan/Rayquaza's | 36 | 69 | 44 |
| Share of these that were Meowth ex, Kangaskhan/Ogerpon | 8% | 36% | 10% |
| Kangaskhan/Rayquaza | 5% | 27% | 15% |
| Played on turn 4, Alakazam | 24% | 43% | 25% |
| Dragapult | 27% | 22% | 17% |

Heuristic bots, 1,500 games a matchup on seeds not used while tuning, before at ffc15b4:

| | Regionals | Before, 59000001 | Now | Before, 61000001 | Now |
|---|---|---|---|---|---|
| Dragapult | 51% | 57% | 53% | 58% | 53% |
| N's Zoroark | 53% | 47% | 48% | 46% | 48% |
| Festival | 45% | 45% | 44% | 45% | 44% |
| Kangaskhan/Rayquaza | 43% | 52% | 54% | 51% | 54% |
| Alakazam | 46% | 50% | 53% | 50% | 52% |
| Excadrill | 53% | 53% | 52% | 52% | 51% |
| Kangaskhan/Ogerpon | 51% | 40% | 44% | 40% | 45% |
| Mean gap over the 21 matchups | | 8.0 | 7.7 | 8.2 | 7.8 |
| Reasons the gate fails | 0 | 13 | 16 | 12 | 15 |

So Dragapult, N's Zoroark and Kangaskhan/Ogerpon get closer to Regionals, Alakazam and Kangaskhan/Rayquaza further away, and the gate
fails for three more reasons. Worse by more than noise on 59000001: Dragapult, N's Zoroark and Kangaskhan/Rayquaza v Alakazam, and
Alakazam overall; on 61000001: Dragapult v Kangaskhan/Rayquaza, and Kangaskhan/Rayquaza overall. By rule 6 of the tuning loop the
change therefore needs Avin's go-ahead. What's left points at the Alakazam and Kangaskhan/Rayquaza bots.

These numbers are from after Scratchy's review of PR 164, which found Judge shuffling Items away, extra worth given to Run Errand and
Excited Dive, and Boss's Orders spent on what Phantom Dive's counters take anyway. Before it (41cb404) the mean gap went from 8.4 to
8.0 on 49000001 and from 7.6 to 7.5 on 51000001.

Tried on seed 43000001 and left out, with no clear gain: judging the Knock Out by Prizes alone, leaving out the every-turn Abilities
(Festival fell to 38%), searching for Seaking like Dipplin, and playing Unfair Stamp as soon as the opponent holds four cards.

### Festival and Excadrill attack sooner, and Kangaskhan/Rayquaza plays an average Regionals list (2026-12-27)

After the Boss's Orders change, Kangaskhan/Rayquaza had the most gap left: 54% against 43% at Regionals.

**Slow opponents.** Festival attacked by its third turn in 63% of games (real 79%) and Excadrill in 63% (real 79%), because their
searches took the wrong card. Three rules changed (`cardValue` and the main-menu scores in `src/sim/agents.ts`):

- A search takes the evolution that lets the Active attack this turn, with an Energy from the hand if it needs one
  (`evolvesIntoAttack`): Dipplin or Seaking with Boom Boom Groove. Not on the player's first turn, when nothing evolves, nor before a
  Basic while the Bench is empty.
- The first Energy for the plan's main line comes before a further evolution, when the hand has none.
- Team Rocket's Petrel for Precious Trolley comes before a Buddy-Buddy Poffin when the Trolley finds three or more missing Basics.

**The list.** Avin's list had 57 cards and three fills. The bot now plays the average of the real ones: Stuttgart and Las Vegas have 27
published lists (`docs/regionals-lists/kangaskhan-rayquaza.json`), 21 of them the same build (49 or more of 60 cards shared with the
Las Vegas 8th-place list; the others run Terapagos ex, Mega Audino ex and the like). Each card's average is rounded down, then the
largest remainders fill up to 60, with one ACE SPEC. The rule was fixed before its win rate was seen. Against the old list that is +1
Fire Energy, +1 Switch and -2 Lillie's Determination.

A first version of this change played the 8th-place list itself, with Blowtorch and Hero's Cape. It moved the win rate further (54%
to 52% and 55% to 52%), but it is no more typical than the old list (both share 52 of 60 cards with the 27 on average), so it is out,
and Blowtorch with it.

Heuristic bots, 1,500 games a matchup on seeds not used while tuning, before at 54e42fb:

| | Regionals | Before, 69000001 | Now | Before, 73000001 | Now |
|---|---|---|---|---|---|
| Dragapult | 51% | 53% | 53% | 52% | 51% |
| N's Zoroark | 53% | 48% | 48% | 49% | 48% |
| Festival | 45% | 44% | 46% | 44% | 47% |
| Kangaskhan/Rayquaza | 43% | 53% | 51% | 55% | 53% |
| Alakazam | 46% | 53% | 52% | 53% | 53% |
| Excadrill | 53% | 52% | 53% | 51% | 54% |
| Kangaskhan/Ogerpon | 51% | 45% | 45% | 46% | 45% |
| Mean gap over the 21 matchups | | 7.4 | 7.0 | 7.7 | 7.3 |
| Reasons the gate fails | 0 | 15 | 13 | 14 | 11 |

Festival now attacks by its third turn in 67 to 69% of games (62 to 64% before) and has its first Knock Out in 46 to 47% (42% before,
real 68%). Excadrill's move is smaller: 63% to 65%.

Worse by more than noise: Kangaskhan/Rayquaza's own pace. It attacks by its third turn in 73 to 74% of games, 75 to 76% before, real
85%, so by rule 6 of the tuning loop the change needs Avin's go-ahead. The list is Avin's too.

Two tries on seed 63000001 were left out. Benching Genesect ex before Beldum made Excadrill faster still but won it 59 to 61% (Regionals
53%). A Regionals list for N's Zoroark (4 N's PP Up, Secret Box, 2 Pecharunt ex) lowered it from 47% to 44%, further from its 53%, and
one for Alakazam changed little (53% to 52%).

Seen, not fixed: N's Zoroark ends its second turn holding N's PP Up with no Energy in the discard pile in a third of games, and plays it
half as often as real players (14 against 28 per 100 turns).

### Alakazam saves an Abra for Rare Candy (2026-12-27)

Avin asked how real players play Alakazam and where the bot copies it. Real players (101 sides, training games) use Powerful Hand on
their second turn in 18% of games; the bot did in 1%. It evolved every Abra into Kadabra before it played an Item, the Active first, so
Rare Candy was left for an Abra without Energy: 65 of 76 second-turn Rare Candies. In the 18 real second-turn Powerful Hands, the player
mostly evolves a Benched Abra into Kadabra for its cards, keeps one Abra back, looks for the missing half with Dawn, Hilda or Poké Pad, and
then plays Rare Candy.

Three rules changed in `src/sim/agents.ts`:

- With Rare Candy or the Stage 2 in the hand, the Basic it would go on stays a Basic until the turn's draw Abilities and Trainers are
  used (`candyKeeps`). Not when Lillie's Determination or Judge would shuffle the hand away first.
- Rare Candy goes on a Pokémon it lets attack this turn, then on the one with the most Energy (`candyWorth`).
- With Rare Candy in the hand, a search takes the Stage 2 it needs (`completesCandy`).

The bot now uses Powerful Hand on its second turn in 13% of 300 games. Alakazam is the only simulator deck with Rare Candy, so the others play
as before. Heuristic bots, 1,500 games a matchup on fresh seeds, before at 9d84b00:

| | Regionals | Before, 81000001 | Now | Before, 83000001 | Now |
|---|---|---|---|---|---|
| Alakazam | 46% | 53% | 54% | 53% | 54% |
| v Dragapult | 41% | 52% | 51% | 53% | 50% |
| v N's Zoroark | 47% | 58% | 59% | 62% | 62% |
| v Festival | 44% | 44% | 47% | 43% | 48% |
| v Kangaskhan/Rayquaza | 49% | 38% | 42% | 37% | 41% |
| v Kangaskhan/Ogerpon | 50% | 57% | 59% | 56% | 58% |
| v Excadrill | 56% | 54% | 55% | 54% | 57% |
| Mean gap over the 21 matchups | | 7.3 | 7.3 | 7.6 | 7.5 |
| Reasons the gate fails | 0 | 12 | 12 | 13 | 12 |

It plays more like the real deck, but the results are about as far from Regionals as before: Kangaskhan/Rayquaza's matchup moves closer, Festival's
and Kangaskhan/Ogerpon's further. Alakazam had no tries left under the tuning loop's rules, and the total gap doesn't clearly shrink, so
keeping this is Avin's call (rule 6).

Worse by more than noise, the second reason it needs Avin: Alakazam's own pace, on both seeds. It was already a little faster than real
players and is now faster still, though inside the gate's 10 points. With both seeds joined, Festival v Alakazam is flagged too: its gap goes
from 0 to 4 points.

| Alakazam, by the end of its third turn | Real | Before | Now |
|---|---|---|---|
| Attacker ready | 69% | 70 to 71% | 74 to 75% |
| First attack | 64% | 67% | 70% |

### Budew comes out for Itchy Pollen (2026-12-28)

Dragapult is off in five of its six matchups. Avin asked to trace every earlier Dragapult change before adding a new rule. The bots of
PRs 122, 132, 133, 156, 160, 164, 172 and 174 were replayed on the same 480 deals each. Recon Directive before Dragapult ex (97% of
evolutions), Dragapult ex ready by turns 3 and 4 (39% and 57%, real 40% and 62%) and the Alakazam bot's Battle Cage (played by turn 3
in 45% of games against Dragapult, real 5 of 12) still do what they were made for, and the Phantom Dive counter rule is unchanged.

One rule never did. Since PR 132 Budew holds the Active Spot, but nothing retreated for it at the cost of the Dreepy line's Energy. Since
PR 133 an Active one Energy short of a retreat gets that Energy, so the bot attached it to retreat for Budew and then refused to.
With Budew Benched behind an Active Dreepy or Drakloak, real players end their first turn with it Active 73% of the time and their
second 80% (70 and 61 turns, training games); the bot did on 0 of 122, and now does on 67% and 86%. It now pays for that retreat through turn 2 (`pays` in
`SETUP_PLANS`); on turn 3 real players do it on 22%, and it still doesn't.

| Dragapult, all opponents | Real | Before | Now |
|---|---|---|---|
| Budew in play, no Dragapult ex ready: ends turn 1 with Budew Active | 82% | 70% | 82% |
| The same, turn 2 | 88% | 56% | 88% |
| Itchy Pollen on turn 2 | 61% | 36% | 56% |
| Drakloak's Dragon Headbutt on turn 2 | 3% | 19% | 10% |

It doesn't bring the results closer. Heuristic bots, 1,500 games a matchup on fresh seeds, before at ab96e71:

| Dragapult v | Regionals | Before, 85000001 | Now | Before, 87000001 | Now |
|---|---|---|---|---|---|
| N's Zoroark | 46% | 56% | 57% | 55% | 56% |
| Festival | 67% | 61% | 61% | 61% | 62% |
| Kangaskhan/Rayquaza | 57% | 54% | 55% | 52% | 53% |
| Alakazam | 59% | 49% | 50% | 51% | 51% |
| Excadrill | 48% | 50% | 50% | 47% | 49% |
| Kangaskhan/Ogerpon | 45% | 54% | 56% | 54% | 56% |
| Mean gap over the 21 matchups | | 7.1 | 7.2 | 7.3 | 7.3 |
| Reasons the gate fails | 0 | 13 | 13 | 13 | 13 |

Worse by more than noise: Dragapult's first Knock Out by the end of turn 3, 36% to 34% and 35% to 33% (real 38%, inside the gate's 10
points). So by rule 6 of the tuning loop it needs Avin's go-ahead. On the practice seed 63000001 the mean gap of Dragapult's six
matchups had gone from 7.1 to 6.5, which the fresh seeds don't confirm.

### Unfair Stamp after a Knock Out (2026-12-28)

Dragapult's own play is close to real, so its opponents were checked next, against training games. Budew's Item block works
(no Items on a blocked turn), and Alakazam, N's Zoroark and Kangaskhan/Ogerpon Knock Out about as often as real players do in
most turns. What stood out was on Dragapult's side again. Three rules kept Unfair Stamp from being played:

| Dragapult, all opponents | Real | Before | Now |
|---|---|---|---|
| Unfair Stamps played in 100 games | 48 | 20 | 46 |
| Discarded unplayed | 1% of sides | 13% | 4% |
| Played, when held on a turn after a Knock Out | 79% | 58% | 94% |

"Before" for the last two rows is at 5cbaba0, which already played it into a hand of seven or more (27 in 100). The real 79% comes from the 109
such turns where the log shows the player's own hand. They play it into any hand: 47 of 60 turns at seven cards or more, 27 of 32
at five or six, 12 of 17 below that.

- The bots refused it with six or more cards in their own hand, a rule made for draw cards. Now they always play it when they can, unless it would thin a
  deck about to run out.
- Lillie's Determination or Judge went first and shuffled it back. Now they wait for it.
- Ultra Ball discarded it, as `cardValue` gave it the same worth as any Item. Now it is kept like the plan's Pokémon. Searches still
  rank it like any Item: real Kangaskhan/Rayquaza players take it with at most 13 of 165 Talon Hunts.

Kangaskhan/Rayquaza, the other deck with the card, went from 17 to 26 plays in 100 games. Real sides play it 19 times, but only 11 of the 21
Regionals lists behind the bot's average list have it, which is about 36 times for a list that does.

On Dragapult's third turn the bot also attached an Energy to a Drakloak or Dreepy to retreat for Budew, then refused the retreat (found by Scratchy in
review). It no longer attaches it for that.

Heuristic bots, 1,500 games a matchup on fresh seeds, this and the Budew change above against main at 5d81576:

| First deck's wins | Regionals | Before, 101000001 | Now | Before, 103000001 | Now |
|---|---|---|---|---|---|
| Dragapult v Alakazam | 59% | 50% | 58% | 48% | 60% |
| Dragapult v Festival | 67% | 57% | 60% | 60% | 63% |
| Dragapult v Kangaskhan/Rayquaza | 57% | 51% | 55% | 50% | 54% |
| Dragapult v Excadrill | 48% | 51% | 53% | 48% | 51% |
| Dragapult v N's Zoroark | 46% | 54% | 59% | 54% | 56% |
| Dragapult v Kangaskhan/Ogerpon | 45% | 53% | 57% | 54% | 58% |
| Kangaskhan/Rayquaza v Alakazam | 51% | 57% | 62% | 59% | 62% |
| Festival v Kangaskhan/Rayquaza | 50% | 38% | 37% | 38% | 36% || Mean gap over the 21 matchups | | 7.8 | 8.0 | 7.6 | 7.5 |
| Reasons the gate fails | 0 | 12 | 15 | 13 | 13 |

Dragapult v Alakazam now matches Regionals. The mean gap stays flat, 7.7 before and after with both seeds joined, because the card lifts
Dragapult against everyone and Kangaskhan/Rayquaza against Alakazam. Worse by more than noise on the joined run: Dragapult overall (52% to
57%, Regionals 51%), Dragapult v Kangaskhan/Ogerpon, Kangaskhan/Rayquaza v Alakazam, and Dragapult's first Knock Out by the end of turn 3
(36% to 34% on both, real 38%). So rule 6 leaves it to Avin.

Tried and left out: N's Zoroark keeping Budew Active until N's Zoroark ex is ready. Real players use Itchy Pollen on 18% and 20% of
their first two turns (233 sides), the bots on 9% and 12%. On the practice seed 63000001, 1,000 games a matchup, the mean gap of its six
matchups went from 9.4 to 9.3, and to 9.6 when it also searched for Budew. Not followed up: Kangaskhan/Ogerpon attacks on 59% of second turns,
real players on 77% (144 sides, several lists).

### Kangaskhan/Ogerpon readies its attack a turn sooner (2026-12-29)

Second try of the tuning loop on Kangaskhan/Ogerpon. Its bot attacked on 52% of its second turns. The real 77% quoted so far counted two
builds: the simulator's (Crispin) build attacks on 73% (81 sides), the Tera Orb build on 93% (41). Replaying the bots of PRs 122, 133, 156,
160, 164 and 172 on the same deals gives 46, 49, 52, 52, 52 and 53%, so no past change took attacks away. Going second is where it fell short: 61%
against 91%.

Two choices kept Energy off its attackers. Both rules cover the decks built around Mega Kangaskhan ex, so Kangaskhan/Rayquaza too:

- **Crispin** took its two Energy types without looking at who attacks: Grass and Fighting for a Lillie's Clefairy ex that needs Psychic. It now takes the
  pair that lets a Pokémon attack this turn, else the one that brings planned attackers closest (`crispinPair`).
- **Meowth ex's Last-Ditch Catch** nearly always found Cyrano. It now finds Crispin when that would ready an attacker. Real players find Crispin with
  it on 11% of second turns, the bot did on 3%.

| Kangaskhan/Ogerpon attacks (480 bot games) | Real | Before | Now |
|---|---|---|---|
| Second turn | 73% | 52% | 61% |
| Second turn, going first | 47% | 43% | 55% |
| Second turn, going second | 91% | 61% | 67% |
| Third turn | 84% | 74% | 76% |

Heuristic bots on fresh seeds 121000001 and 123000001 joined, 3,000 games a matchup, before at 508a901:

| First deck's wins | Regionals | Before | Now |
|---|---|---|---|
| Dragapult v Kangaskhan/Ogerpon | 45% | 55% | 53% |
| N's Zoroark v Kangaskhan/Ogerpon | 57% | 59% | 56% |
| Festival v Kangaskhan/Ogerpon | 39% | 43% | 40% |
| Kangaskhan/Rayquaza v Kangaskhan/Ogerpon | 47% | 61% | 60% |
| Alakazam v Kangaskhan/Ogerpon | 50% | 59% | 56% |
| Excadrill v Kangaskhan/Ogerpon | 55% | 58% | 57% |
| Dragapult v Kangaskhan/Rayquaza | 57% | 54% | 53% |
| N's Zoroark v Kangaskhan/Rayquaza | 76% | 56% | 56% |
| Festival v Kangaskhan/Rayquaza | 50% | 39% | 38% |
| Kangaskhan/Rayquaza v Alakazam | 51% | 63% | 63% |
| Kangaskhan/Rayquaza v Excadrill | 46% | 57% | 58% |
| Mean gap over the 21 matchups | | 7.1 | 6.8 |
| Reasons the gate fails | 0 | 13 | 12 |

Kangaskhan/Ogerpon goes from 44% to 46% overall (Regionals 51%). Nothing gets worse by more than noise. Kangaskhan/Rayquaza, on the edge of the
gate's 10 points before (53%, Regionals 43%), is now just past it.

**Tried and taken out in review: waiting with the Energy.** The first version (3a8261b) also held an Energy that readies no attack until Cyrano and
Ultra Ball had looked for an attacker, as the other decks do. On seeds 105000001 and 107000001 joined, 1,500 games a matchup each:

| | 508a901 | 3a8261b, with the wait | Without the wait |
|---|---|---|---|
| Mean gap | 7.4 | 6.6 | 7.0 |
| Reasons the gate fails | 12 | 13 | 11 |
| Kangaskhan/Rayquaza overall (Regionals 43%) | 52% | 51% | 53% |
| Kangaskhan/Rayquaza's first Knock Out by turn 3 (real 76%) | 67% | 65% | 69% |

The wait brought the win rates closer, but by slowing Kangaskhan/Rayquaza, which already attacks later than real players do, and Kangaskhan/Ogerpon
won no more with it. Scratchy's review of PR 182 found this.

Tried on the practice seed 63000001 and left out, no clear gain: Ultra Ball finding Meowth ex for a Supporter (real players do that with 27% of
theirs), keeping Energy Switch out of discards, keeping every Energy off Mega Kangaskhan ex while it helps another attacker, waiting only with the Energy meant for
Mega Kangaskhan ex, and letting Raging Bolt ex down freely.

### Festival's last card (2026-12-30)

Kangaskhan/Rayquaza had the most gap left (53%, Regionals 43%), so this round started with its own play. Real players attack with Talonflame ex on
45% of its second turns (221 sides), the bot on about 20%, and none of 11 past versions came closer. The Energy went to the hardest hitter, and
on turn 1 it went down before Cyrano had looked for Talonflame ex. Giving Talonflame ex the Energy first, and waiting for Cyrano while none is in play, brings
that to 36%, but the deck then wins more: the mean gap over all 21 matchups went from 7.2 to 8.3 on the practice seed 63000001. It is left out until its
opponents play better: in real games they take 1.1 Prizes on their third turn against it (54 games), in the simulator 0.6.

**Festival never set up Gladion's Final Battle**, playable only as the last card in the hand. Real players play it in 50 of 90 games and take a
Knock Out on 47 of those 58 turns. They play their hand off, discard the rest with Secret Box or Ultra Ball, and keep Boom Boom Groove for after it. The bot
now does that for a Knock Out worth 2 Prizes or more (`lastCardPlan`): 263 plays in 1,200 games, a Knock Out each time. For any Knock Out it played it
more often and won less (46.1% to 44.5% on practice games).

What the attack itself needs is played before any discard: this turn's Energy when the attack can't be paid without it, and Festival Grounds for the second
attack. Forest of Vitality never replaces Festival Grounds. The first version threw these away (Scratchy's review of PR 187): 25 of 355 planned turns
ended without an attack, now none of 317. Of the 61 planned turns that end without the
card, 56 still take a Prize, often because Brave Bangle alone makes the Knock Out.

Heuristic bots on seeds 125000001, 127000001 and 131000001 joined, 4,500 games a matchup, before at f4668d7 and eeaaad7 (the same bots):

| First deck's wins | Regionals | Before | Now |
|---|---|---|---|
| Dragapult v Festival | 67% | 63% | 61% |
| N's Zoroark v Festival | 24% | 31% | 31% |
| Festival v Kangaskhan/Rayquaza | 50% | 37% | 39% |
| Festival v Alakazam | 56% | 53% | 53% |
| Festival v Excadrill | 42% | 38% | 43% |
| Festival v Kangaskhan/Ogerpon | 39% | 41% | 43% |
| Mean gap over the 21 matchups | | 6.8 | 6.7 |
| Reasons the gate fails | 0 | 10 | 10 |

Festival goes from 44% to 46% overall (Regionals 45%), and its first Knock Out by turn 3 from 46% to 49% (real 68%). Nothing got worse by more than noise.

Tried and left out: **Excadrill's Metagross.** The bot evolves Metang too soon: 80% of its evolutions leave Metal Makers unused (real players 13% of 93), and
73% are of a Metang without Energy (real players have 4 or more on 75%). Evolving only with 4 Energy and after every Metal Maker overshoots: 27 evolutions
in 100 games by Scratchy's count, where real players make 48 and the bot without the rule 71. Metallic Hammer isn't used more, and Excadrill v Kangaskhan/Ogerpon goes
from 57% to 62% (Regionals 55%).
