// Flat bonuses that hang on the board: "If <condition>, this attack does N more damage", and optional discards.
import { it, expect } from 'vitest';
import { bestAttack, type AttackCtx } from '../knowledge';
import { playLine } from '../../components/lineSteps';
import type { Mon } from '../game';
import { reviewOk } from './reviewed';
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

it('Metallic Hammer discards 3 Metal Energy for +150, only for a better chance of a Knock Out', () => {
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

it('Metallic Hammer keeps its Energy when 300 would not Knock Out either', () => {
  const metagross = mon('Metagross', n(M, 4));
  const tough = mon('Mega Venusaur ex'); // 380 HP
  expect(bestAttack(k, metagross, { defender: tough })).toMatchObject({ damage: 150 });
  expect(bestAttack(k, metagross, { defender: tough })!.back).toBeUndefined();
});

it('Dynamic Blaze takes all its Energy with the bonus, and keeps it without', () => {
  const R = 'Basic Fire Energy';
  const ogerpon = mon('Hearthflame Mask Ogerpon ex', n(R, 3));
  expect(bestAttack(k, ogerpon, { defender: mon('Mega Venusaur ex') })).toMatchObject({ back: { to: 'discard', cards: n(R, 3) } });
  expect(bestAttack(k, ogerpon, { defender: mon('Munkidori') })!.back).toBeUndefined();
});

/** Budew is Knocked Out on their first turn, then Krookodile attacks. `how`: the lines that Knock it Out. */
const vengeful = (how: string) => `Setup
Me chose tails for the opening coin flip.
Opp won the coin toss.
Opp decided to go first.
Me drew 7 cards for the opening hand.
- 7 drawn cards.
   • Krookodile, Budew, Boss's Orders, Boss's Orders, Boss's Orders, Boss's Orders, Boss's Orders
Opp drew 7 cards for the opening hand.
- 7 drawn cards.
Me played Krookodile to the Active Spot.
Me played Budew to the Bench.
Opp played Genesect ex to the Active Spot.
Opp played Munkidori to the Bench.

Turn # 1 - Opp's Turn
Opp drew a card.
${how}Me's Budew was Knocked Out!
Opp took a Prize card.
A card was added to Opp's hand.
Opp ended their turn.

Turn # 1 - Me's Turn
Me drew Basic Darkness Energy.
Me attached Basic Darkness Energy to Krookodile in the Active Spot.
Me's Krookodile used Vengeful Fang on Opp's Genesect ex for 60 damage.

Turn # 2 - Opp's Turn
Opp drew a card.
Opp ended their turn.
`;
const suggested = (log: string) => JSON.stringify(reviewOk(log).reviews.map(r => r.plan));

it('"Knocked Out by damage from an attack" needs an attack, not just any Knock Out', () => {
  expect(suggested(vengeful(''))).not.toContain('Vengeful Fang for 220');
  expect(suggested(vengeful("Opp's Genesect ex used Protect Charge on Me's Budew for 150 damage.\n"))).toContain('Vengeful Fang for 220');
});

/** Dynamic Blaze hits their Active; their Krookodile, with one Darkness Energy, is next. */
const thenTheirs = (active: string, ko: boolean) => `Setup
Me chose tails for the opening coin flip.
Opp won the coin toss.
Opp decided to go first.
Me drew 7 cards for the opening hand.
- 7 drawn cards.
   • Hearthflame Mask Ogerpon ex, Budew, Basic Water Energy, Basic Water Energy, Basic Water Energy, Basic Water Energy, Basic Water Energy
Opp drew 7 cards for the opening hand.
- 7 drawn cards.
Me played Hearthflame Mask Ogerpon ex to the Active Spot.
Me played Budew to the Bench.
Opp played ${active} to the Active Spot.
Opp played Krookodile to the Bench.

Turn # 1 - Opp's Turn
Opp drew a card.
Opp attached Basic Darkness Energy to Krookodile on the Bench.
Opp ended their turn.

Turn # 1 - Me's Turn
Me drew Basic Fire Energy.
Me attached Basic Fire Energy to Hearthflame Mask Ogerpon ex in the Active Spot.

Turn # 2 - Opp's Turn
Opp drew a card.
Opp ended their turn.

Turn # 2 - Me's Turn
Me drew Basic Fire Energy.
Me attached Basic Fire Energy to Hearthflame Mask Ogerpon ex in the Active Spot.

Turn # 3 - Opp's Turn
Opp drew a card.
Opp ended their turn.

Turn # 3 - Me's Turn
Me drew Basic Fire Energy.
Me attached Basic Fire Energy to Hearthflame Mask Ogerpon ex in the Active Spot.
Me's Hearthflame Mask Ogerpon ex used Dynamic Blaze on Opp's ${active} for 140 damage.
${ko ? `Opp's ${active} was Knocked Out!
Me took a Prize card.
A card was added to Me's hand.
Opp's Krookodile is now in the Active Spot.
` : ''}
Turn # 4 - Opp's Turn
Opp drew a card.
Opp ended their turn.
`;

it('their reply counts Vengeful Fang after the turn Knocked Out their Pokémon', () => {
  const replyPrizes = (log: string) => reviewOk(log).reviews.at(-1)!.actualLook!.replyPrizes;
  expect(replyPrizes(thenTheirs('Budew', true))).toBeGreaterThan(1); // 220 takes Ogerpon's 2 Prize cards
  expect(replyPrizes(thenTheirs('Mega Venusaur ex', false))).toBeLessThan(0.5); // 60 doesn't
});
