# Engine evaluation roadmap

This plan groups the 16 recommendations from the engine research into six phases, A to F, plus one deferred item. The phases go in dependency order. Phases A, B and C are merged (PRs #28, #29 and #30); Phases D, E and F have not started.

Sources (untracked, local only):
- `reports/TCG engine evaluation YouTube strategy.md`: the current report. Item numbers below (#1–#16) refer to its table "Sixteen changes, re-ranked by the pro evidence".
- `reports/TCG engine hidden info and evaluation.md`: the earlier report, which this one supersedes.
- `research_notes/TCG engine evaluation YouTube strategy/`: video notes and transcripts.
- `research_notes/TCG engine hidden info and evaluation/`: notes on game AI and win probability.

These phases are lettered so they don't collide with the validation plan's Phases 0–5. Phase 5 there, fitting weights to human labels, keeps running alongside them. Everything here only adds terms for it to fit.

## Rules for every phase

- **One phase, one PR, one new `ENGINE_VERSION`.** Since 2026-12-19 the number is given at merge: the PR adds its changelog text as `src/engine/changes/<slug>.md` and leaves `ENGINE_VERSION` and the changelog in `src/engine/policy.ts` alone (`docs/engine-versions.md`).
- **Judge each turn only on what the player could know at that moment.** No feature may read a later part of the log. The full log can be used to measure luck or to check a model, never to decide a verdict.
- **New score terms start at weight 0** until Phase B lets `tuning.ts` fit them. Until then they appear only as notes or in the "why" text, and don't change labels. Two exceptions, both measured with the simulator: `itemLock` started at 100 points (Avin, 2026-12-24, `docs/item-lock-value.md`) and `benchRoom` at 10 (Avin, 2026-12-30, `docs/bench-room-value.md`).
- **Pokémon-specific numbers are starting values, not facts.** None of the sources gives a measured weight.
- **Tests:** each change gets a unit or scenario test, in the style of `src/engine/__tests__/policy-absol.test.ts`. Run `npm test`, `npm run lint` and `npm run build` before opening the PR.

## Phases at a glance

| Phase | Theme | Items | Needs | Effort | Changes labels? |
|---|---|---|---|---|---|
| **A** | Correctness, fairness and the first test scenarios | #4, #8, #5 (first half), #9 (notes), #14 | none | ~1 week | Yes (missed-KO rule, exact own gust odds) |
| **B** | Fit the win curve; let the tuner learn new terms | #1, #6 | saved games with results | ~1 week | No (only the chart and "key turns") |
| **C** | Opponent card counts and revealed hands | #2, #12 | A | 1–2 weeks | Yes (gust and Energy odds) |
| **D** | Turns-to-win clock | #3, #5 (second half) | C | ~1 week | Yes |
| **E** | Resource and bench-risk terms | #7, #9 (term), #15 | B, C | 1–2 weeks | After fitting |
| **F** | Matchup-aware scoring and board-control lines | #10, #11, #13 | B, D, E | 2–3 weeks | Yes |
| Deferred | Small Monte Carlo for chained opponent plays | #16 | C, D | L | — |

## Phase A: correctness, fairness and the first test scenarios

Goal: fix the places where the engine uses hindsight or ignores the rules, stop it punishing expert setup turns, and add the pro examples as tests.

1. **Hindsight leaks and exact own odds (#4)**
   - **HP learned later in the game:** `buildKnowledge` (`knowledge.ts`) was built once from the whole log, in `analyze`. HP limits learned from a later Knock Out can therefore affect earlier turns. Fix it by building HP knowledge up to the turn being judged, or by recording the event index each limit came from and ignoring later ones in `koChance`/`hpEstimate`. This only matters for cards missing from the card data.
   - **Own gust draw:** replace the flat `LOOK.gustDraw = 0.15` (since removed) with the real chance of drawing a gust from the user's own unseen cards (`deckPool` in `policy.ts`).
   - **Prize knowledge from deck searches:** after the user's first full deck search (`deckSearchEvents` in `prizes.ts`), the cards left over are known Prizes. Remove them from the cards the user can draw from that turn on. *Answered:* the engine has the decklist only when the user saved one. Elimination doesn't need it: the engine can't see the deck, but it learns which cards were Prizes from the ones the user takes later (`prizeCardsSeen`), and uses that only for turns after the search.
   - **Last-copy note:** add a note when the user discards the last copy they could still get of a card that one of their attacks or Abilities needs. Count a copy as "prized" only if a deck search had already shown it.
2. **Rule check on the opponent's reply (#8):** add a new `format.ts` holding the one-Supporter-per-turn limit and the list of gust cards (move `isGust` from `policy.ts` into it; it now lives in `format.ts`). Make `bestReply` assume at most one Supporter-based gust per turn. Today this is a safeguard, because the reply is a single KO. It becomes essential once later phases add chained replies.
3. **Missed-KO rule, first half (#5):** keep the "you had a KO available" minimum label (written in `policy.ts`) in these cases only:
   - the evaluator also prefers the KO line by more than the Good gap (60 points);
   - the KO wins the game;
   - the KO removes the opponent's only ready attacker.

   Relax the filter on alternatives (in `policy.ts`) to match, so a setup line that loses only on Prizes still shows up as an alternative. Phase D adds a gate based on the turns-to-win clock.
4. **Comeback-card notes (#9, notes only):** after a KO line, add a note when the KO makes one of the opponent's seen or typical comeback cards playable:
   - Unfair Stamp, after any KO;
   - Special Red Card, when the user would be on 3 or fewer Prizes;
   - Briar, when the user would be on exactly 2 Prizes (its text counts the Briar player's opponent);
   - Counter Catcher, when the opponent is behind.

   Iono is rotated out. These are notes only, with no score change.
5. **Scenario tests from the pro videos (#14):** add `src/engine/__tests__/pro-scenarios.test.ts`. Build the boards by hand from the table "Labeled examples, with the hindsight they carry" in the report.
   - Each test checks the **direction** of a verdict, not its size.
   - Tests for behaviour that a later phase adds name that phase. They started as `it.todo`; since 2026-12-07 they are listed under "Scenario tests waiting on a phase" below instead.
   - Leave out examples the report marks as hindsight.
   - Phase A should make the six tcg "lone Dragapult" test and the missed-KO tests pass.

**Done when:** all tests pass. A recorded before/after label diff on the saved fixture games shows only the changes intended. `ENGINE_VERSION` is 11.

**Status:** merged in PR #28 (`ENGINE_VERSION` 11). The label diff is recorded with `scripts/label-diff.ts`. The paste screen now requires a deck list, so the exact own odds have one. Games saved without a list fall back to the cards the game showed.

## Phase B: fit the win curve; let the tuner learn new terms

1. **Fit the win curve (#1):** fit `winChance` (`summary.ts`, with its weights in `WIN_WEIGHTS`) to game results.
   - Inputs: today's four features, an intercept, a who-went-first flag and a game-phase term (Prize lead × 1/min Prizes left). That is about 7 parameters, pulled toward today's weights.
   - Hold out whole games, in date order.
   - Report log loss, Brier score and a reliability plot.
   - Exclude or flag concessions and timeouts.
   - As with `tuning.ts`, the output is a proposal that is adopted by hand.
2. **Let `tuning.ts` fit new terms (#6):** `tuning.ts` gets weights that are added on and start at 0. It needs `TERM_KEYS`, `features` and `fit` entries for them, a prior that pulls toward 0, and sign limits. Keep the held-out `TUNE.gate`.

**Done when:** the fitted curve beats today's on held-out log loss, and a test shows a zero-weight term can be fitted.

**Status:** merged in PR #29 (`ENGINE_VERSION` 12, no label changes: the label diff shows 0 of 56 turns changed).
- `src/engine/winfit.ts` fits `WIN_WEIGHTS` (now with `intercept`, `wentFirst` and `phase`, all at 0) by Newton's method with a ridge prior toward today's weights. Each game counts once. The latest 25% of games by date are held out. It reports log loss, Brier score, a flat-guess baseline and a reliability table. Games that ended on time are left out; concessions are left out unless the user includes them. Run it from Stats → "Fit the win chart", or with `npx tsx scripts/win-fit.ts <export.json>`.
- `tuning.ts` fits `policy.ts` `ADDED` terms additively. Each term declares a weight (0 to start), a unit and a sign. The prior pulls toward today's weight, and the sign limits hold. The registry is empty until Phases C–E add terms. Each line's unweighted values travel in `raw`, and `Terms.added` is their weighted sum.
- Still open: the done-when check on real data. The fit has to beat today's curve on the user's own saved games, and that needs at least 60 games with a result (15 held out). The synthetic test shows that it can.

## Phase C: opponent card counts and revealed hands

1. **Opponent card counts (#2):**
   - **Starting counts:** a small table per deck type covering gust (Supporter or Item), Energy by type, switching cards, Stadiums, recovery, disruption, ACE SPEC and finishers. Seed it from the latest Regionals lists on Limitless, using the Nice averages in the six tcg notes.
   - **Cards left:** starting count minus `Side.seen` as of the start of the turn. Zero means zero.
   - **Where it's used:** `gustOdds` and `energyOdds` (`policy.ts`) and `withAttach`. Replace the flat `pAttach = 0.85` with the chance of drawing the Energy type the attacker actually lacks.
   - **Deck type:** work it out only from cards seen before the turn.
   - **Later:** adjust the starting counts gradually toward what ladder opponents in the user's own games actually play.
2. **Revealed hands (#12):** read hand-reveal log lines into the opponent's known hand, and count the cards drawn since the reveal as unknown. When the user's attack makes the opponent discard, score each choice by how much it weakens the opponent's best reply.

**Status:** merged in PR #30 (`ENGINE_VERSION` 13).
- `src/engine/decks.ts` holds the starting counts for five deck types, from Limitless LAIC 2026-27 São Paulo (2026-11-20):
  - Dragapult ex: averages over 109 lists.
  - N's Zoroark ex, Hydrapple ex, Crustle, and the Mega Kangaskhan ex box: one top list each, because the per-deck averages weren't reachable.
  - Other decks (Mega Lucario ex, Gardevoir ex, Mega Absol ex and more) have no list yet, so they keep the old defaults: about 3 gusts (at least 1 until 4 are seen) and 12 Energy of whatever type helps.
- The deck type is named from the Pokémon seen by the start of the turn. It takes one of the deck's main Pokémon (its attackers and their lines), or a pair specific to it shown together (Applin with Teal Mask Ogerpon ex for Hydrapple). Shared techs and staples, such as Lillie's Clefairy ex, Latias ex or a lone Applin, name nothing however many show, because a wrong deck type would zero out cards the real deck plays.
- **Cards left:** the starting count, raised to the most copies seen at once, less the copies visible now. A card searched into the hand and then shuffled back counts as unknown again.
- **Known hand:** cards the log names going to their hand (searches, a revealed hand) count as held, so a known gust makes the gust certain. The replay already kept these: hidden draws are the unknown part, and a shuffle clears the hand.
- **Energy odds:** the flat 0.85 is gone. `withAttach` attaches the Energy the attacker's hardest-hitting attack lacks, at the odds they hold one. When none of it is left, nothing is attached, and `onlyAttacker` uses the same counts. Dragon Pokémon used to get a Colorless Energy. An Ability that attaches from the hand (Teal Dance) needs its own Energy card: the odds are for holding that many. The attachment alone is a further option, at the better odds of needing one card fewer.
- **Revealed hands:** TCG Live's log doesn't list the hand Claw of Darkness reveals; it shows only the discarded card. The parser has a guessed rule for "X revealed their hand." with a card list, but no sample yet. Claw of Darkness lines choose the discard among the cards the log showed them taking, by the best line score. When the user's choice did less, a note says so.
  - The user saw the whole hand, so every Claw outcome, the user's and the engine's alike, assumes the unnamed cards hold no gust they'd rather have taken.
  - When the user took a card the log had named, the engine doesn't credit itself with taking an unnamed one instead.
  - A discard that leaves the opponent's odds as another one does is scored only once.
  - When the log doesn't name the card the user's Claw took, their line gets the best discard it could have been, with no note.
  - A revealed hand is taken as the whole hand, and a reveal with no card list as an empty one. A card the replay thought they held that the reveal doesn't show is dropped, and the log check lists the correction.
  - The gust odds a disruption step prints are its own; what a Claw of Darkness takes after it isn't counted there.
- **Fairness fix:** in a swapped review, the opponent is the log's exporter, so the log names their draws and their Prize cards. The engine had read those private cards since `seen` was added. The replay now tracks the public part of each hand (`Side.handPublic`): cards a search showed (one that says to reveal the card, or names a kind of card; a search for any card shows nothing), cards back from the board or the discard pile, and a revealed hand. A card that leaves a hand holding both kinds of copy takes its public copy first. Without a deck type, a hand refresh also returns the known hand's gusts and Energy to the old defaults' counts. In a swapped review only that part counts as known, the rest of their hand is unknown, and `seen` counts only public cards (not their Prize cards). `analyze` passes the swap to `reviewGame`, which no longer guesses it from the events.
- **Label diff** (sample games, both sides): 11 of 56 turns changed. Their gaps moved because of the Energy odds and the Hydrapple counts. In real1 turn 3, the engine now prefers Mega Audino ex's Knock Out on Teal Mask Ogerpon ex. Its gap grows from 770 to 2,363, because Teal Dance needs a second Grass, which makes their Knock Out on Mega Audino ex less likely and the next turn's winning Knock Out likelier. In real3 turn 10, the best line becomes Claw of Darkness, and the label moves from Inaccuracy to Good (gap 60). In the swapped real3 turn 7, the label moves from Inaccuracy to Mistake once the private hand no longer counts.
- **Still open:**
  - Starting counts for the other deck types.
  - Moving the counts toward what ladder opponents play ("Later" above).
  - The other roles in the table (switching, recovery, disruption): they are stored but not used before Phases D and E.

## Phase D: turns-to-win clock

1. **The clock (#3):** for each side, count the attacking turns needed to take the remaining Prizes.
   - It counts only attackers that can still be powered, using the card counts from Phase C.
   - Include the turns until the first attack (`readyNextTurn` in `policy.ts`) and the turns to rebuild a knocked-out attacker.
   - If the opponent has no attacker it can power, their clock is infinite.
   - Feed the difference into `winChance` and add it as a `clock` term in `evalBoard`.
   - Use it in the scorer only after it improves the curve's held-out log loss.
2. **Missed-KO rule, second half (#5):** also keep the missed-KO minimum label when the clock shows the KO changes the race.

## Phase E: resource and bench-risk terms

Add new `evalBoard`/`Terms` terms, each fitted by Phase B's tuner. This is #7.

| Term | What it measures |
|---|---|
| `supporterNext` | A draw or search Supporter is available next turn (engine 24 counts it inside next turn's outs, not as a term) |
| `retention` | Last copies of needed cards discarded (engine 24 adds it at weight 0) |
| `engineOnline` | Draw or search Abilities in play, for both sides. Discount those on Colorless Pokémon by the chance the opponent plays Team Rocket's Watchtower |
| `benchLiability` | Benched Pokémon that can be gusted and KO'd (Prize value × chance of gust), plus those in spread-damage range |
| `benchRoom` | A Bench spot still open while a Pokémon like Fezandipiti ex or Meowth ex is to come (`ENGINE_NEXT:open-bench-spot`: 10 points, `docs/bench-room-value.md`). Lines that hold a Basic back came in engine 53 |
| `deckOutMargin` | Cards left in deck: a three-card guard |

Two more items:
- **Comeback cost (#9 as a score term):** the chance the opponent holds the comeback card × the user's exposure. Until it's fitted it stays a note.
- **Pilot-deck terms (#15):** stored damage as fuel for Munkidori; placing Energy so Jumbo Ice Cream can heal.

## Phase F: matchup-aware scoring and board-control lines

1. **Scoring that depends on the matchup (#10):**
   - In `lookAhead`, average the branches in win-probability terms using the fitted curve. This makes the engine take more risk when behind.
   - Blend weight sets by game phase and by a role signal (clock difference plus a matchup estimate).
   - Add a `liveWinRoutes` term that rewards keeping ways to win alive.
2. **Board-control lines the engine can't propose today (#11):**
   - play, hold or replace a Stadium, scored with the Stadium in place (today each line is scored with the turn-end Stadium, `end.stadium` in `policy.ts`);
   - no-retreat traps, read from card text in `effects.ts`;
   - KOing the opponent's draw engine, and the timing of hand disruption;
   - Budew's Item lock (done in engine 42: 100 points through the opponent's 4th turn, `docs/item-lock-value.md`);
   - searching for a gust or switch card to hold rather than play (`gustNext`, used by `lookAhead` and `bestFollowUp` in `policy.ts`).
3. **Labels based on win-probability drops (#13):**
   - accuracy that weights volatile turns more heavily (today `analyze` takes a plain average of the turn accuracies);
   - `keyTurns` ranked by decision quality, not raw swing;
   - a "converted opponent misses" statistic.

## Scenario tests waiting on a phase

Rows from the pro videos (src/engine/__tests__/pro-scenarios.test.ts) that need a later phase's behaviour. When a phase
lands, add each of its rows to that file as a test, built by hand from the narration like the others. Until 2026-12-07
these were `it.todo` entries in the test file.

- Phase D: the turns-to-win clock keeps the missed-KO floor when a smaller Knock Out leaves their only attacker standing
- Phase E: a comeback-cost term (their chance of holding the card times what the user would lose)
- Phase E: AzulGG R7, benching Munkidori early fed their bench-scaling damage (a "hold" bench mode)
- Phase F: AzulGG R7, missing a Boss KO on Tatsugiri, their draw engine
- Phase F: AzulGG R4, Petrel for a Boss's Orders to hold (search-to-hold lines, gustNext)
- Phase E: AzulGG R3, benching Yveltal instead of keeping a slot for a second Munkidori (bench-slot value)
- Phase E: AzulGG R6, Energy not placed so Jumbo Ice Cream could heal (heal-threshold Energy)
- Phase F: bad matchup, discarding Punk Helmet to Trade gave up a way to win (liveWinRoutes)
- Phase F: bad matchup, trading away his own Stadium early (Stadium parity)
- Phase E: six tcg, Ultra Ball discarding the Grass Energy needed to retreat at 1 Prize, against an opponent out of disruption (Phase C counts their gusts and disruption left; the retention term is Phase E)

## Deferred: Monte Carlo sampling (#16)

Use a small number of random samples only for chained opponent plays the Phase C counts can't answer exactly, such as draw Supporter → gust → attack. Sample only from what was knowable at the time. Revisit after Phase D.

## Starting Phase A in a new session (historical)

Phase A merged in PR #28, so this section is kept only as a record of how it was started. To start a later phase, branch from current `main`, add the phase's change file in `src/engine/changes/` (`docs/engine-versions.md`; no number), and adapt the prompt below, whose "bumping `ENGINE_VERSION` to 11" predates that.

Before starting (as of then):
- `main` is clean at the last merge (PR #27, `ENGINE_VERSION` 10).
- `reports/` and `research_notes/` are untracked and must not be committed.
- This file is new and uncommitted.

Kickoff prompt to paste into the new session:

> Implement Phase A of `docs/engine-evaluation-roadmap.md` on a new branch `engine-phase-a`, as one PR bumping `ENGINE_VERSION` to 11. Read the Phase A section and the "Rules for every phase", then the report table "Labeled examples, with the hindsight they carry" in `reports/TCG engine evaluation YouTube strategy.md` for the scenario tests. First check the open question in A.1: does the engine know the user's decklist? Before changing labels, record a before/after label diff on the fixture games. Don't commit `reports/` or `research_notes/`. Include this roadmap file in the PR.

Suggested order inside Phase A:
1. Scenario-test scaffold (A.5) with todos. It sets the targets for everything else.
2. Rule check (A.2) and comeback notes (A.4). Neither changes any labels.
3. Hindsight fixes and exact odds (A.1).
4. Missed-KO rule (A.3). Do this last, because it changes the most labels.
