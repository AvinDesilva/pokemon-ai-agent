// Tallies why turns are Unrated on the fullbench games:
//   npx tsx scripts/unrated-reasons.ts <prepared dir> [--set dev|test] [--examples N]
//
// --set dev (the default) is the training games outside the engine regression set: use it to find what to fix. --set
// test is the regression set, for reports only (scripts/fullbench-set.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tryAnalyze } from '../src/engine/analyze';
import { logHealth } from '../src/engine/health';
import { setArg, setIds } from './fullbench-set';

const args = process.argv.slice(2);
const set = setArg(args);
const dir = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--set' && args[i - 1] !== '--examples')!;
const ex = args.includes('--examples') ? +args[args.indexOf('--examples') + 1] : 0;
const ids = setIds(dir, set);
const count = new Map<string, { n: number; at: string[] }>();
let unrated = 0, turns = 0;
for (const id of ids) {
  const a = tryAnalyze(readFileSync(join(dir, 'logs', `${id}.txt`), 'utf8'), '', false);
  if ('error' in a) continue;
  const h = logHealth(a);
  turns += h.turns; unrated += h.unrated.length;
  for (const u of h.unrated) for (const r of u.reasons.length ? u.reasons : ['(no reason given)']) {
    const c = count.get(r) ?? { n: 0, at: [] };
    c.n++; if (c.at.length < ex) c.at.push(`${id}#${u.turn}`);
    count.set(r, c);
  }
}
console.log(`${set}: unrated ${unrated} of ${turns} turns in ${ids.length} games`);
for (const [r, c] of [...count].sort((x, y) => y[1].n - x[1].n)) console.log(String(c.n).padStart(4), r, c.at.length ? ` [${c.at.join(' ')}]` : '');
