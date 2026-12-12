// The simulator's bots (src/sim/agents.ts): the heuristic bot picks its attacker and decks out far less than the
// scripted beginner; the deck-specific plays the calibration against real win rates turned up (docs/simulator.md).
import { describe, expect, it } from 'vitest';
import { DECKS, heuristicAgent, newGame, scriptedAgent, step } from '../index';
import { board, pick } from './board';

const deckOuts = (make: typeof scriptedAgent, names: string[]) => {
  let n = 0, games = 0;
  for (const a of names) for (const b of names) for (let g = 1; g <= 4; g++) {
    const s = newGame({ deckA: DECKS[a], deckB: DECKS[b], seed: g * 13 + a.length });
    const ag = [make(g), make(g + 50)];
    let k = 0;
    while (s.result === null && s.pending) { step(s, ag[s.pending.player](s, s.pending)); if (++k > 30_000) throw new Error('runaway'); }
    games++;
    if (s.reason === 'no card to draw') n++;
  }
  return n / games;
};

describe('heuristicAgent', () => {
  it('decks out far less often than the scripted beginner', () => {
    const names = ['dragapult', 'zoroark', 'festival', 'excadrill'];
    const h = deckOuts(heuristicAgent, names), sc = deckOuts(scriptedAgent, names);
    expect(h).toBeLessThan(sc / 2);
  });

  it('retreats into a Benched Pokémon that can attack, and promotes the strongest ready one', () => {
    // Dreepy (no Energy) Active, Dragapult ex on the Bench with Fire and Psychic: retreat (Dreepy's cost is paid) into it.
    const s = board({ a: ['sv06-128'], b: ['me01-54'], benchA: [['sv06-128', 'sv06-129', 'sv06-130'], ['sv06-128']], energyA: ['mee-10'] });
    s.p[0].bench[0].energy.push(s.keys.push('mee-10') - 1, s.keys.push('mee-13') - 1);
    const bot = heuristicAgent(1);
    const pick = () => step(s, bot(s, s.pending!));
    pick();
    expect(s.pending!.kind).toBe('retreatTo');
    pick();
    if (s.pending?.kind === 'retreatEnergy') pick();
    expect(s.p[0].active!.stack.length).toBe(3); // Dragapult ex
  });

  const zoroark = (bench: string[][]) => {
    const s = board({ deckA: DECKS.zoroark, a: ['sv09-97', 'sv09-98'], b: ['sv06-128', 'sv06-129', 'sv06-130'], benchA: bench, energyA: ['mee-15', 'mee-15'] });
    pick(s, /Night Joker/);
    expect(s.pending!.kind).toBe('copy');
    return s.pending!.options[heuristicAgent(1)(s, s.pending!)[0]].label;
  };
  it("copies Rampaging Thunder when another N's Zoroark ex can take over next turn, else the attack that doesn't lock", () => {
    const ns = [['me02.5-155'], ['sv09-116']]; // N's Zekrom, N's Reshiram
    expect(zoroark(ns)).toMatch(/^Virtuous Flame/);
    expect(zoroark([...ns, ['sv09-97', 'sv09-98']])).toMatch(/^Rampaging Thunder/);
  });

  it("puts Energy on N's Zorua, not on N's Zekrom whose Lightning attack a Darkness deck can't pay for", () => {
    // Yveltal (Clutch paid) Active; N's Zorua and N's Zekrom on the Bench.
    const s = board({ deckA: DECKS.zoroark, a: ['me01-88'], b: ['me01-54'], benchA: [['sv09-97'], ['me02.5-155']], energyA: ['mee-15'], hand: ['mee-15'] });
    let k = 0;
    const bot = heuristicAgent(1);
    while (s.pending && s.turn === 3 && k++ < 20) {
      const picks = bot(s, s.pending);
      const label = s.pending.options[picks[0]]?.label ?? '';
      if (s.pending.kind === 'main' && /^Attach/.test(label)) { expect(label).toMatch(/N's Zorua/); return; }
      step(s, picks);
    }
    throw new Error('no Energy attached');
  });

  it('attacks a second time with Festival Lead', () => {
    const s = board({ a: ['sv06-17', 'sv06-18'], b: ['sv06-128', 'sv06-129', 'sv06-130'], benchA: [['sv06-14'], ['sv06-44'], ['sv05-23']], energyA: ['mee-9'], stadium: 'sv06-149' });
    pick(s, /Do the Wave/);
    expect(s.pending!.kind).toBe('attackAgain');
    expect(s.pending!.options[heuristicAgent(1)(s, s.pending!)[0]].label).toMatch(/^Attack again/);
  });

  it("aims Phantom Dive's counters at Knock Outs, then the Pokémon closest to one", () => {
    // Dragapult ex Active; their Bench: Applin (40 HP), Dreepy (70), Drakloak (90).
    const s = board({ a: ['sv06-128', 'sv06-129', 'sv06-130'], b: ['me01-54'], benchB: [['sv06-17'], ['sv06-128'], ['sv06-128', 'sv06-129']], energyA: ['mee-10', 'mee-13'] });
    pick(s, /Phantom Dive/);
    const bot = heuristicAgent(1);
    while (s.pending?.kind === 'counter') step(s, bot(s, s.pending));
    // 4 counters Knock Out Applin; the other 2 go on Dreepy (fewest HP left of the rest).
    expect(s.p[1].bench.map(m => m.dmg)).toEqual([20, 0]);
    expect(s.p[1].discard.length).toBeGreaterThan(0);
  });
});
