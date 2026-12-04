import { describe, expect, it } from 'vitest';
import { DRAGAPULT, ZOROARK, newGame, observe, playGame, randomAgent, scriptedAgent, step, unsupported, type GameState } from '../index';
import { newMon, run, switchIn } from '../engine';
import type { Mon, PlayerId } from '../types';

const cardsOfPlayer = (s: GameState, p: PlayerId) => {
  const pl = s.p[p];
  const mons = [pl.active, ...pl.bench].filter((m): m is Mon => !!m);
  return [...pl.deck, ...pl.hand, ...pl.discard, ...pl.prizes, ...mons.flatMap(m => [...m.stack, ...m.energy, ...(m.tool === null ? [] : [m.tool])]), ...(s.stadium?.owner === p ? [s.stadium.uid] : [])];
};

describe('decks', () => {
  it('are 60 cards and every card is simulated', () => {
    expect(DRAGAPULT).toHaveLength(60);
    expect(ZOROARK).toHaveLength(60);
    expect(unsupported([...DRAGAPULT, ...ZOROARK])).toEqual([]);
  });
});

describe('whole games', () => {
  it('play to the end, keeping every card in exactly one place', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const agents = seed % 2 ? [randomAgent(seed), randomAgent(seed + 100)] : [scriptedAgent(seed), scriptedAgent(seed + 100)];
      const s = newGame({ deckA: DRAGAPULT, deckB: ZOROARK, seed });
      let n = 0;
      while (s.result === null) {
        expect(s.pending).not.toBeNull();
        step(s, agents[s.pending!.player](s, s.pending!));
        // Mid-card (a Tool waiting for its target, Energy waiting to be attached) a card can be between zones; between
        // moves every card must be somewhere.
        if (s.pending?.kind !== 'main') continue;
        for (const p of [0, 1] as PlayerId[]) {
          const all = cardsOfPlayer(s, p);
          expect(new Set(all).size).toBe(all.length);
          expect(all).toHaveLength(60);
        }
        if (++n > 20_000) throw new Error('runaway game');
      }
      expect([0, 0.5, 1]).toContain(s.result);
    }
  });

  it('replay exactly from the same seed, and a copy mid-game plays on the same', () => {
    const play = () => playGame({ deckA: DRAGAPULT, deckB: ZOROARK, seed: 42, log: true }, [scriptedAgent(1), scriptedAgent(2)]);
    expect(play().log).toEqual(play().log);

    const s = newGame({ deckA: DRAGAPULT, deckB: ZOROARK, seed: 9 });
    const a = [scriptedAgent(5), scriptedAgent(6)];
    for (let i = 0; i < 60 && s.result === null; i++) step(s, a[s.pending!.player](s, s.pending!));
    const copy = structuredClone(s);
    const finish = (g: GameState, ag: typeof a) => { while (g.result === null) step(g, ag[g.pending!.player](g, g.pending!)); return g; };
    const r1 = finish(s, [scriptedAgent(7), scriptedAgent(8)]);
    const r2 = finish(copy, [scriptedAgent(7), scriptedAgent(8)]);
    expect(r2.result).toBe(r1.result);
    expect(r2.turn).toBe(r1.turn);
  });
});

// ---------- Rules on set-up boards ----------

/** A game at the start of player 0's second turn (game turn 3), with boards and hands replaced by the given cards. */
function board(o: { a: string[]; b: string[]; benchA?: string[]; benchB?: string[]; hand?: string[]; energyA?: string[] }): GameState {
  const s = newGame({ deckA: DRAGAPULT, deckB: ZOROARK, seed: 3 });
  const give = (key: string) => s.keys.push(key) - 1;
  const mon = (keys: string[]): Mon => { const m = newMon(s, give(keys[0])); m.stack.push(...keys.slice(1).map(give)); m.playedTurn = 0; return m; };
  s.pending = null;
  s.stack = [];
  s.phase = 'main';
  s.turn = 3;
  s.first = 0;
  s.cur = 0;
  for (const pl of s.p) { pl.hand = []; pl.prizes = pl.deck.splice(0, 6); }
  s.p[0].active = mon(o.a);
  s.p[1].active = mon(o.b);
  s.p[0].bench = (o.benchA ?? []).map(k => mon([k]));
  s.p[1].bench = (o.benchB ?? []).map(k => mon([k]));
  s.p[0].active.energy = (o.energyA ?? []).map(give);
  s.p[0].hand = (o.hand ?? []).map(give);
  run(s);
  return s;
}
const pick = (s: GameState, label: string | RegExp) => {
  const i = s.pending!.options.findIndex(o => (typeof label === 'string' ? o.label === label : label.test(o.label)));
  if (i < 0) throw new Error(`No option ${label} in ${s.pending!.options.map(o => o.label).join(' | ')}`);
  step(s, [i]);
};
const labels = (s: GameState) => s.pending!.options.map(o => o.label);
const FIRE = 'mee-10', PSY = 'mee-13', DARK = 'mee-15';

describe('rules', () => {
  it('Phantom Dive does 200 to the Active and puts 6 counters on the Bench', () => {
    const s = board({ a: ['sv06-128', 'sv06-129', 'sv06-130'], b: ['sv09-97'], benchB: ['me02.5-16', 'sv06-95'], energyA: [FIRE, PSY] });
    pick(s, 'Attack: Phantom Dive');
    // Zorua (70 HP) is Knocked Out after the attack, not before the counters are placed.
    for (let i = 0; i < 6; i++) pick(s, /^Budew|^Munkidori/.test(labels(s)[0]) ? (i < 3 ? /^Budew/ : /^Munkidori/) : /./);
    // Budew (30 HP) took 3 counters and is Knocked Out too; 2 Prize cards taken in all; player 1 promotes Munkidori.
    expect(s.p[0].prizes).toHaveLength(4);
    expect(s.pending!.kind).toBe('promote');
    pick(s, /Munkidori/);
    expect(s.p[1].active!.dmg).toBe(30);
  });

  it('applies Weakness, and a Pokémon ex gives 2 Prize cards', () => {
    // N's Zorua (Darkness) hits Munkidori (weak to Darkness) for 20 x 2.
    const s = board({ a: ['sv09-97'], b: ['sv06-95'], energyA: [DARK] });
    pick(s, 'Attack: Scratch');
    expect(s.p[1].active!.dmg).toBe(40);

    const t = board({ a: ['sv09-97'], b: ['me03-62'], benchB: ['me02.5-16'], energyA: [DARK] });
    t.p[1].active!.dmg = 160;
    pick(t, 'Attack: Scratch');
    expect(t.p[0].prizes).toHaveLength(4);
  });

  it("doesn't let the first player attack or play a Supporter on their first turn", () => {
    const s = board({ a: ['sv09-97'], b: ['sv06-95'], energyA: [DARK], hand: ['me03-76'] });
    s.turn = 1;
    s.pending = null;
    run(s);
    expect(labels(s)).not.toContain('Attack: Scratch');
    expect(labels(s)).not.toContain('Play Judge');
  });

  it('Itchy Pollen stops Items on the next turn only', () => {
    const s = board({ a: ['me02.5-16'], b: ['sv09-97'], benchB: ['sv09-97'] });
    pick(s, 'Attack: Itchy Pollen');
    expect(s.itemLock[1]).toBe(4);
    s.p[1].hand.push(s.keys.push('me03-81') - 1); // Poké Pad
    s.pending = null;
    run(s);
    expect(labels(s)).not.toContain('Play Poké Pad');
  });

  it('Risky Ruins puts 2 counters on a non-Darkness Basic benched during its owner\'s turn', () => {
    const s = board({ a: ['sv09-97'], b: ['sv06-95'], hand: ['me01-127', 'me02.5-16', 'sv09-97'] });
    pick(s, 'Play Risky Ruins');
    pick(s, 'Bench Budew');
    pick(s, "Bench N's Zorua");
    expect(s.p[0].bench.map(m => m.dmg)).toEqual([20, 0]);
  });

  it('Confusion: tails puts 3 damage counters on the attacker and the attack fails', () => {
    let tails = 0;
    for (let seed = 1; seed < 20 && !tails; seed++) {
      const s = board({ a: ['sv09-97'], b: ['sv06-95'], energyA: [DARK] });
      s.rng = seed;
      s.p[0].active!.cond.confused = true;
      pick(s, 'Attack: Scratch');
      if (s.p[1].active!.dmg === 0) { tails++; expect(s.p[0].active!.dmg).toBe(30); }
    }
    expect(tails).toBe(1);
  });

  it('Night Joker uses a Benched N\'s Pokémon\'s attack, and Shred ignores Dig\'s shield', () => {
    const s = board({ a: ['sv09-97', 'sv09-98'], b: ['sv05-128'], benchA: ['me02.5-155'], energyA: [DARK, DARK] });
    s.p[1].active!.shieldTurn = 3;
    pick(s, 'Attack: Night Joker');
    pick(s, /^Shred/);
    // Dunsparce (60 HP) is Knocked Out through the shield; with no Bench, player 1 has lost.
    expect(s.p[1].active).toBeNull();
    expect(s.result).toBe(1);
  });

  it('Poison and Paralysis at Pokémon Checkup', () => {
    const s = board({ a: ['sv09-97'], b: ['sv06-95'], benchB: ['me02.5-16'] });
    s.p[0].active!.cond.poisoned = true;
    s.p[1].active!.cond.paralyzed = 2; // Paralyzed on game turn 2
    pick(s, 'End turn');
    expect(s.p[0].active!.dmg).toBe(10);
    // Player 0's Checkup doesn't touch player 1's Paralysis: it lasts through player 1's turn, so no retreat.
    expect(s.p[1].active!.cond.paralyzed).toBe(2);
    expect(labels(s)).not.toContain('Retreat');
  });

  it('a Pokémon sent to the Bench loses the effects of attacks on it', () => {
    const s = board({ a: ['sv09-97'], b: ['sv06-95'], benchB: ['me02.5-16'] });
    const m = s.p[1].active!;
    Object.assign(m, { shieldTurn: s.turn + 1, noAttackTurn: s.turn + 1, noRetreatTurn: s.turn + 1 });
    m.cond.poisoned = true;
    switchIn(s, 1, 0);
    expect(s.p[1].bench[0]).toBe(m);
    expect([m.shieldTurn, m.noAttackTurn, m.noRetreatTurn, m.cond.poisoned]).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('Adrena-Brain moves damage counters and can Knock Out', () => {
    const s = board({ a: ['sv06-95'], b: ['me02.5-16'], benchB: ['sv09-97'], energyA: [DARK] });
    s.p[0].active!.dmg = 50;
    s.pending = null;
    run(s);
    pick(s, /^Use Adrena-Brain/);
    pick(s, /Munkidori/);
    pick(s, '3');
    pick(s, /^Budew/);
    expect(s.p[0].active!.dmg).toBe(20);
    expect(s.p[1].active).toBeNull(); // Knocked Out; player 1 is asked to promote
    expect(s.pending!.kind).toBe('promote');
  });
});

describe('observe', () => {
  it("shows a player their own hand and only counts of the opponent's hidden cards", () => {
    const s = newGame({ deckA: DRAGAPULT, deckB: ZOROARK, seed: 11 });
    const a = [scriptedAgent(1), scriptedAgent(2)];
    for (let i = 0; i < 30 && s.result === null; i++) step(s, a[s.pending!.player](s, s.pending!));
    const o = observe(s, 0);
    expect(o.hand).toHaveLength(s.p[0].hand.length);
    expect(o.them.handCount).toBe(s.p[1].hand.length);
    const text = JSON.stringify(o.them);
    expect(text).not.toContain('"deck"');
    expect(Object.keys(o.them).sort()).toEqual(['active', 'bench', 'deckCount', 'discard', 'handCount', 'prizeCount', 'seenMax', 'shown']);
    if (s.pending!.player === 1) expect(o.choice).toBeNull();
  });
});
