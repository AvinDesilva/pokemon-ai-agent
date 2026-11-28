# Battle Review (Pokémon TCG Live)

Paste a TCG Live battle log, replay the game on a mobile-first mat, see the opponent's revealed cards,
estimate your Prize cards from your deck list, and get chess-review style labels (Best / Good / Inaccuracy / Mistake)
for each of your turns.

```
npm install
npm run dev          # local dev server
npm test             # parser, replay and policy tests
npm run build        # normal build to dist/
npm run build:single # one self-contained HTML file in dist-single/
```

## Layout
- `src/engine/parser.ts`: log line rules (format based on public sample exports; guesses are marked).
- `src/engine/game.ts`: replays events into board snapshots.
- `src/engine/knowledge.ts`: HP bounds, attack damage and costs learned from the log; deck archetype naming.
- `src/engine/policy.ts`: the move policy (whole-turn evaluator + attack planner + gust-probability threat).
- `src/engine/prizes.ts`: deck list parsing, prize odds, deck-search moments.
- `docs/`: brief and round-1 notes from the agent debate on the policy.
- `docs/rules-checklist.md`: the rulebook rules the engine relies on, with page numbers and test status.
- `src/library.ts`, `src/components/Library.tsx`, `src/components/Stats.tsx`: game library, blind turn labeling and human-vs-engine agreement stats (stored in the browser; JSON export/import).

The sample game in `src/sample/sampleLog.ts` is synthetic; `src/sample/realLog1.txt` is a real export (player names anonymised) used in tests.

## Card data
`src/data/cards.json` holds Scarlet & Violet and Mega Evolution cards (HP, attacks, abilities, weakness,
retreat, trainer text; no images), generated from a clone of github.com/PokemonTCG/pokemon-tcg-data:

```
git clone --depth 1 https://github.com/PokemonTCG/pokemon-tcg-data ../pokemon-tcg-data
node scripts/build-cards.mjs ../pokemon-tcg-data
```
That repository has no license file, so check terms before publishing the app publicly. It is also deprecated
(its API goes offline 2027-03-01, and no new sets will be added). The plan is a build-time importer for
Scrydex (https://scrydex.com/docs) that regenerates `cards.json` in the same shape; it must run at build time,
never in the browser, because Scrydex needs an API key.

## Move policy
Three agents debated the engine design (rule-based priority scorer, whole-turn evaluator, determinized
sampler). The shipped policy is the hybrid they converged on: whole turns scored by the board they leave,
missed-KO overrides, and the opponent's gust threat as a probability. The best few lines (and the user's own)
are then re-ranked by a short look-ahead: the opponent's best reply, the user's best follow-up attack, and how
exposed that attacker is afterwards. Turns where the user did something the engine can't simulate, and it found
nothing better, are marked Unrated instead of Best. Card effects the engine simulates from card text live in
`src/engine/effects.ts`: Tools and Special Energy that change HP, damage or Retreat Cost (for both players), damage-boost
Supporters and Items, Crispin, return-to-hand attacks and Festival Lead among them. The header of `src/engine/policy.ts`
lists what isn't simulated yet. See `docs/`.
