// The pure half of accounts: how saved games and labels map to the database rows, and what changed between two
// versions of the library. No Supabase client here, so tests and the browser-only app can use it freely.
import { HUMAN_LABELS, labelKey, normalizeGame, type GameRecord, type LabelRecord, type HumanLabel, type Source } from './library';
import type { Label } from './engine/policy';

// ---------- Rows ----------

/** A timestamp in the browser's own spelling (toISOString), or the text unchanged if it isn't a time. */
const iso = (t: string) => (isNaN(Date.parse(t)) ? t : new Date(t).toISOString());

export interface GameRow {
  user_id: string; id: string; log: string; deck: string; swap: boolean; source: Source; added_at: string;
  player: string; opponent: string; user_deck: string; opp_deck: string; winner: string | null; turns: number;
  played_on: string | null; went_first: boolean | null;
}

export interface LabelRow {
  user_id: string; game_id: string; seq: number; labeler: string; turn: number; label: HumanLabel; confidence: 1 | 2 | 3;
  better_line: string | null; at: string; engine: { label: Label; gap: number; version: number };
}

export function toGameRow(g: GameRecord, userId: string): GameRow {
  return {
    user_id: userId, id: g.id, log: g.log, deck: g.deck ?? '', swap: !!g.swap, source: g.source ?? 'manual',
    // A record imported without a save time gets the time it reaches the account.
    added_at: g.addedAt && !isNaN(Date.parse(g.addedAt)) ? g.addedAt : new Date().toISOString(),
    player: g.user, opponent: g.opponent, user_deck: g.userDeck ?? '', opp_deck: g.oppDeck ?? '', winner: g.winner ?? null,
    turns: g.turns ?? 0, played_on: g.playedOn ?? null, went_first: g.wentFirst ?? null,
  };
}

export function fromGameRow(r: GameRow): GameRecord {
  const g: GameRecord = {
    // The database writes times as "...+00:00"; the browser as "...Z". One spelling, so they compare as text.
    id: r.id, log: r.log, deck: r.deck, swap: r.swap, source: r.source, addedAt: iso(r.added_at),
    user: r.player, opponent: r.opponent, userDeck: r.user_deck, oppDeck: r.opp_deck, turns: r.turns,
  };
  if (r.winner !== null) g.winner = r.winner;
  if (r.played_on !== null) g.playedOn = r.played_on;
  if (r.went_first !== null) g.wentFirst = r.went_first;
  return normalizeGame(g);
}

export function toLabelRow(l: LabelRecord, userId: string): LabelRow {
  return {
    user_id: userId, game_id: l.gameId, seq: l.seq, labeler: l.labeler, turn: l.turn, label: l.label,
    confidence: l.confidence, better_line: l.betterLine ?? null, at: l.at, engine: l.engine,
  };
}

export function fromLabelRow(r: LabelRow): LabelRecord {
  const l: LabelRecord = {
    gameId: r.game_id, seq: r.seq, turn: r.turn, labeler: r.labeler, label: r.label, confidence: r.confidence,
    at: iso(r.at), engine: r.engine,
  };
  if (r.better_line !== null) l.betterLine = r.better_line;
  return l;
}

// ---------- Changes ----------

export interface Changes { games: GameRecord[]; gameDeletes: string[]; labels: LabelRecord[]; labelDeletes: LabelRecord[] }

/** JSON with object keys sorted, so two records with the same fields compare equal whatever order they were built in. */
function canon(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canon).join(',')}]`;
  if (x && typeof x === 'object') {
    const o = x as Record<string, unknown>;
    return `{${Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(x) ?? 'null';
}
const same = (x: unknown, y: unknown) => canon(x) === canon(y);

/**
 * What to send so the account matches `next`: new or changed records, and removed ones. Labels of a removed game
 * aren't listed: the database removes them with the game.
 */
export function changes(prevGames: GameRecord[], nextGames: GameRecord[], prevLabels: LabelRecord[], nextLabels: LabelRecord[]): Changes {
  const pg = new Map(prevGames.map(g => [g.id, g]));
  const ng = new Set(nextGames.map(g => g.id));
  const gameDeletes = prevGames.filter(g => !ng.has(g.id)).map(g => g.id);
  const pl = new Map(prevLabels.map(l => [labelKey(l), l]));
  const nl = new Set(nextLabels.map(labelKey));
  const gone = new Set(gameDeletes);
  return {
    games: nextGames.filter(g => !same(pg.get(g.id), g)),
    gameDeletes,
    labels: nextLabels.filter(l => !same(pl.get(labelKey(l)), l)),
    labelDeletes: prevLabels.filter(l => !nl.has(labelKey(l)) && !gone.has(l.gameId)),
  };
}

export const isEmpty = (c: Changes) => !c.games.length && !c.gameDeletes.length && !c.labels.length && !c.labelDeletes.length;

// ---------- Records fit for the account ----------

const SOURCES: Source[] = ['manual', 'agent-live'];
const isText = (x: unknown): x is string => typeof x === 'string';

/** A game the database will accept: the fields it requires, with defaults for the ones old or imported records lack. */
function fitGame(g: GameRecord): GameRecord | null {
  if (!isText(g.id) || !g.id || !isText(g.log) || !g.log) return null;
  return {
    ...g,
    user: isText(g.user) ? g.user : '', opponent: isText(g.opponent) ? g.opponent : '',
    source: SOURCES.includes(g.source) ? g.source : 'manual',
    turns: Number.isInteger(g.turns) ? g.turns : 0,
    userDeck: isText(g.userDeck) ? g.userDeck : '', oppDeck: isText(g.oppDeck) ? g.oppDeck : '',
  };
}

/** Whether the database will accept a label (it has no sensible defaults: a label missing these is dropped). */
function fitLabel(l: LabelRecord): boolean {
  const e = l.engine as Partial<LabelRecord['engine']> | undefined;
  return isText(l.gameId) && Number.isInteger(l.seq) && Number.isInteger(l.turn) && isText(l.labeler) && !!l.labeler
    && HUMAN_LABELS.includes(l.label) && [1, 2, 3].includes(l.confidence) && isText(l.at) && !isNaN(Date.parse(l.at))
    && !!e && isText(e.label) && typeof e.gap === 'number' && typeof e.version === 'number'
    && (l.betterLine === undefined || isText(l.betterLine));
}

/**
 * Games and labels ready to add to an account: games given the fields the database requires, and labels that are
 * complete and whose game is in `games`. Reports how many of each were left out.
 */
export function fitForAccount(games: GameRecord[], labels: LabelRecord[]): { games: GameRecord[]; labels: LabelRecord[]; dropped: { games: number; labels: number } } {
  const g = games.map(fitGame).filter((x): x is GameRecord => !!x);
  const ids = new Set(g.map(x => x.id));
  const l = labels.filter(x => fitLabel(x) && ids.has(x.gameId));
  return { games: g, labels: l, dropped: { games: games.length - g.length, labels: labels.length - l.length } };
}

// ---------- Saving to the account ----------

export interface AccountLibrary { uid: string; games: GameRecord[]; labels: LabelRecord[] }

/**
 * Keeps an account in step with the page. It remembers what the database is known to hold and what the page shows;
 * each save sends the difference, one save at a time and in order (so a label never arrives before its game). A save
 * that fails leaves the difference in place, to go again with the next change or a retry, instead of being lost.
 */
export function createSaver(
  save: (uid: string, ch: Changes) => Promise<string | null>,
  report: { unsaved: (v: boolean) => void; error: (message: string) => void },
) {
  let synced: AccountLibrary | null = null;
  let desired: AccountLibrary | null = null;
  let queue: Promise<void> = Promise.resolve();
  let pending = false;
  const mark = (v: boolean) => { pending = v; report.unsaved(v); };
  const flush = (): Promise<void> => {
    queue = queue.then(async () => {
      const from = synced; const to = desired;
      if (!from || !to || from.uid !== to.uid) return;
      const ch = changes(from.games, to.games, from.labels, to.labels);
      if (isEmpty(ch)) { mark(false); return; }
      const err = await save(to.uid, ch);
      if (synced !== from) return; // signed out (or reloaded) meanwhile
      if (err) { mark(true); report.error(`${err} Your changes are kept on this page: use Retry to save them.`); return; }
      synced = to;
      if (desired === to) mark(false);
    }).catch(e => {
      // The queue never stays rejected: later saves, and signing out, wait on it.
      mark(true);
      report.error(`Couldn't save to your account: ${e instanceof Error ? e.message : String(e)}. Use Retry to try again.`);
    });
    return queue;
  };
  return {
    /** The account's library as just loaded from the database. */
    loaded(lib: AccountLibrary) { synced = desired = lib; mark(false); },
    /** Signed out: forget the account. */
    reset() { synced = desired = null; mark(false); },
    /** The page's new library: save the difference. */
    set(lib: AccountLibrary) { desired = lib; return flush(); },
    /** Send again whatever didn't reach the database. */
    retry: flush,
    /** Resolves when every save so far has finished. */
    idle: () => queue,
    /** Whether some changes didn't reach the database. */
    get unsaved() { return pending; },
  };
}
