// A line can keep a Basic Pokémon in hand. From Itchy's Mega Greninja ex game (2026-12-26): on turn 5 the best line benched
// Meowth ex for a second Boss's Orders while one was in hand, using up the Last-Ditch Catch that won the game a turn later.
import { readFileSync } from 'node:fs';
import { it, expect, describe } from 'vitest';
import { D, mon, side, snap, generator, planText } from './board';
import { reviewOk } from './reviewed';
import { withCardIds } from '../cards';
import { replay } from '../game';
import { buildKnowledge } from '../knowledge';
import { parseLog } from '../parser';
import { reviewGame } from '../policy';
import { parseDecklist } from '../prizes';

const log = readFileSync(new URL('./fixtures/mega-greninja-kangaskhan.txt', import.meta.url), 'utf8');
const DECK = `Pokémon:
4 Froakie
3 Frogadier
3 Mega Greninja ex
1 Greninja ex
4 N's Zorua
4 N's Zoroark ex
1 Budew
1 Meowth ex
Trainer:
4 Buddy-Buddy Poffin
4 Poké Pad
3 Rare Candy
2 Air Balloon
3 Ultra Ball
1 Switch
3 Boss's Orders
1 Hilda
2 Wally's Compassion
2 Judge
3 Lillie's Determination
1 Lana's Aid
1 Energy Retrieval
2 Surfing Beach
Energy:
6 Basic Water Energy
1 Neo Upper Energy`;

describe('the Mega Greninja ex game, turn 5', () => {
  const turn = (deck: string) => reviewOk(log, deck).reviews.find(r => r.turn === 5)!;

  it("keeps Meowth ex in hand when Boss's Orders is already there", () => {
    const r = turn(DECK);
    for (const a of r.alternatives) expect(a.plan.map(p => p.text)).not.toContain('Bench Meowth ex');
    expect(r.plan.at(-1)!.text).toMatch(/Shinobi Blade for 340 on Mega Kangaskhan ex, Knocking it Out/);
  }, 20_000);

  it('shows each suggested line once, not with and without a Bench step', () => {
    const keys = turn(DECK).alternatives.map(a => a.plan.map(p => p.text).join('|'));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('with the background draw check', () => {
  /** One turn's review with the check on (it takes seconds a turn, so the others are left out). */
  const checked = (text: string, turn: number) => {
    const parsed = parseLog(text);
    return withCardIds(parsed.cardIds, () => {
      const snaps = replay(parsed);
      const deck = parseDecklist(DECK);
      const at = reviewOk(log, DECK).reviews.find(r => r.turn === turn)!.startEvent;
      return reviewGame(parsed, snaps, buildKnowledge(parsed, snaps), 'Me', 'Opp', deck, false, new Set([at]), { draw: {} })[0];
    });
  };

  it('keeps Meowth ex in hand on turn 4 too', () => {
    // The hands it samples hang on the log's length, and at this one a line once benched Meowth ex.
    const r = checked(`${log.split(/^(?=Opp's Turn$)/m).slice(0, 6).join('')}Opp's Turn`, 4);
    expect(r.draw).toBeDefined();
    for (const x of [r, ...r.alternatives]) expect(x.plan.map(p => p.text)).not.toContain('Bench Meowth ex');
  }, 60_000);

  it("gives the scores and the reason of the line it recommends, not of the first pass's best one (turn 5)", () => {
    const r = checked(log, 5);
    const shown = r.alternatives.findIndex(x => x.plan === r.plan);
    expect(shown).toBeGreaterThan(0);
    expect(r.engineTerms).toEqual(r.alternatives[shown].terms);
    // Both take the same Knock Out, so it isn't more Prize cards.
    expect(r.lineReason).toMatch(/^It sets up your next turn/);
    // It was a Mistake while the Neo Upper Energy back in hand counted for nothing.
    expect(r.label).toBe('Inaccuracy');
  }, 60_000);
});

describe('Last-Ditch Catch when the line plays what it finds', () => {
  // A made-up game: Mega Brave (270) leaves Mega Latias ex (280 HP) standing, but Knocks Out Fezandipiti ex.
  const list = `Pokémon: 3
4 Mega Lucario ex
4 Riolu
1 Meowth ex
Trainer: 1
2 Boss's Orders
Energy: 1
49 Basic Fighting Energy`;
  const made = `Setup
Player chose heads for the opening coin flip.
Player won the coin toss.
Player decided to go first.
Player drew 7 cards for the opening hand.
Opponent drew 7 cards for the opening hand.
Player played Riolu to the Active Spot.
Player played Riolu to the Bench.
Opponent played Mega Latias ex to the Active Spot.
Opponent played Fezandipiti ex to the Bench.

Player's Turn
Player drew Basic Fighting Energy.
Player attached Basic Fighting Energy to Riolu in the Active Spot.
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew Mega Lucario ex.
Player evolved Riolu to Mega Lucario ex in the Active Spot.
Player attached Basic Fighting Energy to Mega Lucario ex in the Active Spot.
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew Meowth ex.
Player's Mega Lucario ex used Mega Brave on Opponent's Mega Latias ex for 270 damage.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.
`;
  it("still benches Meowth ex for a Boss's Orders that takes a Knock Out", () => {
    const plan = reviewOk(made, list).reviews.at(-1)!.alternatives[0].plan.map(p => p.text);
    expect(plan[plan.indexOf('Bench Meowth ex') + 1]).toBe("Meowth ex: Last-Ditch Catch; you get Boss's Orders");
    expect(plan).toContain("Boss's Orders on Fezandipiti ex");
  });
});

it('generate benches every Basic Pokémon except those it is told to keep', () => {
  const start = snap(side('me', mon('Munkidori')), side('opp', mon('Dragapult ex')));
  const lines = (hold?: (c: string) => boolean) => generator()(start, ['Meowth ex', 'Dreepy', D], { hold }).map(planText);
  expect(lines().some(l => /Bench Meowth ex/.test(l))).toBe(true);
  const kept = lines(c => c === 'Meowth ex');
  expect(kept.some(l => /Bench Meowth ex/.test(l))).toBe(false);
  expect(kept.every(l => /Bench Dreepy/.test(l))).toBe(true);
});
