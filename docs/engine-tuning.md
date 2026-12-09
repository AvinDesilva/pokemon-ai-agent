# Refining the engine from labeled turns (Phase 5)

The engine scores each line of a turn as the sum of ten terms (Prizes this turn, Winning now, Their next attack, Your
next attack, Risk after that, Attackers ready, Damage on board, Evolutions, Bench, Energy that does something). The weights behind
those terms (`W` in `src/engine/policy.ts`) were set by hand. It labels a turn by the **gap** between its best line and
the line you played (`LABEL_GAPS`: Best up to 15 points, Good up to 60, Inaccuracy up to 150, Mistake beyond).

Since ENGINE_VERSION 10 two terms measure something narrower than their names once did: **Energy** counts only Energy
its Pokémon can use (up to its costliest attack, or its evolutions', or the one Energy its Ability needs), and
**Attackers ready** weighs each Pokémon by how hard its attack hits (full at 120 damage or a Knock Out by effect; half
for an Energy-fetching attack or a switched-on Ability), up to 3. A line that wins scores only the win and its Prizes.
Labels made with earlier versions are compared against the engine they were made with, so refit on turns labeled under the current `ENGINE_VERSION` (Stats shows how many labels predate it).

A labeled turn says how big that gap should have been. Hundreds of them say which terms the engine over- or
under-values. The fit in `src/engine/tuning.ts` turns that into a proposal for new weights. It runs from **Stats →
Refine the engine**.

## How the fit works
- **Rows.** The engine re-runs on every saved game. Each labeled turn becomes a row with the label, the terms of the
  played line, and the terms of the engine's best line and alternatives (`Alternative.terms`).
- **Model.** Each of `W`'s eight weights gets a multiplier *m* (1 means today's weight), so a multiplier is exactly
  a change to one `W` entry. The look-ahead terms (Their next attack, Your next attack) are built from `W.prizes` and
  `W.win`, so each line also records their raw parts (`LookParts`), and those parts move with Prizes and Winning.
  The look-ahead's own choices (such as which follow-up attack is best) are held as today's weights made them, so
  after adopting new weights, check Stats again. Under *m*, the gap is the best line's score minus the played line's. An ordinal logistic model links the gap to the label through three thresholds, which are
  fitted too. With *m* = 1 and today's thresholds, the model gives exactly today's labels, and the proposal reports
  this as `reproduces`.
- **Letter answers.** When an AI model names a candidate as the better line ("B"), the fit adds a pairwise term saying
  that line should outscore the played one.
- **Left out:**
  - Unsure labels.
  - Unrated turns.
  - Turns a rule labeled rather than the weights (a missed Knock Out's floor, the cap on turns the engine can't
    simulate).
  - Decks whose labels can't be trusted yet (more than 15% Unrated).
- **Validation.** The fit is judged against today's weights on held-out data only, and only on your own labels:
  - by game, in 5 folds: each game is predicted by a fit that never saw it;
  - by deck: each of the biggest decks is left out of the fit in turn.
- **Output.** A proposal file containing:
  - the multipliers, the new `W` and `LABEL_GAPS`;
  - the validation numbers;
  - each labeler's weight;
  - the turns whose label would change;
  - a fingerprint of the data it was fitted on.

## Adopting a proposal
A proposal is only a file; nothing in the app loads one. To adopt it:
1. Check that it says **Ready for review**:
   - at least 150 of your labeled turns;
   - at least 3 decks with 30+ of your labeled turns each;
   - a held-out weighted kappa at least 0.05 above today's;
   - no deck more than 0.1 worse when left out.
2. Read the labeler table. Who counted, and with what weight? Read the turns that would change. Do the new labels
   look right?
3. Change `W` and `LABEL_GAPS` in `policy.ts` by hand, to the proposal's values.
4. Raise `ENGINE_VERSION`, run the tests, and compare Stats under the current engine with the stored labels.

Only adopt a proposal you produced yourself, from a library you trust. Someone else's proposal file is a claim, not
evidence: re-run the fit on the data instead.

## Guarding against abuse
Once the app is hosted, labels come from other players (through exported files) and from AI models. A fit is only as
good as its labels, so the pipeline assumes some of them are wrong, careless, or written to steer the engine.

| Threat | Guard |
| --- | --- |
| A player labels badly on purpose to shift the weights | Your labels are the trust root. Anyone else's count only after rating 20+ of the same turns as you, with a weighted kappa of 0.4+ against yours. Their weight is that kappa. Turns where either of you said Unsure don't count toward the 20. Everyone else is quarantined, with the reason shown. |
| Many accounts (Sybil), or a flood of labels | One other labeler is capped at half your weight, and all others together at your weight, so you always hold at least half. |
| Labels that pass the gate but still pull the wrong way | Multipliers are pulled toward today's weights and bounded to ¼–4×, so no term can flip sign. The fit is marked ready only if it beats today's weights on **your** held-out turns, so a pull away from your judgment fails the gate. |
| Another player's file merging into your labels (both kept the default name "me") | On import, if the file has new labels under your name, the app asks whether they're yours. If not, they're kept under "me (file …)", a separate labeler that has to pass the gate. |
| A game passed off under another game's id | An imported game is filed under the hash of its own log, and its labels move with it, so a file can't simply claim an id. This is not a forgery guard: the hash is 32-bit FNV-1a, and a log can be padded to hit any id in about 65,000 tries. What protects the fit is the agreement gate and the caps, not the id. A cryptographic id (SHA-256) would need every saved game re-keyed. |
| Oversized, padded or broken files | Imports are capped (games, labels, log size, labeler names at 40 characters, better-line length). Every label field the app reads is checked, including confidence, which would otherwise make every fitted weight NaN. Labels for games that aren't in the file or the library are dropped. The fit is capped at 3000 rows and 2000 games, with a fixed number of iterations. |
| Prompt injection through a log sent to an AI model | Player names become Me / Opp. A line goes to the model only if every player name is one of the game's two players, every card is in the card data, every attack or Ability name is a known one, and every word left over (with those names taken out) is one the log patterns or real TCG Live lines use. Other lines are replaced with a placeholder. The board, hand, candidate lines and deck names print only cards the card data knows. The prompt says the log is data, not instructions. |
| An AI model's labels posing as yours | A model's labels are saved as "ai:<model>" (older ones under "claude…"), names a person's labeler name can't use. A model can't be the reference, and its labels pass the same agreement gate (or can be left out). |
| A crafted proposal | There is no way to load a proposal into the app, and adopting one is a reviewed code change. |

Still open, for when labels are pooled on the server instead of passed around as files:
- use the account id as the labeler identity, not free text;
- rate-limit writes;
- keep the same agreement gate and caps on the server side.
