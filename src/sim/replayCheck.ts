// The simulator's rules check (docs/simulator.md): replay a real game through the simulator move by move and report
// where the simulator disagrees with the log.
//
// The log is read by the battle-log reader (src/engine/parser.ts) and its boards rebuilt by the review replay
// (src/engine/game.ts replay), so the check uses the same reading of the game as everything else. Each logged action is
// answered on the simulator's own menu: a move the simulator doesn't offer is a disagreement ("not offered"), and so is
// a board that differs from the reader's once the action is done (Pokémon, damage, Energy, Tools, Prize cards).
//
// Hidden cards are the one place the simulator is told what happened instead of deciding it. The real hands, deck order
// and Prize cards are unknown, so when the log plays or finds a card the simulator's hidden cards don't hold, a hidden
// card is swapped for it (a hand card with one in the deck or the Prize cards). Coin flips are the log's own
// (GameState.coins). Neither changes a rule: any deal of the hidden cards is a legal game.
import { parseLog, turnDraw, type LogEvent, type ParsedLog } from '../engine/parser';
import { replay, type Mon as ReaderMon, type Side, type Snapshot } from '../engine/game';
import { allKeys, cardByKey, nameKey } from '../engine/cards';
import './cards';
import './cards2';
import './aliases';
import { unsupported } from './cards';
import { DECKS } from './decks';
import { REPLAY_DECKS } from './replayDecks';
import { ABILITIES, card, conditionProof, hpOf, mainOptions, monName, nameOf, step } from './engine';
import { newGame } from './engine';
import type { Choice, GameState, Mon, PlayerId } from './types';

export type DivergenceKind =
  | 'not offered'     // the logged move isn't on the simulator's menu
  | 'no option'       // a question inside a card has no option the log's choice matches
  | 'missing card'    // the log uses a card the simulator's deck doesn't hold (a deck list gap, not a rule)
  | 'unsupported'     // the card's effect isn't simulated
  | 'board'           // after the action, the board differs from the reader's
  | 'coins'           // the log flipped coins the simulator didn't, or the other way round
  | 'turn'            // the simulator's turn order differs from the log's
  | 'game over'       // the simulator ended the game while the log goes on
  | 'error';          // the simulator threw

export interface Divergence {
  kind: DivergenceKind;
  /** The log line the check stopped at. */
  line: number;
  /**
   * The log line of the first action the check hadn't confirmed: everything before it replayed and matched. An action is
   * confirmed only when the next one starts, so when an attack's result is wrong, `line` is the next turn's header and
   * `from` is the attack. Never after `line`.
   */
  from: number;
  raw: string;
  detail: string;
  /** The question the simulator was asking, and its options. */
  prompt?: string;
  options?: string[];
}

export interface CheckResult {
  id: string;
  /** Top-level logged actions the simulator replayed before the first disagreement, and how many the log has. */
  actions: number;
  totalActions: number;
  /** The first disagreement, or none if the whole game replayed. */
  divergence?: Divergence;
  /** Hidden cards swapped to match the log (not disagreements). */
  swaps: number;
  /** Times same-named Pokémon had their cards shared out the reader's way (the log didn't say which copy). */
  copySyncs?: number;
  /**
   * Log lines of copy picks a rerun made the other way because the first way stopped later on (see checkGame): the log
   * showed further on which copy was meant. Not disagreements.
   */
  rewinds?: number[];
  /** Ability uses the log shows only by their effect (a lone switch line), replayed as the Ability that fits. */
  unnamedAbilities?: number;
  /** Log lines where the reader's board had the wrong same-named copy Active (an attack it couldn't pay for). */
  readerCopyGuesses?: number[];
  /**
   * Log lines that break a card's rule, followed anyway so the replay can go on: TCG Live kept Poisoning an N's Zoroark
   * ex with Energy under Festival Grounds (jm0Y), which the card says can't happen (Avin, 2026-12-09). The simulator
   * keeps the rule; the check adds the log's counters.
   */
  logBreaksRule?: number[];
  /** Cards in the decks the simulator doesn't fully simulate. */
  unsupported: string[];
  /** How the game ended in the simulator, if it did. */
  reason?: string;
  /** With CheckInput.trace: the simulator's log, with the log line each action replayed. */
  trace?: string[];
}

// ---------- Decks ----------

const keyByName = new Map<boolean, Map<string, string>>();
/**
 * A TCGdex key for a card name: the printing in a simulator deck if any (those are the simulated ones), then in a
 * replay-only deck, else the first. With `replay` false, replay-only decks are passed over, so that building them
 * (scripts/replay-decks.ts) doesn't read its own last output.
 */
export function keyFor(name: string, replay = true): string | undefined {
  let m = keyByName.get(replay);
  if (!m) {
    m = new Map();
    const lists = [...Object.values(DECKS), ...(replay ? Object.values(REPLAY_DECKS).map(d => d.list) : [])];
    for (const list of lists) for (const k of list) { const c = cardByKey(k); if (c && !m.has(nameKey(c.n))) m.set(nameKey(c.n), k); }
    for (const k of allKeys()) { const c = cardByKey(k); if (c && !m.has(nameKey(c.n))) m.set(nameKey(c.n), k); }
    keyByName.set(replay, m);
  }
  return m.get(nameKey(name));
}

let keysByName: Map<string, string[]> | undefined;
/**
 * The printing whose attacks and Abilities include the ones the log used (Chi-Yu: Allure is on one printing, Whirling
 * Envy on another; the log names only "Chi-Yu"). The simulator deck's printing first, then the newest.
 */
export function printingFor(name: string, moves: Iterable<string> = [], replay = true): string | undefined {
  const want = [...moves];
  const first = keyFor(name, replay);
  if (!want.length) return first;
  if (!keysByName) {
    keysByName = new Map();
    for (const k of allKeys()) { const c = cardByKey(k); if (c) keysByName.set(nameKey(c.n), [...(keysByName.get(nameKey(c.n)) ?? []), k]); }
  }
  const hits = (k: string) => {
    const c = cardByKey(k) as { at?: { n: string }[]; ab?: { n: string }[] } | undefined;
    const names = new Set([...(c?.at ?? []), ...(c?.ab ?? [])].map(x => x.n));
    return want.filter(m => names.has(m)).length;
  };
  // The printing with the most of the moves used (Mew ex's Memory Helix uses a Benched Koraidon ex's attack, which no
  // Mew ex printing has); the first printing on a tie.
  let best = first, most = first ? hits(first) : -1;
  for (const k of keysByName.get(nameKey(name)) ?? []) { const h = hits(k); if (h > most) { best = k; most = h; } }
  return best;
}

/**
 * A 60-card list for one side of a real game: every card the log showed (the floor, scripts/fullbench-prep.ts), filled
 * up with the simulator deck's list (DECKS, else a replay-only deck, replayDecks.ts) for the cards the log didn't show. Fill cards go first when the floor and the list
 * together are over 60, the ones with the most fill copies first.
 */
export function deckFor(simDeck: string, floor: Record<string, number>, pins: Record<string, string> = {}, used: Map<string, Set<string>> = new Map()): { keys: string[]; unknown: string[] } {
  const base = DECKS[simDeck] ?? REPLAY_DECKS[simDeck]?.list;
  if (!base) throw new Error(`No simulator or replay-only deck ${simDeck}`);
  const keys: string[] = [];
  const unknown: string[] = [];
  const have = new Map<string, number>();
  for (const [name, n] of Object.entries(floor)) {
    const pin = pins[nameKey(name)];
    const k = pin?.startsWith('=') ? pin.slice(1) : printingFor(name, used.get(nameKey(name)));
    if (!k) { unknown.push(name); continue; }
    // Transformation Tome is played 2 at a time, and the log names it once per play: count 2 per play.
    const copies = cardByKey(k)!.n === 'Transformation Tome' ? Math.min(4, 2 * n) : n;
    for (let i = 0; i < copies; i++) keys.push(k);
    have.set(nameKey(cardByKey(k)!.n), copies);
  }
  const fill = new Map<string, number>();
  for (const k of base) {
    const nk = nameKey(cardByKey(k)!.n);
    const left = have.get(nk) ?? 0;
    if (left > 0) { have.set(nk, left - 1); continue; }
    fill.set(k, (fill.get(k) ?? 0) + 1);
  }
  let total = keys.length + [...fill.values()].reduce((a, b) => a + b, 0);
  while (total > 60) {
    const [k] = [...fill.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0] ?? [];
    if (!k) break;
    fill.set(k, fill.get(k)! - 1);
    total--;
  }
  for (const [k, n] of fill) for (let i = 0; i < n; i++) keys.push(k);
  // Under 60 (a floor that crowds out the list but is short itself): pad with the list's Basic Energy.
  const energy = base.find(k => cardByKey(k)?.s === 'E') ?? base[base.length - 1];
  while (keys.length < 60) keys.push(energy);
  return { keys: keys.slice(0, 60), unknown };
}

// ---------- Reading the log ----------

const SIDES = ['Player', 'Opponent'];
/** A switch line of its own (not under an action) within one side: an Ability the log didn't name. */
const loneSwitch = (x: LogEvent) => x.kind === 'switch' && !x.sub && !!x.owner && x.owner === x.targetOwner;
const pid = (name?: string): PlayerId | undefined => (name === 'Player' ? 0 : name === 'Opponent' ? 1 : undefined);
/** Lines the check passes over at the main menu: the board they describe is checked against the reader's instead. */
const PASSIVE = new Set(['info', 'unknown', 'draw', 'drawHidden', 'checkup', 'ko', 'prize', 'addedToHand', 'cardAddedHidden', 'nowActive', 'status', 'statusEnd', 'damageCounters', 'shuffle', 'discard', 'discardFrom', 'heal', 'moveTo', 'switch', 'activated', 'mulligan', 'openingHand', 'coin', 'first']);

/** The coin flips a line reports, in order (true = heads). */
function flipsOf(e: LogEvent): boolean[] {
  const one = /flipped a coin and it landed on (heads|tails)/i.exec(e.raw);
  if (one) return [one[1].toLowerCase() === 'heads'];
  const many = /flipped (\d+) coins?, and (\d+) landed on heads/i.exec(e.raw);
  if (many) { const n = +many[1], h = +many[2]; return [...Array(h).fill(true), ...Array(n - h).fill(false)]; }
  return [];
}

/**
 * The card names a line under an action mentions as its result, for matching the options of a question inside a card:
 * cards found, put into play, attached, discarded, moved or hit.
 */
const RESULT = new Set(['drawHidden', 'addedToHand', 'drawToBench', 'drawManyToBench', 'draw', 'playToSpot', 'attach', 'evolve', 'discard', 'discardFrom', 'switch', 'damageCounters', 'moveCounters', 'shuffle', 'moveTo', 'heal', 'nowActive', 'devolve', 'shuffleN']);
function namesOf(e: LogEvent): string[] {
  if (!RESULT.has(e.kind)) return [];
  // "put 6 damage counters on X": a question per counter (Phantom Dive) reads X six times.
  if (e.kind === 'damageCounters' && e.target && e.count) return Array<string>(e.count).fill(e.target);
  return [e.card, ...(e.cards ?? []), e.target].filter((x): x is string => !!x);
}
/** Cards a search found: only these may be added to a search the simulator built without them (a Prize card swap). */
const FOUND = new Set(['drawHidden', 'addedToHand', 'drawToBench', 'drawManyToBench', 'draw', 'playToSpot', 'attach', 'evolve', 'moveTo', 'shuffle', 'shuffleN']);
const DISCARD_LINES = new Set(['discard', 'discardFrom']);
const TARGET_LINES = new Set(['switch', 'damageCounters', 'moveCounters', 'heal', 'attach', 'devolve', 'evolve', 'discardFrom', 'moveTo']);
/** Questions that discard (read the discard lines) and questions that find cards (read the found lines). */
const DISCARDS = new Set(['discard', 'discardEnergy', 'retreatEnergy', 'benchTrim']);
const FIND_KINDS = new Set(['search', 'recover', 'recon', 'order', 'energy', 'evolve', 'crispinHand', 'copy']);

const baseName = (label: string) => label.replace(/ \((Active|Bench \d+)[^()]*\)$/, '');

// ---------- The check ----------

export interface CheckInput {
  id: string;
  log: string;
  /** DECKS or REPLAY_DECKS keys for the two sides (Player, Opponent). */
  simDecks: [string, string];
  /** The cards each side's log showed (decks.jsonl floors). */
  floors: [Record<string, number>, Record<string, number>];
  seed?: number;
  /** Keep the simulator's own log of the replay (CheckResult.trace), for looking into a disagreement. */
  trace?: boolean;
  /** Called with the simulator's state and the reader's board each time the two are checked and agree. */
  onBoard?: (s: GameState, sn: Snapshot) => void;
}

export function checkGame(input: CheckInput): CheckResult {
  const parsed = parseLog(input.log);
  const snaps = replay(parsed);
  const snapAt = new Map<number, Snapshot>(snaps.map(sn => [sn.eventIdx, sn]));
  // fullbench prints no set ids; the reader pins each Pokémon to the printing with the moves the log used (pinPrinting).
  // The attacks and Abilities each side used, by Pokémon: they pick the printing where a name has several.
  const used = [new Map<string, Set<string>>(), new Map<string, Set<string>>()];
  for (const e of parsed.events) {
    const q = pid(e.player);
    if (q === undefined || !e.card || !e.attack || !['attack', 'ability'].includes(e.kind)) continue;
    const m = used[q], k = nameKey(e.card);
    if (!m.has(k)) m.set(k, new Set());
    m.get(k)!.add(e.attack);
  }
  const decks = [deckFor(input.simDecks[0], input.floors[0], parsed.cardIds, used[0]), deckFor(input.simDecks[1], input.floors[1], parsed.cardIds, used[1])];
  const res: CheckResult = {
    id: input.id, actions: 0, totalActions: parsed.events.filter(e => !e.sub && !PASSIVE.has(e.kind) && e.kind !== 'turn' && e.seq > 0).length,
    swaps: 0, unsupported: unsupported([...decks[0].keys, ...decks[1].keys]),
  };
  const once = (overrides: Map<number, number>, trace = input.trace) => {
    const r: CheckResult = { ...res, unsupported: [...res.unsupported] };
    const rp = new Replayer(parsed, snapAt, decks.map(d => d.keys) as [string[], string[]], input.seed ?? 1, r, trace);
    rp.overrides = overrides;
    rp.onBoard = input.onBoard;
    try {
      rp.run();
    } catch (err) {
      if (err instanceof Stop) r.divergence = err.d;
      else r.divergence = { kind: 'error', line: 0, from: 0, raw: '', detail: String((err as Error)?.stack ?? err).split('\n').slice(0, 4).join(' | ') };
    }
    return { r, picks: rp.picks };
  };
  // Which same-named copy got an Energy, a hit or an Evolution is often shown only later (a Knock Out a copy's damage
  // adds up to, an Ability only an unused copy can still use). When the replay stops on the board or a missing move,
  // the copy picks before the stop are tried the other way, latest first, and a rerun that gets further is kept. Up to
  // REWIND_ROUNDS picks may change; each is listed in rewinds.
  let cur = once(new Map());
  const overrides = new Map<number, number>();
  const rewinds: number[] = [];
  for (let round = 0; round < REWIND_ROUNDS && cur.r.divergence && REWINDABLE.has(cur.r.divergence.kind); round++) {
    const stopLine = cur.r.divergence.line;
    let next: typeof cur | undefined, nextAt = -1, nextK = -1;
    const before = cur.picks.filter(x => x.line <= stopLine && !overrides.has(x.at)).slice(-REWIND_PICKS).reverse();
    for (const pk of before) for (const k of pk.others.slice(0, 2)) {
      const o = new Map(overrides).set(pk.at, k);
      const t = once(o, false);
      if (t.r.actions > (next ?? cur).r.actions) { next = t; nextAt = pk.at; nextK = k; }
    }
    if (!next) break;
    overrides.set(nextAt, nextK);
    rewinds.push(cur.picks[nextAt].line);
    cur = next;
  }
  if (rewinds.length && input.trace) cur = once(overrides);
  const out = cur.r;
  if (rewinds.length) out.rewinds = rewinds;
  return out;
}

/** Disagreements a different copy pick earlier on may explain (see checkGame). */
const REWINDABLE = new Set<DivergenceKind>(['board', 'missing card', 'not offered', 'no option']);
const REWIND_ROUNDS = 3, REWIND_PICKS = 30;

class Stop extends Error {
  d: Divergence;
  constructor(d: Divergence) { super(d.detail); this.d = d; }
}

/** Cards that may sit among a Pokémon's attached Energy without being Energy (none in these decks yet). */
const ENERGY_LIKE = new Set<string>();

/** Questions whose options carry card uids (the rest carry places, counts or answers). */
const UID_KINDS = new Set(['search', 'discard', 'recover', 'crispinHand', 'recon', 'energy', 'order', 'setupActive', 'setupBench', 'retreatEnergy', 'benchTrim', 'discardEnergy']);

class Replayer {
  s: GameState;
  ev: LogEvent[];
  /** The next event to read. */
  i = 0;
  /** The events of the action being answered (the action's line and its sub-lines), for questions inside a card. */
  window: LogEvent[] = [];
  /** Card names in the window not yet matched to an option. */
  mentions: { name: string; kind: string; line: number }[] = [];
  /** For one-counter-at-a-time questions: the place each log line's counters went to (a line names one Pokémon). */
  counterAt = new Map<number, string>();
  /** Of those, the cards found by a search. */
  found: string[] = [];
  /** The last event the board has caught up with. */
  lastEvent = -1;
  /** The log line of the first action replayed whose result hasn't been compared yet (Divergence.from). */
  unconfirmed?: number;
  started = new Set<number>();

  snaps: Map<number, Snapshot>;
  res: CheckResult;
  onBoard?: (s: GameState, sn: Snapshot) => void;

  constructor(parsed: ParsedLog, snaps: Map<number, Snapshot>, decks: [string[], string[]], seed: number, res: CheckResult, trace = false) {
    this.snaps = snaps;
    this.res = res;
    this.ev = parsed.events;
    this.s = newGame({ deckA: decks[0], deckB: decks[1], seed, maxTurns: 400, log: trace });
    if (trace) res.trace = this.s.log;
    this.s.coins = [];
  }

  stop(kind: DivergenceKind, e: LogEvent | undefined, detail: string, ch?: Choice | null): never {
    const line = e?.line ?? 0;
    throw new Stop({ kind, line, from: Math.min(line, this.unconfirmed ?? line), raw: e?.raw ?? '', detail, ...(ch ? { prompt: ch.prompt, options: ch.options.map(o => o.label) } : {}) });
  }

  // ----- hidden cards -----

  /** Uids a pending question offers: a swap must not move them. */
  offered(): number[] { const ch = this.s.pending; return ch && UID_KINDS.has(ch.kind) ? ch.options.flatMap(o => o.v) : []; }

  /** Makes sure player p's hand holds a card named `name` (swapping a hidden card in); returns its uid. */
  toHand(p: PlayerId, name: string, keep: number[] = []): number | undefined {
    const pl = this.s.p[p];
    const has = pl.hand.find(u => nameOf(this.s, u) === name && !keep.includes(u));
    if (has !== undefined) return has;
    const busy = this.offered();
    for (const zone of [pl.deck, pl.prizes]) {
      const j = zone.findIndex(u => nameOf(this.s, u) === name && !busy.includes(u));
      if (j < 0) continue;
      const want = zone[j];
      const out = pl.hand.find(u => !pl.shown.includes(u) && !keep.includes(u) && !busy.includes(u));
      if (out !== undefined) { pl.hand[pl.hand.indexOf(out)] = want; zone[j] = out; this.patch(out, want); }
      else { zone.splice(j, 1); pl.hand.push(want); }
      this.res.swaps++;
      return want;
    }
    return undefined;
  }
  /** Makes sure player p's deck holds a card named `name` (a Prize card swapped in); returns its uid. */
  toDeck(p: PlayerId, name: string, keep: number[] = []): number | undefined {
    const pl = this.s.p[p];
    const has = pl.deck.find(u => nameOf(this.s, u) === name && !keep.includes(u));
    if (has !== undefined) return has;
    const busy = this.offered();
    const k = pl.deck.findIndex(u => !busy.includes(u) && !keep.includes(u));
    if (k < 0) return undefined;
    // From the Prize cards, or from the hand if the opponent hasn't seen it there.
    for (const zone of [pl.prizes, pl.hand]) {
      const j = zone.findIndex(u => nameOf(this.s, u) === name && (zone !== pl.hand || !pl.shown.includes(u)));
      if (j < 0) continue;
      const want = zone[j];
      zone[j] = pl.deck[k]; pl.deck[k] = want;
      this.res.swaps++;
      return want;
    }
    return undefined;
  }
  /**
   * For a question whose options are hidden cards (a search, the top cards of the deck, a hand to discard from): the
   * log picked `name`, which the simulator's hidden cards put elsewhere. An unpicked option of the same kind of card
   * changes places with it (the deck, the Prize cards, the hand the opponent hasn't seen, or the cards a question holds
   * aside). Returns whether it could.
   */
  swapIn(ch: Choice, name: string, picked: number[]): boolean {
    const s = this.s;
    const pl = s.p[ch.player];
    const zones = [pl.deck, pl.prizes, pl.hand];
    const locate = (u: number): [number[], number] | 'aside' | 'public' => {
      for (const z of zones) { const i = z.indexOf(u); if (i >= 0) return z === pl.hand && pl.shown.includes(u) ? 'public' : [z, i]; }
      const pub = [...pl.discard, ...[pl.active, ...pl.bench].flatMap(m => (m ? [...m.stack, ...m.energy, ...(m.tool === null ? [] : [m.tool])] : [])), ...(s.stadium ? [s.stadium.uid] : [])];
      return pub.includes(u) ? 'public' : 'aside';
    };
    const kindOf = (u: number) => { const c = card(s, u) as { s: string; k?: string; st?: number }; return `${c.s}|${c.k ?? ''}|${c.st ?? ''}`; };
    if (ch.options.some(o => o.v.length !== 1)) return false; // options that name places, not cards
    const optionUids = ch.options.map(o => o.v[0]);
    const wantU = zones.flatMap(z => z).find(u => nameOf(s, u) === name && !optionUids.includes(u) && locate(u) !== 'public');
    if (wantU === undefined) return false;
    // An option the lines still need can't go; a spare copy can (two N's Zorua offered, one named, Budew wanted).
    const spare = (j: number) => {
      const n = nameOf(s, ch.options[j].v[0]);
      const offered = ch.options.filter((o, i) => !picked.includes(i) && nameOf(s, o.v[0]) === n).length;
      return offered > this.mentions.filter(m => m.name === n).length;
    };
    const k = ch.options.findIndex((o, j) => !picked.includes(j) && nameOf(s, o.v[0]) !== name && spare(j)
      && locate(o.v[0]) !== 'public' && (DISCARDS.has(ch.kind) || kindOf(o.v[0]) === kindOf(wantU)));
    if (k < 0) return false;
    const out = ch.options[k].v[0];
    const lw = locate(wantU) as [number[], number];
    const lo = locate(out);
    if (lo === 'public') return false;
    lw[0][lw[1]] = out;
    if (lo !== 'aside') lo[0][lo[1]] = wantU;
    // Questions and work in progress that hold the swapped-out card (the cards looked at) hold the new one.
    // A continuation's data is the player, or [player, ...]: card ids sit after it. Swapping the player too turned
    // player 0 into a card id whenever card 0 was the one swapped out.
    const swap = (x: unknown): unknown => (x === out ? wantU : Array.isArray(x) ? x.map(swap) : x);
    const swapData = (d: unknown) => (Array.isArray(d) ? [d[0], ...d.slice(1).map(swap)] : d);
    ch.cont.d = swapData(ch.cont.d);
    for (const c of s.stack) c.d = swapData(c.d);
    for (const o of ch.options) if (o.v.includes(out)) { o.v = o.v.map(x => (x === out ? wantU : x)); o.label = o.label.replace(nameOf(s, out), name); }
    this.res.swaps++;
    return true;
  }

  /**
   * Puts these cards on top of player p's deck, in order, from the deck or the Prize cards (hidden either way): the
   * cards the log shows drawn or found by looking at the top of the deck.
   */
  stackTop(p: PlayerId, names: string[]) {
    const pl = this.s.p[p];
    names.slice(0, pl.deck.length).forEach((name, i) => {
      if (i < pl.deck.length && nameOf(this.s, pl.deck[i]) === name) return;
      for (const zone of [pl.deck, pl.prizes]) {
        const j = zone.findIndex((u, jj) => nameOf(this.s, u) === name && (zone !== pl.deck || jj > i));
        if (j < 0) continue;
        [zone[j], pl.deck[i]] = [pl.deck[i], zone[j]];
        this.res.swaps++;
        return;
      }
    });
  }
  /** Before an action: the cards its lines show drawn, or attached or taken from the top of the deck, go on top. */
  stackFor(end: number) {
    const w = this.ev.slice(this.i, end);
    const textOf = (x: LogEvent) => {
      const c = x.card ? cardByKey(keyFor(x.card) ?? '') as { ab?: { n: string; t: string }[]; t?: string } | undefined : undefined;
      if (x.kind === 'ability') return c?.ab?.find(a => a.n === x.attack)?.t ?? '';
      return x.kind === 'playTrainer' ? c?.t ?? '' : '';
    };
    const fromTop = w.some(x => /top \d+ cards of your deck/i.test(textOf(x)));
    for (const p of [0, 1] as PlayerId[]) {
      const names: string[] = [];
      for (const x of w.slice(1)) {
        if (pid(x.player) !== p) continue;
        if (x.kind === 'draw' && x.card) names.push(x.card);
        else if (x.kind === 'drawHidden' && x.cards?.length) names.push(...x.cards);
        else if (fromTop && (x.kind === 'attach' || x.kind === 'addedToHand' || x.kind === 'draw') && x.card) names.push(x.card);
        // Explorer's Guidance: the log names the looked-at cards that were discarded.
        else if (fromTop && x.sub && x.kind === 'discard' && x.cards?.length) names.push(...x.cards);
        // A shuffle puts everything back at random: draws after it can't be set up now.
        if (x.kind === 'shuffleHand' || (x.kind === 'shuffleN' && x.count && x.count > 1)) break;
      }
      if (names.length) this.stackTop(p, names);
    }
  }

  /** After a swap, a pending question's options that named the swapped-out card name the new one. */
  patch(out: number, want: number) {
    const ch = this.s.pending;
    if (!ch) return;
    if (ch.kind === 'main') { ch.options = mainOptions(this.s); return; }
    for (const o of ch.options) if (o.v.includes(out)) { o.v = o.v.map(x => (x === out ? want : x)); if (o.label === nameOf(this.s, out)) o.label = nameOf(this.s, want); }
  }

  // ----- the board -----

  /** Each side's Pokémon in play as "name dmg E(types) T" strings, the reader's and the simulator's. */
  boards(s: GameState, sn: Snapshot): { real: string[]; sim: string[] }[] {
    return ([0, 1] as PlayerId[]).map(p => {
      const side: Side | undefined = sn.sides[SIDES[p]];
      const pl = s.p[p];
      // Energy by type too: a count alone let a Psychic Energy stand in for a Darkness one (and Adrena-Brain then failed).
      const desc = (n: string, d: number, e: string[], t: number) =>
        `${n} ${d}dmg ${e.length}E${e.length ? `(${e.map(x => x.replace(/^Basic | Energy$/g, '')).sort().join(',')})` : ''}${t ? ' T' : ''}`;
      // The Active is marked, so which copy is Active counts too.
      const real = [side?.active, ...(side?.bench ?? [])].filter((m): m is ReaderMon => !!m).map(m => (m === side?.active ? '*' : '') + desc(m.name, m.damage, m.energy, m.tools.length)).sort();
      // Where the log never said which Pokémon moved up, the reader has no Active: which one is Active isn't compared.
      const sim = [pl.active, ...pl.bench].filter((m): m is Mon => !!m).map(m => (m === pl.active && (!side || side.active) ? '*' : '') + desc(monName(s, m), m.dmg, m.energy.map(u => nameOf(s, u)), m.tool === null ? 0 : 1)).sort();
      return { real, sim };
    });
  }
  /** How far a state's board is from the reader's at the last event caught up with (unmatched Pokémon). */
  distance(s: GameState): number {
    // Through the Knock Out lines right after the action: which copy got the counters shows when one of them is gone.
    let at = this.lastEvent;
    while (at + 1 < this.ev.length && (this.ev[at + 1].kind === 'ko' || (this.ev[at + 1].sub && this.ev[at + 1].kind === 'discardedFromMon'))) at++;
    const sn = this.snaps.get(at) ?? this.snaps.get(this.lastEvent);
    if (!sn) return 0;
    let d = 0;
    for (const { real, sim } of this.boards(s, sn)) {
      const left = [...sim];
      for (const r of real) { const j = left.indexOf(r); if (j >= 0) left.splice(j, 1); else d++; }
      d += left.length;
    }
    return d;
  }
  /** Of several options that fit the log (copies of one Pokémon), the one whose result is closest to the reader's board. */
  /**
   * The distance once the card's next questions are answered too, at their best: Energy Switch asks for the Energy
   * first and the Pokémon second, and the log names only where it went.
   */
  ahead(c: GameState, depth: number): number {
    const ch = c.pending;
    if (!depth || !ch || ch.kind === 'main' || ch.player !== this.s.pending?.player || ch.max !== 1 || ch.options.length > 10) return this.distance(c);
    let d = Infinity;
    for (let k = 0; k < ch.options.length; k++) {
      const n = structuredClone(c);
      try { step(n, [k]); d = Math.min(d, this.ahead(n, depth - 1)); } catch { /* not a legal answer */ }
    }
    return d;
  }
  best(cands: number[]): number {
    if (cands.length <= 1) return cands[0] ?? -1;
    const tried: [number, number][] = [];
    for (const k of cands) {
      const c = structuredClone(this.s);
      let d: number;
      try { step(c, [k]); d = this.ahead(c, 2); } catch { d = Infinity; }
      this.s.log?.push(`  trial ${this.s.pending?.options[k]?.label}: ${d}`);
      tried.push([k, d]);
    }
    tried.sort((a, b) => a[1] - b[1]);
    const ok = tried.filter(([, d]) => d < Infinity).map(([k]) => k);
    // A pick a rerun overrides (see checkGame): the log showed later that another copy was meant.
    const at = this.picks.length;
    const forced = this.overrides.get(at);
    this.picks.push({ at, line: this.window[0]?.line ?? 0, others: ok.slice(1) });
    if (forced !== undefined && ok.includes(forced)) {
      const label = this.s.pending?.options[forced]?.label ?? '';
      this.s.log?.push(`  rerun: picks ${label}`);
      this.mine.add(baseName(label).replace(/^(Evolve |Use [^(]+\()/, '').replace(/\)$/, ''));
      return forced;
    }
    return tried[0][0];
  }
  /** Each pick best() made among several copies, in order, with the other candidates (closest to the board first). */
  picks: { at: number; line: number; others: number[] }[] = [];
  /**
   * Pokémon names whose copies a rerun picked differently from the reader's guess: syncCopies leaves the simulator's
   * share-out of their cards alone (the reader's was the guess the rerun proved wrong), and compare takes it as matching.
   */
  mine = new Set<string>();
  /** Names (by "player|name") whose copies match the reader's in all but how their cards are shared out (see mine). */
  alike = new Set<string>();
  /** Picks to make differently in this run, by their place in `picks`. */
  overrides = new Map<number, number>();

  /**
   * The log often doesn't say which of two same-named Pokémon got an Energy, a Tool or a hit; the reader settles it
   * from later lines, the simulator had to guess. Where the simulator's copies hold the same things in all as the
   * reader's, only shared out differently, they are shared out the reader's way. Not a disagreement: no rule decides it.
   */
  syncCopies(sn: Snapshot) {
    for (const p of [0, 1] as PlayerId[]) {
      const side = sn.sides[SIDES[p]];
      if (!side) continue;
      const pl = this.s.p[p];
      const real = [side.active, ...side.bench].filter((m): m is ReaderMon => !!m);
      const sim = [pl.active, ...pl.bench].filter((m): m is Mon => !!m);
      for (const name of new Set(real.map(m => m.name))) {
        const r = real.filter(m => m.name === name), q = sim.filter(m => monName(this.s, m) === name);
        if (r.length < 2 || r.length !== q.length) continue;
        const key = (a: boolean, d: number, e: number, t: number) => `${a ? '*' : ''}${d}|${e}|${t}`;
        const rk = r.map(m => key(m === side.active, m.damage, m.energy.length, m.tools.length)).sort().join(' ');
        const qk = q.map(m => key(m === pl.active, m.dmg, m.energy.length, m.tool === null ? 0 : 1)).sort().join(' ');
        const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
        if (rk === qk) continue;
        if (sum(r.map(m => m.damage)) !== sum(q.map(m => m.dmg)) || sum(r.map(m => m.energy.length)) !== sum(q.map(m => m.energy.length))
          || sum(r.map(m => m.tools.length)) !== sum(q.map(m => (m.tool === null ? 0 : 1)))) continue;
        if (this.mine.has(name)) { this.alike.add(`${p}|${name}`); continue; }
        // The Active keeps its place; the rest pair up in order.
        const order = (xs: Mon[]) => [...xs].sort((a, b) => (b === pl.active ? 1 : 0) - (a === pl.active ? 1 : 0));
        const ro = [...r].sort((a, b) => (b === side.active ? 1 : 0) - (a === side.active ? 1 : 0));
        const qo = order(q);
        const energy = qo.flatMap(m => m.energy), tools = qo.flatMap(m => (m.tool === null ? [] : [m.tool]));
        qo.forEach((m, j) => {
          m.dmg = ro[j].damage;
          m.energy = energy.splice(0, ro[j].energy.length);
          m.tool = ro[j].tools.length ? tools.shift() ?? null : null;
        });
        this.res.copySyncs = (this.res.copySyncs ?? 0) + 1;
      }
    }
  }

  /** Stops when the simulator's board differs from the reader's. Returns whether there was a board to compare. */
  compare(at: LogEvent | undefined): boolean {
    const sn = this.snaps.get(this.lastEvent);
    if (!sn) return false;
    this.followRuleBreaks();
    this.alike.clear();
    this.syncCopies(sn);
    const diffs: string[] = [];
    this.boards(this.s, sn).forEach(({ real, sim }, p) => {
      // Copies shared out the rerun's way (see mine): the simulator's lines for that name stand for the reader's.
      for (const key of this.alike) {
        const [q, name] = [Number(key.split('|')[0]), key.slice(key.indexOf('|') + 1)];
        if (q !== p) continue;
        const of = (xs: string[]) => xs.filter(x => x.replace(/^\*/, '').startsWith(`${name} `));
        const keep = sim.filter(x => !of([x]).length);
        sim = [...keep, ...of(real)].sort();
      }
      const side = sn.sides[SIDES[p]];
      const pl = this.s.p[p];
      if (real.join('|') !== sim.join('|')) diffs.push(`${SIDES[p]} in play (* Active): log [${real.join(', ')}] sim [${sim.join(', ')}]`);
      if (side && side.prizesLeft !== pl.prizes.length) diffs.push(`${SIDES[p]} Prize cards: log ${side.prizesLeft} sim ${pl.prizes.length}`);
    });
    const st = this.s.stadium ? nameOf(this.s, this.s.stadium.uid) : undefined;
    if ((sn.stadium?.name ?? undefined) !== st) diffs.push(`Stadium: log ${sn.stadium?.name ?? 'none'} sim ${st ?? 'none'}`);
    if (diffs.length) this.stop('board', at ?? this.ev[this.lastEvent], diffs.join('; ') + (sn.unsure?.length ? ` (the reader is unsure of ${sn.unsure.join(', ')})` : ''));
    this.onBoard?.(this.s, sn);
    return true;
  }

  /** The events followRuleBreaks has looked at: those before this index. */
  ruleScan = 0;
  /** Poison counters the log puts on a Pokémon Festival Grounds protects (see logBreaksRule): added to the simulator's. */
  followRuleBreaks() {
    const from = this.ruleScan;
    this.ruleScan = this.lastEvent + 1;
    for (const x of this.ev.slice(from, this.lastEvent + 1)) {
      if (x.kind !== 'damageCounters' || !/^Poison/i.test(x.attack ?? '') || !x.count || x.line === undefined) continue;
      const p = pid(x.targetOwner);
      const m = p === undefined ? null : this.s.p[p].active;
      if (!m || monName(this.s, m) !== x.target || !conditionProof(this.s, m)) continue;
      m.dmg += 10 * x.count;
      (this.res.logBreaksRule ??= []).push(x.line);
    }
  }

  /**
   * Once the simulator has ended the game: whether this log line fits that ending. The log must name the same winner,
   * and not by a concession or a player running out of time, since nobody can do either after the game is over. Another
   * turn may only start when its player then has no card to draw.
   */
  sameEnding(e: LogEvent): boolean {
    if (e.kind === 'turn') return this.s.reason === 'no card to draw';
    if (e.kind !== 'win' || /\b(conceded|inactive)\b/i.test(e.raw)) return false;
    return this.s.result === (pid(e.player) === 0 ? 1 : 0);
  }

  // ----- the loop -----

  /** Answers the pending question with these options (by index) and runs on. */
  pick(idx: number[]) {
    const ch = this.s.pending;
    if (ch && ch.kind !== 'main') this.s.log?.push(`  ? ${ch.prompt} [${ch.options.map(o => o.label).join(' / ')}] -> ${idx.map(k => ch.options[k]?.label).join(', ')}`);
    this.s.coinsShort = 0;
    step(this.s, idx);
    // A card in the wrong kind of place is the simulator's bug (or the check's): stop on it.
    for (const pl of this.s.p) for (const m of [pl.active, ...pl.bench]) {
      const bad = m?.energy.find(u => card(this.s, u).s !== 'E' && !ENERGY_LIKE.has(nameOf(this.s, u)));
      if (bad !== undefined) this.stop('error', this.ev[this.lastEvent], `${nameOf(this.s, bad)} is attached as Energy to ${monName(this.s, m!)} (after "${ch?.prompt ?? 'a move'}")`, ch);
    }
  }

  /**
   * Takes events [i, end) as the action's window and sets the coins they flip. `first` is the first event whose result
   * is in doubt until the next compare: the action itself, unless it says otherwise.
   */
  open(end: number, first = this.i) {
    this.window = this.ev.slice(this.i, end);
    this.unconfirmed ??= this.ev[first]?.line;
    this.s.log?.push(`  log ${this.window[0]?.line}: ${this.window[0]?.raw}`);
    this.mentions = this.window.slice(1).flatMap(x => namesOf(x).map(name => ({ name, kind: x.kind, line: x.line })));
    this.counterAt = new Map();
    const w0 = this.window[0];
    if (w0?.kind === 'attach' && w0.target && keyFor(w0.card ?? '') && cardByKey(keyFor(w0.card!)!)?.s === 'T') this.mentions.unshift({ name: w0.target, kind: 'switch', line: w0.line }); // a Tool's target
    this.found = this.window.slice(1).filter(x => FOUND.has(x.kind)).flatMap(namesOf);
    this.s.coins = this.window.flatMap(flipsOf);
    this.lastEvent = end - 1;
    this.i = end;
  }

  /**
   * The end of the action starting at `from`: the next top-level line that isn't a passive one (a Knock Out, a Prize
   * card...). An Ability that triggers on the move ("when you play this Pokémon from your hand onto your Bench", on
   * evolving) is logged as its own line after it, and belongs to it.
   */
  /**
   * A coin flip of its own followed by the Confusion counters: an attack the Confused Pokémon tried and failed, which
   * the log doesn't name.
   */
  confusedTry(i: number): boolean {
    const x = this.ev[i], n = this.ev[i + 1];
    return !!x && !x.sub && flipsOf(x).length === 1 && n?.kind === 'damageCounters' && n.attack === 'Confused' && n.targetOwner === x.player;
  }

  actionEnd(from: number): number {
    const skip = (j: number) => { while (j < this.ev.length && !loneSwitch(this.ev[j]) && !this.confusedTry(j) && (this.ev[j].sub || (PASSIVE.has(this.ev[j].kind) && this.ev[j].kind !== 'draw' && this.ev[j].kind !== 'drawHidden'))) j++; return j; };
    let j = skip(from + 1);
    const e = this.ev[from];
    for (;;) {
      const n = this.ev[j];
      const trig = n && n.kind === 'ability' && n.card === e.card && n.player === e.player && ABILITIES[n.attack ?? '']
        && ((e.kind === 'playToSpot' && ABILITIES[n.attack!].onBench) || (e.kind === 'evolve' && ABILITIES[n.attack!].onEvolve));
      if (!trig) return j;
      j = skip(j + 1);
    }
  }

  checkCoins(e: LogEvent) {
    const left = this.s.coins?.length ?? 0;
    const short = this.s.coinsShort ?? 0;
    if (left || short) this.stop('coins', e, left ? `the log flipped ${left} more coin(s) than the simulator` : `the simulator flipped ${short} coin(s) the log didn't`);
  }

  run() {
    this.setup();
    const s = this.s;
    for (let guard = 0; guard < 20_000; guard++) {
      if (this.i >= this.ev.length) return;
      if (s.result !== null) {
        const rest = this.ev.slice(this.i).find(e => !e.sub && !PASSIVE.has(e.kind) && !this.sameEnding(e));
        this.res.reason = s.reason;
        if (rest) this.stop('game over', rest, `the simulator ended the game (${s.reason}) but the log ${rest.kind === 'win' || rest.kind === 'concede' ? 'ends another way' : 'goes on'}`);
        return;
      }
      const ch = s.pending;
      if (!ch) this.stop('error', this.ev[this.i], 'nothing to decide');
      if (ch.kind === 'main') this.main(ch);
      else this.answer(ch);
    }
    this.stop('error', this.ev[this.i], 'the check ran away');
  }

  setup() {
    const s = this.s;
    const setupEnd = this.ev.findIndex(e => e.kind === 'turn');
    const setupEv = this.ev.slice(0, setupEnd < 0 ? this.ev.length : setupEnd);
    // The opening hands hold the cards each side put into play.
    for (const p of [0, 1] as PlayerId[]) {
      const keep: number[] = [];
      for (const e of setupEv.filter(x => x.kind === 'playToSpot' && pid(x.player) === p)) {
        const u = this.toHand(p, e.card!, keep);
        if (u === undefined) this.stop('missing card', e, `${e.card} isn't in ${SIDES[p]}'s simulated deck`);
        keep.push(u);
      }
    }
    const first = pid(this.ev.find(e => e.kind === 'turn')?.player);
    if (first === undefined) this.stop('error', undefined, 'no first turn in the log');
    this.pick([s.pending!.player === first ? 0 : 1]);
    for (let guard = 0; guard < 6 && s.pending && s.phase === 'setup'; guard++) {
      const c = s.pending;
      const placed = setupEv.filter(e => e.kind === 'playToSpot' && pid(e.player) === c.player);
      if (c.kind === 'setupActive') {
        const a = placed.find(e => e.spot === 'active');
        const k = c.options.findIndex(o => o.label === a?.card);
        if (k < 0) this.stop('not offered', a, `${a?.card} isn't offered as the Active Pokémon`, c);
        this.pick([k]);
      } else if (c.kind === 'setupBench') {
        const idx: number[] = [];
        for (const w of placed.filter(e => e.spot === 'bench').map(e => e.card!)) {
          const k = c.options.findIndex((o, j) => o.label === w && !idx.includes(j));
          if (k < 0) this.stop('not offered', placed.find(e => e.card === w), `${w} isn't offered for the Bench`, c);
          idx.push(k);
        }
        this.pick(idx);
      } else break;
    }
    this.i = setupEnd < 0 ? this.ev.length : setupEnd;
    this.lastEvent = this.i - 1;
  }

  main(ch: Choice) {
    const s = this.s;
    // Lines the main menu passes over: draws, info, and lines the board check covers.
    // A switch line of its own on the mover's side is an Ability the log didn't name (Subjugating Chains shows only
    // "X was switched with Y to become the Active Pokémon.").
    const confusedTry = (i: number) => this.confusedTry(i);
    const unnamed = (x: LogEvent) => (loneSwitch(x) && pid(x.owner) === s.cur && ch.options.some(o => o.label.startsWith('Use '))) || confusedTry(x.idx);
    while (this.i < this.ev.length && (this.ev[this.i].sub || PASSIVE.has(this.ev[this.i].kind)) && !unnamed(this.ev[this.i])) { this.lastEvent = this.i; this.i++; }
    if (this.i >= this.ev.length) return;
    const e = this.ev[this.i];
    this.checkCoins(e);
    const compared = this.compare(e);
    // The last action is confirmed once the board matches and the log goes on in the turn the simulator is in.
    const confirm = () => { if (compared) this.unconfirmed = undefined; };
    const p = s.cur;
    const all = (pred: (label: string) => boolean) => ch.options.flatMap((o, k) => (pred(o.label) ? [k] : []));
    const refresh = () => { ch.options = mainOptions(s); };
    const need = (name: string, keep: number[] = []) => this.toHand(p, name, keep) ?? this.stop('missing card', e, `${name} isn't in ${SIDES[p]}'s simulated deck`);
    /** Takes the action: the options that fit, the closest to the reader's board after the whole action. */
    const choose = (cands: number[], end = this.actionEnd(this.i)) => {
      const unsup = this.unsupportedFor(e);
      if (unsup) this.stop('unsupported', e, unsup, ch);
      // Cards the action takes from the deck (drawn, searched, attached from it) are in the deck: the simulator may have
      // dealt them to the hand or the Prize cards (Crispin found no Psychic Energy, all three sat hidden in the hand).
      const text = e.card && keyFor(e.card) ? JSON.stringify(cardByKey(keyFor(e.card)!) ?? '') : '';
      if (['playTrainer', 'ability', 'attack'].includes(e.kind) && /your deck/i.test(text)) {
        const keep: number[] = [];
        for (const x of this.ev.slice(this.i + 1, end)) {
          if (!x.sub || pid(x.player) !== p || !['draw', 'attach', 'drawToBench', 'drawManyToBench'].includes(x.kind)) continue;
          for (const n of x.kind === 'attach' ? [x.card] : [x.card, ...(x.cards ?? [])]) {
            if (!n) continue;
            const u = this.toDeck(p, n, keep);
            if (u !== undefined) keep.push(u);
          }
        }
      }
      // The card played is the copy the opponent saw (a searched Fire Energy), not a hidden one of the same name: the
      // hidden one stays hidden, and can still be what a later search finds.
      const pl = s.p[p];
      for (const k of cands) for (const u of ch.options[k].v) {
        if (!pl.hand.includes(u) || pl.shown.includes(u)) continue;
        const j = pl.shown.findIndex(v => v !== u && pl.hand.includes(v) && nameOf(s, v) === nameOf(s, u));
        if (j >= 0) pl.shown[j] = u;
      }
      if (!cands.length) {
        const unsup = this.unsupportedFor(e);
        const a = s.p[p].active;
        const state = a ? `${monName(s, a)} Active with ${a.energy.map(u => nameOf(s, u)).join(', ') || 'no Energy'}${Object.keys(a.cond).length ? `, ${Object.keys(a.cond).join(', ')}` : ''}` : 'no Active';
        this.stop(unsup ? 'unsupported' : 'not offered', e, unsup ?? `the simulator does not offer this move (${state}; ${s.p[p].hand.length} cards in hand)`, ch);
      }
      this.stackFor(end);
      this.open(end);
      this.res.actions++;
      const before = s.p.map(x => x.discard.length);
      this.pick([this.best(cands)]);
      this.fixDiscards(before);
    };
    if (e.kind === 'turn') {
      // A turn that ended with no line ("didn't take an action in time").
      if (this.started.has(s.turn)) { confirm(); this.open(this.i); this.res.actions++; this.pick(all(l => l === 'End turn')); return; }
      if (pid(e.player) !== p) this.stop('turn', e, `the log starts ${e.player}'s turn but the simulator is in ${SIDES[p]}'s turn ${s.turn}`);
      confirm();
      this.started.add(s.turn);
      this.i++; this.lastEvent = this.i - 1;
      return;
    }
    if (['win', 'concede'].includes(e.kind)) { this.i = this.ev.length; return; }
    const actor = pid(e.player);
    if (actor !== undefined && actor !== p) this.stop('turn', e, `${e.player} acts during ${SIDES[p]}'s turn`);
    confirm();
    const spot = e.spot === 'active' ? '(Active)' : '(Bench';
    switch (e.kind) {
      case 'endTurn': {
        // The Checkup's lines come after it; its flips are in the window up to the next turn header.
        let end = this.i + 1;
        while (end < this.ev.length && this.ev[end].kind !== 'turn') end++;
        const k = all(l => l === 'End turn');
        // The next turn's draw, when the log names it, is on top of the deck.
        const d = end < this.ev.length ? turnDraw(this.ev, end, this.ev[end].player!) : undefined;
        if (d?.kind === 'draw' && d.card) this.stackTop(pid(d.player)!, [d.card]);
        // Ending the turn changes nothing by itself: what may go wrong comes after its line (the Checkup).
        this.open(this.i + 1, this.i + 1);
        this.s.coins = this.ev.slice(this.i - 1, end).flatMap(flipsOf);
        this.res.actions++;
        this.pick(k);
        return;
      }
      case 'playToSpot': {
        need(e.card!);
        refresh();
        // A Pokémon that isn't Basic gets to the Bench by its own Ability from the hand (Talonflame ex's Excited Dive).
        choose(all(l => l === `Bench ${e.card}` || (l.startsWith('Use ') && l.endsWith(`(${e.card} in your hand)`))));
        return;
      }
      case 'evolve':
        need(e.card!); refresh();
        choose(all(l => l.startsWith(`Evolve ${e.from} ${spot}`) && l.endsWith(` into ${e.card}`)));
        return;
      case 'attach': {
        const c = card(s, need(e.card!));
        refresh();
        if (c.s === 'T') { choose(all(l => l === `Play ${e.card}`)); return; } // a Tool: its target is the next question
        choose(all(l => l.startsWith(`Attach ${e.card} to ${e.target} ${spot}`)));
        return;
      }
      case 'playTrainer': case 'playStadium': {
        const first = need(e.card!);
        // Transformation Tome is played 2 at once; the log names it once.
        if (e.card === 'Transformation Tome' && typeof first === 'number') need(e.card, [first]);
        refresh();
        choose(all(l => l === `Play ${e.card}`));
        return;
      }
      case 'ability': case 'attack': {
        const name = e.attack!;
        const end = this.actionEnd(this.i);
        // An Ability that attaches from the hand (Teal Dance) needs the card there.
        const ab = (keyFor(e.card ?? '') && (cardByKey(keyFor(e.card!)!) as { ab?: { n: string; t: string }[] }).ab?.find(a => a.n === name)) || undefined;
        if (ab && /from your hand/i.test(ab.t)) {
          // One card in the hand per attach line: two Fire Energy attached need two in the hand (Golden Flame).
          const keep: number[] = [];
          for (const x of this.ev.slice(this.i + 1, end)) if (x.sub && x.kind === 'attach' && pid(x.player) === p) keep.push(need(x.card!, keep));
        }
        if (e.kind === 'ability' && ab && /hand/i.test(ab.t) && !all(l => l.startsWith(`Use ${name} (${e.card} (`)).length) need(e.card!); // an Ability used from the hand
        refresh();
        let k = all(l => l.startsWith(`Use ${name} (${e.card} (`) || l === `Use ${name} (${e.card} in your hand)`);
        if (!k.length) k = all(l => l === `Attack: ${name}`); // also an attack logged without a target ("used Cruel Arrow.")
        // The log attacks with a same-named copy the reader put on the Bench (it couldn't tell which copy moved up):
        // the copy that can attack is the Active.
        if (!k.length && e.kind === 'attack' && this.activeCopy(p, name)) { refresh(); k = all(l => l === `Attack: ${name}`); }
        if (e.kind === 'attack') this.defenderCopy(p, e, end);
        choose(k, end);
        return;
      }
      case 'retreat': choose(all(l => l === 'Retreat')); return;
      case 'info': // a failed attack while Confused (confusedTry): any attack, it doesn't happen
        if (confusedTry(this.i)) { this.res.unnamedAbilities = (this.res.unnamedAbilities ?? 0) + 1; choose(all(l => l.startsWith('Attack: ')).slice(0, 1)); return; }
        this.stop('not offered', e, `the check doesn't know how to replay this line`, ch);
        return;
      case 'switch': this.res.unnamedAbilities = (this.res.unnamedAbilities ?? 0) + 1; choose(all(l => l.startsWith('Use '))); return;
      default:
        this.stop('not offered', e, `the check doesn't know how to replay a "${e.kind}" line`, ch);
    }
  }

  /**
   * Swaps the Active Pokémon's cards and damage with a same-named Benched copy's, if that copy could use the attack
   * the log shows. Counted with copySyncs: the log didn't say which copy moved up, and the reader's guess was wrong.
   */
  activeCopy(p: PlayerId, attack: string): boolean {
    const s = this.s, pl = s.p[p], a = pl.active;
    if (!a) return false;
    for (const m of pl.bench) {
      if (monName(s, m) !== monName(s, a)) continue;
      const c = structuredClone(s);
      const ca = c.p[p].active!, cm = c.p[p].bench[pl.bench.indexOf(m)];
      [ca.energy, cm.energy, ca.tool, cm.tool, ca.dmg, cm.dmg] = [cm.energy, ca.energy, cm.tool, ca.tool, cm.dmg, ca.dmg];
      if (!mainOptions(c).some(o => o.label === `Attack: ${attack}`)) continue;
      [a.energy, m.energy, a.tool, m.tool, a.dmg, m.dmg] = [m.energy, a.energy, m.tool, a.tool, m.dmg, a.dmg];
      this.res.copySyncs = (this.res.copySyncs ?? 0) + 1;
      this.res.readerCopyGuesses = [...(this.res.readerCopyGuesses ?? []), this.ev[this.i].line];
      return true;
    }
    return false;
  }

  /**
   * Hidden cards discarded that the log names (Mega Excadrill ex's Undermine: the top 2 of the deck): the simulator's
   * cards are swapped for the named ones, wherever those were hidden. Counted as swaps.
   */
  fixDiscards(before: number[]) {
    const s = this.s;
    for (const q of [0, 1] as PlayerId[]) {
      const pl = s.p[q];
      const want = this.window.filter(x => x.kind === 'discard' && pid(x.player) === q).flatMap(x => x.cards ?? (x.card ? [x.card] : []));
      if (!want.length) continue;
      const w0 = this.window[0];
      if (w0 && pid(w0.player) === q && w0.kind === 'playTrainer' && w0.card) want.push(w0.card); // the card played
      const fresh = pl.discard.slice(before[q]);
      const left = [...want];
      const wrong: number[] = [];
      for (const u of fresh) { const k = left.indexOf(nameOf(s, u)); if (k >= 0) left.splice(k, 1); else wrong.push(u); }
      for (const u of wrong) {
        const n = left[0];
        if (n === undefined) break;
        // The named card, wherever hidden (Undermine discards the top of the deck; a hand discard, the hand).
        const zone = [pl.deck, pl.prizes, pl.hand].find(z => z.some(x => nameOf(s, x) === n && !(z === pl.hand && pl.shown.includes(x))));
        if (!zone) continue;
        const h = zone.findIndex(x => nameOf(s, x) === n && !(zone === pl.hand && pl.shown.includes(x)));
        const d = pl.discard.indexOf(u);
        [pl.discard[d], zone[h]] = [zone[h], u];
        left.shift();
        this.res.swaps++;
      }
    }
  }

  /**
   * The log Knocks Out the defending Pokémon with damage that only a same-named Benched copy's damage adds up to: that
   * copy is the Active one (the log never said which copy moved up). Swapped like activeCopy.
   */
  defenderCopy(p: PlayerId, e: LogEvent, end: number) {
    const s = this.s, q = (1 - p) as PlayerId, pl = s.p[q], a = pl.active;
    if (!a || !e.damage || monName(s, a) !== e.target) return;
    const ko = this.ev.slice(this.i + 1, end).some(x => x.kind === 'ko' && pid(x.owner) === q && x.card === e.target);
    const dies = (m: Mon) => m.dmg + e.damage! >= hpOf(s, m);
    if (!ko || dies(a)) return;
    const m = pl.bench.find(b => monName(s, b) === e.target && dies(b));
    if (m) [a.energy, m.energy, a.tool, m.tool, a.dmg, m.dmg] = [m.energy, a.energy, m.tool, a.tool, m.dmg, a.dmg];
    else {
      // The damage was on the copy that evolved into it: the log never said which Drakloak became Dragapult ex.
      const under = new Set(a.stack.map(u => nameOf(s, u)));
      const pre = pl.bench.find(b => under.has(monName(s, b)) && b.dmg > a.dmg && a.dmg + (b.dmg - a.dmg) + e.damage! >= hpOf(s, a));
      if (!pre) return;
      [a.dmg, pre.dmg] = [pre.dmg, a.dmg];
    }
    this.res.copySyncs = (this.res.copySyncs ?? 0) + 1;
  }

  unsupportedFor(e: LogEvent): string | undefined {
    const name = e.card ?? '';
    // The printing in this game's decks.
    const k = this.s.keys.find(x => cardByKey(x)?.n === name) ?? keyFor(name);
    if (!k) return undefined;
    const isMon = cardByKey(k)?.s === 'P';
    // A Pokémon's move: that move. A Pokémon put into play: its Abilities (they work from the Bench).
    const hit = unsupported([k]).find(x => x.startsWith(name) && (!isMon || (e.attack ? x.endsWith(` ${e.attack}`) : x.includes(': Ability '))));
    return hit ? `not simulated: ${hit}` : undefined;
  }

  /** A question inside a card (or a promotion): matched against the card names the action's lines mention. */
  answer(ch: Choice) {
    const e = this.window[0] ?? this.ev[Math.max(0, this.i - 1)];
    const labels = ch.options.map(o => o.label);
    let idx: number[] = [];
    /** The options named n not yet picked; for a single pick among copies, the one closest to the reader's board. */
    const place = (l: string) => /\((Active|Bench \d+)/.exec(l)?.[1] ?? '';
    const takeName = (n: string, line = -1) => {
      // "Basic Fire Energy from Dragapult ex (Active)": the Energy named, on the Pokémon the same line names.
      const from = (l: string) => {
        const m = /^(.+?) from (.+)$/.exec(baseName(l));
        return !!m && m[1] === n && (line < 0 || this.window.some(x => x.line === line && namesOf(x).includes(m[2])));
      };
      let cands = labels.flatMap((l, j) => (!idx.includes(j) && (baseName(l) === n || l === n || l.startsWith(`${n} on `) || l.startsWith(`${n} for `) || from(l)) ? [j] : []));
      if (!cands.length) return -1;
      // Counters placed one at a time: a log line's counters all go on one Pokémon, and another line's on another copy.
      if (ch.kind === 'counter' && line >= 0 && cands.length > 1) {
        const same = this.counterAt.get(line);
        const used = new Set([...this.counterAt.entries()].filter(([l2]) => l2 !== line).map(([, at]) => at));
        const keep = same ? cands.filter(j => place(labels[j]) === same) : cands.filter(j => !used.has(place(labels[j])));
        if (keep.length) cands = keep;
      }
      const j = ch.max === 1 && !(ch.kind === 'counter' && this.counterAt.has(line)) ? this.best(cands) : cands[0];
      if (ch.kind === 'counter' && line >= 0) this.counterAt.set(line, place(labels[j]));
      idx.push(j);
      return j;
    };
    if (ch.kind === 'promote' || ch.kind === 'retreatTo') {
      // The new Active: the next "is now in the Active Spot" line for that player.
      const from = this.window.length ? this.i - this.window.length : this.i;
      // Without that line (a promotion fullbench didn't log), the first line that shows the player's Active: a retreat,
      // an attack, or an attach or evolve "in the Active Spot". A later line's "now in the Active Spot" came after a switch.
      const activeName = (x: LogEvent): string | undefined => {
        if (x.kind === 'attack' && !x.sub && pid(x.targetOwner) === ch.player && pid(x.player) !== ch.player) return x.target; // the defender
        if (pid(x.player ?? x.owner) !== ch.player) return undefined;
        if (x.kind === 'nowActive' || (x.kind === 'retreat' && !x.sub) || (x.kind === 'attack' && !x.sub)) return x.card;
        if (/in the Active Spot/.test(x.raw)) return x.kind === 'attach' ? x.target : x.kind === 'evolve' ? x.from : undefined;
        return undefined;
      };
      const j = this.ev.findIndex((x, jj) => jj >= from && x !== this.window[0] && activeName(x) !== undefined);
      const n = j >= 0 ? activeName(this.ev[j]) : undefined;
      const jn = j >= 0 && this.ev[j].kind === 'nowActive' ? j : -1;
      if (jn >= this.i) { this.i = jn + 1; this.lastEvent = jn; }
      if (!n || takeName(n) < 0) this.stop('no option', this.ev[j] ?? e, `the new Active Pokémon: ${n ?? 'no line names it'}`, ch);
    } else if (ch.kind === 'yesno') {
      // "Use <Ability>?": yes if the log shows it used. Other questions: yes if the action did more than its first line.
      const ab = /^Use (.+?) \(/.exec(ch.prompt)?.[1];
      // The lines up to a Knock Out: the Prize card lines after it aren't the action's own (Torrential Pump's "No").
      const ko = this.window.findIndex((x, j) => j > 0 && x.kind === 'ko');
      const own = this.window.slice(1, ko > 0 ? ko : undefined);
      const yes = ab ? this.window.some(x => x.kind === 'ability' && x.attack === ab) : own.some(x => x.sub && !flipsOf(x).length);
      idx = [yes ? 0 : 1];
    } else if (ch.kind === 'mode' || ch.kind === 'copy') {
      // "<player> chose <mode or attack>" names the pick.
      const chose = this.window.find(x => /\bchose\b/.test(x.raw));
      // The label sharing the most words with the chosen text ("30 more damage..." against Kieran's two modes).
      const words = (x: string) => new Set(x.toLowerCase().match(/[a-z0-9']+/g) ?? []);
      const said = words(chose?.attack ?? chose?.raw ?? '');
      const score = labels.map(l => [...words(l)].filter(w => said.has(w)).length);
      const j = chose ? score.indexOf(Math.max(...score)) : -1;
      idx = [j >= 0 ? j : 0];
    } else if (ch.kind === 'tome') {
      // Transformation Tome: "moved <owner>'s X to the Active Spot" (or the Bench) and "moved <owner>'s Y to the discard
      // pile". The parser reads only the second (the reader doesn't follow the swap yet).
      const raw = this.window.map(x => x.raw);
      const into = raw.map(r => /moved .+?'s (.+?) to the (Active Spot|Bench)\.?$/.exec(r)).find(Boolean);
      const out = raw.map(r => /moved .+?'s (.+?) to the discard pile\.?$/.exec(r)).find(Boolean);
      const j = into && out ? labels.findIndex(l => l.startsWith(`${into[1]} for ${out[1]} (`)) : -1;
      if (j < 0) this.stop('no option', e, `Transformation Tome's swap: ${into?.[1] ?? '?'} for ${out?.[1] ?? '?'}`, ch);
      idx = [Math.max(0, j)];
    } else if (ch.kind === 'crispinHand') {
      // Crispin: the card drawn is the one for the hand (the other is attached).
      const drawn = this.window.find(x => (x.kind === 'draw' || x.kind === 'addedToHand') && x.card && labels.includes(x.card))?.card;
      idx = [Math.max(0, drawn ? labels.indexOf(drawn) : 0)];
    } else if (ch.kind === 'count') {
      const mv = this.window.find(x => x.kind === 'moveCounters' || (x.kind === 'damageCounters' && x.count));
      const j = labels.indexOf(String(mv?.count ?? ''));
      idx = [j >= 0 ? j : 0];
    } else if (ch.kind === 'attackAgain') {
      // fullbench logs the second attack as "<Pokémon> used Festival Lead." with "chose <attack>" under it.
      const ai = this.ev.findIndex((x, jj) => jj >= this.i && !x.sub && (x.kind === 'attack' || (x.kind === 'ability' && x.attack === 'Festival Lead') || x.kind === 'turn' || x.kind === 'endTurn'));
      const again = ai >= 0 && ['attack', 'ability'].includes(this.ev[ai].kind) ? this.ev[ai] : undefined;
      const name = again?.kind === 'ability' ? this.ev[ai + 1]?.attack ?? this.ev.slice(ai + 1).find(x => x.kind === 'attack')?.attack : again?.attack;
      const j = again ? labels.indexOf(`Attack again: ${name}`) : -1;
      if (j >= 0) { idx = [j]; this.i = ai; this.open(this.actionEnd(ai)); this.res.actions++; } else idx = [labels.length - 1];
    } else if (/the rest are discarded/.test(ch.prompt) && this.window.some(x => x.kind === 'discard' && x.cards?.length)) {
      // Explorer's Guidance: the log names the discarded cards; the ones kept are the others (drawn face down).
      const gone = this.window.filter(x => x.kind === 'discard').flatMap(x => x.cards ?? []);
      const keep = labels.map((_, j) => j).filter(j => {
        const k = gone.indexOf(baseName(labels[j]));
        if (k < 0) return true;
        gone.splice(k, 1);
        return false;
      });
      idx = keep.slice(0, ch.max);
    } else {
      // Search, discard, target...: the options the lines name, as many as the question allows.
      // Only the lines of the question's own sort: a discard question reads the discard lines, a search the cards found...
      const sort = DISCARDS.has(ch.kind) ? DISCARD_LINES : FIND_KINDS.has(ch.kind) ? FOUND : TARGET_LINES;
      // Energy an attack discards from the player's own Pokémon (Bellowing Thunder): "- 2 cards were discarded from
      // Player's Raging Bolt ex." with the cards listed. Not the Knocked Out Pokémon's cards (the other player's).
      const fromMons = ch.kind === 'energy' && /discard/i.test(ch.prompt)
        ? this.window.slice(1).filter(x => x.kind === 'discardedFromMon' && pid(x.targetOwner) === ch.player && x.cards?.length) : [];
      if (fromMons.length) {
        for (const x of fromMons) {
          for (const n of x.cards ?? []) {
            if (!n || idx.length >= ch.max) continue;
            const j = labels.findIndex((l, k) => !idx.includes(k) && l.startsWith(`${n} on ${x.target} (`));
            // The log can list it under another of the player's Pokémon (t3aP: a Psychic Energy attached to Mega Kangaskhan
            // ex, listed as discarded from Teal Mask Ogerpon ex): the Energy of that name on any of them.
            const any = j >= 0 ? j : labels.findIndex((l, k) => !idx.includes(k) && l.startsWith(`${n} on `));
            if (any >= 0) idx.push(any);
          }
        }
      }
      for (const m of this.mentions.filter(x => sort.has(x.kind) && !fromMons.length)) {
        const n = m.name;
        if (idx.length >= ch.max) break;
        let j = takeName(n, m.line);
        if (j < 0 && UID_KINDS.has(ch.kind) && this.swapIn(ch, n, idx)) { labels.splice(0, labels.length, ...ch.options.map(o => o.label)); j = takeName(n); }
        if (j >= 0) this.mentions.splice(this.mentions.indexOf(m), 1);
      }
      if (idx.length < ch.min) {
        const named = this.window.slice(1).flatMap(namesOf);
        // Cards put face down on top of the deck (Ciphermaniac's Codebreaking) are never named either.
        const hidden = /on top\b/i.test(ch.prompt) || this.window.some(x => ['drawHidden', 'cardAddedHidden'].includes(x.kind) || (x.kind === 'discard' && !x.cards?.length));
        if (!named.length && !hidden && ch.kind !== 'discard') this.stop('no option', e, `the simulator must pick ${ch.min} but the log shows none picked`, ch);
        if (ch.kind === 'search' && named.length) this.stop('no option', e, `the log's choice isn't among the options (it names ${named.join(', ')})`, ch);
        // A pick the log doesn't show (a face-down discard): the cards the player doesn't play later first, so a hidden
        // discard doesn't throw away the Ultra Ball the log plays three turns on.
        const later = new Map<string, number>();
        for (const x of this.ev.slice(this.i)) if (pid(x.player) === ch.player && !x.sub && x.card) later.set(x.card, (later.get(x.card) ?? 0) + 1);
        const order = labels.map((_, j) => j).filter(j => !idx.includes(j)).sort((a, b) => (later.get(baseName(labels[a])) ?? 0) - (later.get(baseName(labels[b])) ?? 0));
        for (const j of order) if (idx.length < ch.min) idx.push(j);
      }
    }
    this.pick(idx);
  }
}
