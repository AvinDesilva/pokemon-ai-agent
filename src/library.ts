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
export interface LabelInput {
  label: HumanLabel; confidence: 1 | 2 | 3; betterLine?: string;
  /** Set when a label is changed after the engine's view was shown: the label given before it (the player's call). */
  call?: HumanLabel;
  /** The turn was rated only after the engine's view of it was shown: kept as feedback, never as a blind label. */
  shown?: boolean;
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
  /**
   * What the engine said when the label was made. `call` is only there on a label changed after the engine's view was
   * shown: the label first given, before it. That's the player's call against the engine (agreement.ts callRecord), kept
   * so a change after seeing the answer neither earns nor loses anything. `shown` marks a turn first rated after the
   * engine's view was shown ("Just show me everything"): feedback, not a call. Both ride in this JSON, which the database
   * keeps whole.
   */
  engine: { label: Label; gap: number; version: number; call?: HumanLabel; shown?: true };
}

export interface Store { getItem(key: string): string | null; setItem(key: string, value: string): void }
export const KEYS = { seen: 'tcgr.seen', games: 'tcgr.games', labels: 'tcgr.labels', labeler: 'tcgr.labeler', aiModel: 'tcgr.aiModel' };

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

/**
 * Whether a label was given or changed after the engine's view was shown: the turn was first rated then (engine.shown),
 * or the label differs from the call first made (engine.call). Such a label isn't blind, so the training pool, the gold
 * set, the weight fit and the agreement stats leave it out. A call made before the change still counts in the player's
 * track record (agreement.ts callRecord). An edit that kept the same label is blind.
 */
export const afterVerdict = (l: Pick<LabelRecord, 'label' | 'engine'>) =>
  !!l.engine.shown || (l.engine.call !== undefined && l.engine.call !== l.label);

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

/**
 * The turns whose engine view a labeler saw without rating them first, by seenKey. Kept on the device, so a reload
 * doesn't ask for a "blind" rating of a turn whose answer was already shown.
 */
export type SeenTurns = Record<string, number[]>;
/** Per game, who's who (a swap changes whose turns they are) and labeler (two people can label on one device). */
export const seenKey = (gameId: string, swap: boolean, labeler: string) => `${gameId}-${swap}-${labeler}`;
export function loadSeen(store: Store): SeenTurns {
  try {
    const v: unknown = JSON.parse(store.getItem(KEYS.seen) ?? '{}');
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, number[]] => Array.isArray(e[1]) && e[1].every(Number.isInteger)));
  } catch {
    return {};
  }
}
/** Adds turns to the ones seen and saves them. If the browser refuses, they still hold until the page is reloaded. */
export function addSeen(store: Store, seen: SeenTurns, key: string, seqs: number[]): SeenTurns {
  // Another tab may have saved some since this one read them.
  const saved = loadSeen(store);
  const next = { ...seen, ...saved, [key]: [...new Set([...(seen[key] ?? []), ...(saved[key] ?? []), ...seqs])] };
  try { store.setItem(KEYS.seen, JSON.stringify(next)); } catch { /* storage full or blocked */ }
  return next;
}

export const loadGames = (store: Store) => read<GameRecord>(store, KEYS.games).map(normalizeGame);
export const loadLabels = (store: Store) => read<LabelRecord>(store, KEYS.labels);

/**
 * Labels pasted back from an AI model (any model: Claude, GPT, Gemini, ...) are saved as "ai:<model>", and a person's
 * own labeler name can't start with "ai:". So AI labels are told apart from people's on every device, from the labels
 * alone: labeling under one would show the model's labels as yours, and the engine's view with them.
 */
export const AI_PREFIX = 'ai:';
/** The labeler name for a model's labels: "ai:" and the model's name, lowercase, spaces as dashes. */
export const aiLabeler = (model: string) => `${AI_PREFIX}${model.trim().toLowerCase().replace(/\s+/g, '-')}`;
/** Whether a labeler name holds AI labels. Names starting with "claude" are too: labels saved before "ai:" names. */
export const isAiLabeler = (name: string) => /^(ai:|claude)/i.test(name.trim());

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
 * Limits on what one imported file can bring in. Bundles can come from other players, so sizes are capped: a huge or
 * padded file can't fill the library or slow the fit. labelerChars is also the longest name the labeler box takes.
 */
export const IMPORT_LIMITS = { games: 5000, labels: 50000, logChars: 256_000, labelerChars: 40, betterLineChars: 500 };

const isGame = (g: unknown): g is GameRecord => !!g && typeof g === 'object' && typeof (g as GameRecord).id === 'string' && typeof (g as GameRecord).log === 'string'
  && (g as GameRecord).log.length <= IMPORT_LIMITS.logChars;
/** A label the library can use: every field the app reads is there and in range (a bad confidence would break the weight fit). */
const isLabel = (l: unknown): l is LabelRecord => {
  const x = l as LabelRecord;
  return !!l && typeof l === 'object' && typeof x.gameId === 'string' && Number.isInteger(x.seq) && Number.isInteger(x.turn)
    && HUMAN_LABELS.includes(x.label) && [1, 2, 3].includes(x.confidence) && typeof x.at === 'string' && !isNaN(Date.parse(x.at))
    && typeof x.labeler === 'string' && !!x.labeler.trim() && x.labeler.trim().length <= IMPORT_LIMITS.labelerChars
    && !!x.engine && typeof x.engine === 'object';
};
/** Whether an imported label should replace the library's copy: the newer edit wins, compared as times. */
const newer = (x: LabelRecord, old?: LabelRecord) => !old || Date.parse(x.at) > Date.parse(old.at);

/**
 * How many of a file's labels are under this labeler name and not in the library yet. When there are some, the user
 * says whether they're their own (a backup) or another player's: another player's labels must not join yours, since
 * yours are the reference the weight fit trusts.
 */
export function newLabelsUnder(games: GameRecord[], labels: LabelRecord[], data: unknown, name: string): number {
  // A dry run of the import, so the count follows exactly the labels it would add or replace under that name.
  const r = importBundle(games, labels, data, { mine: name, theirs: false });
  if ('error' in r) return 0;
  const before = new Map(labels.map(x => [labelKey(x), x.at]));
  return r.labels.filter(x => x.labeler === name && before.get(labelKey(x)) !== x.at).length;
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
  let skipped = b.games.length - okGames.length + b.labels.length - okLabels.length;
  // A game's id is the hash of its log. A record whose id isn't (an older save, or a file passing one log off as
  // another game) is filed under its log's own hash, and its labels move with it.
  const rekey = new Map<string, string>();
  const have = new Set(g.map(y => y.id));
  for (const raw of okGames) {
    const id = hashLog(raw.log);
    if (raw.id !== id) rekey.set(raw.id, id);
    if (!have.has(id)) { g = [...g, normalizeGame({ ...raw, id })]; have.add(id); ng++; }
  }
  const suffix = ` (file ${hashLog(JSON.stringify(okLabels.map(labelKey)))})`;
  // Another player's labels under the user's name get a name of their own: the name part is shortened, never the
  // code, so it can't come out equal to the user's name or to another file's.
  const renamedTo = opts.theirs && opts.mine ? `${opts.mine.slice(0, IMPORT_LIMITS.labelerChars - suffix.length)}${suffix}` : undefined;
  const byKey = new Map(labels.map(x => [labelKey(x), x]));
  for (const raw of okLabels) {
    const name = raw.labeler.trim();
    const gameId = rekey.get(raw.gameId) ?? raw.gameId;
    // A label for a game that isn't in the file or the library has nothing to belong to.
    if (!have.has(gameId)) { skipped++; continue; }
    const x: LabelRecord = {
      ...raw, gameId, labeler: renamedTo && name === opts.mine ? renamedTo : name,
      ...(typeof raw.betterLine === 'string' ? { betterLine: raw.betterLine.slice(0, IMPORT_LIMITS.betterLineChars) } : { betterLine: undefined }),
    };
    if (x.betterLine === undefined) delete x.betterLine;
    // Compared as times: the same moment can be spelled "...Z" or "...+00:00".
    if (newer(x, byKey.get(labelKey(x)))) { byKey.set(labelKey(x), x); nl++; }
  }
  return { games: g, labels: [...byKey.values()], added: { games: ng, labels: nl }, skipped, renamedTo };
}
