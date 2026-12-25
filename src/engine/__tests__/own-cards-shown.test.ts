// Without a saved deck list, the player's cards are the ones shown by the end of the turn: a turn's rating doesn't change
// with what they draw or play later. The cut test: a log that stops right after the turn rates it the same.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { realLog, reviewOk } from './reviewed';

/** The log up to and including the turn header after the one `turn` of the user's starts at. */
function cutAfter(log: string, turn: number): string {
  const a = reviewOk(log);
  const start = a.reviews.find(r => r.turn === turn)!.startEvent;
  const next = a.parsed.events.filter(e => e.kind === 'turn').findIndex(e => e.idx > start);
  const lines = log.split('\n');
  const headers = lines.flatMap((l, i) => (/(?:'|&#39;)s Turn\s*$/.test(l) ? [i] : []));
  return lines.slice(0, headers[next] + 1).join('\n') + '\n';
}

const rating = (log: string, turn: number) => {
  const r = reviewOk(log).reviews.find(x => x.turn === turn)!;
  return { label: r.label, gap: Math.round(r.gap), plan: r.plan.map(p => p.text), terms: r.actualTerms };
};

it("a line can't search for a card that first shows later (realLog1 turn 3: Energy Switch)", () => {
  const log = realLog(1);
  const full = rating(log, 3);
  expect(full.plan.join(' > ')).not.toMatch(/Energy Switch/);
  expect({ label: full.label, gap: full.gap }).toEqual((({ label, gap }) => ({ label, gap }))(rating(cutAfter(log, 3), 3)));
}, 30_000);

it("next turn's odds count only the cards shown so far", () => {
  const log = readFileSync(new URL('../../sample/realLogOgerpon.txt', import.meta.url), 'utf8');
  expect(rating(cutAfter(log, 1), 1)).toEqual(rating(log, 1));
}, 30_000);
