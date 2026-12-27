// What a Special Energy provides, read from its text: how many Energy, and of which types, on which Pokémon.
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { bestAttack } from '../knowledge';
import { canPay, energyOn, energyOfType, givesType } from '../cards';
import { energyBackCost, retreatDiscard } from '../effects';
import { planTurn, __test } from '../policy';
import { wantedEnergy } from '../decks';
import { playLine } from '../../components/lineSteps';
import { D, P, k, mon, side, snap, generator, planText } from './board';
import { reviewOk } from './reviewed';

const NEO = 'Neo Upper Energy';
const gen = generator();
const pays = (name: string, energy: string[], cost: string) => canPay(cost, energyOn(mon(name, energy)));

it('Neo Upper Energy provides 2 of any type on a Stage 2 Pokémon, 1 Colorless on any other', () => {
  expect(pays('Mega Greninja ex', [NEO], 'WW')).toBe(true);
  expect(pays('Mega Greninja ex', [NEO], 'WL')).toBe(true);
  expect(pays('Mega Greninja ex', [NEO], 'WWW')).toBe(false);
  expect(pays("N's Zoroark ex", [NEO], 'D')).toBe(false); // a Stage 1
  expect(pays("N's Zoroark ex", [NEO], 'CC')).toBe(false);
});

it('Prism, Legacy and Luminous Energy provide 1 of any type, where their text says so', () => {
  expect(pays('Miraidon ex', ['Prism Energy'], 'L')).toBe(true);
  expect(pays('Miraidon ex', ['Prism Energy'], 'LC')).toBe(false);
  expect(pays('Greninja ex', ['Prism Energy'], 'W')).toBe(false); // not a Basic
  expect(pays('Greninja ex', ['Legacy Energy'], 'W')).toBe(true);
  expect(pays('Greninja ex', ['Luminous Energy'], 'W')).toBe(true);
  expect(pays('Greninja ex', ['Luminous Energy', 'Mist Energy'], 'W')).toBe(false);
});

it("Team Rocket's Energy provides 2 of Psychic and Darkness, Double Turbo Energy 2 Colorless, typed ones their type", () => {
  for (const cost of ['PP', 'DD', 'PD', 'CC']) expect(pays("Team Rocket's Mewtwo ex", ["Team Rocket's Energy"], cost), cost).toBe(true);
  expect(pays("Team Rocket's Mewtwo ex", ["Team Rocket's Energy"], 'R')).toBe(false);
  expect(pays('Miraidon ex', ['Double Turbo Energy'], 'CC')).toBe(true);
  expect(pays('Miraidon ex', ['Double Turbo Energy'], 'L')).toBe(false);
  expect(pays('Miraidon ex', ['Voltaic Lightning Energy'], 'L')).toBe(true);
  expect(pays('Miraidon ex', ['Growing Grass Energy'], 'L')).toBe(false);
});

it('leaves the Energy that can be any type for what only it can pay', () => {
  expect(pays('Mega Greninja ex', [NEO, 'Basic Water Energy'], 'WWL')).toBe(true);
  expect(pays('Miraidon ex', ['Legacy Energy', "Team Rocket's Energy"], 'PLD')).toBe(true);
});

it('counts as an attached Energy of its type, and pays a Retreat Cost', () => {
  expect(energyOfType(mon('Mega Greninja ex', [NEO, D]), 'W')).toHaveLength(2);
  expect(givesType(mon('Mega Greninja ex', [NEO]), NEO, 'W')).toBe(true);
  expect(givesType(mon("N's Zoroark ex", [NEO]), NEO, 'W')).toBe(false);
  expect(retreatDiscard(mon('Mega Venusaur ex', [NEO, NEO]), 4)).toEqual([NEO, NEO]);
});

it('Ninja Spinner off one Neo Upper Energy does 200 and takes it back', () => {
  const foe = mon('Mega Kangaskhan ex');
  const atk = bestAttack(k, mon('Mega Greninja ex', [NEO]), { defender: foe });
  expect(atk).toMatchObject({ name: 'Ninja Spinner', damage: 200, back: { to: 'hand', cards: [NEO] } });
  const lines = gen(snap(side('me', mon('Mega Greninja ex')), side('opp', foe, [mon('Meowth ex')])), [NEO]).map(planText);
  expect(lines.some(l => /Attach Neo Upper Energy to Mega Greninja ex.*uses Ninja Spinner for 200/.test(l)), lines.join('\n')).toBe(true);
});

it("reads the opponent's Energy the same way", () => {
  // Miraidon ex's Hadron Spark (LLC): with Voltaic Lightning and one more, a Lightning Energy is the one it wants.
  const w = wantedEnergy('Miraidon ex', ['Voltaic Lightning Energy', D], ['Basic Lightning Energy', 'Basic Fire Energy']);
  expect(w).toEqual({ kinds: ['Basic Lightning Energy'], matters: true });
});

// Scratchy's review of PR 163.
it('gives up the Energy that provides least when an attack takes one back', () => {
  const water = { all: false, count: 1, type: 'W' } as const;
  expect(energyBackCost(water, mon('Mega Greninja ex', [NEO, 'Basic Water Energy']))).toEqual(['Basic Water Energy']);
  expect(energyBackCost(water, mon('Mega Greninja ex', [NEO]))).toEqual([NEO]);
});

it('the promote check counts what the Energy provides towards the Retreat Cost', () => {
  // Mega Venusaur ex: Retreat Cost 4.
  expect(__test.paysRetreat(k, mon('Mega Venusaur ex', [NEO, NEO]), [])).toBe(true);
  expect(__test.paysRetreat(k, mon('Mega Venusaur ex', [NEO, D]), [])).toBe(false);
});

it('moves a typed Special Energy to the Pokémon whose Ability needs that type', () => {
  // Munkidori can already attack: only its Ability is missing its Darkness Energy.
  const start = snap(side('me', mon('Dragapult ex'), [mon('Munkidori', [P, P]), mon('Mega Absol ex', ['Shadowy Darkness Energy'])]), side('opp', mon('Mega Kangaskhan ex')));
  const lines = gen(start, ['Poppy']).map(planText);
  expect(lines.some(l => /Poppy: move Shadowy Darkness Energy .*to (?:Benched )?Munkidori/.test(l)), lines.join('\n')).toBe(true);
});

it('plays a retreat back with one Special Energy that pays 2', () => {
  const start = snap(side('me', mon('Mega Venusaur ex', [NEO, NEO, D]), [mon('Talonflame ex', [D])]), side('opp', mon('Mega Kangaskhan ex')));
  const line = gen(start).find(c => /Retreat Mega Venusaur ex for Talonflame ex/.test(planText(c)) && c.plan.some(p => p.discards))!;
  const shown = playLine(start, line.plan, 'me', 'opp').at(-1)!.board.sides.me;
  expect(shown.bench.find(m => m.name === 'Mega Venusaur ex')!.energy).toEqual([D]);
});

it("counts a Neo Upper Energy put back into the hand as next turn's attachment (Ninja Spinner)", () => {
  // Itchy's Mega Greninja ex game, turn 5: the same Knock Out as the engine's line, which leaves the Energy attached.
  const log = readFileSync(new URL('./fixtures/mega-greninja-kangaskhan.txt', import.meta.url), 'utf8');
  const r = reviewOk(log).reviews.find(x => x.turn === 5)!;
  const same = r.alternatives.find(x => x.plan.some(p => /uses Ninja Spinner for 240 on Ethan's Ho-Oh ex/.test(p.text)))!;
  expect(r.actualTerms.readyNext).toBe(same.terms.readyNext);
  expect(r.actualTerms.energy).toBeLessThan(same.terms.energy);
}, 20_000);

it('holds an Energy that a line itself takes back (planTurn, and the draw check the same way)', () => {
  // The Knock Out needs Ninja Spinner's 200, which puts the Neo Upper Energy back. One more in hand then changes nothing for
  // "attackers ready": the turn's attachment is done.
  const best = (hand: string[]) => planTurn({
    start: snap(side('me', mon('Mega Greninja ex', [NEO]), [], { energyAttached: true }), side('opp', mon('Dragapult ex', [], 120), [mon('Dreepy')])),
    user: 'me', opp: 'opp', k, ownTurn: 3, hand, pool: { 'Basic Water Energy': 10, 'Poké Pad': 10 }, attachDone: true,
  })!;
  const [none, one] = [best([]), best([NEO])];
  expect(none.plan.at(-1)!.text).toMatch(/Ninja Spinner for 200 on .*putting Neo Upper Energy back into your hand/);
  expect(one.plan).toEqual(none.plan);
  expect(none.score).toBeCloseTo(one.score);
});
