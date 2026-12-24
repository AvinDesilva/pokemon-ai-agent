// Which fullbench games a script runs on (docs/fullbench-dataset.md, "Splits"), read from `--set dev|test`:
//   dev (the default): the training games outside the engine regression set, for finding what to fix;
//   test: the engine regression set (splits/engine-test.json), for reports only (CLAUDE.md, "Engine rules").
// The held-out splits/test.bundle.json is never read.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type FullbenchSet = 'dev' | 'test';

/** The `--set` a command line asks for: dev when it has none. Exits on any other name. */
export function setArg(args: string[]): FullbenchSet {
  if (!args.includes('--set')) return 'dev';
  const s = args[args.indexOf('--set') + 1];
  if (s === 'dev' || s === 'test') return s;
  console.error(`--set needs dev or test, not ${s ?? 'nothing'}`);
  process.exit(1);
}

/** The ids of a set's games. `prepared` is the prepared folder (the one holding splits/). */
export function setIds(prepared: string, set: FullbenchSet): string[] {
  const test = JSON.parse(readFileSync(join(prepared, 'splits', 'engine-test.json'), 'utf8')) as string[];
  if (set === 'test') return test;
  const train = JSON.parse(readFileSync(join(prepared, 'splits', 'train.bundle.json'), 'utf8')) as { games: { id: string }[] };
  const skip = new Set(test);
  return train.games.map(g => g.id.replace(/^fullbench-/, '')).filter(id => !skip.has(id));
}
