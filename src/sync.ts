// The pure half of accounts: how saved games and labels map to the database rows, and what changed between two
// versions of the library. No Supabase client here, so tests and the browser-only app can use it freely.
import { labelKey, normalizeGame, type GameRecord, type LabelRecord, type HumanLabel, type Source } from './library';
import type { Label } from './engine/policy';

// ---------- Rows ----------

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
    id: r.id, log: r.log, deck: r.deck, swap: r.swap, source: r.source, addedAt: r.added_at,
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
    at: r.at, engine: r.engine,
  };
  if (r.better_line !== null) l.betterLine = r.better_line;
  return l;
}

// ---------- Changes ----------

export interface Changes { games: GameRecord[]; gameDeletes: string[]; labels: LabelRecord[]; labelDeletes: LabelRecord[] }

const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);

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
