// Scenario tests for the cards of Avin's two Ogerpon lists (2026-12-12, engine 29): Forest of Vitality's same-turn
// evolution, Wild Growth paying Retreat Costs and doubling Bug's Cannon, Jewel Breaker against Tera Pokémon, Jungle
// Dump / Wood Hammer on their own user, Growl / Bind Down / Push Down on the Defending Pokémon, Lillie's Determination
// at 6 Prize cards, and Scoop Up Cyclone.
import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseLog } from '../parser';
import { replay } from '../game';
import { bestAttack } from '../knowledge';
import { withCardIds } from '../cards';
import { retreatDiscard, supporterDraws, evolvesSameTurn, scoopsUp } from '../effects';
import { G, D, k, mon, side, snap, generator, planText } from './board';

const gen = generator({ defaultEnergy: G });
const forest = { name: 'Forest of Vitality', owner: 'me' };

it('evolves a Grass Pokémon benched this turn under Forest of Vitality, all the way to Mega Venusaur ex', () => {
  const start = snap(side('me', mon('Teal Mask Ogerpon ex', [G])), side('opp', mon('Dragapult ex')), { stadium: forest });
  const res = ['Bulbasaur', 'Ivysaur', 'Mega Venusaur ex'];
  const cands = gen(start, res, { stadium: forest });
  const line = cands.find(c => /Bench Bulbasaur > Evolve Bulbasaur into Ivysaur > Evolve Ivysaur into Mega Venusaur ex/.test(planText(c)));
  expect(line, cands.map(planText).join('\n')).toBeDefined();
  // Without the Stadium, a Bulbasaur played this turn stays a Bulbasaur.
  const plain = gen(start, res);
  expect(plain.some(c => /Evolve/.test(planText(c)))).toBe(false);
});

it('Forest of Vitality only lets Grass Pokémon evolve the turn they are played', () => {
  expect(evolvesSameTurn(forest, 'Bulbasaur', 'Ivysaur')).toBe(true);
  expect(evolvesSameTurn(forest, 'Dreepy', 'Drakloak')).toBe(false);
  expect(evolvesSameTurn(undefined, 'Bulbasaur', 'Ivysaur')).toBe(false);
});

it('pays a Retreat Cost with Basic Grass Energy worth 2 each under Wild Growth', () => {
  expect(retreatDiscard(mon('Mega Venusaur ex', [G, G]), 4, ['G'])).toEqual([G, G]);
  expect(retreatDiscard(mon('Mega Venusaur ex', [G, G]), 4)).toBeNull();
  // The least thrown away: one Grass (2) rather than Darkness + Grass (3) for a cost of 2.
  expect(retreatDiscard(mon('Mega Venusaur ex', [D, G]), 2, ['G'])).toEqual([G]);
  // Mega Venusaur ex (Retreat Cost 4) retreats with 2 Grass Energy when Meganium is in play.
  const start = snap(side('me', mon('Mega Venusaur ex', [G, G]), [mon('Meganium'), mon('Teal Mask Ogerpon ex', [G, G, G])]), side('opp', mon('Dragapult ex')));
  const cands = gen(start);
  expect(cands.some(c => /Retreat Mega Venusaur ex for Teal Mask Ogerpon ex/.test(planText(c))), cands.map(planText).join('\n')).toBe(true);
});

it("counts Bug's Cannon's Grass Energy twice under Wild Growth", () => {
  withCardIds({ genesect: 'me2_8' }, () => {
    const g = mon('Genesect', [G, G]);
    const t = mon('Dreepy');
    const plain = bestAttack(k, g, { defender: t, benched: true, snipeOnly: true });
    const grown = bestAttack(k, g, { defender: t, benched: true, snipeOnly: true, myBoost: ['G'] });
    expect(plain?.damage).toBe(40);
    expect(grown?.damage).toBe(80);
  });
});

it('counts only Grass Energy for Giant Bouquet, twice under Wild Growth', () => {
  const m = mon('Mega Meganium ex', [G, G, D]);
  const t = mon('Dragapult ex');
  expect(bestAttack(k, m, { defender: t })?.damage).toBe(170);
  expect(bestAttack(k, m, { defender: t, myBoost: ['G'] })?.damage).toBe(270);
});

it('adds Jewel Breaker\'s 230 against a Tera Pokémon', () => {
  const r = mon('Regigigas', [G, G, G, G]);
  expect(bestAttack(k, r, { defender: mon('Teal Mask Ogerpon ex') })?.damage).toBe(330);
  expect(bestAttack(k, r, { defender: mon('Mega Venusaur ex') })?.damage).toBe(100);
});

it('heals Mega Venusaur ex after Jungle Dump and hurts Tapu Bulu after Wood Hammer on the engine\'s lines', () => {
  const v = snap(side('me', mon('Mega Venusaur ex', [G, G, G, G], 100)), side('opp', mon('Dragapult ex')));
  const dump = gen(v).find(c => /Jungle Dump/.test(planText(c)));
  expect(dump?.board.me.active?.damage).toBe(70);
  const b = snap(side('me', mon('Tapu Bulu', [G, G, G, G])), side('opp', mon('Dragapult ex')));
  const hammer = gen(b).find(c => /Wood Hammer/.test(planText(c)));
  expect(hammer?.board.me.active?.damage).toBe(30);
});

// A real TCG Live game with the Meganium list (MonkadTCG): Growl, and Forest of Vitality evolutions in one turn.
const log = readFileSync(fileURLToPath(new URL('./fixtures/solar-transfer-2f3f707b.txt', import.meta.url)), 'utf8');
const parsed = parseLog(log);
const snaps = replay(parsed);
const after = (raw: RegExp) => snaps[parsed.events.find(e => raw.test(e.raw))!.idx + 1];

it("Growl leaves its cut on the Defending Pokémon in the replay, for that Pokémon's next turn only", () => {
  const s = after(/Chikorita used Growl/);
  expect(s.sides.HaVoC_88.active).toMatchObject({ name: 'Solrock', weak: { seq: s.seq, less: 20 } });
  const a = mon('Teal Mask Ogerpon ex', [G, G, G], 0, { weak: { seq: 5, less: 20 } });
  const t = mon('Dragapult ex');
  const full = bestAttack(k, a, { defender: t })!.damage;
  expect(bestAttack(k, a, { defender: t, attackSeq: 6 })?.damage).toBe(full - 20);
  expect(bestAttack(k, a, { defender: t, attackSeq: 8 })?.damage).toBe(full);
});

it('replays two evolutions of a Pokémon played this turn under Forest of Vitality', () => {
  const s = after(/evolved Ivysaur to Mega Venusaur ex/);
  const v = s.sides.MonkadTCG.bench.find(m => m.name === 'Mega Venusaur ex');
  expect(v?.line).toEqual(['Bulbasaur', 'Ivysaur', 'Mega Venusaur ex']);
});

it("Bind Down stops the Defending Pokémon's retreat on its next turn, and the user's own retreat when used on them", () => {
  const opp = side('opp', mon('Dreepy', [D]), [mon('Drakloak')]);
  const bulba = snap(side('me', mon('Bulbasaur', [G])), opp);
  const bind = gen(bulba).find(c => /Bind Down/.test(planText(c)));
  expect(bind?.board.opp.active?.noRetreat).toBe(5);
  // The user's Active bound on the opponent's last turn (half-turn 4) can't retreat on this one (5).
  const bound = snap(side('me', mon('Teal Mask Ogerpon ex', [G], 0, { noRetreat: 4 }), [mon('Mega Venusaur ex', [G, G, G, G])]), side('opp', mon('Dreepy')));
  expect(gen(bound).some(x => /Retreat Teal Mask Ogerpon ex/.test(planText(x)))).toBe(false);
  const free = snap(side('me', mon('Teal Mask Ogerpon ex', [G]), [mon('Mega Venusaur ex', [G, G, G, G])]), side('opp', mon('Dreepy')));
  expect(gen(free).some(x => /Retreat Teal Mask Ogerpon ex/.test(planText(x)))).toBe(true);
});

it("Push Down sends the Defending Pokémon to the Bench and brings up their most powered Benched Pokémon", () => {
  withCardIds({ bayleef: 'me1_9' }, () => {
    const start = snap(side('me', mon('Bayleef', [G, G])), side('opp', mon('Dragapult ex', [], 0), [mon('Dreepy'), mon('Drakloak', [D, D])]));
    const push = gen(start).find(c => /Push Down/.test(planText(c)));
    expect(push, gen(start).map(planText).join('\n')).toBeDefined();
    expect(push!.board.opp.active?.name).toBe('Drakloak');
    expect(push!.board.opp.bench.map(m => m.name)).toContain('Dragapult ex');
  });
});

it("counts Lillie's Determination as 8 cards at 6 Prize cards and 6 otherwise", () => {
  expect(supporterDraws("Lillie's Determination", 3, 6)).toBe(8);
  expect(supporterDraws("Lillie's Determination", 3, 4)).toBe(6);
});

it('knows Scoop Up Cyclone as a card the replay reads from the log', () => {
  expect(scoopsUp('Scoop Up Cyclone')).toBe(true);
  expect(scoopsUp('Switch')).toBe(false);
});
