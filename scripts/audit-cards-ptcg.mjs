// Checks src/data/cards.json (built from TCGdex) against pokemon-tcg-data card by card, for the game facts the engine
// and the simulator use: HP, type, stage, Weakness, Resistance, Retreat Cost, attack names, costs and damage, Ability
// names. The simulator's rules check found TCGdex had no Weakness or Resistance for Black Bolt and White Flare; this
// looks for any other gap or disagreement of that kind.
//
//   node scripts/audit-cards-ptcg.mjs [--offline] [--out report.md]
//
// Read-only: it changes nothing. Responses are cached in scripts/.cache/ptcg (not committed).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const db = JSON.parse(fs.readFileSync(path.join(here, '../src/data/cards.json'), 'utf8'));
const cacheDir = path.join(here, '.cache/ptcg');
fs.mkdirSync(cacheDir, { recursive: true });
const offline = process.argv.includes('--offline');
const outAt = process.argv.indexOf('--out');

/** Our set id (TCGdex) -> pokemon-tcg-data's. */
const SETS = {
  sv01: 'sv1', sv02: 'sv2', sv03: 'sv3', 'sv03.5': 'sv3pt5', sv04: 'sv4', 'sv04.5': 'sv4pt5', sv05: 'sv5', sv06: 'sv6',
  'sv06.5': 'sv6pt5', sv07: 'sv7', sv08: 'sv8', 'sv08.5': 'sv8pt5', sv09: 'sv9', sv10: 'sv10', 'sv10.5b': 'zsv10pt5',
  'sv10.5w': 'rsv10pt5', me01: 'me1', me02: 'me2', 'me02.5': 'me2pt5', me03: 'me3', me04: 'me4', me05: 'me5', me06: 'me6',
  svp: 'svp', sve: 'sve', '30th': 'me55', '30th-c': 'me55c',
};
const TYPE = { Grass: 'G', Fire: 'R', Water: 'W', Lightning: 'L', Psychic: 'P', Fighting: 'F', Darkness: 'D', Metal: 'M', Fairy: 'Y', Dragon: 'N', Colorless: 'C' };
const STAGE = { Basic: 0, 'Stage 1': 1, 'Stage 2': 2 };
const norm = n => n.replace(/\s+(?=[♀♂])/g, '').replace(/[’]/g, "'");

async function load(id) {
  const cache = path.join(cacheDir, `${id}.json`);
  if (!offline || !fs.existsSync(cache)) {
    const res = await fetch(`https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master/cards/en/${id}.json`);
    if (!res.ok) return null;
    fs.writeFileSync(cache, await res.text());
  }
  return JSON.parse(fs.readFileSync(cache, 'utf8'));
}

const issues = new Map(); // field -> [line]
const add = (field, line) => { if (!issues.has(field)) issues.set(field, []); issues.get(field).push(line); };
let compared = 0, missing = 0;
const missingSets = [];
for (const [ours, theirs] of Object.entries(SETS)) {
  const cards = await load(theirs);
  if (!cards) { missingSets.push(`${ours} (${theirs})`); continue; }
  const byNumber = new Map(cards.map(c => [String(c.number), c]));
  for (const [key, i] of Object.entries(db.ids)) {
    if (!key.startsWith(`${ours}-`)) continue;
    const c = db.cards[i];
    const t = byNumber.get(key.slice(ours.length + 1));
    if (!t) { missing++; continue; }
    if (norm(t.name) !== c.n) { add('name', `${key}: ours ${c.n}, theirs ${t.name}`); continue; }
    compared++;
    if (c.s !== 'P') continue;
    const at = `${key} ${c.n}`;
    if (t.hp && +t.hp !== c.hp) add('hp', `${at}: ours ${c.hp}, theirs ${t.hp}`);
    const ty = TYPE[t.types?.[0]];
    if (ty && ty !== c.ty) add('type', `${at}: ours ${c.ty}, theirs ${ty}`);
    const st = STAGE[t.subtypes?.find(x => x in STAGE)];
    if (st !== undefined && c.st !== undefined && st !== c.st) add('stage', `${at}: ours ${c.st}, theirs ${st}`);
    const w = TYPE[t.weaknesses?.[0]?.type];
    if ((w ?? '') !== (c.w ?? '')) add('weakness', `${at}: ours ${c.w ?? 'none'}, theirs ${w ?? 'none'}`);
    const r = t.resistances?.[0] ? `${TYPE[t.resistances[0].type]}${parseInt(t.resistances[0].value, 10)}` : '';
    const rOurs = c.r ? `${c.r[0]}${c.r[1]}` : '';
    if (r !== rOurs) add('resistance', `${at}: ours ${rOurs || 'none'}, theirs ${r || 'none'}`);
    const rc = t.convertedRetreatCost ?? 0;
    if (rc !== (c.rc ?? 0)) add('retreat', `${at}: ours ${c.rc ?? 0}, theirs ${rc}`);
    const theirAt = (t.attacks ?? []).map(a => `${a.name}|${(a.cost ?? []).map(x => TYPE[x] ?? '').join('')}|${a.damage ?? ''}`);
    const ourAt = (c.at ?? []).map(a => `${a.n}|${a.c ?? ''}|${a.d ?? ''}`);
    const clean = x => x.replace(/[’]/g, "'").replace(/×/g, 'x');
    if (theirAt.map(clean).join(' / ') !== ourAt.map(clean).join(' / ')) add('attacks', `${at}: ours ${ourAt.join(' / ')}; theirs ${theirAt.join(' / ')}`);
    const theirAb = (t.abilities ?? []).map(a => a.name).join(' / ');
    const ourAb = (c.ab ?? []).map(a => a.n).join(' / ');
    if (clean(theirAb) !== clean(ourAb)) add('abilities', `${at}: ours ${ourAb || 'none'}; theirs ${theirAb || 'none'}`);
  }
}

const lines = [`# Card data vs pokemon-tcg-data`, '', `${compared} printings compared; ${missing} of ours not in pokemon-tcg-data${missingSets.length ? `; sets they don't have: ${missingSets.join(', ')}` : ''}.`, ''];
for (const [field, list] of issues) {
  lines.push(`## ${field} (${list.length})`, '', ...list.slice(0, 200).map(x => `- ${x}`), ...(list.length > 200 ? [`- … ${list.length - 200} more`] : []), '');
}
const text = lines.join('\n');
if (outAt > 0) fs.writeFileSync(process.argv[outAt + 1], text);
console.log(lines.slice(0, 3).join('\n'));
for (const [field, list] of issues) console.log(`${field}: ${list.length}`);
