// Replays parsed log events into a sequence of board snapshots.
import type { LogEvent, ParsedLog, Spot } from './parser';
import { canPay, effectText, energyOn, energyOfType, givesType, lookup, nameKey, pokemon, trainer } from './cards';
import { abilityNeedsEnergy, attackLock, attackShield, boostedTypes, defenderEffect, evolvesSameTurn, returnsToHand } from './effects';
import { deepCopy } from './copy';

export interface Mon {
  uid: number;
  name: string;
  line: string[];        // evolution history, base first
  energy: string[];
  tools: string[];
  damage: number;
  enteredTurn: number;   // global half-turn (seq) it entered play or last evolved
  /** The set id a line printed for its top card ("me4_100"). A later line naming another printing means another copy. */
  print?: string;
  status?: string;       // Asleep, Confused or Paralyzed on the Active; cleared when it leaves the Active Spot or evolves
  /** Poisoned and Burned: markers that stay beside `status` (rulebook p. 15) and clear the same way. */
  markers?: string[];
  /** The half-turn (seq) it was Paralyzed in: Paralysis ends at the Checkup after its owner's next turn. */
  paralyzedSeq?: number;
  /**
   * An attack it can't use on its owner's next turn ("During your next turn, this Pokémon can't use Mega Brave"; no
   * `attack`: every attack). `pending` while that turn hasn't started; then it holds for that turn and is dropped at the
   * start of the next. Cleared, like a Special Condition, when it leaves the Active Spot or evolves.
   */
  lock?: { attack?: string; pending: boolean };
  /** The half-turn (seq) this Pokemon last used a once-per-turn Ability, so a second use that turn is another copy's. */
  abilityUsed?: number;
  /**
   * "During your opponent's next turn, prevent all damage from attacks done to this Pokémon" (Chaos Crawler): the
   * half-turn it was used on. It holds during the next half-turn (seq + 1); leaving the Active Spot or evolving ends it.
   */
  shield?: { seq: number; effects: boolean };
  /**
   * Set on the Defending Pokemon by an attack in half-turn `seq`, for its owner's next turn (seq + 1): its attacks do
   * `less` less damage (Growl), and it can't retreat (Bind Down). Leaving the Active Spot or evolving ends it.
   */
  weak?: { seq: number; less: number };
  noRetreat?: number;
  /** The half-turn it last moved up to the Active Spot by a switch or promotion. */
  upSeq?: number;
}

/**
 * A correction the replay made because a later line proved the board wrong: a card leaving a hand that didn't have it
 * (a draw the replay missed), or a guess about which of two same-named Pokemon a line meant. The log check lists them.
 */
export interface BoardFix { line: number; player: string; kind: 'hand' | 'copy' | 'owner'; text: string }

export interface Side {
  name: string;
  active: Mon | null;
  bench: Mon[];
  prizesLeft: number;
  handKnown: string[];   // named cards we know are in hand
  /**
   * Of handKnown, the cards the other player saw go into this hand: found by a search that reveals them, brought back
   * from the board or the discard pile, or shown by a revealed hand. The log names the exporter's own draws and Prize
   * cards too, which the other player never saw; those are the rest of handKnown. Always within handKnown.
   */
  handPublic?: string[];
  handUnknown: number;   // cards in hand we can't name
  deck: number;          // approximate
  discard: string[];
  /** For each card name, the most copies ever seen at once outside the deck: a floor for the deck list. */
  seen: Record<string, number>;
  prizeCardsSeen: string[];
  supporterPlayed: boolean;
  energyAttached: boolean;
}

export interface Snapshot {
  eventIdx: number;      // last applied event (-1 = before start)
  turn: number;          // turn player's own turn number
  seq: number;           // global half-turn counter
  turnPlayer?: string;
  stadium?: { name: string; owner: string };
  sides: Record<string, Side>;
  winner?: string;
  /** Corrections made while applying this snapshot's event. */
  fixes?: BoardFix[];
  /**
   * Pokemon in play the log named ambiguously: the replay picked one of several same-named copies that weren't alike
   * (which one an Energy, a hit or an Evolution went to) and no later line settled it. "Owner: Name" each. While any
   * is listed, the board is uncertain: shown as such in the review and kept out of training.
   */
  unsure?: string[];
  /** For each doubted Pokemon (by uid), the copies it may have been confused with, in play or not. */
  unsureTwins?: Record<number, number[]>;
  /** For each doubted Pokemon (by uid), the log lines its doubt began at and why ('hit:damage', 'evolve:evolve'...). */
  unsureFrom?: Record<number, { line: number; why: string }[]>;
  /**
   * A known TCG Live bug changed this board: notes on Pokemon in play that took damage the card rules forbid (Poison
   * counters on a Pokemon with Energy under Festival Grounds). The board keeps what the log shows, since that is the
   * game that was played; the review flags the turn and training leaves it out (practice is for real-life rules).
   */
  liveBug?: string[];
}

let uidSeq = 1;
const isEnergy = (c: string) => lookup(c)?.s === 'E' || /energy$/i.test(c);
export const isSupporter = (c: string) => trainer(c)?.k === 'Supporter';

function newSide(name: string): Side {
  return {
    name, active: null, bench: [], prizesLeft: 6, handKnown: [], handUnknown: 0, deck: 60,
    discard: [], seen: {}, prizeCardsSeen: [], supporterPlayed: false, energyAttached: false,
  };
}

const clone = (s: Snapshot): Snapshot => deepCopy(s);

/** False when the hand as replayed doesn't hold the card (no named copy, no unknown card): a draw the replay missed. */
function removeFromHand(side: Side, card: string): boolean {
  const i = side.handKnown.indexOf(card);
  if (i >= 0) side.handKnown.splice(i, 1);
  else if (side.handUnknown > 0) side.handUnknown--;
  else return false;
  return true;
}

function allMons(side: Side): Mon[] {
  return side.active ? [side.active, ...side.bench] : [...side.bench];
}

/** Card text that puts cards attached to a Pokemon into the hand (Ninja Spinner, Energy Loop, Wally's Compassion). */
const TO_HAND_OFF_MON = /(energy|cards?) attached to (this|that|1 of your|each of your|your) pok[eé]mon (in)?to your hand/i;

/** What tells same-named copies apart on the board: two copies alike in all of it are interchangeable. */
export const monState = (m: Mon) => `${m.damage}|${[...m.energy].sort().join('+')}|${[...m.tools].sort().join('+')}`;

/** The printings the line being replayed names (LogEvent.prints). */
let linePrints: Record<string, string[]> = {};
/** The one printing of `name` the line names: none when it names no printing, or two (one copy switching with another). */
const printFor = (name: string) => { const ids = [...new Set(linePrints[nameKey(name)])]; return ids.length === 1 ? ids[0] : undefined; };
/** The copies a line can mean by the printing it names: not those known to be another printing. All of them when that
 *  would leave none. */
function ofPrint(pool: Mon[]): Mon[] {
  const left = pool.filter(m => { const id = printFor(m.name); return !id || !m.print || m.print === id; });
  return left.length ? left : pool;
}

/** The Active shares the name but is another printing than the line's, and a Benched copy is that printing. */
function benchedPrint(side: Side, name: string): boolean {
  const id = printFor(name);
  return !!id && !!side.active?.print && side.active.print !== id && side.bench.some(m => m.name === name && m.print === id);
}

/** The copies each event picked one of by name alone, when they weren't alike (see `unsure` in replayOnce). */
let picks: { pool: Mon[]; why: string }[] = [];
/** Why a pick was a guess: 'name' (a line named the Pokemon alone), 'promote', 'ability', 'switch' (Energy Switch's source), 'evolve', 'hit' (a Benched copy took damage). */
const guessed = (all: Mon[], why = 'name') => { const pool = ofPrint(all); if (pool.length > 1 && new Set(pool.map(monState)).size > 1) picks.push({ pool, why }); };

/**
 * Every other pick among unlike copies (which Benched copy moved up, used an Ability, took a hit, gave up Energy Switch's
 * Energy, or a line named by name alone) can be replayed on each other copy too, as attachments are (see replay). Keyed
 * `${event index}#${n}`, n counting the event's picks. pickHints: the copy a key is replayed on; pickSettled: keys a later
 * line settled (no other copy explains the log as well); pickLog: this run's picks and their other copies.
 */
let pickHints = new Map<string, number>();
let pickSettled = new Set<string>();
let pickLog: { key: string; chosen: number; others: number[]; families: string[] }[] = [];
let pickIdx = -1;
let pickN = 0;
/** The copy to use of `pool` (the replay's own choice `chosen`, unless a replay world says otherwise); flags the guess. */
function choose(all: Mon[], first: Mon, why = 'name'): Mon {
  const pool = ofPrint(all);
  const chosen = pool.includes(first) || !all.includes(first) ? first : pool[0];
  if (pool.length < 2 || new Set(pool.map(monState)).size < 2 || !pool.includes(chosen)) { guessed(pool, why); return chosen; }
  const key = `${pickIdx}#${pickN++}`;
  const h = pickHints.get(key);
  const use = (h !== undefined ? pool.find(m => m.uid === h) : undefined) ?? chosen;
  if (pickSettled.has(key)) return use;
  if (h === undefined) pickLog.push({ key, chosen: chosen.uid, others: pool.filter(m => m !== chosen).map(m => m.uid), families: [...new Set(pool.map(m => m.line[0]))] });
  guessed(pool, why);
  return use;
}

/**
 * plain: flag a guess but leave replaying other copies to the caller (attachments, see replay). can: the copies the line
 * can mean, when the rules leave some out; ignored when it leaves out every copy.
 */
function findMon(side: Side, name: string, spot?: Spot, plain = false, can: (m: Mon) => boolean = () => true): Mon | undefined {
  // A spot doesn't outrank a printing: when the Active is another printing than the line's, a Benched copy is meant.
  const otherPrint = side.active?.name === name && !ofPrint(allMons(side).filter(m => m.name === name)).includes(side.active);
  if (spot !== 'bench' && side.active?.name === name && !otherPrint) {
    if (spot) return side.active;
    const pool = allMons(side).filter(m => m.name === name);
    if (plain) { guessed(pool); return side.active; }
    return choose(pool, side.active);
  }
  if (spot !== 'active' || otherPrint) {
    const all = ofPrint(side.bench.filter(b => b.name === name)).sort((a, b) => a.enteredTurn - b.enteredTurn);
    const m = all.some(can) ? all.filter(can) : all;
    if (m.length) {
      if (plain) { guessed(m); return m[0]; }
      return choose(m, m[0]);
    }
  }
  return allMons(side).find(m => m.name === name);
}

function makeMon(name: string, seq: number): Mon {
  const print = printFor(name);
  return { uid: uidSeq++, name, line: [name], energy: [], tools: [], damage: 0, enteredTurn: seq, ...(print ? { print } : {}) };
}

function knockOut(side: Side, mon: Mon) {
  side.discard.push(...mon.line, ...mon.energy, ...mon.tools);
  if (side.active?.uid === mon.uid) side.active = null;
  else side.bench = side.bench.filter(b => b.uid !== mon.uid);
}

function promote(side: Side, name?: string) {
  if (!name) return;
  const pool = side.bench.filter(b => b.name === name);
  if (!pool.length) return;
  const i = side.bench.indexOf(choose(pool, pool[0], 'promote'));
  const [m] = side.bench.splice(i, 1);
  if (side.active) { clearConditions(side.active); side.active.lock = undefined; side.active.shield = undefined; side.bench.push(side.active); }
  side.active = m;
}

/** Cards visible outside the deck right now (hand we know, board, discard, own Stadium). */
/** Poisoned and Burned are markers beside the one of Asleep, Confused or Paralyzed a Pokémon can have. */
export function setCondition(m: Mon, cond: string, seq: number) {
  if (cond === 'Poisoned' || cond === 'Burned') { if (!m.markers?.includes(cond)) m.markers = [...(m.markers ?? []), cond]; return; }
  m.status = cond;
  m.paralyzedSeq = cond === 'Paralyzed' ? seq : undefined;
}
export function endCondition(m: Mon, cond: string) {
  if (m.status === cond) { m.status = undefined; m.paralyzedSeq = undefined; }
  if (m.markers) { m.markers = m.markers.filter(x => x !== cond); if (!m.markers.length) m.markers = undefined; }
}
/** Leaving the Active Spot or evolving removes every Special Condition. */
export function clearConditions(m: Mon) { m.status = undefined; m.markers = undefined; m.paralyzedSeq = undefined; m.weak = undefined; m.noRetreat = undefined; }
/** Whether a Pokémon has this Special Condition. */
export const hasCondition = (m: Mon, cond: string) => m.status === cond || !!m.markers?.includes(cond);

export function visibleCounts(side: Side, stadium?: Snapshot['stadium']): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (c: string) => { if (c !== '(card)') out[c] = (out[c] ?? 0) + 1; };
  side.handKnown.forEach(add);
  for (const m of allMons(side)) { m.line.forEach(add); m.energy.forEach(add); m.tools.forEach(add); }
  side.discard.forEach(add);
  side.prizeCardsSeen.forEach(c => { if (!out[c]) add(c); });
  if (stadium?.owner === side.name) add(stadium.name);
  return out;
}

/** Does this action evolve a Pokémon with a card from the deck (Salvatore, Grand Tree), not from the hand (Rare Candy)? */
export function evolvesFromDeck(parent: LogEvent | undefined): boolean {
  return !!parent?.card && /search (?:your|their) deck/i.test(effectText(parent.card, parent.attack));
}

/** Where did an energy in an "attached" sub-line come from? Uses the card text of the parent action. */
export function attachSource(parent: LogEvent | undefined): 'hand' | 'deck' | 'discard' | 'move' | 'unknown' {
  if (!parent?.card) return 'unknown';
  // "When you play this Pokémon from your hand" (Ruler's Roar) and "if you played Canari from your hand" (Frilled Generator)
  // say where another card came from, not the one attached.
  const t = effectText(parent.card, parent.attack).toLowerCase().replace(/\b(?:when|if) you play(?:ed)? [^.,]*? from your hand/, '');
  if (/\bmove\b/.test(t)) return 'move';
  if (/from your discard pile/.test(t)) return 'discard';
  if (/from your hand/.test(t)) return 'hand';
  if (/search your deck|from your deck|top \d+ cards of your deck/.test(t)) return 'deck';
  return 'unknown';
}

/**
 * Whose Pokemon a damage-counter move ("X moved 3 damage counters from X's A to X's B") lands on. The log names the mover
 * as both owners, so card text decides: "to 1 of your opponent's Pokémon" (Adrena-Brain) means the other player's
 * Pokemon; otherwise the named owner stands. `lastTop` is the action line the move belongs to.
 */
export function counterMoveTargetOwner(e: LogEvent, lastTop: LogEvent | undefined, players: string[]): string | undefined {
  const text = lastTop?.card ? effectText(lastTop.card, lastTop.attack) : '';
  const toOpp = /damage counters? from 1 of your Pok[eé]mon to 1 of your opponent's Pok[eé]mon/i.test(text);
  return toOpp ? players.find(n => n !== e.player) : e.targetOwner;
}

/**
 * The text of an attack a Pokemon used: its own, or one of its owner's Benched Pokemon's when an Ability lends it those
 * ("This Pokémon can use the attacks of any of your Benched Pokémon": Mew ex's Memory Helix). Undefined if neither has it.
 */
export function attackText(sd: Side, name: string, attack: string): string | undefined {
  const own = pokemon(name)?.at.find(a => a.n === attack);
  if (own) return own.t ?? '';
  if (!pokemon(name)?.ab?.some(x => /can use the attacks of any of your Benched Pok[eé]mon/i.test(x.t))) return undefined;
  for (const b of sd.bench) { const x = pokemon(b.name)?.at.find(a => a.n === attack); if (x) return x.t ?? ''; }
  return undefined;
}

/**
 * Is this damage-counter line the Stadium's own trigger ("Risky Ruins was activated." just above it): a Stadium that
 * damages Pokemon put onto the Bench? Only then is the target the Pokemon just benched. Poison at Checkup, attacks and
 * Abilities place counters through other lines.
 */
function stadiumBenchTrigger(e: LogEvent, before: Snapshot, prev: LogEvent | undefined): boolean {
  if (e.attack || !before.stadium || prev?.kind !== 'activated' || prev.card !== before.stadium.name) return false;
  return /onto their Bench.*place \d+ damage counters on that Pok[eé]mon/i.test(trainer(before.stadium.name)?.t ?? '');
}

/**
 * Whose Pokemon a "X put 2 damage counters on Y's P" line means. Under Risky Ruins TCG Live names the Stadium's owner as
 * Y, even when P is the Pokemon the other player just put on their Bench ("Me put 2 damage counters on Opp's Munkidori"
 * for Me's Munkidori). So: for the Stadium's trigger line, the placer's own Pokemon of that name that came into play this
 * turn; else Y's, if Y has one; else the other player's. `before` is the board before the line; `prev` the line above it.
 */
export function damageCountersOwner(e: LogEvent, before: Snapshot, events: LogEvent[], parent?: LogEvent): string | undefined {
  const prev = events[e.idx - 1];
  const named = e.targetOwner && before.sides[e.targetOwner];
  const placer = e.player && before.sides[e.player];
  const copies = (sd: Side | undefined | '') => (sd && e.target ? allMons(sd).filter(m => m.name === e.target).length : 0);
  const has = (sd: Side | undefined | '') => copies(sd) > 0;
  if (stadiumBenchTrigger(e, before, prev) && placer && placer !== named && placer.bench.some(m => m.name === e.target && m.enteredTurn === before.seq)) return e.player;
  const other = Object.keys(before.sides).find(n => n !== e.targetOwner);
  // The line can name the placer's side for the other player's Pokemon (Phantom Dive, Cursed Blast, Freezing Shroud), so
  // the card text of the action above it decides where it can go.
  const text = e.sub && parent?.card ? effectText(parent.card, parent.attack) : '';
  if (/both yours and your opponent's/i.test(text) && /\beach\b/i.test(text)) {
    // One counter on each Pokemon (Freezing Shroud): a name that comes up again goes to the next copy, the named side's
    // copies first, then the other side's.
    let seen = 0;
    for (let j = e.idx - 1; j >= 0 && events[j].sub && events[j].kind === 'damageCounters'; j--) if (events[j].target === e.target) seen++;
    if (seen >= copies(named) && other && seen < copies(named) + copies(before.sides[other])) return other;
    if (has(named)) return e.targetOwner;
  } else if (parent?.player && /damage counters? on (?:\d+ of |each of )?your opponent's/i.test(text) && !/on (?:\d+ of |each of )?your (?:Benched )?Pok/i.test(text)) {
    const opp = Object.keys(before.sides).find(n => n !== parent.player);
    if (opp && has(before.sides[opp])) return opp;
  }
  if (has(named)) return e.targetOwner;
  return other && has(before.sides[other]) ? other : e.targetOwner;
}

/**
 * Which copy an ambiguous attachment went to, by event index (the Pokemon's uid). The log says "attached X to Mega Absol
 * ex on the Bench" even with two benched Mega Absol ex; the cards listed as discarded when one is Knocked Out show which
 * copy really had which Energy, and a second pass of the replay attaches them there.
 */
type AttachHints = Map<number, number>;

/**
 * TCG Live's damage breakdown under an attack that counts attached Energy ("N attached Energy: X damage"), for attacks
 * whose text counts the Energy on this Pokemon or on both Active Pokemon (Myriad Leaf Shower): the count the line gives
 * and the one board `s` (the board as the line comes) gives. `top` is the attack line the breakdown belongs to. Used by
 * worlds.ts to rule out other boards; the replay's own fix is in replayOnce's 'info' case.
 */
export function breakdownEnergy(e: LogEvent, top: LogEvent | undefined, s: Snapshot): { side: Side; mon: Mon; counted: number; want: number } | undefined {
  const n = e.kind === 'info' && /damage breakdown/i.test(e.raw) ? /\b(\d+) attached Energy:/i.exec(e.raw) : null;
  const at = n && top?.kind === 'attack' && top.player ? s.sides[top.player] : undefined;
  const mon = at?.active && at.active.name === top?.card ? at.active : undefined;
  if (!n || !at || !mon || !top?.attack) return undefined;
  const text = effectText(mon.name, top.attack);
  const both = /each energy attached to both active pok[eé]mon/i.test(text);
  const foe = both && top.targetOwner ? s.sides[top.targetOwner]?.active : undefined;
  const want = both ? (foe ? mon.energy.length + foe.energy.length : undefined)
    : /each energy attached to this pok[eé]mon/i.test(text) ? mon.energy.length : undefined;
  return want === undefined ? undefined : { side: at, mon, counted: +n[1], want };
}

export function replay(parsed: ParsedLog): Snapshot[] {
  let hints: AttachHints = new Map();
  let r = replayOnce(parsed, hints);
  for (let pass = 0; pass < 3 && r.found.size; pass++) {
    hints = new Map([...hints, ...r.found]);
    r = replayOnce(parsed, hints);
  }
  // Each Energy or Tool attached to one of several unlike same-named copies: replay it on each other copy too. A later
  // line one world can't explain (a retreat cost or Knock Out list the copy doesn't hold, an attack its Energy can't pay,
  // an Ability that needs Energy it lacks) rules that world out. When only one world explains the log the pick is
  // settled; when several do, it stays a guess and the board stays uncertain.
  const settled = new Set<number>();
  for (const idx of r.ambiguous.filter(a => a.unlike).map(a => a.idx)) {
    if (hints.has(idx)) continue;
    const a = r.ambiguous.find(x => x.idx === idx);
    if (!a) continue;
    const alts = a.others.map(o => ({ o, r: replayOnce(parsed, new Map([...hints, [idx, o]]), settled) }));
    const best = Math.min(...alts.map(x => x.r.conflicts));
    if (best > r.conflicts) settled.add(idx);
    else if (best < r.conflicts) {
      // Any world that explains more beats the replay's pick; when several tie, take the first (it stays a guess: the
      // board stays uncertain, as the copies differ).
      const win = alts.find(x => x.r.conflicts === best)!;
      hints = new Map([...hints, [idx, win.o]]);
      r = win.r;
    }
  }
  if (settled.size) r = replayOnce(parsed, hints, settled);
  // The other picks among unlike copies (see choose) the same way: each other copy is replayed, and the copy that alone
  // explains the log best is settled. A tie stays a guess (on the first copy that explains it best).
  const pk: PickWorld = { hints: new Map(), settled: new Set() };
  const tried = new Set<string>();
  for (let round = 0; round < MAX_PICK_ROUNDS; round++) {
    const todo = r.picked.filter(p => !tried.has(p.key)).slice(0, MAX_PICKS - tried.size);
    if (!todo.length) break;
    let changed = false;
    for (const p of todo) {
      tried.add(p.key);
      // Only lines about the picked Pokemon's family count: a world that happens to explain some unrelated line better
      // (a knock-on of the change elsewhere) proves nothing about this pick.
      const about = (x: typeof r) => x.conflictLog.filter(c => c.families.some(f => p.families.includes(f))).length;
      const here = about(r);
      const alts = p.others.map(o => ({ o, r: replayOnce(parsed, hints, settled, { hints: new Map([...pk.hints, [p.key, o]]), settled: pk.settled }) }))
        .map(x => ({ ...x, n: about(x.r) }));
      const best = Math.min(here, ...alts.map(x => x.n));
      const winners = alts.filter(x => x.n === best);
      if (here > best) {
        pk.hints.set(p.key, winners[0].o);
        if (winners.length === 1) pk.settled.add(p.key);
        // Later picks are judged against the board with this one moved.
        r = winners[0].r;
        changed = true;
      } else if (!winners.length) { pk.settled.add(p.key); changed = true; }
    }
    if (changed) r = replayOnce(parsed, hints, settled, pk);
  }
  return r.snaps;
}

/** At most this many picks per game are replayed on their other copies, over at most this many rounds (a pick can only
 *  show up once an earlier one moved). */
const MAX_PICKS = 200;
const MAX_PICK_ROUNDS = 3;

interface PickWorld { hints: Map<string, number>; settled: Set<string> }

function replayOnce(parsed: ParsedLog, hints: AttachHints, settled: Set<number> = new Set(), pk: PickWorld = { hints: new Map(), settled: new Set() }): { snaps: Snapshot[]; found: AttachHints; ambiguous: { idx: number; card: string; chosen: number; others: number[]; unlike: boolean }[]; conflicts: number; picked: typeof pickLog; conflictLog: { idx: number; families: string[] }[] } {
  uidSeq = 1;
  pickHints = pk.hints;
  pickSettled = pk.settled;
  pickLog = [];
  const picked = pickLog;
  const found: AttachHints = new Map();
  /** Attachments to one of several same-named Pokemon in the same spot: the copy the replay chose, and the others. */
  const ambiguous: { idx: number; card: string; chosen: number; others: number[]; unlike: boolean }[] = [];
  /** Lines the board can't explain as it stands (see replay): fewer means a likelier world. */
  let conflicts = 0;
  /** Each of those lines, with the Pokemon families (first Stage) it was about: a pick is judged only by lines about it. */
  const conflictLog: { idx: number; families: string[] }[] = [];
  /** The Pokemon that used the last Ability (see rightAbilityUser). */
  let abilityUser = -1;
  /** The Pokemon the last attach line put a card on. */
  let lastAttachUid = -1;
  const [p1, p2 = 'Opponent'] = parsed.players;
  let cur: Snapshot = { eventIdx: -1, turn: 0, seq: 0, sides: { [p1]: newSide(p1), [p2]: newSide(p2) } };
  const snaps: Snapshot[] = [clone(cur)];
  let lastTop: LogEvent | undefined;
  /** A Pokémon a "moved X's A to the Active Spot / Bench" line is putting in another's place; the next line names that one. */
  let swapIn: { side: string; card: string; spot: Spot } | undefined;
  // The Pokemon the current action has damaged so far (its main target, then each "X's P took N damage." line).
  let hit = { top: -1, uids: new Set<number>() };
  let pendingPrizes: Record<string, number> = {};
  let prizesSetAside = false;
  const side = (n?: string) => (n && cur.sides[n]) || undefined;
  let ev: LogEvent | undefined;
  /** uids of Pokemon picked by name alone among copies that weren't alike; dropped once no unlike copy is in play. */
  const unsure = new Set<number>();
  /** Which kinds of event made each of them unsure: a Knock Out list only settles attachments. */
  const unsureBy = new Map<number, Set<string>>();
  /** The copies each of them was picked among (twins even after one evolves). */
  const unsureWith = new Map<number, Set<number>>();
  /** The log lines (and why) each doubt began at. */
  const unsureFrom = new Map<number, { line: number; why: string }[]>();
  /** Pokemon (by uid) a TCG Live bug gave damage the rules forbid (see Snapshot.liveBug), and the note for each. */
  const liveBugs = new Map<number, string>();
  const conflict = (sd: Side | undefined, name: string) => {
    conflicts++;
    const fam = sd ? [...new Set(allMons(sd).filter(m => m.name === name).map(m => m.line[0]))] : [];
    conflictLog.push({ idx: ev?.idx ?? -1, families: fam.length ? fam : [name] });
  };
  const fix = (player: string, kind: BoardFix['kind'], text: string) => { (cur.fixes ??= []).push({ line: ev?.line ?? 0, player, kind, text }); };
  /** Takes a card out of the hand; if the replayed hand doesn't hold it, the player drew a card the replay missed. */
  const fromHand = (sd: Side, card: string) => {
    if (removeFromHand(sd, card)) return;
    sd.deck--;
    fix(sd.name, 'hand', `${card === '(card)' ? 'A card' : card} left ${sd.name}'s hand, which the replay counted as empty: a draw it missed.`);
  };
  /**
   * The log rarely says which of two same-named Pokemon a line means (which Mega Absol ex was switched in, which Munkidori
   * an Energy went to). When a later line proves the replay's pick wrong, fix the board then.
   */
  // An attack the Active can't pay for, while a Benched copy of it can: that copy is the one that was switched in.
  const rightAttacker = (sd: Side, name: string, attack: string, snap: Snapshot) => {
    const a = sd.active;
    const cost = pokemon(name)?.at.find(x => x.n === attack)?.c;
    // Only a copy that came up since its owner's last turn: the line that brought it up named it ambiguously.
    if (!a || a.name !== name || cost === undefined || (a.upSeq ?? -9) < snap.seq - 1) return;
    const boost = boostedTypes(allMons(sd), snap.stadium);
    if (canPay(cost, energyOn(a), boost)) return;
    const i = sd.bench.findIndex(b => b.name === name && canPay(cost, energyOn(b), boost));
    if (i < 0) return;
    const other = sd.bench[i];
    sd.bench[i] = a; sd.active = other;
    other.status = a.status; other.markers = a.markers; other.paralyzedSeq = a.paralyzedSeq; other.lock = a.lock; other.shield = a.shield;
    clearConditions(a); a.lock = undefined; a.shield = undefined;
    fix(sd.name, 'copy', `${name} used ${attack} without the Energy for it, so the Active was the other ${name}: swapped them.`);
  };
  // An attack: fix which copy used it, then remember what it does to the attacker on later turns.
  const attacked = (sd: Side, name: string, attack: string, snap: Snapshot) => {
    const cost = pokemon(name)?.at.find(x => x.n === attack)?.c;
    if (sd.active?.name === name && cost !== undefined && !canPay(cost, energyOn(sd.active), boostedTypes(allMons(sd), snap.stadium))) conflict(sd, name);
    rightAttacker(sd, name, attack, snap);
    const a = sd.active?.name === name ? sd.active : undefined;
    const text = attackText(sd, name, attack);
    if (!a || text === undefined) return;
    // "During your next turn, this Pokémon can't use ...".
    const lock = attackLock(text);
    if (lock) a.lock = { ...lock, pending: true };
    // "During your opponent's next turn, prevent all damage from attacks done to this Pokémon".
    const shield = attackShield(text);
    if (shield) a.shield = { seq: snap.seq, ...shield };
    // "During your opponent's next turn, the Defending Pokémon ..." (Growl, Bind Down).
    const fx = defenderEffect(text);
    const foe = Object.values(snap.sides).find(x => x !== sd)?.active;
    if (fx && foe) {
      if (fx.less) foe.weak = { seq: snap.seq, less: fx.less };
      if (fx.noRetreat) foe.noRetreat = snap.seq;
    }
  };
  // A once-per-turn Ability that needs Energy on its own Pokemon (Adrena-Brain: "if this Pokémon has any Darkness Energy
  // attached"): it was a copy that hasn't used it this turn and has that Energy. If none has it but a copy holds a spare
  // one, the Energy was attached to the wrong copy: move one over.
  const rightAbilityUser = (sd: Side, name: string, ability: string, snap: Snapshot) => {
    abilityUser = -1;
    const copies = allMons(sd).filter(m => m.name === name);
    if (!copies.length) return;
    const abText = pokemon(name)?.ab?.find(x => x.n === ability)?.t ?? '';
    // "When you play this Pokémon from your hand onto your Bench" (Ruler's Roar): the copy just played.
    if (/when you play this pok[eé]mon from your hand/i.test(abText)) {
      const just = sd.bench.filter(m => m.name === name && m.enteredTurn === snap.seq && m.line.length === 1).pop();
      if (just) { just.abilityUsed = snap.seq; abilityUser = just.uid; return; }
    }
    const once = /once during your turn/i.test(abText);
    const fresh = once ? copies.filter(m => m.abilityUsed !== snap.seq) : copies;
    const need = abilityNeedsEnergy(name, ability);
    if (!once && !need) return;
    const has = (m: Mon) => !need || energyOfType(m, need).length > 0;
    let user = fresh.find(has);
    if (!user && need && fresh.length) {
      conflict(sd, name);
      const count = (m: Mon) => m.energy.filter(en => givesType(m, en, need!)).length;
      const donor = copies.filter(m => count(m) >= 2).sort((x, y) => count(y) - count(x))[0];
      if (donor) {
        user = fresh[0];
        const en = donor.energy.find(x => givesType(donor, x, need))!;
        donor.energy.splice(donor.energy.indexOf(en), 1);
        user.energy.push(en);
        fix(sd.name, 'copy', `${name} used ${ability}, which needs ${en} on it, so one ${en} attached to the other ${name} was on this one: moved it.`);
      } else {
        fix(sd.name, 'copy', `${name} used ${ability} though no copy the replay shows meets its condition.`);
      }
    }
    let who = user ?? fresh[0] ?? copies[0];
    // Which of several copies that could have used it did is a guess (it matters when the Ability acts on its user).
    if (/this pok[eé]mon/i.test(abText)) who = choose(fresh.filter(has), who, 'ability');
    who.abilityUsed = snap.seq;
    abilityUser = who.uid;
  };

  for (const e of parsed.events) {
    // Each hand's named cards before the event, to tell which of them leave it.
    const knownBefore = Object.fromEntries(Object.entries(cur.sides).map(([n, sd]) => [n, [...sd.handKnown]]));
    const s = clone(cur);
    cur = s;
    ev = e;
    s.fixes = undefined;
    s.unsure = undefined;
    s.unsureTwins = undefined;
    s.unsureFrom = undefined;
    s.liveBug = undefined;
    picks = [];
    pickIdx = e.idx;
    linePrints = e.prints ?? {};
    pickN = 0;
    s.eventIdx = e.idx;
    const me = side(e.player);
    const named = e.cards ?? [];

    switch (e.kind) {
      case 'info': {
        // TCG Live's damage breakdown under an attack: "N attached Energy: X damage". For an attack that counts the
        // Energy on its own Pokemon (Teal Mask Ogerpon ex's Myriad Leaf Shower counts both Active Pokemon), a count the
        // replay's board doesn't give means an earlier pick put Energy on the wrong copy. The picks are replayed against
        // it (see replay); if the count is still off, the missing Energy is taken from the other copies and the board
        // is uncertain from the start of this turn.
        const n = /damage breakdown/i.test(e.raw) ? /\b(\d+) attached Energy:/i.exec(e.raw) : null;
        const at = lastTop?.kind === 'attack' ? side(lastTop.player) : undefined;
        const mon = at?.active && at.active.name === lastTop?.card ? at.active : undefined;
        if (n && at && mon && lastTop?.attack) {
          const text = effectText(mon.name, lastTop.attack);
          const both = /each energy attached to both active pok[eé]mon/i.test(text);
          const foeSide = both ? side(lastTop.targetOwner) : undefined;
          const foeMon = foeSide?.active;
          const want = both ? (foeMon ? mon.energy.length + foeMon.energy.length : undefined)
            : /each energy attached to this pok[eé]mon/i.test(text) ? mon.energy.length : undefined;
          if (want !== undefined && want !== +n[1]) {
            conflict(at, mon.name);
            const twins = at.bench.filter(m => m.name === mon.name);
            // Only when the other side's count can be trusted: a doubt about their Active could be the whole difference.
            const foeSure = !foeMon || !unsure.has(foeMon.uid);
            if (twins.length && foeSure) {
              // The Energy the Active holds most of: the kind its copies were being given.
              const kind = (from: Mon) => {
                const counts = new Map<string, number>();
                for (const c of mon.energy) counts.set(c, (counts.get(c) ?? 0) + 1);
                return [...from.energy].sort((x, y) => (counts.get(y) ?? 0) - (counts.get(x) ?? 0))[0];
              };
              let moved = 0;
              for (let short = +n[1] - want; short > 0; short--, moved++) {
                const donor = twins.filter(m => m.energy.length).sort((x, y) => y.energy.length - x.energy.length)[0];
                if (!donor) break;
                const c = kind(donor);
                donor.energy.splice(donor.energy.indexOf(c), 1);
                mon.energy.push(c);
              }
              for (let extra = want - +n[1]; extra > 0 && mon.energy.length; extra--, moved--) {
                const to = [...twins].sort((x, y) => x.energy.length - y.energy.length)[0];
                const c = kind(mon);
                mon.energy.splice(mon.energy.indexOf(c), 1);
                to.energy.push(c);
              }
              if (moved) fix(at.name, 'copy', moved > 0
                ? `${mon.name}'s ${lastTop.attack} counted ${n[1]} attached Energy, which the replay's board doesn't give: Energy on the other ${mon.name} was on this one.`
                : `${mon.name}'s ${lastTop.attack} counted ${n[1]} attached Energy, which the replay's board doesn't give: Energy on this ${mon.name} was on the other one.`);
              // The board is uncertain from the turn's start: earlier snapshots of this turn get the doubt now, so a later
              // line that settles it (a Knock Out list) clears it from them too.
              const label = `${at.name}: ${mon.name}`;
              for (let k = snaps.length - 1; k >= 0 && snaps[k].seq === s.seq; k--) {
                const sn = snaps[k];
                if (!sn.unsure?.includes(label)) (sn.unsure ??= []).push(label);
                (sn.unsureTwins ??= {})[mon.uid] = twins.map(t => t.uid);
                (sn.unsureFrom ??= {})[mon.uid] = [...(sn.unsureFrom?.[mon.uid] ?? []), { line: e.line, why: 'breakdown:info' }];
              }
              picks.push({ pool: [mon, ...twins], why: 'breakdown' });
            }
          }
        }
        break;
      }
      case 'suddenDeath':
        // Sudden Death: a new game, each side with a fresh deck and 1 Prize card (set aside here, not at the next turn).
        for (const n of Object.keys(s.sides)) s.sides[n] = { ...newSide(n), prizesLeft: 1, deck: 59 };
        s.stadium = undefined;
        pendingPrizes = {};
        prizesSetAside = true;
        break;
      case 'turn': {
        if (!prizesSetAside) { for (const sd of Object.values(s.sides)) sd.deck -= 6; prizesSetAside = true; }
        // The Checkup after a player's turn ends their Active's Paralysis if it was Paralyzed before that turn began.
        // TCG Live writes no line for it (2026-12-11).
        const ended = s.turnPlayer ? s.sides[s.turnPlayer]?.active : undefined;
        if (ended?.status === 'Paralyzed' && (ended.paralyzedSeq ?? -1) < s.seq) endCondition(ended, 'Paralyzed');
        s.turn = e.count!;
        s.seq = e.seq;
        s.turnPlayer = e.player;
        for (const sd of Object.values(s.sides)) { sd.supporterPlayed = false; sd.energyAttached = false; }
        // The player starting their turn: a lock set on their last turn holds now; one that held then is over.
        for (const m of me ? allMons(me) : []) {
          if (m.lock?.pending) m.lock.pending = false; else m.lock = undefined;
          if (m.shield && m.shield.seq < s.seq - 1) m.shield = undefined;
        }
        for (const sd of Object.values(s.sides)) for (const m of allMons(sd)) {
          if (m.weak && m.weak.seq < s.seq - 1) m.weak = undefined;
          if (m.noRetreat !== undefined && m.noRetreat < s.seq - 1) m.noRetreat = undefined;
        }
        break;
      }
      case 'openingHand':
        if (me) {
          me.deck -= e.count!;
          me.handKnown.push(...named);
          me.handUnknown += e.count! - named.length;
        }
        break;
      case 'mulligan':
        if (me) {
          me.deck += me.handUnknown + me.handKnown.length - 7;
          me.handKnown = []; me.handUnknown = 7;
        }
        break;
      case 'drawHidden':
        if (me) {
          const n = e.count ?? 1;
          me.deck -= n;
          me.handKnown.push(...named);
          me.handUnknown += Math.max(0, n - named.length);
        }
        break;
      case 'draw':
        if (me && e.card) {
          me.handKnown.push(e.card); me.deck--;
          // A card a search finds and shows: both players saw it.
          if (e.sub && revealsFound(lastTop?.card ? effectText(lastTop.card, lastTop.attack) : '')) (me.handPublic ??= []).push(e.card);
        }
        break;
      case 'drawToBench':
        if (me && e.card) {
          me.deck--;
          const m = makeMon(e.card, s.seq);
          if (e.spot === 'active' && !me.active) me.active = m; else me.bench.push(m);
        }
        break;
      case 'drawManyToBench':
        if (me) for (const c of named) { me.deck--; me.bench.push(makeMon(c, s.seq)); }
        break;
      case 'playToSpot':
        if (me && e.card) {
          fromHand(me, e.card);
          const m = makeMon(e.card, s.seq);
          if (e.spot === 'active') me.active = m; else me.bench.push(m);
        }
        break;
      case 'playStadium':
        if (me && e.card) {
          fromHand(me, e.card);
          if (s.stadium) side(s.stadium.owner)?.discard.push(s.stadium.name);
          s.stadium = { name: e.card, owner: me.name };
        }
        break;
      case 'playTrainer':
        // ("X played Grand Tree." with it in play uses its effect: no card leaves the hand.)
        if (me && e.card && s.stadium?.name !== e.card) {
          fromHand(me, e.card);
          me.discard.push(e.card);
          if (isSupporter(e.card)) me.supporterPlayed = true;
        }
        break;
      case 'attach': {
        const owner = side(e.targetOwner) ?? me;
        if (me && owner && e.card && e.target) {
          // An Ability that attaches to "this Pokémon" (Teal Dance): the copy that used it, whichever the line's spot names.
          const selfAttach = e.sub && lastTop?.kind === 'ability' && lastTop.card === e.target && lastTop.player === owner.name
            && /to this pok[eé]mon/i.test(effectText(lastTop.card, lastTop.attack));
          let user = selfAttach ? allMons(owner).find(m => m.uid === abilityUser && m.name === e.target) : undefined;
          // The line's spot says where that copy is: when the replay's pick sits elsewhere, the user was a copy in that spot
          // that hadn't used the Ability this turn (TCG Live writes the spot right: fullbench's instance ids agree).
          if (user && e.spot && (e.spot === 'active') !== (owner.active?.uid === user.uid)) {
            const inSpot = (e.spot === 'active' ? [owner.active] : owner.bench)
              .filter((m): m is Mon => !!m && m.name === e.target && m.uid !== user!.uid && m.abilityUsed !== s.seq);
            if (!inSpot.length) conflict(owner, e.target);
            else {
              const was = user;
              user = choose(inSpot, inSpot[0], 'ability');
              was.abilityUsed = undefined;
              user.abilityUsed = s.seq;
              abilityUser = user.uid;
            }
          }
          // No such Pokemon in the spot the line names: the replay has the wrong copy there (a later pick checks this).
          if (e.spot === 'active' ? owner.active?.name !== e.target : e.spot === 'bench' && !owner.bench.some(m => m.name === e.target)) conflict(owner, e.target);
          // A Pokémon holds one Tool: of same-named copies, a Tool goes to one without.
          const isTool = trainer(e.card)?.k === 'Pokémon Tool';
          const can = (m: Mon) => !isTool || !m.tools.length;
          let mon = user ?? findMon(owner, e.target, e.spot, true, can);
          const twins = mon && !user ? ofPrint((e.spot === 'active' ? [] : owner.bench).filter(m => m.name === e.target && can(m))).filter(m => m.uid !== mon!.uid) : [];
          const hinted = hints.has(e.idx) ? allMons(owner).find(m => m.uid === hints.get(e.idx)) : undefined;
          // A later line settled which copy it went to.
          if (hinted || settled.has(e.idx)) picks = [];
          if (mon && hinted && hinted.uid !== mon.uid) {
            fix(owner.name, 'copy', `${e.card} went to the other ${e.target}: the cards discarded when one was Knocked Out show which had it.`);
            mon = hinted;
            picks = [];
          } else if (mon && twins.length) ambiguous.push({ idx: e.idx, card: e.card, chosen: mon.uid, others: twins.map(m => m.uid), unlike: twins.some(t => monState(t) !== monState(mon!)) });
          if (!e.sub) {
            fromHand(me, e.card);
            if (isEnergy(e.card)) me.energyAttached = true;
          } else {
            const src = attachSource(lastTop);
            if (src === 'hand') fromHand(me, e.card);
            else if (src === 'discard') { const i = me.discard.lastIndexOf(e.card); if (i >= 0) me.discard.splice(i, 1); }
            else if (src === 'move') {
              // The line names only where the Energy went (Energy Switch): where it came from is a guess when several hold it.
              const holders = allMons(me).filter(m => m.uid !== mon?.uid && m.energy.includes(e.card!));
              const from = holders.length ? choose(holders, holders[0], 'switch') : undefined;
              if (from) from.energy.splice(from.energy.indexOf(e.card), 1);
            } else if (src === 'deck') me.deck--;
            else if (me.handKnown.includes(e.card)) removeFromHand(me, e.card);
            else me.deck--;
          }
          if (mon) { (isEnergy(e.card) ? mon.energy : mon.tools).push(e.card); lastAttachUid = mon.uid; }
        }
        break;
      }
      case 'evolve':
        if (me && e.card && e.from) {
          if (e.sub && evolvesFromDeck(lastTop)) me.deck--;
          else if (e.sub) removeFromHand(me, e.card);
          else fromHand(me, e.card);
          // Only a copy that has been in play since before this turn can evolve: when one copy is, there is no choice.
          const pool = ofPrint((e.spot === 'active' ? [me.active] : e.spot === 'bench' ? me.bench : allMons(me))
            .filter((m): m is Mon => !!m && m.name === e.from && (m.enteredTurn < s.seq || evolvesSameTurn(s.stadium, m.name, e.card!)))).sort((x, y) => x.enteredTurn - y.enteredTurn);
          const hinted = hints.has(e.idx) ? pool.find(m => m.uid === hints.get(e.idx)) : undefined;
          // With no spot named, the Active (if it is one of them) as before; otherwise the copy in play longest.
          let mon: Mon | undefined = hinted ?? (!e.spot && me.active && pool.includes(me.active) ? me.active : pool[0]);
          if (!mon) mon = findMon(me, e.from, e.spot);
          else if (hinted || settled.has(e.idx)) { /* settled by a later line (see replay) */ }
          else if (pool.length > 1) {
            guessed(pool, 'evolve');
            const others = pool.filter(m => m.uid !== mon!.uid);
            ambiguous.push({ idx: e.idx, card: e.card, chosen: mon.uid, others: others.map(m => m.uid), unlike: others.some(o => monState(o) !== monState(mon!)) });
          }
          if (mon) { mon.print = printFor(e.card); mon.name = e.card; mon.line.push(e.card); mon.enteredTurn = s.seq; clearConditions(mon); mon.lock = undefined; mon.shield = undefined; }
        }
        break;
      case 'devolve': {
        // Back to an earlier stage of its line; the Evolution cards' own line puts them in the hand.
        const sd = side(e.owner) ?? me;
        const mon = sd && e.from ? findMon(sd, e.from, e.spot) ?? findMon(sd, e.from) : undefined;
        const at = mon && e.card ? mon.line.lastIndexOf(e.card) : -1;
        if (mon && at >= 0) { mon.print = undefined; mon.line = mon.line.slice(0, at + 1); mon.name = e.card!; mon.enteredTurn = s.seq; clearConditions(mon); }
        break;
      }
      case 'retreat':
        if (me?.active && me.active.name === e.card) { clearConditions(me.active); me.active.lock = undefined; me.active.shield = undefined; me.bench.push(me.active); me.active = null; }
        break;
      case 'status':
        if (me?.active && e.card && e.target && me.active.name === e.card) setCondition(me.active, e.target, s.seq);
        break;
      case 'statusEnd':
        // "has recovered from all Special Conditions" (fullbench, under Festival Grounds): target 'all'.
        if (me?.active && e.card && e.target && me.active.name === e.card) {
          if (e.target === 'all') { me.active.status = undefined; me.active.markers = undefined; me.active.paralyzedSeq = undefined; } else endCondition(me.active, e.target);
        }
        break;
      case 'nowActive':
        if (me && e.card && (me.active?.name !== e.card || benchedPrint(me, e.card))) { promote(me, e.card); if (me.active) me.active.upSeq = s.seq; }
        break;
      case 'switch': {
        // "A was switched with B to become the Active Pokémon." Real logs name the new Active first (Pecharunt ex's
        // Subjugating Chains: "Mega Absol ex was switched with Yveltal", Yveltal was Active). Promote whichever of the two
        // is on the Bench while the other is Active, so a Special Condition on the next line lands on the right Pokemon.
        const owner = side(e.owner) ?? side(e.targetOwner);
        if (!owner) break;
        const benched = (n?: string) => !!n && owner.bench.some(b => b.name === n);
        const wasUp = owner.active?.uid;
        // Two printings of one name switching: the one coming up is the printing the Active isn't.
        const both = e.card === e.target && e.card ? linePrints[nameKey(e.card)] ?? [] : [];
        const incoming = both.filter(id => id !== owner.active?.print);
        if (e.card && both.length === 2 && incoming.length === 1) linePrints = { ...linePrints, [nameKey(e.card)]: incoming };
        if (benched(e.card) && owner.active?.name === e.target) promote(owner, e.card);
        else if (benched(e.target) && owner.active?.name === e.card) promote(owner, e.target);
        else if (benched(e.target)) promote(owner, e.target);
        if (owner.active && owner.active.uid !== wasUp) owner.active.upSeq = s.seq;
        break;
      }
      case 'ability': {
        // An attack with no damage line ("Mega Absol ex used Terminal Period.") parses as this kind too.
        if (!me || !e.card || !e.attack) break;
        if (attackText(me, e.card, e.attack) !== undefined) { attacked(me, e.card, e.attack, s); break; }
        rightAbilityUser(me, e.card, e.attack, s);
        break;
      }
      case 'attack': {
        if (me && e.card && e.attack) attacked(me, e.card, e.attack, s);
        const tgtSide = side(e.targetOwner);
        if (tgtSide && e.target) {
          const mon = findMon(tgtSide, e.target, 'active') ?? findMon(tgtSide, e.target);
          if (mon) { mon.damage += e.damage ?? 0; hit = { top: e.idx, uids: new Set([mon.uid]) }; }
        }
        break;
      }
      case 'damageCounters': {
        const prevEv = parsed.events[e.idx - 1];
        const owner = damageCountersOwner(e, cur, parsed.events, lastTop);
        const tgtSide = side(owner);
        // A Stadium that damages Pokemon put on the Bench (Risky Ruins) hits the copy that just came into play.
        const fresh = tgtSide?.bench.filter(m => m.name === e.target && m.enteredTurn === s.seq).pop();
        // An attack's extra damage ("- Opp's Drakloak took 110 damage.": no placer) hits a different Pokemon each line
        // (Trifrost: "110 damage to 3 of your opponent's Pokémon"; Jetting Blow's Benched Pokemon), so a name that was
        // already hit goes to another copy if there is one.
        if (lastTop && hit.top !== lastTop.idx) hit = { top: lastTop.idx, uids: new Set() };
        const unhit = e.sub && !e.player && tgtSide && e.target
          ? ofPrint(allMons(tgtSide).filter(m => m.name === e.target && !hit.uids.has(m.uid))).sort((x, y) => Number(x !== tgtSide.active) - Number(y !== tgtSide.active))
          : [];
        let spread = unhit[0];
        // The Active is the attack's main target, so a "took N damage" line on a name it shares is a Benched copy's: which
        // one is a guess when there are several.
        if (unhit.length > 1) spread = choose(lastTop?.kind === 'attack' && unhit[0] === tgtSide?.active ? unhit.slice(1) : unhit, spread, 'hit');
        // "Attach it to 1 of your Benched ... Pokémon ... place 2 damage counters on that Pokémon" (Sinister Surge).
        // Not a Stadium's trigger: Risky Ruins' text says "on that Pokémon" too, and meant the last Pokemon an Energy went
        // to (a second Applin benched under Risky Ruins put both hits on the first; the rules check caught it).
        const onThat = e.sub && lastTop?.card && !stadiumBenchTrigger(e, cur, prevEv) && /damage counters? on that pok[eé]mon/i.test(effectText(lastTop.card, lastTop.attack))
          && tgtSide ? allMons(tgtSide).find(m => m.uid === lastAttachUid && m.name === e.target) : undefined;
        // Counters an attack puts only on the Bench ("Put 6 damage counters on your opponent's Benched Pokémon": Phantom
        // Dive) go on a Benched copy, never the Active one of the same name (found by the simulator's rules check).
        const benchOnly = e.sub && e.player && !spread && !onThat && lastTop?.kind === 'attack' && lastTop.card && tgtSide && e.target
          && /counters? on (?:1 of )?your opponent's Benched Pok[eé]mon/i.test(effectText(lastTop.card, lastTop.attack))
          ? tgtSide.bench.filter(m => m.name === e.target) : [];
        // Each line is one Pokemon's counters ("a damage counter on Dreepy", then "5 damage counters on Dreepy": two Dreepy).
        const unhitBench = benchOnly.filter(m => !hit.uids.has(m.uid));
        const pool = unhitBench.length ? unhitBench : benchOnly;
        const benched = pool.length > 1 ? choose(pool, pool[0], 'hit') : pool[0];
        if (benched) hit.uids.add(benched.uid);
        const mon = onThat ?? spread ?? benched ?? (fresh && stadiumBenchTrigger(e, cur, prevEv) ? fresh : tgtSide && e.target ? findMon(tgtSide, e.target) : undefined);
        if (mon && e.sub && !e.player) hit.uids.add(mon.uid);
        if (mon && owner !== e.targetOwner) fix(owner!, 'owner', `The log puts ${e.target}'s damage counters on ${e.targetOwner}'s side, but the ${e.target} is ${owner}'s.`);
        if (mon) mon.damage += 10 * (e.count ?? 0);
        // Festival Grounds: a Pokemon with Energy can't be affected by Special Conditions, yet TCG Live kept Poisoning
        // one (fullbench jm0YLQFDQL56Ri5l; Avin confirmed it's a TCG Live bug, 2026-12-09).
        if (mon && !e.sub && /^(Poisoned|Burned)$/i.test(e.attack ?? '') && s.stadium?.name === 'Festival Grounds' && mon.energy.length) {
          liveBugs.set(mon.uid, `${owner}'s ${mon.name} took ${/^p/i.test(e.attack!) ? 'Poison' : 'Burn'} damage with Energy attached under Festival Grounds (line ${e.line})`);
        }
        break;
      }
      case 'moveCounters': {
        // The log names the mover as both owners. Card text decides: "to 1 of your opponent's Pokémon" (Adrena-Brain)
        // puts the counters on the other player's Pokemon; otherwise the named owner stands.
        const from = side(e.owner) ?? me;
        const to = side(counterMoveTargetOwner(e, lastTop, Object.keys(s.sides)));
        const n = 10 * (e.count ?? 0);
        // With two Pokemon of the same name, the counters can only come off one that has them.
        const src = from && e.card ? ofPrint(allMons(from).filter(m => m.name === e.card)).sort((a, b) => b.damage - a.damage)[0] : undefined;
        if (src) src.damage = Math.max(0, src.damage - n);
        // Onto which copy is the mover's pick (Adrena-Brain): a guess among unlike copies, settled by later lines (a Knock
        // Out only the other copy's damage adds up to; the simulator's rules check found one).
        const onto = to && e.target ? ofPrint(allMons(to).filter(m => m.name === e.target)) : [];
        const first = to && e.target ? findMon(to, e.target, undefined, true) : undefined;
        const dst = onto.length > 1 && first ? choose(onto, first, 'hit') : first;
        if (dst) dst.damage += n;
        break;
      }
      case 'ko': {
        const sd = side(e.owner);
        // With several copies, the one Knocked Out is the most damaged (two Benched Munkidori both hit by one attack).
        const copies = sd && e.card ? ofPrint(allMons(sd).filter(m => m.name === e.card)) : [];
        const top = copies.length > 1 ? Math.max(...copies.map(m => m.damage)) : 0;
        // The lines right after the Knock Out list the cards it had.
        const listed: string[] = [];
        for (let j = e.idx + 1; j < parsed.events.length; j++) {
          const x = parsed.events[j];
          if (x.kind === 'discardedFromMon' && x.target === e.card) listed.push(...(x.cards ?? []));
          else if (x.kind === 'discardFrom' && x.target === e.card && x.card) listed.push(x.card);
          else break;
        }
        const guess = sd && e.card ? (top > 0 && (findMon(sd, e.card, 'active')?.damage ?? 0) < top ? copies.find(m => m.damage === top) : undefined)
          ?? findMon(sd, e.card, 'active') ?? findMon(sd, e.card) : undefined;
        // With several copies, the one whose cards are exactly the listed ones, when only one is (a Benched copy KO'd by a
        // spread attack while the Active one had more damage).
        const holds = (m: Mon) => { const mine = [...m.line.slice(0, -1), ...m.energy, ...m.tools]; return mine.length === listed.length && !without(mine, listed).length; };
        const exact = copies.length > 1 && guess && !holds(guess) ? copies.filter(holds) : [];
        const mon = exact.length === 1 ? exact[0] : guess;
        if (listed.length && !(copies.length ? copies : guess ? [guess] : []).some(holds)) conflict(sd, e.card!);
        // The list shows which copy it was.
        // The list settles which copy had which cards up to here: earlier boards that were uncertain only about this name
        // (since the run of uncertainty began) are sure after all.
        if (sd && mon && listed.length && holds(mon)) {
          picks = [];
          const labels = new Set(mon.line.map(n => `${sd.name}: ${n}`));
          const copiesNow = allMons(sd).filter(m => m.name === mon.name);
          // Only when attachments, or which copy moved up to be Knocked Out, were all that was in doubt: the list says
          // nothing of damage.
          const onlyAttach = copiesNow.every(m => [...(unsureBy.get(m.uid) ?? [])].every(k => k === 'attach' || ((k === 'nowActive' || k === 'switch') && sd.active?.uid === mon.uid)));
          if (onlyAttach) for (const m of copiesNow) { unsure.delete(m.uid); unsureBy.delete(m.uid); unsureWith.delete(m.uid); unsureFrom.delete(m.uid); }
          // Not a doubt between other Pokemon that share an earlier Stage's name (two Slowpoke, when a Slowking is Knocked
          // Out): the list says nothing of them.
          const known = new Set(copiesNow.map(m => m.uid));
          const otherDoubt = (sn: Snapshot, x: string) => allMons(sn.sides[sd.name]).some(m => !known.has(m.uid) && sn.unsureTwins?.[m.uid] && `${sd.name}: ${m.name}` === x);
          for (let k = snaps.length - 1; onlyAttach && k >= 0 && snaps[k].unsure?.some(x => labels.has(x)); k--) {
            const sn = snaps[k];
            const rest = sn.unsure!.filter(x => !labels.has(x) || otherDoubt(sn, x));
            snaps[k].unsure = rest.length ? rest : undefined;
          }
        }
        // Knocked Out with less damage than its HP: some damage the replay put on a same-named copy was this one's. A
        // board where the hits landed on the copy the list names (Boss's Orders brought up that one) has no such gap.
        const hp = mon ? pokemon(mon.name)?.hp : undefined;
        if (sd && mon && hp && mon.damage < hp) conflict(sd, mon.name);
        // The damage that Knocked it Out was put on the other copy: they swap it.
        if (guess && mon !== guess) [guess.damage, mon!.damage] = [mon!.damage, guess.damage];
        if (sd && mon) {
          // Energy the replay put on it that isn't listed went to a same-named copy (and listed Energy it lacks came off
          // one): remember those attachments for the next pass.
          const alive = allMons(sd).filter(m => m.uid !== mon.uid && m.name === mon.name).map(m => m.uid);
          if (alive.length && !hints.size) {
            const extra = without(mon.energy, listed);
            const missing = without(listed.filter(isEnergy), mon.energy);
            const take = (card: string, from: (a: typeof ambiguous[number]) => boolean, to: (a: typeof ambiguous[number]) => number | undefined) => {
              const a = [...ambiguous].reverse().find(x => x.card === card && from(x) && !found.has(x.idx) && to(x) !== undefined);
              if (a) found.set(a.idx, to(a)!);
            };
            for (const c of extra) take(c, a => a.chosen === mon.uid, a => a.others.find(u => alive.includes(u)));
            // Listed Energy the replay doesn't have on it: only when every such card has an ambiguous attachment to the
            // surviving copy to take back (otherwise the replay may just have missed an attachment).
            const back = (c: string) => ambiguous.filter(a => a.card === c && alive.includes(a.chosen) && a.others.includes(mon.uid)).length;
            if (missing.every(c => back(c) >= missing.filter(x => x === c).length)) {
              for (const c of missing) take(c, a => alive.includes(a.chosen) && a.others.includes(mon.uid), () => mon.uid);
            }
          }
          knockOut(sd, mon);
        }
        break;
      }
      case 'discardedFromMon': {
        // Usually follows a Knock Out (already handled). If the Pokemon is still in play, strip the cards.
        const sd = side(e.targetOwner);
        // Of same-named copies, one that holds all the cards (the copy that just retreated paying its cost).
        const holdsAll = (m: Mon) => { const pool = [...m.energy, ...m.tools]; return named.every(c => { const i = pool.indexOf(c); if (i < 0) return false; pool.splice(i, 1); return true; }); };
        const mon = sd && e.target ? (ofPrint(allMons(sd).filter(m => m.name === e.target)).filter(holdsAll).pop() ?? findMon(sd, e.target)) : undefined;
        // Under that Pokemon's own Knock Out line the cards went with it (the list's order is not the replay's).
        const afterKo = lastTop?.kind === 'ko' && lastTop.card === e.target && side(lastTop.owner) === sd;
        if (sd && named.length && !afterKo && !allMons(sd).some(m => m.name === e.target && holdsAll(m)) && lastTop?.kind === 'retreat') conflict(sd, e.target!);
        if (sd && mon && named.length && !afterKo && (lastTop?.kind === 'retreat' || !sd.discard.slice(-named.length).every((c, i) => c === named[i]))) {
          for (const c of named) {
            const arr = mon.energy.includes(c) ? mon.energy : mon.tools;
            const i = arr.indexOf(c);
            if (i >= 0) { arr.splice(i, 1); sd.discard.push(c); continue; }
            // An attack that discards Energy from all the player's Pokémon (Bellowing Thunder) can list one under the
            // wrong Pokémon (t3aP: a Psychic Energy that sat on Mega Kangaskhan ex, listed under Teal Mask Ogerpon ex).
            const other = lastTop?.kind === 'attack' && side(lastTop.player) === sd ? allMons(sd).find(m => m !== mon && m.energy.includes(c)) : undefined;
            if (other) { other.energy.splice(other.energy.indexOf(c), 1); sd.discard.push(c); }
          }
        }
        break;
      }
      case 'prize':
        if (me) {
          const n = e.count ?? 1;
          me.prizesLeft = Math.max(0, me.prizesLeft - n);
          me.handUnknown += n;
          pendingPrizes[me.name] = n;
          if (me.prizesLeft === 0) s.winner = me.name;
        }
        break;
      case 'addedToHand':
        if (me && e.cards) {
          for (const c of e.cards) {
            if ((pendingPrizes[me.name] ?? 0) > 0) {
              pendingPrizes[me.name]--; me.handUnknown = Math.max(0, me.handUnknown - 1); me.prizeCardsSeen.push(c);
            } else me.deck--;
            me.handKnown.push(c);
          }
        }
        break;
      case 'cardAddedHidden':
        if (me) {
          const n = e.count ?? 1;
          const fromPrize = Math.min(n, pendingPrizes[me.name] ?? 0);
          pendingPrizes[me.name] = (pendingPrizes[me.name] ?? 0) - fromPrize;
          if (n > fromPrize) { me.handUnknown += n - fromPrize; me.deck -= n - fromPrize; }
        }
        break;
      case 'discard':
        if (me) {
          const list = e.cards ?? [];
          // Replacing a Stadium logs a discard of the old one; playStadium already moved it.
          if (lastTop?.kind === 'playStadium' && list.length === 1 && trainer(list[0])?.k === 'Stadium' && me.discard[me.discard.length - 1] === list[0]) break;
          // After an attack (either player's: Claw of Darkness discards from the opponent's hand, others strip Energy) or an
          // Ability, an Energy or Tool still on a Pokemon came off it.
          // Not when the card text discards only from the hand (Mortal Shuriken's cost: "discard a Basic Water Energy card
          // from your hand").
          const parentText = lastTop?.card ? effectText(lastTop.card, lastTop.attack).toLowerCase() : '';
          // Nor when it discards from the top of the deck (Hammer-lanche: "Discard the top 6 cards of your deck").
          const offMon = !/attached|from (this|that|1 of your|your opponent's) pok[eé]mon|from it\b/.test(parentText);
          const handOnly = offMon && /from your hand/.test(parentText);
          const deckTop = offMon && /top (\d+ )?cards? of (your|their) deck/.test(parentText);
          // Crashing Headbutt: "Discard the top 3 cards of your opponent's deck" (the line names the opponent).
          const oppDeckTop = offMon && /top (\d+ )?cards? of your opponent's deck/.test(parentText) && lastTop?.player !== me.name;
          const fromMon = (lastTop?.kind === 'attack' || lastTop?.kind === 'ability') && !handOnly && !deckTop && !oppDeckTop;
          // A Pokemon in play discarded from the board: by its own attack or Ability ("- Me discarded Mega Manectric ex."
          // under its Intense Kiss), or from a Bench left over 5 when a Stadium that allowed more (Area Zero Underdepths)
          // was replaced. Its other cards follow in "N cards were discarded from Me's X." lines.
          const benchCut = e.sub && me.bench.length > 5 && s.stadium?.name !== 'Area Zero Underdepths';
          if (e.sub && list.length === 1 && ((fromMon && lastTop?.player === me.name && lastTop.card === list[0]) || benchCut)) {
            const mon = benchCut ? ofPrint(me.bench.filter(m => m.name === list[0])).pop() : findMon(me, list[0]);
            if (mon) {
              me.discard.push(mon.line[mon.line.length - 1]);
              mon.line = mon.line.slice(0, -1);
              if (me.active?.uid === mon.uid) me.active = null; else me.bench = me.bench.filter(b => b.uid !== mon.uid);
              // The rest of its cards: the lines below name them; until then they go to the discard pile with it.
              me.discard.push(...mon.line, ...mon.energy, ...mon.tools);
              break;
            }
          }
          for (const c of list) {
            const src = fromMon ? allMons(me).find(m => m.energy.includes(c) || m.tools.includes(c)) : undefined;
            if (src) { const arr = src.energy.includes(c) ? src.energy : src.tools; arr.splice(arr.indexOf(c), 1); }
            else if ((deckTop && lastTop?.player === me.name) || oppDeckTop) me.deck--;
            else fromHand(me, c);
            me.discard.push(c);
          }
          for (let i = list.length; i < (e.count ?? 0); i++) { if ((deckTop && lastTop?.player === me.name) || oppDeckTop) me.deck--; else fromHand(me, '(card)'); me.discard.push('(card)'); }
        }
        break;
      case 'discardFrom': {
        const sd = side(e.targetOwner);
        // "Judge was discarded from Opp's hand." (an attack that discards from the opponent's hand, in this form).
        if (sd && e.card && /^hand$/i.test(e.target ?? '')) { fromHand(sd, e.card); sd.discard.push(e.card); break; }
        // Under that Pokemon's own Knock Out line: the card already went to the discard pile with it. TCG Live writes this
        // line without the "- " when the Pokemon had one card ("Duskull was discarded from Opp's Dusclops.").
        if (lastTop?.kind === 'ko' && lastTop.card === e.target && side(lastTop.owner) === sd) break;
        // Of same-named copies, the one that holds the card (a retreat cost paid by the copy that just went to the Bench).
        const retreated = e.sub && lastTop?.kind === 'retreat' && lastTop.card === e.target && lastTop.player === sd?.name ? sd?.bench.at(-1) : undefined;
        const holder = sd && e.target ? (retreated?.name === e.target && (retreated.energy.includes(e.card!) || retreated.tools.includes(e.card!)) ? retreated
          : ofPrint(allMons(sd).filter(m => m.name === e.target)).find(m => m.energy.includes(e.card!) || m.tools.includes(e.card!))) : undefined;
        if (sd && e.card && e.target && (retreated ? holder !== retreated : !holder) && allMons(sd).some(m => m.name === e.target)) conflict(sd, e.target);
        const mon = sd && e.target ? (holder ?? findMon(sd, e.target)) : undefined;
        if (sd && e.card) {
          if (mon) {
            const arr = mon.energy.includes(e.card) ? mon.energy : mon.tools;
            const i = arr.indexOf(e.card);
            if (i >= 0) arr.splice(i, 1);
          }
          sd.discard.push(e.card);
        }
        break;
      }
      case 'reveal':
        // The whole hand shown to both players: it is exactly the cards named, none when no list follows (an empty hand).
        // The cards drawn after it stay unknown until the log names them. A count that disagrees with the replay's is a
        // line the replay missed.
        if (me) {
          const size = me.handKnown.length + me.handUnknown;
          const stale = without(me.handKnown, named);
          if (size !== named.length || stale.length) {
            const shown = named.length ? `a hand of ${named.length} card${named.length === 1 ? '' : 's'}` : 'an empty hand (the log listed no cards)';
            fix(me.name, 'hand', `${me.name} revealed ${shown}, but the replay had ${size}${stale.length ? ` (with ${stale.join(', ')}, which it didn't show)` : ''}.`);
            me.deck -= named.length - size;
          }
          me.handKnown = [...named]; me.handUnknown = 0; me.handPublic = [...named];
        }
        break;
      case 'shuffle':
        // "- Me shuffled Abra into their deck." under that Pokemon's own Ability (Teleporter): it leaves the board.
        if (me && e.sub && e.card && lastTop?.player === me.name && lastTop.card === e.card) {
          const mon = findMon(me, e.card);
          if (mon) {
            if (me.active?.uid === mon.uid) me.active = null; else me.bench = me.bench.filter(b => b.uid !== mon.uid);
            me.deck += mon.line.length + mon.energy.length + mon.tools.length;
          }
        }
        break;
      case 'shuffleHand':
        if (me) { me.deck += me.handKnown.length + me.handUnknown; me.handKnown = []; me.handUnknown = 0; }
        break;
      case 'shuffleN':
        if (me) {
          const n = e.count ?? 0;
          // A Pokemon shuffled into the deck with all its cards (Dudunsparce's Run Away Draw: "- Me shuffled 2 cards into
          // their deck." listing Dudunsparce, Dunsparce): when the list holds every card of a Pokemon in play named by the
          // action above, that Pokemon leaves the board.
          const self = e.sub && named.length && lastTop?.player === me.name && lastTop.card
            ? allMons(me).filter(m => m.name === lastTop!.card).find(m => !without([...m.line, ...m.energy, ...m.tools], named).length)
            : undefined;
          if (self) {
            if (me.active?.uid === self.uid) me.active = null; else me.bench = me.bench.filter(b => b.uid !== self.uid);
            me.deck += n;
            break;
          }
          const handSize = me.handKnown.length + me.handUnknown;
          // Where the cards came from: the card above says (Great Haul Net shuffles them in from the discard pile; Lillie's
          // Determination and Special Red Card move the whole hand, so the line's count is the hand's true size).
          const parent = e.sub && lastTop?.card ? effectText(lastTop.card, lastTop.attack) : '';
          // Attached Energy shuffled in (Torrential Pump: "shuffle 3 Energy attached to this Pokemon into your deck"): off
          // the attacker that holds them, else any of that side's Pokemon.
          if (/attached to (this|1 of your|your) pok[eé]mon/i.test(parent) && named.length) {
            const holds = (m: Mon) => { const pool = [...m.energy, ...m.tools]; return named.every(c => { const i = pool.indexOf(c); if (i < 0) return false; pool.splice(i, 1); return true; }); };
            const mons = allMons(me);
            const whole = mons.find(m => m.name === lastTop!.card && holds(m)) ?? mons.find(holds);
            if (whole) {
              for (const c of named) { const arr = whole.energy.includes(c) ? whole.energy : whole.tools; arr.splice(arr.indexOf(c), 1); }
              me.deck += n;
              break;
            }
          }
          // Whole Benched Pokemon shuffled in by the other player's attack (Expelling Tornado: "shuffle all of your opponent's
          // Benched Pokémon that you didn't choose, and all cards attached"): each Benched Pokemon whose cards are all listed.
          if (named.length && lastTop?.player !== me.name && /your opponent's benched pok[eé]mon/i.test(parent) && /shuffle/i.test(parent)) {
            const left = [...named];
            for (const m of [...me.bench]) {
              const cards = [...m.line, ...m.energy, ...m.tools];
              if (!m.line.includes(m.name) || without(cards, left).length) continue;
              for (const c of cards) left.splice(left.indexOf(c), 1);
              me.bench = me.bench.filter(b => b.uid !== m.uid);
            }
            me.deck += n;
            break;
          }
          if (/from your discard pile into your deck/i.test(parent)) {
            for (const c of named) { const i = me.discard.lastIndexOf(c); if (i >= 0) me.discard.splice(i, 1); }
            for (let i = named.length; i < n; i++) { const j = me.discard.length - 1; if (j >= 0) me.discard.splice(j, 1); }
          } else if (e.target === 'bottom' && !/their hand and puts it on the bottom of their deck|a card from your hand on the bottom of your deck/i.test(parent)) {
            // Cards put on the bottom of the deck from elsewhere (Drakloak's Recon Directive: the top cards of the deck).
            break;
          } else if (/shuffle your hand into your deck|shuffles their hand and puts it on the bottom of their deck/i.test(parent)) {
            if (n !== handSize) {
              me.deck -= n - handSize;
              fix(me.name, 'hand', `${me.name} shuffled their hand of ${n} cards into the deck, but the replay counted ${handSize}.`);
            }
            me.handKnown = []; me.handUnknown = 0;
          } else if (named.length) named.forEach(c => removeFromHand(me, c));
          else if (n >= handSize) {
            if (n > handSize) {
              me.deck -= n - handSize;
              fix(me.name, 'hand', `${me.name} put ${n} cards from their hand into the deck, but the replay counted ${handSize}: draws it missed.`);
            }
            me.handKnown = []; me.handUnknown = 0;
          }
          else { const u = Math.min(n, me.handUnknown); me.handUnknown -= u; me.handKnown.splice(0, n - u); }
          me.deck += n;
        }
        break;
      case 'heal': {
        // The line doesn't say which copy: take the first one with damage to heal, Active first.
        const sd = side(e.owner);
        const copies = sd && e.card ? allMons(sd).filter(m => m.name === e.card) : [];
        const mon = copies.find(m => m.damage > 0) ?? copies[0];
        if (mon) mon.damage = Math.max(0, mon.damage - (e.damage ?? 0));
        break;
      }
      case 'moveTo': {
        const sd = side(e.owner);
        // A Pokémon put into play in another's place (fullbench: Transformation Tome, Ditto's Surprisingly Transform):
        // "moved X's A to the Active Spot." then "moved X's B to the discard pile / their deck." A takes B's spot and keeps
        // B's attached cards and damage; B leaves alone. A comes from the discard pile if it's there, else the deck.
        if (sd && e.card && e.spot) { swapIn = { side: sd.name, card: e.card, spot: e.spot }; break; }
        const sw = swapIn; swapIn = undefined;
        const out = sw && sd?.name === sw.side && e.card ? findMon(sd, e.card, sw.spot) : undefined;
        if (sw && sd && out && e.card) {
          const i = sd.discard.lastIndexOf(sw.card);
          if (i >= 0) sd.discard.splice(i, 1); else sd.deck--;
          out.line = [sw.card];
          out.name = sw.card;
          if (/discard/i.test(e.target ?? '')) sd.discard.push(e.card);
          else if (/deck/i.test(e.target ?? '')) sd.deck++;
          else if (/hand/i.test(e.target ?? '')) sd.handKnown.push(e.card);
          // "You must play 2 Transformation Tome cards at once": the log names one.
          const top = lastTop?.kind === 'playTrainer' ? lastTop.card : undefined;
          if (top && /you must play 2 .+ cards at once/i.test(trainer(top)?.t ?? '')) { fromHand(sd, top); sd.discard.push(top); }
          break;
        }
        const toHand = /hand/i.test(e.target ?? '');
        // What put the cards in the hand: only a sub-line belongs to the action above it.
        const fromDiscard = e.sub && attachSource(lastTop) === 'discard';
        if (sd && toHand && !e.card) {
          // "moved X's 4 cards to their hand" with the cards listed under it.
          if (!named.length) { sd.handUnknown += e.count ?? 0; break; } // no list: isUnread flags it in the log check
          const left = [...named];
          // Tuck Tail: the attacker goes back with its attached cards. Only an attack that says so takes a Pokemon off the board.
          const tuck = e.sub && lastTop?.kind === 'attack' && lastTop.player === sd.name && !!lastTop.card
            && !!returnsToHand(effectText(lastTop.card, lastTop.attack)) && named.includes(lastTop.card);
          const mon = tuck ? (sd.active?.name === lastTop!.card ? sd.active : findMon(sd, lastTop!.card!)) : undefined;
          if (mon) {
            for (const c of [...mon.line.slice().reverse(), ...mon.energy, ...mon.tools]) {
              const i = left.indexOf(c);
              if (i >= 0) left.splice(i, 1); else sd.discard.push(c);
            }
            if (sd.active?.uid === mon.uid) sd.active = null; else sd.bench = sd.bench.filter(b => b.uid !== mon.uid);
          } else if (fromDiscard) {
            for (const c of left) { const i = sd.discard.lastIndexOf(c); if (i >= 0) sd.discard.splice(i, 1); }
          } else if (e.sub && lastTop?.card && /pok[eé]mon and all attached cards into your hand/i.test(effectText(lastTop.card, lastTop.attack))
            && allMons(sd).some(m => named.includes(m.name) && !without([...m.line, ...m.energy, ...m.tools], named).length)) {
            // Scoop Up Cyclone: a Pokemon and everything on it, all listed.
            // The copy whose cards are exactly the list when there is one; of several such, a pick the later lines check.
            const fits = allMons(sd).filter(x => named.includes(x.name) && !without([...x.line, ...x.energy, ...x.tools], named).length);
            const exact = fits.filter(x => x.line.length + x.energy.length + x.tools.length === named.length);
            // The Active only when the next line moves another Pokemon up (taking the Active leaves the spot empty).
            const next = parsed.events.slice(e.idx + 1).find(x => !x.sub && x.kind !== 'info');
            const upNext = next?.kind === 'nowActive' && side(next.player) === sd;
            const pool = (exact.length ? exact : fits)
              .sort((x, y) => Number((x === sd.active) !== upNext) - Number((y === sd.active) !== upNext));
            const m = pool.length > 1 ? choose(pool, pool[0], 'scoop') : pool[0];
            // A Pokemon moves up next, so the Active went: a world that kept it explains the log worse.
            if (upNext && m !== sd.active && pool.includes(sd.active!)) conflict(sd, m.name);
            if (sd.active?.uid === m.uid) sd.active = null; else sd.bench = sd.bench.filter(b => b.uid !== m.uid);
            (sd.handPublic ??= []).push(...named);
          } else if (e.sub && lastTop?.card && TO_HAND_OFF_MON.test(effectText(lastTop.card, lastTop.attack))) {
            // Attached cards back to the hand (Wally's Compassion): off the one Pokemon that holds them all if there is one.
            const has = (m: Mon, cs: string[]) => { const pool = [...m.energy, ...m.tools]; return cs.every(c => { const i = pool.indexOf(c); if (i < 0) return false; pool.splice(i, 1); return true; }); };
            const whole = allMons(sd).find(m => has(m, left));
            for (const c of left) {
              const src = whole && has(whole, [c]) ? whole : allMons(sd).find(m => has(m, [c]));
              if (!src) continue;
              const arr = src.energy.includes(c) ? src.energy : src.tools;
              arr.splice(arr.indexOf(c), 1);
              (sd.handPublic ??= []).push(c);
            }
          }
          sd.handKnown.push(...named);
          sd.handUnknown += Math.max(0, (e.count ?? 0) - named.length);
          // Back from the board, or a card from the discard pile: both players saw it.
          if (mon || fromDiscard) (sd.handPublic ??= []).push(...named);
          break;
        }
        // A card put into the hand from the discard pile (Night Stretcher) never touches a same-named Pokemon in play,
        // even if the replay's discard pile is missing it.
        if (sd && e.card && toHand && fromDiscard) {
          const i = sd.discard.lastIndexOf(e.card);
          if (i >= 0) sd.discard.splice(i, 1);
          sd.handKnown.push(e.card);
          (sd.handPublic ??= []).push(e.card);
          break;
        }
        // An Energy or Tool taken off a Pokemon into the hand by an effect whose text says so ("put a Water Energy attached
        // to this Pokemon into your hand": Ninja Spinner). This Pokemon's own cards first, then any of that side's.
        if (sd && e.card && toHand && e.sub && lastTop?.card && TO_HAND_OFF_MON.test(effectText(lastTop.card, lastTop.attack))) {
          const own = lastTop.player === sd.name ? allMons(sd).find(m => m.name === lastTop!.card && (m.energy.includes(e.card!) || m.tools.includes(e.card!))) : undefined;
          const src = own ?? allMons(sd).find(m => m.energy.includes(e.card!) || m.tools.includes(e.card!));
          if (src) {
            const arr = src.energy.includes(e.card) ? src.energy : src.tools;
            arr.splice(arr.indexOf(e.card), 1);
            sd.handKnown.push(e.card);
            (sd.handPublic ??= []).push(e.card);
            break;
          }
        }
        if (sd && e.card) {
          const mon = findMon(sd, e.card);
          if (mon) {
            sd.discard.push(...mon.energy, ...mon.tools, ...mon.line.slice(0, -1));
            if (sd.active?.uid === mon.uid) sd.active = null; else sd.bench = sd.bench.filter(b => b.uid !== mon.uid);
          }
          if (/hand/i.test(e.target ?? '')) { sd.handKnown.push(e.card); if (mon) (sd.handPublic ??= []).push(e.card); }
          else if (/prize/i.test(e.target ?? '')) sd.prizesLeft++;
          else sd.discard.push(e.card);
        }
        break;
      }
      case 'concede': {
        const other = Object.keys(s.sides).find(n => n !== e.player);
        if (other) s.winner = other;
        break;
      }
      case 'win':
        if (e.player && s.sides[e.player]) s.winner = e.player;
        break;
    }
    if (!e.sub && e.kind !== 'info') lastTop = e;
    if (!e.sub) swapIn = undefined;
    if (e.kind === 'turn') pendingPrizes = {};
    // A card that left the hand (played, discarded, shuffled away) takes its public copy first: when both a privately
    // drawn copy and a publicly searched one were held, the other player can only assume the one they saw is gone.
    for (const [n, sd] of Object.entries(s.sides)) {
      if (!sd.handPublic?.length) continue;
      const gone = without(knownBefore[n] ?? [], sd.handKnown);
      let pub = sd.handPublic;
      for (const c of gone) { const i = pub.lastIndexOf(c); if (i >= 0) pub = [...pub.slice(0, i), ...pub.slice(i + 1)]; }
      sd.handPublic = keepWithin(pub, sd.handKnown);
    }
    for (const sd of Object.values(s.sides)) {
      const v = visibleCounts(sd, s.stadium);
      for (const [c, n] of Object.entries(v)) if (n > (sd.seen[c] ?? 0)) sd.seen[c] = n;
    }
    for (const { pool, why } of picks) for (const m of pool) {
      const from = unsureFrom.get(m.uid) ?? [];
      if (!from.some(f => f.line === e.line && f.why === `${why}:${e.kind}`)) from.push({ line: e.line, why: `${why}:${e.kind}` });
      unsureFrom.set(m.uid, from);
      unsure.add(m.uid);
      unsureBy.set(m.uid, (unsureBy.get(m.uid) ?? new Set()).add(e.kind));
      const mates = unsureWith.get(m.uid) ?? new Set<number>();
      for (const o of pool) if (o.uid !== m.uid) mates.add(o.uid);
      unsureWith.set(m.uid, mates);
    }
    const inPlay = new Set(Object.values(s.sides).flatMap(sd => allMons(sd).map(m => m.uid)));
    for (const sd of Object.values(s.sides)) {
      const mons = allMons(sd);
      for (const m of mons) {
        if (!unsure.has(m.uid)) continue;
        // A copy it was confused with stays a twin after one of them evolves: the Energy may still be on the wrong one.
        const unlike = mons.some(o => o.uid !== m.uid && (o.name === m.name || unsureWith.get(m.uid)?.has(o.uid)) && monState(o) !== monState(m));
        // A twin that left play (Knocked Out with no list that settles it, shuffled away) may have taken the wrong cards
        // with it: the doubt stays on this one.
        const gone = [...(unsureWith.get(m.uid) ?? [])].some(u => !inPlay.has(u));
        if (!unlike && !gone) { unsure.delete(m.uid); unsureBy.delete(m.uid); unsureWith.delete(m.uid); unsureFrom.delete(m.uid); continue; }
        const label = `${sd.name}: ${m.name}`;
        if (!s.unsure?.includes(label)) (s.unsure ??= []).push(label);
        (s.unsureTwins ??= {})[m.uid] = [...(unsureWith.get(m.uid) ?? [])];
        (s.unsureFrom ??= {})[m.uid] = [...(unsureFrom.get(m.uid) ?? [])];
      }
    }
    for (const sd of Object.values(s.sides)) for (const m of allMons(sd)) {
      const note = liveBugs.get(m.uid);
      if (note) (s.liveBug ??= []).push(note);
    }
    snaps.push(s);
  }
  return { snaps, found, ambiguous, conflicts, picked, conflictLog };
}

/**
 * Does a search show the card it finds to both players? When the text says to reveal it, or when the search names a kind
 * of card (a Pokémon, a Supporter, an Energy...), which the rules make the player show. A search for any card ("up to 2
 * cards") shows nothing.
 */
export function revealsFound(text: string): boolean {
  if (/\breveal/i.test(text)) return true;
  const m = text.match(/search your deck for ([^.]*)/i);
  if (!m) return false;
  return !/^(?:up to \w+ |any |a |an |\d+ |one |two |three )?cards?\b/i.test(m[1]);
}

/** `cards`, keeping no more copies of each than `limit` has (the latest ones). */
function keepWithin(cards: string[], limit: string[]): string[] {
  const left: Record<string, number> = {};
  for (const c of limit) left[c] = (left[c] ?? 0) + 1;
  const out: string[] = [];
  for (let i = cards.length - 1; i >= 0; i--) if ((left[cards[i]] ?? 0) > 0) { left[cards[i]]--; out.unshift(cards[i]); }
  return out;
}

/** `cards` less one copy of each of `remove`. */
function without(cards: string[], remove: string[]): string[] {
  const left = [...remove];
  return cards.filter(c => { const i = left.indexOf(c); if (i < 0) return true; left.splice(i, 1); return false; });
}

/**
 * Cards we can prove were in a player's hand but couldn't name at the time: the unnamed part of the hand
 * (e.g. the hand kept after a mulligan) is revealed later when those cards are played, discarded or shuffled
 * back by Judge/Iono. Walks the game backwards; result[i] lists those cards in hand at snapshot i.
 */
export function inferHiddenHand(parsed: ParsedLog, snaps: Snapshot[], player: string): string[][] {
  const evs = parsed.events;
  const out: string[][] = new Array(snaps.length);
  let pending: string[] = [];
  /** The action an indented line belongs to. */
  const top = (i: number) => { while (i >= 0 && evs[i].sub) i--; return evs[i]; };
  out[snaps.length - 1] = [];
  for (let i = evs.length - 1; i >= 0; i--) {
    const e = evs[i];
    const before = snaps[i].sides[player];
    const after = snaps[i + 1].sides[player];
    if (before && after && e.player === player) {
      const handBefore = before.handKnown.length + before.handUnknown;
      // A whole hand going back to the deck: what's in hand afterwards wasn't in hand before.
      if (e.kind === 'shuffleHand' || e.kind === 'mulligan' || (e.kind === 'shuffleN' && !e.cards?.length && (e.count ?? 0) >= handBefore
        && after.handKnown.length + after.handUnknown < handBefore)) pending = [];
      const exits: string[] = [];
      // (Not a Pokemon shuffled in from the board, which leaves the hand as it was.)
      if (e.kind === 'shuffleN' && e.cards?.length && after.handKnown.length + after.handUnknown < handBefore) exits.push(...e.cards);
      else if (e.kind === 'evolve' && e.sub && evolvesFromDeck(top(i))) { /* never in the hand */ }
      else if (e.kind === 'playTrainer' && snaps[i].stadium?.name === e.card) { /* a Stadium in play, used */ }
      else if (['playTrainer', 'playToSpot', 'playStadium', 'evolve'].includes(e.kind) && e.card) exits.push(e.card);
      else if (e.kind === 'attach' && !e.sub && e.card) exits.push(e.card);
      else if (e.kind === 'discard' && e.cards?.length && after.handUnknown < before.handUnknown) exits.push(...e.cards);
      const known: Record<string, number> = {};
      for (const c of before.handKnown) known[c] = (known[c] ?? 0) + 1;
      for (const c of exits) {
        if (c === '(card)') continue;
        if ((known[c] ?? 0) > 0) known[c]--;
        else pending.push(c);
      }
      if (pending.length > before.handUnknown) pending = pending.slice(pending.length - before.handUnknown);
    } else if (before && pending.length > before.handUnknown) {
      pending = pending.slice(pending.length - before.handUnknown);
    }
    out[i] = [...pending];
  }
  return out;
}

export { allMons, isEnergy };

