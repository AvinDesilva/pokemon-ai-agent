// Wally's Compassion: heal a damaged Mega Evolution Pokémon ex, take its Energy back, and use the turn's attachment on it.
import { it, expect } from 'vitest';
import { D, F, generator, mon, planText, side, snap } from './board';

const gen = generator();
const WALLY = "Wally's Compassion";
const heal = `${WALLY}: heal all damage from Mega Lopunny ex; its Energy goes to your hand`;
const board = () => snap(side('me', mon('Mega Lopunny ex', [D, D], 200), [mon('Shaymin')]), side('opp', mon('Teal Mask Ogerpon ex')));

it('heals, then attaches an Energy that came back, and attacks', () => {
  const lines = gen(board(), [WALLY]);
  const c = lines.find(x => planText(x).startsWith(`${heal} > Attach ${D} to Mega Lopunny ex > Mega Lopunny ex uses Gale Thrust`));
  expect(c, lines.map(planText).join('\n')).toBeDefined();
  // Healed, and the other Energy is in the hand, not still on it.
  expect(c!.board.me.active).toMatchObject({ damage: 0, energy: [D] });
  expect(lines.some(x => planText(x).startsWith(`${heal} > Attach ${D} to Shaymin`))).toBe(true);
});

it('can attach another Energy from the hand to the healed Pokémon', () => {
  expect(gen(board(), [WALLY, F]).some(x => planText(x).startsWith(`${heal} > Attach ${F} to Mega Lopunny ex`))).toBe(true);
});

it("attaches once a turn: not after an earlier attachment, or when the turn's is used", () => {
  const twice = (x: { plan: { text: string }[] }) => x.plan.filter(p => /^Attach /.test(p.text)).length > 1;
  expect(gen(board(), [WALLY, F]).some(twice)).toBe(false);
  expect(gen(board(), [WALLY, F], { attachDone: true }).some(x => /Attach /.test(planText(x)))).toBe(false);
});
