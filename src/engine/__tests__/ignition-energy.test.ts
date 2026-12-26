// Ignition Energy: 3 Colorless Energy on an Evolution Pokémon, 1 on any other, and discarded at the end of the turn.
import { it, expect } from 'vitest';
import { bestAttack } from '../knowledge';
import { energyOn, lastsOneTurn } from '../cards';
import { retreatDiscard } from '../effects';
import { playLine } from '../../components/lineSteps';
import { D, G, R, k, mon, side, snap, generator, planText } from './board';

const IGNITION = 'Ignition Energy';
const gen = generator();
const foe = () => side('opp', mon('Teal Mask Ogerpon ex'), [mon('Meowth ex')]);

it('provides 3 Energy on an Evolution Pokémon and 1 on a Basic Pokémon', () => {
  expect(energyOn(mon('Talonflame ex', [IGNITION]))).toHaveLength(3);
  expect(energyOn(mon('Mega Kangaskhan ex', [IGNITION]))).toHaveLength(1);
  expect(energyOn(mon('Talonflame ex', [D]), IGNITION)).toHaveLength(4);
  expect(energyOn(mon('Talonflame ex', [D, 'Mist Energy']))).toHaveLength(2);
});

it('is the only Energy that lasts one turn', () => {
  expect([IGNITION, D, 'Mist Energy', 'Jet Energy', 'Enriching Energy'].filter(lastsOneTurn)).toEqual([IGNITION]);
});

it('pays for an attack alone on an Evolution Pokémon', () => {
  expect(bestAttack(k, mon('Talonflame ex', [IGNITION]))?.name).toBe('Talon Hunt');
  expect(bestAttack(k, mon('Mega Kangaskhan ex', [IGNITION]))).toBeNull();
  const lines = gen(snap(side('me', mon('Talonflame ex')), foe()), [IGNITION]).map(planText);
  expect(lines.some(l => /Attach Ignition Energy to Talonflame ex.*uses Talon Hunt for 150/.test(l)), lines.join('\n')).toBe(true);
});

it('still needs the typed Energy in a cost', () => {
  // Mega Charizard Y ex's attack costs 2 Fire and 1 Colorless; Ignition Energy provides only Colorless.
  expect(bestAttack(k, mon('Mega Charizard Y ex', [IGNITION]))).toBeNull();
  expect(bestAttack(k, mon('Mega Charizard Y ex', [R, R, IGNITION]))).not.toBeNull();
});

it('pays a Retreat Cost of 3 from an Evolution Pokémon', () => {
  expect(retreatDiscard(mon('Crustle', [IGNITION]), 3)).toEqual([IGNITION]);
  expect(retreatDiscard(mon('Mega Kangaskhan ex', [IGNITION]), 3)).toBeNull();
  expect(retreatDiscard(mon('Crustle', [IGNITION, D]), 1)).toEqual([D]);
});

it("is gone from the player's board when the turn ends, and nothing else is", () => {
  const lines = gen(snap(side('me', mon('Talonflame ex', [D]), [mon('Latias ex')]), foe()), [IGNITION]);
  const attach = lines.filter(c => /Attach Ignition Energy/.test(planText(c)));
  expect(attach.length).toBeGreaterThan(0);
  for (const c of lines) {
    const mine = [c.board.me.active!, ...c.board.me.bench];
    expect(mine.flatMap(m => m.energy)).toEqual([D]);
  }
});

it('earns nothing for next turn, so a line never attaches it without using it', () => {
  // Turn 1 going first: no attack. Attaching it leaves the same board as keeping it, and the shorter line is kept.
  const lines = gen(snap(side('me', mon('Talonflame ex')), foe()), [IGNITION], { canAttack: false }).map(planText);
  expect(lines.some(l => /Attach Ignition Energy/.test(l)), lines.join('\n')).toBe(false);
});

it("takes it off the player's own side only", () => {
  const me = side('me', mon('Talonflame ex')); const opp = side('opp', mon('Talonflame ex', [IGNITION]));
  const c = gen(snap(me, opp))[0];
  expect(c.board.opp.active?.energy).toEqual([IGNITION]);
});

it('plays a retreat back with the Energy the engine paid, not one card per Colorless', () => {
  const start = snap(side('me', mon('Crustle', [IGNITION, D, D]), [mon('Latias ex'), mon('Talonflame ex', [D])]), foe());
  const line = gen(start).find(c => /Retreat Crustle for Talonflame ex/.test(planText(c)) && c.plan.some(p => p.discards))!;
  const shown = playLine(start, line.plan, 'me', 'opp').at(-1)!.board.sides.me;
  expect(shown.bench.find(m => m.name === 'Crustle')!.energy).toEqual([D, D]);
  expect(shown.discard).toEqual([IGNITION]);
});

it('plays back a retreat under Wild Growth, where a Basic Grass Energy pays 2', () => {
  const start = snap(side('me', mon('Mega Venusaur ex', [G, G, G]), [mon('Meganium'), mon('Teal Mask Ogerpon ex', [G, G, G])]), foe());
  const line = gen(start).find(c => /Retreat Mega Venusaur ex for Teal Mask Ogerpon ex/.test(planText(c)) && c.plan.some(p => p.discards))!;
  const shown = playLine(start, line.plan, 'me', 'opp').at(-1)!.board.sides.me;
  expect(shown.bench.find(m => m.name === 'Mega Venusaur ex')!.energy).toEqual([G]);
});

it('stays on a board the turn goes on from: cards placed before a draw', () => {
  const start = snap(side('me', mon('Talonflame ex')), foe());
  const placed = gen(start, [IGNITION], { canAttack: false, midTurn: true }).find(c => /Attach Ignition Energy to Talonflame ex/.test(planText(c)))!;
  expect(placed.board.me.active!.energy).toEqual([IGNITION]);
  // The turn's attack, from that board, is still paid for.
  const next = snap({ ...start.sides.me, active: placed.board.me.active, energyAttached: true }, foe());
  const lines = gen(next, [], { attachDone: true }).map(planText);
  expect(lines.some(l => /Talon Hunt/.test(l)), lines.join('\n')).toBe(true);
});
