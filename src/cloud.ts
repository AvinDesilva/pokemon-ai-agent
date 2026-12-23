// Accounts: sign-in by emailed link (Supabase Auth) and each player's games and labels in Supabase (tables in
// supabase/migrations; row-level security keeps every row private to its owner). Without the two VITE_SUPABASE_*
// settings the app has no sign-in and keeps the browser-only library.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { GameRecord, HumanLabel, LabelRecord } from './library';
import { fromGameRow, fromLabelRow, toGameRow, toLabelRow, type Changes, type GameRow, type LabelRow } from './sync';
import { CONSENT_VERSION, type PoolShare, type PoolStatus, type Shareable } from './share';
import type { AdminGoldGame, CalibrationAnswer, GoldGame, GoldLabel, TierRow } from './calibration';
import type { Tier } from './engine/pool';
import type { QueueDetail, QueueGame, QueueLabel } from './queue';
import { byName, type SavedDeck } from './decks';

export { changes, isEmpty } from './sync';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

/** The Supabase client, or null when the app isn't set up for accounts. */
export const cloud: SupabaseClient | null = url && key ? createClient(url, key) : null;

// ---------- Reading and writing ----------

const PAGE = 500;

/**
 * Every row of a table the player can see, a page at a time (the API returns at most 1000 rows per request), or only
 * the rows whose `eq[0]` column is `eq[1]`.
 */
async function all<T>(c: SupabaseClient, table: string, order: string[], columns = '*', eq?: [string, string]): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    // Ordered down to the row's key, so pages never overlap or skip rows that share a timestamp.
    let q = c.from(table).select(columns);
    if (eq) q = q.eq(eq[0], eq[1]);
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

// ---------- Saved deck lists (decks.ts) ----------

type DeckRow = { name: string; list: string; updated_at: string };

/** The signed-in player's saved decks, sorted by name. */
export async function loadDecks(c: SupabaseClient): Promise<SavedDeck[] | { error: string }> {
  try {
    const rows = await all<DeckRow>(c, 'decks', ['name'], 'name,list,updated_at');
    return rows.map(r => ({ name: r.name, list: r.list, updatedAt: r.updated_at })).sort(byName);
  } catch (e) {
    return { error: `Couldn't load your saved decks: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Saves a deck, replacing the player's deck of the same name. Returns an error message, or null. */
export async function saveDeck(c: SupabaseClient, userId: string, d: SavedDeck): Promise<string | null> {
  const { error } = await c.from('decks').upsert({ user_id: userId, name: d.name, list: d.list, updated_at: d.updatedAt }, { onConflict: 'user_id,name' });
  if (!error) return null;
  // The database's own refusal (the deck limit) is written for players.
  return error.code === 'P0001' ? error.message : `Couldn't save the deck to your account: ${error.message}`;
}

/** Deletes one of the player's saved decks. Returns an error message, or null. */
export async function deleteDeck(c: SupabaseClient, userId: string, name: string): Promise<string | null> {
  const { error } = await c.from('decks').delete().match({ user_id: userId, name });
  return error ? `Couldn't delete the deck: ${error.message}` : null;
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

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- The hand-check (/handcheck) ----------

/** A turn of the hand-check as the database keeps it. */
export type HandcheckTurnRow = { id: string; set_name: string; n: number; game: string; seq: number; arch: string; log: string; active: boolean };
/** A player's answer on one turn as the database keeps it. */
export type HandcheckAnswerRow = { user_id: string; turn_id: string; blind: string; agree: string | null; note: string; engine: string; engine_version: number; ts: number; updated_at: string };
export type HandcheckReviewerRow = { user_id: string; name: string; level: string };

/** The active turns of every set (an admin also reads retired ones), with the player's own answers and name. */
export async function loadHandcheck(c: SupabaseClient, userId: string): Promise<{ turns: HandcheckTurnRow[]; answers: HandcheckAnswerRow[]; me?: HandcheckReviewerRow } | { error: string }> {
  try {
    const [turns, answers, me] = await Promise.all([
      all<HandcheckTurnRow>(c, 'handcheck_turns', ['set_name', 'n'], 'id,set_name,n,game,seq,arch,log,active'),
      all<HandcheckAnswerRow>(c, 'handcheck_answers', ['turn_id'], '*', ['user_id', userId]),
      all<HandcheckReviewerRow>(c, 'handcheck_reviewers', ['user_id'], 'user_id,name,level', ['user_id', userId]),
    ]);
    return { turns, answers, me: me[0] };
  } catch (e) {
    return { error: `Couldn't load the hand-check: ${errText(e)}` };
  }
}

/** Saves the player's answer on a turn. The blind rating can't change once saved (the database refuses it). */
export async function saveHandcheckAnswer(c: SupabaseClient, userId: string, r: Omit<HandcheckAnswerRow, 'user_id' | 'updated_at'>): Promise<void> {
  const { error } = await c.from('handcheck_answers').upsert({ ...r, user_id: userId }, { onConflict: 'user_id,turn_id' });
  if (error) throw new Error(error.message);
}

export async function saveHandcheckReviewer(c: SupabaseClient, userId: string, name: string, level: string): Promise<void> {
  const { error } = await c.from('handcheck_reviewers').upsert({ user_id: userId, name, level, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) throw new Error(error.message);
}

/** Adds a set's turns (admins only). A turn already in the set (same game and turn) keeps its row and answers. Returns an error message, or null. */
export async function addHandcheckTurns(c: SupabaseClient, rows: Omit<HandcheckTurnRow, 'id' | 'active'>[]): Promise<string | null> {
  const { error } = await c.from('handcheck_turns').upsert(rows, { onConflict: 'set_name,game,seq', ignoreDuplicates: true });
  return error ? error.message : null;
}

/** Retires a turn or brings it back (admins only). */
export async function setHandcheckTurnActive(c: SupabaseClient, id: string, active: boolean): Promise<string | null> {
  const { error } = await c.from('handcheck_turns').update({ active }).eq('id', id);
  return error ? error.message : null;
}

/** Everyone's answers and names, for scoring them (admins only: row-level security returns only your own otherwise). */
export async function loadHandcheckAll(c: SupabaseClient): Promise<{ answers: HandcheckAnswerRow[]; reviewers: HandcheckReviewerRow[] } | { error: string }> {
  try {
    const [answers, reviewers] = await Promise.all([
      all<HandcheckAnswerRow>(c, 'handcheck_answers', ['user_id', 'turn_id']),
      all<HandcheckReviewerRow>(c, 'handcheck_reviewers', ['user_id'], 'user_id,name,level'),
    ]);
    return { answers, reviewers };
  } catch (e) {
    return { error: `Couldn't load the answers: ${errText(e)}` };
  }
}

// ---------- Calibration (docs/training-pool-plan.md, part 3) ----------

/** Whether the signed-in player is one of the site's admins. Only decides what's shown: row-level security is the gate. */
export async function isAdmin(c: SupabaseClient): Promise<boolean> {
  const { data, error } = await c.rpc('is_admin');
  return !error && data === true;
}

type GoldRow = { id: string; log: string; deck: string; active: boolean; created_at: string };
const fromGoldRow = (r: GoldRow): GoldGame => ({ id: r.id, log: r.log, deck: r.deck, active: r.active, createdAt: r.created_at });

/**
 * What the calibration page needs: the active gold games (the columns players may read), the player's answers, and
 * their tiers (without agreement numbers). Both are asked for by user id: row-level security lets an admin read
 * everyone's, and an admin calibrates too.
 */
export async function loadCalibration(c: SupabaseClient, userId: string): Promise<{ games: GoldGame[]; answers: CalibrationAnswer[]; tiers: TierRow[] } | { error: string }> {
  try {
    const [g, l, t] = await Promise.all([
      all<GoldRow>(c, 'gold_games', ['created_at', 'id'], 'id,log,deck,active,created_at'),
      all<{ gold_game_id: string; seq: number; turn: number; kind: 'person' | 'ai'; model: string; label: HumanLabel; confidence: 1 | 2 | 3; at: string }>(
        c, 'calibration_labels', ['at', 'gold_game_id', 'seq', 'kind', 'model'], 'gold_game_id,seq,turn,kind,model,label,confidence,at', ['user_id', userId]),
      all<{ model: string; tier: Tier; updated_at: string }>(c, 'labeler_tiers', ['model'], 'model,tier,updated_at', ['user_id', userId]),
    ]);
    return {
      // An admin also reads retired games; calibration uses active ones only.
      games: g.filter(r => r.active).map(fromGoldRow),
      answers: l.map(r => ({ goldGameId: r.gold_game_id, seq: r.seq, turn: r.turn, kind: r.kind, model: r.model, label: r.label, confidence: r.confidence, at: r.at })),
      tiers: t.map(r => ({ model: r.model, tier: r.tier, updatedAt: r.updated_at })),
    };
  } catch (e) {
    return { error: `Couldn't load calibration: ${errText(e)}` };
  }
}

/** Saves blind answers on gold turns. They're final: the database refuses a second answer for a turn. */
export async function addCalibrationAnswers(c: SupabaseClient, userId: string, rows: CalibrationAnswer[], who: 'player' | 'admin' = 'player'): Promise<string | null> {
  if (!rows.length) return null;
  const { error } = await c.from('calibration_labels').insert(rows.map(r => ({
    user_id: userId, gold_game_id: r.goldGameId, seq: r.seq, turn: r.turn, kind: r.kind, model: r.model, label: r.label, confidence: r.confidence, at: r.at,
  })));
  if (!error) return null;
  if (who === 'admin') {
    // Saving an AI model's labels from the admin's library, as the gold game goes in.
    if (error.code === '23505') return 'that model already has answers on some of these turns, and answers are final';
    if (error.code === 'P0001') return error.message;
    if (error.code === '42501') return 'the gold game is retired, so it takes no answers';
    return error.message;
  }
  if (error.code === '23505') return 'One of these turns already has an answer, and answers are final. Reload the page to see your saved answers.';
  // The database's own refusal (the model limit) is written for players; a retired gold game fails the insert policy.
  if (error.code === 'P0001') return error.message;
  if (error.code === '42501') return 'This gold game has been retired, so it takes no more answers.';
  return `Couldn't save your answer: ${error.message}`;
}

/** The gold set as an admin sees it: every gold game with its note, and the admin's own gold labels. */
export async function loadGoldSet(c: SupabaseClient, userId: string): Promise<{ games: AdminGoldGame[]; labels: GoldLabel[] } | { error: string }> {
  try {
    const { data, error } = await c.rpc('admin_gold_games');
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as (GoldRow & { note: string | null; added_by: string | null })[];
    const labels: GoldLabel[] = [];
    for (let from = 0; ; from += PAGE) {
      const r = await c.from('gold_labels').select('gold_game_id,seq,turn,label,confidence,at').eq('labeled_by', userId)
        .order('gold_game_id').order('seq').range(from, from + PAGE - 1);
      if (r.error) throw new Error(r.error.message);
      labels.push(...(r.data as { gold_game_id: string; seq: number; turn: number; label: HumanLabel; confidence: 1 | 2 | 3; at: string }[])
        .map(x => ({ goldGameId: x.gold_game_id, seq: x.seq, turn: x.turn, label: x.label, confidence: x.confidence, at: x.at })));
      if (!r.data || r.data.length < PAGE) break;
    }
    return { games: rows.map(r => ({ ...fromGoldRow(r), note: r.note, addedBy: r.added_by })), labels };
  } catch (e) {
    return { error: `Couldn't load the gold set: ${errText(e)}` };
  }
}

/**
 * Adds a gold game (already anonymised), with any gold labels copied from the admin's library. The id is made here,
 * so nothing has to be read back: players' column grants leave out the note, and a returned row would ask for it.
 * Once the game is in, its id comes back even if its labels then fail (with that error), so the page lists it.
 */
export async function addGoldGame(c: SupabaseClient, userId: string, g: { log: string; deck: string; note: string }, labels: Omit<GoldLabel, 'goldGameId'>[]): Promise<{ id: string; error?: string } | { error: string }> {
  const id = crypto.randomUUID();
  const { error } = await c.from('gold_games').insert({ id, log: g.log, deck: g.deck, note: g.note.trim() || null });
  if (error) return { error: `Couldn't add the gold game: ${error.message}` };
  if (labels.length) {
    const err = await saveGoldLabels(c, userId, labels.map(l => ({ ...l, goldGameId: id })));
    if (err) return { id, error: `The game was added, but its labels weren't: ${err}. Label it from the list, or delete it and add it again.` };
  }
  return { id };
}

/** Saves the admin's gold labels, replacing their earlier label on the same turn. */
export async function saveGoldLabels(c: SupabaseClient, userId: string, labels: GoldLabel[]): Promise<string | null> {
  const { error } = await c.from('gold_labels').upsert(labels.map(l => ({
    gold_game_id: l.goldGameId, seq: l.seq, turn: l.turn, label: l.label, confidence: l.confidence, labeled_by: userId, at: l.at,
  })), { onConflict: 'gold_game_id,seq,labeled_by' });
  return error ? `Couldn't save the gold label: ${error.message}` : null;
}

/** Changes a gold game's note, or retires it (active false) or brings it back. */
export async function updateGoldGame(c: SupabaseClient, id: string, change: { note?: string | null; active?: boolean }): Promise<string | null> {
  const { error } = await c.from('gold_games').update(change).eq('id', id);
  return error ? `Couldn't change the gold game: ${error.message}` : null;
}

/** Deletes a gold game and its gold labels. The database refuses once anyone has answered it: retire it instead. */
export async function deleteGoldGame(c: SupabaseClient, id: string): Promise<string | null> {
  const { error } = await c.from('gold_games').delete().eq('id', id);
  if (!error) return null;
  if (error.code === '23503') return 'Players have answered this gold game, so it can\'t be deleted (their answers would go with it). Retire it instead.';
  return `Couldn't delete the gold game: ${error.message}`;
}

// ---------- The admins' queue (docs/training-pool-plan.md, part 5) ----------

type QueueRow = {
  id: string; user_id: string; status: PoolStatus; reason: string | null; decided_by: 'job' | 'admin'; checked_version: number | null;
  checked_at: string | null; created_at: string; check_deck: string | null; check_turns: number | null; check_unrated: number | null;
};

/** Every shared game, without its log or labels. Row-level security returns them all to an admin only. */
export async function loadPoolQueue(c: SupabaseClient): Promise<QueueGame[] | { error: string }> {
  try {
    const rows = await all<QueueRow>(c, 'pool_games', ['created_at', 'id'],
      'id,user_id,status,reason,decided_by,checked_version,checked_at,created_at,check_deck,check_turns,check_unrated');
    return rows.map(r => ({
      id: r.id, userId: r.user_id, status: r.status, reason: r.reason, decidedBy: r.decided_by, checkedVersion: r.checked_version,
      checkedAt: r.checked_at, createdAt: r.created_at, deck: r.check_deck, turns: r.check_turns, unrated: r.check_unrated,
    }));
  } catch (e) {
    return { error: `Couldn't load the shared games: ${errText(e)}` };
  }
}

/** One shared game's anonymised log, deck list and labels. */
export async function loadPoolGame(c: SupabaseClient, id: string): Promise<QueueDetail | { error: string } | null> {
  try {
    const { data, error } = await c.from('pool_games').select('log,deck').eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    const rows = await all<{ seq: number; turn: number; kind: 'person' | 'ai'; model: string; label: QueueLabel['label']; confidence: 1 | 2 | 3; better_line: string | null; at: string }>(
      c, 'pool_labels', ['seq', 'kind', 'model'], 'seq,turn,kind,model,label,confidence,better_line,at', ['pool_game_id', id]);
    return {
      log: data.log as string, deck: (data.deck as string) ?? '',
      labels: rows.map(r => ({ seq: r.seq, turn: r.turn, kind: r.kind, model: r.model, label: r.label, confidence: r.confidence, betterLine: r.better_line, at: r.at })),
    };
  } catch (e) {
    return { error: `Couldn't load this shared game: ${errText(e)}` };
  }
}

/**
 * Sets a shared game's status and the reason its sharer sees. The database then marks it as the admin's decision, which
 * the checker job leaves alone; 'pending' (reason cleared) hands it back to the job. Only if the game still has the
 * status the admin was looking at, so a decision the job made meanwhile isn't overwritten unseen.
 */
export async function setPoolStatus(c: SupabaseClient, id: string, from: PoolStatus, to: PoolStatus, reason: string | null): Promise<string | null> {
  const { data, error } = await c.from('pool_games').update({ status: to, reason: to === 'pending' ? null : reason?.trim() || null })
    .eq('id', id).eq('status', from).select('id');
  if (error) return `Couldn't change the game: ${error.message}`;
  if (!data?.length) return 'This game changed (or was withdrawn) since the page loaded. Reload to see it as it is now.';
  return null;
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
