// The turn in stages (docs/realistic-draws-plan.md, step 1): a line starts from the real board and hand after one of the
// turn's draws, and never uses a card before it was drawn. From Avin's report (2026-12-24, a Greninja ex game): turn 3 was
// a Mistake for a line that played the Boss's Orders the third Trade found instead of the Hilda played before it.
import { it, expect, describe } from 'vitest';
import { readFileSync } from 'node:fs';
import { withCardIds } from '../cards';
import { splitFound } from '../drawOrder';
import { playLine } from '../../components/lineSteps';
import { realLog, reviewOk } from './reviewed';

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
const turnOf = (mine: string, turn: string) => reviewOk(`Setup
Player chose tails for the opening coin flip.
Opponent won the coin toss.
Opponent decided to go first.
Player drew 7 cards for the opening hand.
- 7 drawn cards.
Opponent drew 7 cards for the opening hand.
- 7 drawn cards.
${mine}
Opponent played Blaziken ex to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
${turn}
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.
`).reviews[0];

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
