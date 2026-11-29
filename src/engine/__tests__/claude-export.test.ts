import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyze, type Analysis } from '../analyze';
import { candidates, exportForClaude, parseClaudeLabels } from '../claudeExport';
import { hashLog } from '../../library';

const log = readFileSync(new URL('../../sample/realLog3.txt', import.meta.url), 'utf8');
const id = hashLog(log);
const a = analyze(log, '') as Analysis;
if ('error' in a) throw new Error('realLog3 should analyse');
const text = exportForClaude(a, id);
/** The LABEL TURN blocks only (the prompt above them names the labels on purpose). */
const blocks = [...text.matchAll(/>>> LABEL TURN (\d+)\n([\s\S]*?)<<</g)].map(m => ({ turn: +m[1], body: m[2] }));

it('adds one LABEL TURN block after each of the user turns, in order', () => {
  expect(blocks.map(b => b.turn)).toEqual(a.reviews.map(r => r.turn));
  expect(text).toContain(`"game":"${id}"`);
  // Claude is told it can see past each turn, and to set that hindsight aside.
  expect(text).toContain('you have an advantage Me didn\'t');
  expect(text.indexOf('rate the decision')).toBeLessThan(text.indexOf('--- BATTLE LOG ---'));
  // Every log line is there, in order, before the block for its turn.
  const firstTurn = a.reviews[0];
  expect(text.indexOf(`>>> LABEL TURN ${firstTurn.turn}`)).toBeGreaterThan(text.indexOf('--- BATTLE LOG ---'));
});

it('lists exactly the engine\'s candidate lines, shuffled the same way every time', () => {
  for (const [i, r] of a.reviews.entries()) {
    const want = new Set(r.alternatives.map(x => x.plan.map(p => p.text.replace(/\s*\(their gust odds [^)]*\)/g, '')).join('; ').replace(/PlayerMe/g, 'Me').replace(/PlayerOpp/g, 'Opp')));
    const got = [...blocks[i].body.matchAll(/^ {2}[A-Z]\. (.*)$/gm)].map(m => m[1]);
    expect(new Set(got)).toEqual(want);
  }
  expect(exportForClaude(a, id)).toBe(text);
  // Not always best-first: the engine's pick isn't given away by its place in the list.
  const firsts = a.reviews.filter(r => r.alternatives.length > 1).map(r => candidates(r, id)[0] === r.alternatives[0].plan.map(p => p.text).join('; '));
  expect(firsts.length).toBeGreaterThan(1);
  expect(firsts.every(Boolean)).toBe(false);
});

it('leaves out the engine\'s verdicts and the real player names', () => {
  for (const b of blocks) {
    expect(b.body).not.toMatch(/\b(Best|Good|Inaccuracy|Mistake|Unrated)\b/);
    expect(b.body).not.toMatch(/gust odds|score|gap|accuracy/i);
  }
  for (const r of a.reviews) {
    if (r.reason.length > 20) expect(text).not.toContain(r.reason);
    for (const n of r.notes) if (n.length > 20) expect(text).not.toContain(n);
  }
  expect(text).not.toContain('PlayerMe');
  expect(text).not.toContain('PlayerOpp');
  expect(text).toMatch(/^Me drew/m);
});

it('reads Claude\'s reply from a fenced block inside prose, mapping a letter to its line', () => {
  const [r1, r2] = a.reviews.filter(r => r.alternatives.length > 1);
  const reply = `Here are my labels:\n\`\`\`json\n${JSON.stringify({ battleReview: 1, game: id, labels: [
    { turn: r1.turn, label: 'mistake', confidence: 3, better: 'B', note: 'missed the KO' },
    { turn: r2.turn, label: 'Good' },
  ] })}\n\`\`\`\nLet me know if you want reasons.`;
  const out = parseClaudeLabels(reply, a, id);
  if ('error' in out) throw new Error(out.error);
  expect(out.skipped).toEqual([]);
  expect(out.labels[0]).toMatchObject({ review: { seq: r1.seq }, input: { label: 'Mistake', confidence: 3 } });
  expect(out.labels[0].input.betterLine).toBe(`B: ${candidates(r1, id)[1]} (missed the KO)`);
  expect(out.labels[1].input).toEqual({ label: 'Good', confidence: 2, betterLine: undefined });
});

it('refuses another game\'s labels and skips entries it can\'t use', () => {
  expect(parseClaudeLabels(JSON.stringify({ game: 'ffffffff', labels: [] }), a, id)).toHaveProperty('error');
  expect(parseClaudeLabels('no json here', a, id)).toHaveProperty('error');
  const t = a.reviews[0].turn;
  const out = parseClaudeLabels(JSON.stringify({ game: id, labels: [
    { turn: t, label: 'Best', better: 'my own line' }, { turn: t, label: 'Good' }, { turn: 99, label: 'Good' },
    { turn: a.reviews[1].turn, label: 'Great' }, { turn: a.reviews[2].turn, label: 'Good', confidence: 5 },
  ] }), a, id);
  if ('error' in out) throw new Error(out.error);
  expect(out.labels).toHaveLength(1);
  expect(out.labels[0].input.betterLine).toBe('my own line');
  expect(out.skipped).toHaveLength(4);
  expect(out.skipped.join(' ')).toContain('turn 99 isn\'t one of your turns');
});
