// The simulator's bots (src/sim/agents.ts): the heuristic bot picks its attacker and decks out far less than the
// scripted beginner; the deck-specific plays the calibration against real win rates turned up (docs/simulator.md).
import { describe, expect, it } from 'vitest';
import { DECKS, heuristicAgent, newGame, scriptedAgent, step } from '../index';
import { hpOf, nameOf, run } from '../engine';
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

  it('attaches Energy toward its main attack before attacking, even when the attack would Knock Out', () => {
    // Mega Excadrill ex (Metal, Metal) Active against a Dreepy that Undermine Knocks Out; a Metal Energy in hand.
    const s = board({ deckA: DECKS.excadrill, a: ['me05-46', 'me05-65'], b: ['sv06-128'], energyA: ['mee-16', 'mee-16'], hand: ['mee-16'] });
    const c = s.pending!;
    expect(c.options[heuristicAgent(1)(s, c)[0]].label).toMatch(/^Attach Basic Metal Energy to Mega Excadrill ex/);
  });

  it("puts an Ability's Energy (Metal Maker) where it pays toward an attack, not on a Pokémon that can already attack", () => {
    // Beldum (Headbutt paid) Active; Mega Excadrill ex with 1 Metal on the Bench.
    const s = board({ deckA: DECKS.excadrill, a: ['sv05-113'], b: ['me01-54'], benchA: [['me05-46', 'me05-65']], energyA: ['mee-16'] });
    s.p[0].bench[0].energy.push(s.keys.push('mee-16') - 1);
    s.pending = { player: 0, kind: 'target', owner: 0, prompt: 'Attach Basic Metal Energy to which Pokémon?', options: [{ label: 'Beldum (Active)', v: [-1] }, { label: 'Mega Excadrill ex (Bench 1)', v: [0] }], min: 1, max: 1, cont: { fn: 'noop' } } as never;
    expect(heuristicAgent(1)(s, s.pending!)).toEqual([1]);
  });
  it("counts Fairy Zone's Weakness: promotes Lillie's Clefairy ex over Mega Kangaskhan ex against Dragapult ex", () => {
    // Full Moon Rondo does 20 + 20 for each of 8 Benched Pokémon = 180, doubled by Fairy Zone to 360; Rapid-Fire Combo 200+.
    const s = board({
      deckA: DECKS.kangaskhanOgerpon, a: ['me03-62'], b: ['sv06-128', 'sv06-129', 'sv06-130'],
      benchA: [['sv09-56'], ['me01-104'], ['me03-62'], ['sv08-76'], ['me02.5-142']], benchB: [['sv06-128'], ['sv06-128'], ['sv06-128']],
    });
    s.p[0].bench[0].energy.push(s.keys.push('mee-13') - 1, s.keys.push('mee-9') - 1);
    s.p[0].bench[1].energy.push(s.keys.push('mee-9') - 1, s.keys.push('mee-9') - 1, s.keys.push('mee-9') - 1);
    s.pending = { player: 0, kind: 'promote', prompt: 'Promote which Pokémon?', options: [{ label: 'Clefairy', v: [0] }, { label: 'Kangaskhan', v: [1] }], min: 1, max: 1, cont: { fn: 'noop' } } as never;
    expect(heuristicAgent(1)(s, s.pending!)).toEqual([0]);
  });

  it('plays Energy Switch to finish the Active\'s attack with Energy a Benched Pokémon has no use for', () => {
    // Mega Kangaskhan ex (Rapid-Fire Combo, CCC) Active with 2 Energy; Teal Mask Ogerpon ex (GGG) holds a Fighting Energy.
    const s = board({ deckA: DECKS.kangaskhanOgerpon, a: ['me01-104'], b: ['me01-54'], benchA: [['sv06-25']], energyA: ['mee-9', 'mee-9'], hand: ['me01-115'] });
    s.p[0].bench[0].energy.push(s.keys.push('mee-14') - 1);
    const ag = heuristicAgent(1);
    const played: string[] = [];
    for (let k = 0; k < 20 && s.pending; k++) {
      const c = s.pending, pk = ag(s, c);
      if (c.kind === 'main') { const l = c.options[pk[0]].label; played.push(l); if (/^Attack|^End turn/.test(l)) break; }
      step(s, pk);
    }
    expect(played).toContain('Play Energy Switch');
    expect(played.at(-1)).toMatch(/^Attack.*Rapid-Fire Combo/);
    expect(s.p[0].active!.energy.length).toBe(3);
    // A Grass Energy drawn on the way may have gone there with Teal Dance.
    expect(s.p[0].bench[0].energy.map(u => s.keys[u])).not.toContain('mee-14');
  });
  it('keeps a spare Drilbur in the hand when every Mega Excadrill ex left already has one to evolve', () => {
    // Two Drilbur on the Bench and at most two Mega Excadrill ex left: a third is only a Prize for a gust.
    const s = board({ deckA: DECKS.excadrill, a: ['sv05-113', 'sv05-114'], b: ['me01-54'], benchA: [['me05-46'], ['me05-46']], hand: ['me05-46'] });
    expect(s.pending!.options.some(o => /Bench Drilbur/.test(o.label))).toBe(true);
    const ag = heuristicAgent(1);
    for (let k = 0; k < 20 && s.pending && s.turn === 3; k++) step(s, ag(s, s.pending));
    expect(s.p[0].bench.length).toBe(2);
  });
  it('gives up Torrential Pump\'s Energy only for a Knock Out on the Bench', () => {
    const ask = (benchB: string[][]) => {
      const s = board({ deckA: DECKS.kangaskhanOgerpon, a: ['sv06-64'], b: ['me01-54'], benchB });
      s.pending = { player: 0, kind: 'yesno', prompt: 'Torrential Pump: shuffle 3 Energy into your deck to do 120 to a Benched Pokémon?', options: [{ label: 'Yes', v: [1] }, { label: 'No', v: [0] }], min: 1, max: 1, cont: { fn: 'noop' } } as never;
      return heuristicAgent(1)(s, s.pending!);
    };
    expect(ask([['sv06-128']])).toEqual([0]); // Dreepy, 70 HP
    expect(ask([['sv06-128', 'sv06-129', 'sv06-130']])).toEqual([1]); // Dragapult ex, 320 HP
  });

  it('plays Crispin over Cyrano when its Energy lets the Active attack', () => {
    // Mega Kangaskhan ex (CCC) Active with 2 Energy, no Energy in hand.
    const s = board({ deckA: DECKS.kangaskhanOgerpon, a: ['me01-104'], b: ['me01-54'], energyA: ['mee-9', 'mee-9'], hand: ['sv08-170', 'sv07-133'] });
    const ag = heuristicAgent(1);
    let supporter = '';
    for (let k = 0; k < 20 && s.pending && !supporter; k++) {
      const c = s.pending, pk = ag(s, c);
      if (c.kind === 'main') { const l = c.options[pk[0]].label; if (/Crispin|Cyrano/.test(l)) supporter = l; if (/^Attack|^End turn/.test(l)) break; }
      step(s, pk);
    }
    expect(supporter).toBe('Play Crispin');
  });
  it('opens with Mega Kangaskhan ex (Run Errand works only from the Active Spot), not Meowth ex', () => {
    const s = board({ deckA: DECKS.kangaskhanOgerpon, a: ['me01-104'], b: ['me01-54'], hand: ['me03-62', 'me01-104'] });
    const [meowth, kang] = s.p[0].hand;
    s.pending = { player: 0, kind: 'setupActive', prompt: 'Choose your Active Pokémon', options: [{ label: 'Meowth ex', v: [meowth] }, { label: 'Mega Kangaskhan ex', v: [kang] }], min: 1, max: 1, cont: { fn: 'noop' } } as never;
    expect(heuristicAgent(1)(s, s.pending!)).toEqual([1]);
  });
});

describe('Knock Outs that need another card', () => {
  const ZOROARK = ['sv09-97', 'sv09-98'], ZEKROM = ['me02.5-155'];
  const label = (s: ReturnType<typeof board>) => s.pending!.options[heuristicAgent(1)(s, s.pending!)[0]].label;
  /** N's Zoroark ex (Night Joker paid) with N's Zekrom to copy (250) against a Pokémon with `left` HP to go. */
  const joker = (b: string[], left: number, hand: string[], bench: string[][] = [ZEKROM]) => {
    const s = board({ deckA: DECKS.zoroark, a: ZOROARK, b, benchA: bench, energyA: ['mee-15', 'mee-15'], hand });
    const def = s.p[1].active!;
    def.dmg = hpOf(s, def) - left;
    return s;
  };

  it("plays Black Belt's Training when its 40 makes the Knock Out, and keeps it otherwise", () => {
    expect(label(joker(['me01-104'], 290, ['sv09-143']))).toBe("Play Black Belt's Training");
    expect(label(joker(['me01-104'], 300, ['sv09-143']))).not.toMatch(/Black Belt/);
    expect(label(joker(['me01-104'], 250, ['sv09-143']))).not.toMatch(/Black Belt/);
  });

  it('switches in a Benched attacker with Subjugating Chains when Binding Mochi then makes the Knock Out', () => {
    const chained = (left: number) => {
      const s = joker(['me01-104'], left, [], [ZEKROM, ZOROARK, ['sv06.5-39']]);
      const b = s.p[0].bench[1];
      b.energy.push(s.keys.push('mee-15') - 1, s.keys.push('mee-15') - 1);
      b.tool = s.keys.push('sv08.5-95') - 1;
      return s;
    };
    const s = chained(290);
    expect(s.pending!.options.some(o => /Subjugating Chains/.test(o.label))).toBe(true);
    const bot = heuristicAgent(1);
    for (let k = 0; k < 12 && !s.p[0].active!.cond.poisoned; k++) step(s, bot(s, s.pending!));
    expect(s.p[0].active!.cond.poisoned).toBe(true);
    expect(s.p[0].active!.tool).not.toBeNull();
  });
});

describe('what a Knock Out counts', () => {
  it("plays Black Belt's Training before Subjugating Chains, so the Pokémon it switches in is the one that Knocks Out", () => {
    // 320 HP: N's Zoroark ex's 250 needs both the 40 and, on the Benched copy holding it, Binding Mochi's 40.
    const s = board({ deckA: DECKS.zoroark, a: ['sv09-97', 'sv09-98'], b: ['sv06-128', 'sv06-129', 'sv06-130'], benchA: [['me02.5-155'], ['sv09-97', 'sv09-98'], ['sv06.5-39']], energyA: ['mee-15', 'mee-15'], hand: ['sv09-143'] });
    const b = s.p[0].bench[1];
    b.energy.push(s.keys.push('mee-15') - 1, s.keys.push('mee-15') - 1);
    b.tool = s.keys.push('sv08.5-95') - 1;
    for (let seed = 1; seed <= 12; seed++) {
      const i = heuristicAgent(seed)(s, s.pending!)[0];
      expect(s.pending!.options[i].label).toBe("Play Black Belt's Training");
    }
  });

  it('counts Powerful Hand as damage counters, without Weakness', () => {
    // 6 cards in hand: 120 on a Benched Koraidon ex with 200 HP left. Its Weakness (Psychic) would make that 240, but
    // counters ignore it, so Boss's Orders stays in the hand; at 100 HP left it is played.
    const gusts = (left: number) => {
      const s = board({ deckA: DECKS.alakazam, a: ['me01-54', 'me01-55', 'me01-56'], b: ['me01-104'], benchB: [['me02.5-121']], energyA: ['mee-13'], hand: ['me01-114', ...Array<string>(5).fill('me01-56')] });
      const m = s.p[1].bench[0];
      m.dmg = hpOf(s, m) - left;
      expect(s.pending!.options.some(o => o.label === "Play Boss's Orders")).toBe(true);
      return s.pending!.options[heuristicAgent(1)(s, s.pending!)[0]].label === "Play Boss's Orders";
    };
    expect(gusts(100)).toBe(true);
    expect(gusts(200)).toBe(false);
  });
});

describe("N's Zoroark ex's Knock Outs", () => {
  /** Trade already used, so the hand stays as the test set it. */
  const traded = (s: ReturnType<typeof board>): void => { const a = s.p[0].active!; s.flags.used.push(`${a.stack[a.stack.length - 1]}:Trade`); s.pending = null; run(s); };
  /** The Pokémon a Darkness Energy from the hand goes to, with N's Zoroark ex Active on `energy` Energy and `dmg` damage. */
  const loads = (energy: number, dmg: number) => {
    const s = board({ deckA: DECKS.zoroark, a: ['sv09-97', 'sv09-98'], b: ['me01-104'], benchA: [['sv09-97'], ['me02.5-155'], ['sv06-95']], energyA: Array<string>(energy).fill('mee-15'), hand: ['mee-15'] });
    s.p[0].active!.dmg = dmg;
    traded(s);
    const bot = heuristicAgent(1);
    for (let k = 0; k < 20 && s.cur === 0 && s.turn === 3 && s.pending; k++) {
      const i = bot(s, s.pending), l = s.pending.options[i[0]]?.label ?? '';
      if (/^Attach .*Energy to/.test(l)) return l.replace(/^Attach .*Energy to /, '').replace(/ \(.*$/, '');
      step(s, i);
    }
    return null;
  };

  it('gives Munkidori its Energy before a second attacker, once one is ready and there is damage to move', () => {
    expect(loads(2, 100)).toBe('Munkidori');
    expect(loads(2, 0)).toBe("N's Zorua");
    expect(loads(1, 100)).toBe("N's Zoroark ex");
  });

  it("gets N's PP Up played: discards even the only Energy for it, and plays it before a Supporter shuffles it back", () => {
    const s = board({ deckA: DECKS.zoroark, a: ['sv09-97', 'sv09-98'], b: ['me01-104'], benchA: [['sv09-97']], hand: ['sv09-153', 'me01-114', 'mee-15'] });
    pick(s, /^Use Trade/);
    const card = s.pending!.options[heuristicAgent(1)(s, s.pending!)[0]].label;
    expect(card).toBe('Basic Darkness Energy');
    const next = (hand: string[]) => {
      const t = board({ deckA: DECKS.zoroark, a: ['sv09-97', 'sv09-98'], b: ['me01-104'], benchA: [['sv09-97']], hand });
      t.p[0].discard.push(t.keys.push('mee-15') - 1);
      traded(t);
      return t.pending!.options[heuristicAgent(1)(t, t.pending!)[0]].label;
    };
    expect(next(['sv09-153', 'me01-119'])).toBe("Play N's PP Up");
  });

  it("draws with Lillie's Determination before it searches with Cyrano", () => {
    const s = board({ deckA: DECKS.zoroark, a: ['sv09-97', 'sv09-98'], b: ['me01-104'], benchA: [['sv09-97'], ['me02.5-155']], hand: ['sv08-170', 'me01-119', 'me01-114', 'me01-114', 'me01-114'] });
    traded(s);
    for (let seed = 1; seed <= 8; seed++) expect(s.pending!.options[heuristicAgent(seed)(s, s.pending!)[0]].label).toBe("Play Lillie's Determination");
  });

  /** The bot's choices until the turn ends. */
  const plays = (s: ReturnType<typeof board>) => {
    const seen: string[] = [], bot = heuristicAgent(1);
    for (let k = 0; k < 30 && s.cur === 0 && s.turn === 3 && s.pending; k++) { const i = bot(s, s.pending); seen.push(s.pending.options[i[0]]?.label ?? ''); step(s, i); }
    return seen;
  };
  const ZORO = ['sv09-97', 'sv09-98'], ZEK = ['me02.5-155'], MUNK = ['sv06-95'];

  it('gives the Active the Energy it attacks with before Munkidori', () => {
    const s = board({ deckA: DECKS.zoroark, a: ZORO, b: ['me01-104'], benchA: [ZORO, MUNK, ZEK], energyA: ['mee-15'], hand: ['mee-15'] });
    s.p[0].bench[0].energy.push(s.keys.push('mee-15') - 1, s.keys.push('mee-15') - 1);
    s.p[0].active!.dmg = 100;
    const top = s.p[0].bench[0].stack;
    s.flags.used.push(`${top[top.length - 1]}:Trade`);
    traded(s);
    expect(plays(s)).toContain('Attack: Night Joker');
  });

  it("doesn't count an N's Zorua with two Energy as a ready attacker", () => {
    const s = board({ deckA: DECKS.zoroark, a: ['sv09-97'], b: ['me01-104'], benchA: [['sv09-97'], MUNK, ZEK], energyA: ['mee-15', 'mee-15'], hand: ['mee-15'] });
    s.p[0].active!.dmg = 20;
    expect(plays(s).find(l => /^Attach .*Energy to/.test(l))).toMatch(/to N's Zorua/);
  });

  it("keeps the only Energy when N's PP Up has no Benched N's Zorua or N's Zoroark ex to go on", () => {
    const traded1 = (benchA: string[][], hand: string[] = []) => {
      const s = board({ deckA: DECKS.zoroark, a: ZORO, b: ['me01-104'], benchA, energyA: ['mee-15', 'mee-15'], hand: ['sv09-153', 'me01-114', 'mee-15', ...hand] });
      pick(s, /^Use Trade/);
      return s.pending!.options[heuristicAgent(1)(s, s.pending!)[0]].label;
    };
    expect(traded1([MUNK])).not.toBe('Basic Darkness Energy');
    expect(traded1([ZEK])).not.toBe('Basic Darkness Energy');
    expect(traded1([['sv09-97']])).toBe('Basic Darkness Energy');
  });

  it("plays Binding Mochi for a Knock Out Boss's Orders can reach", () => {
    const s = board({ deckA: DECKS.zoroark, a: ZORO, b: ['me01-104'], benchA: [ZEK], benchB: [['me01-104']], energyA: ['mee-15', 'mee-15'], hand: ['sv08.5-95', 'me01-114'] });
    s.p[0].active!.cond.poisoned = true;
    s.p[1].bench[0].dmg = hpOf(s, s.p[1].bench[0]) - 290;
    traded(s);
    const seen = plays(s);
    expect(seen).toContain('Play Binding Mochi');
    expect(seen).toContain("Play Boss's Orders");
    expect(s.p[1].bench.length + (s.p[1].active ? 1 : 0)).toBe(1);
  });

  it('keeps Binding Mochi in the hand until it makes a Knock Out', () => {
    const uses = (poisoned: boolean, left: number) => {
      const s = board({ deckA: DECKS.zoroark, a: ['sv09-97', 'sv09-98'], b: ['me01-104'], benchA: [['me02.5-155']], energyA: ['mee-15', 'mee-15'], hand: ['sv08.5-95'] });
      s.p[0].active!.cond.poisoned = poisoned;
      traded(s);
      s.p[1].active!.dmg = hpOf(s, s.p[1].active!) - left;
      expect(s.pending!.options.some(o => o.label === 'Play Binding Mochi')).toBe(true);
      const seen: string[] = [], bot = heuristicAgent(1);
      for (let k = 0; k < 20 && s.cur === 0 && s.turn === 3 && s.pending; k++) { const i = bot(s, s.pending); seen.push(s.pending.options[i[0]]?.label ?? ''); step(s, i); }
      return seen.includes('Play Binding Mochi');
    };
    expect(uses(true, 290)).toBe(true);
    expect(uses(false, 290)).toBe(false);
    expect(uses(true, 250)).toBe(false);
  });
});

describe('getting a ready attacker into play', () => {
  it('pays a stuck Active Pokémon’s retreat when a Benched one can attack', () => {
    // Munkidori (Retreat Cost 1, no Energy) Active; N's Zoroark ex ready on the Bench, N's Zorua still wanting Energy.
    const s = board({ deckA: DECKS.zoroark, a: ['sv06-95'], b: ['me01-54'], benchA: [['sv09-97', 'sv09-98'], ['me02.5-155'], ['sv09-97']], hand: ['mee-15'] });
    s.p[0].bench[0].energy.push(s.keys.push('mee-15') - 1, s.keys.push('mee-15') - 1);
    const bot = heuristicAgent(1);
    const seen: string[] = [];
    for (let k = 0; k < 12 && s.cur === 0 && s.pending; k++) { const i = bot(s, s.pending)[0]; seen.push(s.pending.options[i]?.label ?? ''); step(s, bot(s, s.pending)); }
    expect(seen.some(l => /to Munkidori \(Active\)/.test(l))).toBe(true);
    expect(seen).toContain('Attack: Night Joker');
  });

  it('replaces a Stadium that turns off its own Abilities before using them', () => {
    // Legendary Pyroduct (Evolution Pokémon have no Abilities) stops Trade; N's Castle goes down first.
    const s = board({ deckA: DECKS.zoroark, a: ['sv09-97', 'sv09-98'], b: ['me01-104'], benchA: [['me02.5-155']], stadium: 'me06-95', hand: ['sv09-152', 'me01-119'] });
    expect(s.pending!.options[heuristicAgent(1)(s, s.pending!)[0]].label).toBe("Play N's Castle");
  });
});

describe('choices the bots used to answer at random', () => {
  const ask = (s: ReturnType<typeof board>, kind: string, prompt: string, options: { label: string; v: number[] }[], min: number, max: number) => {
    s.pending = { player: 0, kind, owner: 0, prompt, options, min, max, cont: { fn: 'noop' } } as never;
    return heuristicAgent(1)(s, s.pending!).map(i => options[i].label);
  };
  const yesNo = [{ label: 'Yes', v: [1] }, { label: 'No', v: [0] }];

  it('uses Psychic Draw and Last-Ditch Catch, but draws no more from a deck about to run out', () => {
    const s = board({ deckA: DECKS.alakazam, a: ['me01-54'], b: ['me01-104'] });
    for (let turn = 1; turn < 8; turn++) {
      s.turn = turn;
      expect(ask(s, 'yesno', 'Use Psychic Draw?', yesNo, 1, 1)).toEqual(['Yes']);
      expect(ask(s, 'yesno', 'Use Last-Ditch Catch?', yesNo, 1, 1)).toEqual(['Yes']);
    }
    s.p[0].deck.splice(5);
    expect(ask(s, 'yesno', 'Use Psychic Draw?', yesNo, 1, 1)).toEqual(['No']);
  });

  it('keeps Meowth ex off the opening Bench, for Last-Ditch Catch later', () => {
    const s = board({ deckA: DECKS.kangaskhanOgerpon, a: ['me01-104'], b: ['me01-54'], hand: ['me03-62', 'sv06-25'] });
    const options = s.p[0].hand.map(u => ({ label: s.keys[u], v: [u] }));
    expect(ask(s, 'setupBench', 'Put up to 5 Basic Pokémon onto your Bench', options, 0, 2)).toEqual(['sv06-25']);
  });
});

describe('cards the bots used to waste', () => {
  const top = (s: ReturnType<typeof board>) => s.pending!.options[heuristicAgent(1)(s, s.pending!)[0]].label;

  it("plays Lillie's Determination before an Ultra Ball that would discard it", () => {
    const s = board({ deckA: DECKS.zoroark, a: ['me02.5-16'], b: ['me01-104'], benchA: [['sv09-97'], ['me02.5-155']], hand: ['me01-131', 'me02.5-196', 'me01-119'] });
    expect(top(s)).toBe("Play Lillie's Determination");
  });

  it('keeps Mega Kangaskhan ex Active for Run Errand over an attack for 20', () => {
    // Wellspring Mask Ogerpon ex can use Sob (20); Latias ex makes the retreat free.
    const s = board({ deckA: DECKS.kangaskhanOgerpon, a: ['me01-104'], b: ['me05-65'], benchA: [['sv06-64'], ['sv08-76']] });
    s.p[0].bench[0].energy.push(s.keys.push('mee-11') - 1);
    const bot = heuristicAgent(1);
    const seen: string[] = [];
    for (let k = 0; k < 40 && s.pending && s.turn === 3; k++) { const picks = bot(s, s.pending); if (s.pending.kind === 'main') seen.push(s.pending.options[picks[0]].label); step(s, picks); }
    expect(seen).not.toContain('Attack: Sob');
  });
});

describe('openings closer to real players', () => {
  type S = ReturnType<typeof board>;
  const energy = (s: S, bench: number, ...keys: string[]) => s.p[0].bench[bench].energy.push(...keys.map(k => s.keys.push(k) - 1));
  /** The main-menu moves the bot makes in the rest of this turn. */
  const moves = (s: S) => {
    const bot = heuristicAgent(1), out: string[] = [], turn = s.turn;
    for (let k = 0; k < 60 && s.pending && s.turn === turn; k++) { const p = bot(s, s.pending); if (s.pending.kind === 'main') out.push(s.pending.options[p[0]].label); step(s, p); }
    return out;
  };

  it("puts Festival's Energy on its attackers' lines, not on Rellor", () => {
    const s = board({ deckA: DECKS.festival, a: ['sv06-44'], b: ['me01-104'], benchA: [['sv05-23'], ['sv06-17'], ['sv06-14']], hand: ['me03-86'] });
    expect(moves(s).find(l => l.startsWith('Attach '))).toMatch(/ to (Goldeen|Applin) /);
  });

  it('pays two Energy to retreat for a ready Mega Excadrill ex when Metal Maker can bring the second', () => {
    const s = board({ deckA: DECKS.excadrill, a: ['sv05-113', 'sv05-114'], b: ['me01-104'], benchA: [['me05-46', 'me05-65'], ['me05-46']], hand: ['mee-16'], deckTop: ['mee-16', 'mee-16', 'me01-114', 'me01-114'] });
    energy(s, 0, 'mee-16', 'mee-16');
    const seen = moves(s);
    expect(seen).toContain('Retreat');
    expect(seen.at(-1)).toMatch(/^Attack: /);
  });

  it('keeps Energy off Latias ex, which is there to free the retreat', () => {
    const s = board({ deckA: DECKS.kangaskhanOgerpon, a: ['me01-104'], b: ['me01-54'], benchA: [['sv06-64'], ['sv08-76']], hand: ['mee-13'] });
    expect(moves(s).filter(l => /^Attach .+ to Latias ex/.test(l))).toEqual([]);
  });

  it('plays Legendary Pyroduct more often against Kadabra, but not before turn 3, and mostly holds it against Drakloak', () => {
    const plays = (theirs: string[], turn: number) => Array.from({ length: 40 }, (_, i) => {
      const s = board({ deckA: DECKS.kangaskhanRayquaza, a: ['me01-104'], b: theirs, hand: ['me06-95'] });
      s.turn = turn; // the player goes first: turn 5 is their third
      return playsIt(s, i + 1);
    }).filter(Boolean).length;
    const playsIt = (s: S, seed: number) => {
      const bot = heuristicAgent(seed), turn = s.turn;
      for (let k = 0; k < 40 && s.pending && s.turn === turn; k++) { const p = bot(s, s.pending); if (/Pyroduct/.test(s.pending.options[p[0]]?.label ?? '')) return true; step(s, p); }
      return false;
    };
    expect(plays(['me01-54', 'me01-55'], 3)).toBe(0);
    const held = plays(['sv06-128', 'sv06-129'], 5), into = plays(['me01-54', 'me01-55'], 5);
    expect(into).toBeGreaterThan(held);
    expect(into).toBeLessThan(35);
    expect(held).toBeGreaterThan(5);
    expect(held).toBeLessThan(28);
    expect(plays(['sv06-128', 'sv06-129'], 13)).toBeLessThan(held);
  });
});

describe("Boss's Orders and Judge where real players use them", () => {
  type S = ReturnType<typeof board>;
  const BOSS = 'me01-114', JUDGE = 'me03-76', CAGE = 'me02-85';
  const DREEPY = ['sv06-128'], DRAKLOAK = ['sv06-128', 'sv06-129'], KANGASKHAN = ['me01-104'];
  /** Dragapult ex with Phantom Dive ready (200 damage), Boss's Orders in the hand. */
  const gust = (b: string[], benchB: string[][], energyB: string[] = []) =>
    board({ deckA: DECKS.dragapult, a: ['sv06-128', 'sv06-129', 'sv06-130'], b, benchB, energyA: ['mee-10', 'mee-13'], energyB, hand: [BOSS] });
  /** Whom the bot brings up with Boss's Orders this turn, or null when it keeps the card. */
  const broughtUp = (s: S): string | null => {
    const bot = heuristicAgent(1);
    let played = false;
    for (let k = 0; k < 60 && s.pending && s.turn === 3; k++) {
      const p = bot(s, s.pending), label = s.pending.options[p[0]]?.label ?? '';
      if (played) return label;
      played = s.pending.kind === 'main' && label === "Play Boss's Orders";
      if (s.pending.kind === 'main' && /^Attack/.test(label)) return null;
      step(s, p);
    }
    return null;
  };

  it('brings up a Drakloak that looks at the deck every turn, not a Dreepy with less HP', () => {
    expect(broughtUp(gust(KANGASKHAN, [DREEPY, DRAKLOAK]))).toMatch(/Drakloak/);
    // Also over a Dreepy in the Active Spot it could Knock Out instead.
    expect(broughtUp(gust(DREEPY, [DREEPY, DRAKLOAK]))).toMatch(/Drakloak/);
  });

  it('keeps the card when the Active is worth as much', () => {
    expect(broughtUp(gust(DRAKLOAK, [DREEPY, DRAKLOAK]))).toBeNull();
    expect(broughtUp(gust(DREEPY, [DREEPY]))).toBeNull();
  });

  it('takes more Prizes first, however built up the Active is', () => {
    // Meowth ex (2 Prizes) on the Bench; a Drakloak with ten Energy Active.
    expect(broughtUp(gust(DRAKLOAK, [['me03-62']], Array(10).fill('mee-13')))).toMatch(/Meowth ex/);
  });

  it("plays Judge against Alakazam's hand of eight or more, whatever its own hand, and not against another deck", () => {
    const own = ['me03-62', 'mee-10', 'mee-10', 'mee-13', 'mee-13', 'mee-13', JUDGE];
    const judges = (b: string[], theirs: number) => {
      const s = board({ deckA: DECKS.dragapult, a: ['sv06-128', 'sv06-129', 'sv06-130'], b, energyA: ['mee-10', 'mee-13'], hand: own });
      s.p[1].hand = s.p[1].deck.splice(0, theirs);
      const bot = heuristicAgent(1);
      for (let k = 0; k < 60 && s.pending && s.turn === 3; k++) { const p = bot(s, s.pending); if (s.pending.options[p[0]]?.label === 'Play Judge') return true; step(s, p); }
      return false;
    };
    expect(judges(['me01-54'], 8)).toBe(true); // an Abra: Alakazam is on the way
    expect(judges(['me01-54'], 7)).toBe(false);
    expect(judges(KANGASKHAN, 8)).toBe(false);
  });

  /** The main-menu moves of the rest of the turn. */
  const menu = (s: S, seed = 1) => {
    const bot = heuristicAgent(seed), out: string[] = [];
    for (let k = 0; k < 60 && s.pending && s.turn === 3; k++) { const p = bot(s, s.pending); if (s.pending.kind === 'main') out.push(s.pending.options[p[0]].label); step(s, p); }
    return out;
  };

  /** Dragapult ex Active, Unfair Stamp in the hand with `own`, the opponent holding `theirs` cards. */
  const stamp = (own: string[], theirs: number, { knockedOut = true, b = KANGASKHAN, seed = 1 } = {}) => {
    const s = board({ deckA: DECKS.dragapult, a: ['sv06-128', 'sv06-129', 'sv06-130'], b, energyA: ['mee-10', 'mee-13'], hand: ['sv06-165', ...own] });
    s.p[1].hand = s.p[1].deck.splice(0, theirs);
    if (knockedOut) s.p[0].koTurn = s.turn - 1;
    s.pending = null; run(s);
    return menu(s, seed).filter(l => l.startsWith('Play '));
  };

  it('plays Unfair Stamp after a Knock Out, whatever either hand holds', () => {
    const full = ['me03-62', 'mee-10', 'mee-10', 'mee-13', 'mee-13', 'mee-13'];
    expect(stamp(full, 7)).toContain('Play Unfair Stamp');
    expect(stamp(full, 3)).toContain('Play Unfair Stamp');
    expect(stamp([], 7, { knockedOut: false })).not.toContain('Play Unfair Stamp');
  });

  it("plays Unfair Stamp before Lillie's Determination or Judge would shuffle it back", () => {
    expect(stamp(['me01-119'], 5)[0]).toBe('Play Unfair Stamp');
    // Nor Judge, against the hand Powerful Hand counts.
    for (let seed = 1; seed <= 12; seed++) expect(stamp(['me03-76'], 9, { b: ['me01-54'], seed })[0]).toBe('Play Unfair Stamp');
  });

  it('leaves Unfair Stamp in the deck when Talon Hunt searches', () => {
    const s = board({ deckA: DECKS.kangaskhanRayquaza, a: ['me06-88'], b: KANGASKHAN, hand: [] });
    const deck = ['sv06-165', 'sv07-133', 'me01-114'].map(k => s.p[0].deck.find(u => s.keys[u] === k)!);
    s.pending = { player: 0, kind: 'search', prompt: 'Talon Hunt: search your deck for up to 2 cards', min: 0, max: 2, options: deck.map(u => ({ label: nameOf(s, u), v: [u] })) } as unknown as S['pending'];
    expect(heuristicAgent(1)(s, s.pending!).map(i => s.pending!.options[i].label)).not.toContain('Unfair Stamp');
  });

  it('keeps Unfair Stamp when Ultra Ball discards two cards', () => {
    const s = board({ deckA: DECKS.dragapult, a: ['sv06-128', 'sv06-129'], b: KANGASKHAN, hand: ['me01-131', 'sv06-165', 'me03-71', 'me03-71', 'mee-15'] });
    s.pending = { player: 0, kind: 'discard', prompt: 'Ultra Ball: discard 2 other cards', min: 2, max: 2, options: s.p[0].hand.slice(1).map(u => ({ label: nameOf(s, u), v: [u] })) } as unknown as S['pending'];
    const names = heuristicAgent(1)(s, s.pending!).map(i => s.pending!.options[i].label);
    expect(names).toHaveLength(2);
    expect(names).not.toContain('Unfair Stamp');
  });

  it('plays the Items Judge would shuffle away first, then Judge rather than another Supporter', () => {
    const s = board({ deckA: DECKS.zoroark, a: ['sv09-97', 'sv09-98'], b: ['me01-54'], benchA: [['sv09-97']], energyA: ['mee-15', 'mee-15'], hand: ['sv09-153', JUDGE] });
    s.p[0].discard.push(s.keys.push('mee-15') - 1);
    s.p[1].hand = s.p[1].deck.splice(0, 8);
    s.flags.used.push(`${s.p[0].active!.stack[1]}:Trade`);
    s.pending = null; run(s);
    const seen = menu(s).filter(l => l.startsWith('Play '));
    expect(seen.slice(0, 2)).toEqual(["Play N's PP Up", 'Play Judge']);
    const d = board({ deckA: DECKS.dragapult, a: ['sv06-128', 'sv06-129', 'sv06-130'], b: ['me01-54'], energyA: ['mee-10', 'mee-13'], hand: ['sv05-144', 'me01-119', JUDGE] });
    d.p[1].hand = d.p[1].deck.splice(0, 8);
    expect(menu(d).filter(l => l.startsWith('Play ')).slice(0, 2)).toEqual(['Play Buddy-Buddy Poffin', 'Play Judge']);
  });

  it('gives no extra worth to an Ability that works only from the Active Spot (Run Errand)', () => {
    const s = gust(['me06-84'], [KANGASKHAN]); // Mega Rayquaza ex Active, both in reach of Phantom Dive
    s.p[1].active!.dmg = 80; s.p[1].bench[0].dmg = 100;
    expect(broughtUp(s)).toBeNull();
  });

  it("leaves a Benched Pokémon to Phantom Dive's counters when the attack also Knocks Out the Active", () => {
    const s = gust(DRAKLOAK, [['me03-62']]);
    s.p[1].bench[0].dmg = 120; // Meowth ex on 50 HP: the counters take it
    expect(broughtUp(s)).toBeNull();
    s.p[1].bench[0].dmg = 60; // on 110 they don't
    expect(broughtUp(s)).toMatch(/Meowth ex/);
    // A Dreepy with 60 HP left Active and Meowth ex on 110: bringing up Meowth ex takes both.
    const both = gust(DREEPY, [['me03-62'], DRAKLOAK]);
    both.p[1].active!.dmg = 10;
    expect(broughtUp(both)).toMatch(/Meowth ex/);
  });

  it('holds Battle Cage back: never on the first turn, and more often played against Dragapult', () => {
    const plays = (b: string[], turn: number) => Array.from({ length: 60 }, (_, i) => {
      const s = board({ deckA: DECKS.alakazam, a: ['me01-54'], b, hand: [CAGE] });
      s.turn = turn;
      const bot = heuristicAgent(i + 1);
      for (let k = 0; k < 40 && s.pending && s.turn === turn; k++) { const p = bot(s, s.pending); if (s.pending.options[p[0]]?.label === 'Play Battle Cage') return true; step(s, p); }
      return false;
    }).filter(Boolean).length;
    expect(plays(DREEPY, 1)).toBe(0);
    const other = plays(KANGASKHAN, 5), dragapult = plays(DREEPY, 5);
    expect(dragapult).toBeGreaterThan(other);
    expect(other).toBeGreaterThan(3);
    expect(dragapult).toBeLessThan(40);
  });
});
