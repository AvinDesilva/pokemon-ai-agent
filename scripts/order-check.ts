// The order check on fullbench training games (docs/turn-order-and-resources-plan.md, Part 1 step 2):
//
//   npx tsx scripts/order-check.ts <prepared dir> [--games N] [--shard i/n] [--json out.json]
//   npx tsx scripts/order-check.ts --merge out.json part1.json part2.json ...
//
// --shard i/n checks every n-th game from the i-th (1-based), so shards can run side by side; --merge adds their JSON.
//
// Reads only the value model's training games (splits/train.bundle.json) less the engine regression set
// (splits/engine-test.json). The held-out test bundle is never read. fullbench games have no saved deck list, so the
// sampled draws come from a list the meta guesser completes (src/meta/guess.ts) from the uploader's cards seen so far.
// Its meta lists are built from the other training games' deck floors (decks.jsonl), dated no later than the game, one
// list per deck name: each card at the most copies any one game showed, trimmed or padded to 60.
//
// Reports how deep the search went, how long it took, how often a note would show, and the ship gate (plan, Decisions
// 7): of the turns where the engine says the order was worth more than 60 points, how often the player's order was the
// engine's.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyze } from '../src/engine/analyze';
import { keyOf } from '../src/engine/order';
import { buildMeta, type MetaList } from '../src/meta/meta';
import { ORDER } from '../src/engine/order';

const args = process.argv.slice(2);
const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const jsonOut = opt('--json'), maxGames = Number(opt('--games') ?? Infinity), shard = opt('--shard');
const merging = args.includes('--merge');
const dir = merging ? '' : args.find(a => !a.startsWith('--') && a !== jsonOut && a !== opt('--games') && a !== shard) ?? '';
if (!dir && !merging) { console.error('Usage: npx tsx scripts/order-check.ts <prepared dir> [--games N] [--json out.json]'); process.exit(1); }

const res = {
  games: 0, turnsChecked: 0, skipped: {} as Record<string, number>, depth: {} as Record<string, number>,
  show: { note: 0, detail: 0, none: 0 }, playedFirst: { commit: 0, reveal: 0 },
  gate: { flagged: 0, followed: 0, waitFlagged: 0, drewFirst: 0 },
  msPerGame: [] as number[], slow: [] as string[], examples: [] as string[], disagree: [] as string[],
};
if (merging) {
  const parts = args.filter(a => a.endsWith('.json') && a !== jsonOut).map(f => JSON.parse(readFileSync(f, 'utf8')) as typeof res);
  for (const p of parts) {
    res.games += p.games; res.turnsChecked += p.turnsChecked; res.msPerGame.push(...p.msPerGame);
    for (const [k, v] of Object.entries(p.skipped)) res.skipped[k] = (res.skipped[k] ?? 0) + v;
    for (const [k, v] of Object.entries(p.depth)) res.depth[k] = (res.depth[k] ?? 0) + v;
    for (const k of ['note', 'detail', 'none'] as const) res.show[k] += p.show[k];
    for (const k of ['commit', 'reveal'] as const) res.playedFirst[k] += p.playedFirst[k];
    for (const k of ['flagged', 'followed', 'waitFlagged', 'drewFirst'] as const) res.gate[k] += p.gate[k];
    res.examples.push(...p.examples); res.slow.push(...p.slow); res.disagree.push(...p.disagree);
  }
} else {
  const testIds = new Set(JSON.parse(readFileSync(join(dir, 'splits', 'engine-test.json'), 'utf8')) as string[]);
  const bundle = JSON.parse(readFileSync(join(dir, 'splits', 'train.bundle.json'), 'utf8')) as { games: { id: string; log: string; playedOn: string }[] };
  const games = bundle.games.map(g => ({ ...g, id: g.id.replace(/^fullbench-/, '') })).filter(g => !testIds.has(g.id)).slice(0, maxGames)
    .filter((_, n) => { if (!shard) return true; const [a, b] = shard.split('/').map(Number); return n % b === a - 1; });
  const trainIds = new Set(bundle.games.map(g => g.id.replace(/^fullbench-/, '')).filter(id => !testIds.has(id)));

  interface Floor { game: string; date: string; deck: string; floor: Record<string, number> }
  const floors = readFileSync(join(dir, 'decks.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l) as Floor).filter(f => trainIds.has(f.game) && f.deck);

  const isBasicEnergy = (n: string) => /^Basic \w+ Energy$/.test(n);
  /** One 60-card list per deck name from the floors of other games up to `date`. */
  function metaLists(game: string, date: string): MetaList[] {
    const by = new Map<string, Floor[]>();
    for (const f of floors) if (f.game !== game && f.date <= date) by.set(f.deck, [...(by.get(f.deck) ?? []), f]);
    const out: MetaList[] = [];
    for (const [deck, fs] of by) {
      const most: Record<string, number> = {}, games: Record<string, number> = {};
      for (const f of fs) for (const [c, n] of Object.entries(f.floor)) { most[c] = Math.max(most[c] ?? 0, n); games[c] = (games[c] ?? 0) + 1; }
      let cards = Object.entries(most).sort((a, b) => games[b[0]] - games[a[0]]).flatMap(([c, n]) => Array<string>(n).fill(c));
      if (cards.length > 60) cards = cards.slice(0, 60);
      const energy = Object.keys(most).filter(isBasicEnergy).sort((a, b) => most[b] - most[a])[0];
      while (cards.length < 60 && energy) cards.push(energy);
      const keys = cards.map(keyOf);
      if (keys.length !== 60 || keys.some(k => !k)) continue;
      out.push({ date: fs.map(f => f.date).sort().at(-1)!, cards: keys as string[], deck, weight: fs.length });
    }
    return out;
  }

  const bump = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };

  for (const g of games) {
    const meta = buildMeta(metaLists(g.id, g.playedOn), { date: g.playedOn });
    const t0 = performance.now();
    const a = analyze(g.log, '', false, { order: { meta } });
    res.msPerGame.push(Math.round(performance.now() - t0));
    if (res.msPerGame.at(-1)! > 60_000) res.slow.push(`${g.id}: ${Math.round(res.msPerGame.at(-1)! / 1000)} s`);
    if ('error' in a) continue;
    res.games++;
    for (const r of a.reviews) {
      if (r.orderSkipped) bump(res.skipped, r.orderSkipped);
      const o = r.order;
      if (!o) continue;
      res.turnsChecked++;
      bump(res.depth, String(o.depth));
      res.show[o.show]++;
      res.playedFirst[o.playedFirst]++;
      const where = `${g.id} half-turn ${r.seq}: ${o.playedFirst} first, value ${o.value} (depth ${o.depth})`;
      if (Math.abs(o.value) > ORDER.note) {
        res.gate.flagged++;
        if (o.followed) res.gate.followed++;
        else if (res.disagree.length < 40) res.disagree.push(`${where}: ${o.text ?? ''}`);
      }
      if (o.value > ORDER.note) { res.gate.waitFlagged++; if (o.playedFirst === 'reveal') res.gate.drewFirst++; }
      if (o.text && res.examples.length < 25) res.examples.push(`${where}: ${o.text}`);
    }
    process.stderr.write(`\r${res.games}/${games.length}`);
  }

}

const ms = [...res.msPerGame].sort((a, b) => a - b);
const pct = (n: number, d: number) => `${n} of ${d} (${((100 * n) / Math.max(1, d)).toFixed(1)}%)`;
console.log(`\nTraining games: ${res.games} (engine-test and the held-out test bundle left out)`);
console.log(`Turns checked: ${res.turnsChecked}; skipped: ${JSON.stringify(res.skipped)}`);
console.log(`Played first: ${JSON.stringify(res.playedFirst)}`);
console.log(`Depth stopped at: ${JSON.stringify(res.depth)}`);
console.log(`Would show: note (>${ORDER.note}) ${res.show.note}, detail only ${res.show.detail}, nothing ${res.show.none}`);
console.log(`Gate: engine's order followed on ${pct(res.gate.followed, res.gate.flagged)} turns flagged over ${ORDER.note} points (ship needs 50%)`);
console.log(`  turns where waiting was worth over ${ORDER.note}: the player drew first on ${pct(res.gate.drewFirst, res.gate.waitFlagged)}`);
console.log(`Time per game (review + order check): median ${ms[Math.floor(ms.length / 2)] ?? 0} ms, 90th ${ms[Math.floor(ms.length * 0.9)] ?? 0} ms, max ${ms.at(-1) ?? 0} ms`);
console.log(`Games over a minute: ${JSON.stringify(res.slow)}`);
console.log('Examples:', JSON.stringify(res.examples, null, 1));
console.log('Disagreeing flagged turns:', JSON.stringify(res.disagree, null, 1));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(res, null, 1));
