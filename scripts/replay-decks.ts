// Builds the replay-only decks (src/sim/replay-decks.json, read by src/sim/replayDecks.ts) from the train games and a
// Limitless fetch (scripts/limitless-fetch.ts):
//
//   npx tsx scripts/replay-decks.ts <prepared dir> --limitless <lists.json> [--min-games 5] [--min-coverage 0.8]
//     [--floor-coverage 0.5] [--out src/sim/replay-decks.json] [--md report.md]
//
// For each fullbench deck name the bots don't play (decks.jsonl simDeck null) with at least --min-games sides in the
// train games: the Limitless list, legal on the deck's median train date, that holds the most of the cards those sides
// showed. Below --min-coverage, the better of that list and one from the games' own cards (logsList); printings come
// from DECKS and the card data only, so a rebuild doesn't read its own last output. Only train games outside the engine
// regression set are read (splits/train.bundle.json ids less engine-test.json): val games are scored against these lists
// and never pick them, and test is never read.
// The report ranks the cards the lists and the shown cards need that the simulator doesn't simulate yet, by train sides.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cardByKey } from '../src/engine/cards';
import { isLegal } from '../src/meta/legality';
import { unsupported } from '../src/sim/cards';
import '../src/sim/cards2';
import '../src/sim/aliases';
import { printingFor } from '../src/sim/replayCheck';
import { byName, coverage, floorByName, limitlessKeys, logsList, medianDate, pickList, replayKey, type LimitlessList, type ReplayDeck } from '../src/sim/replayDecks';

const dir = process.argv[2];
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const limitlessFile = arg('limitless');
if (!dir || dir.startsWith('--') || !limitlessFile) {
  console.error('Usage: npx tsx scripts/replay-decks.ts <prepared dir> --limitless <lists.json> [--min-games 5] [--min-coverage 0.8] [--floor-coverage 0.5] [--out file] [--md file]');
  process.exit(1);
}
const minGames = +(arg('min-games') ?? 5);
const minCoverage = +(arg('min-coverage') ?? 0.8);
// Below this, the best list is another deck's (Mew VMAX / Genesect V took an Archaludon list at 0.13): no list.
const floorCoverage = +(arg('floor-coverage') ?? 0.5);
const out = arg('out') ?? join('src', 'sim', 'replay-decks.json');

const train = new Set((JSON.parse(readFileSync(join(dir, 'splits', 'train.bundle.json'), 'utf8')) as { games: { id: string }[] }).games.map(g => g.id.replace(/^fullbench-/, '')));
// The engine regression set (splits/engine-test.json) is for fullbench-eval reports only: its games don't pick lists.
for (const id of JSON.parse(readFileSync(join(dir, 'splits', 'engine-test.json'), 'utf8')) as string[]) train.delete(id);
interface DeckRow { game: string; date: string; side: string; deck: string; simDeck: string | null; floor: Record<string, number> }
const rows = readFileSync(join(dir, 'decks.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as DeckRow)
  .filter(r => train.has(r.game) && !r.simDeck && r.deck);
const groups = new Map<string, DeckRow[]>();
for (const r of rows) groups.set(r.deck, [...(groups.get(r.deck) ?? []), r]);

const fetched = JSON.parse(readFileSync(limitlessFile, 'utf8')) as { fetchedAt: string; lists: LimitlessList[] };
const problems = new Map<string, number>();
const candidates = fetched.lists.map(l => {
  const { keys, problems: p } = limitlessKeys(l.cards);
  for (const x of p) problems.set(x, (problems.get(x) ?? 0) + 1);
  return { ...l, keys };
});

const basicEnergy = (k: string) => { const c = cardByKey(k); return c?.s === 'E' && c.k === 'Basic'; };
const decks: Record<string, ReplayDeck> = {};
const table: string[] = ['| deck | train sides | source | tournament coverage | logs coverage |', '|---|---:|---|---:|---:|'];
const need = new Map<string, number>();
for (const [name, rs] of [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
  if (rs.length < minGames) continue;
  const floors = rs.map(r => floorByName(r.floor));
  const day = medianDate(rs.map(r => r.date));
  const legal = candidates.filter(c => c.keys.every(k => basicEnergy(k) || isLegal(k, day)));
  const pick = pickList(legal, floors);
  // The tournament list at or above --min-coverage; below it, the better of it and a list from the games' own cards
  // (a logs list fills up with Basic Energy, so a near-miss tournament list usually still wins).
  const logs = logsList(rs.map(r => r.floor), n => printingFor(n, [], false));
  const logsCov = logs.length === 60 ? coverage(byName(logs), floors) : -1;
  const tCov = pick ? pick.coverage : -1;
  let deck: ReplayDeck | undefined;
  if (Math.max(tCov, logsCov) < floorCoverage) {
    // Neither list is this deck.
  } else if (pick && (tCov >= minCoverage || tCov >= logsCov)) {
    const c = legal[pick.index];
    deck = { fullbench: [name], list: c.keys, source: `limitless ${c.tournament} #${c.placing ?? '?'} ${c.date}${c.deck ? ` (${c.deck.id})` : ''}`, coverage: +tCov.toFixed(3), games: rs.length };
  } else if (logsCov >= 0) {
    deck = { fullbench: [name], list: logs, source: `logs ${rs.length} train sides`, coverage: +logsCov.toFixed(3), games: rs.length };
  }
  const both = `${tCov >= 0 ? tCov.toFixed(2) : '-'} | ${logsCov >= 0 ? logsCov.toFixed(2) : '-'}`;
  if (!deck) { table.push(`| ${name} | ${rs.length} | none (no 60-card list, or under the floor) | ${both} |`); continue; }
  decks[replayKey(name)] = deck;
  table.push(`| ${name} | ${rs.length} | ${deck.source} | ${both} |`);
  // What these games need simulated: the list's cards and every card the sides showed.
  const keys = new Set(deck.list);
  for (const r of rs) for (const n of Object.keys(r.floor)) { const k = printingFor(n, [], false); if (k) keys.add(k); }
  for (const u of unsupported([...keys])) need.set(u, (need.get(u) ?? 0) + rs.length);
}

writeFileSync(out, JSON.stringify(decks, null, 1) + '\n');
const md = `# Replay-only decks

Train sides only (${rows.length} sides of decks the bots don't play). Limitless lists: ${candidates.length}, fetched ${fetched.fetchedAt.slice(0, 10)}.
Minimum ${minGames} sides a deck. A Limitless list at ${minCoverage} coverage or more is kept; below that, the better of it and the logs list; under ${floorCoverage}, none.

${table.join('\n')}

## Not simulated yet, by train sides that need it

${['| card | sides |', '|---|---:|', ...[...need].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `| ${k} | ${n} |`)].join('\n')}

## Limitless lines read by name (set code unknown or number held another card)

${[...problems].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([p, n]) => `- ${p} (${n})`).join('\n') || 'None.'}
`;
const mdOut = arg('md');
if (mdOut) writeFileSync(mdOut, md);
console.log(md);
