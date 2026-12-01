// Builds src/data/legality.json: each set's release date and every card's regulation mark, from a checkout of TCGdex's
// cards-database (github.com/tcgdex/cards-database, MIT licence), the source the TCGdex API serves. src/meta/legality.ts
// reads it to tell which cards were Standard-legal on a given date.
//
// Usage:
//   git clone --depth 1 --filter=blob:none --sparse https://github.com/tcgdex/cards-database.git /tmp/tcgdex
//   git -C /tmp/tcgdex sparse-checkout set "data/Scarlet & Violet" "data/Mega Evolution"
//   node scripts/build-legality.mjs /tmp/tcgdex [--out file]
//
// The card files are TypeScript; this reads them as text (two fields, by pattern) and never runs them.
// Only the sets in src/data/cards.json are written, so run it after a card re-import that adds a set.
// Shape: { sets: { "me01": { released: "2025-09-26", mark: "I", marks: { "H": ["12", "88"] } } } }
//   mark:  the regulation mark most of the set's cards carry
//   marks: card numbers (as in the cards.json key) carrying another mark, or "-" for none (Basic Energy, classic reprints)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cardKey } from './tcgdex-shape.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const root = args[0];
if (!root || root.startsWith('--')) throw new Error('Usage: node scripts/build-legality.mjs <cards-database checkout> [--out file]');
const outArg = args.indexOf('--out');
const out = outArg >= 0 ? path.resolve(args[outArg + 1]) : path.join(here, '../src/data/legality.json');
const SERIES = ['Scarlet & Violet', 'Mega Evolution'];

const wanted = new Set(JSON.parse(fs.readFileSync(path.join(here, '../src/data/cards.json'), 'utf8')).sets);
const field = (src, name) => src.match(new RegExp(`\\b${name}:\\s*['"]([^'"]+)['"]`))?.[1];

const sets = {};
for (const series of SERIES) {
  const dir = path.join(root, 'data', series);
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.ts')).sort()) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    const id = field(src, 'id');
    if (!id || !wanted.has(id)) continue;
    const released = field(src, 'releaseDate');
    const cardsDir = path.join(dir, f.slice(0, -3));
    const byMark = {};
    for (const c of fs.readdirSync(cardsDir).filter(c => c.endsWith('.ts'))) {
      // Upper case: the data has a few lower-case marks (mep-51 "j"), and legality compares marks as letters.
      const mark = field(fs.readFileSync(path.join(cardsDir, c), 'utf8'), 'regulationMark')?.toUpperCase() ?? '-';
      const num = cardKey(id, c.slice(0, -3)).slice(id.length + 1);
      (byMark[mark] ??= []).push(num);
    }
    const [mark] = Object.entries(byMark).sort((a, b) => b[1].length - a[1].length)[0] ?? ['-'];
    const marks = Object.fromEntries(Object.entries(byMark).filter(([m]) => m !== mark)
      .map(([m, nums]) => [m, nums.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))]));
    sets[id] = { released, mark, ...(Object.keys(marks).length ? { marks } : {}) };
  }
}
const missing = [...wanted].filter(s => !sets[s]);
if (missing.length) console.warn(`Not found in the checkout: ${missing.join(', ')}`);
const db = {
  source: 'TCGdex cards-database (github.com/tcgdex/cards-database), MIT License, Copyright (c) 2021 TCGdex; see src/data/LICENSE-tcgdex.txt',
  sets: Object.fromEntries(Object.entries(sets).sort(([, a], [, b]) => (a.released ?? '').localeCompare(b.released ?? ''))),
};
// One set per line, so a re-import's diff shows which sets changed.
const lines = Object.entries(db.sets).map(([id, v]) => `  ${JSON.stringify(id)}: ${JSON.stringify(v)}`);
fs.writeFileSync(out, `{\n "source": ${JSON.stringify(db.source)},\n "sets": {\n${lines.join(',\n')}\n }\n}\n`);
console.log(`${Object.keys(sets).length} sets -> ${path.relative(process.cwd(), out)}`);
