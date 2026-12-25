import { it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { GameScreen } from '../../components/Game';
import { GameResults } from '../../components/GameResults';
import { analyze } from '../analyze';
import { callRecord, gameCallXp } from '../agreement';
import type { HumanLabel, LabelRecord } from '../../library';
import type { Label, TurnReview } from '../policy';
import { SAMPLE_LOG } from '../../sample/sampleLog';

const noop = () => {};
const clean = (h: string) => h.replace(/<!-- -->/g, '');
const read = analyze(SAMPLE_LOG, '');
if ('error' in read) throw new Error(read.error);
const a = read;
const label = (r: TurnReview, human: HumanLabel, engine: Label = r.label, call?: HumanLabel): LabelRecord => ({
  gameId: 'g', seq: r.seq, turn: r.turn, labeler: 'me', label: human, confidence: 2, at: new Date(Date.UTC(2026, 11, 1, 0, r.seq)).toISOString(),
  engine: { label: engine, gap: 0, version: 36, ...(call ? { call } : {}) },
});
const bySeq = (ls: LabelRecord[]) => new Map(ls.map(l => [l.seq, l]));
const results = (ls: LabelRecord[]) => clean(renderToString(<GameResults a={a} labels={bySeq(ls)} xp={callRecord(ls).xp} gained={gameCallXp(ls, 'g')} onOpen={noop} />));
const gaps = (html: string) => [...html.matchAll(/class="results-gap[^"]*">([^<]*)</g)].map(m => m[1]);

it('compares each turn the player rated with the engine, and lists the rest without counting them', () => {
  const [r1, r2, r3] = a.reviews;
  expect(a.reviews.length).toBeGreaterThanOrEqual(3);
  const html = results([label(r1, 'Best', 'Best'), label(r2, 'Good', 'Best'), label(r3, 'Unsure', 'Best')]);
  expect(html).toContain('You matched the engine on <b>1 of 2</b> turns.');
  expect(gaps(html)).toEqual(['Match', '1 step off', 'You were unsure', ...a.reviews.slice(3).map(() => 'Skipped')]);
  expect(html).toContain(`<b>${a.reviews.length - 2}</b><span>not counted</span>`);
  expect(html).toContain('<b>+50 EXP</b> from this game');
  // Where to go next: a new game, the saved games, and the player's stats.
  for (const path of ['/home', '/battlelogs', '/battlelogs/stats']) expect(html).toContain(`href="${path}"`);
});

it('counts the rating given before the engine\'s answer, not one changed after it', () => {
  const html = results([label(a.reviews[0], 'Best', 'Best', 'Mistake')]);
  expect(html).toContain('<b>0 of 1</b> turn.');
  expect(gaps(html)[0]).toBe('3 steps off');
  expect(html).toContain('No EXP from this game');
});

it('has nothing to count when no rating can be compared', () => {
  const html = results([label(a.reviews[0], 'Unsure', 'Best'), label(a.reviews[1], 'Best', 'Unrated')]);
  expect(html).not.toContain('You matched the engine');
  expect(gaps(html).slice(0, 2)).toEqual(['You were unsure', 'Not rated']);
});

it('opens the results from the talk once every turn is rated or skipped, on the player\'s own games only', () => {
  const last = a.reviews.at(-1)!;
  const all = a.reviews.map(r => label(r, 'Best', 'Best'));
  const screen = (ls: LabelRecord[], own = true, peeked: number[] = []) => clean(renderToString(
    <GameScreen a={a} deck="" initial={{ page: 'turn', seq: last.seq }} footer={() => null} onDismiss={noop} labelMode labels={bySeq(ls)}
      record={own ? callRecord(ls) : undefined} canReveal peeked={new Set(peeked)} onSaveLabel={noop} />,
  ));
  const ask = 'How did I do this game?';
  expect(screen(all)).toContain(ask);
  expect(screen(all)).toContain('Results &amp; replay');
  // One turn still to rate: not yet, unless it was skipped.
  expect(screen(all.slice(1))).not.toContain(ask);
  expect(screen(all.slice(1))).not.toContain('Results &amp; replay');
  expect(screen(all.slice(1), true, [a.reviews[0].seq])).toContain(ask);
  // Every turn skipped: nothing of the player's to compare. A gold game has no track record behind it.
  expect(screen([], true, a.reviews.map(r => r.seq))).not.toContain(ask);
  expect(screen(all, false)).not.toContain(ask);
});

it('lists a turn rated after the engine\'s answer without counting it, and has no results when that is all there is', () => {
  const late = a.reviews.map(r => { const l = label(r, 'Best', 'Best'); return { ...l, engine: { ...l.engine, shown: true as const } }; });
  const html = results([label(a.reviews[0], 'Best', 'Best'), late[1]]);
  expect(html).toContain('<b>1 of 1</b> turn.');
  expect(gaps(html)[1]).toBe('Rated after');
  const screen = clean(renderToString(
    <GameScreen a={a} deck="" initial={{ page: 'turn', seq: late[0].seq }} footer={() => null} onDismiss={noop} labelMode labels={bySeq(late)}
      record={callRecord(late)} canReveal peeked={new Set(late.map(l => l.seq))} onSaveLabel={noop} />,
  ));
  expect(screen).not.toContain('Results &amp; replay');
  expect(screen).toContain('You rated it after hearing my answer.');
});
