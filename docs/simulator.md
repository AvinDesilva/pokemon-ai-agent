# Our own game simulator

Status: the rules core and every card in two decks, in `src/sim/`. Built 2026-11-30 for self-play (stages 2 and 3 of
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

**What a player may know.** `observe(state, player)` returns the board, their own hand and only counts of hidden cards
(both decks, Prize cards, the opponent's hand). Agents and the network read observations; the full state is the
simulator's.

## Simplifications (known, to revisit)

- Prize cards are taken from the top (they are face down, so this changes nothing a player could know).
- After a mulligan the other player draws every extra card (the rules say "up to"; drawing is the usual play).
- Night Joker can't copy another Zoroark's Night Joker (copying a copying attack would only loop).
- No Sudden Death: if both players meet a win condition at once, the game is a draw.
- A turn limit (120 game turns) ends a game as a draw, a guard against agents that never attack.
- Searches may fail on purpose, as the rules allow; identical cards are offered once per copy that could be taken, so
  four Dreepy in the deck don't make four identical choices.

## Speed

`npx tsx scripts/sim-bench.ts --games 1000` plays the two decks against each other with the scripted beginner agents:
about **770 games a second on one core** of the cloud machine (~200 decisions a game, ~150,000 decisions a second).
The M3 Pro's performance cores should be similar or faster, and a self-play run uses one worker per core. With a
neural network choosing moves, the network, not the simulator, sets the pace.

The scripted agents are weak (most of their games end with a deck running out), so their win rates say nothing about
the matchup yet. They are baselines and sparring partners, not the policy.

## Tests

`src/sim/__tests__/sim.test.ts`: both decks fully simulated; 40 whole games with random and scripted agents, checking
after every move that all 60 cards of each player are in exactly one place; the same seed replays the same game and a
mid-game copy plays on identically; and rules on set-up boards (Phantom Dive's counters and the Knock Outs after it,
Weakness, Prize cards for a Pokémon ex, the first turn's limits, Itchy Pollen, Risky Ruins, Confusion, Night Joker with
Shred through Dig's shield, Checkup, Adrena-Brain).

## Next steps

1. **Check it against real games.** Replay pasted TCG Live logs through the simulator, action by action, using the
   app's parser, and compare the boards turn by turn. Every mismatch is a rules or card bug. The pool's games become the
   test suite.
2. **Worker protocol.** A Node worker that reads choices from stdin and writes observations to stdout (JSON lines), and
   the Python `Env` adapter for `solver/train/env.py`.
3. **State encoding** for the network: a fixed-size tensor from an observation (cards in play as embeddings, counts,
   conditions), shared with the app's request encoding where they overlap.
4. **Behaviour cloning** on the pool's games (stage 2), then MCTS with determinised hidden cards, then the league
   (stage 3).
5. **More decks**, the ones the pool has the most games of, each adding its cards to `cards.ts`.
