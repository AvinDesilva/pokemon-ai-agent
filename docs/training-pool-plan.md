# Plan: a shared training pool to refine the engine for everyone

Status: part 1 (the database) is live, merged in PR #19: `supabase/migrations/20261129120100_training_pool.sql`,
checked by `supabase/tests/pool_rls.sql` (`scripts/check-pool-rls.sh`, and CI on changes to `supabase/`). Part 2
(sharing) is live, merged in PR #21: `src/share.ts`, `src/components/Share.tsx`. Part 3 (calibration) is live, merged
in PR #22: `src/calibration.ts`, `src/components/Calibrate.tsx` and `src/components/Admin.tsx`. Part 4 (the checker job)
is merged in PR #23: `src/engine/pool.ts`, `scripts/pool-check.ts`, `.github/workflows/pool-check.yml` and
`supabase/migrations/20261129120200_pool_check.sql`. Part 5 is partly built: the admin queue merged in PR #24; tiers on the admin page, snapshots and the pool fit are
not built yet. It builds on the weight fit merged in PR #18 (`src/engine/tuning.ts`).

Today the fit trusts one person, the owner of the library. To refine the engine that judges every player's games,
games and labels from many players go into a shared, curated pool. The design combines three of the options:

- **A. Player opt-in:** nothing enters the pool unless a player shares that game.
- **C. Automatic checks:** a scheduled job re-runs the engine on every shared game and approves, holds or rejects it.
- **D. Trust tiers:** a labeler's games are approved automatically only once their labels on gold calibration games
  agree with the gold labels.

A manual override (approve or reject any game) stays on the admin page. The fit runs on a frozen snapshot of approved
games and is judged on the gold set. Adopting it stays a hand edit of `W` / `LABEL_GAPS` with a new `ENGINE_VERSION`.

Decisions made (2026-11-28):
- The checks run in a **scheduled GitHub Action**, not in anyone's browser.
- Trust comes from **calibration games**: you label a fixed gold set once, and labelers rate those games blind.
- **AI models' labels may be shared**, tagged by model, and pass the same calibration.

A turn can also be rated after the engine's view of it was shown ("Just show me everything", "Just tell me what you
found"). That label is feedback: it's saved with `engine.shown`, and `afterVerdict` (`library.ts`) keeps it out of
shares, gold copies, the weight fit, the agreement stats and the player's calls. The turns shown unrated are remembered
on the device (`tcgr.seen`), so a reload doesn't ask for a blind rating of them. Another device doesn't know about them.

## The loop
```
player: play → upload → label blind → "Share for training" (consent)
   ↓ anonymised log + labels → pool_games / pool_labels (status: pending)
job (hourly): re-run engine → checks (C) → labeler tier (D) → approved | held | rejected (with reason)
player: calibration games (blind) → calibration_labels → job → tier: calibrating → trusted (or demoted)
admin: queue + overrides, gold set, "Freeze snapshot" → fit on snapshot, judged on gold → proposal
you: review proposal → edit W / LABEL_GAPS, raise ENGINE_VERSION → deploy → everyone's games re-judged
job: re-checks approved games under the new version
```

## 1. Database (one migration)
Every table has row-level security (RLS). The job uses Supabase's secret key, which bypasses RLS, and nothing else does.

| Table | What it holds | Who can do what |
| --- | --- | --- |
| `admins` | `user_id`s of admins | Changed only by SQL in the dashboard. `is_admin()` is a `security definer` function that reads it |
| `pool_games` | `id`, `user_id`, the **anonymised** log (players become PlayerMe / PlayerOpp), deck list, `consent_at` (set by the server), `consent_version`, `log_key`, `status` (`pending` / `held` / `approved` / `rejected`), `reason`, `checked_version`, `checked_at`, `created_at` | Players share their own games only through `share_pool_game` (status forced to `pending`), read their own, and delete their own (that is the withdrawal). Admins read all and set status. Players can never set status |
| `pool_labels` | `pool_game_id`, `seq`, `turn`, `kind` (`person` / `ai`), `model` (for AI), `label`, `confidence`, `better_line`, `at` | Labels arrive only with their game, in the same `share_pool_game` call, and are fixed from then on. Players read their own. Admins read all. To change labels, a player withdraws the game and shares it again |
| `gold_games`, `gold_labels` | The calibration set: anonymised logs, and your gold labels for each turn | Signed-in players can read **gold games** (they label them), but not an admin's note on one or who added it. Only admins can read or write **gold labels**, so the answers can't be copied |
| `calibration_labels` | A player's (or one of their models') blind labels on gold turns | Players insert and read their own, and can't change or delete them. Admins read all. A gold game with answers can't be deleted, only retired (`active = false`) |
| `labeler_tiers` | Per (`user_id`, `model`): `tier` (`calibrating` / `trusted` / `demoted`), `gold_n`, `gold_kappa`, `updated_at` | Written by the job only. Players read their own row. Admins read all |
| `training_snapshots` | `id`, `created_at`, `created_by`, `engine_version`, `fingerprint`, the approved `pool_game_id`s | Admins only. A snapshot stays if its admin's account is removed |

Guards enforced by the database:
- **Sizes:** each log is at most 256 KB, each better line at most 500 characters, each game at most 200 labels.
- **Rate limit:** a trigger refuses more than 50 shared games per account in 24 hours. It counts shares in a log that
  withdrawals don't touch, and shares sent at the same time take turns, so neither withdrawing nor sending in parallel
  gets past it.
- **One call per share:** `share_pool_game` inserts the game and its labels in one transaction, so a game is never
  shared without its labels, and a refused share (a bad label, a duplicate, the daily limit) keeps nothing and uses no
  share. Players can't insert into `pool_games` or `pool_labels` directly.
- **Duplicates:**
  - `log_key` is the SHA-256 of the log with both player names blanked, computed in SQL so a client can't forge it.
    The log is read the way `hashLog` in `library.ts` reads it: line endings normalised, and outer whitespace trimmed
    exactly as JavaScript's `trim` does.
  - `(user_id, log_key)` is unique: an account can't share the same log twice, even with the names swapped.
  - If a game's `log_key` matches a game another account already shared, someone is reusing another player's log, so
    the job holds it for an admin.
  - The two players' own copies of one game do **not** share a key: they differ in hidden information (your draws
    name the card, the opponent's say "drew a card"), so they're two games in the pool, each with its sharer's labels
    on their own turns. Nothing (the job, snapshots, the fit) treats them as one game.
- **Records that outlive an account:** an admin's account can't be removed while they have gold labels (move them to
  another admin first), and a snapshot keeps its game ids when the admin who froze it is removed.
- **Who labeled:** labels in the pool belong to the account that shared them, plus a model name for AI labels. Free-text
  labeler names don't exist in the pool.

## 2. Sharing (A)
- **Where:** "Share for training" on each library game and on the game's summary page. It's available signed in only.
  It calls `share_pool_game` once, with the log, the consent version and the labels.
- **Consent dialog** (its version is recorded with each share, and the server records the time). It explains:
  - what's shared: the log with player names removed, your labels, and any AI models' labels you tick;
  - what it's for: tuning the engine that judges everyone's games;
  - that you can withdraw at any time, and future fits won't use the game;
  - that weights already adopted can't be unlearned.
- **Anonymising before upload:** reuse `anonymiser` from `aiLabels.ts`, parameterised to PlayerMe / PlayerOpp, the
  names the repo's sample logs use. The job checks again: a pool log must contain only those two player names.
- **Before sending,** `prepareShare` (`src/share.ts`) reads the anonymised log again: it must name only PlayerMe and
  PlayerOpp, and give the same turns (the same `seq`s), so every label still points at its turn. Better lines are
  anonymised too, and cut to 500 characters.
- **Status chip:** Pending, Held (with the reason, for example "finish calibration"), Approved, or Rejected (with the
  reason), plus a Withdraw button.
  - A library game is matched to its share by working out its `log_key` in the browser (`logKey`, the database's
    formula), so no extra column is needed. Swapping players doesn't change it.
  - Deleting a game from the library doesn't withdraw it: the delete prompt says so.
- **Privacy page:** `public/privacy.html` gets a section on the pool.

## 3. Calibration (D)
- **The gold set:** about 5 games and 40 or more of your turns. You build it on the admin page (`/admin`) by adding
  games from your own battle logs, anonymised the way a share is (`anonymiseForPool`), and labeling them blind at
  `/admin/gold/<id>`. Your library labels on the game can be copied in, if you made them blind. A game already in the
  set (the same `logKey`) isn't added twice. Notes, Retire and Delete are there too; the database refuses to delete a
  gold game someone has answered.
  - **Only your own games:** every signed-in player can read an active gold game, and consent version 1 told sharers
    that other players can't see their game. A shared game could become gold only under a new consent version that
    says so.
  - **Gold games are never used for training.** The job (part 4) must keep out any pool game whose `log_key` matches
    a gold game's `logKey`, for example a game you also shared.
- **The player's page** (`/calibrate`, one game at `/calibrate/<id>`): it reuses the game screen's blind label mode
  on a gold game (`GameScreen` in `src/components/Game.tsx`), with no Edit and no better line. Saving writes
  `calibration_labels`, not the library. Gold verdicts are never shown, only the number of turns done and the tier.
  The engine's own verdict shows after a turn is answered, as it does on any game.
- **The admin's AI labels:** when a game added to the gold set has AI labels in the admin's library, the add card
  offers to save them as each model's calibration answers (never as gold labels: gold is the human answer key). An
  admin's own answers aren't compared with their own gold labels, but their models' answers are.
- **AI models:** the AI card works on gold games too. The model's reply goes into `calibration_labels` with its model
  name, so each model earns its own tier. An account can calibrate at most 3 model names: answers are final per name,
  so unlimited names would let a player probe the gold answers and read which tiers turn trusted.
- **Tiers:** the job sets them, with thresholds in `src/engine/pool.ts`:
  - `calibrating` until there are 15 comparable gold turns (Unsure doesn't count);
  - then `trusted` at a weighted kappa of 0.5 or more, or `demoted` below 0.3;
  - in between, the player is asked to label more gold turns.
- **Ongoing checks:** after a labeler is trusted, a gold game is suggested now and then (1 in 10 labeling sessions:
  opening one of your games to label, or turning Label on), so drift shows up. If a labeler is demoted, their
  approved games go back to held (part 4).

## 4. The checker job (C)
- **Code:** `src/engine/pool.ts`, pure and unit-tested, decides each game. `scripts/pool-check.ts` reads and writes
  Supabase. `.github/workflows/pool-check.yml` runs it hourly and on demand.
  - It runs under `tsx` (a new dev dependency), because the engine imports `cards.json`.
  - Secrets: `SUPABASE_URL` and `SUPABASE_SECRET_KEY`. The secret key is used only by this job and never ships in the
    site.
- **Each run:**
  1. Recompute tiers from `calibration_labels` against `gold_labels`.
  2. For pending and held games, at most 200 per run, run `analyze` with the current engine, then:
     - **Reject** (with the reason) if:
       - the log doesn't parse, or the players aren't exactly PlayerMe and PlayerOpp;
       - the labels point at turns the game doesn't have (more than 10% of them);
       - the labels are invalid.
     - **Hold** (with the reason) if:
       - the labeler isn't trusted yet;
       - the deck isn't trusted yet (more than 15% of its turns Unrated across the pool);
       - the log check finds unread lines or unknown cards (these may clear when the card data or parser is updated);
       - its log is reused: another account already shared a game with the same `log_key`.
     - **Approve** otherwise.
  3. After an `ENGINE_VERSION` change, re-check approved games too (`checked_version`).
- **Safety:** each run is idempotent. A game's status changes only when the decision changes. Every decision is kept
  with its reason, so the admin page can show why.
- **As built** (decided while building it, 2026-11-29):
  - **A migration** (`20261129120200_pool_check.sql`) adds two things to `pool_games`:
    - `check_deck`, `check_turns`, `check_unrated`: what the last check read. A deck's Unrated share is across the
      whole pool, and reading a game takes up to a second or more, so the job can't re-read every game each hour.
      Only games checked under the current `ENGINE_VERSION` count.
    - `decided_by` (`job` / `admin`), set by a trigger: any change an admin makes through the API makes the game
      theirs (`20261129120300_admin_decides.sql`; at first only a change of status did), and the job leaves it alone.
      Setting it back to `pending` hands it back.
  - **Tiers:** an answer is paired with every admin's gold label on that turn except the labeler's own. An admin who
    labeled gold is trusted for their own labels (`gold_kappa` null: theirs are the answers). Between the two
    thresholds a labeler keeps the tier they had. A labeler who loses trust has their approved games put back on hold
    in the same run, and they're checked again from then on.
  - **Every labeler on a game must be trusted** (the player and each AI model they shared), or the game is held, and
    the reason names each one. A labeler whose labels all point at missing turns doesn't count.
  - **Reused logs:** the first share of a log goes on to the other checks; later shares by other accounts are held.
  - **Gold games** in the pool (the same `log_key` as a gold game, retired ones included) are held, not rejected,
    so a game comes back if it leaves the gold set.
  - **A log that breaks the engine** (it throws) is held, not rejected: that's the engine's fault.
  - **Invalid labels:** none at all, a label or confidence outside the five labels and 1-3, a person label with a
    model (or an AI label without one), or a label whose turn number isn't its move's turn in the log.
  - **Order:** pending games first (oldest first), then approved games from an older engine version, then held
    games (the longest unchecked first), 200 in all.

## 5. Admin page and fitting on the pool
Status: the queue is merged in PR #24 (`src/queue.ts`, `src/components/PoolQueue.tsx`, at `/admin/pool`).
Tiers on the admin page, snapshots and the pool fit are not built yet.

- **Route:** `/admin`. It's shown only when `is_admin()` returns true, and RLS is the real gate.
- **The queue:** filter by status and reason, open a game read-only, approve or reject it with a note, and see every
  account's and model's tier.
- **The gold set:** mark games as gold and label them blind.
- **Freeze snapshot:** records the approved game ids, engine version and fingerprint.
- **Fit on snapshot:** loads the snapshot into the shapes `tuning.ts` already reads.
- **Changes to `tuning.ts`:** a "pool" mode next to the current personal mode.
  - A labeler's weight comes from their tier (their gold kappa), not from agreement with one reference person.
  - Caps: no single account or model holds more than 10% of the fit's weight, and AI models together no more than 25%.
    Both can be changed, and AI models can still be left out with one switch.
  - The validation gate measures agreement on the **gold set**, which the fit never sees, plus the
    leave-one-deck-out check.
  - The proposal records the snapshot id. Adopting one is unchanged: a reviewed hand edit and a new `ENGINE_VERSION`.

## Abuse guards beyond the personal fit (docs/engine-tuning.md)
| Threat | Guard |
| --- | --- |
| A client claiming its game passed the checks | Clients can't set status. Only the job (secret key) and admins can, and the job re-runs the engine itself |
| Copying the calibration answers | Gold labels are admin-only under RLS, and verdicts are never shown to players |
| Many accounts | Each account must pass calibration before its games count, each is capped at 10% of the fit, and a reused log (same `log_key` as another account's game) is held |
| A labeler who passes calibration, then drifts or turns | Gold games keep appearing after calibration, and demotion re-holds the labeler's approved games |
| Flooding the pool | 50 games a day per account, size caps, and at most 200 games checked per run |
| Leaking players' names | Logs are anonymised before upload, and the job rejects any pool log with other player names |
| A poisoned fit being adopted | Snapshots are frozen, the gate uses the gold set, and adoption is a reviewed code change |
| The secret key leaking | Only the job uses it, it's never in the site bundle, and the workflow has minimal permissions |

## Delivery (separate PRs, in order)
1. **Database:** the migration, tables, RLS, triggers, `is_admin()`, and an RLS check script run against
   `supabase start` locally (who can read and write what).
2. **Sharing (A):** consent, share, status chips, withdraw, the anonymiser change, and the privacy page.
3. **Calibration (D):** gold set tools on the admin page, and the player's calibration page. No migration; the
   access checks cover the requests both pages send.
4. **Checker job (C):** `pool.ts` with unit tests, the script, the workflow, a migration for the check counts and
   admin decisions, and setup steps in `docs/hosting-aws.md`.
5. **Admin queue and pool fit:** the queue, overrides, snapshots, and `tuning.ts` pool mode with its gold-set gate.

## Open points
- ~~PR #18 must merge first.~~ Done: it merged before part 1.
- **Supabase Free plan:** about 15 KB per game, so the 500 MB database holds about 30,000 games. That's fine for now.
- **GitHub Actions:** hourly runs are free in a public repo. In a private repo they use included minutes.
- **The gold set's quality caps everything.** At first it's one person's labels (yours). Adding a second trusted
  reviewer to the gold panel would make the gate stronger.
- **TCG Live's terms:** anonymised logs have been shared in the repo already, but check that the terms allow sharing
  logs before opening the pool to the public.
