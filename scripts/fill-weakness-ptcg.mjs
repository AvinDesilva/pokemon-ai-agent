// Fills Weakness and Resistance that TCGdex left blank, from pokemon-tcg-data (github.com/PokemonTCG/pokemon-tcg-data,
// the source this app's card data came from before TCGdex). Only those two game facts are taken. TCGdex has no Weakness
// or Resistance for any Pokémon in Black Bolt and White Flare (sv10.5b, sv10.5w). The simulator's rules check found it
// (docs/simulator.md): Budew's Itchy Pollen did 10 to Genesect ex, which resists Grass.
//
//   node scripts/fill-weakness-ptcg.mjs [--offline]
//
// Patches src/data/cards.json in place, matching each card by set, number and name, and only where the card has
// neither Weakness nor Resistance (a Pokémon with none, like most Dragon types, stays that way: pokemon-tcg-data has none
// either). A later TCGdex build keeps the values: build-cards-tcgdex.mjs fills blank Weakness and Resistance from the
// previous cards.json. Responses are cached in scripts/.cache/ptcg (not committed).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, '../src/data/cards.json');
const cacheDir = path.join(here, '.cache/ptcg');
fs.mkdirSync(cacheDir, { recursive: true });
const offline = process.argv.includes('--offline');
/** Our set id (TCGdex) -> pokemon-tcg-data's. */
const SETS = { 'sv10.5b': 'zsv10pt5', 'sv10.5w': 'rsv10pt5' };
const TYPE = { Grass: 'G', Fire: 'R', Water: 'W', Lightning: 'L', Psychic: 'P', Fighting: 'F', Darkness: 'D', Metal: 'M', Fairy: 'Y', Dragon: 'N', Colorless: 'C' };

const db = JSON.parse(fs.readFileSync(file, 'utf8'));
let filled = 0, checked = 0;
const done = new Set();
for (const [ours, theirs] of Object.entries(SETS)) {
  const cache = path.join(cacheDir, `${theirs}.json`);
  if (!offline || !fs.existsSync(cache)) {
    const res = await fetch(`https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master/cards/en/${theirs}.json`);
    if (!res.ok) throw new Error(`${theirs}: HTTP ${res.status}`);
    fs.writeFileSync(cache, await res.text());
  }
  const byNumber = new Map(JSON.parse(fs.readFileSync(cache, 'utf8')).map(c => [String(c.number), c]));
  for (const [key, i] of Object.entries(db.ids)) {
    if (!key.startsWith(`${ours}-`)) continue;
    const c = db.cards[i];
    if (c.s !== 'P' || c.w || c.r || done.has(i)) continue;
    checked++;
    const t = byNumber.get(key.slice(ours.length + 1));
    if (!t || t.name.replace(/\s+(?=[♀♂])/g, '') !== c.n) continue;
    const w = t.weaknesses?.[0], r = t.resistances?.[0];
    if (!w && !r) continue;
    // Keep the field order of build-cards-tcgdex.mjs (w and r after pv).
    const out = {};
    for (const [k, v] of Object.entries(c)) {
      if (k === 'rc') { if (w) out.w = TYPE[w.type]; if (r) out.r = [TYPE[r.type], parseInt(r.value, 10)]; }
      out[k] = v;
    }
    db.cards[i] = out;
    done.add(i);
    filled++;
  }
}
const credit = '; Weakness and Resistance for sv10.5b and sv10.5w from pokemon-tcg-data (github.com/PokemonTCG/pokemon-tcg-data)';
if (filled && !db.source.includes('pokemon-tcg-data')) db.source += credit;
fs.writeFileSync(file, JSON.stringify(db));
console.log(`Filled Weakness/Resistance on ${filled} of ${checked} Pokémon that had neither.`);
