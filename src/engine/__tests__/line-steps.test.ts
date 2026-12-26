import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import type { Snapshot, Mon, Side } from '../game';
import { applyStep, playLine, playOwnLine } from '../../components/lineSteps';
import { halfTurns, playedEvents, playedSteps, recapRows, stepText } from '../summary';
import { reviewOk, realLog } from './reviewed';
import type { LogEvent } from '../parser';

let uid = 1;
const mon = (name: string, extra: Partial<Mon> = {}): Mon => ({ uid: uid++, name, line: [name], energy: [], tools: [], damage: 0, enteredTurn: 0, ...extra });
const side = (name: string, active: Mon, bench: Mon[], hand: string[] = []): Side =>
  ({ name, active, bench, prizesLeft: 6, handKnown: hand, handUnknown: 0, deck: 30, discard: [], seen: {}, prizeCardsSeen: [], supporterPlayed: false, energyAttached: false });
const board = (): Snapshot => ({
  eventIdx: 0, turn: 3, seq: 5, turnPlayer: 'me',
  sides: {
    me: side('me', mon('Charmander'), [mon('Pidgey'), mon('Charmeleon')], ['Fire Energy', 'Rare Candy', 'Charizard ex', "Boss's Orders"]),
    op: side('op', mon('Squirtle', { damage: 0 }), [mon('Pidgeot ex')]),
  },
});

describe('playing a suggested line step by step', () => {
  it('attaches Energy from the hand to the named Pokémon', () => {
    const b = board();
    const r = applyStep(b, 'Attach Fire Energy to Charmander', 'me', 'op', {});
    expect(r.fx).toMatchObject({ kind: 'attach', to: b.sides.me.active!.uid, card: 'Fire Energy' });
    expect(r.board.sides.me.active!.energy).toEqual(['Fire Energy']);
    expect(r.board.sides.me.handKnown).not.toContain('Fire Energy');
    expect(b.sides.me.active!.energy).toEqual([]); // the board it started from is untouched
  });

  it('marks an attack from the attacker to its target, with its damage and a Knock Out', () => {
    const b = board();
    const r = applyStep(b, 'Charmander uses Ember for 60 on Squirtle, Knocking it Out', 'me', 'op', { attacker: 'Charmander', target: 'Squirtle' });
    expect(r.fx).toMatchObject({ kind: 'attack', from: b.sides.me.active!.uid, to: b.sides.op.active!.uid, damage: 60, ko: true });
    expect(r.board.sides.op.active!.damage).toBe(60);
  });

  it('plays a whole line: Rare Candy, gust, then attack the Pokémon brought up', () => {
    const b = board();
    const steps = playLine(b, [
      { text: 'Rare Candy Charmander into Charizard ex' },
      { text: "Boss's Orders on Pidgeot ex" },
      { text: 'Attach Fire Energy to Charizard ex' },
      { text: 'Charizard ex uses Burning Darkness for 180 on Pidgeot ex' },
    ], 'me', 'op', { attacker: 'Charizard ex', target: 'Pidgeot ex', gust: 'Pidgeot ex' });
    expect(steps.map(s => s.fx?.kind)).toEqual(['evolve', 'gust', 'attach', 'attack']);
    const end = steps[3].board;
    expect(end.sides.me.active!.name).toBe('Charizard ex');
    expect(end.sides.me.active!.energy).toEqual(['Fire Energy']);
    expect(end.sides.op.active!.name).toBe('Pidgeot ex');
    expect(end.sides.op.active!.damage).toBe(180);
    expect(end.sides.op.bench.map(m => m.name)).toEqual(['Squirtle']);
    expect(steps[3].fx!.to).toBe(end.sides.op.active!.uid);
  });

  it('benches, retreats, moves Energy and reads trainer cards', () => {
    let b = board();
    b.sides.me.active!.energy = ['Fire Energy'];
    const bench = applyStep(b, 'Bench Charmander', 'me', 'op', {});
    expect(bench.fx?.kind).toBe('bench');
    expect(bench.board.sides.me.bench.at(-1)!.name).toBe('Charmander');
    const move = applyStep(b, 'Energy Switch: move Fire Energy from Charmander to Pidgey', 'me', 'op', {});
    expect(move.fx?.kind).toBe('move');
    expect(move.board.sides.me.bench[0].energy).toEqual(['Fire Energy']);
    b = applyStep(b, 'Retreat Charmander for Pidgey', 'me', 'op', {}).board;
    expect(b.sides.me.active!.name).toBe('Pidgey');
    expect(applyStep(b, 'Ultra Ball: search your deck for Charizard ex', 'me', 'op', {}).fx).toMatchObject({ kind: 'card', card: 'Ultra Ball' });
    expect(applyStep(b, 'Pass', 'me', 'op', {}).fx?.kind).toBe('pass');
  });

  it('plays a step it cannot read with no marker', () => {
    expect(applyStep(board(), 'Something new the engine says', 'me', 'op', {}).fx).toBeNull();
  });
});

describe('steps the review found misread', () => {
  it('attaches every Energy a card or an Ability names', () => {
    const b = board();
    const elesa = applyStep(b, 'Elesa: Fire Energy to Charmander, Fire Energy to Pidgey', 'me', 'op', {});
    expect(elesa.fx).toMatchObject({ kind: 'attach', to: b.sides.me.active!.uid });
    expect(elesa.board.sides.me.active!.energy).toEqual(['Fire Energy']);
    expect(elesa.board.sides.me.bench[0].energy).toEqual(['Fire Energy']);
    const crispin = applyStep(b, 'Crispin: attach Fire Energy to Pidgey, Water Energy to your hand', 'me', 'op', {});
    expect(crispin.board.sides.me.bench[0].energy).toEqual(['Fire Energy']);
    const ab = applyStep(b, 'Charmeleon: Burn Up (Fire Energy to Charmander, Fire Energy to Pidgey)', 'me', 'op', {});
    expect(ab.fx).toMatchObject({ kind: 'attach', label: 'Ability' });
    expect(ab.board.sides.me.bench[0].energy).toEqual(['Fire Energy']);
    const each = applyStep(b, 'Charmeleon: Rain (1 Fire Energy to each Benched Pokémon)', 'me', 'op', {});
    expect(each.board.sides.me.bench.map(m => m.energy.length)).toEqual([1, 1]);
  });

  it('reads Psychic Embrace ×N: N Energy and its damage counters', () => {
    const r = applyStep(board(), 'Charmeleon: Psychic Embrace ×3 (Psychic Energy to Charmander, 6 damage counters)', 'me', 'op', {});
    expect(r.board.sides.me.active!.energy).toHaveLength(3);
    expect(r.board.sides.me.active!.damage).toBe(60);
  });

  it('an attack by a Pokémon it cannot find is still an attack, never a gust', () => {
    const b = board();
    const r = applyStep(b, 'Ghost uses Atk for 60 on Pidgeot ex', 'me', 'op', {});
    expect(r.fx).toMatchObject({ kind: 'attack', from: b.sides.me.active!.uid, to: b.sides.op.bench[0].uid, damage: 60 });
    expect(r.board.sides.op.active!.name).toBe('Squirtle');
    expect(r.board.sides.me.handKnown).toEqual(b.sides.me.handKnown);
  });

  it('Tuck Tail and Teleport take the Active out of play', () => {
    const b = board();
    b.sides.me.active!.energy = ['Fire Energy'];
    const tuck = applyStep(b, 'Charmander goes back to your hand with 1 attached card; Pidgey moves up', 'me', 'op', {});
    expect(tuck.board.sides.me.active!.name).toBe('Pidgey');
    expect(tuck.board.sides.me.bench.map(m => m.name)).toEqual(['Charmeleon']);
    expect(tuck.board.sides.me.handKnown).toEqual([...b.sides.me.handKnown, 'Charmander', 'Fire Energy']);
    const tele = applyStep(b, 'Charmander: Teleport (it goes into your deck); Charmeleon moves up', 'me', 'op', {});
    expect(tele.board.sides.me.active!.name).toBe('Charmeleon');
    expect(tele.board.sides.me.bench.map(m => m.name)).toEqual(['Pidgey']);
  });

  it('evolving clears a Special Condition, and Wally returns the Energy', () => {
    const b = board();
    b.sides.me.active!.status = 'Confused';
    expect(applyStep(b, 'Evolve Charmander into Charmeleon', 'me', 'op', {}).board.sides.me.active!.status).toBeUndefined();
    b.sides.me.active!.energy = ['Fire Energy']; b.sides.me.active!.damage = 50;
    const w = applyStep(b, 'Wally: heal all damage from Charmander; its Energy goes to your hand', 'me', 'op', {});
    expect(w.board.sides.me.active!).toMatchObject({ damage: 0, energy: [] });
    expect(w.board.sides.me.handKnown).toContain('Fire Energy');
  });
});

describe('the hand, deck and discard follow the line', () => {
  const ogerponBoard = (): Snapshot => ({
    eventIdx: 0, turn: 3, seq: 5, turnPlayer: 'me',
    sides: {
      me: { ...side('me', mon('Teal Mask Ogerpon ex'), [mon('Meganium')], ['Teal Mask Ogerpon ex', 'Basic Grass Energy', 'Basic Grass Energy', 'Basic Grass Energy', "Boss's Orders", 'Ultra Ball']), deck: 30, discard: [] },
      op: side('op', mon('Mega Darkrai ex'), [mon('Latias ex')]),
    },
  });

  it('two Teal Dance steps land on two different Ogerpon, from the hand, and each draws a card', () => {
    const b = ogerponBoard();
    const steps = playLine(b, [
      { text: 'Bench Teal Mask Ogerpon ex' },
      { text: 'Attach Basic Grass Energy to Meganium' },
      { text: 'Teal Mask Ogerpon ex: Teal Dance (Basic Grass Energy to Teal Mask Ogerpon ex)' },
      { text: 'Teal Mask Ogerpon ex: Teal Dance (Basic Grass Energy to Teal Mask Ogerpon ex)' },
    ], 'me', 'op', {});
    const end = steps[3].board.sides.me;
    const benched = end.bench.find(m => m.name === 'Teal Mask Ogerpon ex')!;
    expect(end.active!.energy).toEqual(['Basic Grass Energy']);
    expect(benched.energy).toEqual(['Basic Grass Energy']);
    expect(steps[2].fx).toMatchObject({ kind: 'attach', to: end.active!.uid, label: 'Ability' });
    expect(steps[2].fx!.from).toBeUndefined();
    expect(steps[3].fx).toMatchObject({ kind: 'attach', to: benched.uid });
    // Ogerpon and 3 Energy left the hand; 2 cards were drawn.
    expect(end.handKnown).toEqual(["Boss's Orders", 'Ultra Ball']);
    expect(end.handUnknown).toBe(2);
    expect(end.deck).toBe(28);
  });

  it('Items and Supporters go to the discard pile; searched cards come into the hand', () => {
    const b = ogerponBoard();
    const ball = applyStep(b, 'Ultra Ball: search your deck for Mega Meganium ex', 'me', 'op', {}).board.sides.me;
    expect(ball.discard).toEqual(['Ultra Ball']);
    expect(ball.handKnown).toContain('Mega Meganium ex');
    expect(ball.handKnown).not.toContain('Ultra Ball');
    expect(ball.deck).toBe(29);
    const boss = applyStep(b, "Boss's Orders on Latias ex", 'me', 'op', { gust: 'Latias ex' }).board.sides.me;
    expect(boss.discard).toEqual(["Boss's Orders"]);
  });

  it('a paid Retreat Cost goes to the discard pile', () => {
    const b = ogerponBoard();
    b.sides.me.active!.energy = ['Basic Grass Energy', 'Basic Grass Energy'];
    const r = applyStep(b, 'Retreat Teal Mask Ogerpon ex for Meganium', 'me', 'op', {}).board.sides.me;
    expect(r.bench[0].energy).toEqual(['Basic Grass Energy']);
    expect(r.discard).toEqual(['Basic Grass Energy']);
  });
});

describe('second review: counts and copies', () => {
  const base = (hand: string[], unknown = 0): Snapshot => {
    const b = board();
    b.sides.me.handKnown = hand; b.sides.me.handUnknown = unknown; b.sides.me.discard = [];
    return b;
  };

  it('Infernal Reign takes its Energy from the deck, not the hand', () => {
    const b = base(['Basic Fire Energy']);
    b.sides.me.active!.name = 'Charizard ex';
    const r = applyStep(b, 'Charizard ex: Infernal Reign (3 Basic Fire Energy to Charizard ex)', 'me', 'op', {}).board.sides.me;
    expect(r.active!.energy).toHaveLength(3);
    expect(r.handKnown).toEqual(['Basic Fire Energy']);
    expect(r.deck).toBe(27);
  });

  it('a name that is not a Trainer never goes to the discard pile', () => {
    const r = applyStep(base([]), "Pidgeot ex's Quick Search on Pidgeot ex", 'me', 'op', { gust: 'Pidgeot ex' }).board.sides.me;
    expect(r.discard).toEqual([]);
  });

  it('discarding the hand counts its hidden cards; shuffling it in returns them to the deck', () => {
    const research = applyStep(base(["Professor's Research", 'Rare Candy'], 4), "Professor's Research: draw 7 cards", 'me', 'op', {}).board.sides.me;
    expect(research.discard).toHaveLength(6);
    expect(research.handKnown.length + research.handUnknown).toBe(7);
    expect(research.deck).toBe(23);
    const youngster = applyStep(base(['Youngster', 'Rare Candy'], 3), 'Youngster: draw 5 cards', 'me', 'op', {}).board.sides.me;
    expect(youngster.handKnown.length + youngster.handUnknown).toBe(5);
    expect(youngster.discard).toEqual(['Youngster']);
    expect(youngster.deck).toBe(29); // 30 + 4 shuffled in - 5 drawn
  });
});

describe("playing the player's own line from the log", () => {
  it("shows the log's boards step by step, each marker on a Pokémon that is on the board shown", () => {
    const a = reviewOk(realLog(2));
    const mons = (s: Snapshot) => Object.values(s.sides).flatMap(x => [...(x.active ? [x.active] : []), ...x.bench]);
    let attacks = 0, marked = 0, total = 0;
    for (const t of halfTurns(a).filter(x => x.mine)) {
      const steps = playedEvents(a, t);
      // Every step of the summary row is one of these, repeats folded.
      expect(new Set(steps.map(s => s.text)).size).toBe(playedSteps(a, t).length);
      const line = playOwnLine(a.snaps, a.parsed.events, steps, a.user, a.opponent, t.end);
      expect(line.map(s => s.text)).toEqual(steps.map(stepText));
      for (const [i, s] of line.entries()) {
        total++;
        expect(s.fx, s.text).not.toBeNull();
        if (s.fx?.to === undefined) expect(s.fx?.kind, s.text).toBe('card');
        // The board is the log's own, after the step and before the next one.
        expect(s.board).toBe(a.snaps[s.at!]);
        expect(s.at!).toBeGreaterThan(steps[i].idx);
        expect(s.at!).toBeLessThanOrEqual(i + 1 < steps.length ? steps[i + 1].idx : t.end + 1);
        if (s.fx?.to !== undefined) { marked++; expect(mons(s.board).map(m => m.uid)).toContain(s.fx.to); }
        if (s.fx?.kind === 'attack') {
          attacks++;
          expect(s.fx.from).toBe(s.board.sides[a.user].active?.uid);
          expect(s.fx.damage).toBe(a.parsed.events[steps[i].idx].damage || undefined);
        }
      }
    }
    expect(attacks).toBeGreaterThan(0);
    // Every step has a marker: a card played shows its name, the rest mark a Pokémon.
    expect(marked).toBeGreaterThan(total / 3);
  });

  it('marks a Knock Out only on the other side, and finds it past what the attack itself attached', () => {
    const snaps = Array.from({ length: 6 }, () => board());
    const ev = (idx: number, x: Partial<LogEvent>): LogEvent => ({ idx, line: idx + 1, raw: '', sub: false, kind: 'info', turn: 3, seq: 5, ...x });
    const events = [
      ev(0, { kind: 'turn', player: 'me' }),
      ev(1, { kind: 'attack', player: 'me', card: 'Charmander', attack: 'Ember', targetOwner: 'op', target: 'Squirtle', damage: 60 }),
      ev(2, { kind: 'attach', player: 'me', sub: true, card: 'Fire Energy', target: 'Pidgey', spot: 'bench' }),
      ev(3, { kind: 'ko', owner: 'op', card: 'Squirtle' }),
    ];
    const steps = [{ text: 'Charmander uses Ember', idx: 1 }, { text: 'Attach Fire Energy to Pidgey', idx: 2 }];
    expect(playOwnLine(snaps, events, steps, 'me', 'op', 3)[0].fx).toMatchObject({ kind: 'attack', ko: true });
    // Boards only move forward: the attack shows the board before its own attach, not the Knock Out after it.
    expect(playOwnLine(snaps, events, steps, 'me', 'op', 3).map(s => s.at)).toEqual([2, 4]);
    // Another of theirs Knocked Out (a spread attack's Bench hit) isn't the target's.
    const spread = [...events.slice(0, 3), ev(3, { kind: 'ko', owner: 'op', card: 'Pidgeot ex' })];
    expect(playOwnLine(snaps, spread, steps, 'me', 'op', 3)[0].fx).toMatchObject({ kind: 'attack', ko: false });
    // Recoil Knocking Out your own attacker isn't the attack's Knock Out.
    const recoil = [events[0], events[1], ev(2, { kind: 'ko', owner: 'me', card: 'Charmander' })];
    expect(playOwnLine(snaps, recoil, steps.slice(0, 1), 'me', 'op', 2)[0].fx).toMatchObject({ kind: 'attack', ko: false });
  });

  it("marks a Tool put on the opponent's Pokémon on their Pokémon", () => {
    const before = board(), after = structuredClone(before);
    after.sides.op.bench[0].tools.push('Rocky Tool');
    const events: LogEvent[] = [
      { idx: 0, line: 1, raw: '', sub: false, kind: 'turn', turn: 3, seq: 5 },
      { idx: 1, line: 2, raw: '', sub: false, kind: 'attach', player: 'me', card: 'Rocky Tool', targetOwner: 'op', target: 'Pidgeot ex', spot: 'bench', turn: 3, seq: 5 },
    ];
    const [step] = playOwnLine([before, before, after], events, [{ text: 'Attach Rocky Tool to Pidgeot ex', idx: 1 }], 'me', 'op', 1);
    expect(step.fx).toMatchObject({ kind: 'tool', to: after.sides.op.bench[0].uid });
  });

  it("marks a second copy's once-per-turn Ability on that copy", () => {
    const first = mon('Teal Mask Ogerpon ex'), second = mon('Teal Mask Ogerpon ex');
    const at = (used: number[]): Snapshot => {
      const b = board();
      b.sides.me.active = { ...first, abilityUsed: used.includes(first.uid) ? 5 : undefined };
      b.sides.me.bench = [{ ...second, abilityUsed: used.includes(second.uid) ? 5 : undefined }];
      return b;
    };
    const snaps = [at([]), at([]), at([first.uid]), at([first.uid, second.uid])];
    const use = (idx: number): LogEvent => ({ idx, line: idx + 1, raw: '', sub: false, kind: 'ability', player: 'me', card: 'Teal Mask Ogerpon ex', attack: 'Teal Dance', turn: 3, seq: 5 });
    const events: LogEvent[] = [{ idx: 0, line: 1, raw: '', sub: false, kind: 'turn', turn: 3, seq: 5 }, use(1), use(2)];
    const line = playOwnLine(snaps, events, [{ text: 'a', idx: 1 }, { text: 'b', idx: 2 }], 'me', 'op', 2);
    expect(line.map(s => s.fx?.to)).toEqual([first.uid, second.uid]);
  });
});

it('recaps a turn by the sort of play, with repeats counted and every play in it', () => {
  const a = reviewOk(readFileSync(new URL('../../sample/realLogOgerpon.txt', import.meta.url), 'utf8'));
  const t = halfTurns(a).find(x => x.mine && x.turn === 5)!;
  expect(recapRows(playedEvents(a, t))).toEqual([
    { kind: 'Played', items: ['Bug Catching Set', 'Scoop Up Cyclone', "Boss's Orders"] },
    { kind: 'Benched', items: ['Teal Mask Ogerpon ex'] },
    { kind: 'Evolved', items: ['Ivysaur', 'Mega Venusaur ex'] },
    { kind: 'Attached', items: ['Grass to Teal Mask Ogerpon ex ×10'] },
    { kind: 'Abilities', items: ['Teal Dance ×5', 'Solar Transfer ×2'] },
    { kind: 'Attacked', items: ['Myriad Leaf Shower for 360'] },
  ]);
  expect(recapRows([])).toEqual([]);
});
