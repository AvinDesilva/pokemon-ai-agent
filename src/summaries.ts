// What the battle logs page needs from each saved game's review (its log check, its profile facts and its training-pool
// key), kept in the browser's IndexedDB by game, so a reload doesn't review the whole library again. The review is the
// slow part (about a second a game, longer on a phone); this summary is under a kilobyte.
//
// A summary belongs to one record (log, deck list and Swap) and one engine version. One from an older engine still shows
// while the new engine's review is worked out (useSummaries.ts runs them in a background worker, summaryWorker.ts).
import { tryAnalyze } from './engine/analyze';
import { logHealth, type LogHealth } from './engine/health';
import { ENGINE_VERSION } from './engine/policy';
import { hashLog, type GameRecord } from './library';
import { gameFacts, type GameFacts } from './profile';
import { shareKey } from './share';

export interface GameSummary {
  /** The engine version that reviewed the game. */
  engine: number;
  /** recordKey of the game the summary was worked out for. */
  record: string;
  /** Null when the review failed. */
  health: LogHealth | null;
  facts: GameFacts | null;
  /** The game's key in the training pool (share.ts shareKey), or null when it can't be worked out here. */
  poolKey: string | null;
}

/** What a summary is worked out from: a new deck list, Swap or log means a new summary. */
export const recordKey = (g: Pick<GameRecord, 'log' | 'deck' | 'swap'>) => `${g.swap ? 1 : 0}|${hashLog(g.deck ?? '')}|${hashLog(g.log)}`;

/** The battle logs page's order: newest played first, then newest saved. */
export const newestFirst = (a: GameRecord, b: GameRecord) =>
  (b.playedOn ?? '').localeCompare(a.playedOn ?? '') || (b.addedAt ?? '').localeCompare(a.addedAt ?? '');

/** Whether a summary can show for this game (from any engine version). */
export const fits = (s: GameSummary | undefined, g: GameRecord): s is GameSummary => !!s && s.record === recordKey(g);

/** The games whose review still has to run under this engine, newest first (the profile starts on the newest games). */
export function toReview(games: GameRecord[], have: ReadonlyMap<string, GameSummary>): GameRecord[] {
  return games.filter(g => { const s = have.get(g.id); return !fits(s, g) || s.engine !== ENGINE_VERSION; }).sort(newestFirst);
}

/** Reviews one game and reads its summary. Runs in the worker, or on the page where there are no workers. */
export async function summarise(g: Pick<GameRecord, 'id' | 'log' | 'deck' | 'swap'>): Promise<GameSummary> {
  const base = { engine: ENGINE_VERSION, record: recordKey(g) };
  // Not analyzeSaved: its cache would keep every game's whole review in memory, and only the summary is needed.
  const a = tryAnalyze(g.log, g.deck ?? '', !!g.swap);
  if ('error' in a) return { ...base, health: null, facts: null, poolKey: null };
  let facts: GameFacts | null = null;
  try { facts = gameFacts(a); } catch { facts = null; }
  let health: LogHealth | null = null;
  try { health = logHealth(a); } catch { health = null; }
  const poolKey = (await shareKey(a, g.log).catch(() => undefined)) ?? null;
  return { ...base, health, facts, poolKey };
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
