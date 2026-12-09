# Test suite plan: gaps first, tidying second

From the test-creep audit of 2026-12-07. The suite was not bloated: its checks were specific, it had no snapshot tests,
and it caught 16 of 22 bugs planted one at a time. The problems were runtime, four gaps, and some tidying. The work comes
in two phases, each in its own PR. Phase 1 fixes what can let a bug through. Phase 2 is tidying only, so no test loses
coverage.

The fullbench eval (scripts/fullbench-eval.ts and its baselines) and the hand-reviewed turn sets are intentional and
outside this plan.

## Phase 1: gaps, speed and PR checks (merged in PR #52)

### Gaps: bugs the suite let through
| Planted bug | Code | New test |
|---|---|---|
| Marks on the Prize panel ignored | `prizeCandidates` (prizes.ts), which had no tests | prizes.test.ts |
| A card moved to the Prize cards not counted | replay `moveTo` (game.ts) | prizes.test.ts |
| An indented sub-line taken as the turn's draw | `turnDraw` (parser.ts) | turn-draw.test.ts |
| A Pokemon the card data lacks counted as ready | `activeReady` via `winFeatures` (summary.ts) | win-features.test.ts |

Each new test fails against its planted bug and passes on the real code.

**A real bug found while writing them, now fixed.** `prizeCandidates` summed every mark the player had made, including
marks on cards since seen. Example: a Kirlia marked at a deck search and later taken as a Prize stayed counted as
marked. That made the odds for every other card too low, and could disable the panel's + button. A mark now counts only
while the card has an unseen copy to hold it.

### Speed
Three-quarters of test CPU went to `analyze()` re-reviewing the same real logs. realLog1 was reviewed 29 times, and one
review of realLog1, 3 or 4 takes about 3.5 s, against about 0.2 s for realLog2.

- `src/engine/__tests__/reviewed.ts` is a new shared helper: `realLog(n)`, plus `review()` / `reviewOk()`, which are
  `analyze()` memoised per file.
- share, pool, calibration and the line-filter tests in ai-labels test what happens *around* a review, so they now use
  realLog2. winfit's timeout and cap tests use realLog2 too.
- winfit, ai-labels, tuning, summary and log-trainingcourt reuse reviews instead of repeating them.

Result on a 4-core box: `npm test` went from 88 s to 51 s wall time, and from 4 m 50 s to 2 m 47 s of CPU. No test was
removed.

### PR checks
`.github/workflows/tests.yml` runs the type check, lint and `npm test` on every PR and on main. Until now the tests only
ran in the Amplify build after a push.

## Phase 2: tidying (merged in PR #56, 2026-12-07)

No test lost coverage. The suite runs the same 452 tests as before; the 10 to-dos are gone.

1. **Shared board builders.** `src/engine/__tests__/board.ts` holds the shared pieces: `mon`, `side`, `snap`,
   `generator`, `planText`, `k` and the Energy names. The ten files that each had a copy now use it. Where a file
   needed other defaults, it says so in one line next to them: for example 30 cards in the deck (opponent-cards,
   pro-scenarios), the Energy already attached (spread-and-follow-up, disruption-and-destined-fight, last-in-play,
   copies), no unknown hand cards (copies), turn 4 or 5 (mega-absol-lines, pro-scenarios). Check the file's own `side`
   before relying on the shared defaults.
2. **Duplicate merged.** The gust-odds-after-refresh test is now one `it.each` in opponent-cards.test.ts, run with no
   deck type and with the Dragapult ex deck type. The copy in policy-absol.test.ts is gone.
3. **Debug dump replaced.** policy.test.ts "reviews the sample game" now checks the players, both decks, the deck list,
   that no line went unread, and that every turn is rated and has a plan. The `console.log` dumps in policy.test.ts and
   replay.test.ts are gone. policy.test.ts also reuses reviews through `reviewed.ts`.
4. **To-dos moved.** The 10 `it.todo` rows are now in docs/engine-evaluation-roadmap.md, under "Scenario tests waiting
   on a phase".
5. **Files renamed by subject**, with `git mv`:

   | Was | Now |
   |---|---|
   | engine-v8 | attacks-and-energy-abilities |
   | engine-v10 | mega-absol-lines |
   | engine-v11 | format-and-comebacks |
   | engine-v13 | opponent-cards |
   | engine-v15 | spread-and-follow-up |
   | engine-v16 | effect-reader |
   | engine-v17-fixes | disruption-and-destined-fight |

   New tests for an engine change go in the file for their subject, not a new file per version. One file still breaks
   this: `engine-v21.test.ts` (added by PR #55, after the rename) waits for a subject name.
6. **Label pins.** The engine labels pinned on real games now say why: policy.test.ts "critiques the Kaleidowaltz game"
   and the Claw of Darkness turn in opponent-cards. They are regression anchors, kept on purpose. The label checks in
   library and queue are people's labels, not the engine's, so they are left as they are.
7. **Skipped:** one `it.each` for "reads every line". The five checks each sit next to the log-specific tests they
   belong with, so moving them would scatter more than it saves.

8. **Test files are type-checked.** tsconfig.app.json leaves `__tests__` out, and Vitest strips types without checking
   them, so a test could stop type-checking unseen. `tsconfig.tests.json` checks them, and the Tests workflow runs it.
   It found 10 errors, all fixed: a missing `Mon` import, `false` passed where a number is expected (evalDeep's
   gustNext, the same at run time as 0), casts that hid a type, and an untyped build script (now
   scripts/tcgdex-shape.d.mts).

The audit's 22 planted bugs were run again after this phase: 19 are caught (16 before phase 1). The 3 left are a boundary at exactly gap 15, a weight change (weights are meant to be tuned, so no test should pin one) and kappa with one pair (no different result).
