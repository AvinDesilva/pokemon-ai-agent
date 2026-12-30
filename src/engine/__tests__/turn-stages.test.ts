// The turn in stages (docs/realistic-draws-plan.md, step 1): a line starts from the real board and hand after one of the
// turn's draws, and never uses a card before it was drawn. From Avin's report (2026-12-24, a Greninja ex game): turn 3 was
// a Mistake for a line that played the Boss's Orders the third Trade found instead of the Hilda played before it.
import { it, expect, describe, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { withCardIds } from '../cards';
import { analyze } from '../analyze';
import { attachSource } from '../game';
import { isRandomReveal } from '../order';
import type { LogEvent } from '../parser';
import { splitFound } from '../drawOrder';
import { playLine } from '../../components/lineSteps';
import { realLog, reviewOk } from './reviewed';

// Whole games: seconds each on a busy CI runner, over the 5 s default (2026-12-30).
vi.setConfig({ testTimeout: 30_000 });

const sample = (name: string) => readFileSync(new URL(`../../sample/${name}.txt`, import.meta.url), 'utf8');
const hammer = sample('realLogVoltaicHammer');
const linesOf = (r: ReturnType<typeof reviewOk>['reviews'][number]) => [r.plan, ...r.alternatives.map(x => x.plan)];
const texts = (r: ReturnType<typeof reviewOk>['reviews'][number]) => linesOf(r).map(p => p.map(s => s.text));

describe('the three Trades (realLogVoltaicHammer, turn 3)', () => {
  const t3 = reviewOk(hammer).reviews.find(r => r.turn === 3)!;

  it('is not a Mistake for a Boss\'s Orders the player had yet to draw', () => {
    expect(['Best', 'Good']).toContain(t3.label);
    expect(texts(t3).flat().filter(t => /Boss's Orders/.test(t))).toEqual([]);
  });

  it('says which draw a line starts after, and what of it the line plays', () => {
    expect(texts(t3)[0][0]).toBe('After your second Trade, holding Judge');
  });

  it('gives the lines before the last Trade the same way whatever that Trade drew', () => {
    const at = hammer.lastIndexOf("Boss's Orders", hammer.indexOf('Energy Retrieval', hammer.indexOf('Hilda.')) + 40);
    const before = (r: typeof t3) => linesOf(r).filter(p => !/third Trade/.test(p[0].text)).map(p => p.map(s => s.text));
    const other = hammer.slice(0, at) + 'Night Stretcher' + hammer.slice(at + "Boss's Orders".length);
    expect(other).not.toBe(hammer);
    const again = reviewOk(other).reviews.find(r => r.turn === 3)!;
    expect(before(again).length).toBeGreaterThan(0);
    expect(before(again)[0]).toEqual(before(t3)[0]);
  });
});

it('plays only cards in the hand at that moment, on every line of the sample games', () => {
  for (const log of [hammer, sample('realLogOgerpon'), sample('realLogJudgeDraws'), realLog(2), realLog(4)]) {
    const a = reviewOk(log);
    withCardIds(a.parsed.cardIds, () => {
      for (const r of a.reviews) for (const plan of linesOf(r)) {
        if (plan[0].from === undefined) continue;
        const from = a.snaps[plan[0].from];
        const me = from.sides[a.user];
        const hand = [...me.handKnown, ...(a.hidden[plan[0].from] ?? [])];
        for (const { text } of plan.slice(1)) {
          const card = text.match(/^Bench (.+)$/)?.[1] ?? text.match(/^Evolve .+ into (.+)$/)?.[1] ?? text.match(/^Attach (.+?) to /)?.[1];
          if (card) {
            expect(hand, `turn ${r.turn}: ${plan.map(p => p.text).join(' > ')}`).toContain(card);
            hand.splice(hand.indexOf(card), 1);
          }
          hand.push(...splitFound(text).found, ...(text.match(/, (.+) to your hand$/)?.slice(1) ?? []));
        }
        // What the turn had used up is used up for the line too.
        if (me.energyAttached) expect(plan.some(p => /^Attach .+ Energy to /.test(p.text))).toBe(false);
        if (me.supporterPlayed) expect(plan.some(p => /^(Boss's Orders|Crispin|Judge|Hilda|Lillie's Determination)\b/.test(p.text))).toBe(false);
      }
    });
  }
}, 30_000);

it('plays such a line back on the board it starts from', () => {
  const a = reviewOk(hammer);
  const t3 = a.reviews.find(r => r.turn === 3)!;
  const steps = playLine(a.snaps[t3.startEvent + 2], t3.plan, a.user, a.opponent, t3.highlight, a.k, a.snaps);
  expect(steps[0]).toEqual({ text: t3.plan[0].text, board: a.snaps[t3.plan[0].from!], fx: null });
  expect(steps[1].fx).toMatchObject({ kind: 'attach' });
});

/** A made-up game whose second turn is the user's: the board of both players, then the turn. */
const turnLog = (mine: string, turn: string, theirs = '') => `Setup
Player chose tails for the opening coin flip.
Opponent won the coin toss.
Opponent decided to go first.
Player drew 7 cards for the opening hand.
- 7 drawn cards.
Opponent drew 7 cards for the opening hand.
- 7 drawn cards.
${mine}
Opponent played Blaziken ex to the Active Spot.${theirs}

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
${turn}
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.
`;
const turnOf = (mine: string, turn: string, theirs?: string) => reviewOk(turnLog(mine, turn, theirs)).reviews[0];

it("opens a stage after an Ability's look at the top of the deck, and never holds the Energy it attached", () => {
  const r = turnOf('Player played Toxel to the Active Spot.', `Player drew Basic Lightning Energy.
Player played Mega Rayquaza ex to the Bench.
Player's Mega Rayquaza ex used Ruler's Roar.
- Player attached Basic Fire Energy to Mega Rayquaza ex on the Bench.`);
  expect(texts(r).flat().filter(t => /^Attach Basic Fire Energy/.test(t))).toEqual([]);
  expect(texts(r)).toContainEqual(["After your Ruler's Roar", 'Attach Basic Lightning Energy to Mega Rayquaza ex']);
  expect(r.label).not.toBe('Best');
});

it('counts the draw of an Energy that draws when it is attached as one of the turn\'s draws', () => {
  const r = turnOf('Player played Toxel to the Active Spot.', `Player drew Enriching Energy.
Player attached Enriching Energy to Toxel in the Active Spot.
Enriching Energy was activated.
- Player drew 4 cards.
   • Dunsparce, Toxel, Boss's Orders, Buneary
Player played Dunsparce to the Bench.`);
  const benching = texts(r).filter(p => p.some(t => /^Bench (Dunsparce|Buneary|Toxel)$/.test(t)));
  expect(benching.length).toBeGreaterThan(0);
  for (const p of benching) expect(p[0]).toMatch(/^After your Enriching Energy/);
});

it("doesn't use an Ability again that the turn had used before the draw", () => {
  const r = turnOf(`Player played Toxel to the Active Spot.
Player played Teal Mask Ogerpon ex to the Bench.`, `Player drew Basic Grass Energy.
Player's Teal Mask Ogerpon ex used Teal Dance.
- Player attached Basic Grass Energy to Teal Mask Ogerpon ex on the Bench.
- Player drew Basic Grass Energy.`);
  const after = texts(r).filter(p => /^After your Teal Dance/.test(p[0]));
  expect(after.length).toBeGreaterThan(0);
  expect(after[0]).toContain('Attach Basic Grass Energy to Teal Mask Ogerpon ex');
  for (const p of after) expect(p.slice(1).filter(t => /Teal Dance/.test(t))).toEqual([]);
});

it('counts the hand of its own moment for an attack that counts it (Powerful Hand)', () => {
  // Scratchy's log (PR 157): 6 cards in hand once the Energy is attached, so 12 counters, before Lillie's or never.
  const r = turnOf('Player played Alakazam to the Active Spot.', `Player drew Basic Psychic Energy.
Player attached Basic Psychic Energy to Alakazam in the Active Spot.
Player played Lillie's Determination.
- Player shuffled 5 cards into their deck.
   • Boss's Orders, Basic Grass Energy, Basic Grass Energy, Basic Grass Energy, Basic Grass Energy
- Player drew 8 cards.
   • Toxel, Toxel, Buneary, Buneary, Dunsparce, Dunsparce, Dunsparce, Dunsparce`, '\nOpponent played Alakazam to the Bench.');
  const counters = (p: string[]) => +(p.join(' > ').match(/Powerful Hand: (\d+) damage counters/)?.[1] ?? 0);
  const start = texts(r).filter(p => !/^After /.test(p[0]) && counters(p));
  expect(start.length).toBeGreaterThan(0);
  for (const p of start) expect(counters(p)).toBeLessThanOrEqual(12);
  for (const p of texts(r)) expect(counters(p)).toBeLessThanOrEqual(16);
  expect(r.label).not.toBe('Mistake');
});

it("finishes a draw Supporter's turn without the Ability used before it (the draw check)", () => {
  const list = `4 Teal Mask Ogerpon ex\n4 Lillie's Determination\n4 Ultra Ball\n48 Basic Grass Energy`;
  const a = analyze(turnLog('Player played Teal Mask Ogerpon ex to the Active Spot.', `Player drew Basic Grass Energy.
Player's Teal Mask Ogerpon ex used Teal Dance.
- Player attached Basic Grass Energy to Teal Mask Ogerpon ex in the Active Spot.
- Player drew Lillie's Determination.
Player played Lillie's Determination.
- Player shuffled 5 cards into their deck.
   • Basic Grass Energy, Basic Grass Energy, Basic Grass Energy, Basic Grass Energy, Ultra Ball
- Player drew 8 cards.
   • Basic Grass Energy, Basic Grass Energy, Basic Grass Energy, Basic Grass Energy, Basic Grass Energy, Basic Grass Energy, Ultra Ball, Ultra Ball`), list, false, { draw: {} });
  if ('error' in a) throw new Error(a.error);
  const r = a.reviews[0];
  // 20 when a finish could Teal Dance again (one more Energy, for Myriad Leaf Shower).
  expect(r.draw!.options.find(o => o.card === "Lillie's Determination")!.value).toBeLessThan(0);
});

it('takes a search a coin decides as a random reveal, and reads where Energy came from', () => {
  const played = (card: string) => isRandomReveal({ kind: 'playTrainer', card } as LogEvent);
  expect(played('Poké Ball')).toBe(true);
  expect(played('Ultra Ball')).toBe(false);
  const from = (card: string, attack: string) => attachSource({ kind: 'ability', card, attack } as LogEvent);
  expect(from('Mega Rayquaza ex', "Ruler's Roar")).toBe('deck');
  expect(from('Heliolisk', 'Frilled Generator')).toBe('deck');
  expect(from('Bloodmoon Ursaluna', 'Battle-Hardened')).toBe('hand');
  expect(from('Teal Mask Ogerpon ex', 'Teal Dance')).toBe('hand');
});

describe("the plan's scenarios", () => {
  const board = `Player played Greninja ex to the Active Spot.
Player played N's Zoroark ex to the Bench.`;
  const bench = '\nOpponent played Meowth ex to the Bench.';
  const trade = (discard: string, drew: string) => `Player's N's Zoroark ex used Trade.
- Player discarded ${discard}.
- Player drew 2 cards.
   • ${drew}`;
  const attack = "Player's Greninja ex used Shinobi Blade on Opponent's Blaziken ex for 170 damage.";

  it("2: still offers the Knock Out with a Boss's Orders the Trade drew, and says it was held", () => {
    const r = turnOf(board, `Player drew Basic Water Energy.
Player attached Basic Water Energy to Greninja ex in the Active Spot.
${trade('Buneary', "Boss's Orders, Toxel")}
${attack}`, bench);
    expect(texts(r)[0][0]).toMatch(/^After your Trade, holding Boss's Orders/);
    expect(texts(r)[0].join(' > ')).toMatch(/Boss's Orders on Meowth ex > .*Knocking it Out/);
    expect(['Inaccuracy', 'Mistake']).toContain(r.label);
  });

  it('4: does not mark down an attachment made before a better Energy was drawn', () => {
    const r = turnOf(board, `Player drew Basic Darkness Energy.
Player attached Basic Darkness Energy to N's Zoroark ex on the Bench.
${trade('Buneary', 'Basic Water Energy, Toxel')}`, bench);
    expect(texts(r).flat().filter(t => /^Attach Basic Water Energy/.test(t))).toEqual([]);
  });

  it('5: still calls a Knock Out with cards held from the start missed', () => {
    const r = turnOf(board, `Player drew Boss's Orders.
Player attached Basic Water Energy to Greninja ex in the Active Spot.
${trade('Buneary', 'Dunsparce, Toxel')}
${attack}`, bench);
    expect(texts(r)[0].join(' > ')).toMatch(/Boss's Orders on Meowth ex > .*Knocking it Out/);
    expect(['Inaccuracy', 'Mistake']).toContain(r.label);
  });
});

it('never holds a Pokémon a Stadium evolved from the deck, nor pays the Stadium again to use it', () => {
  const a = reviewOk(turnLog('Player played Totodile to the Active Spot.', `Player drew Basic Water Energy.
Player played Grand Tree to the Stadium spot.
Player played Grand Tree.
- Player evolved Totodile to Croconaw in the Active Spot.
- Player evolved Croconaw to Feraligatr in the Active Spot.
- Player shuffled their deck.
Player attached Basic Water Energy to Feraligatr in the Active Spot.`));
  const r = a.reviews[0];
  // 7 cards (Totodile is in play: 6), the turn's draw, less Grand Tree and the Energy.
  const end = a.snaps[r.endEvent + 1].sides.Player;
  expect(end.handKnown.length + end.handUnknown).toBe(5);
  expect(end.discard).toEqual([]);
  expect(a.hidden[r.startEvent + 1]).toEqual(['Grand Tree']);
  expect(texts(r).flat().filter(t => /^(Evolve|Rare Candy)/.test(t))).toEqual([]);
});

it("holds a Prize card only once it was taken, when other lines come before it in the log", () => {
  const r = turnOf(`Player played Dragapult ex to the Active Spot.
Player played Munkidori to the Bench.`, `Player drew Basic Darkness Energy.
Player attached Basic Darkness Energy to Munkidori on the Bench.
Player's Munkidori used Adrena-Brain.
- Player moved 3 damage counters from Player's Dragapult ex to Opponent's Fan Rotom.
Opponent's Fan Rotom was Knocked Out!
Player took a Prize card.
Battle Cage was activated.
- Damage to Blaziken ex was prevented.
Toxel was added to Player's hand.
Player played Toxel to the Bench.`, '\nOpponent played Fan Rotom to the Bench.');
  for (const p of texts(r)) if (p.includes('Bench Toxel')) expect(p[0]).toMatch(/^After taking a Prize card/);
});
