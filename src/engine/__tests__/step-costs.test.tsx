// What each of the player's steps cost (stepCheck.ts; checkSteps in policy.ts), from the board and hand at that moment.
import { renderToString } from 'react-dom/server';
import { it, expect, describe } from 'vitest';
import { CompareView } from '../../components/Compare';
import { StepCosts } from '../../components/Talk';
import { withCardIds } from '../cards';
import { halfTurns, playedEvents } from '../summary';
import { DEMO_DECKLIST, DEMO_LOG } from '../../sample/demoGame';
import { analyze } from '../analyze';

const DECK = ["4 N's Zorua JTG 97", "4 N's Zoroark ex JTG 98", '4 Riolu MEG 76', '4 Mega Lucario ex MEG 77', "4 Boss's Orders MEG 114", "4 Ciphermaniac's Codebreaking TEF 145", '4 Dudunsparce TEF 129', '22 Poké Pad ASC 198', '10 Basic Fighting Energy SVE 6'].join('\n');
const E = 'Basic Fighting Energy';
const PADS = Array<string>(3).fill('Poké Pad');

/** The player's second turn: Mega Lucario ex in front with no Energy, N's Zoroark ex and Riolu beside it, `hand` held. */
const game = (hand: string[], turn: string) => `Setup
Player chose tails for the opening coin flip.
Opponent won the coin toss.
Opponent decided to go first.
Player drew 7 cards for the opening hand.
- 7 drawn cards.
   • ${['Mega Lucario ex', "N's Zoroark ex", 'Riolu', ...hand].join(', ')}
Opponent drew 7 cards for the opening hand.
- 7 drawn cards.
Player played Mega Lucario ex to the Active Spot.
Player played N's Zoroark ex to the Bench.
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
const trade = (drew: string) => `Player's N's Zoroark ex used Trade.
- Player discarded Poké Pad.
- Player drew 2 cards.
   • ${drew}
`;
const attach = (to: string) => `Player attached ${E} to ${to}.\n`;
const right = attach('Mega Lucario ex in the Active Spot'), wrong = attach('Riolu on the Bench');
const KO = `Player's Mega Lucario ex used Aura Jab on Opponent's Riolu for 130 damage.
Opponent's Riolu was Knocked Out!
Player took a Prize card.
A card was added to Player's hand.
Opponent's Riolu is now in the Active Spot.
`;
const END = 'Player ended their turn.\n';
const steps = (log: string, draw = true) => {
  const a = analyze(log, DECK, false, draw ? { draw: {} } : {});
  if ('error' in a) throw new Error(a.error);
  const r = a.reviews[0];
  return { r, steps: r.steps?.map(s => ({ ...s, line: a.parsed.events[s.idx].raw })) };
};

describe('after the last draw', () => {
  it('marks the step that gave up the Knock Out, not the ones around it', () => {
    const { r, steps: s } = steps(game([E, ...PADS], wrong + END));
    expect(s).toHaveLength(1);
    expect(s![0].line).toBe(wrong.trim());
    expect(s![0].better).toMatch(/Attach Basic Fighting Energy to (Active )?Mega Lucario ex.*Knocking it Out/);
    expect(s![0].cost).toBeLessThanOrEqual(r.gap);
  });
  it('marks ending the turn when the Knock Out was still there', () => {
    const { steps: s } = steps(game([E, ...PADS], right + END));
    expect(s!.map(x => x.line)).toEqual(['Player ended their turn.']);
    expect(s![0].better).toMatch(/Aura Jab/);
  });
  it('marks nothing on a turn that takes it', () => {
    expect(steps(game([E, ...PADS], right + KO)).steps).toBeUndefined();
  });
  it('judges the hand really drawn, once it is drawn', () => {
    const { steps: s } = steps(game(['Poké Pad', ...PADS], trade(`${E}, Poké Pad`) + END));
    expect(s!.map(x => x.line)).toEqual(['Player ended their turn.']);
  });
});

describe('before a draw', () => {
  it('marks the wrong attachment, whatever the draw then brought', () => {
    const all = ['Poké Pad, Poké Pad', `${E}, ${E}`, "Boss's Orders, Poké Pad"].map(d => steps(game([E, ...PADS], wrong + trade(d) + END)).steps![0]);
    expect(all[0].line).toBe(wrong.trim());
    expect(all[0].better).toMatch(/^Trade first, then usually: .*Mega Lucario ex uses Aura Jab/);
    for (const s of all) expect(s).toEqual(all[0]);
  });
  it('never marks the draw, or an attachment that was right', () => {
    expect(steps(game([E, ...PADS], right + trade('Poké Pad, Poké Pad') + KO)).steps).toBeUndefined();
  });
});

it('changes nothing about the rating', () => {
  const log = game([E, ...PADS], wrong + END);
  const { r } = steps(log), plain = steps(log, false);
  expect(plain.r.steps).toBeUndefined();
  expect([r.label, r.gap, r.actualScore]).toEqual([plain.r.label, plain.r.gap, plain.r.actualScore]);
});

describe('the sample game', () => {
  const a = analyze(DEMO_LOG, DEMO_DECKLIST, false, { draw: {} });
  if ('error' in a) throw new Error(a.error);
  it('marks the attack, not the end of the turn the log lists after it', () => {
    const r = a.reviews.find(x => x.turn === 5)!;
    expect(r.steps!.map(s => a.parsed.events[s.idx].kind)).toEqual(['attack']);
    expect(r.steps![0].better).toMatch(/^Attach .*Mega Brave/);
  });
  it('marks nothing on a turn rated Best', () => {
    expect(a.reviews.some(r => r.label === 'Best')).toBe(true);
    expect(a.reviews.filter(r => r.label === 'Best' && r.steps)).toEqual([]);
  });
});

it('names each step on the page, with its cost and the better choice', () => {
  const html = renderToString(<StepCosts own={[{ idx: 4, text: "Play Boss's Orders" }]} costs={[{ idx: 4, cost: 120, better: 'Trade first' }, { idx: 9, cost: 40, better: 'Retreat' }]} />);
  const text = html.replace(/<!-- -->/g, '');
  expect(text).toMatch(/Boss&#x27;s Orders.*cost 120 points.*Better: Trade first.*End your turn.*cost 40 points.*Better: Retreat/);
});

/** Two Riolu on each Bench, the opponent's told apart by an Energy. */
const twins = (turn: string, hand = `${E}, Poké Pad, Poké Pad, Poké Pad`) => `Setup
Player chose tails for the opening coin flip.
Opponent won the coin toss.
Opponent decided to go first.
Player drew 7 cards for the opening hand.
- 7 drawn cards.
   • Mega Lucario ex, Riolu, Riolu, ${hand}
Opponent drew 7 cards for the opening hand.
- 7 drawn cards.
Player played Mega Lucario ex to the Active Spot.
Player played Riolu to the Bench.
Player played Riolu to the Bench.
Opponent played Mega Lucario ex to the Active Spot.
Opponent played Riolu to the Bench.
Opponent played Riolu to the Bench.

Opponent's Turn
Opponent drew a card.
Opponent attached ${E} to Riolu on the Bench.
Opponent ended their turn.

Player's Turn
Player drew Poké Pad.
${turn}
Opponent's Turn
Opponent drew a card.
Opponent ended their turn.
`;

it('still marks a turn whose doubt only comes up during it, as the turn is still rated', () => {
  // Attaching to one of two alike Riolu by name leaves the later boards unsure, not the turn's start.
  const a = analyze(twins(`${attach('Riolu on the Bench')}${attach('Riolu on the Bench')}${END}`), DECK, false, { draw: {} });
  if ('error' in a) throw new Error(a.error);
  expect(a.snaps.some(s => s.unsure?.length)).toBe(true);
  expect(a.reviews[0].uncertain).toBeUndefined();
  expect(a.reviews[0].steps?.length).toBeGreaterThan(0);
});

it('says which of two same-named Pokémon a gust brings up', () => {
  const a = analyze(twins(wrong + END, `${E}, Boss's Orders, Poké Pad, Poké Pad`), DECK, false, {});
  if ('error' in a) throw new Error(a.error);
  const gust = a.reviews[0].alternatives.flatMap(x => x.plan).find(p => p.text === "Boss's Orders on Riolu");
  expect(gust?.which).toMatch(/Basic Fighting Energy attached|no Energy/);
});

it('marks your line on the split screen too', () => {
  const a = analyze(DEMO_LOG, DEMO_DECKLIST, false, { draw: {} });
  if ('error' in a) throw new Error(a.error);
  const r = a.reviews.find(x => x.turn === 5)!;
  const t = halfTurns(a).find(x => x.mine && x.seq === r.seq)!;
  const own = playedEvents(a, t);
  const rows = [{ key: 'you', name: '', rest: '', accuracy: r.accuracy, label: r.label, yours: true }, { key: 'e0', name: '', rest: '', accuracy: 100, label: r.label, plan: r.alternatives[0].plan, yours: false }];
  const html = withCardIds(a.parsed.cardIds, () => renderToString(<CompareView a={a} t={t} rows={rows} own={own} engineKey="e0" onClose={() => {}} costs={r.steps} />));
  expect(html.match(/cost \d+ points|cost <!-- -->\d+<!-- --> points/g)).toHaveLength(1);
});
