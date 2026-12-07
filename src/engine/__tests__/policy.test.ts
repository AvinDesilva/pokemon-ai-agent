import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyze } from '../analyze';
import { SAMPLE_LOG, SAMPLE_DECKLIST } from '../../sample/sampleLog';

// These tests review real games: up to ~9 s each on a fast machine and ~21 s on the Amplify
// build box (measured 2026-11-30), past Vitest's 5 s default. A test that needs longer still
// says so itself.
vi.setConfig({ testTimeout: 30_000 });

function dump(name: string, log: string, deck = '') {
  const a = analyze(log, deck);
  if ('error' in a) throw new Error(a.error);
  console.log(`== ${name}: user=${a.user} (${a.userDeck}) vs ${a.opponent} (${a.oppDeck}) conf=${a.confidence} winner=${a.winner} acc=${a.accuracy}`);
  console.log('unknown:', a.parsed.events.filter(e => e.kind === 'unknown').map(e => e.raw));
  for (const t of a.reviews) {
    console.log(`T${t.turn}`, t.label, t.gap, `(you ${t.actualScore} / engine ${t.engineScore})`, '|', t.plan.map(x => x.text).join(' > '), '::', t.reason, '|', t.notes.join(' '));
    if (t.inferred.length) console.log('   inferred in hand:', t.inferred.join(', '));
  }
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

it('never calls a turn Best when it could not simulate what the user did', () => {
  for (const log of [SAMPLE_LOG, readFileSync(new URL('../../sample/realLog1.txt', import.meta.url), 'utf8')]) {
    const a = analyze(log, '');
    if ('error' in a) throw new Error(a.error);
    for (const r of a.reviews) {
      if (r.notes.some(n => /can't simulate|database/.test(n))) expect(r.label).not.toBe('Best');
      expect(r.label === 'Unrated').toBe(r.accuracy === null);
    }
  }
});

it('critiques the Kaleidowaltz game (realLog1)', () => {
  const a = analyze(readFileSync(new URL('../../sample/realLog1.txt', import.meta.url), 'utf8'), '');
  if ('error' in a) throw new Error(a.error);
  const [t1, , , t4] = a.reviews;
  // Kaleidowaltz is simulated now: the engine prefers powering up Mega Audino ex over loading a Grass-weak Mega Absol ex.
  expect(t1.notes.join(' ')).not.toMatch(/Kaleidowaltz/);
  expect(t1.engineBetter).toBe(true);
  expect(t1.plan.map(p => p.text).join(' > ')).toMatch(/Kaleidowaltz: .*Mega Audino ex/);
  expect(t1.reason).toMatch(/Mega Absol ex/);
  expect(t1.label).toBe('Mistake');
  // Look-ahead: the Darkness Energy should go to Audino so it can Knock Out Ogerpon next turn.
  const t2 = a.reviews[1];
  expect(t2.plan.map(p => p.text).join(' > ')).toMatch(/Attach Basic Darkness Energy to Mega Audino ex/);
  // Since version 10 it also finds Petrel for Energy Switch, so Mega Audino ex can Knock Out Meowth ex this turn.
  expect(t2.plan.map(p => p.text).join(' > ')).toMatch(/Team Rocket's Petrel: search your deck for Energy Switch > .*Ear Force for \d+ on Meowth ex, Knocking it Out/);
  // With them on 3 Prizes, leaving a Mega in the Active hands them the game; a 1-Prize Munkidori should take the hit.
  expect(t4.reason).toMatch(/win the game/);
  // (Its best line used to retreat Audino for Munkidori. Since engine 17 each Teal Dance's Energy stays on the Ogerpon
  // that used it, not piled on one, and the engine finds lines that give up less without the retreat.)
  expect(t4.engineBetter).toBe(true);
  // The hand kept after two mulligans is never listed, but Judge later reveals Boss's Orders was in it.
  expect(t4.inferred).toContain("Boss's Orders");
  expect(t4.resources).toContain("Boss's Orders");
  // Special Red Card came from a Prize card this turn's attack took, after the attack: it couldn't have been played.
  expect(t4.resources).not.toContain('Special Red Card');
  expect(t4.notes.join(' ')).not.toMatch(/Special Red Card/);
});
