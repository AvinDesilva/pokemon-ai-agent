// Splits the prepared fullbench dataset (docs/fullbench-dataset.md) into the sets each use needs:
//
//   npx tsx scripts/fullbench-split.ts <prepared dir>
//
// Writes <prepared dir>/splits/:
//   train.bundle.json, val.bundle.json, test.bundle.json   value-model data, split by date (oldest to train) so the
//                                                          model is always checked on games played after the ones it saw
//   engine-test.json                                       the fixed engine regression set (scripts/fullbench-eval.ts):
//                                                          ids stratified by uploader deck, drawn from all dates
//   meta-opponent-decks.jsonl                              opponent-side deck floors for meta shares and card play rates
//   sim-games.jsonl                                        games whose decks map to the simulator's DECKS
//   manifest.json                                          counts and date ranges of each set
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { exportBundle, type Bundle, type GameRecord } from '../src/library';

const dir = process.argv[2];
if (!dir) { console.error('Usage: npx tsx scripts/fullbench-split.ts <prepared dir>'); process.exit(1); }
const out = join(dir, 'splits');
mkdirSync(out, { recursive: true });

interface Row { id: string; status: string; date: string; playerDeck: string; opponentDeck: string; playerSimDeck?: string | null; opponentSimDeck?: string | null; result: string; ending: string; turns: number; firstKo: unknown; winner: string; firstPlayer: string }
const rows = readFileSync(join(dir, 'games.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l) as Row).filter(r => r.status === 'ok');
const bundle = JSON.parse(readFileSync(join(dir, 'bundle.json'), 'utf8')) as Bundle;
const rec = new Map(bundle.games.map(g => [g.id.replace(/^fullbench-/, ''), g]));

// Date split: oldest 75% train, next 10% validation, newest 15% test, so the model is checked on later games than it
// learned from. fullbench gives days, not times, so games within a boundary day are ordered by id.
const byDate = [...rows].sort((x, y) => x.date.localeCompare(y.date) || x.id.localeCompare(y.id));
const nTrain = Math.round(0.75 * rows.length), nVal = Math.round(0.1 * rows.length);
const setOf = new Map(byDate.map((r, i) => [r.id, i < nTrain ? 'train' : i < nTrain + nVal ? 'val' : 'test']));
const set = (r: Row) => setOf.get(r.id);

// Engine regression set: up to 5 games per uploader deck, chosen by a hash of the id so the set never changes.
const h = (s: string) => createHash('sha1').update(s).digest('hex');
const byDeck = new Map<string, Row[]>();
for (const r of rows) byDeck.set(r.playerDeck, [...(byDeck.get(r.playerDeck) ?? []), r]);
const engineTest = [...byDeck.values()].flatMap(g => [...g].sort((x, y) => h(x.id).localeCompare(h(y.id))).slice(0, 5)).map(r => r.id).sort();

const manifest: Record<string, unknown> = { engineTest: engineTest.length };
for (const s of ['train', 'val', 'test'] as const) {
  const mine = byDate.filter(r => set(r) === s);
  const games = mine.map(r => rec.get(r.id)).filter((g): g is GameRecord => !!g);
  writeFileSync(join(out, `${s}.bundle.json`), JSON.stringify(exportBundle(games, [], bundle.exportedAt)));
  const wins = mine.filter(r => r.result === 'WIN').length;
  manifest[s] = { games: mine.length, from: mine[0]?.date, to: mine.at(-1)?.date, uploaderWinRate: +(wins / Math.max(1, mine.length)).toFixed(3) };
}
writeFileSync(join(out, 'engine-test.json'), JSON.stringify(engineTest, null, 1));

const decks = readFileSync(join(dir, 'decks.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l) as { game: string; side: string });
const keep = new Set(rows.map(r => r.id));
const opp = decks.filter(d => d.side === 'opponent' && keep.has(d.game));
writeFileSync(join(out, 'meta-opponent-decks.jsonl'), opp.map(d => JSON.stringify(d)).join('\n') + '\n');
manifest.metaOpponentDecks = opp.length;

const sim = rows.filter(r => r.playerSimDeck || r.opponentSimDeck);
writeFileSync(join(out, 'sim-games.jsonl'), sim.map(r => JSON.stringify(r)).join('\n') + '\n');
manifest.simGames = { any: sim.length, both: sim.filter(r => r.playerSimDeck && r.opponentSimDeck).length };

writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
