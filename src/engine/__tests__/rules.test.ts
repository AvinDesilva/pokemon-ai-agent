// Rules the engine relies on, checked against the Pokémon TCG rulebook (Mega Evolution—Delta Reign edition, 2026).
// Page numbers are PDF pages; see docs/rules-checklist.md.
import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyze } from '../analyze';
import { __test } from '../policy';
import { bestAttack, prizeValue, isBasicPokemon } from '../knowledge';
import type { Mon, Side } from '../game';
import { D, F, G, k, mon as boardMon, side, snap, generator } from './board';

// These tests review real games: up to ~9 s each on a fast machine and ~21 s on the Amplify
// build box (measured 2026-11-30), past Vitest's 5 s default. A test that needs longer still
// says so itself.
vi.setConfig({ testTimeout: 30_000 });

// Here the third argument is the rest of the Pokemon (its damage, when it entered play, its status).
const mon = (name: string, energy: string[] = [], extra: Partial<Mon> = {}): Mon => boardMon(name, energy, 0, extra);
const genG = generator({ defaultEnergy: G });
const gen = (me: Side, opp: Side, res: string[], o: { ownTurn?: number; seq?: number; canAttack?: boolean } = {}) =>
  genG(snap(me, opp, { turn: 1, seq: o.seq ?? 5 }), res, { seq: o.seq ?? 5, ownTurn: o.ownTurn ?? 3, canAttack: o.canAttack ?? true });
const plans = (cs: { plan: { text: string }[] }[]) => cs.map(c => c.plan.map(p => p.text).join(' > '));
const realLog = () => readFileSync(new URL('../../sample/realLog1.txt', import.meta.url), 'utf8');

it('p.12-13: the player going first can not attack or play a Supporter on their first turn; the second player can attack', () => {
  const first = analyze(realLog(), '', true); // PlayerOpp went first
  if ('error' in first) throw new Error(first.error);
  const t1 = first.reviews.find(r => r.seq === 1)!;
  expect(t1.plan.map(p => p.text).join(' > ')).not.toMatch(/ uses |Boss's Orders/);
  const second = analyze(realLog(), '');
  if ('error' in second) throw new Error(second.error);
  expect(second.reviews[0].plan.map(p => p.text).join(' > ')).toMatch(/ uses /);
});

it("p.12: no evolving on a player's first turn or on a Pokemon's first turn in play", () => {
  const opp = side('opp', mon('Teal Mask Ogerpon ex'));
  expect(plans(gen(side('me', mon('Chikorita')), opp, ['Bayleef'], { ownTurn: 1 })).some(p => /Evolve/.test(p))).toBe(false);
  expect(plans(gen(side('me', mon('Chikorita', [], { enteredTurn: 5 })), opp, ['Bayleef'])).some(p => /Evolve/.test(p))).toBe(false);
  expect(plans(gen(side('me', mon('Chikorita', [], { enteredTurn: 3 })), opp, ['Bayleef'])).some(p => /Evolve Chikorita into Bayleef/.test(p))).toBe(true);
});

it('p.12: Asleep or Paralyzed Pokemon can not retreat, but a Switch card still works', () => {
  const opp = side('opp', mon('Teal Mask Ogerpon ex'));
  const stuck = () => side('me', mon('Mega Absol ex', [D, D], { status: 'Paralyzed' }), [mon('Latias ex'), mon('Yveltal', [D, D, D])]);
  expect(plans(gen(stuck(), opp, [])).some(p => /Retreat/.test(p))).toBe(false);
  expect(plans(gen(stuck(), opp, ['Switch'])).some(p => /Switch: bring up/.test(p))).toBe(true);
  const awake = side('me', mon('Mega Absol ex', [D, D]), [mon('Latias ex'), mon('Yveltal', [D, D, D])]);
  expect(plans(gen(awake, opp, [])).some(p => /Retreat Mega Absol ex/.test(p))).toBe(true);
});

it('p.20: damage is base (+ effects), then Weakness, then Resistance', () => {
  // Yveltal's Dark Feather (110) into Latias ex, weak to Darkness: doubled.
  expect(bestAttack(k, mon('Yveltal', [D, D, D]), { defender: mon('Latias ex') })?.damage).toBe(220);
  // Koraidon ex's Orichalcum Fang (50+, condition unknown here) into Latias ex, Resistance Fighting -30.
  expect(bestAttack(k, mon('Koraidon ex', [F, F]), { defender: mon('Latias ex') })?.damage).toBe(20);
});

it('p.15-16: Pokemon Checkup puts 1 damage counter for Poisoned and 2 for Burned', () => {
  const s = (status?: string) => ({ active: mon('Munkidori', [], { status }), bench: [], prizesLeft: 6 });
  for (const [status, dmg] of [['Poisoned', 10], ['Burned', 20], ['Asleep', 0], [undefined, 0]] as const) {
    const x = s(status);
    __test.checkup(x);
    expect(x.active.damage).toBe(dmg);
  }
});

it('p.24: Mega Evolution Pokemon ex give up 3 Prize cards and can be Basic Pokemon', () => {
  for (const n of ['Mega Absol ex', 'Mega Audino ex', 'Mega Kangaskhan ex']) expect(prizeValue(n)).toBe(3);
  expect(isBasicPokemon(k, 'Mega Kangaskhan ex')).toBe(true);
  expect(prizeValue('Teal Mask Ogerpon ex')).toBe(2);
  expect(prizeValue('Munkidori')).toBe(1);
});
