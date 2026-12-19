// Records every turn's label on the saved sample games, and compares two recordings. Each engine phase records one
// before its change and one after, so the PR can show which labels moved:
//
//   npx tsx scripts/label-diff.ts record before.json
//   npx tsx scripts/label-diff.ts record after.json
//   npx tsx scripts/label-diff.ts diff before.json after.json
//
// Each game is reviewed from both players' side (swap), so a two-player game gives two sets of turns.
//
// With `--fullbench <prepared dir>` it records the fullbench games instead, from the uploader's side, as fullbench-eval
// runs them: `--set test` (default) is the engine regression set (splits/engine-test.json); `--set dev` is the training
// games outside it (splits/train.bundle.json less engine-test.json), for development. The held-out
// splits/test.bundle.json is never read. `--draw` runs the draw-Supporter check too (engine 32: the app's background
// verdict), with draws sampled from lists the meta guesser completes (scripts/fullbench-meta.ts).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyze, tryAnalyze } from '../src/engine/analyze';
import { engineStamp, stampText } from './engine-stamp';
import { metaFor } from './fullbench-meta';
import { SAMPLE_LOG } from '../src/sample/sampleLog';
import { DEMO_LOG, DEMO_DECKLIST } from '../src/sample/demoGame';

// `engine` is the number the engine builds on; `pending` names a change that has none yet (docs/engine-versions.md).
interface Recording { engine: number; pending?: string[]; rows: Row[] }
const stamp = (): Omit<Recording, 'rows'> => { const s = engineStamp(); return { engine: s.engineVersion, ...(s.pending ? { pending: s.pending } : {}) }; };
const named = (r: Recording) => stampText({ engineVersion: r.engine, pending: r.pending });

interface Row { game: string; turn: number; seq: number; label: string; gap: number; plan: string; notes: string[] }

const real = (n: number) => readFileSync(new URL(`../src/sample/realLog${n}.txt`, import.meta.url), 'utf8');
const GAMES: { name: string; log: string; deck: string }[] = [
  { name: 'sample', log: SAMPLE_LOG, deck: '' },
  { name: 'demo', log: DEMO_LOG, deck: DEMO_DECKLIST },
  { name: 'real1', log: real(1), deck: '' },
  { name: 'real2', log: real(2), deck: '' },
  { name: 'real3', log: real(3), deck: '' },
];

function record(): Recording {
  const rows: Row[] = [];
  for (const g of GAMES) {
    for (const swap of [false, true]) {
      const a = analyze(g.log, swap ? '' : g.deck, swap);
      if ('error' in a) throw new Error(`${g.name}: ${a.error}`);
      for (const r of a.reviews) {
        rows.push({ game: `${g.name}/${a.user}`, turn: r.turn, seq: r.seq, label: r.label, gap: r.gap, plan: r.plan.map(p => p.text).join(' > '), notes: r.notes });
      }
    }
  }
  return { ...stamp(), rows };
}

function diff(a: Recording, b: Recording): string {
  const key = (r: Row) => `${r.game}#${r.seq}`;
  const before = new Map(a.rows.map(r => [key(r), r]));
  const out: string[] = [`Engine ${named(a)} -> ${named(b)}: ${b.rows.length} turns`];
  let changed = 0;
  for (const r of b.rows) {
    const o = before.get(key(r));
    if (!o) { changed++; out.push(`+ ${key(r)} (new turn) ${r.label}`); continue; }
    const notesAdded = r.notes.filter(n => !o.notes.includes(n));
    const notesGone = o.notes.filter(n => !r.notes.includes(n));
    if (o.label === r.label && o.gap === r.gap && o.plan === r.plan && !notesAdded.length && !notesGone.length) continue;
    changed++;
    out.push(`${r.game} turn ${r.turn}: ${o.label} (gap ${o.gap}) -> ${r.label} (gap ${r.gap})`);
    if (o.plan !== r.plan) out.push(`    plan: ${o.plan}\n       -> ${r.plan}`);
    for (const n of notesAdded) out.push(`    + note: ${n}`);
    for (const n of notesGone) out.push(`    - note: ${n}`);
  }
  const after = new Set(b.rows.map(key));
  for (const o of a.rows) if (!after.has(key(o))) { changed++; out.push(`- ${key(o)} (no longer reviewed) was ${o.label}`); }
  out.push(`${changed} turn(s) changed`);
  return out.join('\n');
}

/** `draw`: run the draw-Supporter check too (the app's background verdict), with meta lists from the training games. */
function recordFullbench(dir: string, set: string, draw = false): Recording {
  const testIds = JSON.parse(readFileSync(join(dir, 'splits', 'engine-test.json'), 'utf8')) as string[];
  const games: { id: string; log: string }[] = set === 'dev'
    ? (JSON.parse(readFileSync(join(dir, 'splits', 'train.bundle.json'), 'utf8')) as { games: { id: string; log: string }[] }).games
      .map(g => ({ id: g.id.replace(/^fullbench-/, ''), log: g.log })).filter(g => !testIds.includes(g.id))
    : testIds.map(id => ({ id, log: readFileSync(join(dir, 'logs', `${id}.txt`), 'utf8') }));
  const rows: Row[] = [];
  const metaOf = draw ? metaFor(dir) : undefined;
  const dates = new Map(readFileSync(join(dir, 'games.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l) as { id: string; date: string }).map(r => [r.id, r.date]));
  for (const g of games) {
    const meta = metaOf?.({ ...g, playedOn: dates.get(g.id) ?? '' });
    const a = tryAnalyze(g.log, '', false, { checkWorlds: true, ...(meta ? { draw: { meta } } : {}) });
    if ('error' in a) continue;
    for (const r of a.reviews) {
      rows.push({ game: g.id, turn: r.turn, seq: r.seq, label: r.label, gap: r.gap, plan: r.plan.map(p => p.text).join(' > '), notes: r.notes });
    }
  }
  return { ...stamp(), rows };
}

const argv = process.argv.slice(2);
const opt = (k: string) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
const fullbench = opt('--fullbench');
const [cmd, f1, f2] = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
if (cmd === 'record' && f1) writeFileSync(f1, JSON.stringify(fullbench ? recordFullbench(fullbench, opt('--set') ?? 'test', argv.includes('--draw')) : record(), null, 1));
else if (cmd === 'diff' && f1 && f2) console.log(diff(JSON.parse(readFileSync(f1, 'utf8')), JSON.parse(readFileSync(f2, 'utf8'))));
else { console.error('usage: label-diff.ts record <out.json> [--fullbench <prepared dir> [--set test|dev] [--draw]] | diff <before.json> <after.json>'); process.exit(1); }
