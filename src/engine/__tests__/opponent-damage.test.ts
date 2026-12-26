// What their next attack can do, from what the turn could know: no damage seen later in the log, Energy discarded for
// damage (Voltaic Hammer), counts read off the board, and Energy their Abilities attach from the hand (Buddy Boost).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { __test } from '../policy';
import { bestAttack, knowledgeBefore, type AttackCtx, type Knowledge } from '../knowledge';
import { boardCount, discardAttack, eachKindAbility } from '../effects';
import { energyChance, oppCards } from '../decks';
import { pokemon } from '../cards';
import { playLine } from '../../components/lineSteps';
import type { Mon } from '../game';
import { D, F, G, P, R, k, mon, side, snap, generator, planText } from './board';
import { reviewOk } from './reviewed';

const L = 'Basic Lightning Energy';
const W = 'Basic Water Energy';
const attack = (m: Mon, ctx: AttackCtx = {}) => bestAttack(k, m, ctx);
const text = (card: string, name: string) => pokemon(card)!.at.find(a => a.n === name)!.t;

describe('damage seen in the log', () => {
  const seen = (ats: number[], damages: number[]): Knowledge => ({
    mons: { Mystery: { name: 'Mystery', attacks: { Zap: { name: 'Zap', damages, energyAtUse: damages.map(() => 1), ats } }, hpLower: 0, isBasic: true } },
  });

  it('counts only up to the end of the turn', () => {
    const all = seen([10, 40], [50, 300]);
    expect(knowledgeBefore(all, 30).mons.Mystery.attacks.Zap).toEqual({ name: 'Zap', damages: [50], energyAtUse: [1], ats: [10] });
    expect(knowledgeBefore(all, 10).mons.Mystery.attacks).toEqual({});
    expect(knowledgeBefore(all, 50)).toBe(all);
  });

  it("keeps the turn's own attack", () => {
    expect(knowledgeBefore(seen([10, 40], [50, 300]), 30, 45).mons.Mystery.attacks.Zap.damages).toEqual([50, 300]);
  });
});

describe('Energy discarded for damage', () => {
  it('reads who gives up which Energy', () => {
    expect(discardAttack(text('Electivire', 'Voltaic Hammer'))).toEqual({ each: 60, max: Infinity, all: false, basic: true, from: 'self' });
    expect(discardAttack(text('Raging Bolt ex', 'Bellowing Thunder'))).toMatchObject({ each: 70, basic: true, from: 'any' });
    expect(discardAttack(text("Team Rocket's Mewtwo ex", 'Erasure Ball'))).toMatchObject({ each: 60, max: 2, from: 'bench' });
    expect(discardAttack(text('Galvantula', 'Discharge'))).toMatchObject({ each: 50, all: true, type: 'L', from: 'self' });
    expect(discardAttack(text('Gholdengo ex', 'Make It Rain'))).toBeNull(); // from the hand: the board can't tell
  });

  it('Voltaic Hammer does 60 for each Basic Energy on Electivire, and nothing it has seen changes that', () => {
    expect(attack(mon('Electivire', [L, L, R]))?.name).not.toBe('Voltaic Hammer'); // 3 Energy can't pay for it
    expect(attack(mon('Electivire', [L, L, R, L]))).toMatchObject({ name: 'Voltaic Hammer', damage: 240 });
    const later: Knowledge = { mons: { Electivire: { name: 'Electivire', attacks: { 'Voltaic Hammer': { name: 'Voltaic Hammer', damages: [600], energyAtUse: [5] } }, hpLower: 0, isBasic: false } } };
    expect(bestAttack(later, mon('Electivire', [L, L, R, L]))?.damage).toBe(240);
  });

  it('discards the fewest cards that Knock Out, or all of them when none do', () => {
    const five = mon('Electivire', [L, L, R, L, L]);
    expect(attack(five, { defender: mon('Dragapult ex', [], 210) })?.back?.cards).toHaveLength(2); // 110 HP left
    expect(attack(five, { defender: mon('Dragapult ex') })).toMatchObject({ damage: 300, back: { to: 'discard', cards: [L, L, R, L, L] } });
  });

  it('keeps the Energy the attack needs, whatever order it was attached in', () => {
    for (const energy of [[L, F, G], [G, L, F], [L, G, F]]) {
      expect(attack(mon('Raging Bolt ex', energy), { defender: mon('Greninja ex', [], 250) })).toMatchObject({ name: 'Bellowing Thunder', damage: 70, back: { cards: [G] } });
    }
  });

  it('a line that uses Bellowing Thunder takes the Energy off the Pokémon that gave it, and plays back the same', () => {
    const start = snap(side('me', mon('Raging Bolt ex', [L, F]), [mon('Teal Mask Ogerpon ex', [G, G])]), side('opp', mon('Greninja ex', [], 170)));
    const c = generator()(start).find(x => /Bellowing Thunder for 140 on Greninja ex, Knocking it Out/.test(planText(x)))!;
    expect(planText(c)).toMatch(/discarding Basic Grass Energy from Teal Mask Ogerpon ex and Basic Grass Energy from Teal Mask Ogerpon ex$/);
    expect(c.board.me.active?.energy).toEqual([L, F]);
    expect(c.board.me.bench[0].energy).toEqual([]);
    const played = playLine(start, c.plan, 'me', 'opp').at(-1)!.board.sides.me;
    expect(played.bench[0].energy).toEqual([]);
    expect(played.active?.energy).toEqual([L, F]);
    expect(played.discard).toEqual([G, G]);
  });
});

describe('damage counted off the board', () => {
  it('counts Energy, Pokémon in play, damage counters and hands', () => {
    const count = (card: string, name: string, b: Partial<Parameters<typeof boardCount>[1]>) => boardCount(text(card, name), { mine: [], myBench: [], ...b });
    expect(count('Mega Rayquaza ex', 'Storm Emerald', { mine: [mon('Mega Rayquaza ex', [R, L, W]), mon('Munkidori', [D, R])] })).toBe(3);
    expect(count('Beedrill ex', 'Rumbling Bees', { mine: [mon('Beedrill ex'), mon('Beedrill'), mon('Kakuna')] })).toBe(2);
    expect(count("Team Rocket's Spidops", 'Rocket Rush', { mine: [mon("Team Rocket's Spidops"), mon("Team Rocket's Mewtwo ex"), mon('Munkidori')] })).toBe(2);
    expect(count('Dudunsparce ex', 'Tenacious Tail', { theirs: [mon('Greninja ex'), mon('Munkidori'), mon('Mew ex')] })).toBe(2);
    expect(count('Mega Froslass ex', 'Resentful Refrain', { theirHand: 7 })).toBe(7);
    expect(count("Cynthia's Spiritomb", 'Raging Curse', { myBench: [mon("Cynthia's Roserade", [], 30), mon('Munkidori', [], 50)] })).toBe(3);
  });

  it("leaves what the board can't tell unknown", () => {
    const none = { mine: [mon('Mew ex')], myBench: [], theirs: [], myHand: 5, theirHand: 5 };
    expect(boardCount(text('Kangaskhan', 'Dizzy Punch'), none)).toBeNull(); // coins
    expect(boardCount(text("Team Rocket's Honchkrow", 'Rocket Feathers'), none)).toBeNull(); // Supporters in the hand
    expect(boardCount(text('Mega Abomasnow ex', 'Hammer-lanche'), none)).toBeNull(); // the top of the deck
  });
});

describe('Buddy Boost', () => {
  const elec = mon('Electivire', [R, L, L]);
  const mag = mon('Magmortar');
  const opp = oppCards(side('opp', elec, [mag]), undefined, null);

  it('reads both types and both targets', () => {
    expect(eachKindAbility('Magmortar')).toEqual({ types: ['R', 'L'], names: ['Electivire', 'Magmortar'], targetTypes: [] });
    expect(eachKindAbility('Infernape')).toMatchObject({ types: ['R', 'F'], names: [] });
    expect(eachKindAbility('Teal Mask Ogerpon ex')).toBeNull();
  });

  it('adds up to two Energy to the attachment, each number of them at its own odds', () => {
    const pw = __test.withAttach(elec, [elec, mag], undefined, false, opp);
    expect(pw.mon.energy).toHaveLength(6);
    expect(pw.fewer?.map(f => f.mon.energy.length)).toEqual([5, 4]);
    expect(pw.p!).toBeLessThan(pw.fewer![0].p);
    expect(pw.fewer![0].p).toBeLessThan(pw.fewer![1].p);
    expect(pw.fewer![1].p).toBeLessThanOrEqual(energyChance(opp, [R, L, W, G, P, F, D, 'Basic Metal Energy']));
  });

  it('needs the Fire and the Lightning Energy themselves, not any two', () => {
    const four = mon('Electivire', [R, L, L, L]);
    const p = (board: Mon[], o = opp) => { const w = __test.withAttach(four, board, undefined, false, o); return [w.p!, ...(w.fewer ?? []).map(f => f.p)]; };
    expect(p([four, mag])[0]).toBeLessThan(energyChance(opp, [R, L, W, G, P, F, D, 'Basic Metal Energy'], 3));
    // Two Magmortar: up to four Ability cards, each number of them likelier than the next.
    const two = p([four, mag, mon('Magmortar')]);
    expect(two).toHaveLength(5);
    expect([...two].sort((a, b) => a - b)).toEqual(two);
  });

  it("doesn't reach a Pokémon it doesn't name", () => {
    const other = mon('Greninja ex', [W]);
    expect(__test.withAttach(other, [other, mag], undefined, false, opp).mon.energy).toHaveLength(2);
  });
});

describe("Avin's Voltaic Hammer game (realLogVoltaicHammer.txt)", () => {
  const log = readFileSync(new URL('../../sample/realLogVoltaicHammer.txt', import.meta.url), 'utf8');
  const turn3 = (l: string) => reviewOk(l).reviews.find(r => r.turn === 3)!;

  it('rates turn 3 the same when the log stops right after it', () => {
    const full = turn3(log);
    const lines = log.split('\n');
    const heads = lines.flatMap((l, i) => (/^Player(One|Two)'s Turn/.test(l) ? [i] : []));
    const mine = heads.filter(i => lines[i].startsWith("PlayerOne's"));
    const next = heads.find(i => i > mine[2])!; // their turn right after the user's third
    const cut = turn3(lines.slice(0, next + 1).join('\n') + '\n');
    expect(cut.actualLook).toEqual(full.actualLook);
    expect(cut.actualTerms.reply).toBe(full.actualTerms.reply);
    expect(cut.actualTerms.exposure).toBe(full.actualTerms.exposure);
  }, 20_000); // two whole reviews: 3 to 6 seconds on GitHub's machines, over the default limit of 5

  it("judges the threat by the board's Energy and the odds of more, not the 600 seen later", () => {
    expect(turn3(log).reason).not.toMatch(/600/);
    expect(turn3(log).actualLook.replyPrizes).toBeGreaterThan(0);
    expect(turn3(log).actualLook.replyPrizes).toBeLessThan(1);
  });
});
