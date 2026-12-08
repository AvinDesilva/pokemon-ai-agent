// Adds cards from before Scarlet & Violet that real logs still name (older-format games, Expanded): Battle VIP Pass,
// Double Turbo Energy, Mew V... Without them the review can't read what those cards do; with their text, the engine's
// effect reader works them out like any other card (src/engine/effects.ts), and the simulator plays them by the
// matching effect where one exists (src/sim/aliases.ts).
//
//   node scripts/import-legacy-ptcg.mjs <prepared dir> [--offline] [--dry]
//
// Takes the card names in <prepared dir>/decks.jsonl (the fullbench crawl) that src/data/cards.json doesn't have, finds
// each one's latest printing in pokemon-tcg-data's Sword & Shield and Sun & Moon sets, and adds it in the same compact shape,
// keyed by pokemon-tcg-data's set id and number (`swsh9-132`). Not Standard-legal: legality.json doesn't list them.
// Responses are cached in scripts/.cache/ptcg (not committed).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toCompact } from './tcgdex-shape.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, '../src/data/cards.json');
const cacheDir = path.join(here, '.cache/ptcg');
fs.mkdirSync(cacheDir, { recursive: true });
const args = process.argv.slice(2);
const dir = args.find(a => !a.startsWith('--'));
if (!dir) { console.error('usage: node scripts/import-legacy-ptcg.mjs <prepared dir> [--offline] [--dry]'); process.exit(1); }
const offline = args.includes('--offline');
const dry = args.includes('--dry');

const db = JSON.parse(fs.readFileSync(file, 'utf8'));
const key = n => n.replace(/\s+(?=[♀♂])/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const have = new Set(db.cards.map(c => key(c.n)));
const wanted = new Set();
for (const line of fs.readFileSync(path.join(dir, 'decks.jsonl'), 'utf8').split('\n')) {
  if (!line.trim()) continue;
  for (const n of Object.keys(JSON.parse(line).floor ?? {})) if (!have.has(key(n))) wanted.add(key(n));
}

async function json(url, cacheName) {
  const cache = path.join(cacheDir, cacheName);
  if (!offline || !fs.existsSync(cache)) {
    const res = await fetch(url);
    if (!res.ok) return null;
    fs.writeFileSync(cache, await res.text());
  }
  return JSON.parse(fs.readFileSync(cache, 'utf8'));
}

// Sword & Shield, then Sun & Moon era sets, newest first, so the latest printing wins (main sets before galleries).
const sets = (await json('https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master/sets/en.json', 'sets.json'))
  .filter(s => /^(Sword & Shield|Sun & Moon)$/.test(s.series) && !/(gg|tg)$/.test(s.id))
  .sort((a, b) => b.releaseDate.localeCompare(a.releaseDate));

/** pokemon-tcg-data's card in the shape toCompact reads (TCGdex's). */
function asTcgdex(c) {
  const stage = c.subtypes?.includes('Stage 2') ? 'Stage2' : c.subtypes?.includes('Stage 1') ? 'Stage1' : 'Basic';
  const effect = [...(c.rules ?? []).filter(r => !/^(Pokémon (V|VMAX|VSTAR|GX|EX)|ACE SPEC|Radiant Pokémon) rule|^You may play only 1|^You may play any number|^This card stays in play|^Attach a Pokémon Tool|^You may play as many Item/i.test(r))].join(' ');
  if (c.supertype === 'Pokémon') {
    return {
      category: 'Pokemon', name: c.name, hp: c.hp, types: c.types, stage, evolveFrom: c.evolvesFrom,
      weaknesses: c.weaknesses?.map(w => ({ type: w.type, value: w.value })), resistances: c.resistances?.map(r => ({ type: r.type, value: r.value })),
      retreat: c.convertedRetreatCost ?? 0,
      abilities: c.abilities?.map(a => ({ name: a.name, effect: a.text })),
      attacks: c.attacks?.map(a => ({ name: a.name, cost: a.cost?.filter(x => x !== 'Free'), damage: a.damage || undefined, effect: a.text })),
    };
  }
  if (c.supertype === 'Trainer') {
    const t = c.subtypes?.includes('Supporter') ? 'Supporter' : c.subtypes?.includes('Stadium') ? 'Stadium' : c.subtypes?.includes('Pokémon Tool') ? 'Tool' : 'Item';
    return { category: 'Trainer', name: c.name, trainerType: t, rarity: c.subtypes?.includes('ACE SPEC') ? 'ACE SPEC' : c.rarity, effect };
  }
  return { category: 'Energy', name: c.name, effect };
}

const added = [];
for (const s of sets) {
  if (!wanted.size) break;
  const cards = await json(`https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master/cards/en/${s.id}.json`, `${s.id}.json`);
  if (!cards) continue;
  for (const c of cards) {
    const k = key(c.name);
    if (!wanted.has(k)) continue;
    wanted.delete(k);
    const id = `${s.id}-${c.number}`;
    db.ids[id] = db.cards.push(toCompact(asTcgdex(c))) - 1;
    added.push(`${c.name} (${id})`);
  }
}
const credit = '; cards from before Scarlet & Violet that logs still name from pokemon-tcg-data (scripts/import-legacy-ptcg.mjs)';
if (added.length && !db.source.includes('import-legacy-ptcg')) db.source += credit;
if (!dry) fs.writeFileSync(file, JSON.stringify(db));
console.log(`Added ${added.length}: ${added.join(', ')}`);
if (wanted.size) console.log(`Not found in Sword & Shield or Sun & Moon sets (${wanted.size}): ${[...wanted].join(', ')}`);
