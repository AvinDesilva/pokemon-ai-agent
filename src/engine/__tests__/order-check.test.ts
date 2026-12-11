// The order check on whole turns (policy.ts checkTurnOrder, order.ts): the sample game's second Kestrel turn, rewritten
// so Kestrel holds Lillie's Determination. Directions only, not sizes (docs/turn-order-and-resources-plan.md, "How to
// test").
import { it, expect, vi } from 'vitest';
import { analyze, orderCheckGame } from '../analyze';
import { DEMO_LOG, DEMO_DECKLIST } from '../../sample/demoGame';

vi.setConfig({ testTimeout: 60_000 });

// Kestrel opens with Lillie's Determination instead of Boss's Orders; the game stops after Kestrel's second turn.
const head = DEMO_LOG.slice(0, DEMO_LOG.indexOf("Turn # 2 - Kestrel's Turn")).replace("Basic Fighting Energy, Boss's Orders", "Basic Fighting Energy, Lillie's Determination");
const LILLIES = `- Kestrel drew 8 cards.
   • Switch, Nest Ball, Riolu, Basic Fighting Energy, Fighting Gong, Iono, Makuhita, Ultra Ball`;
const turn2 = (lines: string) => `${head}Turn # 2 - Kestrel's Turn
Kestrel drew Basic Fighting Energy.
${lines}
Kestrel's Riolu used Punch on Morrow's Kirlia for 10 damage.
Kestrel ended their turn.
`;

const kestrelTurn2 = (log: string, deck = DEMO_DECKLIST) => {
  const a = analyze(log, deck);
  if ('error' in a) throw new Error(a.error);
  const seq = a.reviews.find(r => r.turn === 2)!.seq;
  return orderCheckGame(log, deck, false, {}).find(r => r.seq === seq)!;
};

it("judges attaching before Lillie's Determination against attaching the Energy it drew", () => {
  // Lillie's first, then the Energy it drew: the held Energy could have gone on first (Decisions 6: use the hand first).
  const log = turn2(`Kestrel played Lillie's Determination.
- Kestrel shuffled 2 cards into their deck.
   • Mega Lucario ex, Basic Fighting Energy
${LILLIES}
Kestrel attached Basic Fighting Energy to Riolu on the Bench.`);
  const r = kestrelTurn2(log);
  expect(r.order).toMatchObject({ reveal: "Lillie's Determination", playedFirst: 'reveal', pool: 'list' });
  expect(r.order!.commits.map(c => c.what)).toEqual(['attach']);
  expect(r.order!.depth).toBeGreaterThanOrEqual(1);
  expect(r.order!.levels.length).toBe(r.order!.depth);
  // The same turn always samples the same hands.
  expect(kestrelTurn2(log).order).toEqual(r.order);
});

it('says to use the hand first when the draw could find no other Energy', () => {
  // A list with only the 4 Basic Fighting Energy Kestrel has already seen: whatever Lillie's draws holds no Energy, so the
  // Energy shuffled away was the turn's only attachment.
  const fourEnergy = DEMO_DECKLIST.replace('12 Basic Fighting Energy MEE 6', '4 Basic Fighting Energy MEE 6');
  const r = kestrelTurn2(turn2(`Kestrel played Lillie's Determination.
- Kestrel shuffled 2 cards into their deck.
   • Mega Lucario ex, Basic Fighting Energy
${LILLIES}
Kestrel attached Basic Fighting Energy to Riolu on the Bench.`), fourEnergy);
  expect(r.order!.value).toBeLessThan(-15);
  expect(r.order!.followed).toBe(false);
  expect(r.order!.text).toMatch(/^Same cards, better order: attach Basic Fighting Energy before Lillie's Determination\./);
});

it("leaves alone a commitment the draw's cost would have taken", () => {
  // Attaching before Lillie's: waiting would shuffle the Energy away, so the played order is the only same-cards order.
  const r = kestrelTurn2(turn2(`Kestrel attached Basic Fighting Energy to Riolu on the Bench.
Kestrel played Lillie's Determination.
- Kestrel shuffled 1 card into their deck.
   • Mega Lucario ex
${LILLIES}`));
  expect(r.order).toBeUndefined();
});

it('needs a deck list: without a saved or guessed one, the check says why it skipped', () => {
  const r = kestrelTurn2(turn2(`Kestrel played Lillie's Determination.
- Kestrel shuffled 2 cards into their deck.
   • Mega Lucario ex, Basic Fighting Energy
${LILLIES}
Kestrel attached Basic Fighting Energy to Riolu on the Bench.`), '');
  expect(r.order).toBeUndefined();
  expect(r.orderSkipped).toBe('no deck list');
});

it('leaves the review itself unchanged: the order check only adds TurnReview.order', () => {
  const a = analyze(DEMO_LOG, DEMO_DECKLIST);
  const b = analyze(DEMO_LOG, DEMO_DECKLIST, false, { order: {} });
  if ('error' in a || 'error' in b) throw new Error('demo failed');
  expect(b.reviews.map(({ order: _o, orderSkipped: _s, ...r }) => r)).toEqual(a.reviews);
});
