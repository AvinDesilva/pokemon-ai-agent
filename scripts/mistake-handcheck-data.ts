// Makes mistake-handcheck/turns.json for the hand-check page (mistake-handcheck/): the turns to check and their games' logs.
//
//   npx tsx scripts/mistake-handcheck-data.ts <handcheck-items.json> <prepared dir> [set name]
//
// The logs come from the fullbench dataset, which stays out of the repo (docs/fullbench-dataset.md), so turns.json is
// not committed. Then either load it on the site (signed in as an admin, at /handcheck; docs/hosting-aws.md, "The hand-check"),
// or build the single-file page: npx vite build -c vite.mistake-handcheck.config.ts (dist-mistake-handcheck/index.html).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [itemsFile, dir, set] = process.argv.slice(2);
if (!itemsFile || !dir) { console.error('Usage: npx tsx scripts/mistake-handcheck-data.ts <handcheck-items.json> <prepared dir> [set name]'); process.exit(1); }
const items = (JSON.parse(readFileSync(itemsFile, 'utf8')) as { n: number; game: string; seq: number; kind: string; arch: string }[]).sort((p, q) => p.n - q.n);
const logs: Record<string, string> = {};
for (const it of items) logs[it.game] ??= readFileSync(join(dir, 'logs', `${it.game}.txt`), 'utf8');
writeFileSync('mistake-handcheck/turns.json', JSON.stringify({ set, turns: items.map(({ n, game, seq, kind, arch }) => ({ n, game, seq, kind, arch })), logs }));
console.log(`${items.length} turns from ${Object.keys(logs).length} games`);
