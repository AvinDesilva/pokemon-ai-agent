// The order check (docs/turn-order-and-resources-plan.md, Part 1, step 2): would the same cards, played in another
// order, have done better? Each step of a turn is tagged as a commitment (can't be taken back: attach, evolve, bench,
// retreat, most Trainers) or a reveal (draws or searches), and a reveal with a cost is "mixed": its cost commits first.
// Where a commitment came before a random draw (or a draw came before a commitment that could have gone first), the
// engine scores both orders over sampled draws (never the real one) and reports the value of waiting.
//
// This file holds the parts that don't need the engine's scoring: tagging, sampling, deepening and the verdict text.
// The per-turn driver lives in policy.ts (checkTurnOrder), next to the scoring it reuses.
import { trainer, pokemon, cardByKey, allKeys, nameKey, type Card } from './cards';
import type { LogEvent } from './parser';
import { guessOppLists } from '../meta/guess';
import type { MetaModel } from '../meta/meta';

/**
 * Settings of the order check. `ship` stays false until the 50% player-agreement gate passes on fullbench training
 * turns (plan, Decisions 7): until then verdicts are computed and stored, but the review shows no order note.
 */
export const ORDER = {
  /** Hands sampled at the first reveal, then at each deeper reveal. Deeper than the list reuses the last number. */
  samples: [16, 8, 4],
  /** Deepening stops when the value of waiting moves by no more than this (the Best gap, LABEL_GAPS.best). */
  settle: 15,
  /** A value of waiting over this shows a note on the turn (the Good gap); from `settle` to this, the turn's detail only. */
  note: 60,
  /**
   * Show order notes in the review. The agreement gate passed on 2026-12-09 at engine 25: on the 38 training turns
   * where the engine said drawing first was worth over 60 points, the player drew first on 22 (58%; it needs 50%).
   * scripts/order-check.ts; results in fullbench_battle_logs/order-check/gate-engine25.json in the project files.
   */
  ship: true,
};

export type StepKind = 'commit' | 'reveal' | 'mixed';
/** How a reveal finds its cards: at random (draw), or chosen (search, or look at the top and pick). */
export type RevealHow = 'draw' | 'search' | 'look';

export interface TurnStep {
  /** The event's index in ParsedLog.events. */
  idx: number;
  kind: StepKind;
  /** attach, evolve, bench, retreat, stadium, trainer, ability. */
  what: string;
  card?: string;
  how?: RevealHow;
  /** A cost from the hand: 'hand' discards or shuffles away the whole hand (Research, Lillie's, Iono), 'some' a few cards. */
  cost?: 'hand' | 'some';
  /** Cards the step put into the hand (what a draw drew or a search found), from the lines under it. */
  got: string[];
  /** Cards the step's cost took from the hand (discarded or shuffled away), when the log names them. */
  lost: string[];
  /** How many cards a draw drew (named or not). */
  drew: number;
}

const DRAW = /\bdraws? (?:\d+ |a |that many |cards? )|\bdraw (?:until|cards?)\b/i;
const SEARCH = /search your deck/i;
const LOOK = /look at the top/i;
const COST_HAND = /discard your hand|each player shuffles their hand|shuffle your hand|put your hand on the bottom/i;
const COST_SOME = /discard (?:\d+|a|an|another|up to \d+|any number of)(?: other)? cards? from your hand|you must discard/i;

/** The step's tag from its card text. `text` is the Trainer's or Ability's text, with what only the opponent does removed. */
function revealOf(text: string): { how?: RevealHow; cost?: 'hand' | 'some' } {
  const t = text.replace(/\s+/g, ' ').replace(/Your opponent [^.]*\./gi, ' ');
  const how: RevealHow | undefined = DRAW.test(t) ? 'draw' : SEARCH.test(t) ? 'search' : LOOK.test(t) ? 'look' : undefined;
  const cost = COST_HAND.test(t) ? 'hand' : COST_SOME.test(t) ? 'some' : undefined;
  return { how, cost };
}

/** The tag of one top-level event of the turn player's, or null when it is neither (a draw line, a Checkup). */
export function tagStep(e: LogEvent): Omit<TurnStep, 'idx' | 'got' | 'lost' | 'drew'> | null {
  switch (e.kind) {
    case 'attach': return { kind: 'commit', what: trainer(e.card ?? '')?.k === 'Pokémon Tool' ? 'tool' : 'attach', card: e.card };
    case 'evolve': return { kind: 'commit', what: 'evolve', card: e.card };
    case 'playToSpot': return e.spot === 'bench' ? { kind: 'commit', what: 'bench', card: e.card } : null;
    case 'retreat': return { kind: 'commit', what: 'retreat' };
    case 'playStadium': return { kind: 'commit', what: 'stadium', card: e.card };
    case 'playTrainer': {
      const r = revealOf(trainer(e.card ?? '')?.t ?? '');
      if (!r.how) return { kind: 'commit', what: 'trainer', card: e.card };
      return { kind: r.cost ? 'mixed' : 'reveal', what: 'trainer', card: e.card, how: r.how, cost: r.cost };
    }
    case 'ability': {
      const ab = pokemon(e.card ?? '')?.ab?.find(a => a.n === e.attack);
      if (!ab?.t) return null;
      const r = revealOf(ab.t);
      if (!r.how) return { kind: 'commit', what: 'ability', card: e.card };
      return { kind: r.cost ? 'mixed' : 'reveal', what: 'ability', card: e.card, how: r.how, cost: r.cost };
    }
    default: return null;
  }
}

/**
 * Does this event show the player cards they couldn't have chosen or known (a draw, a look at the top of the deck)? A
 * search is a choice, so it doesn't, unless a coin decides it (Poké Ball). An Ability with no known text counts as one: what it brought can't be shown to be a choice.
 */
export function isRandomReveal(e: LogEvent): boolean {
  const t = tagStep(e);
  const text = e.kind === 'ability' ? pokemon(e.card ?? '')?.ab?.find(a => a.n === e.attack)?.t : trainer(e.card ?? '')?.t;
  return t ? t.how === 'draw' || t.how === 'look' || (!!t.how && /\bflips? /i.test(text ?? '')) : e.kind === 'ability';
}

/**
 * The turn's steps in order, from event `from` to `to` (inclusive), for player `user`, up to the attack (which ends the
 * turn). The parser reads an attack that names no damage as an Ability line, so names are checked against attacks.
 */
export function turnScript(evs: LogEvent[], from: number, to: number, user: string): TurnStep[] {
  const out: TurnStep[] = [];
  for (let i = from; i <= to && i < evs.length; i++) {
    const e = evs[i];
    if (e.sub || e.player !== user) continue;
    if (e.kind === 'attack' || (e.kind === 'ability' && pokemon(e.card ?? '')?.at.some(a => a.n === e.attack))) break;
    const t = tagStep(e);
    if (!t) continue;
    const step: TurnStep = { idx: e.idx, ...t, got: [], lost: [], drew: 0 };
    for (let j = i + 1; j < evs.length && evs[j].sub; j++) {
      const s = evs[j];
      if (s.player !== user) continue;
      if (s.kind === 'draw' && s.card) { step.got.push(s.card); step.drew++; }
      if (s.kind === 'drawHidden') { step.got.push(...(s.cards ?? [])); step.drew += s.count ?? s.cards?.length ?? 0; }
      if (s.kind === 'addedToHand' && s.cards) step.got.push(...s.cards);
      if ((s.kind === 'discard' || s.kind === 'shuffleN') && t.cost) step.lost.push(...(s.cards ?? (s.card ? [s.card] : [])));
    }
    // A search or a look names what it found as "drew X": that's a chosen card, not a random draw.
    if (step.how !== 'draw') step.drew = 0;
    out.push(step);
  }
  return out;
}

/** Commitments the order check may move: their cards and targets exist either way. */
export const MOVABLE = new Set(['attach', 'tool', 'evolve', 'bench', 'retreat']);

/** A seeded random stream (mulberry32): the same turn always samples the same hands. */
export function rng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** A seed from a game and turn: a hash of the text, so reviews of the same turn sample alike. */
export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** `n` cards drawn without replacement from a pool of counts (the cards the player couldn't see). */
export function drawFrom(pool: Record<string, number>, n: number, r: () => number): string[] {
  const cards = Object.entries(pool).flatMap(([c, k]) => Array<string>(Math.max(0, Math.round(k))).fill(c));
  const out: string[] = [];
  for (let i = 0; i < n && cards.length; i++) out.push(cards.splice(Math.floor(r() * cards.length), 1)[0]);
  return out;
}

/** The pool less some cards (one copy each). */
export function poolWithout(pool: Record<string, number>, cards: string[]): Record<string, number> {
  const out = { ...pool };
  for (const c of cards) if ((out[c] ?? 0) > 0) out[c]--;
  return out;
}

/**
 * Sampled hands, merged: hands that hold the same cards the engine can use (`useful`) give the same answer, so each
 * distinct hand is scored once and weighted by how often it came up.
 */
export function sampleHands(pool: Record<string, number>, n: number, k: number, r: () => number, useful: (c: string) => boolean): { cards: string[]; w: number }[] {
  const groups = new Map<string, { cards: string[]; w: number }>();
  for (let i = 0; i < k; i++) {
    const cards = drawFrom(pool, n, r);
    const key = cards.filter(useful).sort().join('|');
    const g = groups.get(key);
    if (g) g.w++; else groups.set(key, { cards, w: 1 });
  }
  return [...groups.values()].map(g => ({ ...g, w: g.w / k }));
}

// ---- The sample pool without a saved deck list: a list the meta guesser completes from the player's own cards.

let keyByName: Map<string, string> | undefined;
/** A TCGdex key for a card name (its first-listed printing): the meta model and the guesser work in keys. */
export function keyOf(name: string): string | undefined {
  if (!keyByName) {
    keyByName = new Map();
    for (const k of allKeys()) {
      const c = cardByKey(k) as Card | undefined;
      if (c && !keyByName.has(nameKey(c.n))) keyByName.set(nameKey(c.n), k);
    }
  }
  return keyByName.get(nameKey(name));
}

/**
 * The player's own 60 cards guessed from what they had shown by then (`seen`: name -> copies), completed by the meta
 * guesser (src/meta/guess.ts) from the lists in `meta`: the heaviest guess, as names. Null when the model has no list
 * that fits, or a seen card has no key: the order check then doesn't run on the game.
 */
export function guessOwnList(seen: Record<string, number>, meta: MetaModel | undefined): Record<string, number> | null {
  if (!meta?.lists.length) return null;
  const keys: string[] = [];
  for (const [n, c] of Object.entries(seen)) {
    const k = keyOf(n);
    if (!k) return null;
    for (let i = 0; i < c; i++) keys.push(k);
  }
  if (keys.length > 60) return null;
  let g;
  try { g = guessOppLists(keys, meta, { top: 1 })[0]; } catch { return null; }
  if (!g) return null;
  const out: Record<string, number> = {};
  for (const k of g.list) { const n = cardByKey(k)?.n ?? k; out[n] = (out[n] ?? 0) + 1; }
  // The guess holds each seen card in some printing; the engine names cards by the log's name.
  for (const [n, c] of Object.entries(seen)) {
    const have = Object.entries(out).filter(([m]) => nameKey(m) === nameKey(n)).reduce((s, [, v]) => s + v, 0);
    if (have < c) out[n] = (out[n] ?? 0) + c - have;
  }
  return out;
}

// ---- Deepening and the verdict.

/** One depth's result: the order verdict at that depth. */
export interface OrderLevel {
  depth: number;
  /** Mean best score in the order played, and in the other order (both in the engine's points). */
  played: number;
  other: number;
  /** Distinct sampled hands scored at this depth (after merging equal ones). */
  hands: number;
  /** Of the sampled hands, the share where the other order did better by more than `settle`. */
  otherWins: number;
}

/** Value of waiting: what drawing first is worth over committing first (positive: drawing first is better). */
export const valueOfWaiting = (l: OrderLevel, playedFirst: 'commit' | 'reveal') => (playedFirst === 'commit' ? l.other - l.played : l.played - l.other);

/** The verdict a level gives: which order is better, if either is by more than `settle`. */
export const verdictOf = (gap: number): 'wait' | 'commit' | 'same' => (gap > ORDER.settle ? 'wait' : gap < -ORDER.settle ? 'commit' : 'same');

/** Deepening stops when the verdict holds and the value of waiting moved by no more than `settle` (plan, "How deep"). */
export function settled(prev: OrderLevel, next: OrderLevel, playedFirst: 'commit' | 'reveal'): boolean {
  const a = valueOfWaiting(prev, playedFirst), b = valueOfWaiting(next, playedFirst);
  return verdictOf(a) === verdictOf(b) && Math.abs(a - b) <= ORDER.settle;
}

/** What the order check found on one turn (TurnReview.order). */
export interface OrderCheck {
  /** The reveal the verdict is about (its card) and the commitments that could have gone on the other side of it. */
  reveal: string;
  revealIdx: number;
  commits: { what: string; card?: string; idx: number }[];
  /** Which the player did first. */
  playedFirst: 'commit' | 'reveal';
  /** Points drawing first is worth over committing first, at the depth the search stopped (positive: draw first). */
  value: number;
  /** The sampled-draws depth the search stopped at, and each level's numbers. */
  depth: number;
  levels: OrderLevel[];
  /** 'list': the saved deck list; 'guessed': a list the meta guesser completed. */
  pool: 'list' | 'guessed';
  /** 'note' (over ORDER.note), 'detail' (from ORDER.settle to ORDER.note) or 'none'. */
  show: 'note' | 'detail' | 'none';
  text?: string;
  /** True when the player followed the engine's order (drew first where waiting was worth something). */
  followed: boolean;
}

/** How the commitments read in a note: "attach Basic Fire Energy", "bench Dreepy". */
function commitText(c: { what: string; card?: string }): string {
  switch (c.what) {
    case 'attach': return `attach ${c.card ?? 'Energy'}`;
    case 'tool': return `attach ${c.card ?? 'the Tool'}`;
    case 'evolve': return `evolve into ${c.card ?? 'the Evolution'}`;
    case 'bench': return `bench ${c.card ?? 'the Pokémon'}`;
    case 'retreat': return 'retreat';
    default: return `play ${c.card ?? 'the card'}`;
  }
}

const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] ?? '');

/** The note for a verdict (plan, Decisions 5: "Same cards, better order: ..."). */
export function orderText(o: Pick<OrderCheck, 'reveal' | 'commits' | 'playedFirst' | 'value' | 'pool' | 'levels'>): string | undefined {
  const v = Math.round(o.value);
  if (Math.abs(v) <= ORDER.settle) return undefined;
  const acts = list([...new Set(o.commits.map(commitText))]);
  const last = o.levels[o.levels.length - 1];
  const share = last ? Math.round(last.otherWins * ORDER.samples[0]) : 0;
  const guessed = o.pool === 'guessed' ? ' (Checked against a guessed deck list: save your deck list for an exact check.)' : '';
  if (o.playedFirst === 'commit' && v > 0) {
    return `Same cards, better order: play ${o.reveal} first, then ${acts}. Seeing the new cards first was worth about ${v} points; in about ${share} of ${ORDER.samples[0]} possible draws a different choice was better.${guessed}`;
  }
  if (o.playedFirst === 'reveal' && v < 0) {
    return `Same cards, better order: ${acts} before ${o.reveal}. It was worth about ${-v} points to commit first.${guessed}`;
  }
  return undefined;
}
