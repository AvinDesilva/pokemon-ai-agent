// Phase 3b: parser rules added from real logs, one log per rule set. realLog2: both players use Munkidori's
// Adrena-Brain; the user uses Pecharunt ex's Subjugating Chains, and Poison is applied at Pokemon Checkup.
import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseLog, isUnread } from '../parser';
import { replay, type Snapshot } from '../game';
import { analyze } from '../analyze';
import { logHealth } from '../health';

const log2 = readFileSync(new URL('../../sample/realLog2.txt', import.meta.url), 'utf8');
const p = parseLog(log2);
const snaps = replay(p);
const at = (raw: RegExp, nth = 0) => p.events.filter(e => raw.test(e.raw))[nth];
const after = (raw: RegExp, nth = 0): Snapshot => snaps[at(raw, nth).idx + 1];
const dmg = (s: Snapshot, player: string, name: string) => [s.sides[player].active, ...s.sides[player].bench].filter(m => m?.name === name).map(m => m!.damage);

it('reads every line of realLog2', () => {
  expect(p.events.filter(e => e.kind === 'unknown').map(e => e.raw)).toEqual([]);
  const a = analyze(log2, '');
  if ('error' in a) throw new Error(a.error);
  expect(logHealth(a).unread).toEqual([]);
});

it('reads Adrena-Brain moves as counters going to the other player, whatever owner the log names', () => {
  const mv = at(/moved 3 damage counters/);
  expect(mv).toMatchObject({ kind: 'moveCounters', player: 'PlayerOpp', count: 3, owner: 'PlayerOpp', card: 'Munkidori', targetOwner: 'PlayerOpp', target: 'Meowth ex' });
  expect(at(/moved a damage counter/)).toMatchObject({ kind: 'moveCounters', count: 1 });
  // PlayerOpp has no Meowth ex in play yet: the counters land on the user's (from 40 on their Active Munkidori, after Clutch).
  let s = after(/moved 3 damage counters/);
  expect(s.sides.PlayerOpp.active).toMatchObject({ name: 'Munkidori', damage: 10 });
  expect(dmg(s, 'PlayerMe', 'Meowth ex')).toEqual([30]);
  s = after(/moved a damage counter/);
  expect(s.sides.PlayerOpp.active?.damage).toBe(0);
  expect(dmg(s, 'PlayerMe', 'Meowth ex')).toEqual([40]);
  // The user moves 3 back onto PlayerOpp's Munkidori (the log says "PlayerMe's Munkidori"; the user's has none to give).
  s = after(/PlayerMe moved 3 damage counters/);
  expect(dmg(s, 'PlayerMe', 'Meowth ex')).toEqual([10]);
  expect(dmg(s, 'PlayerMe', 'Munkidori')).toEqual([0]);
  expect(s.sides.PlayerOpp.active?.damage).toBe(30);
  // ...which PlayerOpp then moves off again: only consistent if those 30 really were on their Munkidori.
  const end = snaps[snaps.length - 1];
  expect(dmg(end, 'PlayerOpp', 'Munkidori')).toEqual([0, 0]);
  expect(dmg(end, 'PlayerMe', 'Meowth ex')).toEqual([40]);
});

it('puts Subjugating Chains\' Poison on the Pokemon it brings up, and reads the Checkup damage', () => {
  const s = after(/Mega Absol ex is now Poisoned/);
  expect(s.sides.PlayerMe.active).toMatchObject({ name: 'Mega Absol ex', markers: ['Poisoned'], damage: 0 });
  expect(s.sides.PlayerMe.bench.map(m => m.name)).toContain('Yveltal');
  expect(at(/^Pokémon Checkup$/).kind).toBe('checkup');
  expect(at(/damage counter was placed on/)).toMatchObject({ kind: 'damageCounters', count: 1, targetOwner: 'PlayerMe', target: 'Mega Absol ex', attack: 'Poisoned' });
  expect(after(/damage counter was placed on/).sides.PlayerMe.active?.damage).toBe(10);
});

it('ends the review of a turn before Pokemon Checkup, which the review applies itself', () => {
  const a = analyze(log2, '');
  if ('error' in a) throw new Error(a.error);
  const checkup = a.parsed.events.find(e => e.kind === 'checkup')!;
  const t3 = a.reviews.find(r => r.turn === 3)!;
  expect(t3.endEvent).toBe(checkup.idx - 1);
  expect(a.snaps[t3.endEvent + 1].sides.PlayerMe.active?.damage).toBe(0);
  // Adrena-Brain and Subjugating Chains are simulated and their lines are read, so nothing blinds the turn.
  expect(t3.notes.filter(n => /simulate/.test(n))).toEqual([]);
});

it('promotes whichever switched Pokemon was on the Bench', () => {
  const q = parseLog([
    'A drew 7 cards for the opening hand.', 'B drew 7 cards for the opening hand.',
    'A played X to the Active Spot.', 'B played Z to the Active Spot.', "A's Turn", 'A played Y to the Bench.',
    // New Active named first (as in real logs)...
    "- A's Y was switched with A's X to become the Active Pokémon.",
    "- A's Y is now Poisoned.",
    // ...or second (the synthetic sample's Boss's Orders line).
    "- A's Y was switched with A's X to become the Active Pokémon.",
  ].join('\n'));
  const r = replay(q);
  expect(r[r.length - 3].sides.A.active?.name).toBe('Y');
  expect(r[r.length - 2].sides.A.active?.markers).toEqual(['Poisoned']);
  expect(r[r.length - 1].sides.A.active?.name).toBe('X');
});

// realLogParalysis (2026-12-11, Avin's TCG Live game): Rotom's Thunder Shock Paralyzes a Poisoned N's Zoroark ex; on
// its owner's next turn Subjugating Chains switches it out. Card ids carry a "_ph" suffix ("(me6_34_ph) Rotom").
const logPara = readFileSync(new URL('../../sample/realLogParalysis.txt', import.meta.url), 'utf8');
const pp = parseLog(logPara);
const sp = replay(pp);
const afterP = (raw: RegExp, nth = 0) => sp[pp.events.filter(e => raw.test(e.raw))[nth].idx + 1];

it('strips card ids with a suffix, like "(me6_34_ph) Rotom", and keeps the id', () => {
  expect(pp.events.filter(e => e.kind === 'unknown').map(e => e.raw)).toEqual([]);
  expect(afterP(/Rotom is now in the Active Spot/).sides.PlayerMe.active?.name).toBe('Rotom');
  expect(pp.cardIds[Object.keys(pp.cardIds).find(k => /rotom/i.test(k))!]).toBe('me6_34_ph');
  expect(JSON.stringify(sp[sp.length - 1])).not.toMatch(/_ph\)/);
});

it('keeps Poison beside Paralysis, and switching out clears both', () => {
  expect(afterP(/is now Paralyzed/).sides.PlayerOpp.active).toMatchObject({ status: 'Paralyzed', markers: ['Poisoned'] });
  const s = afterP(/was switched with/, 1);
  expect(s.sides.PlayerOpp.bench.filter(m => m.status || m.markers)).toEqual([]);
  expect(s.sides.PlayerOpp.active?.status).toBeUndefined();
});

it('ends Paralysis at the Checkup after its owner\'s next turn (TCG Live writes no line), and reads "no longer" lines', () => {
  const q = parseLog([
    'A drew 7 cards for the opening hand.', 'B drew 7 cards for the opening hand.',
    'A played X to the Active Spot.', 'B played Z to the Active Spot.',
    "A's Turn", "A's X used Shock on B's Z for 10 damage.", "- B's Z is now Paralyzed.", "- B's Z is now Poisoned.",
    "B's Turn", 'B ended their turn.',
    "A's Turn", "A's X used Nap on B's Z for 10 damage.", "- B's Z is now Asleep.",
    "B's Turn", "B's Z is no longer Asleep.",
  ].join('\n'));
  const r = replay(q);
  const z = (line: RegExp) => r[q.events.filter(e => line.test(e.raw)).at(-1)!.idx + 1].sides.B.active!;
  expect(r[q.events.find(e => e.raw === "B's Turn")!.idx + 1].sides.B.active?.status).toBe('Paralyzed');
  expect(r[q.events.filter(e => e.raw === "A's Turn")[1].idx + 1].sides.B.active).toMatchObject({ status: undefined, markers: ['Poisoned'] });
  expect(z(/now Asleep/).status).toBe('Asleep');
  expect(z(/no longer Asleep/).status).toBeUndefined();
});

// realLog3: the user's Meowth ex uses Tuck Tail, and Jumbo Ice Cream heals their Mega Absol ex. The opponent's Night
// Stretcher takes a Basic Fighting Energy back from the discard pile.
const log3 = readFileSync(new URL('../../sample/realLog3.txt', import.meta.url), 'utf8');
const p3 = parseLog(log3);
const snaps3 = replay(p3);
const at3 = (raw: RegExp) => p3.events.find(e => raw.test(e.raw))!;
const after3 = (raw: RegExp): Snapshot => snaps3[at3(raw).idx + 1];
const a3 = analyze(log3, '');
if ('error' in a3) throw new Error(a3.error);
const count = (xs: string[], c: string) => xs.filter(x => x === c).length;

it('reads every line of realLog3', () => {
  expect(p3.events.filter(e => e.kind === 'unknown').map(e => e.raw)).toEqual([]);
  const h = logHealth(a3);
  expect(h.unread).toEqual([]);
  expect(h.unknownCards).toEqual([]);
});

it('puts a Pokemon that used Tuck Tail into the hand with its Energy, and moves a Benched Pokemon up', () => {
  const mv = at3(/moved PlayerMe's 4 cards to their hand/);
  expect(mv).toMatchObject({ kind: 'moveTo', player: 'PlayerMe', owner: 'PlayerMe', count: 4, target: 'their hand' });
  expect(mv.card).toBeUndefined();
  expect(mv.cards).toEqual(['Meowth ex', 'Basic Darkness Energy', 'Basic Psychic Energy', 'Basic Psychic Energy']);
  const before = snaps3[mv.idx].sides.PlayerMe;
  expect(before.active).toMatchObject({ name: 'Meowth ex', energy: ['Basic Darkness Energy', 'Basic Psychic Energy', 'Basic Psychic Energy'] });
  const s = after3(/moved PlayerMe's 4 cards to their hand/).sides.PlayerMe;
  expect(s.active).toBeNull();
  expect(s.bench.map(m => m.name)).not.toContain('Meowth ex');
  expect(s.handKnown.length - before.handKnown.length).toBe(4);
  expect(count(s.handKnown, 'Meowth ex')).toBe(count(before.handKnown, 'Meowth ex') + 1);
  expect(s.discard).toEqual(before.discard);
  // The second time Pecharunt ex comes up is right after Tuck Tail.
  const up = snaps3[p3.events.filter(e => /PlayerMe's Pecharunt ex is now in the Active Spot/.test(e.raw))[1].idx + 1].sides.PlayerMe;
  expect(up.active?.name).toBe('Pecharunt ex');
  expect(up.bench.map(m => m.name)).not.toContain('Pecharunt ex');
  // The turn's review sees the Pokemon leave the board, so Tuck Tail doesn't blind it.
  const r = a3.reviews.find(x => x.startEvent < mv.idx && mv.idx <= x.endEvent)!;
  expect(r.notes.filter(n => /going back to your hand/.test(n))).toEqual([]);
});

it('heals the Pokemon a heal line names', () => {
  const heal = at3(/healed 80 damage/);
  expect(heal).toMatchObject({ kind: 'heal', owner: 'PlayerMe', card: 'Mega Absol ex', damage: 80 });
  expect(snaps3[heal.idx].sides.PlayerMe.active).toMatchObject({ name: 'Mega Absol ex', damage: 130 });
  expect(snaps3[heal.idx + 1].sides.PlayerMe.active?.damage).toBe(50);
  const r = a3.reviews.find(x => x.startEvent < heal.idx && heal.idx <= x.endEvent)!;
  expect(r.notes.filter(n => /Jumbo Ice Cream/.test(n))).toEqual([]);
});

it('takes a card Night Stretcher returns out of the discard pile', () => {
  const mv = at3(/moved PlayerOpp's Basic Fighting Energy to their hand/);
  expect(mv).toMatchObject({ kind: 'moveTo', owner: 'PlayerOpp', card: 'Basic Fighting Energy' });
  const before = snaps3[mv.idx].sides.PlayerOpp;
  const s = snaps3[mv.idx + 1].sides.PlayerOpp;
  expect(count(before.discard, 'Basic Fighting Energy')).toBe(1);
  expect(count(s.discard, 'Basic Fighting Energy')).toBe(0);
  expect(s.handKnown).toContain('Basic Fighting Energy');
});

// Review fixes on PR #9: what decides where moved and healed cards come from. Short synthetic logs around real card text.
const mini = (...lines: string[]) => {
  const q = parseLog(['A drew 7 cards for the opening hand.', 'B drew 7 cards for the opening hand.',
    'A played Munkidori to the Active Spot.', 'B played Riolu to the Active Spot.', "A's Turn", ...lines].join('\n'));
  return { q, end: replay(q).at(-1)! };
};

it('takes a Pokemon off the board for a listed move only after an attack that returns it to the hand', () => {
  // Night Stretcher's list comes from the discard pile: the Munkidori in play stays, the one in the discard pile goes.
  let { end } = mini('A played Munkidori to the Bench.', 'A discarded Munkidori, Basic Darkness Energy.',
    'A played Night Stretcher.', "- A moved A's 2 cards to their hand.", '   • Munkidori, Basic Darkness Energy');
  expect(end.sides.A.active?.name).toBe('Munkidori');
  expect(end.sides.A.bench.map(m => m.name)).toEqual(['Munkidori']);
  expect(end.sides.A.discard.filter(c => c !== 'Night Stretcher')).toEqual([]);
  expect(end.sides.A.handKnown).toEqual(expect.arrayContaining(['Munkidori', 'Basic Darkness Energy']));
  // With no known cause, the cards still reach the hand, and the board and discard pile are left alone.
  ({ end } = mini('A discarded Munkidori.', "A moved A's 1 cards to their hand.", '   • Munkidori'));
  expect(end.sides.A.active?.name).toBe('Munkidori');
  expect(end.sides.A.discard).toEqual(['Munkidori']);
});

it('never takes a Pokemon in play for a card Night Stretcher returns, even one the replay lost track of', () => {
  const { end } = mini('A played Munkidori to the Bench.', 'A played Night Stretcher.', "- A moved A's Munkidori to their hand.");
  expect(end.sides.A.bench.map(m => m.name)).toEqual(['Munkidori']);
  expect(end.sides.A.active?.name).toBe('Munkidori');
  expect(end.sides.A.handKnown).toContain('Munkidori');
});

it('reads a move as from the discard pile only when it sits under the card that did it', () => {
  // A top-level move after Night Stretcher isn't Night Stretcher's: the discard copy stays.
  const { end } = mini('A discarded Munkidori.', 'A played Night Stretcher.', 'A ended their turn.', "A moved A's Munkidori to their hand.");
  expect(end.sides.A.discard).toContain('Munkidori');
});

it('heals the copy that has damage when two share a name', () => {
  const { q, end } = mini('A played Munkidori to the Bench.', "B's Riolu used Punch on A's Munkidori for 30 damage.",
    'A retreated Munkidori to the Bench.', "A's Munkidori is now in the Active Spot.", "- A's Munkidori healed 20 damage.");
  expect(q.events.at(-1)?.kind).toBe('heal');
  expect(end.sides.A.active?.damage).toBe(0);
  expect(end.sides.A.bench.map(m => m.damage)).toEqual([10]);
});

it('counts a listed-cards move with no list as unread, and the hand still grows', () => {
  const { q, end } = mini("- A moved A's 2 cards to their hand.");
  expect(q.events.filter(isUnread).map(e => e.raw)).toEqual(["A moved A's 2 cards to their hand."]);
  expect(end.sides.A.handUnknown).toBe(6 + 2); // 7 dealt, 1 played as the Active
});
