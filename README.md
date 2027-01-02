# Battle Review (Pokémon TCG Live)

Paste a TCG Live battle log, replay the game on a mobile-first mat, see the opponent's revealed cards,
estimate your Prize cards from your deck list, and get chess-review style labels (Best / Good / Inaccuracy / Mistake)
for each of your turns.

```
npm install
npm run dev          # local dev server
npm test             # parser, replay and policy tests
scripts/e2e.sh       # the site in a browser against a local Supabase (see the top of the file for its setup)
npm run build        # normal build to dist/
npm run build:single # one self-contained HTML file in dist-single/
```

The hosted site runs on AWS Amplify (`amplify.yml`, `customHttp.yml`); [docs/hosting-aws.md](docs/hosting-aws.md) walks through
setting it up, along with the domain, Supabase, Google and email.

## Layout
- `src/engine/parser.ts`: log line rules (format based on public sample exports; guesses are marked).
- `src/engine/game.ts`: replays events into board snapshots.
- `src/engine/knowledge.ts`: HP bounds, attack damage and costs learned from the log; deck archetype naming.
- `src/engine/policy.ts`: the move policy (whole-turn evaluator + attack planner + gust-probability threat).
- `src/engine/prizes.ts`: deck list parsing, prize odds, deck-search moments.
- `src/engine/prizeCheck.ts`: the Prize check: which cards the whole log proves were (or were not) in your Prizes at a moment.
- `docs/`: design notes and plans: the agent debate on the policy (`debate-brief.md`, `debate-round1.md`), the engine roadmap and weight fit, the simulator, the solver, the training pool, the fullbench dataset, hosting and the test-suite plan.
- `src/sim/`, `docs/simulator.md`: the game simulator for self-play (rules core, two decks; `npx tsx scripts/sim-bench.ts`).
- `docs/solver-aws.md`, `solver/`, `infra/`, `src/solver/`: the learned solver (AlphaStar-style plan, training on a Mac, the inference Lambda and its AWS CDK stack). Off unless `VITE_SOLVER_URL` is set.
- `docs/rules-checklist.md`: the rulebook rules the engine relies on, with page numbers and test status.
- `src/meta/`, `docs/format-rotation.md`: Standard legality by date (regulation marks, rotations, set release dates), meta weighting of decks and cards, and opponent deck guessing for the simulator's sampler.
- `src/library.ts`, `src/components/Library.tsx`, `src/components/Stats.tsx`: game library, blind turn labeling and human-vs-engine agreement stats (stored in the browser; JSON export/import).
- `src/profile.ts`, `src/components/Profile.tsx`: the player profile at the top of Battle logs (record, going first or second, decks, matchups, player tags, a skill chart from the review's score terms, turn ratings and results). TCG Live logs carry no rank, so the rank is one the player sets.
- `src/components/GameResults.tsx`: how the player did against the engine and the EXP the game earned, on a game's last page above the replay once every turn is rated or skipped.
- `src/engine/tuning.ts`, `src/components/Tuning.tsx`: the weight fit (Phase 5), its validation and review gate.
- `src/engine/aiLabels.ts`, `src/components/AiLabels.tsx`: the AI labeling loop, for any chat model (a game exported as a revised battle log for a model to label, and its reply read back as labels).

The sample game on the home page (`src/sample/demoGame.ts`) and the test game in `src/sample/sampleLog.ts` are synthetic; `src/sample/realLog1.txt` to `realLog4.txt` are real exports (player names anonymised) used in tests.

## Card data
`src/data/cards.json` holds every English Scarlet & Violet and Mega Evolution set (HP, attacks, abilities, weakness,
retreat, trainer text; no images), built from [TCGdex](https://tcgdex.dev). TCGdex is free, needs no API key, and its
card data is MIT-licensed (github.com/tcgdex/cards-database). The notice, `src/data/LICENSE-tcgdex.txt`, must ship with
the data, so the app shows it under "Card data" on the paste screen, which also settles the licence question for hosting the app. Card images and names remain The Pokémon Company's.

```
node scripts/build-cards-tcgdex.mjs --out /tmp/cards.json      # fetch (~60 requests) into a scratch file
node scripts/compare-cards.mjs src/data/cards.json /tmp/cards.json  # what changed, card by card
cp /tmp/cards.json src/data/cards.json                          # then run npm test
```
Re-import when a new set comes out, or when a game's log check lists cards that aren't in the card data. TCGdex enters
a new set's details over a few weeks, and leaves some reprints blank. Until then the build fills blank fields (Trainer text,
evolves-from, stage) from another printing of the same name, then from the previous `cards.json` (same card number and name;
`--fallback file` uses another build). It lists every fill and warns about anything still blank. `scripts/card-fixes.json`
corrects its known errors, and the build says when a fix is no longer needed. TCGdex has no Weakness or Resistance for
any Black Bolt or White Flare Pokémon (`sv10.5b`, `sv10.5w`): `node scripts/fill-weakness-ptcg.mjs` fills them from
pokemon-tcg-data after an import, and later imports keep them as blank-field fills. TCGdex doesn't say which Pokémon are
Tera either: run `node scripts/fill-tera-ptcg.mjs` after an import that brings a new set (it marks them `tera`, card by card). Older Sword & Shield and Sun & Moon cards that real decks still play come from
pokemon-tcg-data too: run `node scripts/import-legacy-ptcg.mjs` after a TCGdex import (it adds the names in the
fullbench deck lists the data lacks). `node scripts/audit-cards-ptcg.mjs` compares every printing with pokemon-tcg-data. Cards are keyed by TCGdex set id and number
(`sv06-25`, `me02.5-172`). `idToKey` in `src/engine/cards.ts` maps log ids (`sv6_25`, `me2-5_172`) onto that. A log's
set code is the set's official release code lowercased (`SV6-5` → `sv6-5`). Most follow a pattern, and `LOG_SETS` lists
the rest: Black Bolt (`zsv10-5`), White Flare (`rsv10-5`) and the promo sets (`svbsp`, `mebsp`). 30th Celebration's
product promos are MEP promos (`mebsp`). The codes of the 30th Celebration and 30th Classic Collection sets themselves
aren't known yet, so a code no set answers to is matched by card number and name among the sets no known code reaches
(today those two). The log check lists such ids, and any that don't resolve at all, so their codes can be added.

## Collecting games (Phase 3)
Each saved game records who went first (read from the log) and the date it was played. The log has no date, so you set
it when saving, and can change it in the library. Games saved before these fields existed get the date they were saved.
Both show up in the Stats breakdowns. Every library game has a log check that lists:
- lines the replay can't read
- cards missing from the card data
- why each Unrated turn is Unrated

Stats shows whether each of your decks' labels can be trusted yet, which needs no more than 15% of its turns Unrated.

## Labeling with an AI model (Phase 4)
A second labeler before the app is hosted, from any chat model (Claude, ChatGPT, Gemini, a local model...). On a
game's summary, open **Label with an AI model**:
1. **Copy for the AI** copies a revised battle log: the labeling instructions, the log with player names replaced by
   Me and Opp, and after each of your turns the board, your hand and the engine's candidate lines. The candidates are
   shuffled and lettered, with none of the engine's labels, scores or reasons, so the model labels blind as you do.
2. Paste it into a chat with the model. It replies with a JSON block of labels, one per turn.
3. Type the model's name, paste the reply and save. The labels go under `ai:<model>` (for example `ai:claude`,
   `ai:gpt-5`), a name your own labeler name can't take, so your Label mode stays blind and Stats can compare the model
   with the engine and with you. Labels saved earlier under `claude` count as an AI model's too.

Your own labeler name is set in Battle logs (an empty box means the default, `me`).

Stats' **Labeler × labeler** card compares any two labelers on the turns both labeled (exact, within one step, weighted
kappa, confusion table, biggest disagreements). Agreement between labelers is the ceiling for the engine's agreement
with any one of them. Other players' labels arrive the same way once they export their library and you import it.

## Refining the engine (Phase 5)
Stats → **Refine the engine** fits the engine's weights to the labeled turns. It checks the fit on games and decks it
didn't see, and downloads a proposal for review. Nothing changes the engine until a person edits `W` / `LABEL_GAPS` in
a PR, which gets a new `ENGINE_VERSION` when it merges (`docs/engine-versions.md`). Your own labels are the trust root: other players' and AI models' count only once they agree
with yours, and together they never outweigh you. The model, the review gate and the abuse guards are in
`docs/engine-tuning.md`.

## Move policy
Three agents debated the engine design (rule-based priority scorer, whole-turn evaluator, determinized
sampler). The shipped policy is the hybrid they converged on: whole turns scored by the board they leave,
missed-KO overrides, and the opponent's gust threat as a probability. The best few lines (and the user's own)
are then re-ranked by a short look-ahead: the opponent's best reply, the user's best follow-up attack, and how
exposed that attacker is afterwards. Turns where the user did something the engine can't simulate, and it found
nothing better, are marked Unrated instead of Best. Card effects the engine simulates from card text live in
`src/engine/effects.ts`: Tools and Special Energy that change HP, damage or Retreat Cost (for both players), damage-boost
Supporters and Items, Crispin, return-to-hand attacks and Festival Lead among them, along with attacks that can't be used two
turns running (Mega Brave), snipe attacks that reach the Bench (Roaring Scream), Psychic Embrace and Infernal Reign. A
Prize card taken during a turn isn't counted as playable earlier in it. The header of `src/engine/policy.ts`
lists what isn't simulated yet. See `docs/`.
