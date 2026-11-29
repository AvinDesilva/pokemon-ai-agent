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
 * Labels pasted back from Claude are saved under a name starting with "claude" (claude, claude-opus, ...), and a
 * person's own labeler name can't start with it. So Claude's labels are told apart from people's on every device,
 * from the labels alone: labeling as one would show Claude's labels as yours, and the engine's view with them.
 */
export const isClaudeLabeler = (name: string) => /^claude/i.test(name.trim());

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

/**
 * Limits on what one imported file can bring in. Bundles can come from other players, so a file is checked before it
 * joins the library: a game's id must be the hash of its log (so a file can't pass a different log off as a game you
 * have), and sizes are capped so a huge or padded file can't fill the library or slow the fit.
 */
export const IMPORT_LIMITS = { games: 5000, labels: 50000, logChars: 256_000, labelerChars: 40, betterLineChars: 500 };

const isGame = (g: unknown): g is GameRecord => !!g && typeof g === 'object' && typeof (g as GameRecord).id === 'string' && typeof (g as GameRecord).log === 'string'
  && (g as GameRecord).log.length <= IMPORT_LIMITS.logChars && (g as GameRecord).id === hashLog((g as GameRecord).log);
const isLabel = (l: unknown): l is LabelRecord => !!l && typeof l === 'object' && typeof (l as LabelRecord).gameId === 'string'
  && typeof (l as LabelRecord).seq === 'number' && HUMAN_LABELS.includes((l as LabelRecord).label)
  && typeof (l as LabelRecord).labeler === 'string' && !!(l as LabelRecord).labeler.trim() && (l as LabelRecord).labeler.length <= IMPORT_LIMITS.labelerChars;

/**
 * How many of a file's labels are under this labeler name and not in the library yet. When there are some, the user
 * says whether they're their own (a backup) or another player's: another player's labels must not join yours, since
 * yours are the reference the weight fit trusts.
 */
export function newLabelsUnder(labels: LabelRecord[], data: unknown, name: string): number {
  const b = data as Partial<Bundle> | null;
  if (!b || !Array.isArray(b.labels)) return 0;
  const have = new Map(labels.map(x => [labelKey(x), x.at]));
  return b.labels.slice(0, IMPORT_LIMITS.labels).filter(isLabel).filter(x => x.labeler.trim() === name && have.get(labelKey(x)) !== x.at).length;
}

/**
 * Merges an exported bundle into the library: games by id, labels by (game, turn, labeler) with the newer edit winning.
 * theirs: the file's labels under the user's own name (mine) are another player's, so they're kept under
 * "<name> (file <code>)" instead of joining the user's own.
 */
export function importBundle(games: GameRecord[], labels: LabelRecord[], data: unknown, opts: { mine?: string; theirs?: boolean } = {}):
  { games: GameRecord[]; labels: LabelRecord[]; added: { games: number; labels: number }; skipped: number; renamedTo?: string } | { error: string } {
  const b = data as Partial<Bundle> | null;
  if (!b || b.schema !== 1 || !Array.isArray(b.games) || !Array.isArray(b.labels)) return { error: "That file isn't a Battle Review export." };
  let g = games; let ng = 0; let nl = 0;
  const inGames = b.games.slice(0, IMPORT_LIMITS.games);
  const inLabels = b.labels.slice(0, IMPORT_LIMITS.labels);
  const okGames = inGames.filter(isGame);
  const okLabels = inLabels.filter(isLabel);
  const skipped = b.games.length - okGames.length + b.labels.length - okLabels.length;
  const have = new Set(g.map(y => y.id));
  for (const x of okGames) {
    if (!have.has(x.id)) { g = [...g, normalizeGame(x)]; have.add(x.id); ng++; }
  }
  const renamedTo = opts.theirs && opts.mine ? `${opts.mine} (file ${hashLog(JSON.stringify(okLabels.map(labelKey)))})`.slice(0, IMPORT_LIMITS.labelerChars) : undefined;
  const byKey = new Map(labels.map(x => [labelKey(x), x]));
  for (const raw of okLabels) {
    const name = raw.labeler.trim();
    const x: LabelRecord = {
      ...raw, labeler: renamedTo && name === opts.mine ? renamedTo : name,
      ...(typeof raw.betterLine === 'string' ? { betterLine: raw.betterLine.slice(0, IMPORT_LIMITS.betterLineChars) } : { betterLine: undefined }),
    };
    if (x.betterLine === undefined) delete x.betterLine;
    const old = byKey.get(labelKey(x));
    // Compared as times: the same moment can be spelled "...Z" or "...+00:00".
    if (!old || Date.parse(x.at) > Date.parse(old.at)) { byKey.set(labelKey(x), x); nl++; }
  }
  return { games: g, labels: [...byKey.values()], added: { games: ng, labels: nl }, skipped, renamedTo };
}
