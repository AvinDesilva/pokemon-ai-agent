// Tera Pokémon: "As long as this Pokémon is on your Bench, prevent all damage done to this Pokémon by attacks (both yours
// and your opponent's)." Dragapult ex TWM 130 and the other Tera Pokémon; the card data marks each card (`tera`).
import { expect, it } from 'vitest';
import { bestAttack } from '../knowledge';
import { isTera } from '../effects';
import { pokemon, withCardIds } from '../cards';
import { D, P, R, generator, k, mon, planText, side, snap } from './board';

const gen = generator();
const arrow = () => mon('Fezandipiti ex', [D, D, D]);

it('does no attack damage to a Tera Pokémon on the Bench, and full damage in the Active Spot', () => {
  for (const name of ['Dragapult ex', 'Teal Mask Ogerpon ex']) {
    expect(bestAttack(k, arrow(), { defender: mon(name), benched: true, snipeOnly: true }), name).toBeNull();
    expect(bestAttack(k, arrow(), { defender: mon(name) })?.damage, name).toBe(100);
  }
  // A Pokémon that isn't Tera still takes it on the Bench.
  expect(bestAttack(k, arrow(), { defender: mon('Fezandipiti ex'), benched: true, snipeOnly: true })?.damage).toBe(100);
});

it('plans no Knock Out of a Benched Tera Pokémon with Cruel Arrow, and one of a Benched Pokémon that is not Tera', () => {
  const lines = (target: string, damage: number) => gen(snap(
    side('me', arrow()),
    side('opp', mon('Mega Kangaskhan ex'), [mon(target, [], damage)]),
  )).map(planText);
  expect(lines('Dragapult ex', 250).some(t => /Cruel Arrow .* on Dragapult ex \(on the Bench\)/.test(t))).toBe(false);
  expect(lines('Dragapult ex', 250).some(t => /Cruel Arrow for 100 on Mega Kangaskhan ex/.test(t))).toBe(true);
  expect(lines('Fezandipiti ex', 150).some(t => /Cruel Arrow for 100 on Fezandipiti ex \(on the Bench\), Knocking it Out/.test(t))).toBe(true);
});

it('still puts damage counters on a Benched Tera Pokémon (Phantom Dive)', () => {
  const lines = gen(snap(
    side('me', mon('Dragapult ex', [R, P])),
    side('opp', mon('Mega Kangaskhan ex'), [mon('Teal Mask Ogerpon ex', [], 150)]),
  ));
  const ko = lines.find(c => c.board.prizesTaken === 2);
  expect(ko, lines.map(planText).join('\n')).toBeDefined();
});

it('marks Tera Pokémon card by card: a name can have a Tera card and a plain one', () => {
  expect(isTera('Dragapult ex')).toBe(true);
  expect(isTera('Dragapult')).toBe(false);
  expect(isTera(undefined)).toBe(false);
  // Charizard ex: Obsidian Flames 125 (Darkness) is Tera, 151's 6 (Fire) isn't.
  expect(withCardIds({ 'charizard ex': 'sv3_125' }, () => isTera('Charizard ex'))).toBe(true);
  expect(withCardIds({ 'charizard ex': 'sv3-5_6' }, () => isTera('Charizard ex'))).toBe(false);
  // Every printing of the same card: promos, and Terapagos ex sv8pt5-92, which pokemon-tcg-data forgot to mark.
  for (const id of ['svbsp_166', 'sv6_25']) expect(pokemon('Teal Mask Ogerpon ex', { 'teal mask ogerpon ex': id })?.tera, id).toBe(true);
  expect(pokemon('Terapagos ex', { 'terapagos ex': 'sv8-5_92' })?.tera).toBe(true);
});
