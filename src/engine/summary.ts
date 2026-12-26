// Per-game summary: who was likely to win over the game, how lucky the user got, and the turns that mattered most.
// The win estimate is a hand-set logistic. winfit.ts fits its weights to saved games' results and checks the fit on later
// games; the result is a proposal adopted here by hand, as with tuning.ts. Luck covers only what a log shows (the
// opponent's draws are hidden).
import type { LogEvent } from './parser';
import type { Analysis } from './analyze';
import type { Side, Snapshot } from './game';
import { allMons, isSupporter } from './game';
import { canPay, pokemon, trainer, withCardIds } from './cards';
import { parseDecklist, type DeckEntry } from './prizes';
import type { TurnReview } from './policy';
import { turnDraw } from './parser';

// ---------- Win estimate ----------

/**
 * Weights of the win estimate (log-odds per unit of each feature in winFeatures). intercept, wentFirst and phase were
 * added in Phase B (docs/engine-evaluation-roadmap.md) at 0, so today's estimate is unchanged until a fit is adopted.
 */
export const WIN_WEIGHTS = { intercept: 0, prizeLead: 0.55, activeReady: 0.35, energyLead: 0.05, nextToAct: 0.1, wentFirst: 0, phase: 0 };
export type WinKey = keyof typeof WIN_WEIGHTS;
export const WIN_KEYS = Object.keys(WIN_WEIGHTS) as WinKey[];

export interface WinPoint {
  /** Snapshot index this point reads (a.snaps[i]). */
  snap: number;
  /** Half-turn that just ended (0 = after setup). */
  seq: number;
  /** Whose turn just ended, if any. */
  player?: string;
  /** That player's own turn number. */
  turn?: number;
  /** Chance the user wins, 0-1. */
  p: number;
  userPrizes: number;
  oppPrizes: number;
}

const energyIn = (s: Side) => allMons(s).reduce((n, m) => n + m.energy.length, 0);
/** The Active Pokemon can pay for one of its attacks now (or has Energy, when the card data lacks it). */
function activeReady(s: Side): boolean {
  const a = s.active;
  if (!a) return false;
  const card = pokemon(a.name);
  if (!card) return a.energy.length > 0;
  return card.at.some(x => canPay(x.c, a.energy));
}

/**
 * The win estimate's inputs from this board, from the user's side: `next` is about to take a turn, `first` took the
 * game's first turn (unknown: 0). Null when the game is over or a side is missing. Only this board is read, so a point
 * never uses a later part of the log.
 */
export function winFeatures(snap: Snapshot, user: string, opp: string, next?: string, first?: string): Record<WinKey, number> | null {
  if (snap.winner) return null;
  const u = snap.sides[user]; const o = snap.sides[opp];
  if (!u || !o) return null;
  const prizeLead = o.prizesLeft - u.prizesLeft;
  return {
    intercept: 1,
    prizeLead,
    activeReady: +activeReady(u) - +activeReady(o),
    energyLead: Math.max(-8, Math.min(8, energyIn(u) - energyIn(o))),
    nextToAct: next ? (next === user ? 1 : -1) : 0,
    wentFirst: first ? (first === user ? 1 : -1) : 0,
    // A Prize lead counts for more the closer the game is to its end: lead / the fewest Prize cards either side has left.
    phase: prizeLead / Math.max(1, Math.min(u.prizesLeft, o.prizesLeft)),
  };
}

/** The win estimate's log-odds for some features under some weights. */
export const winLogit = (f: Record<WinKey, number>, w: Record<WinKey, number> = WIN_WEIGHTS) =>
  WIN_KEYS.reduce((a, k) => a + w[k] * f[k], 0);

/** Chance the user wins from this board, with `next` about to take a turn and `first` having gone first. */
export function winChance(snap: Snapshot, user: string, opp: string, next?: string, first?: string): number {
  if (snap.winner) return snap.winner === user ? 1 : 0;
  const f = winFeatures(snap, user, opp, next, first);
  return f ? 1 / (1 + Math.exp(-winLogit(f))) : 0.5;
}

/** A board the win curve reads: the snapshot index, the half-turn that just ended, and who moves next. */
interface CurveBoard { snap: number; seq: number; next?: string; player?: string; turn?: number }

/** One board after setup, one at the end of each half-turn (after Pokemon Checkup), the last being the final result. */
function curveBoards(a: Analysis): { first?: string; boards: CurveBoard[] } {
  const heads = a.parsed.events.filter(e => e.kind === 'turn');
  if (!heads.length) return { boards: [] };
  const boards: CurveBoard[] = [{ snap: heads[0].idx, seq: 0, next: heads[0].player }]; // snaps[i] is the board before event i
  heads.forEach((h, i) => {
    const nextH = heads[i + 1];
    boards.push({ snap: nextH ? nextH.idx : a.snaps.length - 1, seq: h.seq, next: nextH?.player, player: h.player, turn: h.count });
  });
  return { first: a.firstPlayer ?? heads[0].player, boards };
}

/** One point after setup, one at the end of each half-turn (after Pokemon Checkup), and the final result. */
export function winCurve(a: Analysis): WinPoint[] {
  return withCardIds(a.parsed.cardIds, () => {
    const { first, boards } = curveBoards(a);
    return boards.map(({ snap, seq, next, player, turn }) => {
      const s = a.snaps[snap];
      return {
        snap, seq, player, turn, p: winChance(s, a.user, a.opponent, next, first),
        userPrizes: s.sides[a.user]?.prizesLeft ?? 6, oppPrizes: s.sides[a.opponent]?.prizesLeft ?? 6,
      };
    });
  });
}

/** The win estimate's inputs at every board of the curve where the game isn't over yet (what winfit.ts fits). */
export function winCurveFeatures(a: Analysis, opts: { sureOnly?: boolean } = {}): { seq: number; f: Record<WinKey, number> }[] {
  return withCardIds(a.parsed.cardIds, () => {
    const { first, boards } = curveBoards(a);
    return boards.flatMap(({ snap, seq, next }) => {
      // For fitting: a board the log leaves uncertain (Snapshot.unsure) isn't trained on.
      if (opts.sureOnly && a.snaps[snap]?.unsure?.length) return [];
      // Nor a board a TCG Live bug changed against the card rules (Snapshot.liveBug).
      if (opts.sureOnly && a.snaps[snap]?.liveBug?.length) return [];
      const f = winFeatures(a.snaps[snap], a.user, a.opponent, next, first);
      return f ? [{ seq, f }] : [];
    });
  });
}

// ---------- Luck ----------

export interface LuckPart {
  key: 'coins' | 'mulligans' | 'supporters';
  title: string;
  detail: string;
  /** Standard scores: positive = luckier than expected for the user. Absent when the odds can't be worked out. */
  z?: number;
}

export interface Luck {
  /** 0-100: the user's luck as a percentile, 50 = as expected. Null when nothing measurable happened. */
  score: number | null;
  parts: LuckPart[];
  /** What the score leaves out, so it isn't read as more than it is. */
  caveats: string[];
}

// Seen in real logs: "PlayerMe flipped 3 coins, and 2 landed on heads." Other flip lines aren't counted (and are reported).
const FLIPS = /^(.+?) flipped (\d+) coins?, and (\d+) landed on heads\.?$/i;

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

/** Standard normal CDF (Abramowitz-Stegun 7.1.26 on erf). */
function phi(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return 0.5 * (1 + Math.sign(z) * y);
}

const round1 = (x: number) => Math.round(x * 10) / 10;

export function luck(a: Analysis, deckText = ''): Luck {
  return withCardIds(a.parsed.cardIds, () => {
    const evs = a.parsed.events;
    const parts: LuckPart[] = [];
    const caveats = ["Your opponent's draws are hidden in the log, so their luck with cards isn't counted."];

    // Coin flips: your heads above the expected half.
    const flips = { [a.user]: { n: 0, h: 0 }, [a.opponent]: { n: 0, h: 0 } };
    let unreadFlips = 0;
    for (const e of evs) {
      if (!/\bflipped\b/i.test(e.raw)) continue;
      const m = e.raw.match(FLIPS);
      if (m && flips[m[1]]) { flips[m[1]].n += +m[2]; flips[m[1]].h += +m[3]; } else unreadFlips++;
    }
    const fu = flips[a.user];
    if (fu.n > 0) {
      parts.push({ key: 'coins', title: 'Coin flips', detail: `${fu.h} heads in ${fu.n} flips (expected ${round1(fu.n / 2)}).`, z: (fu.h - fu.n / 2) / Math.sqrt(fu.n / 4) });
      caveats.push('Heads is counted as the good result of every flip.');
    }
    if (unreadFlips) caveats.push(`${unreadFlips} coin-flip line${unreadFlips > 1 ? 's' : ''} had a wording not seen before and weren't counted.`);

    const deck: DeckEntry[] = deckText.trim() ? parseDecklist(deckText) : [];
    const size = deck.reduce((n, d) => n + d.count, 0);
    const count = (f: (d: DeckEntry) => boolean) => deck.filter(f).reduce((n, d) => n + d.count, 0);
    const haveDeck = size >= 40; // a partial paste can't give odds

    // Mulligans: yours against the deck list's odds; theirs only reported (their list is unknown).
    const mull = (p: string) => evs.filter(e => e.kind === 'mulligan' && e.player === p).length;
    const mu = mull(a.user); const mo = mull(a.opponent);
    const theirs = mo ? ` Your opponent took ${mo}, which gave you ${mo} extra card${mo > 1 ? 's' : ''} (not scored: their deck list is unknown).` : '';
    // Pokemon the card data doesn't have can't be counted as Basic or not, so the odds would be wrong: skip them.
    const unknownMons = deck.filter(d => d.kind === 'pokemon' && !pokemon(d.name)).map(d => d.name);
    const basics = count(d => d.kind === 'pokemon' && pokemon(d.name)?.st === 0);
    const pNone = haveDeck ? choose(size - basics, 7) / choose(size, 7) : 1;
    if (haveDeck && !unknownMons.length && pNone < 1) {
      const p = pNone;
      const mean = p / (1 - p); const sd = Math.sqrt(p) / (1 - p);
      parts.push({
        key: 'mulligans', title: 'Mulligans',
        detail: `You took ${mu} (with ${basics} Basic Pokémon in ${size} cards, ${Math.round(100 * p)}% of hands have none).${theirs}`,
        z: sd > 0 ? (mean - mu) / sd : undefined,
      });
    } else if (haveDeck && (mu || mo)) {
      parts.push({ key: 'mulligans', title: 'Mulligans', detail: `You took ${mu}. The odds need every Pokémon in your list, and the card data doesn't have ${unknownMons.join(', ') || 'any Basic Pokémon from it'}.${theirs}` });
    } else if (mu || mo) {
      parts.push({ key: 'mulligans', title: 'Mulligans', detail: `You took ${mu}. Add your deck list to compare with the odds.${theirs}` });
    }

    // The random cards you got (kept opening hand when the log names it, turn-start draws, Prize cards taken):
    // how many were Supporters, against the deck's share of them.
    // Likewise a Trainer the card data lacks can't be counted as a Supporter or not.
    const unknownTrainers = deck.filter(d => d.kind === 'trainer' && !trainer(d.name)).map(d => d.name);
    if (haveDeck && unknownTrainers.length) {
      caveats.push(`Supporters drawn isn't measured: the card data doesn't have ${unknownTrainers.join(', ')}.`);
    } else if (haveDeck) {
      const sup = count(d => d.kind === 'trainer' && isSupporter(d.name));
      const opening = mu === 0 ? evs.find(e => e.kind === 'openingHand' && e.player === a.user)?.cards ?? [] : [];
      const draws: string[] = [];
      for (const r of a.reviews) {
        const d = turnDraw(evs, r.startEvent, a.user); // startEvent is the turn header; the turn's draw follows it
        if (d?.kind === 'draw' && d.card) draws.push(d.card);
      }
      const prizes = a.snaps[a.snaps.length - 1].sides[a.user]?.prizeCardsSeen ?? [];
      const got = [...opening, ...draws, ...prizes];
      if (got.length && sup) {
        const q = sup / size;
        const x = got.filter(isSupporter).length;
        const sd = Math.sqrt(got.length * q * (1 - q));
        const from = [opening.length ? `opening hand ${opening.length}` : '', `turn draws ${draws.length}`, prizes.length ? `Prize cards ${prizes.length}` : ''].filter(Boolean).join(', ');
        parts.push({
          key: 'supporters', title: 'Supporters drawn',
          detail: `${x} of the ${got.length} random cards you got (${from}) were Supporters; ${round1(got.length * q)} expected from ${sup} in your deck.`,
          z: sd > 0 ? (x - got.length * q) / sd : undefined,
        });
        caveats.push('Card luck uses Supporters as the measure of a good draw.');
        if (mu > 0) caveats.push("The hand you kept after mulligans isn't named in the log, so it isn't counted.");
      }
    } else {
      caveats.push('Add your deck list to measure your draws and mulligans against the odds.');
    }

    const zs = parts.flatMap(p => (p.z === undefined ? [] : [p.z]));
    const score = zs.length ? Math.round(100 * phi(zs.reduce((s, z) => s + z, 0) / Math.sqrt(zs.length))) : null;
    return { score, parts, caveats };
  });
}

// ---------- Key turns ----------

export interface KeyTurn { review: TurnReview; swing: number; before: number; after: number }

/** The user's turns with the change in their win estimate over each (start of turn to end of turn, after Checkup). */
export function turnSwings(a: Analysis, curve: WinPoint[]): KeyTurn[] {
  return a.reviews.flatMap(r => {
    const i = curve.findIndex(p => p.seq === r.seq);
    if (i <= 0) return [];
    const before = curve[i - 1].p; const after = curve[i].p;
    return [{ review: r, swing: after - before, before, after }];
  });
}

/** What went best (rated well, biggest gains) and what to improve (biggest gaps to the engine's line). */
export function keyTurns(a: Analysis, curve: WinPoint[], n = 3): { best: KeyTurn[]; improve: KeyTurn[]; turningPoint?: WinPoint & { swing: number } } {
  const all = turnSwings(a, curve);
  const best = all.filter(t => t.review.label === 'Best' || t.review.label === 'Good').sort((x, y) => y.swing - x.swing).slice(0, n);
  const improve = all.filter(t => t.review.label === 'Inaccuracy' || t.review.label === 'Mistake').sort((x, y) => y.review.gap - x.review.gap).slice(0, n);
  let turningPoint: (WinPoint & { swing: number }) | undefined;
  for (let i = 1; i < curve.length; i++) {
    const swing = curve[i].p - curve[i - 1].p;
    if (!turningPoint || Math.abs(swing) > Math.abs(turningPoint.swing)) turningPoint = { ...curve[i], swing };
  }
  return { best, improve, turningPoint };
}

// ---------- Turn pages ----------

export interface HalfTurn {
  seq: number; turn: number; player: string; mine: boolean;
  /** First and last event of the half-turn (the last is before Pokemon Checkup). */
  start: number; end: number;
  /** Short name of the turn's main play: the attack, else the Supporter, else what it did. */
  move: string;
  /** A sentence for the page header, e.g. "You used Miracle Force on Charmander". */
  title: string;
}

/** Every half-turn of the game, in order, with a headline for its page. */
export function halfTurns(a: Analysis): HalfTurn[] {
  // Card lookups use this game's own set ids, so an attack only an older printing has is still found.
  return withCardIds(a.parsed.cardIds, () => halfTurnsIn(a));
}

function halfTurnsIn(a: Analysis): HalfTurn[] {
  const evs = a.parsed.events;
  const heads = evs.filter(e => e.kind === 'turn');
  return heads.map((h, i) => {
    const next = heads[i + 1] ? heads[i + 1].idx : evs.length;
    const checkup = evs.slice(h.idx + 1, next).find(e => e.kind === 'checkup');
    const end = (checkup ? checkup.idx : next) - 1;
    const own = evs.slice(h.idx + 1, end + 1).filter(e => !e.sub && e.player === h.player);
    const mine = h.player === a.user;
    const you = mine ? 'You' : 'They';
    const atk = own.find(e => e.kind === 'attack');
    const sup = own.find(e => e.kind === 'playTrainer' && e.card && isSupporter(e.card));
    let move: string; let title: string;
    if (atk) { move = atk.attack ?? 'Attack'; title = `${you} used ${atk.attack} on ${atk.target}`; }
    else if (own.some(e => e.kind === 'ability' && pokemon(e.card ?? '')?.at.some(x => x.n === e.attack))) {
      const ab = own.find(e => e.kind === 'ability' && pokemon(e.card ?? '')?.at.some(x => x.n === e.attack))!;
      move = ab.attack!; title = `${you} used ${ab.attack}`;
    } else if (sup) { move = sup.card!; title = `${you} played ${sup.card} and didn't attack`; }
    else if (own.length) { move = 'Set up'; title = `${you} set up without attacking`; }
    else { move = 'Passed'; title = `${you} passed`; }
        return { seq: h.seq, turn: h.count ?? 1, player: h.player!, mine, start: h.idx, end, move, title };
  });
}

export interface KeyTurnItem { review: TurnReview; phrase: string; tone: 'good' | 'learn' }

/** The user's key turns, in game order: the best ones and the ones to learn from, each with a short phrase. */
export function keyTurnList(a: Analysis, curve: WinPoint[]): KeyTurnItem[] {
  const k = keyTurns(a, curve);
  const topSwing = Math.max(...k.best.map(t => t.swing));
  const items: KeyTurnItem[] = [
    ...k.best.map(t => {
      const end = curve.find(p => p.seq === t.review.seq);
      const won = !!end && end.p === 1 && a.winner === a.user;
      const before = curve[curve.findIndex(p => p.seq === t.review.seq) - 1];
      const took = before && end ? before.userPrizes - end.userPrizes : 0;
      const phrase = won ? 'Your winning move' : t.swing === topSwing && t.swing > 0 ? 'Your best move'
        : took > 0 ? `Took ${took} Prize card${took > 1 ? 's' : ''}` : 'A strong turn';
      return { review: t.review, phrase, tone: 'good' as const };
    }),
    ...k.improve.map(t => {
      const n = t.review.notes;
      const phrase = n.includes('You had a KO that would have won the game.') ? 'Missed a winning Knock Out'
        : n.some(x => x.startsWith('You had a KO available')) ? 'Missed a Knock Out'
        : t.review.label === 'Mistake' ? 'A chance to learn' : 'A small improvement';
      return { review: t.review, phrase, tone: 'learn' as const };
    }),
  ];
  return items.sort((x, y) => x.review.seq - y.review.seq);
}

/** What sort of play a step is: the rows of the recap (recapRows), in the order it lists them. */
export const PLAY_KINDS = ['Played', 'Benched', 'Evolved', 'Attached', 'Abilities', 'Retreated', 'To Active', 'Attacked'] as const;
export type PlayKind = typeof PLAY_KINDS[number];

/** One step the player took: its words, the log event it comes from, and the cards it moved (see abilityCards). `kind`
 * and `what` say the same step in short, for the recap. */
export interface PlayedStep { text: string; idx: number; note?: string; kind: PlayKind; what: string }

/**
 * The cards an Ability discarded and drew, as far as the log names them ("discarded A; drew B, C"): the lines under the
 * Ability's own. The player's own log names what they draw; the opponent's doesn't.
 */
function abilityCards(events: LogEvent[], ability: LogEvent, end: number): string {
  const discarded: string[] = [], drew: string[] = [];
  for (const e of events.slice(ability.idx + 1, end + 1)) {
    if (!e.sub) break;
    if (e.player !== ability.player) continue;
    if (e.kind === 'discard') discarded.push(...(e.cards ?? []));
    else if (e.kind === 'draw' && e.card) drew.push(e.card);
    else if (e.kind === 'drawHidden') drew.push(...(e.cards ?? []));
  }
  return [discarded.length ? `discarded ${discarded.join(', ')}` : '', drew.length ? `drew ${drew.join(', ')}` : ''].filter(Boolean).join('; ');
}

/** A step as the player's own line shows it, with the cards it moved. */
export const stepText = (s: Pick<PlayedStep, 'text' | 'note'>) => (s.note ? `${s.text} (${s.note})` : s.text);

/**
 * The steps of playedSteps one by one, as played (a repeated step shows each time), each with the index of the log
 * event it comes from, so the turn page can play the player's own line on the board from the log's real boards.
 */
export function playedEvents(a: Analysis, t: HalfTurn): PlayedStep[] {
  return withCardIds(a.parsed.cardIds, () => {
    const out: PlayedStep[] = [];
    for (const e of a.parsed.events.slice(t.start + 1, t.end + 1)) {
      if (e.player !== t.player) continue;
      if (e.sub && !['playToSpot', 'drawToBench', 'attach', 'evolve'].includes(e.kind)) continue;
      const step = ((): Pick<PlayedStep, 'text' | 'kind' | 'what'> | undefined => {
        const card = e.card ?? '';
        switch (e.kind) {
          case 'drawToBench':
          case 'playToSpot': return e.spot === 'bench'
            ? { text: `Bench ${e.card}`, kind: 'Benched', what: card }
            : { text: `Put ${e.card} in the Active Spot`, kind: 'To Active', what: card };
          case 'playStadium':
          case 'playTrainer': return { text: `Play ${e.card}`, kind: 'Played', what: card };
          case 'attach': {
            const to = `${e.targetOwner && e.targetOwner !== t.player ? 'their ' : ''}${e.target}`;
            return { text: `Attach ${e.card} to ${to}`, kind: 'Attached', what: `${card.replace(/^Basic (.+) Energy$/, '$1')} to ${to}` };
          }
          case 'evolve': return { text: `Evolve ${e.from} into ${e.card}`, kind: 'Evolved', what: card };
          case 'retreat': return { text: `Retreat ${e.card}`, kind: 'Retreated', what: card };
          // An attack that names no target reads like an Ability in the log: the card says which it is.
          case 'ability': return pokemon(card)?.at.some(x => x.n === e.attack)
            ? { text: `${e.card} uses ${e.attack}`, kind: 'Attacked', what: e.attack ?? '' }
            : { text: `${e.card}: ${e.attack}`, kind: 'Abilities', what: e.attack ?? '' };
          case 'attack': return { text: `${e.card} uses ${e.attack} on ${e.target} for ${e.damage} damage`, kind: 'Attacked', what: `${e.attack} for ${e.damage}` };
          default: return undefined;
        }
      })();
      if (!step) continue;
      const note = e.kind === 'ability' ? abilityCards(a.parsed.events, e, t.end) : '';
      out.push({ ...step, idx: e.idx, ...(note ? { note } : {}) });
    }
    return out;
  });
}

/**
 * What the player actually did on a half-turn, as steps worded like the engine's lines ("Bench X", "Attach E to X",
 * "Evolve X into Y", "X uses Attack on Y"), in the order first played (a step repeated shows once, with ×n). The review page shows them under "your line" so a player
 * can set what they did beside the engine's lines. Draws, searches and shuffles are left out, as the engine's lines leave
 * them out; Pokémon put into play by a card's effect (an Energy moved by Energy Switch, a Rare Candy evolution) stay in.
 */
export function playedSteps(a: Analysis, t: HalfTurn): { text: string }[] {
  return foldSteps(playedEvents(a, t));
}

/** Steps with a repeated one folded: a step done more than once (an Energy attached three times by an Ability) shows
 * once, with how many times. */
export function foldSteps(steps: { text: string }[]): { text: string }[] {
  const times = new Map<string, number>();
  for (const s of steps) times.set(s.text, (times.get(s.text) ?? 0) + 1);
  return [...times].map(([text, n]) => ({ text: n > 1 ? `${text} ×${n}` : text }));
}

/**
 * The turn in short, to jog the player's memory: one row for each sort of play they made, with what they played in the
 * order first played (a repeat shows once, with ×n). Only what the log says they did, so it can show before a blind rating.
 */
export function recapRows(steps: PlayedStep[]): { kind: PlayKind; items: string[] }[] {
  return PLAY_KINDS.map(kind => ({ kind, items: foldSteps(steps.filter(s => s.kind === kind).map(s => ({ text: s.what }))).map(s => s.text) }))
    .filter(r => r.items.length > 0);
}
