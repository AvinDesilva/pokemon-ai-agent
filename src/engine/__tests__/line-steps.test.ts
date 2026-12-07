import { describe, it, expect } from 'vitest';
import type { Snapshot, Mon, Side } from '../game';
import { applyStep, playLine } from '../../components/lineSteps';

let uid = 1;
const mon = (name: string, extra: Partial<Mon> = {}): Mon => ({ uid: uid++, name, line: [name], energy: [], tools: [], damage: 0, enteredTurn: 0, ...extra });
const side = (name: string, active: Mon, bench: Mon[], hand: string[] = []): Side =>
  ({ name, active, bench, prizesLeft: 6, handKnown: hand, handUnknown: 0, deck: 30, discard: [] } as Side);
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
