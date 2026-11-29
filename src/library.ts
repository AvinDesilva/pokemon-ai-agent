// Game library and human turn labels, kept in browser storage with JSON export/import (no backend).
// Pure functions over a small storage adapter, so they run in node tests too.
import type { Label } from './engine/policy';
import { parseLog, firstPlayer } from './engine/parser';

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
  /** Date the game was played, YYYY-MM-DD in the user's time zone. The log has no date, so the user sets it (default: the day it was saved). */
  playedOn?: string;
  /** Whether the user took the first turn. Read from the log. */
  wentFirst?: boolean;
}

/** What a labeler gives for one turn. */
export interface LabelInput { label: HumanLabel; confidence: 1 | 2 | 3; betterLine?: string }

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
export const KEYS = { games: 'tcgr.games', labels: 'tcgr.labels', labeler: 'tcgr.labeler', imported: 'tcgr.imported' };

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

const pad = (n: number) => String(n).padStart(2, '0');
/** YYYY-MM-DD in local time. */
export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Fills in fields that games saved before they existed lack: who went first (from the log) and the date (from when it was saved). */
export function normalizeGame(g: GameRecord): GameRecord {
  const savedAt = typeof g.addedAt === 'string' && !isNaN(Date.parse(g.addedAt)) ? new Date(g.addedAt) : undefined;
  const playedOn = isDate(g.playedOn) ? g.playedOn : savedAt ? localDate(savedAt) : undefined;
  let wentFirst = g.wentFirst;
  if (typeof wentFirst !== 'boolean') {
    const f = firstPlayer(parseLog(g.log));
    wentFirst = f ? f === g.user : undefined;
  }
  if (playedOn === g.playedOn && wentFirst === g.wentFirst && typeof g.addedAt === 'string'
    && typeof g.deck === 'string' && typeof g.swap === 'boolean') return g;
  // Imported records can carry anything: keep only a real date and a real true/false, and a string addedAt.
  const out = { ...g };
  if (playedOn) out.playedOn = playedOn; else delete out.playedOn;
  if (wentFirst !== undefined) out.wentFirst = wentFirst; else delete out.wentFirst;
  if (typeof out.addedAt !== 'string') out.addedAt = '';
  if (typeof out.deck !== 'string') out.deck = '';
  if (typeof out.swap !== 'boolean') out.swap = false;
  return out;
}

/** The date to save a game with: the one the user picked if it's a date, else the date already stored, else today. */
export const chooseDate = (picked: string | undefined, stored?: string, today = localDate()) =>
  isDate(picked) ? picked : isDate(stored) ? stored : today;

export const firstLabel = (g: Pick<GameRecord, 'wentFirst'>) => (g.wentFirst === undefined ? 'Unknown' : g.wentFirst ? 'You went first' : 'You went second');

export function setPlayedOn(games: GameRecord[], id: string, date: string): GameRecord[] {
  return isDate(date) ? games.map(g => (g.id === id ? { ...g, playedOn: date } : g)) : games;
}

function read<T>(store: Store, key: string): T[] {
  try {
    const v = JSON.parse(store.getItem(key) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export const loadGames = (store: Store) => read<GameRecord>(store, KEYS.games).map(normalizeGame);
export const loadLabels = (store: Store) => read<LabelRecord>(store, KEYS.labels);

/** The default labeler name for labels pasted back from Claude. */
export const CLAUDE_LABELER = 'claude';
/**
 * Labeler names that hold labels pasted in from Claude (always including the default). Picking one as your own name
 * would show those labels as yours, and the engine's view of those turns with them.
 */
export function loadImported(store: Store): string[] {
  let names: unknown = [];
  try { names = JSON.parse(store.getItem(KEYS.imported) ?? '[]'); } catch { /* unreadable: start again */ }
  return [...new Set([CLAUDE_LABELER, ...(Array.isArray(names) ? names.filter((n): n is string => typeof n === 'string') : [])])];
}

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

/** Adds or replaces a game, keeping the original addedAt (and the date played, unless the new record sets one). */
export function upsertGame(games: GameRecord[], g: GameRecord): GameRecord[] {
  const old = games.find(x => x.id === g.id);
  return old
    ? games.map(x => (x.id === g.id ? { ...g, addedAt: old.addedAt, playedOn: g.playedOn ?? old.playedOn } : x))
    : [...games, g];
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
    if (!g.some(y => y.id === x.id)) { g = [...g, normalizeGame(x)]; ng++; }
  }
  const byKey = new Map(l.map(x => [labelKey(x), x]));
  for (const x of b.labels.filter(isLabel)) {
    const old = byKey.get(labelKey(x));
    // Compared as times: the same moment can be spelled "...Z" or "...+00:00".
    if (!old || Date.parse(x.at) > Date.parse(old.at)) { byKey.set(labelKey(x), x); nl++; }
  }
  l = [...byKey.values()];
  return { games: g, labels: l, added: { games: ng, labels: nl } };
}
