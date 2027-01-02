// A full Bench costs 10 points while Fezandipiti ex or Meowth ex is still to come (docs/bench-room-value.md). From
// Itchy's Mega Greninja ex game (2026-12-30): on turn 3 the engine's line benched Budew as a fifth Pokémon.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { benchCaller } from '../effects';
import { ADDED, __test, termLabel } from '../policy';
import { k, mon, side } from './board';
import { reviewOk } from './reviewed';

const log = readFileSync(new URL('./fixtures/mega-greninja-bench-room.txt', import.meta.url), 'utf8');
/** A list that holds every card of the game; `last` fills the final slots. */
const deck = (last: string) => `Pokémon:
4 Froakie
3 Frogadier
3 Mega Greninja ex
1 Greninja ex
4 N's Zorua
4 N's Zoroark ex
1 Budew
1 Bruxish
${last}
Trainer:
4 Buddy-Buddy Poffin
4 Poké Pad
2 Rare Candy
2 Air Balloon
4 Ultra Ball
2 Boss's Orders
2 Hilda
2 Wally's Compassion
2 AZ's Tranquility
1 Special Red Card
3 Lillie's Determination
1 Lana's Aid
1 Energy Retrieval
1 Surfing Beach
Energy:
6 Basic Water Energy
1 Neo Upper Energy`;

it('knows which Pokémon players keep a spot for', () => {
  expect(['Fezandipiti ex', 'Meowth ex'].every(benchCaller)).toBe(true);
  expect(['Budew', "N's Zorua", "N's Zoroark ex", 'Munkidori', 'Alakazam'].some(benchCaller)).toBe(false);
});

describe('turn 3 of the Mega Greninja ex game', () => {
  const turn = (last: string) => reviewOk(log, deck(last)).reviews.find(r => r.turn === 3)!;
  const steps = (last: string) => turn(last).plan.map(p => p.text);

  it('keeps Budew in hand while Fezandipiti ex and Meowth ex are to come', () => {
    const r = turn('1 Fezandipiti ex\n1 Meowth ex');
    expect(steps('1 Fezandipiti ex\n1 Meowth ex')).not.toContain('Bench Budew');
    expect(steps('1 Fezandipiti ex\n1 Meowth ex').filter(x => x === "Bench N's Zorua")).toHaveLength(2);
    expect([r.engineRaw.benchRoom, r.actualRaw.benchRoom]).toEqual([0, 0]);
  });

  it('still fills the Bench when the deck has nothing to keep a spot for', () => {
    const r = turn('2 Tatsugiri');
    expect(steps('2 Tatsugiri')).toContain('Bench Budew');
    expect([r.engineRaw.benchRoom, r.actualRaw.benchRoom]).toEqual([0, 0]);
  });
});

describe('Buddy-Buddy Poffin with two spots left', () => {
  // The same game with one more Froakie on the Bench since turn 2, and no Budew: the two N's Zorua Poffin took fill the Bench.
  const crowded = log.replace('Me played (me1_125) Rare Candy.', 'Me played (me4_20) Froakie to the Bench.\nMe played (me1_125) Rare Candy.')
    .replace('(sv8-5_4) Budew, (me4_22)', '(me1_129) Surfing Beach, (me4_22)');
  const review = (last: string) => reviewOk(crowded, deck(last).replace('1 Budew\n1 Bruxish', '2 Bruxish')).reviews.find(r => r.turn === 3)!;
  const poffin = (last: string) => review(last).plan.map(p => p.text).filter(t => /^(Buddy-Buddy Poffin|Bench )/.test(t));

  it('takes one Pokémon, and leaves the other in the deck, to keep a spot for Fezandipiti ex or Meowth ex', () => {
    expect(poffin('1 Fezandipiti ex\n1 Meowth ex')).toEqual(["Buddy-Buddy Poffin; you get N's Zorua", "Bench N's Zorua"]);
    const r = review('1 Fezandipiti ex\n1 Meowth ex');
    expect([r.engineRaw.benchRoom, r.actualRaw.benchRoom]).toEqual([0, -1]);
  });

  it('takes both when the deck has nothing to keep a spot for', () => {
    expect(poffin('2 Tatsugiri').slice(0, 1)).toEqual(["Buddy-Buddy Poffin; you get N's Zorua, N's Zorua"]);
  });
});

describe('the term', () => {
  const five = ['Froakie', 'Froakie', 'Froakie', 'Froakie', 'Froakie'].map(n => mon(n));
  const room = (bench: ReturnType<typeof mon>[], callers?: Record<string, number>, stadium?: string, active = 'Munkidori') =>
    __test.evalBoard({ me: __test.cloneSide(side('me', mon(active), bench)), opp: __test.cloneSide(side('opp', mon('Munkidori'))), prizesTaken: 0 },
      { k, pGust: 0, pAttach: 0, stadium: stadium ? { name: stadium } as never : undefined, oppSeen: {}, myEnergy: [], callers }).raw.benchRoom;

  it('charges a full Bench only while a copy is still to come', () => {
    expect(ADDED.benchRoom.w).toBe(10);
    expect(room(five.slice(1), { 'Fezandipiti ex': 1 })).toBe(0);
    expect(room(five, { 'Fezandipiti ex': 1 })).toBe(-1);
    expect(room(five, {})).toBe(0);
    expect(room(five)).toBe(0);
    expect(termLabel('added', { engineRaw: { benchRoom: 0 }, actualRaw: { benchRoom: -1 } } as never)).toBe('Open Bench spot');
  });

  it.each(['Fezandipiti ex', 'Meowth ex'])('lets the spot be used for %s, on a near-empty Bench or as the fifth', name => {
    const callers = { [name]: 1 };
    expect(room(five.slice(2), callers)).toBe(0);
    expect(room([...five.slice(2), mon(name)], callers)).toBe(0);
    expect(room([...five.slice(1), mon(name)], callers)).toBe(0);
  });

  it('charges a fifth Pokémon that shuts out another one to come', () => {
    expect(room([...five.slice(1), mon('Meowth ex')], { 'Meowth ex': 1, 'Fezandipiti ex': 1 })).toBe(-1);
  });

  it('wants one Fezandipiti ex, but a second Meowth ex still searches', () => {
    expect(room([...five.slice(1), mon('Fezandipiti ex')], { 'Fezandipiti ex': 2 })).toBe(0);
    expect(room([...five.slice(1), mon('Meowth ex')], { 'Meowth ex': 2 })).toBe(-1);
  });

  it('counts 8 spots under Area Zero Underdepths only for a player with a Tera Pokémon in play', () => {
    const callers = { 'Fezandipiti ex': 1 };
    expect(room(five, callers, 'Area Zero Underdepths')).toBe(-1);
    expect(room(five, callers, 'Area Zero Underdepths', 'Teal Mask Ogerpon ex')).toBe(0);
    expect(room([...five, ...five.slice(2)], callers, 'Area Zero Underdepths', 'Teal Mask Ogerpon ex')).toBe(-1);
  });
});
