// Splits the prepared fullbench dataset (docs/fullbench-dataset.md) into the sets each use needs:
//
//   npx tsx scripts/fullbench-split.ts <prepared dir> [--engine-test <earlier engine-test.json>]
//
// Writes <prepared dir>/splits/:
//   train.bundle.json, val.bundle.json, test.bundle.json   value-model data, split by date (oldest to train) so the
//                                                          model is always checked on games played after the ones it saw
//   engine-test.json                                       the fixed engine regression set (scripts/fullbench-eval.ts):
//                                                          ids stratified by uploader deck, drawn from all dates;
//                                                          with --engine-test, an earlier set is kept instead (the ids
//                                                          still kept), so a re-cut on a bigger crawl doesn't change it
//   meta-opponent-decks.jsonl                              opponent-side deck floors for meta shares and card play rates
//   sim-games.jsonl                                        games whose decks map to the simulator's DECKS
//   sim-records.json                                       train-window records of those decks (REAL_RECORDS and
//                                                          REAL_WIN_RATES in src/sim/compare.ts)
//   manifest.json                                          counts and date ranges of each set
//
// Games already used outside a split (scripts/fullbench-used.json: ids and why) go in none of the three date sets, nor in
// sim-records.json, whatever their date: they have been looked at, so they can't be held out, and they already count in
// LATER_RECORDS.
//
// Games with turns rated by hand (scripts/fullbench-handcheck.json) are a test of the engine, so they never go in train.
// One that falls in val or test stays there, so adding it doesn't move the sets the value model is scored on.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { exportBundle, type Bundle, type GameRecord } from '../src/library';
import { sameList } from '../src/sim/compare';
import { replayDeckFor } from '../src/sim/replayDecks';

const args = process.argv.slice(2);
const keepFrom = args.includes('--engine-test') ? args[args.indexOf('--engine-test') + 1] : undefined;
const dir = args.find(a => !a.startsWith('--') && a !== keepFrom);
// A flag with no file after it must not fall back to re-picking the set: that would quietly replace the fixed one.
if (args.includes('--engine-test') && (!keepFrom || keepFrom.startsWith('--'))) { console.error('--engine-test needs the path of the earlier engine-test.json'); process.exit(1); }
if (!dir) { console.error('Usage: npx tsx scripts/fullbench-split.ts <prepared dir> [--engine-test <earlier engine-test.json>]'); process.exit(1); }
const out = join(dir, 'splits');
mkdirSync(out, { recursive: true });

interface Row { id: string; status: string; date: string; playerDeck: string; opponentDeck: string; playerSimDeck?: string | null; opponentSimDeck?: string | null; result: string; ending: string; turns: number; firstKo: unknown; winner: string; firstPlayer: string }
const rows = readFileSync(join(dir, 'games.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l) as Row).filter(r => r.status === 'ok');
const bundle = JSON.parse(readFileSync(join(dir, 'bundle.json'), 'utf8')) as Bundle;
const rec = new Map(bundle.games.map(g => [g.id.replace(/^fullbench-/, ''), g]));

// Date split: oldest 75% train, next 10% validation, newest 15% test, so the model is checked on later games than it
// learned from. fullbench gives days, not times, so games within a boundary day are ordered by id.
const used = new Set((JSON.parse(readFileSync(new URL('./fullbench-used.json', import.meta.url), 'utf8')) as { ids: string[] }).ids);
const byDate = rows.filter(r => !used.has(r.id)).sort((x, y) => x.date.localeCompare(y.date) || x.id.localeCompare(y.id));
const nTrain = Math.round(0.75 * byDate.length), nVal = Math.round(0.1 * byDate.length);
const setOf = new Map(byDate.map((r, i) => [r.id, i < nTrain ? 'train' : i < nTrain + nVal ? 'val' : 'test']));
const rated = new Set((JSON.parse(readFileSync(new URL('./fullbench-handcheck.json', import.meta.url), 'utf8')) as { ids: string[] }).ids);
const keptOut = byDate.filter(r => rated.has(r.id) && setOf.get(r.id) === 'train').length;
const set = (r: Row) => (rated.has(r.id) && setOf.get(r.id) === 'train' ? undefined : setOf.get(r.id));

// Engine regression set: up to 5 games per uploader deck, chosen by a hash of the id so the set never changes. A new
// crawl adds games and decks, which would change the picks, so a re-cut passes the earlier set (--engine-test): its games
// stay the regression set (less any the prep no longer keeps) and no new ones join it.
const h = (s: string) => createHash('sha1').update(s).digest('hex');
const byDeck = new Map<string, Row[]>();
for (const r of rows) byDeck.set(r.playerDeck, [...(byDeck.get(r.playerDeck) ?? []), r]);
const kept = new Set(rows.map(r => r.id));
const earlier = keepFrom ? JSON.parse(readFileSync(keepFrom, 'utf8')) as string[] : undefined;
const engineTest = earlier
  ? earlier.filter(id => kept.has(id)).sort()
  : [...byDeck.values()].flatMap(g => [...g].sort((x, y) => h(x.id).localeCompare(h(y.id))).slice(0, 5)).map(r => r.id).sort();

const manifest: Record<string, unknown> = { usedElsewhere: rows.length - byDate.length, handRatedKeptOutOfTrain: keptOut, engineTest: engineTest.length, ...(earlier ? { engineTestKeptFrom: earlier.length } : {}) };
for (const s of ['train', 'val', 'test'] as const) {
  const mine = byDate.filter(r => set(r) === s);
  const games = mine.map(r => rec.get(r.id)).filter((g): g is GameRecord => !!g);
  writeFileSync(join(out, `${s}.bundle.json`), JSON.stringify(exportBundle(games, [], bundle.exportedAt)));
  const wins = mine.filter(r => r.result === 'WIN').length;
  manifest[s] = { games: mine.length, from: mine[0]?.date, to: mine.at(-1)?.date, uploaderWinRate: +(wins / Math.max(1, mine.length)).toFixed(3) };
}
writeFileSync(join(out, 'engine-test.json'), JSON.stringify(engineTest, null, 1));

const decks = readFileSync(join(dir, 'decks.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l) as { game: string; side: string; floor: Record<string, number> });
const opp = decks.filter(d => d.side === 'opponent' && kept.has(d.game));
writeFileSync(join(out, 'meta-opponent-decks.jsonl'), opp.map(d => JSON.stringify(d)).join('\n') + '\n');
manifest.metaOpponentDecks = opp.length;

const sim = rows.filter(r => r.playerSimDeck || r.opponentSimDeck);
writeFileSync(join(out, 'sim-games.jsonl'), sim.map(r => JSON.stringify(r)).join('\n') + '\n');
manifest.simGames = { any: sim.length, both: sim.filter(r => r.playerSimDeck && r.opponentSimDeck).length };
// Games whose two decks the rules check can replay once replay-only decks (src/sim/replayDecks.ts) fill the sides the bots
// don't play, by set: a count only (scripts/sim-rules-check.ts --replay-decks replays them).
const replayable = (r: Row) => !!(r.playerSimDeck ?? replayDeckFor(r.playerDeck)) && !!(r.opponentSimDeck ?? replayDeckFor(r.opponentDeck));
manifest.replayGames = Object.fromEntries((['train', 'val', 'test'] as const).map(s => [s, rows.filter(r => set(r) === s && replayable(r)).length]));

// Real records for the simulator's calibration, from the train window only (val and test stay out): `vs[a][b]` is
// [wins, games] for deck a against deck b, both sides of each game, mirrors left out; `field[a]` is a's record against
// every opponent, decks the simulator lacks included, mirrors left out. A game counts in `vs` only when both sides play
// the simulator's build of their deck (`sameList`).
const vs: Record<string, Record<string, [number, number]>> = {}, field: Record<string, [number, number]> = {};
const add = (a: string, b: string | null | undefined, won: number) => {
  field[a] ??= [0, 0]; field[a][0] += won; field[a][1]++;
  if (b) { vs[a] ??= {}; vs[a][b] ??= [0, 0]; vs[a][b][0] += won; vs[a][b][1]++; }
};
const floorOf = new Map(decks.map(d => [`${d.game}|${d.side}`, d.floor]));
const same = (r: Row, side: 'player' | 'opponent', deck: string) => sameList(deck, floorOf.get(`${r.id}|${side}`) ?? {});
const trainRows = byDate.filter(r => set(r) === 'train');
for (const r of trainRows) {
  const a = r.playerSimDeck, b = r.opponentSimDeck, won = r.winner === 'player' ? 1 : 0;
  if (a && b && a === b) continue;
  const both = !!a && !!b && same(r, 'player', a) && same(r, 'opponent', b);
  if (a) add(a, both ? b : null, won);
  if (b) add(b, both ? a : null, 1 - won);
}
const sorted = <T,>(o: Record<string, T>) => Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]]));
writeFileSync(join(out, 'sim-records.json'), JSON.stringify({ from: trainRows[0]?.date, to: trainRows.at(-1)?.date, vs: sorted(Object.fromEntries(Object.entries(vs).map(([k, v]) => [k, sorted(v)]))), field: sorted(field) }, null, 1));
manifest.simRecords = Object.values(vs).reduce((n, o) => n + Object.values(o).reduce((m, x) => m + x[1], 0), 0) / 2;

writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
