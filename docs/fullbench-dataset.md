# The fullbench dataset

737 TCG Live games (739 crawled, 2 duplicates) from fullbench.gg's public replays, played 2026-10-14 to 2026-12-03,
games of more than 5 turns. Not tournament games: ladder and practice games from players keen enough to upload
replays, so better than average play but not top-cut play. Each game is the uploader's view: "Player" is the uploader,
whose hand is known at every step; "Opponent" is the other side.

## Where it lives
- Raw crawl: `fullbench_battle_logs/` in the project files (index.json + games/<id>.json, 118 MB, 4 MB gzipped). Not
  in this repo: only 12 converted games are, in `src/engine/__tests__/fixtures/fullbench/` (one per uploader deck),
  read by `fullbench-sample.test.ts`.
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
| `games.jsonl` | One row per game: `id, url, date (YYYY-MM-DD), playerDeck, opponentDeck, playerSimDeck, opponentSimDeck, result, winner, firstPlayer, went, firstKo {turn, victim}, turns, steps, ending (prizes, board, deckout, conceded, timeout), status (ok, duplicate, invalid, notStandard with the cards in `illegal`, parseError), publicHash, duplicateOf`, and `engine`: what our engine made of the converted log (user picked, winner, ending, archetypes, unread lines, unknown cards, rated and unrated turns, board fixes, mismatches against fullbench's boards). |
| `logs/<id>.txt` | The game as a TCG Live style log (no set ids). Paste into the app, or use in parser tests. |
| `decks.jsonl` | Per game and side: the fewest copies of each card the deck must hold (the most ever seen outside the deck at once), cards seen, won, `simDeck`. |
| `bundle.json` | The kept games as a Battle Review export: import it in the app (Battle logs → Import), or feed `scripts/solver-dataset.ts`. |
| `report.md` | Counts, archetypes, win rates, parse failures, unread line patterns, board mismatches. |

### Checks the prep makes
- JSON shape, a result line that agrees with `result`, a coin-flip choice that agrees with `went`, turn numbers in order.
- Duplicates: the same file twice, or one game uploaded by both players (same public actions with sides swapped).
- Standard only (from the 2026-12-19 crawl): a game is left out as `notStandard` when fullbench's boards show a card no
  Standard deck could play on the game's date (`isLegal` in `src/meta/legality.ts`; a name the card data lacks counts,
  since it holds every card legal since the 2023 rotation; Basic Energy is always legal). 61 of the 3,202 games of that
  crawl were Expanded games (Radiant Greninja, Quick Ball, Nest Ball, Arven, Mew VMAX...).
- Inline replays: 16 games of the 2026-12-19 crawl (all uploaded within minutes on Dec 9) carry a step's effects in its
  own text, with the players named PlayerA (the uploader) and PlayerB: "Player played Ultra Ball: PlayerA discarded 2
  cards., Latias ex, Dusclops, PlayerA drew Talonflame ex., PlayerA shuffled their deck." The converter splits those
  into sub lines and card lists (`splitInline`). fullbench's own boards for these games miss many of those effects
  (hand sizes in particular), so their board mismatches stay high; the engine's board fixes there fell from about 21
  to 3 a game.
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
- Damage-counter owners: fullbench's "X put N damage counters on X's P." names the placer's side even when P is the
  other player's (1,216 of 1,711 such lines, in 288 games). The converter takes the owner from the step's hit effect,
  which names the Pokémon by id (fixed 2026-12-04; the logs from before are in prepared-before-owner-fix-2026-12-04.tar.gz).

## The fullbench reader
fullbench words some steps its own way, so a converted log is read by its own reader, `src/engine/fullbenchReader.ts`:
its rules go before the TCG Live ones, and only for a fullbench log (players "Player" and "Opponent", no set ids), so
logs pasted from TCG Live are read as before. It reads an attack's extra damage ("Opponent's Mew ex took 30 damage.",
added to the main hit; this matched fullbench's board in all 463 cases), "Damage to X was prevented.", "X chose
<attack or option>", Academy at Night's "put a card / Kyurem on top of their deck.", "didn't take an action in time.",
and the doubled Stadium line "attached Legendary Pyroduct to Legendary Pyroduct.". Engine 36 (2026-12-19) added the lines the
2026-12-19 crawl brought: "was healed for N damage", "placed N damage counters on", Night Stretcher's "moved Basic
Grass Energy to their hand.", Transformation Tome's "moved Player's N's Zorua to the Active Spot." (the Pokémon takes
the place of the one the next line moves away), "used Academy at Night.", "'s effect was triggered.", "has recovered
from all Special Conditions.", "Entering Sudden Death.", and lines where nothing happens (Tera effect, Prize cards
shuffled, VSTAR Power used, "was not healed", "7 cards were drawn.").

## Splits and where each goes
`npx tsx scripts/fullbench-split.ts <prepared dir> [--engine-test <earlier engine-test.json>]` writes
`<prepared dir>/splits/`. The counts are from the 2026-12-19 crawl (3,141 Standard games, re-cut 2026-12-19 by Avin's
decision C); the 2026-12-03 crawl's split (553 / 74 / 110, test 2026-12-02 to 12-03) is superseded, and its test games
are now train games.

| file | for | what |
|---|---|---|
| `train.bundle.json` (2,356: 2026-10-14 to 12-13), `val.bundle.json` (314: 12-14 to 12-15), `test.bundle.json` (471: 12-15 to 12-19) | value model (`scripts/solver-dataset.ts`, the win curve fit) | By date: oldest 75% train, next 10% validation, newest 15% test, so the model is checked on games played after the ones it learned from. fullbench gives days, not times, so a boundary day is split by id. Uploaders win 58% of train, 60% of val and 57% of test. |
| `engine-test.json` (171 ids) | engine regression check | Up to 5 games per uploader deck, picked by a hash of the id. A bigger crawl would change the picks, so the re-cut keeps the 2026-12-03 set (`--engine-test`): its 177 games less 6 the Standard-only prep leaves out. |
| `meta-opponent-decks.jsonl` (3,141) | meta shares and card play rates (`src/meta`) | Opponent-side deck floors: the opponent is the fairer sample of the ladder, since uploaders choose which of their games to post. |
| `sim-games.jsonl` (1,741) | simulator realism | Games where at least one side maps to a `src/sim` DECKS key (368 with both). |
| `sim-records.json` | simulator calibration (`REAL_RECORDS`, `REAL_WIN_RATES` in `src/sim/compare.ts`) | Train-window records only: `vs` head to head between simulated decks (173 games, mirrors left out; Kangaskhan/Ogerpon only with the simulator's Crispin build, `sameList`, since 2026-12-24), `field` against every opponent. |
| `manifest.json` | | Counts and date ranges. |

The Kangaskhan/Ogerpon games fullbench had for 2026-12-20 to 12-24 are used in the simulator's calibration
(`LATER_RECORDS`, `src/sim/compare.ts`), so they can't be held-out games. `scripts/fullbench-used.json` lists the 60 that
were looked at, and `fullbench-split.ts` leaves them out of train, val, test and `sim-records.json` (the manifest counts
them as `usedElsewhere`). Add ids there whenever games newer than the split are used.

`scripts/fullbench-handcheck.json` lists games whose turns strong players rate blind on `/handcheck`. Their ratings test
the engine, so `fullbench-split.ts` never puts them in train (the manifest counts them as `handRatedKeptOutOfTrain`); one
that falls in val or test stays there. The 25 listed on 2026-12-31 are val games of the 2026-12-19 crawl, so that cut is
unchanged.

## Engine regression check
`npx tsx scripts/fullbench-eval.ts <prepared dir> --baseline <prepared dir>/splits/engine-baseline.json` runs the
engine on the 177 test games (about 2 minutes) and compares with the saved run: errors, wrong winners, unread lines,
unrated turns and board fixes, and the games that got worse. It exits with an error when a game newly fails or a winner
goes wrong. After a change you mean to keep, save a new baseline with `--save`. Baseline at engine v15 (the fullbench
reader): 0 errors, 0 wrong winners, 65 unread lines, 30% of turns unrated, 698 board fixes (v14 had 593 unread lines and
587 fixes; the new fixes are mostly the owner of single damage counters, which fullbench and TCG Live name loosely).
Engine v16 (card effects simulated instead of leaving the turn Unrated), on the 173 Standard games: 47 unread lines,
0 of 976 turns unrated, 592 board fixes. All 13 remaining unrated turns are in 4 older-format games (Genesect V, Raikou V, Mew V decks) whose cards aren't in the
card data. Those games are listed in `splits/engine-out-of-format.json` (`{ why, ids }`, written by hand): the eval still
runs and checks them, but reports them apart, so its totals cover the 173 Standard games. `npx tsx scripts/unrated-reasons.ts <prepared dir> [--set dev|test] [--examples N]` lists
why turns are Unrated, most common first, with example game#turn ids. Since 2026-12-24 it runs on the training games
outside the regression set (`dev`) unless asked for `--set test`, which is for reports only; until then it always ran on
the regression set.

## Board check
`npx tsx scripts/fullbench-board.ts <crawl dir> [--set dev|test]` compares the engine's board with fullbench's at every
turn start. Like `unrated-reasons.ts`, it runs on the training games outside the regression set (`dev`) by default, and on
the regression set with `--set test`, for reports only. Until 2026-12-24 it always ran on the regression set, so the
numbers in this section are from the 177 test games. fullbench's board is a reconstruction too, and the replay pages themselves (checked against fullbench.gg)
show errors that the log disproves: it never applies "moved a damage counter" (0 of 49, against 313 of 365 for "moved N
damage counters"), puts all of one attack's "took N damage" lines on a single copy, keeps a Pokémon in play after the log
shuffles or discards it (Run Away Draw), and can Knock Out the less damaged of two copies. The script corrects those
first (`--raw` skips that) and counts turn starts where any Pokémon's name or damage differs.

| | turn starts wrong (of 1,974), raw | corrected |
|---|---:|---:|
| engine v14 | 532 | 522 |
| engine v15 (PR #45) | 225 | 159 |
| engine v18 | | 139 |

It also grades the full state, as the review sees it: a Pokémon counts as right when one of fullbench's Pokémon on that
side has the same name, damage, Energy and Tools (copies alike in all of that are interchangeable, so which one the log
meant doesn't matter). fullbench gets one more thing wrong here, and the script corrects it: Handheld Fan moves an Energy
off the Attacking Pokémon, but fullbench only adds it to the Benched one (13 of 13 in the test games; it applies every
other Energy move both ways).

The log often doesn't say which of two same-named copies something went to ("attached Basic Grass Energy to Teal Mask
Ogerpon ex on the Bench" with two on the Bench). fullbench's pick there is a guess as well: for Benched copies alike in
everything it gives the Energy to the first one 575 times out of 659. So the replay marks such a board uncertain
(`Snapshot.unsure`, `TurnReview.uncertain`) while the copies differ and no later line has settled which is which (a
Knock Out list settles it when attachments were all that was in doubt). The review says so on the turn, and the training
sets (scripts/solver-dataset.ts, the win curve fit) leave those boards out. Copies picked among stay twins after one
of them evolves, so the doubt carries over to the evolved Pokémon.

To settle an Energy or Tool attached to one of several unlike Benched copies, the replay plays the game again with it on
each other copy (`replay` in game.ts). Some later lines can only be explained by one world: a retreat cost or Knock Out
list a copy doesn't hold, an Energy discarded from a copy that lacks it, an attack the Active's Energy can't pay, an
Ability that needs Energy no copy has. When the other worlds explain fewer of those lines, the pick is settled; when one
other world explains more, the Energy moves there; when they tie, the pick stays a guess and the board stays uncertain.
An Ability that attaches "to this Pokémon" (Teal Dance) puts the card on the copy that used it, so those aren't picks at
all. On the test games, of the 185 attachments left that could go to either of two unlike copies: 57 confirmed, 18 moved,
110 nothing in the log decides. Which of several copies evolved is settled the same way, after leaving out copies
played this turn (they can't evolve).

| engine v18, 1,974 turn starts | first cut | Bench Energy replayed | and Evolutions |
|---|---:|---:|---:|
| wrong by full state | 606 | 545 | 556 |
| uncertain (left out of training) | 566 | 642 | 580 |
| sure and wrong by full state | 204 | 151 | 173 |
| sure Pokémon with an unlike copy, matching fullbench | 1,034 of 1,097 (94.3%) | 1,067 of 1,128 (94.6%) | 1,126 of 1,194 (94.3%) |

Uncertain boards went up at first because the doubt now survives an Evolution (it was dropped before, which hid real
errors). Settling Evolutions then makes more boards sure, and some of them disagree with fullbench. In the ones read by
hand the log sides with the replay: fullbench evolved the first copy, and a later Knock Out list shows the Energy was on
the other one (a Slowking in DN4M3Tkl_NJPJ2rA, an Alakazam in h-hFADzhZP4HuZH0). So "sure and wrong" partly counts
fullbench's own guesses.

Going through the sure disagreements that were left (2026-12-06: 173 turn starts, 61 first causes) found reader bugs
(Crashing Headbutt, Expelling Tornado, Scoop Up Cyclone, Ruler's Roar, Sinister Surge, a retreat cost skipped), choices
the replay didn't flag (Energy Switch's source, Benched hits on copies, which copy used an Ability, a twin that left play),
and three more fullbench errors, now corrected in the check: Sacred Ash takes a same-named Pokémon out of play (it
shuffles from the discard pile), Scoop Up Cyclone's Pokémon stays in play, and some "moved N damage counters" lines
aren't applied (52 of 365).

| engine v18 after that | |
|---|---:|
| wrong by name and damage | 139 |
| wrong by full state | 532 |
| uncertain (left out of training) | 734 |
| sure and wrong by full state | 69 |
| sure Pokémon with an unlike copy, matching fullbench | 1,010 of 1,040 (97.1%) |

Many doubts change nothing, such as which of two Benched copies holds an Energy when neither attacks this turn. So each
uncertain turn the review rates can be reviewed again on every other board the doubt allows (`src/engine/worlds.ts`,
`analyze(..., { checkWorlds: true })`; the dataset and eval scripts turn it on, the app doesn't, as it can triple a
review's time). The other boards, for each doubted Pokémon and the copies it was confused with (`Snapshot.unsureTwins`):
copies of one line (same name, or one evolved since) swap damage, Energy and Tools; Pokémon of other names (Energy
Switch's source) move one Energy either way; a copy whose twin left play takes the state the twin had when it left, plus
what has happened to it since. When every board gives the same rating and best line, the review says the verdict holds
either way (`TurnReview.sameEitherWay: 'review'`). When the training row (the win curve's board inputs and each line's
terms) is the same too, the turn is trained on after all (`'training'`).

On the 173 Standard test games (2026-12-07), of 356 rated uncertain turns: 77 same either way (trained on), 130 same
verdict but a different training row, 125 a different verdict, 24 not checked (twin left play with no line to rebuild
it from, or more than 24 boards). The row differences are real ones (whether the Active can attack, the Energy lead, the
reply threat), so those turns stay out of training.

Then (2026-12-07) every other pick among unlike copies got replay worlds too, as attachments and Evolutions have:
which copy moved up to the Active Spot, used an Ability, took a Benched hit, gave up Energy Switch's Energy, or a line
named by name alone (`choose` in game.ts). A world is judged only by the lines it can't explain about the picked
Pokémon's family, against the board with earlier moved picks applied. Board check: uncertain turn starts 734 -> 665,
copy match 1,145 of 1,182 (96.9%), sure-and-wrong 87 (the new ones were all wrong before too, just uncertain). Test
games: 323 rated uncertain turns, 206 same verdict either way, 233 still out of training (was 279); board fixes
193 -> 176.

Engine 34 (2026-12-17) drops other boards that aren't other boards: those that are the replay's own board (or one
already listed) with like Benched copies trading cards and damage, both at the turn's start and at its end (`boardKey`
in worlds.ts; the Bench has no order, and the turn's lines act on each copy by uid, so trades alike at the start can
part later), and those that a damage breakdown of the turn rules out (`fitsBreakdowns`). A turn with none left is sure
after all. That needs no re-review, so the app's first pass marks it too, and the app's background job
(`orderCheckGame`) now runs the re-reviews for the rest. No label changes. With the worlds check on (checkWorlds), rated
uncertain turns, engine 33 -> 34:

| Set | Rated turns | Uncertain | Same verdict either way | Trained on | Still out of training |
|---|---:|---:|---:|---:|---:|
| dev (419 training games outside the regression set) | 2,136 | 544 | 352 -> 357 | 137 -> 147 | 407 -> 397 |
| engine regression set (177 games) | 971 | 298 | 195 -> 195 | 84 -> 87 | 214 -> 211 |

Turns whose boards all give the same rating and best line but a different training row (whether the Active can
attack, the Energy lead) are trained on too since engine 34 (`trainable` in policy.ts), with the replay's own board as
the row. The test behind it (2026-12-18, dev games, `fit_value.py` defaults, scored on the same held-out turns with sure
boards): adding those turns lowered held-out log loss by 0.0003 to 0.0038 (flat guess about 0.07 worse than either), in
45 of 50 runs over two date splits and 5-fold by game x 5 seeds, with and without conceded games; most single-split gaps
are inside the split-to-split noise. With them, the uncertain turns still out of training on dev are 544 - 357 = 187,
on the regression set 298 - 195 = 103: those whose boards give a different rating or best line.

Engine 35 (2026-12-19) rates the turns whose boards give different ratings by the mean of the boards' score gaps
(`rateOverBoards` in worlds.ts), each board counted alike and the replay's own included, instead of by the replay's
board alone. The label is the mean gap's band (`LABEL_GAPS`), kept between the best and worst board's own labels; the
best line shown stays the replay board's, and the note lists each board's label. These turns still aren't trained on.
The app's first pass still shows the replay board's rating, and its background job replaces it. With the worlds check
on, engine 34 -> 35:

| Set | Rated turns | Gap changed | Label changed | Harsher | Kinder | 2+ bands |
|---|---:|---:|---:|---:|---:|---:|
| dev (training games outside the regression set) | 2,162 | 119 | 77 | 57 | 20 | 22 |
| engine regression set (177 games) | 976 | 58 | 33 | 22 | 11 | 9 |

Most moves are harsher because a gap has no ceiling: one board with a big miss (a KO there that isn't there on the
replay's board) pulls the mean further than several boards a little off.
