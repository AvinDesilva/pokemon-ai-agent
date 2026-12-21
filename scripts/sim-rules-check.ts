// The simulator's rules check over the fullbench games (docs/simulator.md, "Rules check"): each real game whose two
// decks the simulator plays is replayed through it move by move (src/sim/replayCheck.ts), and the first place the
// simulator disagrees with the log is reported.
//
//   npx tsx scripts/sim-rules-check.ts <prepared dir> [--out report.json] [--game <id>] [--md report.md] [--replay-decks]
//
// <prepared dir> is fullbench_battle_logs/prepared (splits/sim-games.jsonl, decks.jsonl, logs/). The fixed engine test
// set (splits/engine-test.json) is left out: it stays untouched by everything but the engine's own regression check. So
// are the held-out test games: only train and val games are replayed.
// With --replay-decks, a side whose deck the bots don't play takes its replay-only deck (src/sim/replayDecks.ts), and the
// games come from games.jsonl, since sim-games.jsonl holds only games with a DECKS side.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkGame, type CheckResult } from '../src/sim/replayCheck';
import { replayDeckFor } from '../src/sim/replayDecks';

const dir = process.argv[2];
if (!dir || !existsSync(join(dir, 'splits', 'sim-games.jsonl'))) throw new Error('Usage: npx tsx scripts/sim-rules-check.ts <prepared dir> [--out report.json] [--md report.md] [--game id]');
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };

const jsonl = (f: string) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const held = new Set<string>(JSON.parse(readFileSync(join(dir, 'splits', 'engine-test.json'), 'utf8')));
// Only train and val games: the held-out test games (games.jsonl and sim-games.jsonl hold them too) stay out of every
// check. Their ids come from the train and val bundles, so the test bundle is never opened.
const ids = (set: string) => (JSON.parse(readFileSync(join(dir, 'splits', `${set}.bundle.json`), 'utf8')) as { games: { id: string }[] }).games.map(g => g.id.replace(/^fullbench-/, ''));
const trainVal = new Set([...ids('train'), ...ids('val')]);
const floors = new Map<string, Record<string, number>>();
for (const r of jsonl(join(dir, 'decks.jsonl'))) floors.set(`${r.game}|${r.side}`, r.floor);
const only = arg('game');
const withReplay = process.argv.includes('--replay-decks');
const games = jsonl(join(dir, withReplay ? 'games.jsonl' : join('splits', 'sim-games.jsonl')))
  .map(r => withReplay ? { ...r, playerSimDeck: r.playerSimDeck ?? replayDeckFor(r.playerDeck), opponentSimDeck: r.opponentSimDeck ?? replayDeckFor(r.opponentDeck) } : r)
  .filter(r => r.status === 'ok' && r.playerSimDeck && r.opponentSimDeck && trainVal.has(r.id) && !held.has(r.id) && (!only || r.id === only));

const results: CheckResult[] = [];
for (const g of games) {
  const r = checkGame({
    id: g.id, log: readFileSync(join(dir, 'logs', `${g.id}.txt`), 'utf8'), simDecks: [g.playerSimDeck, g.opponentSimDeck],
    floors: [floors.get(`${g.id}|player`) ?? {}, floors.get(`${g.id}|opponent`) ?? {}], trace: !!only,
  });
  results.push(r);
  if (only) { console.log((r.trace ?? []).join('\n')); console.log(JSON.stringify({ ...r, trace: undefined }, null, 1)); }
}

const done = results.filter(r => !r.divergence).length;
const acts = results.reduce((a, r) => a + r.actions, 0), total = results.reduce((a, r) => a + r.totalActions, 0);
console.log(`${results.length} train and val games (${held.size ? 'engine test set left out' : ''}): ${done} replayed to the end; ${acts}/${total} actions (${Math.round((100 * acts) / Math.max(1, total))}%) before the first disagreement`);
const byKind = new Map<string, CheckResult[]>();
for (const r of results) if (r.divergence) byKind.set(r.divergence.kind, [...(byKind.get(r.divergence.kind) ?? []), r]);
const lines: string[] = [];
for (const [k, rs] of [...byKind].sort((a, b) => b[1].length - a[1].length)) {
  lines.push(`\n## ${k} (${rs.length})\n`);
  for (const r of rs) {
    const d = r.divergence!;
    lines.push(`- ${r.id} line ${d.line} (${r.actions}/${r.totalActions}): \`${d.raw}\`: ${d.detail}${d.options ? ` [${d.prompt}: ${d.options.join(' / ')}]` : ''}`);
  }
}
console.log(lines.join('\n'));
const out = arg('out');
if (out) writeFileSync(out, JSON.stringify(results, null, 1));
const md = arg('md');
if (md) writeFileSync(md, `# Simulator rules check\n\n${done}/${results.length} games replayed to the end; ${acts}/${total} actions before the first disagreement.\n${lines.join('\n')}\n`);
