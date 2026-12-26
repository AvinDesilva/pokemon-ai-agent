// The draws of Abilities and Items, judged by their odds and never by the cards that came (docs/realistic-draws-plan.md,
// step 3; checkStageDraws in policy.ts, StageDraw in drawCheck.ts).
import { it, expect, describe } from 'vitest';
import { analyze } from '../analyze';
import { chance, leastWorth, meanDiff } from '../drawCheck';

const DECK = ["4 N's Zorua JTG 97", "4 N's Zoroark ex JTG 98", '4 Riolu MEG 76', '4 Mega Lucario ex MEG 77', "4 Boss's Orders MEG 114", "4 Ciphermaniac's Codebreaking TEF 145", '4 Dudunsparce TEF 129', '22 Poké Pad ASC 198', '10 Basic Fighting Energy SVE 6'].join('\n');
const E = 'Basic Fighting Energy';

/** The player's second turn: Mega Lucario ex in front with no Energy, `bench` beside it, `hand` held from the start. */
const game = (hand: string[], turn: string, bench = "N's Zoroark ex") => `Setup
Player chose tails for the opening coin flip.
Opponent won the coin toss.
Opponent decided to go first.
Player drew 7 cards for the opening hand.
- 7 drawn cards.
   • ${['Mega Lucario ex', bench, 'Riolu', ...hand].join(', ')}
Opponent drew 7 cards for the opening hand.
- 7 drawn cards.
Player played Mega Lucario ex to the Active Spot.
Player played ${bench} to the Bench.
Player played Riolu to the Bench.
Opponent played Riolu to the Active Spot.
Opponent played Riolu to the Bench.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew Poké Pad.
${turn}
Opponent's Turn
Opponent drew a card.
Opponent ended their turn.
`;
const trade = (discard: string, drew: string) => `Player's N's Zoroark ex used Trade.
- Player discarded ${discard}.
- Player drew 2 cards.
   • ${drew}
`;
const attach = `Player attached ${E} to Mega Lucario ex in the Active Spot.\n`;
const KO = `Player's Mega Lucario ex used Aura Jab on Opponent's Riolu for 130 damage.
Opponent's Riolu was Knocked Out!
Player took a Prize card.
A card was added to Player's hand.
Opponent's Riolu is now in the Active Spot.
`;
const END = 'Player ended their turn.\n';
const review = (log: string, deck = DECK) => {
  const a = analyze(log, deck, false, { draw: {} });
  if ('error' in a) throw new Error(a.error);
  expect(a.user).toBe('Player');
  return a.reviews[0];
};
const PADS = Array<string>(4).fill('Poké Pad');

describe('the parts', () => {
  it('gives a mean and its standard error', () => {
    expect(meanDiff([1, 3])).toEqual({ mean: 2, se: 1 });
    expect(meanDiff([5, 5, 5, 5])).toEqual({ mean: 5, se: 0 });
    expect(meanDiff([])).toEqual({ mean: 0, se: 0 });
  });
  it('gives the odds of drawing a card', () => {
    expect(chance(4, 47, 2)).toBeCloseTo(1 - (43 / 47) * (42 / 46));
    expect(chance(0, 47, 2)).toBe(0);
    expect(chance(1, 1, 3)).toBe(1);
  });
  it('gives up the card worth least first', () => {
    const order = leastWorth(["Boss's Orders", E, 'Poké Pad', 'Mega Lucario ex'], c => c !== 'Poké Pad', c => c === "Boss's Orders", c => c === 'Mega Lucario ex');
    expect(order).toEqual(['Poké Pad', E, 'Mega Lucario ex', "Boss's Orders"]);
  });
});

it("doesn't mark a turn down for a draw that found nothing", () => {
  const miss = review(game(PADS, trade('Poké Pad', 'Poké Pad, Poké Pad') + END));
  expect(miss.draw!.stages).toHaveLength(1);
  expect(miss.draw!.stages![0]).toMatchObject({ what: 'Trade', card: "N's Zoroark ex", draws: 2, gap: 0 });
  expect(miss.label).toBe('Best');
  // The odds shown are for the cards the player couldn't see, not a card as if it were certain.
  expect(miss.draw!.text).toMatch(/^Trade: draw 2 \(finds Basic Fighting Energy \d+% of the time\)\. The choice cost nothing\./);
});

it('judges the choice to draw alike, whatever the draw brought', () => {
  const miss = review(game(PADS, trade('Poké Pad', 'Poké Pad, Poké Pad') + END));
  const hit = review(game(PADS, trade('Poké Pad', `${E}, Poké Pad`) + attach + KO));
  const { se: _a, ...a } = miss.draw!.stages![0]; const { se: _b, ...b } = hit.draw!.stages![0];
  expect(b.gap).toBe(a.gap);
  expect(b.finds).toEqual(a.finds);
  // With the Energy in hand, not attacking is a mistake again: that part was the player's to see.
  const wasted = review(game(PADS, trade('Poké Pad', `${E}, Poké Pad`) + END));
  expect(wasted.draw!.stages![0].gap).toBe(a.gap);
  expect(wasted.draw!.tailGap!).toBeGreaterThan(60);
  expect(wasted.label).toBe('Mistake');
});

it("counts Trade's discard as part of the choice", () => {
  // Discarding the only Energy, with four Poké Pads to spare.
  const r = review(game([E, ...PADS.slice(1)], trade(E, 'Poké Pad, Poké Pad') + END));
  const s = r.draw!.stages![0];
  expect(s.gap).toBeGreaterThan(60);
  expect(s.better!.what).toBe(`Trade, discarding Poké Pad instead of ${E}`);
  expect(r.plan.map(p => p.text)).toEqual(["N's Zoroark ex: Trade (discard Poké Pad)", 'Then the best play for what you draw']);
  expect(r.draw!.line).toEqual({ from: s.idx });
  // The same discard with an Energy drawn back: the choice was still wrong.
  expect(review(game([E, ...PADS.slice(1)], trade(E, `${E}, Poké Pad`) + attach + KO)).draw!.stages![0].gap).toBeGreaterThan(60);
});

it("doesn't judge a draw of cards the player had put on top of the deck", () => {
  const r = review(game(["Ciphermaniac's Codebreaking", ...PADS.slice(1)], `Player played Ciphermaniac's Codebreaking.
- Player drew 2 cards.
   • ${E}, Poké Pad
${trade('Poké Pad', `${E}, Poké Pad`)}${attach}${KO}`));
  expect(r.draw?.stages).toBeUndefined();
});

it('judges a Run Away Draw before its cards too', () => {
  const run = (drew: string) => `Player's Dudunsparce used Run Away Draw.
- Player drew 3 cards.
   • ${drew}
- Player shuffled Dudunsparce into their deck.
`;
  const r = review(game([E, ...PADS.slice(1)], run('Poké Pad, Poké Pad, Poké Pad') + attach + KO, 'Dudunsparce'));
  expect(r.draw!.stages![0]).toMatchObject({ what: 'Run Away Draw', gap: 0 });
  expect(r.label).toBe('Best');
});

it('needs a deck list', () => {
  const r = review(game(PADS, trade('Poké Pad', 'Poké Pad, Poké Pad') + END), '');
  expect(r.draw).toBeUndefined();
  expect(r.drawSkipped).toBe('no deck list');
});

it('gives a choice the same gap whatever its draw brought and the player kept', () => {
  // Discarding the only Energy, then ending the turn with what came: only the cards drawn differ.
  const drew = ['Poké Pad, Poké Pad', "Boss's Orders, Boss's Orders", `${E}, ${E}`, `${E}, Boss's Orders`];
  const stages = drew.map(d => review(game([E, ...PADS.slice(1)], trade(E, d) + END)).draw!.stages![0]);
  for (const s of stages) expect([s.value, s.gap]).toEqual([stages[0].value, stages[0].gap]);
});

describe('a Knock Out given up before the draw', () => {
  // The Energy goes on the benched Riolu, where Mega Lucario ex could have used it for the Knock Out.
  const wrong = `Player attached ${E} to Riolu on the Bench.\n`;
  const pad = "Player played Poké Pad.\n- Player drew N's Zorua.\n";
  const draw = trade('Poké Pad', 'Poké Pad, Poké Pad');
  const hand = [E, ...PADS.slice(1)];
  it.each([['no search', wrong], ['a search before the attachment', pad + wrong], ['a search after it', wrong + pad]])('stays a Mistake with %s', (_, before) => {
    const r = review(game(hand, before + draw + END));
    expect(r.draw!.stages![0].gap).toBeGreaterThan(200);
    expect(r.label).toBe('Mistake');
  });
  it('names the better placement, from the board after the search', () => {
    const r = review(game(hand, pad + wrong + draw + END));
    expect(r.draw!.stages![0].better!.what).toMatch(/attach Basic Fighting Energy to Mega Lucario ex, then Trade$/);
  });
  it('names the play without the draw when the attachment came before the search', () => {
    const r = review(game(hand, wrong + pad + draw + END));
    expect(r.draw!.stages![0].better!.what).toBe('the best play without Trade');
    expect(r.plan.map(p => p.text).join(' ')).toMatch(/Attach Basic Fighting Energy to (Active )?Mega Lucario ex.*Knocking it Out/);
  });
});
