// Set-up boards for simulator rule tests: a game at player 0's second turn with the given cards in play.
import { DECKS, newGame, step, type GameState } from '../index';
import { newMon, run } from '../engine';
import type { Mon } from '../types';

export interface Board {
  a: string[]; b: string[]; benchA?: string[][]; benchB?: string[][]; hand?: string[]; energyA?: string[]; energyB?: string[];
  toolA?: string; toolB?: string; stadium?: string; deckTop?: string[]; deckA?: string[];
}
/** A game at the start of player 0's second turn (game turn 3), with boards and hands replaced by the given cards. */
export function board(o: Board): GameState {
  const s = newGame({ deckA: o.deckA ?? DECKS.festival, deckB: DECKS.alakazam, seed: 3 });
  const give = (key: string) => s.keys.push(key) - 1;
  const mon = (keys: string[]): Mon => { const m = newMon(s, give(keys[0])); m.stack.push(...keys.slice(1).map(give)); m.playedTurn = 0; return m; };
  s.pending = null;
  s.stack = [];
  s.phase = 'main';
  s.turn = 3;
  s.first = 0;
  s.cur = 0;
  for (const pl of s.p) { pl.deck.push(...pl.hand); pl.hand = []; pl.prizes = pl.deck.splice(0, 6); }
  s.p[0].active = mon(o.a);
  s.p[1].active = mon(o.b);
  s.p[0].bench = (o.benchA ?? []).map(mon);
  s.p[1].bench = (o.benchB ?? []).map(mon);
  s.p[0].active.energy = (o.energyA ?? []).map(give);
  s.p[1].active.energy = (o.energyB ?? []).map(give);
  if (o.toolA) s.p[0].active.tool = give(o.toolA);
  if (o.toolB) s.p[1].active.tool = give(o.toolB);
  if (o.stadium) s.stadium = { uid: give(o.stadium), owner: 0 };
  if (o.deckTop) s.p[0].deck.unshift(...o.deckTop.map(give));
  s.p[0].hand = (o.hand ?? []).map(give);
  run(s);
  return s;
}
export const pick = (s: GameState, label: string | RegExp) => {
  const i = s.pending!.options.findIndex(o => (typeof label === 'string' ? o.label === label : label.test(o.label)));
  if (i < 0) throw new Error(`No option ${label} in ${s.pending!.options.map(o => o.label).join(' | ')}`);
  step(s, [i]);
};
export const labels = (s: GameState) => s.pending!.options.map(o => o.label);
