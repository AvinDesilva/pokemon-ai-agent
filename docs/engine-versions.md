# Engine versions are numbered at merge

Written 2026-12-19, with `main` at engine 36. Code: `src/engine/versioning.ts`, `scripts/engine-version.ts`,
`scripts/engine-stamp.ts`, `.github/workflows/engine-version.yml`.

## Why

`ENGINE_VERSION` in `src/engine/policy.ts` goes up by one for each change that can move a label, so a stored label
records which engine made it. Until engine 36 each PR picked its own number while it was open. Two engine PRs open at
once both took the next one, and the second to merge had to renumber its code, its changelog lines, its docs and its
reports (engines 24 to 26 carry notes like "23 is PR #59's" for this reason). Now nobody picks a number: the change
gets one when it reaches `main`.

## In a PR

1. Leave `export const ENGINE_VERSION` and the changelog in its doc comment exactly as they are on `main`.
2. Add one file, `src/engine/changes/<slug>.md`, named for the change in lower-case words joined by hyphens
   (`ogerpon-copies`, `draw-supporters`). A `# title` line, a blank line, then the changelog text as plain prose,
   written like the existing entries (starting lower-case, no number, no date). It is re-wrapped to 120 columns.
3. Where the number is needed before it exists (a code comment such as "(engine 35)", a doc's "Engine 35
   (2026-12-19) added ...", a `describe` name), write `ENGINE_NEXT:<slug>` with the change's slug. It becomes the number
   at merge, in every tracked text file. Naming the feature instead is usually just as clear.
4. One change file per PR, as before ("one engine change per PR"). A PR that can't change a label adds none.

The Tests workflow runs `npx tsx scripts/engine-version.ts check --base <base branch>` on every PR. It fails when the
PR edits `ENGINE_VERSION` or the changelog, adds more than one change file, adds one that doesn't parse, or has a
placeholder naming no pending change.

Two engine PRs can be open at once without touching each other: their change files have different names and neither
edits the version block, so they don't conflict and neither needs renumbering. They are numbered in the order they
merge.

## At merge

When a change file reaches `main`, `.github/workflows/engine-version.yml` runs
`npx tsx scripts/engine-version.ts finalize`. For each pending file, in the order the files reached `main`, it:

- gives it the next number and adds ` * N (date, PR #n): <text>` at the end of the changelog;
- raises `ENGINE_VERSION` to N;
- puts N in place of `ENGINE_NEXT:<slug>` in every tracked text file;
- deletes the change file.

It commits that to `main` as `Engine N: <title> (#n)`, a minute or so after the merge. If two PRs merge close
together, one run numbers both, in merge order. A change's text may name another pending change with its placeholder;
both are filled whichever is numbered first. A change name can be used again once the earlier change of that name has
been numbered.

The merge commit itself still builds (it only has the old number), so `main` is never broken in between. The deploy
build doesn't ship it under the old number either: `amplify.yml` runs `finalize` in its own build folder before
`npm run build`, so a site built from the merge commit already carries the new number. (If two changes merge at once
and the build has no git history, it numbers them in name order; the numbering commit's deploy follows a minute later.)

If the push is ever refused (for example if `main` comes to require a PR for every change), run
`npx tsx scripts/engine-version.ts finalize` on an up-to-date `main` by hand and merge the result as a PR. The PR check
accepts a PR that raises `ENGINE_VERSION` by exactly the number of change files it deletes and only adds changelog
entries after the base's.

`npx tsx scripts/engine-version.ts status` prints the number on a checkout and any pending changes.

## Reports, baselines and label diffs

A report made on a PR's branch can't carry the final number, so the scripts record the number the branch builds on
and the pending change:

- `scripts/fullbench-eval.ts --save` writes `{ "engineVersion": 36, "pending": ["ogerpon-copies"], ... }` and prints
  `Engine v36+ogerpon-copies`.
- `scripts/label-diff.ts record` writes `{ "engine": 36, "pending": [...] }`; `diff` prints `Engine 36 -> 36+ogerpon-copies`.
- `scripts/draw-check.ts` adds `pending` next to `engine` and prints the same name. Its random sample is still seeded
  by the number alone, so it doesn't change at merge.

A PR that only moves or splits review code adds no change file, so it has to show that no review moved.
`scripts/review-diff.ts` does that: it records every field of every turn's review on a fixed set of training games
(`scripts/review-diff-games.json`), background checks included, and its `diff` fails on any difference. Record once on
the commit the PR branches from and once on the branch, and put the summary lines in the PR.

On `main` there is nothing pending, and the reports carry the plain number as before. A baseline saved on a branch as
`36+ogerpon-copies` is the same engine as the number that change got at merge; the change's commit on `main` ("Engine
37: ...") and the changelog say which. A baseline doesn't need to be made again after the merge, unless something else
merged first.

Name report folders in the project files by the change, not the number (`engine-ogerpon-copies/`, not
`engine-37-ogerpon/`), since the number isn't known while the work happens. Write the number into a report only after
the merge.

## What stays the same

- A change that can move a label still gets a new number, and only such a change.
- Labels stored in the app keep recording `ENGINE_VERSION`. Builds from a PR branch carry the number of the `main`
  they branched from; only `main` is deployed.
- The changelog stays in the header comment of `policy.ts`, one entry per number.
