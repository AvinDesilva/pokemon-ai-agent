// The player profile at the top of the battle logs page: record, decks, matchups, tags and a skill chart, all worked out
// from the games saved in the library. Pure functions, so they run in node tests too.
//
// Two kinds of numbers: the record (wins, going first or second, decks, matchups) comes from the saved game records and
// shows at once; the rest (accuracy, turn ratings, Prize race, the skill chart) needs each game's review, which the
// battle logs page works out one game at a time, so it fills in as the reviews come.
//
// TCG Live's battle logs carry no rank and TCG Live has no public API for one, so the rank is whatever the player sets.
import type { Analysis } from './engine/analyze';
import { accuracyFor, type Label, type Terms } from './engine/policy';
import { instinctGrade, instinctScore, type CallRecord } from './engine/agreement';
import type { GameRecord, Store } from './library';
import { cleanDeck, groupDeck, groupMyDeck, groupName, type DeckGroup } from './meta/archetypes';
import type { SavedDeck } from './decks';

/** The skill chart's axes. Each is read from the review's score terms except consistency (spread of game accuracy). */
export type AxisKey = 'prizes' | 'defence' | 'pressure' | 'setup' | 'consistency' | 'instinct';
export const AXES: { key: Exclude<AxisKey, 'instinct'>; title: string; about: string }[] = [
  { key: 'prizes', title: 'Prize trading', about: 'Taking the Prize cards and the win your turn had on offer.' },
  { key: 'pressure', title: 'Pressure', about: 'Setting up your next attack and putting damage on their board.' },
  { key: 'setup', title: 'Setup', about: 'Evolving, filling the Bench, attaching Energy that does something, attackers ready.' },
  { key: 'defence', title: 'Defence', about: "Limiting what their next attack can take, and the risk after it." },
  { key: 'consistency', title: 'Consistency', about: 'How steady your accuracy is from game to game.' },
];
/**
 * Instinct, the track record's name on the skill chart: how well the player's own rating of a turn matches Rotom's.
 * Not read from reviews but from the player's calls (agreement.ts callRecord), so it joins the chart once there are enough.
 */
export const INSTINCT = { key: 'instinct' as const, title: 'Instinct', about: "How well your own rating of a turn, given before Rotom said, matches Rotom's. From all your calls, not just the games shown." };
/** The review's score terms behind each axis read from turns. */
export const AXIS_TERMS: Record<Exclude<AxisKey, 'consistency' | 'instinct'>, (keyof Terms)[]> = {
  prizes: ['prizes', 'win'],
  pressure: ['followUp', 'pressure'],
  setup: ['readyNext', 'evolution', 'bench', 'energy'],
  defence: ['reply', 'exposure'],
};
type TurnAxis = keyof typeof AXIS_TERMS;
const TURN_AXES = Object.keys(AXIS_TERMS) as TurnAxis[];

export type Rated = Exclude<Label, 'Unrated'>;
export const RATED: Rated[] = ['Best', 'Good', 'Inaccuracy', 'Mistake'];

/** What the profile needs from one game's review: small, so a whole library of them is cheap to keep. */
export interface GameFacts {
  accuracy: number | null;
  labels: Record<Label, number>;
  /** For each axis, the sum of the turns' axis accuracies and how many turns were rated. */
  axes: Record<TurnAxis, { sum: number; n: number }>;
  /** Prize cards the player took and gave up by the end of the game. */
  taken: number;
  given: number;
  /** The most Prize cards the player was ever behind by at a turn's start. */
  worstDeficit: number;
}

/**
 * One game's facts from its review. An axis's accuracy on a turn is the turn accuracy formula on the score the engine's
 * best line gained over the player's line in that axis's terms alone (none when the player's line did as well or better).
 */
export function gameFacts(a: Analysis): GameFacts {
  const labels: Record<Label, number> = { Best: 0, Good: 0, Inaccuracy: 0, Mistake: 0, Unrated: 0 };
  const axes = Object.fromEntries(TURN_AXES.map(k => [k, { sum: 0, n: 0 }])) as GameFacts['axes'];
  for (const r of a.reviews) {
    labels[r.label]++;
    if (r.accuracy === null) continue;
    for (const k of TURN_AXES) {
      const gap = AXIS_TERMS[k].reduce((s, t) => s + (r.engineTerms[t] ?? 0) - (r.actualTerms[t] ?? 0), 0);
      axes[k].sum += accuracyFor(Math.max(0, gap));
      axes[k].n++;
    }
  }
  const left = (p: string, s = a.snaps[a.snaps.length - 1]) => s.sides[p]?.prizesLeft ?? 6;
  // Only at the start of each half-turn (the first snapshot of a new seq), as the field says, not mid-exchange.
  let worstDeficit = 0;
  a.snaps.forEach((s, i) => {
    if (i > 0 && s.seq === a.snaps[i - 1].seq) return;
    worstDeficit = Math.max(worstDeficit, left(a.user, s) - left(a.opponent, s));
  });
  return { accuracy: a.accuracy, labels, axes, taken: 6 - left(a.user), given: 6 - left(a.opponent), worstDeficit };
}

export type Result = 'win' | 'loss' | 'unfinished';
/**
 * A game's result for the player. A record saved without the player's name is judged from the opponent's side instead;
 * with neither name, a finished game's result can't be told, so it counts as unfinished rather than as a loss.
 */
export function resultOf(g: Pick<GameRecord, 'winner' | 'user' | 'opponent'>): Result {
  if (!g.winner) return 'unfinished';
  if (g.user) return g.winner === g.user ? 'win' : 'loss';
  if (g.opponent) return g.winner === g.opponent ? 'loss' : 'win';
  return 'unfinished';
}

/** Newest first, the way the battle logs list them. */
export const newestFirst = (games: GameRecord[]) =>
  [...games].sort((a, b) => (b.playedOn ?? '').localeCompare(a.playedOn ?? '') || (b.addedAt ?? '').localeCompare(a.addedAt ?? ''));

export interface Record3 { wins: number; losses: number; games: number; rate: number | null }
function record(gs: GameRecord[]): Record3 {
  const wins = gs.filter(g => resultOf(g) === 'win').length;
  const losses = gs.filter(g => resultOf(g) === 'loss').length;
  return { wins, losses, games: gs.length, rate: wins + losses ? wins / (wins + losses) : null };
}

export interface DeckRow extends Record3 {
  /** Unique in a table: two rows can share a name (a saved deck named after an archetype). */
  key: string;
  deck: string;
  /** True when the row is one of the player's saved decks. */
  saved?: boolean;
  /** The deck names grouped in this row (ids stripped), most games first: shown when the row is opened. */
  variants: { deck: string; games: number }[];
}

/** Past this many groups, decks off the archetype list with a single game go into one "Other decks" row. */
export const DECK_ROWS = 8;
export const OTHER_DECKS = 'Other decks';

const sortRows = (rows: DeckRow[]) =>
  rows.sort((a, b) => b.games - a.games || (b.rate ?? -1) - (a.rate ?? -1) || a.deck.localeCompare(b.deck));

/** Games grouped by deck archetype (meta/archetypes.ts), so variants of one deck share a row. */
export function byDeck(gs: GameRecord[], key: (g: GameRecord) => string, group: (raw: string, g: GameRecord) => DeckGroup = groupDeck): DeckRow[] {
  const m = new Map<string, { key: string; name: string; listed: boolean; saved?: boolean; mains: string[]; games: GameRecord[]; names: string[] }>();
  for (const g of gs) {
    const raw = key(g) || 'Unknown deck';
    const d = group(raw, g);
    const e = m.get(d.key) ?? { key: d.key, name: d.name, listed: d.listed, saved: d.saved, mains: [], games: [], names: [] };
    e.mains.push(d.name); e.games.push(g); e.names.push(cleanDeck(raw) || 'Unknown deck');
    m.set(d.key, e);
  }
  const variants = (names: string[]) => {
    const c = new Map<string, number>();
    for (const n of names) c.set(n, (c.get(n) ?? 0) + 1);
    return [...c.entries()].map(([deck, games]) => ({ deck, games })).sort((a, b) => b.games - a.games || a.deck.localeCompare(b.deck));
  };
  const groups = [...m.values()];
  const loose = groups.length > DECK_ROWS ? groups.filter(e => !e.listed && e.games.length === 1 && e.name !== 'Unknown deck') : [];
  const rows = groups.filter(e => !loose.includes(e)).map(e => ({
    key: e.key, deck: e.listed ? e.name : groupName(e.mains), ...record(e.games), variants: variants(e.names), ...(e.saved ? { saved: true } : {}),
  }));
  sortRows(rows);
  // "Other decks" goes last, whatever its size: it isn't one deck.
  if (loose.length > 1) {
    const games = loose.flatMap(e => e.games);
    rows.push({ key: 'other', deck: OTHER_DECKS, ...record(games), variants: variants(loose.flatMap(e => e.names)) });
  } else if (loose.length === 1) {
    const e = loose[0];
    rows.push({ key: e.key, deck: groupName(e.mains), ...record(e.games), variants: variants(e.names) });
    sortRows(rows);
  }
  return rows;
}

export interface Tag { text: string; tone: 'deck' | 'hot' | 'cold' | 'plain'; why: string }
export interface Axis { key: AxisKey; title: string; about: string; score: number | null; grade: string }
export interface Point { id: string; result: Result; accuracy: number | null; opp: string; deck: string; playedOn?: string; wentFirst?: boolean }

export interface Profile {
  name: string;
  /** Games in the range, and how many of their reviews have been read so far. */
  games: number;
  read: number;
  /** Of the range's games, those whose review failed (they count in the record but never get review numbers). */
  failed: number;
  record: Record3;
  first: Record3;
  second: Record3;
  accuracy: number | null;
  labels: Record<Rated, number>;
  /** Average Prize cards taken and given up per reviewed game. */
  prizes: { taken: number; given: number } | null;
  decks: DeckRow[];
  matchups: DeckRow[];
  tags: Tag[];
  axes: Axis[];
  /** The range's games oldest first, for the results chart. */
  points: Point[];
}

/**
 * A letter for an axis score, so the chart reads at a glance. Axis scores run higher than turn accuracy (each sees only
 * part of a turn's gap), so the bands sit high: on the repo's sample games most axes land between B and A.
 */
export const gradeFor = (x: number | null) => (x === null ? '–' : x >= 95 ? 'S' : x >= 88 ? 'A' : x >= 80 ? 'B' : x >= 70 ? 'C' : 'D');

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/** Fewest games before a tag or a split (going first or second) says anything. */
export const MIN_GAMES = { tags: 3, split: 4, consistency: 3 };

/** Consistency from the games' accuracies: 100 when every game's is the same; each point of standard deviation costs two. */
function consistencyOf(acc: number[]): number | null {
  const m = mean(acc);
  return m === null || acc.length < MIN_GAMES.consistency ? null
    : Math.max(0, Math.round(100 - 2 * Math.sqrt(acc.reduce((s, x) => s + (x - m) ** 2, 0) / acc.length)));
}

/** Experience per point a game beats the player's own average on a skill chart axis (Instinct's rate: agreement.ts INSTINCT_EXP). */
export const SKILL_EXP = 2;

/** The player's experience, in total and from each skill chart axis; `earlier` is what the device remembers beyond what the games read now give. */
export interface Exp { total: number; axes: Record<AxisKey, number>; earlier: number }

/**
 * The most EXP from games (all axes but Instinct) this device has seen, kept so a re-review, a deleted game or a library
 * still loading never lowers the level. It's per device, like the rank; the reviewer reads it for the level it shows.
 */
export const SKILL_EXP_KEY = 'tcgr.skillExp';
export const loadSkillExp = (store: Store): number => {
  try { const n = Number(store.getItem(SKILL_EXP_KEY)); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; } catch { return 0; }
};
export const saveSkillExp = (store: Store, n: number) => {
  try { if (n > loadSkillExp(store)) store.setItem(SKILL_EXP_KEY, String(Math.floor(n))); } catch { /* storage blocked: kept for this page only */ }
};

/**
 * The player's experience, like a Pokémon's level, earned by getting better on the skill chart rather than by playing a
 * lot. Each reviewed game, oldest first, earns SKILL_EXP for every point by which an axis beats the player's average on
 * it over the games before; Consistency earns when a game makes it rise. Instinct earns per call (agreement.ts callXp), and
 * since every turn rated before Rotom says is a call, it earns most. All games count, whatever range the profile shows.
 * A game or call under the average earns nothing. `floor` is the most game EXP the device has seen (loadSkillExp): the
 * games' share never falls under it, whatever the reviews now read.
 */
export function playerExp(games: GameRecord[], facts: Map<string, GameFacts | null>, calls?: CallRecord, floor = 0): Exp {
  const axes = Object.fromEntries([...AXES.map(a => a.key), INSTINCT.key].map(k => [k, 0])) as Record<AxisKey, number>;
  const sums = Object.fromEntries(TURN_AXES.map(k => [k, { sum: 0, n: 0 }])) as GameFacts['axes'];
  const acc: number[] = [];
  for (const g of newestFirst(games).reverse()) {
    const f = facts.get(g.id);
    if (!f) continue;
    for (const k of TURN_AXES) {
      const { sum, n } = f.axes[k];
      if (!n) continue;
      const before = sums[k];
      if (before.n) axes[k] += SKILL_EXP * Math.max(0, sum / n - before.sum / before.n);
      before.sum += sum; before.n += n;
    }
    if (f.accuracy !== null) {
      const was = consistencyOf(acc);
      acc.push(f.accuracy);
      const now = consistencyOf(acc);
      if (was !== null && now !== null) axes.consistency += SKILL_EXP * Math.max(0, now - was);
    }
  }
  for (const k of TURN_AXES) axes[k] = Math.round(axes[k]);
  axes.instinct = calls?.xp ?? 0;
  const fromGames = Object.values(axes).reduce((s, x) => s + x, 0) - axes.instinct;
  const earlier = Math.max(0, floor - fromGames);
  return { total: fromGames + earlier + axes.instinct, axes, earlier };
}

/**
 * The profile of the newest `last` games (all of them when last is 0). facts holds the reviews read so far, by game id;
 * a game whose review failed or isn't read yet counts in the record but not in the review numbers.
 */
/** `saved`: the player's saved decks; their own games group under these first (meta/archetypes.ts groupMyDeck). */
export function buildProfile(games: GameRecord[], facts: Map<string, GameFacts | null>, last = 0, saved: SavedDeck[] = [], calls?: CallRecord): Profile {
  const range = newestFirst(games).slice(0, last > 0 ? last : undefined);
  const fs = range.flatMap(g => { const f = facts.get(g.id); return f ? [f] : []; });
  const labels = { Best: 0, Good: 0, Inaccuracy: 0, Mistake: 0 };
  for (const f of fs) for (const l of RATED) labels[l] += f.labels[l];
  // Accuracy over every rated turn in the range, so a long game counts for more than a short one.
  const rated = fs.reduce((s, f) => s + RATED.reduce((n, l) => n + f.labels[l], 0), 0);
  const accSum = fs.reduce((s, f) => s + (f.accuracy ?? 0) * RATED.reduce((n, l) => n + f.labels[l], 0), 0);
  const gameAcc = fs.flatMap(f => (f.accuracy === null ? [] : [f.accuracy]));

  const axes: Axis[] = AXES.map(({ key, title, about }) => {
    let score: number | null;
    if (key === 'consistency') {
      score = consistencyOf(gameAcc);
    } else {
      const n = fs.reduce((s, f) => s + f.axes[key].n, 0);
      score = n ? Math.round(fs.reduce((s, f) => s + f.axes[key].sum, 0) / n) : null;
    }
    return { key, title, about, score, grade: gradeFor(score) };
  });
  // Instinct joins the chart once the player has made enough calls.
  const instinct = calls ? instinctScore(calls) : null;
  if (instinct !== null) axes.push({ ...INSTINCT, score: instinct, grade: instinctGrade(instinct) });

  const rec = record(range);
  const first = record(range.filter(g => g.wentFirst === true));
  const second = record(range.filter(g => g.wentFirst === false));
  const decks = byDeck(range, g => g.userDeck, (raw, g) => groupMyDeck(raw, g.deck ?? '', saved));
  const tags: Tag[] = [];
  const top = decks[0];
  if (top && top.deck !== 'Unknown deck' && top.deck !== OTHER_DECKS && top.games >= MIN_GAMES.tags && top.games / range.length >= 0.4) {
    tags.push({ text: `${top.deck} main`, tone: 'deck', why: `${top.games} of your last ${range.length} games.` });
  }
  // The streak runs from the newest finished game back.
  const finished = range.map(resultOf).filter(r => r !== 'unfinished');
  let streak = 0;
  while (streak < finished.length && finished[streak] === finished[0]) streak++;
  if (streak >= 3) {
    tags.push(finished[0] === 'win'
      ? { text: `Hot streak · ${streak}W`, tone: 'hot', why: `${streak} wins in a row.` }
      : { text: `Cold streak · ${streak}L`, tone: 'cold', why: `${streak} losses in a row.` });
  }
  if (first.rate !== null && second.rate !== null && first.wins + first.losses >= MIN_GAMES.split && second.wins + second.losses >= MIN_GAMES.split) {
    const d = first.rate - second.rate;
    if (Math.abs(d) >= 0.15) {
      tags.push(d > 0
        ? { text: 'Likes going first', tone: 'plain', why: `${Math.round(100 * first.rate)}% going first, ${Math.round(100 * second.rate)}% going second.` }
        : { text: 'Likes going second', tone: 'plain', why: `${Math.round(100 * second.rate)}% going second, ${Math.round(100 * first.rate)}% going first.` });
    }
  }
  const accuracy = rated ? Math.round(accSum / rated) : null;
  if (accuracy !== null && fs.length >= MIN_GAMES.tags && accuracy >= 85) tags.push({ text: 'Sharp player', tone: 'plain', why: `${accuracy}% accuracy over ${rated} rated turns.` });
  const comebacks = range.filter(g => resultOf(g) === 'win' && (facts.get(g.id)?.worstDeficit ?? 0) >= 2).length;
  if (comebacks) tags.push({ text: comebacks > 1 ? `Comeback kid · ${comebacks}` : 'Comeback kid', tone: 'plain', why: `Won ${comebacks === 1 ? 'a game' : `${comebacks} games`} from two or more Prize cards behind.` });
  if (fs.length >= MIN_GAMES.tags && labels.Mistake === 0 && rated > 0) tags.push({ text: 'Clean games', tone: 'plain', why: `No turn rated a Mistake in ${fs.length} games.` });

  // The name the games were played under (the most common, when imports differ); games saved without one don't count.
  const named = new Map<string, number>();
  for (const g of range) if (g.user?.trim()) named.set(g.user, (named.get(g.user) ?? 0) + 1);
  const name = [...named.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? '';
  return {
    name,
    games: range.length,
    read: fs.length,
    failed: range.filter(g => facts.get(g.id) === null).length,
    record: rec, first, second,
    accuracy,
    labels,
    prizes: fs.length ? { taken: mean(fs.map(f => f.taken))!, given: mean(fs.map(f => f.given))! } : null,
    decks,
    matchups: byDeck(range, g => g.oppDeck),
    tags,
    axes,
    points: [...range].reverse().map(g => ({
      id: g.id, result: resultOf(g), accuracy: facts.get(g.id)?.accuracy ?? null, opp: cleanDeck(g.oppDeck) || g.opponent, deck: cleanDeck(g.userDeck),
      playedOn: g.playedOn, wentFirst: g.wentFirst,
    })),
  };
}

/** TCG Live's leagues (Beginner, Poké Ball, Great Ball, Ultra Ball, Master Ball League), for the one the player sets by hand (the logs don't hold it). Shown under the label "League". */
export const RANKS = ['Beginner', 'Poké Ball', 'Great Ball', 'Ultra Ball', 'Master Ball'] as const;
export const RANK_KEY = 'tcgr.rank';
export const loadRank = (store: Store): string => {
  try { const r = store.getItem(RANK_KEY) ?? ''; return (RANKS as readonly string[]).includes(r) ? r : ''; } catch { return ''; }
};
export const saveRank = (store: Store, rank: string) => {
  try { store.setItem(RANK_KEY, (RANKS as readonly string[]).includes(rank) ? rank : ''); } catch { /* storage blocked: kept for this page only */ }
};
