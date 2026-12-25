// Flat bonuses that hang on the board: "If <condition>, this attack does N more damage", and optional discards.
import { it, expect } from 'vitest';
import { bestAttack, type AttackCtx } from '../knowledge';
import { playLine } from '../../components/lineSteps';
import type { Mon } from '../game';
import { D, k, mon, side, snap, generator, planText } from './board';

const M = 'Basic Metal Energy';
const n = (e: string, count: number) => Array<string>(count).fill(e);
const dmg = (m: Mon, ctx: AttackCtx = {}) => bestAttack(k, m, ctx)?.damage;

it('Maximum Drilling adds 130 with 2 extra Energy', () => {
  expect(dmg(mon('Mega Excadrill ex', n(M, 3)))).toBe(200);
  expect(dmg(mon('Mega Excadrill ex', n(M, 5)))).toBe(330);
});

it('reads the defender: damaged, a Pokémon ex', () => {
  const gator = mon('Mega Feraligatr ex', n('Basic Water Energy', 3));
  const to = (extra: number) => dmg(gator, { defender: mon('Mega Zeraora ex', [], extra) });
  expect(to(10)! - to(0)!).toBe(200);
  const moltres = mon('Moltres', n('Basic Fire Energy', 3));
  expect(dmg(moltres, { defender: mon('Meowth ex') })! - dmg(moltres, { defender: mon('Munkidori') })!).toBe(90);
});

it('Gale Thrust adds 170 only after moving up this turn, also for an attacker still on the Bench', () => {
  const lopunny = mon('Mega Lopunny ex', n(D, 3));
  expect(dmg(lopunny)).toBe(160); // Spiky Hopper
  expect(dmg(lopunny, { movedUp: true })).toBe(230);
  expect(dmg(lopunny, { own: mon('Munkidori'), lenders: [lopunny] })).toBe(230);
});

it('a Benched attacker would move up only past an Active Pokémon, not when promoted into an empty Active Spot', () => {
  const lopunny = mon('Mega Lopunny ex', n(D, 3));
  const bench = (own?: Mon) => bestAttack(k, lopunny, { defender: mon('Snorlax'), lenders: [lopunny], own })!.damage;
  expect(bench(mon('Fan Rotom'))).toBe(230);
  expect(bench(undefined)).toBe(160); // Spiky Hopper: Gale Thrust is only 60 then
});

it('a line that retreats into Mega Lopunny ex counts Gale Thrust in full', () => {
  const gen = generator();
  const start = snap(side('me', mon('Munkidori', [D]), [mon('Mega Lopunny ex', n(D, 3))]), side('opp', mon('Mega Zeraora ex')));
  const lines = gen(start).map(planText);
  expect(lines.some(l => /Retreat .* Gale Thrust for 230/.test(l)), lines.join('\n')).toBe(true);
});

it('counts Prize cards, a Stadium, the Bench and the discard pile', () => {
  const zacian = mon('Zacian', n('Basic Psychic Energy', 2));
  expect(dmg(zacian, { defenderTaken: 3 })! - dmg(zacian, { defenderTaken: 0 })!).toBe(90);
  const vivillon = mon('Vivillon', n('Basic Grass Energy', 3));
  expect(dmg(vivillon, { stadium: { name: 'Surfing Beach', owner: 'me' } })! - dmg(vivillon)!).toBe(60);
  const excadrill = mon('Excadrill', n('Basic Fighting Energy', 2));
  expect(dmg(excadrill, { lenders: [mon('Mega Excadrill ex')] })! - dmg(excadrill, { lenders: [] })!).toBe(80);
});

it('Metallic Hammer discards 3 Metal Energy for +150, only for a better chance of a Knock Out or while 150 is short', () => {
  const metagross = mon('Metagross', n(M, 4));
  const atk = bestAttack(k, metagross, { defender: mon('Mega Zeraora ex') });
  expect(atk).toMatchObject({ damage: 300, back: { to: 'discard', cards: n(M, 3) } });
  const start = snap(side('me', metagross), side('opp', mon('Mega Zeraora ex')));
  const line = generator({ defaultEnergy: M })(start).find(c => /Metallic Hammer/.test(planText(c)))!;
  expect(planText(line)).toContain(`discarding ${n(M, 3).join(' and ')}`);
  expect(line.board.me.active?.energy).toEqual([M]);
  const shown = playLine(start, line.plan, 'me', 'opp').at(-1)!;
  expect(shown.board.sides.me.active?.energy).toEqual([M]);
  expect(shown.board.sides.me.discard).toEqual(n(M, 3));
});
