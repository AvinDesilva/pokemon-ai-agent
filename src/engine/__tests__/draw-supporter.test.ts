// The draw-Supporter check (drawCheck.ts, policy.ts checkDrawSupporters) on whole turns: the demo game's second Kestrel
// turn, rewritten so Kestrel holds Lillie's Determination. Directions only, not sizes (docs/draw-supporter-plan.md).
import { it, expect, vi } from 'vitest';
import { analyze, orderCheckGame } from '../analyze';
import { DEMO_LOG, DEMO_DECKLIST } from '../../sample/demoGame';
import { halfTurns, playedEvents, stepText } from '../summary';
import { playLine } from '../../components/lineSteps';
import { drawRow } from '../../components/lineNames';

vi.setConfig({ testTimeout: 60_000 });

// Kestrel opens with Lillie's Determination instead of Boss's Orders; the game stops after Kestrel's second turn, where
// Riolu can evolve into the Mega Lucario ex in hand and Knock Out Kirlia.
const head = DEMO_LOG.slice(0, DEMO_LOG.indexOf("Turn # 2 - Kestrel's Turn")).replace("Basic Fighting Energy, Boss's Orders", "Basic Fighting Energy, Lillie's Determination");
const drew = (cards: string) => `- Kestrel drew 8 cards.
   • ${cards}`;
const LILLIES = drew('Switch, Nest Ball, Riolu, Basic Fighting Energy, Fighting Gong, Iono, Makuhita, Ultra Ball');
const turn2 = (lines: string) => `${head}Turn # 2 - Kestrel's Turn
Kestrel drew Basic Fighting Energy.
${lines}
Kestrel ended their turn.
`;
const PUNCH = "Kestrel's Riolu used Punch on Morrow's Kirlia for 10 damage.";
const KO = `Kestrel's Mega Lucario ex used Aura Jab on Morrow's Kirlia for 130 damage.
- Kestrel attached Basic Fighting Energy to Riolu on the Bench.
- Kestrel attached Basic Fighting Energy to Riolu on the Bench.
Morrow's Kirlia was Knocked Out!
Kestrel took a Prize card.
A card was added to Kestrel's hand.
Morrow's Munkidori is now in the Active Spot.`;

const turnOf = (log: string, opts: Parameters<typeof analyze>[3] = { draw: {} }, deck = DEMO_DECKLIST) => {
  const a = analyze(log, deck, false, opts);
  if ('error' in a) throw new Error(a.error);
  return a.reviews.find(r => r.turn === 2)!;
};

// Lillie's first: it shuffles away the Mega Lucario ex that would have Knocked Out Kirlia.
const shuffledAway = (draw = LILLIES) => turn2(`Kestrel played Lillie's Determination.
- Kestrel shuffled 2 cards into their deck.
   • Mega Lucario ex, Basic Fighting Energy
${draw}
Kestrel attached Basic Fighting Energy to Riolu on the Bench.
${PUNCH}`);

// Evolve and attach first, then Lillie's, then the Knock Out.
const evolvedFirst = (draw = LILLIES) => turn2(`Kestrel evolved Riolu to Mega Lucario ex in the Active Spot.
Kestrel attached Basic Fighting Energy to Mega Lucario ex in the Active Spot.
Kestrel played Lillie's Determination.
- Kestrel shuffled 1 card into their deck.
   • Basic Fighting Energy
${draw}
${KO}`);

it("marks down a draw Supporter played before the cards it shuffled away, judged before the draw", () => {
  const r = turnOf(shuffledAway());
  expect(r.draw).toMatchObject({ at: 'supporter', played: "Lillie's Determination", pool: 'list' });
  expect(r.draw!.choiceGap!).toBeGreaterThan(15);
  expect(r.draw!.better!.what).toMatch(/^evolve Active Riolu into Mega Lucario ex.*, then Lillie's Determination$/);
  expect(r.label).not.toBe('Best');
  expect(r.gap).toBe(r.draw!.gap);
  expect(r.plan.map(p => p.text)).toContain("Lillie's Determination: draw 8 cards");
  expect(r.notes[0]).toMatch(/^Playing Lillie's Determination when you did was worth/);
});

it('keeps a draw Supporter played at the right moment, and its value never depends on the real draw', () => {
  const r = turnOf(evolvedFirst());
  expect(r.draw).toMatchObject({ at: 'supporter', played: "Lillie's Determination" });
  expect(r.draw!.choiceGap!).toBeLessThanOrEqual(15);
  // Another 8 cards from the same deck: the choice is judged the same way, since it is judged before the draw.
  const other = turnOf(evolvedFirst(drew('Riolu, Makuhita, Nest Ball, Basic Fighting Energy, Basic Fighting Energy, Switch, Iono, Ultra Ball')));
  expect(other.draw!.options).toEqual(r.draw!.options);
  expect(other.draw!.choiceGap).toBe(r.draw!.choiceGap);
  // The same turn always samples the same hands.
  expect(turnOf(evolvedFirst()).draw).toEqual(r.draw);
});

it('offers a held draw Supporter the player never played', () => {
  // The Knock Out without Lillie's. Lillie's after evolving and attaching is offered and valued; it never lowers the gap of
  // a turn that didn't play it.
  const r = turnOf(turn2(`Kestrel evolved Riolu to Mega Lucario ex in the Active Spot.
Kestrel attached Basic Fighting Energy to Mega Lucario ex in the Active Spot.
${KO}`));
  expect(r.draw).toMatchObject({ at: 'start' });
  expect(r.draw!.played).toBeUndefined();
  const lillies = r.draw!.options.find(o => o.card === "Lillie's Determination")!;
  expect(lillies.draws).toBe(8);
  expect(lillies.before).toContain('Evolve Active Riolu into Mega Lucario ex');
  expect(r.draw!.yours).toBeDefined();
  expect(r.draw!.gap).toBeGreaterThanOrEqual(r.draw!.gapBefore);
  expect(r.draw!.text).toMatch(/Lillie's Determination was worth|^Drawing with Lillie's Determination/);
});

it('needs a deck list: without a saved or guessed one, the check says why it skipped', () => {
  const r = turnOf(shuffledAway(), { draw: {} }, '');
  expect(r.draw).toBeUndefined();
  expect(r.drawSkipped).toBe('no deck list');
});

it('leaves the first pass alone: only the background check changes the label', () => {
  const log = shuffledAway();
  const first = turnOf(log, {});
  expect(first.draw).toBeUndefined();
  const checked = turnOf(log);
  expect(checked.draw!.labelBefore).toBe(first.label);
  expect(checked.draw!.gapBefore).toBe(first.gap);
  // The background job (orderCheckGame) carries the new label, plan and notes, which replace the first pass's.
  const bg = orderCheckGame(log, DEMO_DECKLIST, false, {}).find(x => x.seq === first.seq)!;
  expect(bg).toMatchObject({ label: checked.label, gap: checked.gap, plan: checked.plan, notes: checked.notes });
});

it("gives the line it recommends its own row, starting when the draw Supporter was played and stopping at the draw", () => {
  const a = analyze(shuffledAway(), DEMO_DECKLIST, false, { draw: {} });
  if ('error' in a) throw new Error(a.error);
  const r = a.reviews.find(x => x.turn === 2)!;
  const t = halfTurns(a).find(x => x.seq === r.seq)!;
  const row = drawRow(r)!;
  expect(a.parsed.events[row.from!]).toMatchObject({ kind: 'playTrainer', card: "Lillie's Determination" });
  expect(row.name).toMatch(/^Evolve .*, then Lillie's Determination: draw 8 cards$/);
  // Played from that board, the draw brings 8 cards the line can't name (6 Prizes left), and nothing comes after it.
  const steps = playLine(a.snaps[row.from!], row.plan!, a.user, a.opponent, row.hl, a.k);
  const side = steps[steps.length - 1].board.sides[a.user];
  expect([side.handKnown.length, side.handUnknown]).toEqual([0, 8]);
  expect(t.start).toBeLessThan(row.from!);
  // No row where the check recommends nothing of its own.
  expect(drawRow(turnOf(evolvedFirst()))).toBeNull();
});

it("names what the player's own Ability discarded and drew, without changing the step the engine reads", () => {
  const a = analyze(turn2(`Kestrel's N's Zoroark ex used Trade.
- Kestrel discarded Switch.
- Kestrel drew 2 cards.
   • Nest Ball, Iono
Kestrel attached Basic Fighting Energy to Riolu on the Bench.
${PUNCH}`), DEMO_DECKLIST);
  if ('error' in a) throw new Error(a.error);
  const trade = playedEvents(a, halfTurns(a).find(x => x.mine && x.turn === 2)!)[0];
  expect(trade.text).toBe("N's Zoroark ex: Trade");
  expect(stepText(trade)).toBe("N's Zoroark ex: Trade (discarded Switch; drew Nest Ball, Iono)");
});
