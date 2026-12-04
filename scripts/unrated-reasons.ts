// Tallies why turns are Unrated on the fullbench engine test set:
//   npx tsx scripts/unrated-reasons.ts <prepared dir> [--examples N]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tryAnalyze } from '../src/engine/analyze';
import { logHealth } from '../src/engine/health';

const args = process.argv.slice(2);
const dir = args.find(a => !a.startsWith('--'))!;
const ex = args.includes('--examples') ? +args[args.indexOf('--examples') + 1] : 0;
const ids = JSON.parse(readFileSync(join(dir, 'splits', 'engine-test.json'), 'utf8')) as string[];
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
console.log(`unrated ${unrated} of ${turns} turns`);
for (const [r, c] of [...count].sort((x, y) => y[1].n - x[1].n)) console.log(String(c.n).padStart(4), r, c.at.length ? ` [${c.at.join(' ')}]` : '');
