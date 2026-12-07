# Test suite plan: gaps first, tidying second

From the test-creep audit of 2026-12-07. The suite was not bloated: its checks were specific, it had no snapshot tests,
and it caught 16 of 22 bugs planted one at a time. The problems were runtime, four gaps, and some tidying. The work comes
in two phases, each in its own PR. Phase 1 fixes what can let a bug through. Phase 2 is tidying only, so no test loses
coverage.

The fullbench eval (scripts/fullbench-eval.ts and its baselines) and the hand-reviewed turn sets are intentional and
outside this plan.

## Phase 1: gaps, speed and PR checks (this PR)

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

## Phase 2: tidying (after PRs 47 and 48 merge)

These touch files those PRs edit (policy.test.ts, board-fixes.test.ts, engine-v15.test.ts), so they wait for them.

1. **Shared board builders.** `mon` / `side` / `snap` / `gen` are copied into 10 files (engine-v8, v10, v11, v13, v15,
   v16, policy-2b, pro-scenarios, policy-absol, rules), with small drifts. Move them into one `__tests__/board.ts`.
   Keep each file's turn and seq where a test depends on it.
2. **Merge the duplicate.** The gust-odds-after-refresh test appears in both policy-absol.test.ts and
   engine-v13.test.ts. Make it one `it.each` over no deck prior and a Dragapult prior.
3. **Delete the debug dump.** policy.test.ts "reviews the sample game" only checks there are 4 reviews and prints a
   console dump. Replace it with real checks on the sample game, or delete it. Drop the `console.log` dumps in
   policy.test.ts and replay.test.ts.
4. **Move the to-dos.** Move the 10 `it.todo` Phase D/E/F entries in pro-scenarios to docs/engine-evaluation-roadmap.md.
5. **Rename the engine-vN files by subject.** Examples: engine-v13 becomes deck-priors and hidden-hand, engine-v11
   becomes limits and draws, engine-v15 becomes counters and spread, engine-v16 becomes the effects reader. Do this with
   `git mv` so history follows. Also fold in engine-v17-fixes from PR 48.
6. **Label pins.** Add a one-line comment to each test that pins an engine label on a real game, saying what it guards.
   For example, policy.test.ts "critiques the Kaleidowaltz game". A deliberate engine change then updates it knowingly.
   Keep the pins: they are regression anchors.
7. **Optional.** Make one `it.each` "reads every line" over every fixture log, in place of the five copies.

Phase 2 is done when the whole suite still passes with the same number of non-todo tests (less the merged duplicate and
the debug dump), and the 22 planted bugs from the audit are caught as before. Re-run the mutation script from the audit
(`/mnt/project-files/test-audit/mutate.py`).
