// Proves that a change to the review code changes no review: saves every field of every turn's review on a fixed set of
// training games, and compares two such recordings. For pull requests that only move or split code (the reviewGame
// split); an engine change that should move labels is reported with scripts/label-diff.ts, which reads only the label,
// gap, line and notes.
//
//   npx tsx scripts/review-diff.ts record before.json.gz --fullbench <prepared dir> [--jobs N]     (on main)
//   npx tsx scripts/review-diff.ts record after.json.gz --fullbench <prepared dir> [--jobs N]      (on the branch)
//   npx tsx scripts/review-diff.ts diff before.json.gz after.json.gz
//
// `diff` exits with 1 when anything differs. `--jobs` is how many games run side by side (one process each; default: one
// per core). `--samples` records only the repo's sample games, which need no prepared folder: seconds, for a first look.
//
// Each game is reviewed four ways, so the code each one runs is covered:
//   first    the app's first pass, with the uncertain boards checked
//   swapped  the same from the opponent's side, where the other player exported the log
//   checks   with the background checks (order, draws, draw Supporters, single steps), on a guessed deck list
//   list     the same with a saved deck list: the one the guesser completes from the cards the game showed
//
// The games are listed in scripts/review-diff-games.json, which says how they were picked. They are training games
// outside the engine regression set (scripts/fullbench-meta.ts); the held-out test bundle is never read.
import { execFileSync, fork } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { tryAnalyze, type Analysis, type AnalyzeOptions } from '../src/engine/analyze';
import { guessOwnList } from '../src/engine/order';
import { DEMO_DECKLIST, DEMO_LOG } from '../src/sample/demoGame';
import { SAMPLE_LOG } from '../src/sample/sampleLog';
import { stampText } from './engine-stamp';
import { metaFor, trainingGames } from './fullbench-meta';

/** One review of one game: its turns by half-turn number, or the error it stopped with. */
export interface Run { game: string; pass: string; ms: number; accuracy?: number | null; error?: string; turns: Record<string, unknown> }
export interface Recording { engine: string; commit: string; runs: Run[] }

/** JSON writes NaN and the infinities as null, which would hide a change between them. */
export const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_, x: unknown) => (typeof x === 'number' && !Number.isFinite(x) ? `<${x}>` : x)));

function run(game: string, pass: string, log: string, deck: string, swap: boolean, opts: AnalyzeOptions): { run: Run; a?: Analysis } {
  const t = Date.now();
  const a = tryAnalyze(log, deck, swap, opts);
  const ms = Date.now() - t;
  if ('error' in a) return { run: { game, pass, ms, error: a.error, turns: {} } };
  return { run: { game, pass, ms, accuracy: a.accuracy, turns: Object.fromEntries(a.reviews.map(r => [r.seq, plain(r)])) }, a };
}

/** The sample games: made-up and real logs in the repo, the demo with its saved deck list. */
function sampleRuns(): Run[] {
  const real = (n: number) => readFileSync(new URL(`../src/sample/realLog${n}.txt`, import.meta.url), 'utf8');
  const games = [{ id: 'sample', log: SAMPLE_LOG, deck: '' }, { id: 'demo', log: DEMO_LOG, deck: DEMO_DECKLIST },
    ...[1, 2, 3].map(n => ({ id: `real${n}`, log: real(n), deck: '' }))];
  return games.flatMap(g => [
    run(g.id, 'first', g.log, g.deck, false, { checkWorlds: true }).run,
    run(g.id, 'swapped', g.log, '', true, { checkWorlds: true }).run,
    run(g.id, 'checks', g.log, g.deck, false, { order: {}, draw: {} }).run,
  ]);
}

/** A worker process: reviews the games it is sent, one message each. */
function work(dir: string) {
  const games = new Map(trainingGames(dir).map(g => [g.id, g]));
  const metaOf = metaFor(dir);
  process.on('message', (id: string) => {
    const g = games.get(id)!;
    const meta = metaOf(g);
    const first = run(id, 'first', g.log, '', false, { checkWorlds: true });
    const runs = [first.run, run(id, 'swapped', g.log, '', true, { checkWorlds: true }).run, run(id, 'checks', g.log, '', false, { order: { meta }, draw: { meta } }).run];
    const a = first.a;
    const list = a && guessOwnList(a.snaps[a.snaps.length - 1].sides[a.user].seen, meta);
    if (list) runs.push(run(id, 'list', g.log, Object.entries(list).map(([c, n]) => `${n} ${c}`).join('\n'), false, { order: {}, draw: {} }).run);
    process.send!(runs);
  });
  process.send!('ready');
}

async function record(dir: string | undefined, jobs: number): Promise<Recording> {
  const runs = sampleRuns();
  if (dir) {
    const { ids } = JSON.parse(readFileSync(new URL('./review-diff-games.json', import.meta.url), 'utf8')) as { ids: string[] };
    const have = new Set(trainingGames(dir).map(g => g.id));
    const missing = ids.filter(id => !have.has(id));
    if (missing.length) throw new Error(`Not among the training games in ${dir}: ${missing.join(', ')}. Replace them in scripts/review-diff-games.json.`);
    const todo = [...ids];
    const by = new Map<string, Run[]>();
    await Promise.all(Array.from({ length: Math.min(jobs, ids.length) }, () => new Promise<void>((done, fail) => {
      // (execArgv carries tsx's loader over to the worker.)
      const child = fork(fileURLToPath(import.meta.url), ['work', dir], { execArgv: process.execArgv });
      let id: string | undefined;
      child.on('message', (m: 'ready' | Run[]) => {
        if (m !== 'ready') { by.set(id!, m); console.error(`${by.size}/${ids.length} ${id} ${(m.reduce((t, r) => t + r.ms, 0) / 1000).toFixed(0)} s`); }
        id = todo.shift();
        if (id) child.send(id); else child.disconnect();
      });
      child.on('error', fail);
      child.on('exit', code => (code ? fail(new Error(`A worker stopped with code ${code}${id ? ` on ${id}` : ''}.`)) : done()));
    })));
    runs.push(...ids.flatMap(id => by.get(id)!));
  }
  const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8' }).trim();
  return { engine: stampText(), commit: `${git('rev-parse', '--short', 'HEAD')}${git('status', '--porcelain', '--', 'src') ? ' + uncommitted changes' : ''}`, runs };
}

interface Change { path: string; before: string; after: string }

/** Every value that differs between two plain values, by path. The order of an object's keys doesn't count; a list's does. */
export function changes(a: unknown, b: unknown, path = ''): Change[] {
  if (a === b) return [];
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  if (isObj(a) && isObj(b) && Array.isArray(a) === Array.isArray(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap(k => changes(a[k], b[k], path ? `${path}.${k}` : k));
  }
  const show = (v: unknown) => { const s = v === undefined ? '(none)' : JSON.stringify(v); return s.length > 160 ? `${s.slice(0, 160)}…` : s; };
  // (Long texts that only part ways past the cut still need to look different.)
  const [before, after] = [show(a), show(b)];
  return [{ path, before, after: before === after ? `${after} (differs further on)` : after }];
}

/** What differs between two recordings, as text, and how many turns (or whole runs) do. */
export function compare(a: Recording, b: Recording): { text: string; changed: number } {
  const key = (r: Run) => `${r.game} ${r.pass}`;
  const before = new Map(a.runs.map(r => [key(r), r])), after = new Map(b.runs.map(r => [key(r), r]));
  const out: string[] = [];
  const note = (title: string, cs: Change[]) => {
    changed++;
    out.push(title, ...cs.slice(0, 8).map(c => `    ${c.path}: ${c.before} -> ${c.after}`), ...(cs.length > 8 ? [`    and ${cs.length - 8} more`] : []));
  };
  let changed = 0, turns = 0;
  for (const k of new Set([...before.keys(), ...after.keys()])) {
    const x = before.get(k), y = after.get(k);
    if (!x || !y) { note(`${k}: only in the ${x ? 'first' : 'second'} recording`, []); continue; }
    const own = changes({ error: x.error, accuracy: x.accuracy }, { error: y.error, accuracy: y.accuracy });
    if (own.length) note(k, own);
    for (const seq of new Set([...Object.keys(x.turns), ...Object.keys(y.turns)])) {
      turns++;
      const cs = changes(x.turns[seq], y.turns[seq]);
      if (cs.length) note(`${k}, half-turn ${seq}`, cs);
    }
  }
  const secs = (r: Recording) => Math.round(r.runs.reduce((t, x) => t + x.ms, 0) / 1000);
  out.unshift(`Engine ${a.engine} (${a.commit}) -> ${b.engine} (${b.commit}): ${after.size} reviews, ${turns} turns`);
  out.push(changed ? `✗ ${changed} difference(s)` : turns ? '✓ Every field of every turn is the same' : '✗ Nothing was compared', `Review time: ${secs(a)} s -> ${secs(b)} s`);
  return { text: out.join('\n'), changed: turns ? changed : Math.max(1, changed) };
}

const read = (f: string) => JSON.parse(gunzipSync(readFileSync(f)).toString()) as Recording;

async function main(argv: string[]) {
  const opt = (k: string) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
  const [cmd, f1, f2] = argv.filter((a, i) => !a.startsWith('--') && !['--fullbench', '--jobs'].includes(argv[i - 1]));
  const dir = opt('--fullbench'), jobs = Number(opt('--jobs') ?? availableParallelism());
  if (cmd === 'work' && f1) work(f1);
  else if (cmd === 'record' && f1 && jobs >= 1 && !!dir !== argv.includes('--samples')) writeFileSync(f1, gzipSync(JSON.stringify(await record(dir, jobs))));
  else if (cmd === 'diff' && f1 && f2) {
    const r = compare(read(f1), read(f2));
    console.log(r.text);
    if (r.changed) process.exitCode = 1;
  } else {
    console.error('usage: review-diff.ts record <out.json.gz> (--fullbench <prepared dir> [--jobs N] | --samples) | diff <before.json.gz> <after.json.gz>');
    process.exitCode = 1;
  }
}
// (The tests import the comparison without running anything.)
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main(process.argv.slice(2));
