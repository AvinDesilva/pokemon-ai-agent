// Builds the learned solver's stage 1 dataset (docs/solver-aws.md) from a Battle Review export (Battle logs → Export):
//
//   npx tsx scripts/solver-dataset.ts battle-review-export.json [--conceded] --out value.jsonl
//
// One JSONL row per rated turn: the features of the line the user chose (src/solver/encode.ts) and whether the user went
// on to win. Then: python3 solver/train/fit_value.py value.jsonl --out model.json
import { readFileSync, writeFileSync } from 'node:fs';
import { analyzeSaved } from '../src/engine/health';
import { ENGINE_VERSION, trainable } from '../src/engine/policy';
import { endingOf } from '../src/engine/winfit';
import { normalizeGame, type Bundle } from '../src/library';
import { turnRequest } from '../src/solver/encode';

const args = process.argv.slice(2);
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
const file = args.find(a => !a.startsWith('--') && a !== out);
const includeConceded = args.includes('--conceded');
if (!file || !out) { console.error('Usage: npx tsx scripts/solver-dataset.ts <export.json> [--conceded] --out value.jsonl'); process.exit(1); }

const b = JSON.parse(readFileSync(file, 'utf8')) as Bundle;
if (b.schema !== 1 || !Array.isArray(b.games)) { console.error("That file isn't a Battle Review export."); process.exit(1); }

const rows: string[] = [];
const skipped: Record<string, number> = {};
const skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
for (const g of b.games.map(normalizeGame)) {
  // Each uncertain turn is checked on every board its doubt allows: one whose verdict is the same either way is kept.
  const a = analyzeSaved(g, { checkWorlds: true });
  if ('error' in a) { skip("games the engine couldn't read"); continue; }
  const winner = a.winner ?? g.winner;
  if (!winner) { skip('games with no result'); continue; }
  const ending = endingOf(a);
  if (ending === 'timeout' || (ending === 'conceded' && !includeConceded)) { skip(`games that ended by ${ending}`); continue; }
  const date = g.playedOn ?? g.addedAt.slice(0, 10);
  for (const r of a.reviews) {
    const req = turnRequest(a, r, ENGINE_VERSION);
    if (!req) { skip('Unrated turns'); continue; }
    // A board a TCG Live bug changed against the card rules isn't what real-life play can reach.
    if (r.liveBug) { skip('turns a TCG Live bug changed'); continue; }
    // A starting board the log leaves uncertain (which same-named copy got what) isn't trained on, unless every board
    // the doubt allows gives the same rating and best line (worlds.ts); the row is the replay's own board.
    if (!trainable(r)) { skip('turns whose board is uncertain'); continue; }
    rows.push(JSON.stringify({ game: g.id, date, schema: req.schema, engineVersion: req.engineVersion, features: req.features, x: req.lines[0].x, won: winner === a.user ? 1 : 0 }));
  }
}
writeFileSync(out, rows.join('\n') + (rows.length ? '\n' : ''));
console.log(`Wrote ${rows.length} turns to ${out}. Left out: ${JSON.stringify(skipped)}`);
