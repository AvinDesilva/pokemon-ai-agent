// Builds src/data/cards.json from a local clone of github.com/PokemonTCG/pokemon-tcg-data
// Usage: node scripts/build-cards.mjs /path/to/pokemon-tcg-data
// Keeps only Scarlet & Violet (sv*, svp, sve) and Mega Evolution (me*) sets, and only the
// fields the engine uses (no images).
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
if (!root) { console.error('pass the pokemon-tcg-data folder'); process.exit(1); }
const dir = path.join(root, 'cards', 'en');
const files = fs.readdirSync(dir).filter(f => /^(sv|me)/.test(f)).sort();
const TYPE = { Grass: 'G', Fire: 'R', Water: 'W', Lightning: 'L', Psychic: 'P', Fighting: 'F', Darkness: 'D', Metal: 'M', Fairy: 'Y', Dragon: 'N', Colorless: 'C' };
const GENERIC = /^(You may play only 1|You may play any number|Pokémon ex rule|Pokémon V rule|Pokémon VSTAR|ACE SPEC|Tera:|Mega Evolution ex Rule|Attach a Pokémon Tool|You may attach any number)/i;

const cards = [];          // unique cards
const sig = new Map();     // signature -> index
const ids = {};            // set-number -> index

for (const f of files) {
  const set = f.replace('.json', '');
  for (const c of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))) {
    const sub = c.subtypes ?? [];
    let o;
    if (c.supertype === 'Pokémon') {
      const rules = (c.rules ?? []).join(' ');
      const pv = /Mega Evolution ex Rule|3 Prize/i.test(rules) ? 3 : /Prize cards|ex rule|V rule/i.test(rules) || sub.includes('ex') || sub.includes('V') ? 2 : 1;
      o = {
        n: c.name, s: 'P', hp: +c.hp || 0,
        ty: (c.types ?? []).map(t => TYPE[t] ?? 'C').join(''),
        st: sub.includes('Stage 2') ? 2 : sub.includes('Stage 1') ? 1 : 0,
        ef: c.evolvesFrom ?? undefined,
        pv,
        w: c.weaknesses?.[0] ? TYPE[c.weaknesses[0].type] : undefined,
        r: c.resistances?.[0] ? [TYPE[c.resistances[0].type], parseInt(c.resistances[0].value, 10)] : undefined,
        rc: (c.retreatCost ?? []).length,
        ab: c.abilities?.length ? c.abilities.map(a => ({ n: a.name, t: a.text })) : undefined,
        at: (c.attacks ?? []).map(a => ({ n: a.name, c: (a.cost ?? []).map(t => TYPE[t] ?? 'C').join(''), d: a.damage ?? '', t: a.text || undefined })),
        x: (c.rules ?? []).filter(r => !GENERIC.test(r)).join(' ') || undefined,
      };
    } else if (c.supertype === 'Trainer') {
      o = { n: c.name, s: 'T', k: sub.find(s => ['Supporter', 'Item', 'Pokémon Tool', 'Stadium'].includes(s)) ?? 'Item', ace: sub.includes('ACE SPEC') || undefined, t: (c.rules ?? []).filter(r => !GENERIC.test(r)).join(' ') };
    } else {
      o = { n: c.name, s: 'E', k: sub.includes('Basic') ? 'Basic' : 'Special', t: (c.rules ?? []).filter(r => !GENERIC.test(r)).join(' ') || undefined };
    }
    const key = JSON.stringify(o);
    let i = sig.get(key);
    if (i === undefined) { i = cards.length; cards.push(o); sig.set(key, i); }
    ids[`${set}-${c.number}`] = i;
  }
}
const out = { source: 'github.com/PokemonTCG/pokemon-tcg-data', sets: files.map(f => f.replace('.json', '')), cards, ids };
fs.writeFileSync(new URL('../src/data/cards.json', import.meta.url), JSON.stringify(out));
console.log(files.length, 'sets,', cards.length, 'unique cards,', Object.keys(ids).length, 'ids');
