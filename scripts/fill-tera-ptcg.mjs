// Marks Tera Pokémon (`tera: true`) in src/data/cards.json, from pokemon-tcg-data
// (github.com/PokemonTCG/pokemon-tcg-data). TCGdex gives no sign of them: it drops the Tera rule ("As long as this Pokémon
// is on your Bench, prevent all damage done to this Pokémon by attacks"). Only that one game fact is taken.
//
//   node scripts/fill-tera-ptcg.mjs [--offline]
//
// The mark is per card, not per name: Charizard ex, Greninja ex, Pikachu ex and others have Tera and plain versions. Each
// card is matched by set, number and name; then every printing with the same name, HP, type and attacks gets the mark too
// (promos pokemon-tcg-data lacks, and the one Terapagos ex it forgot to mark, sv8pt5-92). It patches cards.json in
// place. A later TCGdex build keeps the marks (tcgdex-shape.mjs), but run this again after a new set is imported.
// Responses are cached in scripts/.cache/ptcg (not committed).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentKey, ordered } from './tcgdex-shape.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, '../src/data/cards.json');
const cacheDir = path.join(here, '.cache/ptcg');
fs.mkdirSync(cacheDir, { recursive: true });
const offline = process.argv.includes('--offline');

/** Our set id (TCGdex) -> pokemon-tcg-data's: sv06.5 -> sv6pt5. */
const OTHER = { 'sv10.5b': 'zsv10pt5', 'sv10.5w': 'rsv10pt5', '30th': 'me55', svp: 'svp' };
const theirs = set => {
  const m = /^(sv|me)(\d+)(\.5)?$/.exec(set);
  return OTHER[set] ?? (m ? `${m[1]}${+m[2]}${m[3] ? 'pt5' : ''}` : undefined);
};
const name = n => n.replace(/\s+(?=[♀♂])/g, '');

const db = JSON.parse(fs.readFileSync(file, 'utf8'));
const tera = new Set(); // contentKey of every card marked there
const unknown = []; // sets pokemon-tcg-data doesn't have
for (const set of db.sets) {
  const id = theirs(set);
  if (!id) continue;
  const cache = path.join(cacheDir, `${id}.json`);
  if (!offline || !fs.existsSync(cache)) {
    const res = await fetch(`https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master/cards/en/${id}.json`);
    if (res.status === 404) { unknown.push(set); continue; }
    if (!res.ok) throw new Error(`${id}: HTTP ${res.status}`);
    fs.writeFileSync(cache, await res.text());
  }
  for (const t of JSON.parse(fs.readFileSync(cache, 'utf8'))) {
    if (!t.subtypes?.includes('Tera')) continue;
    const c = db.cards[db.ids[`${set}-${t.number}`]];
    if (c?.s === 'P' && c.n === name(t.name)) tera.add(contentKey(c));
    else console.warn(`${set}-${t.number}: no ${t.name} there`);
  }
}
const names = new Set();
let marked = 0;
db.cards = db.cards.map(c => {
  if (c.s !== 'P' || !tera.has(contentKey(c))) return c;
  marked++;
  names.add(c.n);
  return ordered({ ...c, tera: true });
});
const credit = '; Tera marks from pokemon-tcg-data (scripts/fill-tera-ptcg.mjs)';
if (marked && !db.source.includes(credit)) db.source += credit;
fs.writeFileSync(file, JSON.stringify(db));
console.log(`${marked} cards marked Tera (${names.size} names).${unknown.length ? ` Not in pokemon-tcg-data: ${unknown.join(', ')}.` : ''}`);
