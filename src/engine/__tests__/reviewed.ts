// Shared by the test files: the sample logs, and analyze() memoised per log, deck list and swap. A review of realLog1,
// 3 or 4 takes ~3.5 s (realLog2 ~0.2 s), so a test file reviews each input once however many tests read it. Each test
// file runs in its own worker, so the memo never crosses files. Reviews are deterministic; tests must not mutate one.
import { readFileSync } from 'node:fs';
import { analyze, type Analysis } from '../analyze';

export const realLog = (n: 1 | 2 | 3 | 4) => readFileSync(new URL(`../../sample/realLog${n}.txt`, import.meta.url), 'utf8');

const memo = new Map<string, Analysis | { error: string }>();
/** analyze(), memoised. */
export function review(log: string, deck = '', swap = false): Analysis | { error: string } {
  const key = `${swap}\u0000${deck}\u0000${log}`;
  let a = memo.get(key);
  if (!a) { a = analyze(log, deck, swap); memo.set(key, a); }
  return a;
}
/** review(), throwing if the log doesn't read. */
export function reviewOk(log: string, deck = '', swap = false): Analysis {
  const a = review(log, deck, swap);
  if ('error' in a) throw new Error(a.error);
  return a;
}
