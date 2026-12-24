// Builds the learned solver's stage 1 dataset (docs/solver-aws.md) from a Battle Review export (Battle logs → Export):
//
//   npx tsx scripts/solver-dataset.ts battle-review-export.json [--conceded] --out value.jsonl
//
// One JSONL row per rated turn: which of the user's turns it is, the features of the line the user chose
// (src/solver/encode.ts) and whether the user went on to win. Then: python3 solver/train/fit_value.py value.jsonl --out model.json
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { analyzeSaved } from '../src/engine/health';
import { ENGINE_VERSION, trainable } from '../src/engine/policy';
import { endingOf } from '../src/engine/winfit';
import { normalizeGame, type Bundle, type GameRecord } from '../src/library';
import { turnRequest } from '../src/solver/encode';

export interface DatasetRow {
  game: string;
  date: string;
  /** The user's own turn number (TurnReview.turn): 1 for their first turn. No two rows of a game share one. */
  turn: number;
  schema: number;
  engineVersion: number;
  features: string[];
  x: number[];
  won: 0 | 1;
}
export interface GameRows {
  /** The game's rows in turn order, each with the log line its turn ends on (1-based, before Pokemon Checkup). */
  rows: { row: DatasetRow; endLine: number }[];
  /** What was left out and why, with counts. */
  skipped: Record<string, number>;
}

/** The dataset's rows for one game: the only place that decides which turns stage 1 is fitted and scored on. */
export function gameRows(g: GameRecord, { includeConceded = false } = {}): GameRows {
  const out: GameRows = { rows: [], skipped: {} };
  const skip = (why: string) => { out.skipped[why] = (out.skipped[why] ?? 0) + 1; };
  // Each uncertain turn is checked on every board its doubt allows: one whose verdict is the same either way is kept.
  const a = analyzeSaved(g, { checkWorlds: true });
  if ('error' in a) { skip("games the engine couldn't read"); return out; }
  const winner = a.winner ?? g.winner;
  if (!winner) { skip('games with no result'); return out; }
  const ending = endingOf(a);
  if (ending === 'timeout' || (ending === 'conceded' && !includeConceded)) { skip(`games that ended by ${ending}`); return out; }
  const date = g.playedOn ?? g.addedAt.slice(0, 10);
  for (const r of a.reviews) {
    const req = turnRequest(a, r, ENGINE_VERSION);
    if (!req) { skip('Unrated turns'); continue; }
    // A board a TCG Live bug changed against the card rules isn't what real-life play can reach.
    if (r.liveBug) { skip('turns a TCG Live bug changed'); continue; }
    // A starting board the log leaves uncertain (which same-named copy got what) isn't trained on, unless every board
    // the doubt allows gives the same rating and best line (worlds.ts); the row is the replay's own board.
    if (!trainable(r)) { skip('turns whose board is uncertain'); continue; }
    out.rows.push({
      row: { game: g.id, date, turn: r.turn, schema: req.schema, engineVersion: req.engineVersion, features: req.features, x: req.lines[0].x, won: winner === a.user ? 1 : 0 },
      endLine: a.parsed.events[r.endEvent].line,
    });
  }
  return out;
}

function main() {
  const args = process.argv.slice(2);
  const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
  const file = args.find(a => !a.startsWith('--') && a !== out);
  const includeConceded = args.includes('--conceded');
  if (!file || !out) { console.error('Usage: npx tsx scripts/solver-dataset.ts <export.json> [--conceded] --out value.jsonl'); process.exit(1); }

  const b = JSON.parse(readFileSync(file, 'utf8')) as Bundle;
  if (b.schema !== 1 || !Array.isArray(b.games)) { console.error("That file isn't a Battle Review export."); process.exit(1); }

  const rows: string[] = [];
  const skipped: Record<string, number> = {};
  for (const g of b.games.map(normalizeGame)) {
    const r = gameRows(g, { includeConceded });
    for (const { row } of r.rows) rows.push(JSON.stringify(row));
    for (const [why, n] of Object.entries(r.skipped)) skipped[why] = (skipped[why] ?? 0) + n;
  }
  writeFileSync(out, rows.join('\n') + (rows.length ? '\n' : ''));
  console.log(`Wrote ${rows.length} turns to ${out}. Left out: ${JSON.stringify(skipped)}`);
}

// Only when run as a script: other scripts and the tests import gameRows.
// tsx also takes the path without its extension.
const entry = [process.argv[1], `${process.argv[1]}.ts`].find(f => existsSync(f) && statSync(f).isFile());
if (entry && import.meta.url === pathToFileURL(realpathSync(entry)).href) main();
