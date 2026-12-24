// Attacks with one flat bonus ("this attack does 80 more damage"): it is added once, when its condition holds or its
// price is paid, not once per Energy or Benched Pokémon the text mentions.
import { it, expect } from 'vitest';
import { bestAttack } from '../knowledge';
import { playLine } from '../../components/lineSteps';
import { D, k, mon, side, snap, generator, planText } from './board';

const W = 'Basic Water Energy';
const M = 'Basic Metal Energy';
const n = (e: string, count: number) => Array<string>(count).fill(e);
const gen = generator({ defaultEnergy: W });

it('Ninja Spinner does 200 with a Water Energy put back, however many are attached', () => {
  for (const count of [2, 3, 4]) {
    expect(bestAttack(k, mon('Mega Greninja ex', n(W, count)))).toMatchObject({ name: 'Ninja Spinner', damage: 200, back: { to: 'hand', cards: [W] } });
  }
});

it('keeps the Energy when the Knock Out is there without the bonus', () => {
  // Ho-Oh ex: 230 HP, weak to Water, so 120 does 240.
  const atk = bestAttack(k, mon('Mega Greninja ex', [W, W]), { defender: mon("Ethan's Ho-Oh ex") });
  expect(atk?.damage).toBe(240);
  expect(atk?.back).toBeUndefined();
});

it("doesn't Knock Out Mega Zeraora ex (270 HP) or Mega Rayquaza ex (280 HP) with Ninja Spinner and one Mortal Shuriken", () => {
  for (const name of ['Mega Zeraora ex', 'Mega Rayquaza ex']) {
    const lines = gen(snap(side('me', mon('Mega Greninja ex', [W, W])), side('opp', mon(name), [mon('Miraidon ex')])), [W, W]);
    const spins = lines.filter(c => /Ninja Spinner/.test(planText(c)));
    expect(spins.length).toBeGreaterThan(0);
    expect(spins.every(c => c.koP === 0), spins.map(planText).join('\n')).toBe(true);
  }
});

it('takes the Energy off Mega Greninja ex, in the line and on the mat', () => {
  const start = snap(side('me', mon('Mega Greninja ex', [W, W])), side('opp', mon('Mega Zeraora ex')));
  const line = gen(start).find(c => /Ninja Spinner/.test(planText(c)))!;
  expect(planText(line)).toBe('Mega Greninja ex uses Ninja Spinner for 200 on Mega Zeraora ex, putting Basic Water Energy back into your hand');
  expect(line.board.me.active?.energy).toEqual([W]);
  expect(line.plan.at(-1)).toMatchObject({ returns: { to: 'hand', cards: [W] } });
  const shown = playLine(start, line.plan, 'me', 'opp').at(-1)!;
  expect(shown.board.sides.me.active?.energy).toEqual([W]);
  expect(shown.board.sides.opp.active?.damage).toBe(200);
  expect(shown.board.sides.me.handKnown).toEqual([W]);
});

it('Chrono Burst gives up all its Energy only for a better chance of a Knock Out', () => {
  const dialga = mon('Dialga', n(M, 4));
  expect(bestAttack(k, dialga, { defender: mon('Mega Zeraora ex') })?.back).toBeUndefined();
  const ko = bestAttack(k, dialga, { defender: mon('Mega Zeraora ex', [], 120) });
  expect(ko).toMatchObject({ name: 'Chrono Burst', damage: 160, back: { to: 'deck', cards: n(M, 4) } });
});

it('counts damage counters on the Bench once, and only when they are there', () => {
  const darkrai = mon('Mega Darkrai ex', n(D, 4));
  const at = (...bench: ReturnType<typeof mon>[]) => bestAttack(k, darkrai, { myBench: bench.length, lenders: bench })?.damage;
  expect(at(mon('Munkidori'), mon('Munkidori'))).toBe(110);
  expect(at(mon('Munkidori'), mon('Munkidori', [], 20))).toBe(220);
});

it('reads the Bench as it will be for an attacker still on it', () => {
  // A damaged Darkrai doesn't count itself; the Active it swaps with does.
  const darkrai = mon('Mega Darkrai ex', n(D, 4), 30);
  const at = (own: ReturnType<typeof mon>) => bestAttack(k, darkrai, { own, lenders: [darkrai, mon('Munkidori')] })?.damage;
  expect(at(mon('Munkidori'))).toBe(110);
  expect(at(mon('Munkidori', [], 20))).toBe(220);
});
