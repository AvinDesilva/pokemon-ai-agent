import { it, expect } from 'vitest';
import { talkReplies, type Row, type TalkCtx } from '../../components/talkScenes';

const yours: Row = { key: 'you', name: 'Miracle Force', rest: '', accuracy: 70, label: 'Inaccuracy', yours: true, plan: [{ text: 'Attach' }] };
const best: Row = { key: 'e0', name: 'Psychic Embrace', rest: '', accuracy: 100, label: 'Best', plan: [{ text: 'Attach' }] };
const other: Row = { key: 'e1', name: 'Bench Gardevoir', rest: '', accuracy: 80, label: 'Good' };
const ctx: TalkCtx = { rows: [best, other, yours], hasLabel: false, labelMode: false, final: false, atTurnEnd: true, canSkip: false, editing: false };
const ids = (c: Partial<TalkCtx>, s: Parameters<typeof talkReplies>[0] = { k: 'root' }) => talkReplies(s, { ...ctx, ...c }).map(r => r.id);

it('opens on the engine\'s best line, your own line, the other lines and why', () => {
  expect(ids({})).toEqual(['line:e0', 'line:you', 'lines', 'why']);
  // With no other line to show, Rotom doesn't offer one.
  expect(ids({ rows: [yours] })).toEqual(['line:you', 'why']);
  // Every line can be picked from the list, best first as the page sorted them.
  expect(ids({}, { k: 'lines' })).toEqual(['line:e0', 'line:e1', 'line:you', 'root']);
  // A line with steps plays again; your own isn't asked why it's better.
  expect(ids({}, { k: 'line', key: 'e0' })).toEqual(['replay', 'lines', 'why', 'root']);
  expect(ids({}, { k: 'line', key: 'you' })).toEqual(['replay', 'lines', 'root']);
  expect(ids({}, { k: 'line', key: 'e1' })).toEqual(['lines', 'why', 'root']);
});

it('rates a turn in two picks, and keeps the label final where it must be', () => {
  const rate = talkReplies({ k: 'rate' }, ctx);
  expect(rate.map(r => r.key).slice(0, 5)).toEqual(['1', '2', '3', '4', 'U']);
  expect(ids({ atTurnEnd: false, canSkip: true }, { k: 'rate' })).toEqual(['l:Best', 'l:Good', 'l:Inaccuracy', 'l:Mistake', 'l:Unsure', 'end', 'skip']);
  // Changing a label offers to keep it instead of skipping the turn.
  expect(ids({ canSkip: true, editing: true }, { k: 'rate' })).toContain('cancel');
  expect(ids({ canSkip: true, editing: true }, { k: 'rate' })).not.toContain('skip');
  // Skipping the rating to hear the verdict: offered where the game allows it, but not while changing a label.
  expect(ids({ canPeek: true }, { k: 'rate' })).toContain('peek');
  expect(ids({ canPeek: true, editing: true }, { k: 'rate' })).not.toContain('peek');
  expect(ids({}, { k: 'sure', label: 'Good' })).toEqual(['c:3', 'c:2', 'c:1', 'rate']);
  // Once labeled: change it, unless answers are final (calibration), and move on while labeling.
  expect(ids({ hasLabel: true, labelMode: true, canSkip: true })).toEqual(['line:e0', 'line:you', 'lines', 'why', 'relabel', 'next']);
  expect(ids({ hasLabel: true, final: true })).not.toContain('relabel');
  // With every turn rated or skipped, the game's results are one pick away.
  expect(ids({ hasLabel: true, labelMode: true, canFinish: true }).at(-1)).toBe('results');
  expect(ids({ hasLabel: true, labelMode: true })).not.toContain('results');
  expect(ids({ hasLabel: true, labelMode: true, final: true })).not.toContain('relabel');
  // A final answer is asked once more before it's saved.
  expect(ids({ final: true }, { k: 'lock', label: 'Best', confidence: 3 })).toEqual(['lock', 'rate']);
  // Labels are only given blind, in label mode: outside it Rotom has already shown its view, so it doesn't offer to rate.
  expect(ids({})).not.toContain('rate');
  expect(ids({ hasLabel: true })).not.toContain('relabel');
});

it('takes a rating as feedback on a turn Rotom already spoke about', () => {
  expect(ids({ canPeek: true, canFeedback: true })).toContain('rate');
  // Rating it then offers a way back, not the ways to skip a blind rating.
  expect(ids({ canPeek: true, canFeedback: true, canSkip: true }, { k: 'rate' })).toEqual(['l:Best', 'l:Good', 'l:Inaccuracy', 'l:Mistake', 'l:Unsure', 'cancel']);
  // Once given, it can be changed like any other.
  expect(ids({ canPeek: true, hasLabel: true })).toContain('relabel');
});
