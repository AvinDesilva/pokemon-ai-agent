// The training pool's rules (docs/training-pool-plan.md): when a labeler is trusted (part 3), and what the checker job
// decides about each shared game (part 4). The calibration page shows the tier rules to players. Everything here is
// pure: scripts/pool-check.ts reads the pool, passes it in, and writes back what comes out.
import { ordinalAgreement } from './agreement';
import { TRUST_MAX_UNRATED } from './health';
import { archetypeKey, type HumanLabel } from '../library';
import type { PoolStatus } from '../share';

/** When a labeler's gold agreement sets their tier. */
export const TIERS = {
  /** Gold turns needed before a tier is set. A turn doesn't count when either side said Unsure. */
  minTurns: 15,
  /** Weighted kappa against the gold labels at or above which a labeler is trusted... */
  trusted: 0.5,
  /** ...and below which they're demoted. In between, they're asked to label more gold turns. */
  demoted: 0.3,
} as const;

/** AI model names one account can calibrate (the database enforces this too). */
export const MAX_CALIBRATION_MODELS = 3;

/** How often a trusted labeler is offered a gold game when they start labeling one of their own: 1 in 10. */
export const RECHECK_ODDS = 0.1;

/** The gold set the plan aims for before calibration opens: about this many games and of the admin's turns. */
export const GOLD_TARGET = { games: 5, turns: 40 } as const;

export type Tier = 'calibrating' | 'trusted' | 'demoted';

/** The checker job's limits. */
export const CHECK = {
  /** Games read per run: each takes up to a few seconds, and a flood of shares mustn't make a run endless. */
  batch: 200,
  /** A game is rejected when more than this share of its labels point at turns it doesn't have. */
  maxMissing: 0.1,
  /** The reason column takes 2000 bytes: reasons are cut to this many characters. */
  reasonChars: 600,
  /** A deck's name is kept to this many characters (check_deck takes 500 bytes), in readings and rows alike. */
  deckChars: 120,
} as const;

// ---------- Tiers ----------

/** A blind answer on a gold turn: the player's own (model '') or one of their AI models'. */
export interface TierAnswer { userId: string; goldGameId: string; seq: number; model: string; label: HumanLabel }
/** One admin's gold label. */
export interface GoldAnswer { goldGameId: string; seq: number; labeledBy: string; label: HumanLabel }
/** A labeler's tier as labeler_tiers keeps it. */
export interface TierRecord { userId: string; model: string; tier: Tier; goldN: number; goldKappa: number | null }

/** One labeler: an account's own labels (model '') or one of its AI models. */
export const labelerKey = (userId: string, model: string) => `${userId}|${model}`;

/**
 * A labeler's tier from their gold agreement. Below 15 comparable turns they're calibrating. Between the two
 * thresholds (or when kappa is undefined, as when every label is the same) they keep the tier they had, so a labeler
 * isn't flipped in and out by one answer.
 */
export function nextTier(prev: Tier | undefined, n: number, kappa: number | null): Tier {
  if (n < TIERS.minTurns) return 'calibrating';
  if (kappa !== null && kappa >= TIERS.trusted) return 'trusted';
  if (kappa !== null && kappa < TIERS.demoted) return 'demoted';
  return prev ?? 'calibrating';
}

/**
 * Every labeler's tier, from their answers against the gold labels. An answer is paired with each admin's gold label
 * on that turn, but an admin's own answers never with their own gold labels (calibrating against themselves). Their AI
 * models' answers are, so an admin's models earn tiers from the admin's gold set. An admin who labeled gold
 * turns is trusted for their own labels: theirs are the answers (goldKappa null, goldN their rated gold turns). A
 * labeler in `prev` with nothing left to count goes back to calibrating.
 */
export function computeTiers(answers: TierAnswer[], gold: GoldAnswer[], prev: TierRecord[]): TierRecord[] {
  const goldOn = new Map<string, GoldAnswer[]>();
  for (const g of gold) {
    const k = `${g.goldGameId}#${g.seq}`;
    goldOn.set(k, [...(goldOn.get(k) ?? []), g]);
  }
  const before = new Map(prev.map(t => [labelerKey(t.userId, t.model), t]));
  const groups = new Map<string, TierAnswer[]>();
  for (const x of answers) {
    const k = labelerKey(x.userId, x.model);
    groups.set(k, [...(groups.get(k) ?? []), x]);
  }
  const out = new Map<string, TierRecord>();
  for (const [k, xs] of groups) {
    const { userId, model } = xs[0];
    const pairs: { a: string; b: string }[] = [];
    const turns = new Set<string>();
    for (const x of xs) {
      for (const g of goldOn.get(`${x.goldGameId}#${x.seq}`) ?? []) {
        // An admin's own answers aren't compared with their own gold labels; their AI models' answers are.
        if (g.labeledBy === userId && model === '') continue;
        pairs.push({ a: x.label, b: g.label });
        if (x.label !== 'Unsure' && g.label !== 'Unsure') turns.add(`${x.goldGameId}#${x.seq}`);
      }
    }
    const { kappa } = ordinalAgreement(pairs);
    const goldKappa = kappa === null ? null : Math.round(kappa * 1000) / 1000;
    out.set(k, { userId, model, tier: nextTier(before.get(k)?.tier, turns.size, goldKappa), goldN: turns.size, goldKappa });
  }
  for (const admin of new Set(gold.map(g => g.labeledBy))) {
    const rated = new Set(gold.filter(g => g.labeledBy === admin && g.label !== 'Unsure').map(g => `${g.goldGameId}#${g.seq}`));
    out.set(labelerKey(admin, ''), { userId: admin, model: '', tier: 'trusted', goldN: rated.size, goldKappa: null });
  }
  for (const [k, t] of before) if (!out.has(k)) out.set(k, { ...t, tier: 'calibrating', goldN: 0, goldKappa: null });
  return [...out.values()];
}

/** The tiers that differ from what labeler_tiers holds: the rows to write. */
export function tierChanges(prev: TierRecord[], next: TierRecord[]): TierRecord[] {
  const before = new Map(prev.map(t => [labelerKey(t.userId, t.model), t]));
  // labeler_tiers keeps kappa as a real (4 bytes), so compare it loosely.
  const same = (p: TierRecord, q: TierRecord) => p.tier === q.tier && p.goldN === q.goldN &&
    (p.goldKappa === null ? q.goldKappa === null : q.goldKappa !== null && Math.abs(p.goldKappa - q.goldKappa) < 1e-4);
  return next.filter(t => { const p = before.get(labelerKey(t.userId, t.model)); return !p || !same(p, t); });
}

/** Labelers who were trusted and no longer are: their approved games go back to held. */
export function lostTrust(prev: TierRecord[], next: TierRecord[]): Set<string> {
  const now = new Map(next.map(t => [labelerKey(t.userId, t.model), t.tier]));
  return new Set(prev.filter(t => t.tier === 'trusted' && now.get(labelerKey(t.userId, t.model)) !== 'trusted')
    .map(t => labelerKey(t.userId, t.model)));
}

// ---------- Games ----------

/**
 * What the engine read in a pool game (share.ts readPoolGame): PlayerMe's deck, their turns (seq → turn number), how
 * many it couldn't rate, the log lines it couldn't read and the cards it doesn't know. Or why it couldn't read the
 * game: the log's fault, or the engine's (it threw).
 */
export type GameReading =
  | { error: string; engineFault: boolean }
  | { deck: string; turns: Map<number, number>; unrated: number; unread: number; unknownCards: string[] };

/** A label on a shared game, as pool_labels keeps it. */
export interface CheckLabel { seq: number; turn: number; kind: string; model: string; label: string; confidence: number }

/** Turns and Unrated turns of one deck, across the pool. */
export interface DeckCount { turns: number; unrated: number }

/** A deck is trusted when no more than 15% of its turns across the pool are Unrated (health.ts, as for one library). */
export const deckTrusted = (c: DeckCount | undefined) => !!c && c.turns > 0 && c.unrated / c.turns <= TRUST_MAX_UNRATED;

/** Everything decideGame looks at for one game. */
export interface GameCheck {
  reading: GameReading;
  labels: CheckLabel[];
  /** The account that shared it. */
  userId: string;
  /** Each labeler's tier, by labelerKey; none when they haven't calibrated. */
  tiers: Map<string, Tier>;
  /** Every deck's counts across the pool (poolDecks), this game's included. */
  decks: Map<string, DeckCount>;
  /** Another account shared the same log first. */
  reused: boolean;
  /** The log is one of the gold games. */
  gold: boolean;
  /**
   * It was approved under an older engine version and is being checked again. Its labels were made with that engine,
   * so if they no longer fit the game's turns, the new engine reads the log differently: that holds the game for an
   * admin rather than rejecting it.
   */
  recheck?: boolean;
}

export interface Decision { status: Exclude<PoolStatus, 'pending'>; reason: string | null }

const HUMAN = new Set<string>(['Best', 'Good', 'Inaccuracy', 'Mistake', 'Unsure']);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const clipReason = (s: string) => (s.length > CHECK.reasonChars ? `${s.slice(0, CHECK.reasonChars - 1)}…` : s);

/** Why a game's labelers keep it held: each labeler on it who isn't trusted, in words the player sees. */
export function labelerHolds(labels: Pick<CheckLabel, 'kind' | 'model'>[], userId: string, tiers: Map<string, Tier>): string[] {
  const models = [...new Set(labels.map(l => (l.kind === 'ai' ? l.model : '')))].sort();
  return models.flatMap(model => {
    const tier = tiers.get(labelerKey(userId, model));
    if (tier === 'trusted') return [];
    return [tier === 'demoted'
      ? `${model ? `${model}'s labels aren't` : "Your labels aren't"} trusted for now, after ${model ? 'its' : 'your'} calibration games.`
      : `Waiting for ${model ? `${model}'s labels` : 'your labels'} to finish calibration.`];
  });
}

/**
 * What the job decides about one shared game. Rejected (for good) when the log can't be read as a pool game, or its
 * labels don't fit it. Held (checked again each run) for anything that may clear by itself or needs an admin.
 * Approved otherwise. The reason says every cause, for the player's chip and the admin page.
 */
export function decideGame(g: GameCheck): Decision {
  const r = g.reading;
  const reject = (reason: string): Decision => ({ status: 'rejected', reason: clipReason(reason) });
  const misfit = (reason: string): Decision => (g.recheck
    ? { status: 'held', reason: clipReason(`${reason} This engine version reads the game differently from the one it was approved under, so an admin will look at it.`) }
    : reject(reason));
  if ('error' in r) {
    return r.engineFault
      ? { status: 'held', reason: "The engine failed while reading this game. It's checked again when the engine is fixed." }
      // Only the first sentence: the rest of the paste screen's message is how to copy a log.
      : reject(r.error.replace(/(?<=\.) .*$/s, ''));
  }

  if (!g.labels.length) return reject('It has no labels.');
  const bad = g.labels.find(l => !HUMAN.has(l.label) || ![1, 2, 3].includes(l.confidence) || (l.kind !== 'person' && l.kind !== 'ai')
    || (l.kind === 'person') !== (l.model === ''));
  if (bad) return reject(`Its label on turn ${bad.turn} isn't a valid label.`);
  const missing = g.labels.filter(l => !r.turns.has(l.seq));
  if (missing.length / g.labels.length > CHECK.maxMissing) {
    return misfit(`${missing.length} of its ${plural(g.labels.length, 'label')} point at turns the game doesn't have.`);
  }
  const moved = g.labels.find(l => r.turns.has(l.seq) && r.turns.get(l.seq) !== l.turn);
  if (moved) return misfit(`A label says turn ${moved.turn}, but that move is on turn ${r.turns.get(moved.seq)} of the log.`);

  const holds: string[] = [];
  if (g.gold) holds.push("It's one of the calibration games, which are never used for training.");
  if (g.reused) holds.push('Another account shared the same log first, so an admin will look at it.');
  const onTurns = g.labels.filter(l => r.turns.has(l.seq));
  holds.push(...labelerHolds(onTurns, g.userId, g.tiers));
  const deck = g.decks.get(archetypeKey(r.deck));
  if (!deckTrusted(deck)) {
    const pct = deck?.turns ? Math.round((100 * deck.unrated) / deck.turns) : 100;
    holds.push(`The engine can't rate enough turns of ${r.deck || 'this deck'} yet (${pct}% Unrated across the pool; it needs ${Math.round(100 * TRUST_MAX_UNRATED)}% or less).`);
  }
  if (r.unread || r.unknownCards.length) {
    const parts = [
      ...(r.unread ? [`${plural(r.unread, 'line')} of the log it couldn't read`] : []),
      ...(r.unknownCards.length ? [`cards it doesn't know yet (${r.unknownCards.slice(0, 5).join(', ')}${r.unknownCards.length > 5 ? ', …' : ''})`] : []),
    ];
    holds.push(`The engine found ${parts.join(' and ')}. It's checked again when the parser or card data is updated.`);
  }
  return holds.length ? { status: 'held', reason: clipReason(holds.join(' ')) } : { status: 'approved', reason: null };
}

// ---------- A run ----------

/** A shared game without its log or labels, as the job lists the whole pool. */
export interface PoolRow {
  id: string; userId: string; logKey: string; status: PoolStatus; decidedBy: 'job' | 'admin';
  checkedVersion: number | null; checkedAt: string | null; createdAt: string;
  /** What the last check read (check_deck, check_turns, check_unrated), for the engine version in checkedVersion. */
  deck: string | null; turns: number | null; unrated: number | null;
}

const oldest = (x: string | null, y: string | null) => (x ?? '').localeCompare(y ?? '');

/**
 * The games to read this run, at most `limit`, never one an admin decided: pending games first (oldest shared first),
 * then approved games checked under an older engine version, then held games (the longest unchecked first).
 */
export function pickBatch(rows: PoolRow[], version: number, limit: number = CHECK.batch): PoolRow[] {
  const job = rows.filter(r => r.decidedBy === 'job');
  const by = (f: (r: PoolRow) => boolean, key: (r: PoolRow) => string | null) =>
    job.filter(f).sort((p, q) => oldest(key(p), key(q)) || p.id.localeCompare(q.id));
  return [
    ...by(r => r.status === 'pending', r => r.createdAt),
    ...by(r => r.status === 'approved' && r.checkedVersion !== version, r => r.checkedAt),
    ...by(r => r.status === 'held', r => r.checkedAt),
  ].slice(0, limit);
}

/**
 * Games whose log another account shared first (the same log_key, any status): someone may be reusing another
 * player's log. The first share of a log doesn't count, and neither do later ones by the same account (the database
 * refuses those anyway).
 */
export function reusedIds(rows: PoolRow[]): Set<string> {
  const first = new Map<string, PoolRow>();
  for (const r of [...rows].sort((p, q) => p.createdAt.localeCompare(q.createdAt) || p.id.localeCompare(q.id))) {
    if (r.logKey && !first.has(r.logKey)) first.set(r.logKey, r);
  }
  return new Set(rows.filter(r => r.logKey && first.get(r.logKey)!.userId !== r.userId).map(r => r.id));
}

/**
 * Every deck's turns and Unrated turns across the pool, from each game's last check. Each log counts once (its first
 * share), so sharing one log from many accounts can't weigh a deck, and rejected and gold games don't count. Right
 * after an engine version change most games still have the older engine's counts: those stand in until each game is
 * read again, so a deck isn't judged on the few games one run reads.
 */
export function poolDecks(rows: PoolRow[], goldKeys: ReadonlySet<string> = new Set()): Map<string, DeckCount> {
  const out = new Map<string, DeckCount>();
  const seen = new Set<string>();
  for (const r of [...rows].sort((p, q) => p.createdAt.localeCompare(q.createdAt) || p.id.localeCompare(q.id))) {
    if (r.logKey) { if (seen.has(r.logKey)) continue; seen.add(r.logKey); }
    if (r.status === 'rejected' || goldKeys.has(r.logKey) || r.deck === null || r.turns === null || r.unrated === null) continue;
    const k = archetypeKey(r.deck);
    const c = out.get(k) ?? { turns: 0, unrated: 0 };
    out.set(k, { turns: c.turns + r.turns, unrated: c.unrated + r.unrated });
  }
  return out;
}

/** The row's check counts as of this reading: none when the game couldn't be read. */
export const countsOf = (r: GameReading): Pick<PoolRow, 'deck' | 'turns' | 'unrated'> =>
  'error' in r ? { deck: null, turns: null, unrated: null } : { deck: r.deck, turns: r.turns.size, unrated: r.unrated };

/** The update for one checked game: its check fields always, its status and reason only when the decision changed. */
export function checkPatch(row: PoolRow, d: Decision, r: GameReading, version: number, now: string) {
  const c = countsOf(r);
  return {
    ...(row.status !== d.status ? { status: d.status } : {}),
    reason: d.reason,
    checked_version: version, checked_at: now,
    check_deck: c.deck, check_turns: c.turns, check_unrated: c.unrated,
  };
}
