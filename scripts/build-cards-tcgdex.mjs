// Builds src/data/cards.json from TCGdex (https://tcgdex.dev): every English set in the Scarlet & Violet and
// Mega Evolution series. Free, no API key; the card data is MIT-licensed (github.com/tcgdex/cards-database).
//
// Usage:
//   node scripts/build-cards-tcgdex.mjs            fetch every set and write src/data/cards.json
//   node scripts/build-cards-tcgdex.mjs --offline  rebuild from the responses cached by the last run
//   node scripts/build-cards-tcgdex.mjs --out x.json  write somewhere else (to compare before replacing)
//   node scripts/build-cards-tcgdex.mjs --fallback old.json  fill blanks from that build instead of src/data/cards.json
//
// About 60 requests (100 cards each, one at a time). Responses are cached in scripts/.cache/tcgdex (not committed).
// TCGdex enters a new set's details over a few weeks, so fields it has left empty are filled from the previous
// src/data/cards.json (same card number and name), and scripts/card-fixes.json corrects its known errors.
// Check a new build against the old one with scripts/compare-cards.mjs before committing it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDb } from './tcgdex-shape.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const API = 'https://api.tcgdex.net/v2';
const SERIES = ['sv', 'me'];
// Not TCG Live sets: My First Battle is a starter product with its own simplified cards.
const SKIP = new Set(['mfb']);
const FIELDS = `id localId name category rarity hp types stage suffix evolveFrom retreat trainerType energyType effect
  abilities { type name effect } attacks { cost name effect damage } weaknesses { type value } resistances { type value }`;
const PAGE = 100;

const args = process.argv.slice(2);
const offline = args.includes('--offline');
const outArg = args.indexOf('--out');
const out = outArg >= 0 ? path.resolve(args[outArg + 1]) : path.join(here, '../src/data/cards.json');
const cacheDir = path.join(here, '.cache/tcgdex');
fs.mkdirSync(cacheDir, { recursive: true });

/**
 * GETs or POSTs JSON, caching the response. `check` throws on a body that's an error (a GraphQL error comes back as
 * HTTP 200), before it's cached, so --offline never replays a failure. Network errors and 5xx/429 are retried.
 */
async function get(name, url, init, check = () => {}) {
  const file = path.join(cacheDir, `${name}.json`);
  if (offline) {
    if (!fs.existsSync(file)) throw new Error(`--offline: no cached response for ${name}; run once without --offline`);
    const body = JSON.parse(fs.readFileSync(file, 'utf8'));
    check(body);
    return body;
  }
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch(url, { ...init, headers: { 'user-agent': 'battle-review-card-import', ...init?.headers } });
    } catch (e) {
      if (attempt >= 4) throw new Error(`${url}: ${e.message}`);
    }
    if (res?.ok) {
      const body = await res.json();
      check(body);
      fs.writeFileSync(file, JSON.stringify(body));
      return body;
    }
    if (res && (attempt >= 4 || (res.status < 500 && res.status !== 429))) throw new Error(`${url}: HTTP ${res.status}`);
    await new Promise(r => setTimeout(r, 1000 * 2 ** attempt));
  }
}

const gql = (name, query) => get(name, `${API}/graphql`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query }),
}, r => {
  if (r.errors?.length) throw new Error(`${name}: ${r.errors[0].message}`);
}).then(r => r.data);

const sets = [];
for (const s of SERIES) {
  const serie = await get(`serie-${s}`, `${API}/en/series/${s}`);
  for (const set of serie.sets) {
    if (SKIP.has(set.id)) continue;
    const cards = [];
    for (let page = 1; ; page++) {
      // The id filter matches by substring, so keep only this set's cards.
      const data = await gql(`cards-${set.id}-${page}`,
        `{ cards(filters: { id: "${set.id}-" }, pagination: { page: ${page}, count: ${PAGE} }) { ${FIELDS} set { id } } }`);
      cards.push(...data.cards.filter(c => c.set?.id === set.id));
      if (data.cards.length < PAGE) break;
    }
    if (cards.length < set.cardCount.total) console.warn(`${set.id}: got ${cards.length} of ${set.cardCount.total} cards`);
    sets.push([set.id, cards]);
  }
}
// When a log gives no set id, a name resolves to the first set that has it (src/engine/cards.ts). So main sets go first,
// newest first (the printing most likely in a Standard deck), then promos, Energy and anniversary sets.
// The series list each set in release order, sv before me.
const main = id => /^(sv|me)\d/.test(id);
sets.splice(0, sets.length, ...sets.filter(([id]) => main(id)).reverse(), ...sets.filter(([id]) => !main(id)));

// --fallback old.json fills blanks from another build (e.g. `git show main:src/data/cards.json`) instead of the current one.
const fbArg = args.indexOf('--fallback');
const current = fbArg >= 0 ? path.resolve(args[fbArg + 1]) : path.join(here, '../src/data/cards.json');
const fallback = fs.existsSync(current) ? JSON.parse(fs.readFileSync(current, 'utf8')) : undefined;
const fixes = JSON.parse(fs.readFileSync(path.join(here, 'card-fixes.json'), 'utf8'));
delete fixes._comment;
const { db, report } = buildDb(sets, { fixes, fallback });
fs.writeFileSync(out, JSON.stringify(db));
console.log(`${sets.length} sets, ${db.cards.length} unique cards, ${Object.keys(db.ids).length} ids -> ${path.relative(process.cwd(), out)}`);
if (report.fixed.length) console.log(`Fixed from card-fixes.json: ${report.fixed.join(', ')}`);
if (report.staleFixes.length) console.warn(`TCGdex already agrees with these fixes; remove them from card-fixes.json: ${report.staleFixes.join(', ')}`);
for (const [set, f] of Object.entries(report.filled)) console.log(`${set}: filled where TCGdex is still blank:`, f);
if (report.stages.length) console.log(`Stages filled where TCGdex has the card as a Basic with no evolves-from:\n  ${report.stages.join('\n  ')}`);
for (const [set, m] of Object.entries(report.missing)) {
  console.warn(`${set}: ${m.length} cards still incomplete in TCGdex, with nothing to fill them from:\n  ${m.slice(0, 10).join('\n  ')}${m.length > 10 ? '\n  ...' : ''}`);
}
