// Writes the shared held-out list (docs/training-loop-mac.md, "Stage 2 gate"; src/solver/heldout.ts) from a prepared
// fullbench crawl, or checks a saved one against a fresh build:
//
//   npx tsx scripts/heldout.ts <prepared dir> --out heldout.json [--max-games N]
//   npx tsx scripts/heldout.ts <prepared dir> --check heldout.json [--max-games N]
//
// The list is the val split alone (splits/val.bundle.json). The held-out test bundle is never opened. For each val game
// it keeps stage 1's rows (scripts/solver-dataset.ts gameRows, with conceded games), replays the game in the simulator
// (src/sim/replayCheck.ts checkGame, with the replay-only decks) and counts the rows whose turn ends before the first
// divergence. --check exits 1 and says why when the saved list is stale (an engine merge, a re-cut, a deck or simulator
// change that moves a game's clean turns). --max-games keeps the first N val games by date; there is no default cap.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENGINE_VERSION } from '../src/engine/policy';
import { normalizeGame, type Bundle } from '../src/library';
import { checkGame } from '../src/sim/replayCheck';
import { REPLAY_DECKS, replayDeckFor } from '../src/sim/replayDecks';
import { bareId, buildList, staleness, type GameCheck, type HeldoutList } from '../src/solver/heldout';
import { gameRows } from './solver-dataset';

const args = process.argv.slice(2);
const arg = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const dir = args[0];
const out = arg('out'), check = arg('check'), max = arg('max-games');
if (!dir || dir.startsWith('--') || !existsSync(join(dir, 'splits', 'val.bundle.json')) || (!out === !check)) {
  console.error('Usage: npx tsx scripts/heldout.ts <prepared dir> (--out heldout.json | --check heldout.json) [--max-games N]');
  process.exit(1);
}

const jsonl = (f: string) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const val = JSON.parse(readFileSync(join(dir, 'splits', 'val.bundle.json'), 'utf8')) as Bundle;
const meta = new Map<string, { playerDeck: string; opponentDeck: string; playerSimDeck?: string; opponentSimDeck?: string }>(
  jsonl(join(dir, 'games.jsonl')).map(r => [r.id, r]));
const floors = new Map<string, Record<string, number>>();
for (const r of jsonl(join(dir, 'decks.jsonl'))) floors.set(`${r.game}|${r.side}`, r.floor);

const games = val.games.map(normalizeGame);
const picked = max ? games.slice(0, Number(max)) : games;
const checks: GameCheck[] = [];
let simulated = 0;
for (const g of picked) {
  const id = bareId(g.id);
  const rowEndLines = gameRows(g, { includeConceded: true }).rows.map(r => r.endLine);
  const m = meta.get(id);
  const decks = m && [m.playerSimDeck ?? replayDeckFor(m.playerDeck), m.opponentSimDeck ?? replayDeckFor(m.opponentDeck)];
  if (!decks || !decks[0] || !decks[1]) { checks.push({ id, rowEndLines, simulated: false }); continue; }
  simulated++;
  // A game with no stage 1 rows can't be scored, so its replay is skipped (it isn't on the list's turns either way).
  if (!rowEndLines.length) { checks.push({ id, rowEndLines, simulated: true }); continue; }
  const r = checkGame({
    id, log: g.log, simDecks: [decks[0], decks[1]],
    floors: [floors.get(`${id}|player`) ?? {}, floors.get(`${id}|opponent`) ?? {}],
  });
  checks.push({ id, rowEndLines, simulated: true, divergenceLine: r.divergence?.line });
}

const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const dirty = git('status', '--porcelain', '--', 'src/sim') ? '+dirty' : '';
const list = await buildList(ENGINE_VERSION, checks, {
  registryDigest: createHash('sha256').update(JSON.stringify(REPLAY_DECKS)).digest('hex'),
  simCommit: git('rev-parse', 'HEAD') + dirty,
});

const scored = Object.keys(list.turns).length;
console.log(`${list.ids.length} val games, ${simulated} with both decks in the simulator, ${scored} scored `
  + `(${Object.values(list.turns).reduce((a, n) => a + n, 0)} clean stage 1 turns), ${list.fullyReplayed.length} of them replay fully`);
console.log(`Engine ${list.engineVersion}, hash ${list.hash}`);
if (scored < 30) console.log(`Fewer than 30 scored games: the gate will report "not enough games".`);

if (out) {
  writeFileSync(out, JSON.stringify(list, null, 1) + '\n');
  console.log(`Wrote ${out}`);
} else {
  const why = staleness(JSON.parse(readFileSync(check!, 'utf8')) as HeldoutList, list);
  if (why) { console.log(`${check} is stale: ${why}. Rebuild it with --out.`); process.exit(1); }
  console.log(`${check} is current.`);
}
