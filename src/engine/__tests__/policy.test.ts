import { it, expect, vi } from 'vitest';
import { realLog, reviewOk } from './reviewed';
import { SAMPLE_LOG, SAMPLE_DECKLIST } from '../../sample/sampleLog';

// These tests review real games: up to ~9 s each on a fast machine and ~21 s on the Amplify
// build box (measured 2026-11-30), past Vitest's 5 s default. A test that needs longer still
// says so itself.
vi.setConfig({ testTimeout: 30_000 });

it('reviews the sample game with its deck list: both decks, every turn rated', () => {
  const a = reviewOk(SAMPLE_LOG, SAMPLE_DECKLIST);
  expect([a.user, a.opponent, a.winner]).toEqual(['AshK', 'RivalM', 'RivalM']);
  expect(a.userDeck).toMatch(/Gardevoir ex/);
  expect(a.oppDeck).toMatch(/Charizard ex/);
  expect(a.deck.length).toBeGreaterThan(10); // the deck list was read
  expect(a.parsed.events.filter(e => e.kind === 'unknown').map(e => e.raw)).toEqual([]);
  expect(a.reviews.map(r => r.turn)).toEqual([1, 2, 3, 4]);
  for (const r of a.reviews) {
    expect(r.label).not.toBe('Unrated');
    expect(r.plan.length).toBeGreaterThan(0);
  }
});

it('reviews the real log', () => {
  const a = reviewOk(realLog(1));
  expect(a.user).toBe('PlayerMe');
  expect(a.winner).toBe('PlayerOpp');
  const last = a.snaps[a.snaps.length - 1];
  expect(last.sides[a.opponent].prizesLeft).toBe(0);
  expect(last.sides[a.user].prizesLeft).toBe(2);
});

it('never calls a turn Best when it could not simulate what the user did', () => {
  for (const log of [SAMPLE_LOG, realLog(1)]) {
    const a = reviewOk(log);
    for (const r of a.reviews) {
      if (r.notes.some(n => /can't simulate|database/.test(n))) expect(r.label).not.toBe('Best');
      expect(r.label === 'Unrated').toBe(r.accuracy === null);
    }
  }
});

it('critiques the Kaleidowaltz game (realLog1)', () => {
  // Pins the engine's labels and lines on a real game on purpose: a regression anchor. An engine change that moves them
  // on purpose updates them here, saying why.
  const a = reviewOk(realLog(1));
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
  // From version 10 it also found Petrel for Energy Switch here. That card first shows on a later turn and this game has no
  // deck list, so since engine ENGINE_NEXT:own-cards-shown it isn't searched for: Mega Absol ex takes the Knock Out instead.
  expect(t2.plan.map(p => p.text).join(' > ')).not.toMatch(/Energy Switch/);
  expect(t2.plan.map(p => p.text).join(' > ')).toMatch(/Claw of Darkness for \d+ on Meowth ex, Knocking it Out/);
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
