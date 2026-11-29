// Replays parsed log events into a sequence of board snapshots.
import type { LogEvent, ParsedLog, Spot } from './parser';
import { effectText, lookup, pokemon, trainer } from './cards';
import { attackLock, returnsToHand } from './effects';

export interface Mon {
  uid: number;
  name: string;
  line: string[];        // evolution history, base first
  energy: string[];
  tools: string[];
  damage: number;
  enteredTurn: number;   // global half-turn (seq) it entered play or last evolved
  status?: string;       // Special Condition on the Active (e.g. Confused); cleared when it leaves the Active Spot or evolves
  /**
   * An attack it can't use on its owner's next turn ("During your next turn, this Pokémon can't use Mega Brave"; no
   * `attack`: every attack). `pending` while that turn hasn't started; then it holds for that turn and is dropped at the
   * start of the next. Cleared, like a Special Condition, when it leaves the Active Spot or evolves.
   */
  lock?: { attack?: string; pending: boolean };
}

export interface Side {
  name: string;
  active: Mon | null;
  bench: Mon[];
  prizesLeft: number;
  handKnown: string[];   // named cards we know are in hand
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

const clone = (s: Snapshot): Snapshot => structuredClone(s);

function removeFromHand(side: Side, card: string) {
  const i = side.handKnown.indexOf(card);
  if (i >= 0) side.handKnown.splice(i, 1);
  else if (side.handUnknown > 0) side.handUnknown--;
}

function allMons(side: Side): Mon[] {
  return side.active ? [side.active, ...side.bench] : [...side.bench];
}

function findMon(side: Side, name: string, spot?: Spot): Mon | undefined {
  if (spot !== 'bench' && side.active?.name === name) return side.active;
  if (spot !== 'active') {
    const m = side.bench.filter(b => b.name === name);
    if (m.length) return m.sort((a, b) => a.enteredTurn - b.enteredTurn)[0];
  }
  return allMons(side).find(m => m.name === name);
}

function makeMon(name: string, seq: number): Mon {
  return { uid: uidSeq++, name, line: [name], energy: [], tools: [], damage: 0, enteredTurn: seq };
}

function knockOut(side: Side, mon: Mon) {
  side.discard.push(...mon.line, ...mon.energy, ...mon.tools);
  if (side.active?.uid === mon.uid) side.active = null;
  else side.bench = side.bench.filter(b => b.uid !== mon.uid);
}

function promote(side: Side, name?: string) {
  if (!name) return;
  const i = side.bench.findIndex(b => b.name === name);
  if (i < 0) return;
  const [m] = side.bench.splice(i, 1);
  if (side.active) { side.active.status = undefined; side.active.lock = undefined; side.bench.push(side.active); }
  side.active = m;
}

/** Cards visible outside the deck right now (hand we know, board, discard, own Stadium). */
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

/** Where did an energy in an "attached" sub-line come from? Uses the card text of the parent action. */
export function attachSource(parent: LogEvent | undefined): 'hand' | 'deck' | 'discard' | 'move' | 'unknown' {
  if (!parent?.card) return 'unknown';
  const t = effectText(parent.card, parent.attack).toLowerCase();
  if (/\bmove\b/.test(t)) return 'move';
  if (/from your discard pile/.test(t)) return 'discard';
  if (/from your hand/.test(t)) return 'hand';
  if (/search your deck|from your deck|top \d+ cards of your deck/.test(t)) return 'deck';
  return 'unknown';
}

export function replay(parsed: ParsedLog): Snapshot[] {
  uidSeq = 1;
  const [p1, p2 = 'Opponent'] = parsed.players;
  let cur: Snapshot = { eventIdx: -1, turn: 0, seq: 0, sides: { [p1]: newSide(p1), [p2]: newSide(p2) } };
  const snaps: Snapshot[] = [clone(cur)];
  let lastTop: LogEvent | undefined;
  let pendingPrizes: Record<string, number> = {};
  let prizesSetAside = false;
  const side = (n?: string) => (n && cur.sides[n]) || undefined;

  for (const e of parsed.events) {
    const s = clone(cur);
    cur = s;
    s.eventIdx = e.idx;
    const me = side(e.player);
    const named = e.cards ?? [];

    switch (e.kind) {
      case 'turn':
        if (!prizesSetAside) { for (const sd of Object.values(s.sides)) sd.deck -= 6; prizesSetAside = true; }
        s.turn = e.count!;
        s.seq = e.seq;
        s.turnPlayer = e.player;
        for (const sd of Object.values(s.sides)) { sd.supporterPlayed = false; sd.energyAttached = false; }
        // The player starting their turn: a lock set on their last turn holds now; one that held then is over.
        for (const m of me ? allMons(me) : []) {
          if (m.lock?.pending) m.lock.pending = false; else m.lock = undefined;
        }
        break;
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
        if (me && e.card) { me.handKnown.push(e.card); me.deck--; }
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
          removeFromHand(me, e.card);
          const m = makeMon(e.card, s.seq);
          if (e.spot === 'active') me.active = m; else me.bench.push(m);
        }
        break;
      case 'playStadium':
        if (me && e.card) {
          removeFromHand(me, e.card);
          if (s.stadium) side(s.stadium.owner)?.discard.push(s.stadium.name);
          s.stadium = { name: e.card, owner: me.name };
        }
        break;
      case 'playTrainer':
        if (me && e.card) {
          removeFromHand(me, e.card);
          me.discard.push(e.card);
          if (isSupporter(e.card)) me.supporterPlayed = true;
        }
        break;
      case 'attach': {
        const owner = side(e.targetOwner) ?? me;
        if (me && owner && e.card && e.target) {
          const mon = findMon(owner, e.target, e.spot);
          if (!e.sub) {
            removeFromHand(me, e.card);
            if (isEnergy(e.card)) me.energyAttached = true;
          } else {
            const src = attachSource(lastTop);
            if (src === 'hand') removeFromHand(me, e.card);
            else if (src === 'discard') { const i = me.discard.lastIndexOf(e.card); if (i >= 0) me.discard.splice(i, 1); }
            else if (src === 'move') {
              const from = allMons(me).find(m => m.uid !== mon?.uid && m.energy.includes(e.card!));
              if (from) from.energy.splice(from.energy.indexOf(e.card), 1);
            } else if (src === 'deck') me.deck--;
            else if (me.handKnown.includes(e.card)) removeFromHand(me, e.card);
            else me.deck--;
          }
          if (mon) (isEnergy(e.card) ? mon.energy : mon.tools).push(e.card);
        }
        break;
      }
      case 'evolve':
        if (me && e.card && e.from) {
          removeFromHand(me, e.card);
          const mon = findMon(me, e.from, e.spot);
          if (mon) { mon.name = e.card; mon.line.push(e.card); mon.enteredTurn = s.seq; mon.status = undefined; mon.lock = undefined; }
        }
        break;
      case 'retreat':
        if (me?.active && me.active.name === e.card) { me.active.status = undefined; me.active.lock = undefined; me.bench.push(me.active); me.active = null; }
        break;
      case 'status':
        if (me?.active && e.card && e.target && me.active.name === e.card) me.active.status = e.target;
        break;
      case 'nowActive':
        if (me && e.card && me.active?.name !== e.card) promote(me, e.card);
        break;
      case 'switch': {
        // "A was switched with B to become the Active Pokémon." Real logs name the new Active first (Pecharunt ex's
        // Subjugating Chains: "Mega Absol ex was switched with Yveltal", Yveltal was Active). Promote whichever of the two
        // is on the Bench while the other is Active, so a Special Condition on the next line lands on the right Pokemon.
        const owner = side(e.owner) ?? side(e.targetOwner);
        if (!owner) break;
        const benched = (n?: string) => !!n && owner.bench.some(b => b.name === n);
        if (benched(e.card) && owner.active?.name === e.target) promote(owner, e.card);
        else if (benched(e.target) && owner.active?.name === e.card) promote(owner, e.target);
        else if (benched(e.target)) promote(owner, e.target);
        break;
      }
      case 'attack': {
        // "During your next turn, this Pokémon can't use ...": remember it on the attacker.
        const attacker = me?.active && me.active.name === e.card ? me.active : undefined;
        const lock = attacker && e.attack ? attackLock(pokemon(attacker.name)?.at.find(a => a.n === e.attack)?.t) : null;
        if (attacker && lock) attacker.lock = { ...lock, pending: true };
        const tgtSide = side(e.targetOwner);
        if (tgtSide && e.target) {
          const mon = findMon(tgtSide, e.target, 'active') ?? findMon(tgtSide, e.target);
          if (mon) mon.damage += e.damage ?? 0;
        }
        break;
      }
      case 'damageCounters': {
        const tgtSide = side(e.targetOwner);
        const mon = tgtSide && e.target ? findMon(tgtSide, e.target) : undefined;
        if (mon) mon.damage += 10 * (e.count ?? 0);
        break;
      }
      case 'moveCounters': {
        // The log names the mover as both owners. Card text decides: "to 1 of your opponent's Pokémon" (Adrena-Brain)
        // puts the counters on the other player's Pokemon; otherwise the named owner stands.
        const from = side(e.owner) ?? me;
        const text = lastTop?.card ? effectText(lastTop.card, lastTop.attack) : '';
        const toOpp = /damage counters? from 1 of your Pok[eé]mon to 1 of your opponent's Pok[eé]mon/i.test(text);
        const to = toOpp ? side(Object.keys(s.sides).find(n => n !== e.player)) : side(e.targetOwner);
        const n = 10 * (e.count ?? 0);
        // With two Pokemon of the same name, the counters can only come off one that has them.
        const src = from && e.card ? allMons(from).filter(m => m.name === e.card).sort((a, b) => b.damage - a.damage)[0] : undefined;
        if (src) src.damage = Math.max(0, src.damage - n);
        const dst = to && e.target ? findMon(to, e.target) : undefined;
        if (dst) dst.damage += n;
        break;
      }
      case 'ko': {
        const sd = side(e.owner);
        const mon = sd && e.card ? findMon(sd, e.card, 'active') ?? findMon(sd, e.card) : undefined;
        if (sd && mon) knockOut(sd, mon);
        break;
      }
      case 'discardedFromMon': {
        // Usually follows a Knock Out (already handled). If the Pokemon is still in play, strip the cards.
        const sd = side(e.targetOwner);
        const mon = sd && e.target ? findMon(sd, e.target) : undefined;
        if (sd && mon && named.length && !sd.discard.slice(-named.length).every((c, i) => c === named[i])) {
          for (const c of named) {
            const arr = mon.energy.includes(c) ? mon.energy : mon.tools;
            const i = arr.indexOf(c);
            if (i >= 0) { arr.splice(i, 1); sd.discard.push(c); }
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
          if (lastTop?.kind === 'playStadium' && list.length === 1 && me.discard[me.discard.length - 1] === list[0]) break;
          const fromMon = lastTop?.kind === 'attack' && lastTop.player === me.name || lastTop?.kind === 'ability';
          for (const c of list) {
            const src = fromMon ? allMons(me).find(m => m.energy.includes(c) || m.tools.includes(c)) : undefined;
            if (src) { const arr = src.energy.includes(c) ? src.energy : src.tools; arr.splice(arr.indexOf(c), 1); }
            else removeFromHand(me, c);
            me.discard.push(c);
          }
          for (let i = list.length; i < (e.count ?? 0); i++) { removeFromHand(me, '(card)'); me.discard.push('(card)'); }
        }
        break;
      case 'discardFrom': {
        const sd = side(e.targetOwner);
        const mon = sd && e.target ? findMon(sd, e.target) : undefined;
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
      case 'shuffleHand':
        if (me) { me.deck += me.handKnown.length + me.handUnknown; me.handKnown = []; me.handUnknown = 0; }
        break;
      case 'shuffleN':
        if (me) {
          const n = e.count ?? 0;
          const handSize = me.handKnown.length + me.handUnknown;
          if (named.length) named.forEach(c => removeFromHand(me, c));
          else if (n >= handSize) { me.handKnown = []; me.handUnknown = 0; }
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
          }
          sd.handKnown.push(...named);
          sd.handUnknown += Math.max(0, (e.count ?? 0) - named.length);
          break;
        }
        // A card put into the hand from the discard pile (Night Stretcher) never touches a same-named Pokemon in play,
        // even if the replay's discard pile is missing it.
        if (sd && e.card && toHand && fromDiscard) {
          const i = sd.discard.lastIndexOf(e.card);
          if (i >= 0) sd.discard.splice(i, 1);
          sd.handKnown.push(e.card);
          break;
        }
        if (sd && e.card) {
          const mon = findMon(sd, e.card);
          if (mon) {
            sd.discard.push(...mon.energy, ...mon.tools, ...mon.line.slice(0, -1));
            if (sd.active?.uid === mon.uid) sd.active = null; else sd.bench = sd.bench.filter(b => b.uid !== mon.uid);
          }
          if (/hand/i.test(e.target ?? '')) sd.handKnown.push(e.card);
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
    if (e.kind === 'turn') pendingPrizes = {};
    for (const sd of Object.values(s.sides)) {
      const v = visibleCounts(sd, s.stadium);
      for (const [c, n] of Object.entries(v)) if (n > (sd.seen[c] ?? 0)) sd.seen[c] = n;
    }
    snaps.push(s);
  }
  return snaps;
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
  out[snaps.length - 1] = [];
  for (let i = evs.length - 1; i >= 0; i--) {
    const e = evs[i];
    const before = snaps[i].sides[player];
    const after = snaps[i + 1].sides[player];
    if (before && after && e.player === player) {
      const handBefore = before.handKnown.length + before.handUnknown;
      // A whole hand going back to the deck: what's in hand afterwards wasn't in hand before.
      if (e.kind === 'shuffleHand' || e.kind === 'mulligan' || (e.kind === 'shuffleN' && !e.cards?.length && (e.count ?? 0) >= handBefore)) pending = [];
      const exits: string[] = [];
      if (e.kind === 'shuffleN' && e.cards?.length) exits.push(...e.cards);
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
