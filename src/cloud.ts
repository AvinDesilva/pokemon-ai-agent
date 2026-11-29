// Accounts: sign-in by emailed link (Supabase Auth) and each player's games and labels in Supabase (tables in
// supabase/migrations; row-level security keeps every row private to its owner). Without the two VITE_SUPABASE_*
// settings the app has no sign-in and keeps the browser-only library.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { GameRecord, LabelRecord } from './library';
import { fromGameRow, fromLabelRow, toGameRow, toLabelRow, type Changes, type GameRow, type LabelRow } from './sync';
import { CONSENT_VERSION, type PoolShare, type PoolStatus, type Shareable } from './share';

export { changes, isEmpty } from './sync';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

/** The Supabase client, or null when the app isn't set up for accounts. */
export const cloud: SupabaseClient | null = url && key ? createClient(url, key) : null;

// ---------- Reading and writing ----------

const PAGE = 500;

/** Every row of a table the player can see, a page at a time (the API returns at most 1000 rows per request). */
async function all<T>(c: SupabaseClient, table: string, order: string[], columns = '*'): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    // Ordered down to the row's key, so pages never overlap or skip rows that share a timestamp.
    let q = c.from(table).select(columns);
    for (const col of order) q = q.order(col);
    const { data, error } = await q.range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data as T[]));
    if (!data || data.length < PAGE) return out;
  }
}

/** The signed-in player's games and labels. */
export async function loadAccount(c: SupabaseClient): Promise<{ games: GameRecord[]; labels: LabelRecord[] } | { error: string }> {
  try {
    const [g, l] = await Promise.all([
      all<GameRow>(c, 'games', ['added_at', 'id']),
      all<LabelRow>(c, 'labels', ['at', 'game_id', 'seq', 'labeler']),
    ]);
    return { games: g.map(fromGameRow), labels: l.map(fromLabelRow) };
  } catch (e) {
    return { error: `Couldn't load your games: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Sends changes to the account. Games go first, since a label needs its game. Returns an error message, or null. */
export async function saveChanges(c: SupabaseClient, userId: string, ch: Changes): Promise<string | null> {
  const fail = (what: string, m: string) => `Couldn't save ${what} to your account: ${m}`;
  if (ch.games.length) {
    const { error } = await c.from('games').upsert(ch.games.map(g => toGameRow(g, userId)), { onConflict: 'user_id,id' });
    if (error) return fail('games', error.message);
  }
  if (ch.labels.length) {
    const { error } = await c.from('labels').upsert(ch.labels.map(l => toLabelRow(l, userId)), { onConflict: 'user_id,game_id,seq,labeler' });
    if (error) return fail('labels', error.message);
  }
  for (const l of ch.labelDeletes) {
    const { error } = await c.from('labels').delete().match({ user_id: userId, game_id: l.gameId, seq: l.seq, labeler: l.labeler });
    if (error) return fail('a label change', error.message);
  }
  if (ch.gameDeletes.length) {
    const { error } = await c.from('games').delete().eq('user_id', userId).in('id', ch.gameDeletes);
    if (error) return fail('a deletion', error.message);
  }
  return null;
}

// ---------- The training pool (docs/training-pool-plan.md) ----------

/** What went wrong with a pool request, in words for the player. */
function poolError(e: { code?: string; message: string }, what: string): string {
  if (e.code === '23505') return 'You\'ve already shared this game.';
  // The database's own refusals (the daily limit, the label limit) are written for players.
  if (e.code === 'P0001') return e.message;
  if (e.code === '42501') return 'Sign in to share a game.';
  return `Couldn't ${what}: ${e.message}`;
}

/** Shares a game and its labels, in one request (share_pool_game). Returns the shared game's id, or why it failed. */
export async function sharePoolGame(c: SupabaseClient, s: Shareable): Promise<{ id: string } | { error: string }> {
  const { data, error } = await c.rpc('share_pool_game', { log: s.log, consent_version: CONSENT_VERSION, deck: s.deck, labels: s.labels });
  if (error) return { error: poolError(error, 'share this game') };
  return { id: String(data) };
}

/** The player's own shared games (row-level security returns no one else's), without their logs. */
export async function loadPoolShares(c: SupabaseClient): Promise<PoolShare[] | { error: string }> {
  try {
    const rows = await all<{ id: string; log_key: string; status: PoolStatus; reason: string | null; created_at: string }>(
      c, 'pool_games', ['created_at', 'id'], 'id,log_key,status,reason,created_at');
    return rows.map(r => ({ id: r.id, logKey: r.log_key, status: r.status, reason: r.reason, createdAt: r.created_at }));
  } catch (e) {
    return { error: `Couldn't load your shared games: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Withdraws a shared game (its labels go with it). Returns an error message, or null. */
export async function withdrawPoolGame(c: SupabaseClient, id: string): Promise<string | null> {
  const { error } = await c.from('pool_games').delete().eq('id', id);
  return error ? poolError(error, 'withdraw this game') : null;
}

/** Emails a sign-in link that opens this page signed in. Returns an error message, or null. */
export async function sendSignInLink(c: SupabaseClient, email: string): Promise<string | null> {
  const { error } = await c.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin + window.location.pathname } });
  if (!error) return null;
  // Supabase's own email sender allows only a few sign-in emails an hour across the whole site.
  if (error.status === 429 || /rate limit/i.test(error.message)) {
    return 'Too many sign-in emails have been sent in the last hour, so this one was refused. Try again later, or continue with Google.';
  }
  return error.message;
}

/**
 * Sends the browser to Google to sign in; Google sends it back to this page signed in. Google always shows its account
 * chooser, so a player with several Google accounts picks one each time. Returns an error message, or null.
 */
export async function signInWithGoogle(c: SupabaseClient): Promise<string | null> {
  const { error } = await c.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin + window.location.pathname, queryParams: { prompt: 'select_account' } },
  });
  return error ? error.message : null;
}

/** Which sign-in methods the project has switched on (its public auth settings), so the page only offers those. */
export async function signInMethods(): Promise<{ google: boolean; email: boolean }> {
  if (!url || !key) return { google: false, email: false };
  try {
    const r = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
    const s = (await r.json()) as { external?: Record<string, boolean> };
    return { google: !!s.external?.google, email: s.external?.email !== false };
  } catch {
    return { google: false, email: true };
  }
}
