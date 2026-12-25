// Budew's Item lock (Itchy Pollen): 100 points while the opponent's next turn is their 4th or earlier
// (docs/item-lock-value.md).
import { expect, it } from 'vitest';
import { analyze } from '../analyze';
import { pokemon } from '../cards';
import { itemLockOdds } from '../effects';
import { ADDED, type TurnReview } from '../policy';
import { D, generator, mon, planText, side, snap } from './board';

const gen = generator();

it('reads which attacks stop Items, and at what odds', () => {
  const odds = (name: string, attack: string) => itemLockOdds(pokemon(name)?.at.find(a => a.n === attack)?.t);
  expect(odds('Budew', 'Itchy Pollen')).toBe(1);
  expect(odds('Mega Absol ex', 'Terminal Period')).toBe(0);
  expect(itemLockOdds("Flip a coin. If heads, during your opponent's next turn, they can't play any Item cards from their hand.")).toBe(0.5);
  expect(itemLockOdds(undefined)).toBe(0);
});

it('marks a line that ends in Itchy Pollen, and no line that attacks with something else', () => {
  const lines = gen(snap(side('me', mon('Budew'), [mon('Mega Absol ex', [D, D, D])]), side('opp', mon('Mega Kangaskhan ex'))), ['Switch']);
  const locks = lines.filter(c => /Itchy Pollen/.test(planText(c)));
  expect(locks.length).toBeGreaterThan(0);
  expect(locks.every(c => c.board.itemLock === 1)).toBe(true);
  const others = lines.filter(c => !/Itchy Pollen/.test(planText(c)));
  expect(others.length).toBeGreaterThan(0);
  expect(others.every(c => !c.board.itemLock)).toBe(true);
});

it('still plans Itchy Pollen when its damage is stopped', () => {
  // Genesect ex resists Grass by 30.
  const lines = gen(snap(side('me', mon('Budew'), [mon('Munkidori')]), side('opp', mon('Genesect ex'))));
  const lock = lines.find(c => /Budew uses Itchy Pollen: they can't play Items next turn/.test(planText(c)));
  expect(lock?.board.itemLock).toBe(1);
  expect(lock?.board.opp.active?.damage).toBe(0);
});

/** A game in which Me goes second and ends every turn but the last with Itchy Pollen. */
const log = (turns: number) => [
  'Setup', 'Me chose tails for the opening coin flip.', 'Opp won the coin toss.', 'Opp decided to go first.',
  'Me drew 7 cards for the opening hand.', '- 7 drawn cards.', '   • Budew, Munkidori, Boss\'s Orders, Boss\'s Orders, Switch, Switch, Switch',
  'Opp drew 7 cards for the opening hand.', '- 7 drawn cards.',
  'Me played Budew to the Active Spot.', 'Me played Munkidori to the Bench.',
  'Opp played Mega Kangaskhan ex to the Active Spot.', '',
  ...Array.from({ length: turns }, (_, i) => [
    `Turn # ${i + 1} - Opp's Turn`, 'Opp drew a card.', 'Opp ended their turn.', '',
    `Turn # ${i + 1} - Me's Turn`, "Me drew Boss's Orders.", "Me's Budew used Itchy Pollen on Opp's Mega Kangaskhan ex for 10 damage.", '',
  ]).flat(),
  `Turn # ${turns + 1} - Opp's Turn`, 'Opp drew a card.', 'Opp ended their turn.',
].join('\n');

it("scores the user's own Itchy Pollen through the opponent's 4th turn, and nothing after", () => {
  const a = analyze(log(5), '');
  if ('error' in a) throw new Error(a.error);
  const mine = a.user === 'Me' ? a : (analyze(log(5), '', true) as typeof a);
  expect(ADDED.itemLock.w).toBe(100);
  // Me's turn n is followed by the opponent's turn n + 1.
  const points = mine.reviews.map((r: TurnReview) => [r.turn, r.actualTerms.added, r.actualRaw.itemLock]);
  expect(points).toEqual([[1, 100, 1], [2, 100, 1], [3, 100, 1], [4, 0, 0], [5, 0, 0]]);
});
