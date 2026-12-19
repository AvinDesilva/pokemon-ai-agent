// The game simulator (docs/simulator.md). Importing it registers every card's effects.
import './cards';
import './cards2';
import './cards3';
import './aliases';
import { newGame, step, type NewGame } from './engine';
import type { Agent } from './agents';
import type { GameState } from './types';

export { newGame, step, mainOptions, observe, seenMax, type Observation } from './engine';
export { unsupported } from './cards';
export { determinise, sampleWorlds, type DeterminiseOptions } from './sampler';
export { metaWorlds, oppGuesses, oppSeen, simMeta, SIM_META_LISTS } from './beliefs';
export { COMPARE_LISTS, DECKS, DRAGAPULT, ZOROARK } from './decks';
export { heuristicAgent, randomAgent, scriptedAgent, type Agent } from './agents';
export type { GameState, Choice, Option } from './types';

/** Plays one game to the end. Returns the final state (result: 1 if player 0 won, 0 if player 1 won, 0.5 a draw). */
export function playGame(o: NewGame, agents: [Agent, Agent], maxDecisions = 50_000): GameState & { decisions: number } {
  const s = newGame(o);
  let decisions = 0;
  while (s.result === null && s.pending) {
    if (++decisions > maxDecisions) throw new Error('Too many decisions in one game');
    step(s, agents[s.pending.player](s, s.pending));
  }
  return Object.assign(s, { decisions });
}
