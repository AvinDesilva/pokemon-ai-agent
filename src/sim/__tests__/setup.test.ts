// Opening plans (src/sim/setup.ts): the heuristic bot searches and benches toward the board each deck's real players
// build in their first turns (docs/simulator.md, "Opening plans").
import { describe, expect, it } from 'vitest';
import { DECKS, heuristicAgent, newGame, step } from '../index';
import { placeCounters } from '../agents';
import { monName, nameOf } from '../engine';
import { planGap, planOf } from '../setup';
import { board, pick } from './board';

describe('opening plans', () => {
  it('fits each simulator deck to its own plan', () => {
    for (const name of Object.keys(DECKS)) {
      const s = newGame({ deckA: DECKS[name], deckB: DECKS.dragapult, seed: 1 });
      expect(planOf(s, 0)?.source, name).toBeTruthy();
    }
  });

  it('takes Precious Trolley with Team Rocket\'s Petrel, then benches 3 Beldum, 2 Drilbur and Genesect ex', () => {
    const s = board({ deckA: DECKS.excadrill, a: ['me05-46'], b: ['me01-54'], hand: ["sv10-176"] });
    pick(s, "Play Team Rocket's Petrel");
    const bot = heuristicAgent(1);
    const found = s.pending!.options[bot(s, s.pending!)[0]].label;
    expect(found).toBe('Precious Trolley');
    step(s, bot(s, s.pending!));
    pick(s, 'Play Precious Trolley');
    step(s, bot(s, s.pending!));
    const names = s.p[0].bench.map(m => monName(s, m)).sort();
    expect(names).toEqual(['Beldum', 'Beldum', 'Beldum', 'Drilbur', 'Genesect ex']);
  });

  it("plays Team Rocket's Petrel for Precious Trolley before a Buddy-Buddy Poffin that would find fewer", () => {
    const s = board({ deckA: DECKS.excadrill, a: ['me05-46'], b: ['me01-54'], hand: ['sv05-144', 'sv10-176'] });
    expect(s.pending!.options[heuristicAgent(1)(s, s.pending!)[0]].label).toBe("Play Team Rocket's Petrel");
  });

  // What Boom Boom Groove (any card) takes, with Festival's Active and hand as given.
  const groove = (a: string[], energyA: string[], hand: string[]) => {
    const s = board({ deckA: DECKS.festival, a, energyA, b: ['me01-104'], benchA: [['sv06-14', 'sv06-15'], ['sv05-23'], ['sv05-23']], hand, stadium: 'sv06-149' });
    pick(s, /^Use Boom Boom Groove/);
    return s.pending!.options[heuristicAgent(1)(s, s.pending!)[0]].label;
  };

  it("Boom Boom Groove takes the evolution that lets the Active attack this turn, else the line's first Energy", () => {
    expect(groove(['sv06-44'], ['mee-1'], [])).toBe('Seaking');
    expect(groove(['sv06-44'], [], ['mee-1'])).toBe('Seaking');
    expect(groove(['sv06-44'], [], [])).toMatch(/Energy/);
  });

  it('searches for no evolution on its first turn, or before a Basic while the Bench is empty', () => {
    // Poké Pad (a Pokémon without a Rule Box) with Goldeen Active and its Energy on it.
    const pad = (o: { first?: boolean; benchA?: string[][] }) => {
      const s = board({ deckA: DECKS.festival, a: ['sv06-44'], energyA: ['mee-1'], b: ['me01-104'], benchA: o.benchA, hand: ['me03-81'] });
      if (o.first) { s.turn = 2; s.first = 1; }
      pick(s, 'Play Poké Pad');
      return s.pending!.options[heuristicAgent(1)(s, s.pending!)[0]].label;
    };
    const bench = [['sv06-14'], ['sv05-23']];
    expect(pad({ benchA: bench })).toBe('Seaking');
    expect(pad({ benchA: bench, first: true })).not.toBe('Seaking');
    expect(pad({})).not.toBe('Seaking');
  });

  // Kangaskhan/Ogerpon holds back the Pokémon it seldom uses (`wait`).
  const ko = (b: string, hand: string[], benchA: string[][] = [['sv08-76']]) => board({ deckA: DECKS.kangaskhanOgerpon, a: ['me01-104'], b: [b], benchA, hand });
  /** The Pokémon the bot benches from its hand this turn. */
  const benched = (s: ReturnType<typeof ko>) => {
    const bot = heuristicAgent(1), out: string[] = [];
    while (s.pending && s.cur === 0 && s.turn === 3 && out.length < 20) {
      const picks = bot(s, s.pending), label = s.pending.options[picks[0]]?.label ?? '';
      if (label.startsWith('Bench ')) out.push(label.slice(6));
      step(s, picks);
    }
    return out;
  };

  it('keeps Koraidon ex in the hand, unless the Active is weak to it or the Bench is empty', () => {
    expect(benched(ko('me01-54', ['sv05-25']))).not.toContain('Iron Leaves ex'); // Abra: weak to Darkness
    expect(benched(ko('me01-54', ['me02.5-121']))).not.toContain('Koraidon ex');
    expect(benched(ko('me01-104', ['me02.5-121']))).toContain('Koraidon ex'); // Mega Kangaskhan ex: weak to Fighting
    expect(benched(ko('me01-54', ['me02.5-121'], []))).toContain('Koraidon ex');
  });

  it('leaves the Pokémon it holds back off the opening Bench', () => {
    const s = ko('me01-54', ['me02.5-121', 'me02.5-142', 'sv06-25'], []);
    s.pending = { player: 0, kind: 'setupBench', prompt: '', min: 0, max: 3, cont: { fn: '' }, options: s.p[0].hand.map(u => ({ label: s.keys[u], v: [u] })) };
    expect(heuristicAgent(1)(s, s.pending).map(i => s.pending!.options[i].label)).toEqual(['sv06-25']);
  });

  it('puts Fezandipiti ex down to draw three only after a Knock Out', () => {
    expect(benched(ko('sv09-97', ['me02.5-142']))).not.toContain('Fezandipiti ex');
    const s = ko('sv09-97', ['me02.5-142']);
    s.p[0].koTurn = 2;
    pick(s, s.pending!.options[heuristicAgent(1)(s, s.pending!)[0]].label);
    expect(s.p[0].bench.map(m => monName(s, m))).toContain('Fezandipiti ex');
    expect(s.pending!.options[heuristicAgent(1)(s, s.pending!)[0]].label).toMatch(/^Use /);
  });

  it('goes second with Excadrill (a Supporter on its first turn), first with Alakazam', () => {
    const choice = (deck: string) => {
      const s = newGame({ deckA: DECKS[deck], deckB: DECKS[deck], seed: 7 });
      const bots = [heuristicAgent(1), heuristicAgent(2)];
      while (s.pending && s.pending.kind !== 'first') step(s, bots[s.pending.player](s, s.pending));
      return s.pending!.options[bots[s.pending!.player](s, s.pending!)[0]].label;
    };
    expect(choice('excadrill')).toBe('Go second');
    expect(choice('alakazam')).toBe('Go first');
  });

  it("wants Lillie's Clefairy ex only once the opponent has shown a Dragon Pokémon, and nothing after the third turn", () => {
    const vs = (b: string) => board({ deckA: DECKS.kangaskhanOgerpon, a: ['me01-104'], b: [b] });
    const s = vs('sv06-128'); // Dreepy Active
    expect(planGap(s, 0, "Lillie's Clefairy ex")).toBeGreaterThan(0);
    expect(planGap(vs('sv09-97'), 0, "Lillie's Clefairy ex")).toBe(0); // N's Zorua
    // A Dragapult deck that hasn't shown a Dragon yet: the bot can't see its deck or hand.
    const hidden = newGame({ deckA: DECKS.kangaskhanOgerpon, deckB: DECKS.dragapult, seed: 1 });
    hidden.turn = 3;
    expect(planGap(hidden, 0, "Lillie's Clefairy ex")).toBe(0);
    s.turn = 9;
    expect(planGap(s, 0, 'Latias ex')).toBe(0);
  });

  // Kangaskhan/Rayquaza (real: the Energy skips an empty Kangaskhan while Talonflame ex or Mega Rayquaza ex lacks it).
  const kr = (benchA: string[][], energyA: string[] = [], hand: string[] = []) =>
    board({ deckA: DECKS.kangaskhanRayquaza, a: ['me01-104'], b: ['me05-46'], benchA, energyA, hand });

  it("puts the Energy from the hand on Talonflame ex, not on an empty Mega Kangaskhan ex kept Active for Run Errand", () => {
    const s = kr([['me06-88']], [], ['mee-10']);
    const bot = heuristicAgent(1);
    for (let k = 0; k < 30 && s.pending && s.turn === 3 && !s.p[0].bench[0].energy.length && !s.p[0].active!.energy.length; k++) step(s, bot(s, s.pending));
    expect(s.p[0].bench[0].energy.length).toBe(1);
    expect(s.p[0].active!.energy.length).toBe(0);
  });

  it('attacks with Talonflame ex over Mega Kangaskhan ex on the first turns when both Knock Out', () => {
    const attacker = (hp: number) => {
      const s = kr([['me06-88'], ['sv08-76']], ['mee-10', 'mee-10', 'mee-10']);
      s.p[0].bench[0].energy.push(s.keys.push('mee-10') - 1, s.keys.push('mee-10') - 1);
      s.p[1].active!.dmg = 70 - hp; // Drilbur (70 HP) with `hp` left
      const bot = heuristicAgent(1);
      for (let k = 0; k < 40 && s.pending && s.turn === 3; k++) {
        const picks = bot(s, s.pending);
        if (s.pending.kind === 'main' && s.pending.options[picks[0]].v[0] === 7) return monName(s, s.p[0].active!);
        step(s, picks);
      }
      return 'none';
    };
    expect(attacker(70)).toBe("Talonflame ex");
  });
  it('keeps an empty Mega Kangaskhan ex Active with Latias ex in play until a Benched attacker is ready', () => {
    // Real: Kangaskhan ends 65 to 74% of the turns before another Pokémon's first attack Active, and the Pokémon that
    // replaces it is ready to attack 71 to 83% of the time. Latias ex makes the retreat free, but Talonflame ex has no Energy.
    const s = kr([['me06-88'], ['sv08-76']]);
    const bot = heuristicAgent(1);
    for (let k = 0; k < 40 && s.pending && s.turn === 3; k++) step(s, bot(s, s.pending));
    expect(monName(s, s.p[0].active!)).toBe('Mega Kangaskhan ex');
  });

  it('benches a planned Basic from the hand even when the hand copy is the only one', () => {
    // Excadrill's plan wants 1 Genesect ex; the copy in the hand mustn't count as already on the board.
    const s = board({ deckA: DECKS.excadrill, a: ['sv05-113'], b: ['me05-46'], benchA: [['sv05-113'], ['sv05-113'], ['me05-46'], ['me05-46']], hand: ['sv10.5b-67'] });
    const bot = heuristicAgent(1);
    for (let k = 0; k < 30 && s.pending && s.turn === 3 && s.p[0].bench.length < 5; k++) step(s, bot(s, s.pending));
    expect(s.p[0].bench.map(m => monName(s, m))).toContain('Genesect ex');
  });
  it('starts Mega Kangaskhan ex Active in Kangaskhan/Ogerpon over a one-Prize Basic', () => {
    // Fails without the engine's opening bonus (agents.ts, setupActive) or this plan's `engine` line: Chien-Pao, one Prize
    // and a cheap retreat, would lead.
    const s = board({ deckA: DECKS.kangaskhanOgerpon, a: ['sv08-56'], b: ['me05-46'], hand: ['me01-104', 'sv08-56'] });
    const options = s.p[0].hand.map((u, i) => ({ label: String(i), v: [u] }));
    s.pending = { player: 0, kind: 'setupActive', prompt: 'Choose your Active Pokémon', options, min: 1, max: 1, cont: { fn: 'setupActive', d: 0 } };
    const [i] = heuristicAgent(1)(s, s.pending);
    expect(s.keys[options[i].v[0]]).toBe('me01-104');
  });

  it('gives the empty Mega Kangaskhan ex an Energy that helps no planned attacker', () => {
    // Teal Mask Ogerpon ex needs Grass, so a Fighting Energy brings no planned attacker closer. It goes to Kangaskhan,
    // not to Latias ex: with "any planned attacker still unready" as the rule, Latias ex took it.
    const s = board({ deckA: DECKS.kangaskhanOgerpon, a: ['me01-104'], b: ['me05-46'], benchA: [['sv06-25'], ['sv08-76']], hand: ['mee-14'] });
    const bot = heuristicAgent(1);
    const attached = () => [s.p[0].active!, ...s.p[0].bench].filter(m => m.energy.length).map(m => monName(s, m));
    for (let k = 0; k < 30 && s.pending && s.turn === 3 && !attached().length; k++) step(s, bot(s, s.pending));
    expect(attached()).toEqual(['Mega Kangaskhan ex']);
  });

  it('finds with Crispin the Energy types its attackers can use', () => {
    const found = (a: string, energyA: string[]) => {
      const s = board({ deckA: DECKS.kangaskhanOgerpon, a: [a], b: ['me05-46'], energyA, hand: ['sv07-133'] });
      const bot = heuristicAgent(1);
      for (let k = 0; k < 40 && s.turn === 3; k++) {
        const c = s.pending!, p = bot(s, c);
        if (c.prompt.startsWith('Crispin')) return p.map(i => nameOf(s, c.options[i].v[0]));
        step(s, p);
      }
      return [];
    };
    expect(found('sv09-56', ['mee-9'])).toContain('Basic Psychic Energy'); // Lillie's Clefairy ex: Psychic and one more
    expect(found('sv05-123', []).sort()).toEqual(['Basic Fighting Energy', 'Basic Lightning Energy']); // Raging Bolt ex
  });

  it("finds Crispin, not Cyrano, with Meowth ex when its Energy readies an attack", () => {
    const find = (energyA: string[]) => {
      const s = board({ deckA: DECKS.kangaskhanOgerpon, a: ['me01-104'], b: ['me05-46'], energyA });
      const options = ['sv08-170', 'sv07-133'].map(k => ({ label: k, v: [s.p[0].deck.find(u => s.keys[u] === k)!] }));
      const c = { player: 0, kind: 'search', prompt: 'Last-Ditch Catch: search your deck for a Supporter', min: 0, max: 1, options } as unknown as NonNullable<typeof s.pending>;
      return heuristicAgent(1)(s, c).map(i => options[i].label);
    };
    expect(find(['mee-9', 'mee-9'])).toEqual(['sv07-133']); // Rapid-Fire Combo (CCC) one short
    expect(find([])).toEqual(['sv08-170']);
  });

  /** The bot's choices for the rest of the turn. */
  const playOut = (s: ReturnType<typeof board>) => {
    const bot = heuristicAgent(1), out: string[] = [];
    for (let k = 0; k < 60 && s.pending && s.turn === 3 && s.pending.player === 0; k++) { const p = bot(s, s.pending); if (s.pending.kind === 'main') out.push(s.pending.options[p[0]].label); step(s, p); }
    return out;
  };

  it("empties its hand for Gladion's Final Battle before Boom Boom Groove, for a Knock Out", () => {
    const s = board({ deckA: DECKS.festival, a: ['sv06-17', 'sv06-18'], b: ['me06-88'], benchB: [['me05-46']], energyA: ['mee-9'],
      benchA: [['sv06-14', 'sv06-15'], ['sv06-44'], ['sv05-23'], ['sv10-10'], ['sv06-126']], hand: ['me05-77', 'sv06-149', 'sv10.5w-80'] });
    const plays = playOut(s), final = plays.indexOf("Play Gladion's Final Battle");
    expect(final).toBeGreaterThan(plays.indexOf('Play Brave Bangle'));
    expect(plays.findIndex(l => l.startsWith('Use Boom Boom Groove'))).toBeGreaterThan(final);
    expect(s.p[0].prizes.length).toBe(4); // Talonflame ex: 280 HP, 130 twice without it
  });

  // Scratchy's review of PR 187: with Festival Grounds in play, the plan threw away what its attack needed.
  const finale = (energyA: string[], hand: string[]) => {
    const s = board({ deckA: DECKS.festival, a: ['sv06-17', 'sv06-18'], b: ['me06-88'], benchB: [['me05-46']], energyA, stadium: 'sv06-149',
      benchA: [['sv06-14', 'sv06-15'], ['sv06-44'], ['sv05-23'], ['sv10-10'], ['sv06-126']], hand });
    return { s, plays: playOut(s) };
  };

  it("attaches the Energy its attack needs before it discards for Gladion's Final Battle", () => {
    const { s, plays } = finale([], ['me05-77', 'mee-9', 'sv06-14']);
    expect(plays.some(l => l.startsWith('Attach'))).toBe(true);
    expect(s.p[1].active?.dmg ?? 0).toBeGreaterThanOrEqual(200);
  });

  it("keeps Festival Grounds in play while it empties its hand for Gladion's Final Battle", () => {
    const { s, plays } = finale(['mee-9'], ['me05-77', 'me01-117']);
    expect(plays).not.toContain('Play Forest of Vitality');
    expect(s.p[1].active?.dmg ?? 0).toBeGreaterThanOrEqual(200);
  });

  it('retreats a badly damaged Mega Kangaskhan ex when Latias ex makes it free', () => {
    const s = kr([['me06-88'], ['sv08-76']]);
    s.p[0].active!.dmg = 200; // 100 HP left
    const bot = heuristicAgent(1);
    for (let k = 0; k < 40 && s.pending && s.turn === 3; k++) step(s, bot(s, s.pending));
    // Into another Pokémon, or a fresh Mega Kangaskhan ex the turn found.
    expect(s.p[0].active!.dmg).toBe(0);
  });
  // Dragapult (real: Fire and Psychic go to the Dreepy line, and Drakloak is down by turn 2 on 82% of sides).
  const DREEPY = 'sv06-128', DRAKLOAK = 'sv06-129';

  it('loads the Dreepy line before readying another Active', () => {
    // Fezandipiti ex needs one more Energy to attack; without the plan's `load` line it takes the Fire.
    const s = board({ deckA: DECKS.dragapult, a: ['me02.5-142'], b: ['me05-46'], benchA: [[DREEPY]], energyA: ['mee-15', 'mee-15'], hand: ['mee-10'] });
    const bot = heuristicAgent(1);
    for (let k = 0; k < 30 && s.pending && s.turn === 3 && !s.p[0].bench[0].energy.length && s.p[0].active!.energy.length === 2; k++) step(s, bot(s, s.pending));
    expect(s.p[0].bench[0].energy.length).toBe(1);
  });

  it('searches for Drakloak once two Dreepy are down, over the other Basics the plan still wants', () => {
    const s = board({ deckA: DECKS.dragapult, a: [DREEPY], b: ['me05-46'], benchA: [[DREEPY]], hand: ['me03-81'] });
    pick(s, 'Play Poké Pad');
    const [i] = heuristicAgent(1)(s, s.pending!);
    expect(s.pending!.options[i].label).toBe('Drakloak');
  });

  it('uses Recon Directive before evolving Drakloak into Dragapult ex', () => {
    const s = board({ deckA: DECKS.dragapult, a: [DREEPY, DRAKLOAK], b: ['me05-46'], hand: ['sv06-130'] });
    const bot = heuristicAgent(1);
    const first = s.pending!.options[bot(s, s.pending!)[0]].label;
    expect(first).toMatch(/Recon Directive/);
    for (let k = 0; k < 10 && s.pending && s.turn === 3 && monName(s, s.p[0].active!) !== 'Dragapult ex'; k++) step(s, bot(s, s.pending));
    expect(monName(s, s.p[0].active!)).toBe('Dragapult ex');
  });

  it('searches for the Energy type the Dreepy line still lacks', () => {
    // Fire is on the Drakloak: of a Psychic Energy and a Munkidori, Recon Directive takes the Energy; with both types
    // attached, the Munkidori the opening plan still wants.
    const look = (energy: string[]) => {
      const s = board({ deckA: DECKS.dragapult, a: ['me02.5-142'], b: ['me05-46'], benchA: [[DREEPY, DRAKLOAK]] });
      const pl = s.p[0];
      const take = (key: string) => pl.deck.splice(pl.deck.findIndex(u => s.keys[u] === key), 1)[0];
      pl.bench[0].energy.push(...energy.map(take));
      pl.deck.unshift(...['mee-13', 'sv06-95'].map(take));
      pick(s, /^Use Recon Directive/);
      const [i] = heuristicAgent(1)(s, s.pending!);
      return s.pending!.options[i].label;
    };
    expect(look(['mee-10'])).toMatch(/Psychic Energy/);
    expect(look(['mee-10', 'mee-13'])).toBe('Munkidori');
  });

  it('keeps Budew Active until Dragapult ex is ready, then attacks with Dragapult ex', () => {
    const play = (energy: string[]) => {
      const s = board({ deckA: DECKS.dragapult, a: ['me02.5-16'], b: ['me05-46'], benchA: [[DREEPY, DRAKLOAK, 'sv06-130']] });
      for (const key of energy) {
        const i = s.p[0].deck.findIndex(u => s.keys[u] === key);
        s.p[0].bench[0].energy.push(...s.p[0].deck.splice(i, 1));
      }
      const bot = heuristicAgent(1);
      for (let k = 0; k < 40 && s.pending && s.turn === 3 && s.pending.player === 0; k++) step(s, bot(s, s.pending));
      return monName(s, s.p[0].active!);
    };
    expect(play(['mee-10'])).toBe('Budew'); // Jet Headbutt alone doesn't bring it out
    expect(play(['mee-10', 'mee-13'])).toBe('Dragapult ex');
  });

  it('retreats Drakloak for a Benched Budew on turn 2, with the Energy it needs for that, but not on turn 3', () => {
    const play = (turn: number) => {
      const s = board({ deckA: DECKS.dragapult, a: [DREEPY, DRAKLOAK], b: ['me05-46'], benchA: [['me02.5-16'], [DREEPY]], hand: ['mee-10'] });
      s.turn = turn;
      const bot = heuristicAgent(1);
      for (let k = 0; k < 40 && s.pending && s.turn === turn && s.pending.player === 0; k++) step(s, bot(s, s.pending));
      return monName(s, s.p[0].active!);
    };
    expect(play(3)).toBe('Budew'); // player 1's second turn
    expect(play(5)).toBe('Drakloak');
  });

  it('puts no Energy on the Active Drakloak on turn 3 for a retreat to Budew it will not make', () => {
    const s = board({ deckA: DECKS.dragapult, a: [DREEPY, DRAKLOAK], b: ['me05-46'], benchA: [['me02.5-16'], [DREEPY]], hand: ['mee-15'] });
    s.turn = 5; // player 1's third turn
    const bot = heuristicAgent(1), drakloak = s.p[0].active!;
    for (let k = 0; k < 40 && s.pending && s.turn === 5 && s.pending.player === 0; k++) step(s, bot(s, s.pending));
    expect(drakloak.energy.map(u => s.keys[u])).not.toContain('mee-15');
  });

  // N's Zoroark ex (real: two Energy on it by turn 3 in 70% of games).
  const ZORUA = 'sv09-97', ZOROARK_EX = 'sv09-98', ZEKROM = 'me02.5-155', DARK = 'mee-15';

  it("puts a second Energy on N's Zorua, for Night Joker, before one on a new Pokémon", () => {
    const s = board({ deckA: DECKS.zoroark, a: ['me02.5-16'], b: ['me05-46'], benchA: [[ZORUA], [ZEKROM]], hand: [DARK] });
    s.p[0].bench[0].energy.push(...s.p[0].deck.splice(s.p[0].deck.findIndex(u => s.keys[u] === DARK), 1));
    const bot = heuristicAgent(1);
    const zorua = s.p[0].bench[0];
    for (let k = 0; k < 20 && s.pending && s.turn === 3 && !s.flags.energyAttached; k++) step(s, bot(s, s.pending));
    expect(zorua.energy.length).toBe(2);
  });

  it("puts N's PP Up's Energy on N's Zoroark ex, not on the Benched N's Zekrom", () => {
    const s = board({ deckA: DECKS.zoroark, a: ['me02.5-16'], b: ['me05-46'], benchA: [[ZEKROM], [ZORUA, ZOROARK_EX]], hand: [DARK] });
    s.pending = {
      player: 0, owner: 0, kind: 'target', prompt: "N's PP Up: attach to which Benched N's Pokémon?", min: 1, max: 1,
      options: [{ label: "N's Zekrom", v: [0] }, { label: "N's Zoroark ex", v: [1] }],
    } as unknown as typeof s.pending;
    expect(heuristicAgent(1)(s, s.pending!)).toEqual([1]);
  });

  it("discards spare cards to Trade, not N's PP Up or an N's Zoroark ex it can still evolve into", () => {
    const s = board({ deckA: DECKS.zoroark, a: ['me02.5-16'], b: ['me05-46'], benchA: [[ZORUA, ZOROARK_EX], [ZEKROM], [ZEKROM]], hand: [ZORUA, ZOROARK_EX, 'sv09-153', 'sv05-144'] });
    pick(s, /^Use Trade/);
    const [i] = heuristicAgent(1)(s, s.pending!);
    expect(s.pending!.options[i].label).toBe('Buddy-Buddy Poffin');
  });

  it('spends Phantom Dive counters on Knock Outs, then on the ones they set up', () => {
    // Latias ex (210 HP) falls to the next attack's 200; Mega Rayquaza ex can't be brought near it.
    expect(placeCounters([{ hp: 210, prizes: 2 }, { hp: 340, prizes: 3 }], 6)).toEqual([6, 0]);
    // Two attackers just over 200: both come into range.
    expect(placeCounters([{ hp: 230, prizes: 2 }, { hp: 230, prizes: 2 }, { hp: 70, prizes: 1 }], 6)).toEqual([3, 3, 0]);
    // A Knock Out now comes before any set-up, with no counter wasted on it.
    expect(placeCounters([{ hp: 210, prizes: 3 }, { hp: 40, prizes: 1 }], 6)).toEqual([2, 4]);
  });
});

describe("Excadrill's second turn", () => {
  it("puts the hand's Energy on the Drilbur line, not on Beldum", () => {
    const s = board({ deckA: DECKS.excadrill, a: ['me04-61'], b: ['me01-104'], benchA: [['sv05-113'], ['me05-46', 'me05-65'], ['sv10.5b-67']], hand: ['mee-16'] });
    const bot = heuristicAgent(1);
    for (let k = 0; k < 30 && s.pending && s.turn === 3 && !s.flags.energyAttached; k++) step(s, bot(s, s.pending));
    expect(s.p[0].bench[1].energy.length).toBeGreaterThan(0);
  });

  it("finds a card it can still play this turn with Team Rocket's Petrel, not a second Supporter", () => {
    const s = board({ deckA: DECKS.excadrill, a: ['me05-46'], b: ['me01-104'], hand: ['sv10-176'] });
    const bot = heuristicAgent(1);
    let found = '';
    for (let k = 0; k < 30 && s.pending && s.turn === 3 && !found; k++) {
      const picks = bot(s, s.pending);
      if (s.pending.kind === 'search' && s.flags.supporterPlayed) found = s.pending.options[picks[0]].label;
      step(s, picks);
    }
    expect(['Precious Trolley', 'Buddy-Buddy Poffin']).toContain(found);
  });
});

describe("Alakazam's Rare Candy", () => {
  const [ABRA, ALAKAZAM, CANDY, PAD, PSYCHIC] = ['me01-54', 'me01-56', 'me01-125', 'me03-81', 'mee-13'];
  // Turn 3 (its second), Abra Active with an Energy and two on the Bench; plays it out and returns the board and the labels.
  const turn = (hand: string[], energyA = [PSYCHIC]) => {
    const s = board({ deckA: DECKS.alakazam, a: [ABRA], energyA, b: ['me01-104'], benchA: [[ABRA], [ABRA]], hand });
    const bot = heuristicAgent(1), did: string[] = [];
    for (let k = 0; k < 60 && s.pending && s.turn === 3; k++) {
      const c = s.pending, picks = bot(s, c);
      if (c.player === 0) did.push(...picks.map(i => c.options[i].label));
      step(s, picks);
    }
    return { s, did };
  };

  it('keeps the Active Abra for Rare Candy, evolves a Benched one into Kadabra, and attacks with Alakazam', () => {
    const { s, did } = turn([ALAKAZAM, CANDY, 'me01-55']);
    expect(did.find(l => /^Evolve Abra/.test(l))).toMatch(/Bench/);
    expect(monName(s, s.p[0].active!)).toBe('Alakazam');
    expect(did.some(l => /Powerful Hand/.test(l))).toBe(true);
  });

  it('looks for the Alakazam a Rare Candy in the hand needs', () => {
    const { s, did } = turn([CANDY, PAD]);
    expect(did[did.indexOf('Play Poké Pad') + 1]).toBe('Alakazam');
    expect(monName(s, s.p[0].active!)).toBe('Alakazam');
  });

  it('evolves the Active into Kadabra when the turn finds no Rare Candy', () => {
    const { s } = turn([ALAKAZAM, 'me01-55', 'me01-55']);
    expect(monName(s, s.p[0].active!)).toBe('Kadabra');
  });
});
