// The Prize check (prizeCheck.ts, PrizeCheck.tsx): what the whole log shows about the user's Prize cards at a moment.
import { it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { analyze, type Analysis } from '../analyze';
import { maybePrized, prizeFacts, type PrizeFacts } from '../prizeCheck';
import { deckSearchEvents } from '../prizes';
import { PrizeCheck } from '../../components/PrizeCheck';
import { parseLog, detectUser } from '../parser';
import { replay } from '../game';
import { realLog } from './reviewed';

const sum = (r: Record<string, number>) => Object.values(r).reduce((a, n) => a + n, 0);
const facts = (x: Partial<PrizeFacts>): PrizeFacts => ({ prizesLeft: 6, sure: {}, notPrized: {}, unnamed: 6, takenUnnamed: 0, ...x });

// Judge puts Boss's Orders back into the deck, then a Knock Out takes a named Prize card.
const LOG = `Setup
Me won the coin toss.
Me decided to go first.
Me drew 7 cards for the opening hand.
- 7 drawn cards.
   • Riolu, Riolu, Ultra Ball, Judge, Boss's Orders, Basic Fighting Energy, Basic Fighting Energy
Opp drew 7 cards for the opening hand.
- 7 drawn cards.
Me played Riolu to the Active Spot.
Opp played Ralts to the Active Spot.
Opp played Ralts to the Bench.

Turn # 1 - Me's Turn
Me drew Lunatone.
Me played Judge.
- Me shuffled 5 cards into their deck.
   • Riolu, Ultra Ball, Boss's Orders, Basic Fighting Energy, Basic Fighting Energy
- Me drew 4 cards.
   • Ultra Ball, Basic Fighting Energy, Basic Fighting Energy, Riolu
- Opp shuffled 7 cards into their deck.
- Opp drew 4 cards.
Me ended their turn.

Turn # 1 - Opp's Turn
Opp drew a card.
Opp ended their turn.

Turn # 2 - Me's Turn
Me drew Solrock.
Me played Ultra Ball.
- Me discarded 2 cards.
   • Lunatone, Riolu
- Me drew Mega Lucario ex.
- Me shuffled their deck.
Me attached Basic Fighting Energy to Riolu in the Active Spot.
Me's Riolu used Accelerating Stab on Opp's Ralts for 70 damage.
Opp's Ralts was Knocked Out!
Me took a Prize card.
- Boss's Orders was added to Me's hand.
Opp's Ralts is now in the Active Spot.
Me ended their turn.
`;
const game = (log = LOG) => { const a = analyze(log, ''); if ('error' in a) throw new Error(a.error); return a; };
const startOf = (a: Analysis, turn: number) => a.parsed.events.find(e => e.kind === 'turn' && e.player === a.user && e.turn === turn)!.idx + 1;

it('names a Prize the user takes later, and stops once it is taken', () => {
  const a = game();
  expect(a.user).toBe('Me');
  const before = prizeFacts(a, startOf(a, 2));
  expect(before).toMatchObject({ prizesLeft: 6, sure: { "Boss's Orders": 1 }, unnamed: 5, takenUnnamed: 0 });
  // The copy Judge shuffled away was never prized: a second Boss's Orders, not the prized one.
  expect(before.notPrized["Boss's Orders"]).toBe(1);
  const after = prizeFacts(a, a.snaps.length - 1);
  expect(after).toMatchObject({ prizesLeft: 5, sure: {}, unnamed: 5 });
  expect(after.notPrized["Boss's Orders"]).toBe(2);
});

it('counts a search of the whole deck, not a card that only draws', () => {
  const a = game();
  const names = deckSearchEvents(a.parsed, a.user).map(i => a.parsed.events[i].card);
  expect(names).toEqual(['Ultra Ball']);
  expect(prizeFacts(a, startOf(a, 2)).search).toBeUndefined();
  expect(prizeFacts(a, a.snaps.length - 1).search?.card).toBe('Ultra Ball');
});

it('reads from the card text whether a card searches the whole deck', () => {
  const found = (lines: string) => {
    const p = parseLog(LOG.replace("Me played Ultra Ball.\n- Me discarded 2 cards.\n   • Lunatone, Riolu\n- Me drew Mega Lucario ex.\n- Me shuffled their deck.\n", lines));
    return deckSearchEvents(p, 'Me').length;
  };
  // Draws, and looks at the top of the deck, show no Prizes.
  expect(found("Me's Teal Mask Ogerpon ex used Teal Dance.\n- Me attached Basic Grass Energy to Teal Mask Ogerpon ex on the Bench.\n- Me drew Judge.\n")).toBe(0);
  expect(found("Me's Drakloak used Recon Directive.\n- Me drew Judge.\n")).toBe(0);
  expect(found('Me played Bug Catching Set.\n- Me drew Basic Grass Energy.\n- Me shuffled their deck.\n')).toBe(0);
  // Whole-deck searches, by a Supporter and by an Ability.
  expect(found('Me played Cyrano.\n- Me drew Mega Lucario ex.\n- Me shuffled their deck.\n')).toBe(1);
  expect(found("Me's Fan Rotom used Fan Call.\n- Me drew 3 cards.\n   • Dunsparce, Dunsparce, Buneary\n- Me shuffled their deck.\n")).toBe(1);
});

it('says so when the log does not name the Prize taken', () => {
  const a = game(LOG.replace("- Boss's Orders was added to Me's hand.", "- A card was added to Me's hand."));
  expect(prizeFacts(a, startOf(a, 2))).toMatchObject({ sure: {}, unnamed: 6, takenUnnamed: 1 });
});

it('does not call a card unprized when an unnamed Prize taken before it showed up may be it', () => {
  // The only Boss's Orders the log shows after turn 2 may be the Prize taken unnamed (Judge shuffled another one away).
  const log = LOG.replace("- Boss's Orders was added to Me's hand.", '- A card was added to Me\'s hand.').replace("Judge, Boss's Orders,", 'Judge, Switch,').replace("Ultra Ball, Boss's Orders, Basic", 'Ultra Ball, Switch, Basic')
    + "\nTurn # 2 - Opp's Turn\nOpp drew a card.\nOpp ended their turn.\n\nTurn # 3 - Me's Turn\nMe drew Switch.\nMe played Boss's Orders.\nMe ended their turn.\n";
  const a = game(log);
  const f = prizeFacts(a, startOf(a, 2));
  expect(f.takenUnnamed).toBe(1);
  expect(f.notPrized["Boss's Orders"]).toBeUndefined();
  // Cards seen before the take stay proven, and once the Prize is out, so does the card.
  expect(f.notPrized['Mega Lucario ex']).toBe(1);
  expect(prizeFacts(a, a.snaps.length - 1).notPrized["Boss's Orders"]).toBe(1);
});

it('does not carry facts across a new set of Prizes', () => {
  const a = game();
  const end = a.snaps.length - 1, at = startOf(a, 2);
  // A card goes into the Prizes just after the start of turn 2: the later Prize may be that one.
  const snaps = a.snaps.map((s, i) => (i <= at ? s : { ...s, sides: { ...s.sides, Me: { ...s.sides.Me, prizesLeft: s.sides.Me.prizesLeft + 1 } } }));
  expect(prizeFacts({ ...a, snaps }, at).sure).toEqual({});
  expect(prizeFacts({ ...a, snaps }, end - 6).prizesLeft).toBeGreaterThan(5);
});

it('never proves more Prizes than are left, on real games', () => {
  for (const n of [1, 2, 3, 4] as const) {
    // Read and replayed only: the check needs no ratings.
    const parsed = parseLog(realLog(n));
    const a = { parsed, snaps: replay(parsed), user: detectUser(parsed).user };
    for (let i = 0; i < a.snaps.length; i++) {
      const f = prizeFacts(a, i);
      expect(sum(f.sure) + f.unnamed).toBe(f.prizesLeft);
    }
  }
});

it('spreads the unnamed Prizes over the copies not settled', () => {
  const deck = [{ name: 'Riolu', count: 4 }, { name: "Boss's Orders", count: 2 }, { name: 'Basic {F} Energy', count: 54 }];
  const f = facts({ prizesLeft: 3, unnamed: 2, sure: { "Boss's Orders": 1 }, notPrized: { "Boss's Orders": 1, Riolu: 3, 'Basic Fighting Energy': 46 } });
  // 9 copies are open (1 Riolu, 8 Energy) for 2 Prizes.
  const m = maybePrized(deck, f);
  expect(m.map(c => [c.name, c.copies])).toEqual([['Basic {F} Energy', 8], ['Riolu', 1]]);
  expect(m[1].pAtLeastOne).toBeCloseTo(2 / 9, 9);
  expect(m[0].pAtLeastOne).toBe(1);
  expect(maybePrized(deck, facts({ prizesLeft: 1, unnamed: 0, sure: { Riolu: 1 } }))).toEqual([]);
});

it('stays shut before the first deck search unless the view allows a peek', () => {
  const a = game();
  const html = (at: number, canPeek: boolean) => renderToString(<PrizeCheck a={a} at={at} canPeek={canPeek} closed={<i>odds</i>} />);
  const early = startOf(a, 2);
  expect(html(early, false)).toContain("couldn&#x27;t know your Prize cards here");
  expect(html(early, false)).not.toContain('<button');
  expect(html(early, true)).toContain('Show anyway');
  const late = html(a.snaps.length - 1, false);
  expect(late).toContain('Check Prizes');
  expect(late).toContain('odds');
  expect(late).not.toContain('Definitely prized');
});
