import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyze } from '../analyze';
import { SAMPLE_LOG, SAMPLE_DECKLIST } from '../../sample/sampleLog';

function dump(name: string, log: string, deck = '') {
  const a = analyze(log, deck);
  if ('error' in a) throw new Error(a.error);
  console.log(`== ${name}: user=${a.user} (${a.userDeck}) vs ${a.opponent} (${a.oppDeck}) conf=${a.confidence} winner=${a.winner} acc=${a.accuracy}`);
  console.log('unknown:', a.parsed.events.filter(e => e.kind === 'unknown').map(e => e.raw));
  for (const t of a.reviews) console.log(`T${t.turn}`, t.label, t.gap, '|', t.plan.map(x => x.text).join(' > '), '::', t.reason, '|', t.notes.join(' '));
  return a;
}

it('reviews the sample game', () => {
  const a = dump('sample', SAMPLE_LOG, SAMPLE_DECKLIST);
  expect(a.reviews.length).toBe(4);
});

it('reviews the real log', () => {
  const a = dump('real', readFileSync(new URL('../../sample/realLog1.txt', import.meta.url), 'utf8'));
  expect(a.user).toBe('PlayerMe');
  expect(a.winner).toBe('PlayerOpp');
  const last = a.snaps[a.snaps.length - 1];
  for (const n of [a.user, a.opponent]) {
    const s = last.sides[n];
    console.log(n, 'prizes', s.prizesLeft, 'deck', s.deck, 'hand', s.handKnown, '+', s.handUnknown, 'active', s.active?.name, s.active?.energy.length, 'bench', s.bench.map(b => `${b.name}(${b.energy.length}e,${b.damage})`).join(', '));
    console.log(' seen', JSON.stringify(s.seen));
  }
  expect(last.sides[a.opponent].prizesLeft).toBe(0);
  expect(last.sides[a.user].prizesLeft).toBe(2);
});
