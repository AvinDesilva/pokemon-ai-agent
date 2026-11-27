import { describe, it, expect } from 'vitest';
import { parseLog, detectUser } from '../parser';
import { replay } from '../game';
import { SAMPLE_LOG } from '../../sample/sampleLog';

describe('sample log', () => {
  const p = parseLog(SAMPLE_LOG);
  it('parses players and user', () => {
    expect(p.players.sort()).toEqual(['AshK', 'RivalM']);
    expect(detectUser(p).user).toBe('AshK');
    const unk = p.events.filter(e => e.kind === 'unknown').map(e => e.raw);
    expect(unk).toEqual([]);
  });
  it('replays to a sane final board', () => {
    const snaps = replay(p);
    const last = snaps[snaps.length - 1];
    expect(last.winner).toBe('RivalM');
    expect(last.sides.RivalM.prizesLeft).toBe(2);
    expect(last.sides.AshK.prizesLeft).toBe(5);
    expect(last.sides.AshK.prizeCardsSeen).toEqual(['Super Rod']);
    expect(last.sides.RivalM.active?.name).toBe('Charizard ex');
    expect(last.sides.RivalM.bench.map(b => b.name)).toContain('Pidgeot ex');
    console.log(JSON.stringify(last.sides.AshK, null, 1).slice(0, 1500));
  });
});
