// Game library and human turn labels, kept in browser storage with JSON export/import (no backend).
// Pure functions over a small storage adapter, so they run in node tests too.
import type { Label } from './engine/policy';

export type HumanLabel = 'Best' | 'Good' | 'Inaccuracy' | 'Mistake' | 'Unsure';
export const HUMAN_LABELS: HumanLabel[] = ['Best', 'Good', 'Inaccuracy', 'Mistake', 'Unsure'];
export type Source = 'manual' | 'agent-live';
export const SOURCE_LABEL: Record<Source, string> = { manual: 'Played by me', 'agent-live': 'Desktop agent' };

export interface GameRecord {
  id: string;            // hash of the log text
  log: string;
  deck: string;
  swap: boolean;
  source: Source;
  addedAt: string;       // ISO time
  user: string;
  opponent: string;
  userDeck: string;      // archetype key (names sorted)
  oppDeck: string;
  winner?: string;
  turns: number;         // the user's turns in the game
}

export interface LabelRecord {
  gameId: string;
  seq: number;           // TurnReview.seq: stable for a given log
  turn: number;          // the user's own turn number, for display
  labeler: string;
  label: HumanLabel;
  confidence: 1 | 2 | 3;
  betterLine?: string;
  at: string;            // ISO time of the last edit
  /** What the engine said when the label was made. */
  engine: { label: Label; gap: number; version: number };
}

export interface Store { getItem(key: string): string | null; setItem(key: string, value: string): void }
export const KEYS = { games: 'tcgr.games', labels: 'tcgr.labels', labeler: 'tcgr.labeler' };

/** FNV-1a (32-bit) of the log with line endings and outer whitespace normalised. */
export function hashLog(log: string): string {
  const s = log.replace(/\r\n?/g, '\n').trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** "B / A" and "A / B" are the same deck. */
export const archetypeKey = (name: string) => name.split(' / ').map(s => s.trim()).filter(Boolean).sort().join(' / ');

export const labelKey = (l: Pick<LabelRecord, 'gameId' | 'seq' | 'labeler'>) => `${l.gameId}#${l.seq}#${l.labeler}`;

function read<T>(store: Store, key: string): T[] {
  try {
    const v = JSON.parse(store.getItem(key) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export const loadGames = (store: Store) => read<GameRecord>(store, KEYS.games);
export const loadLabels = (store: Store) => read<LabelRecord>(store, KEYS.labels);

/** Saves both lists; returns an error message if the browser refused (storage full or blocked). */
export function saveAll(store: Store, games: GameRecord[], labels: LabelRecord[]): string | null {
  try {
    store.setItem(KEYS.games, JSON.stringify(games));
    store.setItem(KEYS.labels, JSON.stringify(labels));
    return null;
  } catch {
    return 'Browser storage is full or blocked: export your labels to a file, then delete some games.';
  }
}

/** Approximate bytes used by the library (UTF-16 in localStorage). */
export const storageBytes = (games: GameRecord[], labels: LabelRecord[]) => 2 * (JSON.stringify(games).length + JSON.stringify(labels).length);
export const STORAGE_WARN_BYTES = 4 * 1024 * 1024;

/** Adds or replaces a game, keeping the original addedAt. */
export function upsertGame(games: GameRecord[], g: GameRecord): GameRecord[] {
  const old = games.find(x => x.id === g.id);
  return old ? games.map(x => (x.id === g.id ? { ...g, addedAt: old.addedAt } : x)) : [...games, g];
}

export function upsertLabel(labels: LabelRecord[], l: LabelRecord): LabelRecord[] {
  const key = labelKey(l);
  return [...labels.filter(x => labelKey(x) !== key), l];
}

export function removeGame(games: GameRecord[], labels: LabelRecord[], id: string) {
  return { games: games.filter(g => g.id !== id), labels: labels.filter(l => l.gameId !== id) };
}

export interface Bundle { schema: 1; exportedAt: string; games: GameRecord[]; labels: LabelRecord[] }

export const exportBundle = (games: GameRecord[], labels: LabelRecord[], now = new Date().toISOString()): Bundle =>
  ({ schema: 1, exportedAt: now, games, labels });

const isGame = (g: unknown): g is GameRecord => !!g && typeof g === 'object' && typeof (g as GameRecord).id === 'string' && typeof (g as GameRecord).log === 'string';
const isLabel = (l: unknown): l is LabelRecord => !!l && typeof l === 'object' && typeof (l as LabelRecord).gameId === 'string'
  && typeof (l as LabelRecord).seq === 'number' && HUMAN_LABELS.includes((l as LabelRecord).label);

/** Merges an exported bundle into the library: games by id, labels by (game, turn, labeler) with the newer edit winning. */
export function importBundle(games: GameRecord[], labels: LabelRecord[], data: unknown):
  { games: GameRecord[]; labels: LabelRecord[]; added: { games: number; labels: number } } | { error: string } {
  const b = data as Partial<Bundle> | null;
  if (!b || b.schema !== 1 || !Array.isArray(b.games) || !Array.isArray(b.labels)) return { error: "That file isn't a Battle Review export." };
  let g = games; let l = labels; let ng = 0; let nl = 0;
  for (const x of b.games.filter(isGame)) {
    if (!g.some(y => y.id === x.id)) { g = [...g, x]; ng++; }
  }
  const byKey = new Map(l.map(x => [labelKey(x), x]));
  for (const x of b.labels.filter(isLabel)) {
    const old = byKey.get(labelKey(x));
    if (!old || x.at > old.at) { byKey.set(labelKey(x), x); nl++; }
  }
  l = [...byKey.values()];
  return { games: g, labels: l, added: { games: ng, labels: nl } };
}
