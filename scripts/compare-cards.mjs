// Compares two builds of cards.json card by card, so a new source or a re-import can be checked before it replaces the old one.
// Usage: node scripts/compare-cards.mjs old.json new.json [--examples 3]
// Old pokemon-tcg-data ids ("sv6pt5-64") are mapped to TCGdex keys ("sv06.5-64"); a set that maps to nothing is listed.
import fs from 'node:fs';
import { legacyKey } from './tcgdex-shape.mjs';

const [oldFile, newFile] = process.argv.slice(2);
if (!oldFile || !newFile) { console.error('usage: compare-cards.mjs old.json new.json'); process.exit(1); }
const ex = +(process.argv[process.argv.indexOf('--examples') + 1] || 3) || 3;
// Fields the engine doesn't read (x: rule-box text, which TCGdex doesn't have).
const IGNORE = new Set(['x']);
// Text that differs only in spacing or quote marks counts as the same.
const canon = v => JSON.stringify(v, (_, x) => (typeof x === 'string' ? x.replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim() : x));
const strip = o => Object.fromEntries(Object.entries(o).filter(([k]) => !IGNORE.has(k)));
const A = JSON.parse(fs.readFileSync(oldFile, 'utf8'));
const B = JSON.parse(fs.readFileSync(newFile, 'utf8'));

const toKey = legacyKey;

const diffs = new Map(); // field -> [count, examples]
const note = (field, id, a, b) => {
  const d = diffs.get(field) ?? [0, []];
  d[0]++;
  if (d[1].length < ex) d[1].push(`${id}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
  diffs.set(field, d);
};
function walk(id, a, b, p) {
  if (canon(a) === canon(b)) return;
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) walk(id, a[k], b[k], p ? `${p}.${k}` : k);
  } else if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && typeof a[0] === 'object') {
    a.forEach((x, i) => walk(id, x, b[i], `${p}[]`));
  } else note(p, id, a, b);
}

let same = 0; let compared = 0;
const missing = new Map(); // old set -> count of ids with no match
const nameOnly = [];
for (const [id, i] of Object.entries(A.ids)) {
  const j = B.ids[toKey(id)];
  const set = id.slice(0, id.lastIndexOf('-'));
  if (j === undefined) { missing.set(set, (missing.get(set) ?? 0) + 1); continue; }
  const a = strip(A.cards[i]); const b = strip(B.cards[j]);
  compared++;
  if (a.n !== b.n) { nameOnly.push(`${id}: ${a.n} -> ${b.n}`); continue; }
  if (canon(a) === canon(b)) same++;
  else walk(id, a, b, '');
}
const oldKeys = new Set(Object.keys(A.ids).map(toKey));
const added = new Map();
for (const k of Object.keys(B.ids)) if (!oldKeys.has(k)) { const s = k.slice(0, k.lastIndexOf('-')); added.set(s, (added.get(s) ?? 0) + 1); }

console.log(`${compared} ids in both; ${same} identical, ${compared - same - nameOnly.length} differ, ${nameOnly.length} have a different name.`);
console.log('Only in old (by set):', Object.fromEntries(missing));
console.log('Only in new (by set):', Object.fromEntries(added));
if (nameOnly.length) console.log('Different name:\n ', nameOnly.slice(0, 10 * ex).join('\n  '));
for (const [f, [n, xs]] of [...diffs].sort((x, y) => y[1][0] - x[1][0])) console.log(`\n${f}: ${n}\n  ${xs.join('\n  ')}`);
