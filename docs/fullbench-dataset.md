# The fullbench dataset

737 TCG Live games (739 crawled, 2 duplicates) from fullbench.gg's public replays, played 2026-10-14 to 2026-12-03,
games of more than 5 turns. Not tournament games: ladder and practice games from players keen enough to upload
replays, so better than average play but not top-cut play. Each game is the uploader's view: "Player" is the uploader,
whose hand is known at every step; "Opponent" is the other side.

## Where it lives
- Raw crawl: `fullbench_battle_logs/` in the project files (index.json + games/<id>.json, 118 MB, 4 MB gzipped). Not
  in this repo.
- Prepared output: `fullbench_battle_logs/prepared/` beside it, made by

  ```
  npx tsx scripts/fullbench-prep.ts <crawl dir> --out <crawl dir>/prepared
  ```

  (about 9 minutes; it runs the engine on every game).

### Raw game format
`{ id, url, result: WIN|LOSS, turns, went: first|second, player_deck, opponent_deck, date: "Dec 1 · 3:35 PM", steps[] }`.
Each step: `turn` (global half-turn, 0 = setup), `who`, `kind` (turn, draw, trainer, bench, ability, attach, attack,
evolve, promote, ko, prize, retreat, end, coin, effect, stadium, checkup, damage, other, win), `text` (TCG Live wording,
without set ids, owners in lower case), `sub[]` (indented lines), `fx[]`, and `board`, the board after the step:
`a` = Player, `b` = Opponent, each `{ active, bench[], h (Player's hand by name; Opponent's as nulls), hand, discard,
dc (discard by name), prizes }`, a Pokémon `{ id, n, d (damage), e (energy), t (tools), s (stage) }`, plus `stadium`.

### Prepared files
| file | what |
|---|---|
| `games.jsonl` | One row per game: `id, url, date (YYYY-MM-DD), playerDeck, opponentDeck, playerSimDeck, opponentSimDeck, result, winner, firstPlayer, went, firstKo {turn, victim}, turns, steps, ending (prizes, board, deckout, conceded, timeout), status (ok, duplicate, invalid, parseError), publicHash, duplicateOf`, and `engine`: what our engine made of the converted log (user picked, winner, ending, archetypes, unread lines, unknown cards, rated and unrated turns, board fixes, mismatches against fullbench's boards). |
| `logs/<id>.txt` | The game as a TCG Live style log (no set ids). Paste into the app, or use in parser tests. |
| `decks.jsonl` | Per game and side: the fewest copies of each card the deck must hold (the most ever seen outside the deck at once), cards seen, won, `simDeck`. |
| `bundle.json` | The kept games as a Battle Review export: import it in the app (Battle logs → Import), or feed `scripts/solver-dataset.ts`. |
| `report.md` | Counts, archetypes, win rates, parse failures, unread line patterns, board mismatches. |

### Checks the prep makes
- JSON shape, a result line that agrees with `result`, a coin-flip choice that agrees with `went`, turn numbers in order.
- Duplicates: the same file twice, or one game uploaded by both players (same public actions with sides swapped).
- Dates: fullbench gives no year; the latest such date on or before the crawl. The day is in the crawler's time zone.
- Engine: the converted log is parsed and reviewed; the report counts lines no parser rule reads, cards the card data
  lacks, and turns the engine can't rate. At every turn start the engine's board is compared with fullbench's. Both are
  reconstructions from the same log, so a mismatch says one of them is wrong, not which.

## Caveats
- About half the games end in a concession. The winner is still right, but a conceded game says less about the
  position at the end than a Prize-out.
- The uploader wins 59%: people upload more of their wins, and some uploaders play one deck a lot (Mew Box, Slowking).
  Opponent decks are the less biased sample of the ladder.
- No set ids: the converter leaves cards as names, and the engine looks them up by name.
