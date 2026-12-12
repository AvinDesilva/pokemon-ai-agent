// What the battle logs page needs from each saved game's review (its log check, its profile facts and its training-pool
// key), kept in the browser's IndexedDB by game, so a reload doesn't review the whole library again. The review is the
// slow part (about a second a game, longer on a phone); this summary is under a kilobyte.
//
// A summary belongs to one record (log, deck list and Swap) and one engine version. One from an older engine still shows
// while the new engine's review is worked out (useSummaries.ts runs them in a background worker, summaryWorker.ts).
import { tryAnalyze } from './engine/analyze';
import { logHealth, type LogHealth } from './engine/health';
import { ENGINE_VERSION } from './engine/policy';
import cardData from './data/cards.json';
import type { Label } from './engine/policy';
import { hashLog, type GameRecord } from './library';
import { gameFacts, type GameFacts } from './profile';
import { shareKey } from './share';

export interface GameSummary {
  /** The engine version that reviewed the game (an older one still shows while the game is reviewed again). */
  engine: number;
  /** summaryVersion() when it was worked out: the engine, the card data and this summary's own shape. */
  version: string;
  /** recordKey of the game the summary was worked out for. */
  record: string;
  /** Null when the review failed. */
  health: LogHealth | null;
  facts: GameFacts | null;
  /** The game's key in the training pool (share.ts shareKey), or null when it couldn't be worked out. */
  poolKey: string | null;
  /** Set when the key couldn't be worked out because Web Crypto wasn't there (a page not served over https). */
  noCrypto?: boolean;
  /** Each turn's label by half-turn (TurnReview.seq), for Stats; empty when the review failed. */
  labels: [number, Label][];
}

/** Raise when GameSummary, summarise, logHealth, gameFacts or shareKey change what they give for the same game. */
export const SUMMARY_SHAPE = 1;
let cardStamp: string | undefined;
/**
 * What a kept summary must match to be current: the engine version, the card data (a rebuilt cards.json can fix a log
 * check's unknown cards without an engine change) and SUMMARY_SHAPE. The card data's hash is worked out once (~10 ms).
 */
export function summaryVersion(): string {
  cardStamp ??= hashLog(JSON.stringify(cardData));
  return `${ENGINE_VERSION}.${SUMMARY_SHAPE}.${cardStamp}`;
}

/**
 * What a summary is worked out from: a new deck list, Swap or log means a new summary. The deck list is kept whole, so
 * no two lists can share a key; the log is its hash, as the game's id is.
 */
export const recordKey = (g: Pick<GameRecord, 'log' | 'deck' | 'swap'>) => `${g.swap ? 1 : 0}|${hashLog(g.log ?? '')}|${g.deck ?? ''}`;

/** The battle logs page's order: newest played first, then newest saved. */
export const newestFirst = (a: GameRecord, b: GameRecord) =>
  (b.playedOn ?? '').localeCompare(a.playedOn ?? '') || (b.addedAt ?? '').localeCompare(a.addedAt ?? '');

/** Whether a summary can show for this game (from any engine version). */
export const fits = (s: GameSummary | undefined, g: GameRecord): s is GameSummary => !!s && s.record === recordKey(g);

/** Whether a summary is from this engine and card data. One missing its pool key for want of Web Crypto is worked out
 * again once Web Crypto is there. */
export const current = (s: GameSummary) => s.version === summaryVersion() && !(s.noCrypto && !!globalThis.crypto?.subtle);

/** The games whose review still has to run, newest first (the profile starts on the newest games). */
export function toReview(games: GameRecord[], have: ReadonlyMap<string, GameSummary>): GameRecord[] {
  return games.filter(g => { const s = have.get(g.id); return !fits(s, g) || !current(s); }).sort(newestFirst);
}

/** The summary of a game whose review failed. */
export const failedSummary = (g: Pick<GameRecord, 'log' | 'deck' | 'swap'>): GameSummary =>
  ({ engine: ENGINE_VERSION, version: summaryVersion(), record: recordKey(g), health: null, facts: null, poolKey: null, labels: [] });

/** Reviews one game and reads its summary. Never throws: a game that breaks counts as failed, and the next goes on. */
export async function summarise(g: Pick<GameRecord, 'id' | 'log' | 'deck' | 'swap'>): Promise<GameSummary> {
  const failed = failedSummary(g);
  const base = { engine: failed.engine, version: failed.version, record: failed.record };
  try {
    // Not analyzeSaved: its cache would keep every game's whole review in memory, and only the summary is needed.
    const a = tryAnalyze(g.log, g.deck ?? '', !!g.swap);
    if ('error' in a) return failed;
    const safe = <T>(f: () => T): T | null => { try { return f(); } catch { return null; } };
    let poolKey: string | null = null;
    try { poolKey = (await shareKey(a, g.log)) ?? null; } catch { poolKey = null; }
    const noCrypto = !globalThis.crypto?.subtle || undefined;
    return { ...base, health: safe(() => logHealth(a)), facts: safe(() => gameFacts(a)), poolKey, noCrypto, labels: a.reviews.map(r => [r.seq, r.label]) };
  } catch {
    return failed;
  }
}

// IndexedDB: one store, one entry per game id (a game's new summary replaces its old one). Where IndexedDB isn't there
// (node tests, some private windows) nothing is kept and the page reviews the games each visit, as it used to.
const DB = { name: 'tcgr', version: 1, store: 'summaries' };
let opening: Promise<IDBDatabase | null> | undefined;
function db(): Promise<IDBDatabase | null> {
  if (!opening) {
    opening = new Promise(resolve => {
      try {
        if (typeof indexedDB === 'undefined') { resolve(null); return; }
        const req = indexedDB.open(DB.name, DB.version);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(DB.store)) req.result.createObjectStore(DB.store); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  return opening;
}

/** The kept summaries of these games (those that have one). */
export async function loadSummaries(ids: string[]): Promise<Map<string, GameSummary>> {
  const out = new Map<string, GameSummary>();
  const d = ids.length ? await db() : null;
  if (!d) return out;
  return new Promise(resolve => {
    try {
      const tx = d.transaction(DB.store, 'readonly');
      const st = tx.objectStore(DB.store);
      for (const id of ids) {
        const r = st.get(id);
        r.onsuccess = () => { if (r.result) out.set(id, r.result as GameSummary); };
      }
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => resolve(out);
      tx.onabort = () => resolve(out);
    } catch { resolve(out); }
  });
}

/** Drops the kept summaries of games not in this list (deleted games, an account signed out of). */
export async function forgetSummaries(keep: Iterable<string>): Promise<void> {
  const ids = new Set(keep);
  const d = await db();
  if (!d) return;
  try {
    const tx = d.transaction(DB.store, 'readwrite');
    const req = tx.objectStore(DB.store).getAllKeys();
    req.onsuccess = () => { for (const k of req.result) if (!ids.has(String(k))) tx.objectStore(DB.store).delete(k); };
  } catch { /* left for next time */ }
}

/** Keeps these summaries (storage full or no IndexedDB: they're worked out again next visit). */
export async function saveSummaries(rows: [string, GameSummary][]): Promise<void> {
  const d = rows.length ? await db() : null;
  if (!d) return;
  try {
    const tx = d.transaction(DB.store, 'readwrite');
    const st = tx.objectStore(DB.store);
    for (const [id, s] of rows) st.put(s, id);
  } catch { /* not kept */ }
}
