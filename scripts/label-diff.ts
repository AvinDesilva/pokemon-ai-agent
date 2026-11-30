// Records every turn's label on the saved sample games, and compares two recordings. Each engine phase records one
// before its change and one after, so the PR can show which labels moved:
//
//   npx tsx scripts/label-diff.ts record before.json
//   npx tsx scripts/label-diff.ts record after.json
//   npx tsx scripts/label-diff.ts diff before.json after.json
//
// Each game is reviewed from both players' side (swap), so a two-player game gives two sets of turns.
import { readFileSync, writeFileSync } from 'node:fs';
import { analyze } from '../src/engine/analyze';
import { ENGINE_VERSION } from '../src/engine/policy';
import { SAMPLE_LOG } from '../src/sample/sampleLog';
import { DEMO_LOG, DEMO_DECKLIST } from '../src/sample/demoGame';

interface Row { game: string; turn: number; seq: number; label: string; gap: number; plan: string; notes: string[] }

const real = (n: number) => readFileSync(new URL(`../src/sample/realLog${n}.txt`, import.meta.url), 'utf8');
const GAMES: { name: string; log: string; deck: string }[] = [
  { name: 'sample', log: SAMPLE_LOG, deck: '' },
  { name: 'demo', log: DEMO_LOG, deck: DEMO_DECKLIST },
  { name: 'real1', log: real(1), deck: '' },
  { name: 'real2', log: real(2), deck: '' },
  { name: 'real3', log: real(3), deck: '' },
];

function record(): { engine: number; rows: Row[] } {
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
  return { engine: ENGINE_VERSION, rows };
}

function diff(a: { engine: number; rows: Row[] }, b: { engine: number; rows: Row[] }): string {
  const key = (r: Row) => `${r.game}#${r.seq}`;
  const before = new Map(a.rows.map(r => [key(r), r]));
  const out: string[] = [`Engine ${a.engine} -> ${b.engine}: ${b.rows.length} turns`];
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

const [cmd, f1, f2] = process.argv.slice(2);
if (cmd === 'record' && f1) writeFileSync(f1, JSON.stringify(record(), null, 1));
else if (cmd === 'diff' && f1 && f2) console.log(diff(JSON.parse(readFileSync(f1, 'utf8')), JSON.parse(readFileSync(f2, 'utf8'))));
else { console.error('usage: label-diff.ts record <out.json> | diff <before.json> <after.json>'); process.exit(1); }
