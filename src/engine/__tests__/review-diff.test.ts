// scripts/review-diff.ts: two recordings of the same reviews match, and any changed field is reported.
import { describe, expect, it } from 'vitest';
import { compare, plain, type Recording } from '../../../scripts/review-diff';

const rec = (turns: Record<string, unknown>, more: Partial<Recording['runs'][number]> = {}): Recording =>
  ({ engine: '1', commit: 'abc', runs: [{ game: 'g', pass: 'first', ms: 0, accuracy: 90, turns, ...more }] });
const turn = { label: 'Best', gap: 0, notes: ['a', 'b'], draw: { stages: [{ value: 10 }] } };

describe('review-diff', () => {
  it('finds nothing between equal reviews, whatever the order of their keys', () => {
    const r = compare(rec({ 3: turn }), rec({ 3: { draw: turn.draw, notes: turn.notes, gap: 0, label: 'Best' } }));
    expect(r.changed).toBe(0);
    expect(r.text).toContain('✓');
  });

  it('reports a change deep inside a turn, a reordered list, and a field that came or went', () => {
    const text = (t: unknown) => { const r = compare(rec({ 3: turn }), rec({ 3: t })); expect(r.changed).toBe(1); return r.text; };
    expect(text({ ...turn, draw: { stages: [{ value: 11 }] } })).toContain('g first, half-turn 3\n    draw.stages.0.value: 10 -> 11');
    expect(text({ ...turn, notes: ['b', 'a'] })).toContain('notes.0: "a" -> "b"');
    expect(text({ ...turn, promote: null })).toContain('promote: (none) -> null');
  });

  it('reports a missing turn or review, a new error, and a comparison of nothing', () => {
    expect(compare(rec({ 3: turn, 5: turn }), rec({ 3: turn })).changed).toBe(1);
    expect(compare(rec({ 3: turn }), { ...rec({}), runs: [] }).changed).toBe(1);
    expect(compare(rec({ 3: turn }), rec({ 3: turn }, { error: 'x' })).changed).toBe(1);
    expect(compare(rec({}), rec({})).changed).toBe(1);
  });

  it('keeps the numbers JSON would write as null apart', () => {
    expect(plain({ a: -Infinity, b: NaN, c: null })).toEqual({ a: '<-Infinity>', b: '<NaN>', c: null });
  });
});
