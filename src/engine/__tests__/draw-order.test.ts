// A line may use a card only once the player holds it (drawOrder.ts, engine 28). From Avin's TCG Live game
// (src/sample/realLogJudgeDraws.txt, 2026-12-11): on their 4th turn the best line benched a Teal Mask Ogerpon ex that only
// their Judge drew, and a Teal Mask Ogerpon that only the new Ogerpon's Teal Dance drew, as if both were in hand from the
// start. The line now plays them after those draws, and says what each draw brought.
import { readFileSync } from 'node:fs';
import { it, expect, describe } from 'vitest';
import { orderLine, splitFound, type Find } from '../drawOrder';
import { applyStep, playLine } from '../../components/lineSteps';
import { withCardIds } from '../cards';
import type { Snapshot } from '../game';
import { reviewOk } from './reviewed';

const log = readFileSync(new URL('../../sample/realLogJudgeDraws.txt', import.meta.url), 'utf8');
const steps = (xs: string[]) => xs.map(text => ({ text }));
const texts = (xs: { text: string }[] | null) => xs?.map(s => s.text) ?? null;

describe('the Judge turn (realLogJudgeDraws, turn 4)', () => {
  const a = reviewOk(log);
  const t4 = a.reviews.find(r => r.turn === 4)!;
  const lines = [t4.plan, ...t4.alternatives.map(x => x.plan)];

  it('plays the drawn Ogerpon only after the draws that found them', () => {
    const plan = t4.plan.map(p => p.text);
    const judge = plan.findIndex(p => /^Judge.*; you get .*Teal Mask Ogerpon ex/.test(p));
    const benchEx = plan.indexOf('Bench Teal Mask Ogerpon ex');
    const dance = plan.findIndex(p => /Teal Dance .*; you get Teal Mask Ogerpon$/.test(p));
    const benchOgerpon = plan.indexOf('Bench Teal Mask Ogerpon');
    expect(judge, plan.join('\n')).toBeGreaterThanOrEqual(0);
    expect(benchEx).toBeGreaterThan(judge);
    expect(dance).toBeGreaterThan(benchEx);
    expect(benchOgerpon).toBeGreaterThan(dance);
    // Bulbasaur goes to the Bench before Judge shuffles the hand away.
    expect(plan.indexOf('Bench Bulbasaur')).toBeLessThan(judge);
  });

  it('shows on the mat a hand that holds every card each step plays', () => {
    withCardIds(a.parsed.cardIds, () => {
      // The app plays an engine line from the board after the turn's draw (Summary.tsx engineAt).
      const start = a.snaps[t4.startEvent + 2];
      for (const plan of lines) {
        let before: Snapshot = start;
        for (const s of playLine(start, plan, a.user, a.opponent)) {
          const hand = before.sides[a.user].handKnown;
          const card = s.text.match(/^Bench (.+)$/)?.[1] ?? s.text.match(/^Evolve .+ into (.+)$/)?.[1] ?? s.text.match(/^Attach (.+?) to /)?.[1];
          if (card) expect(hand, `${s.text}\n${plan.map(p => p.text).join('\n')}`).toContain(card);
          expect(s.board.sides[a.user].handUnknown).toBe(0);
          before = s.board;
        }
      }
    });
  });
});

describe('orderLine', () => {
  const judge: Find = { by: 'Judge', ability: false, gains: ['Teal Mask Ogerpon ex', 'Basic Grass Energy'], wipes: true, lost: [] };
  const dance: Find = { by: 'Teal Dance', user: 'Teal Mask Ogerpon ex', ability: true, gains: ['Teal Mask Ogerpon'], wipes: false, lost: [] };

  it('leaves a line that only plays cards held from the start as it is', () => {
    const plan = steps(['Bench Bulbasaur', 'Mega Venusaur ex uses Jungle Dump for 240 on Zorua']);
    expect(orderLine(plan, ['Bulbasaur', 'Judge'], ['Mega Venusaur ex'], [judge], true)).toBe(plan);
  });

  it('writes in the draw, plays the shuffled-away card before it, and the drawn card after', () => {
    const plan = steps(['Bench Teal Mask Ogerpon ex', 'Bench Bulbasaur', 'Mega Venusaur ex uses Jungle Dump for 240 on Zorua']);
    expect(texts(orderLine(plan, ['Bulbasaur', 'Judge'], ['Mega Venusaur ex'], [judge], true))).toEqual([
      'Bench Bulbasaur',
      'Judge; you get Teal Mask Ogerpon ex, Basic Grass Energy (your hand went into your deck first)',
      'Bench Teal Mask Ogerpon ex',
      'Mega Venusaur ex uses Jungle Dump for 240 on Zorua',
    ]);
  });

  it("drops a line that uses a Supporter's draw while playing another Supporter", () => {
    const plan = steps(['Bench Teal Mask Ogerpon ex']);
    expect(orderLine(plan, ['Judge'], ['Mega Venusaur ex'], [judge], false)).toBeNull();
  });

  it("drops a line that uses an Ability's draw without using the Ability", () => {
    const plan = steps(['Bench Teal Mask Ogerpon']);
    expect(orderLine(plan, ['Basic Grass Energy'], ['Teal Mask Ogerpon ex'], [dance], true)).toBeNull();
    const withDance = steps(['Teal Mask Ogerpon ex: Teal Dance (Basic Grass Energy to Teal Mask Ogerpon ex)', 'Bench Teal Mask Ogerpon']);
    expect(texts(orderLine(withDance.reverse(), ['Basic Grass Energy'], ['Teal Mask Ogerpon ex'], [dance], true))).toEqual([
      'Teal Mask Ogerpon ex: Teal Dance (Basic Grass Energy to Teal Mask Ogerpon ex); you get Teal Mask Ogerpon',
      'Bench Teal Mask Ogerpon',
    ]);
  });
});

it('plays a written-in draw on the mat: the hand goes back, the named cards come in', () => {
  const me = { name: 'me', active: null, bench: [], prizesLeft: 6, handKnown: ['Bulbasaur', 'Judge'], handUnknown: 0, deck: 30, discard: [], seen: {}, prizeCardsSeen: [], supporterPlayed: false, energyAttached: false };
  const op = { ...me, name: 'op', handKnown: [] };
  const board: Snapshot = { eventIdx: 0, turn: 3, seq: 5, turnPlayer: 'me', sides: { me, op } };
  const text = 'Judge; you get Teal Mask Ogerpon ex, Basic Grass Energy (your hand went into your deck first)';
  expect(splitFound(text)).toEqual({ text: 'Judge', found: ['Teal Mask Ogerpon ex', 'Basic Grass Energy'], wipes: true, lost: [] });
  const r = applyStep(board, text, 'me', 'op', undefined);
  expect(r.board.sides.me.handKnown).toEqual(['Teal Mask Ogerpon ex', 'Basic Grass Energy']);
  expect(r.board.sides.me.discard).toEqual(['Judge']);
  expect(r.board.sides.me.deck).toBe(29); // Bulbasaur back in, two drawn
  expect(r.fx).toMatchObject({ kind: 'card', card: 'Judge' });
});
