import { it, expect } from 'vitest';
import { analyze } from '../analyze';
import { parseLog, firstPlayer } from '../parser';
import { logHealth, deckReadiness, analyzeSaved, forgetSaved, TRUST_MAX_UNRATED, type LogHealth } from '../health';
import { SAMPLE_LOG } from '../../sample/sampleLog';

const run = (log: string) => {
  const a = analyze(log, '', false);
  if ('error' in a) throw new Error(a.error);
  return a;
};

it('finds who took the first turn', () => {
  expect(firstPlayer(parseLog(SAMPLE_LOG))).toBe('RivalM');
  expect(run(SAMPLE_LOG).firstPlayer).toBe('RivalM');
  // Without turn headers, the setup line decides.
  expect(firstPlayer(parseLog('A won the coin toss.\nA decided to go second.\nA drew 7 cards for the opening hand.\nB drew 7 cards for the opening hand.'))).toBe('B');
});

it('reports a clean log as clean', () => {
  const h = logHealth(run(SAMPLE_LOG));
  expect(h.unread).toEqual([]);
  expect(h.unknownCards).toEqual([]);
  expect(h.turns).toBeGreaterThan(0);
});

it('lists unread lines, cards missing from the card data, and why turns are Unrated', () => {
  // The user's Arven becomes a card the data doesn't have, and a line no rule reads follows it.
  const log = SAMPLE_LOG.replace('AshK played Arven.', 'AshK played (zz9_1) Made Up Ball.\nAshK did something new.');
  const h = logHealth(run(log));
  expect(h.unread.map(u => u.raw)).toContain('AshK did something new.');
  expect(h.unknownCards).toEqual([{ name: 'Made Up Ball', logId: 'zz9_1' }]);
  // Turn 1 used the unknown card and the engine found nothing better, so it's Unrated, with the card as the reason.
  expect(h.unrated).toEqual([{ turn: 1, seq: 2, reasons: ["Made Up Ball isn't in the card database, so the engine doesn't know what it does."] }]);
});

it('trusts a deck only when few of its turns are Unrated', () => {
  const h = (turns: number, unrated: number): LogHealth => ({
    unread: [], unknownCards: [], unmatchedIds: [], mixedIds: [], fixes: [], turns, unrated: Array.from({ length: unrated }, (_, i) => ({ turn: i + 1, seq: i, reasons: [] })),
  });
  const r = deckReadiness([
    { deck: 'A', health: h(10, 1) }, { deck: 'A', health: h(10, 2) },
    { deck: 'B', health: h(10, 5) },
  ]);
  expect(r.map(d => [d.deck, d.games, d.turns, d.unrated, d.trusted])).toEqual([['A', 2, 20, 3, true], ['B', 1, 10, 5, false]]);
  expect(r[0].share).toBeLessThanOrEqual(TRUST_MAX_UNRATED);
});

it("shows the set id each game's own log printed for an unknown card", () => {
  const withId = (id: string) => SAMPLE_LOG.replace('AshK played Arven.', `AshK played (${id}) Made Up Ball.`);
  const a = run(withId('zz9_1'));
  run(withId('zz9_2')); // parsed later: must not change what the first game reports
  expect(logHealth(a).unknownCards).toEqual([{ name: 'Made Up Ball', logId: 'zz9_1' }]);
});

it("doesn't list places as missing cards", () => {
  const log = SAMPLE_LOG.replace('AshK played Arven.', "AshK played Arven.\n- Ultra Ball was discarded from AshK's hand.");
  expect(logHealth(run(log)).unknownCards).toEqual([]);
});

it('drops cached analyses of games that left the library', () => {
  const g = { id: 'x1', log: SAMPLE_LOG, deck: '', swap: false };
  const a = analyzeSaved(g);
  expect(analyzeSaved(g)).toBe(a);
  forgetSaved(['other']);
  expect(analyzeSaved(g)).not.toBe(a);
});

it('lists set ids the card data does not recognise, even when the name still finds the card', () => {
  // Arven is in the card data by name; me55 is no known code, and no unreached set has an Arven #99.
  const log = SAMPLE_LOG.replace('AshK played Arven.', 'AshK played (me55_99) Arven.').replace('AshK played Nest Ball.', 'AshK played (sv1_181) Nest Ball.');
  const h = logHealth(run(log));
  expect(h.unknownCards).toEqual([]);
  expect(h.unmatchedIds).toEqual([{ name: 'Arven', logId: 'me55_99' }]);
});

it('flags a card printed with more than one set id', () => {
  const log = SAMPLE_LOG.replace('AshK played Ralts to the Bench.', 'AshK played (sv1_154) Lechonk to the Bench.')
    .replace('RivalM played Charmander to the Bench.', 'RivalM played (SV9_139) Lechonk to the Bench.');
  const h = logHealth(run(log));
  expect(h.mixedIds).toEqual([{ name: 'Lechonk', logIds: ['sv1_154', 'sv9_139'] }]);
});

it('turns a game that breaks the engine into an error for that game', () => {
  const g = { id: 'boom', log: null as unknown as string, deck: '', swap: false };
  const a = analyzeSaved(g);
  expect(a).toHaveProperty('error');
  expect((a as { error: string }).error).toMatch(/review failed/);
});

it('says when an unknown set code was matched by card number', () => {
  const log = SAMPLE_LOG.replace('AshK played Ralts to the Bench.', 'AshK played (xx5-5_131) Lapras to the Bench.');
  expect(logHealth(run(log)).unmatchedIds).toEqual([{ name: 'Lapras', logId: 'xx5-5_131', matched: '30th-131' }]);
});
