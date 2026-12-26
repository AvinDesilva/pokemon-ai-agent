// A line can keep a Basic Pokémon in hand. From Itchy's Mega Greninja ex game (2026-12-26): on turn 5 the best line benched
// Meowth ex for a second Boss's Orders while one was in hand, using up the Last-Ditch Catch that won the game a turn later.
import { readFileSync } from 'node:fs';
import { it, expect, describe } from 'vitest';
import { D, mon, side, snap, generator, planText } from './board';
import { reviewOk } from './reviewed';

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
  });

  it('shows each suggested line once, not with and without a Bench step', () => {
    const keys = turn(DECK).alternatives.map(a => a.plan.map(p => p.text).join('|'));
    expect(new Set(keys).size).toBe(keys.length);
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
