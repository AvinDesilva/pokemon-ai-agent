// The training pool's checker job (docs/training-pool-plan.md, part 4). Run hourly by
// .github/workflows/pool-check.yml, or by hand:
//
//   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SECRET_KEY=sb_secret_... npx tsx scripts/pool-check.ts [--dry-run]
//
// Each run:
//   1. sets every labeler's tier from their calibration answers against the gold labels, and puts the approved games
//      of anyone who lost trust back on hold;
//   2. reads up to 200 shared games with the current engine (pending, then approved under an older engine version,
//      then held) and approves, holds or rejects each, with its reason (src/engine/pool.ts decides).
// A game an admin decided by hand is left alone. A game that fails (a write refused, the engine throwing outside its
// own guard) is skipped and counted, so it can't hold up the rest of the queue, and the run then ends as failed so
// GitHub emails you. A game's status is written only when the decision changes, and only if
// nobody changed it since it was read. --dry-run (or DRY_RUN=true) reads everything and writes nothing.
//
// It uses the secret key, which bypasses row-level security: it never ships in the site. The repo is public, so its
// output (the Actions log) names no accounts and no logs: only counts and the first characters of game ids.
import { createClient } from '@supabase/supabase-js';
import { ENGINE_VERSION } from '../src/engine/policy';
import {
  checkPatch, clipReason, computeTiers, countsOf, decideGame, labelerHolds, labelerKey, lostTrust, pickBatch, poolDecks, reusedIds,
  tierChanges, type CheckLabel, type GameReading, type GoldAnswer, type PoolRow, type Tier, type TierAnswer, type TierRecord,
} from '../src/engine/pool';
import type { HumanLabel } from '../src/library';
import { logKey, readPoolGame, type PoolStatus } from '../src/share';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
const dry = process.argv.includes('--dry-run') || process.env.DRY_RUN === 'true';
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SECRET_KEY (the project\'s secret key, sb_secret_...).');
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

type Result<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
const PAGE = 1000; // the API's default most rows per request

/**
 * Every row a query returns, a page at a time, until a page comes back empty: the project's "Max rows" setting may
 * return fewer than PAGE without saying so. The query must have a stable order.
 */
async function all<T>(query: (from: number, to: number) => Result<T>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data?.length) return out;
  }
}

const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const short = (id: string) => id.slice(0, 8);

// ---------- 1. Tiers ----------

const prevTiers: TierRecord[] = (await all<{ user_id: string; model: string; tier: Tier; gold_n: number; gold_kappa: number | null }>(
  (f, t) => db.from('labeler_tiers').select('user_id, model, tier, gold_n, gold_kappa').order('user_id').order('model').range(f, t),
)).map(r => ({ userId: r.user_id, model: r.model, tier: r.tier, goldN: r.gold_n, goldKappa: r.gold_kappa }));

const answers: TierAnswer[] = (await all<{ user_id: string; gold_game_id: string; seq: number; model: string; label: HumanLabel }>(
  (f, t) => db.from('calibration_labels').select('user_id, gold_game_id, seq, model, label')
    .order('user_id').order('gold_game_id').order('seq').order('kind').order('model').range(f, t),
)).map(r => ({ userId: r.user_id, goldGameId: r.gold_game_id, seq: r.seq, model: r.model, label: r.label }));

const gold: GoldAnswer[] = (await all<{ gold_game_id: string; seq: number; labeled_by: string; label: HumanLabel }>(
  (f, t) => db.from('gold_labels').select('gold_game_id, seq, labeled_by, label').order('gold_game_id').order('seq').order('labeled_by').range(f, t),
)).map(r => ({ goldGameId: r.gold_game_id, seq: r.seq, labeledBy: r.labeled_by, label: r.label }));

const tiers = computeTiers(answers, gold, prevTiers);
const changedTiers = tierChanges(prevTiers, tiers);
const lost = lostTrust(prevTiers, tiers);
const tierOf = new Map(tiers.map(t => [labelerKey(t.userId, t.model), t.tier]));
// The new tiers are written after the games of anyone who lost trust are back on hold (below): if this run stops in
// between, the next one still sees the old tiers, finds the same loss of trust, and holds them then.

// ---------- The pool, without logs ----------

const rows: PoolRow[] = (await all<{
  id: string; user_id: string; log_key: string; status: PoolStatus; decided_by: 'job' | 'admin'; checked_version: number | null;
  checked_at: string | null; created_at: string; check_deck: string | null; check_turns: number | null; check_unrated: number | null;
}>((f, t) => db.from('pool_games')
  .select('id, user_id, log_key, status, decided_by, checked_version, checked_at, created_at, check_deck, check_turns, check_unrated')
  .order('id').range(f, t)))
  .map(r => ({
    id: r.id, userId: r.user_id, logKey: r.log_key, status: r.status, decidedBy: r.decided_by, checkedVersion: r.checked_version,
    checkedAt: r.checked_at, createdAt: r.created_at, deck: r.check_deck, turns: r.check_turns, unrated: r.check_unrated,
  }));

/** Every label on these games, by game id. */
async function labelsOf(ids: string[]): Promise<Map<string, CheckLabel[]>> {
  const out = new Map<string, CheckLabel[]>(ids.map(id => [id, []]));
  for (const part of chunks(ids, 50)) {
    const got = await all<CheckLabel & { pool_game_id: string }>((f, t) => db.from('pool_labels')
      .select('pool_game_id, seq, turn, kind, model, label, confidence').in('pool_game_id', part)
      .order('pool_game_id').order('seq').order('kind').order('model').range(f, t));
    for (const l of got) out.get(l.pool_game_id)!.push(l);
  }
  return out;
}

/**
 * Writes a game's update, only if it is still the job's and still has the status it was read with (a player may
 * have withdrawn it, or an admin decided it, since). False when it had changed.
 */
async function write(row: PoolRow, patch: Record<string, unknown>): Promise<boolean> {
  if (dry) return true;
  const { data, error } = await db.from('pool_games').update(patch)
    .eq('id', row.id).eq('decided_by', 'job').eq('status', row.status).select('id');
  if (error) throw new Error(`Writing game ${short(row.id)}: ${error.message}`);
  return !!data?.length;
}

const moves: string[] = [];
let skipped = 0;
const failed = new Set<string>();
/** A game that failed: logged (its id and the error, never its log), and left for the next run. */
function fail(id: string, what: string, e: unknown) {
  failed.add(id);
  console.error(`  ${short(id)}: failed while ${what}: ${e instanceof Error ? e.message : String(e)}`);
}

// ---------- A labeler who lost trust: their approved games go back on hold ----------

const losers = new Set([...lost].map(k => k.split('|')[0]));
const theirs = rows.filter(r => r.status === 'approved' && r.decidedBy === 'job' && losers.has(r.userId));
const reheld = new Set<string>();
if (theirs.length) {
  const labels = await labelsOf(theirs.map(r => r.id));
  for (const r of theirs) {
    const ls = labels.get(r.id) ?? [];
    if (!ls.some(l => lost.has(labelerKey(r.userId, l.kind === 'ai' ? l.model : '')))) continue;
    // Labels on turns the game doesn't have are counted here too: the next check reads the log and puts that right.
    const reason = clipReason(labelerHolds(ls, r.userId, tierOf).join(' '));
    if (await write(r, { status: 'held', reason })) { moves.push(`${short(r.id)}: approved → held (labeler lost trust)`); reheld.add(r.id); } else skipped++;
  }
}

if (!dry && changedTiers.length) {
  const now = new Date().toISOString();
  const { error } = await db.from('labeler_tiers').upsert(changedTiers.map(t => ({
    user_id: t.userId, model: t.model, tier: t.tier, gold_n: t.goldN, gold_kappa: t.goldKappa, updated_at: now,
  })), { onConflict: 'user_id,model' });
  if (error) throw new Error(`Writing tiers: ${error.message}`);
}
const count = (tier: Tier) => tiers.filter(t => t.tier === tier).length;
console.log(`Tiers: ${tiers.length} labelers (${count('trusted')} trusted, ${count('calibrating')} calibrating, ${count('demoted')} demoted); ${changedTiers.length} changed, ${lost.size} lost trust.`);

// ---------- 2. Check a batch of games ----------

const batch = pickBatch(rows.filter(r => !reheld.has(r.id)), ENGINE_VERSION);
const readings = new Map<string, GameReading>();
for (const part of chunks(batch.map(r => r.id), 20)) {
  const { data, error } = await db.from('pool_games').select('id, log, deck').in('id', part);
  if (error) throw new Error(`Reading logs: ${error.message}`);
  for (const g of data ?? []) {
    try { readings.set(g.id, readPoolGame(g.log, g.deck ?? '')); } catch (e) { fail(g.id, 'reading', e); }
  }
}
// The deck counts across the pool include what this run just read.
const fresh = rows.map(r => {
  const reading = readings.get(r.id);
  return reading ? { ...r, ...countsOf(reading), checkedVersion: ENGINE_VERSION } : r;
});
const goldKeys = new Set((await Promise.all((await all<{ id: string; log: string }>(
  (f, t) => db.from('gold_games').select('id, log').order('id').range(f, t),
)).map(g => logKey(g.log)))).filter((k): k is string => !!k));
const decks = poolDecks(fresh, goldKeys);
const reused = reusedIds(rows);
const labels = await labelsOf([...readings.keys()]);

const tally: Record<string, number> = { approved: 0, held: 0, rejected: 0 };
const now = new Date().toISOString();
for (const row of batch) {
  const reading = readings.get(row.id);
  if (!reading) { if (!failed.has(row.id)) skipped++; continue; } // withdrawn since the pool was listed, or failed
  try {
    const d = decideGame({
      reading, labels: labels.get(row.id) ?? [], userId: row.userId, tiers: tierOf, decks,
      reused: reused.has(row.id), gold: goldKeys.has(row.logKey), recheck: row.status === 'approved',
    });
    if (!(await write(row, checkPatch(row, d, reading, ENGINE_VERSION, now)))) { skipped++; continue; }
    tally[d.status]++;
    if (d.status !== row.status) moves.push(`${short(row.id)}: ${row.status} → ${d.status}`);
  } catch (e) { fail(row.id, 'checking', e); }
}

console.log(`Pool: ${rows.length} games. Checked ${batch.length} with engine v${ENGINE_VERSION}: ${tally.approved} approved, ${tally.held} held, ${tally.rejected} rejected.`);
console.log(`${moves.length} status changes${skipped ? `, ${skipped} skipped (withdrawn or changed during the run)` : ''}${dry ? ' (dry run: nothing written)' : ''}.`);
for (const m of moves) console.log(`  ${m}`);
if (failed.size) {
  console.error(`${failed.size} games failed and were left as they were.`);
  process.exitCode = 1;
}
