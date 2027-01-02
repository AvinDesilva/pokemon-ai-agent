// Converts TCGdex cards (https://tcgdex.dev, data under the MIT licence) to the compact shape in src/data/cards.json.
// Pure functions, shared by build-cards-tcgdex.mjs and the tests.

export const TYPE = { Grass: 'G', Fire: 'R', Water: 'W', Lightning: 'L', Psychic: 'P', Fighting: 'F', Darkness: 'D', Metal: 'M', Fairy: 'Y', Dragon: 'N', Colorless: 'C' };
// TCGdex writes Energy symbols as {G}; the engine's text rules (and the old data) spell the type out.
const SYMBOL = { G: 'Grass', R: 'Fire', W: 'Water', L: 'Lightning', P: 'Psychic', F: 'Fighting', D: 'Darkness', M: 'Metal', Y: 'Fairy', N: 'Dragon', C: 'Colorless' };

/** Card text as one line: Energy symbols spelled out, no HTML tags (a few cards carry <em>, <p> or <span>), single spaces. */
export function text(s) {
  if (!s) return undefined;
  return s.replace(/\{([A-Z])\}/g, (m, k) => SYMBOL[k] ?? m).replace(/<\/?[a-z]+[^>]*>/gi, '').replace(/\s+/g, ' ').trim() || undefined;
}

/**
 * The key a card is filed under in cards.json `ids`: TCGdex set id, a dash, and the card number without leading zeros
 * ("sv06-025" -> "sv06-25", "me02.5-172" stays). cards.ts turns log ids ("sv6_25", "me2-5_172") into the same key.
 */
export const cardKey = (setId, localId) => `${setId}-${String(localId).replace(/^0+(?=\d)/, '')}`;

/**
 * Prize cards a Pokémon gives up. TCGdex has no rule text, so this goes by the name, where the rule box always shows:
 * Mega Evolution ex, VMAX and TAG TEAM GX ("Pikachu & Zekrom GX") give 3; other ex, EX (including old "M ... EX"), GX, V,
 * VSTAR and LEGEND give 2. The reprints in 30th Classic Collection need the older ones. The `suffix` field isn't used:
 * it's sometimes wrong (sv02-064 Raichu says ex).
 */
export function prizeValue(c) {
  const n = c.name;
  if (/^mega .+ ex$/i.test(n) || / VMAX$/.test(n) || /&.+ GX$/.test(n)) return 3;
  if (/ (ex|EX|GX|V|VSTAR|LEGEND)$/.test(n)) return 2;
  return 1;
}

/**
 * What an evolution named by its rule box evolves from, when TCGdex leaves it blank: VMAX and VSTAR evolve from the same
 * name with V, BREAK from the same name, and old Mega Evolution "M Gardevoir EX" from "Gardevoir EX".
 */
function evolutionByName(n) {
  const m = n.match(/^(.+) (VMAX|VSTAR)$/);
  if (m) return `${m[1]} V`;
  const b = n.match(/^(.+) BREAK$/);
  if (b) return b[1];
  const x = n.match(/^M (.+ EX)$/);
  return x ? x[1] : undefined;
}

const BASIC_ENERGY = /^(basic )?(grass|fire|water|lightning|psychic|fighting|darkness|metal|fairy) energy$/i;

const letter = t => TYPE[t] ?? 'C';

// No space before ♀/♂, as the parser and cards.ts nameKey write names.
const name = n => n?.replace(/\s+(?=[♀♂])/g, '');

export function toCompact(c) {
  c = { ...c, name: name(c.name), evolveFrom: name(c.evolveFrom) };
  if (c.category === 'Pokemon') {
    const w = c.weaknesses?.[0];
    const r = c.resistances?.[0];
    return {
      n: c.name, s: 'P', hp: +c.hp || 0,
      ty: (c.types ?? []).map(letter).join(''),
      // VMAX, VSTAR, BREAK and old Mega EX are evolutions; their depth only matters to Rare Candy, which needs Stage 2.
      st: c.stage === 'Stage2' ? 2 : c.stage === 'Stage1' || evolutionByName(c.name) ? 1 : 0,
      // Nothing evolves from a Pokémon ex in these eras; TCGdex sometimes names the ex card (sv02-064 Raichu, "Pikachu ex").
      ef: c.evolveFrom?.replace(/ ex$/, '') || evolutionByName(c.name) || undefined,
      pv: prizeValue(c),
      w: w ? letter(w.type) : undefined,
      r: r ? [letter(r.type), parseInt(r.value, 10)] : undefined,
      rc: c.retreat ?? 0,
      ab: c.abilities?.length ? c.abilities.map(a => ({ n: a.name, t: text(a.effect) ?? '' })) : undefined,
      at: (c.attacks ?? []).map(a => ({ n: a.name, c: (a.cost ?? []).map(letter).join(''), d: a.damage == null ? '' : String(a.damage), t: text(a.effect) })),
    };
  }
  if (c.category === 'Trainer') {
    const k = c.trainerType === 'Tool' ? 'Pokémon Tool' : ['Supporter', 'Item', 'Stadium'].includes(c.trainerType) ? c.trainerType : 'Item';
    return { n: c.name, s: 'T', k, ace: /ace spec/i.test(c.rarity ?? '') || undefined, t: text(c.effect) ?? '' };
  }
  // Basic Energy is "Grass Energy" in TCGdex but "Basic Grass Energy" in TCG Live logs. Go by the name:
  // TCGdex types some Special Energy (Ignition Energy, Prism Energy) as "Normal".
  if (BASIC_ENERGY.test(c.name)) return { n: /^basic /i.test(c.name) ? c.name : `Basic ${c.name}`, s: 'E', k: 'Basic' };
  return { n: c.name, s: 'E', k: 'Special', t: text(c.effect) };
}

// pokemon-tcg-data set ids that don't follow the pattern. me55 is TCGdex's 30th (160 of its 161 cards have the same name at
// the same number); me55c doesn't line up with 30th-c, so it has no alias.
const LEGACY_SETS = { me55: '30th', zsv10pt5: 'sv10.5b', rsv10pt5: 'sv10.5w' };

/** pokemon-tcg-data ids ("sv6pt5-64", "me1-5") as TCGdex keys ("sv06.5-64", "me01-5"). TCGdex keys come back unchanged. */
export function legacyKey(id) {
  const at = id.lastIndexOf('-');
  const set = id.slice(0, at);
  if (LEGACY_SETS[set]) return cardKey(LEGACY_SETS[set], id.slice(at + 1));
  const m = set.match(/^(sv|me)(\d+)(pt5)?$/);
  return cardKey(m ? `${m[1]}${m[2].padStart(2, '0')}${m[3] ? '.5' : ''}` : set, id.slice(at + 1));
}

/** A card the previous build has under the same key and name, to fill fields TCGdex hasn't entered yet. */
function previous(fallback, key, name) {
  if (!fallback) return undefined;
  if (!fallback.byKey) {
    fallback.byKey = new Map(Object.entries(fallback.ids).map(([id, i]) => [legacyKey(id), fallback.cards[i]]));
  }
  const o = fallback.byKey.get(key);
  return o && o.n === name ? o : undefined;
}

/**
 * Fills an evolution TCGdex left blank. Its blank evolutions look like Basics (stage "Basic", no evolveFrom: me06, 30th),
 * so a Basic with no evolves-from takes the stage and evolves-from of `from` when that card evolves. A species doesn't
 * change stage between printings, so this can't undo a correction.
 */
function fillEvolution(o, from) {
  const filled = [];
  if (o.s !== 'P' || !from || from.s !== 'P' || !from.ef || o.ef) return filled;
  o.ef = from.ef; filled.push('ef');
  if (!o.st && from.st) { o.st = from.st; filled.push('st'); }
  return filled;
}

/**
 * What makes two Pokémon cards the same card in play: name, HP, type and attacks. TCGdex words a reprint's text a little
 * differently at times, so the text isn't compared.
 */
export const contentKey = c => JSON.stringify([c.n, c.hp, c.ty, c.at.map(a => [a.n, a.c, a.d])]);

/** Fills what TCGdex left empty (it enters a new set's details over weeks) from the previous build of the same card. */
function fillGaps(o, old) {
  const filled = [];
  if (!old || old.s !== o.s) return filled;
  if (o.s === 'T' && !o.t && old.t) { o.t = old.t; filled.push('t'); }
  if (o.s === 'E' && o.k === 'Special' && !o.t && old.t) { o.t = old.t; filled.push('t'); }
  // Weakness and Resistance TCGdex left blank (Black Bolt, White Flare): filled by scripts/fill-weakness-ptcg.mjs.
  if (o.s === 'P' && !o.w && !o.r && (old.w || old.r)) { o.w = old.w; o.r = old.r; filled.push('w/r'); }
  filled.push(...fillEvolution(o, old));
  return filled;
}

/** What a set still lacks after filling: Trainers with no text, evolutions with no evolves-from, Pokémon with no attacks. */
export function gaps(o) {
  if (o.s === 'P' && o.st > 0 && !o.ef) return 'evolves-from';
  if (o.s === 'T' && !o.t) return 'Trainer text';
  if (o.s === 'E' && o.k === 'Special' && !o.t) return 'Special Energy text';
  if (o.s === 'P' && !o.at.length && !o.ab?.length) return 'attacks';
  return null;
}

const ORDER = ['n', 's', 'hp', 'ty', 'st', 'ef', 'pv', 'tera', 'w', 'r', 'rc', 'ab', 'at', 'k', 'ace', 't'];
/** A card with its fields in the order cards.json keeps them, and no undefined ones. */
export const ordered = o => Object.fromEntries(ORDER.filter(k => o[k] !== undefined).map(k => [k, o[k]]));

/**
 * Builds the cards.json object from [setId, cards[]] pairs: identical cards are stored once and every id points at one.
 * fixes: { key: { why, set: { field: value } } } corrections applied on top of TCGdex. fallback: the previous cards.json.
 * Returns the database and a report of what was fixed, filled and still missing, by set.
 */
export function buildDb(sets, { fixes = {}, fallback, source = 'TCGdex (github.com/tcgdex/cards-database), MIT License, Copyright (c) 2021 TCGdex; see src/data/LICENSE-tcgdex.txt' } = {}) {
  const cards = [];
  const sig = new Map();
  const ids = {};
  const report = { fixed: [], staleFixes: [], filled: {}, missing: {}, stages: [] };
  // A Trainer's or Special Energy's text, and a Pokémon's stage and evolves-from, are the same in every printing, so a
  // reprint TCGdex left blank takes them from another printing first.
  const textByName = new Map();
  // TCGdex doesn't say which Pokémon are Tera (scripts/fill-tera-ptcg.mjs does): a card the previous build marked stays so.
  const tera = new Set((fallback?.cards ?? []).filter(c => c.tera).map(contentKey));
  const evoByName = new Map();
  for (const [, list] of sets) for (const c of list) {
    const o = toCompact(c);
    if (o.s !== 'P' && o.t && !textByName.has(o.n)) textByName.set(o.n, o.t);
    if (o.s === 'P' && o.ef && !evoByName.has(o.n)) evoByName.set(o.n, o);
  }
  for (const [setId, list] of sets) {
    for (const c of list) {
      const key = cardKey(setId, c.localId);
      let o = toCompact(c);
      const fix = fixes[key];
      if (fix) {
        const before = JSON.stringify(ordered(o));
        o = { ...o, ...fix.set };
        for (const [k, v] of Object.entries(fix.set)) if (v === null) delete o[k];
        if (JSON.stringify(ordered(o)) === before) report.staleFixes.push(key);
        else report.fixed.push(key);
      }
      const count = (fs, how) => {
        for (const f of fs) {
          const r = (report.filled[setId] ??= {});
          r[`${f}${how}`] = (r[`${f}${how}`] ?? 0) + 1;
          if (f === 'st') report.stages.push(`${key} ${o.n}: Stage ${o.st} from ${o.ef}${how}`);
        }
      };
      count(fillEvolution(o, evoByName.get(o.n)), ' (from a reprint)');
      count(fillGaps(o, previous(fallback, key, o.n)), '');
      if (o.s !== 'P' && !o.t && (o.s === 'T' || o.k === 'Special') && textByName.has(o.n)) {
        o.t = textByName.get(o.n);
        const r = (report.filled[setId] ??= {});
        r['t (from a reprint)'] = (r['t (from a reprint)'] ?? 0) + 1;
      }
      if (o.s === 'P' && !o.tera && tera.has(contentKey(o))) { o.tera = true; count(['tera'], ''); }
      const g = gaps(o);
      if (g) (report.missing[setId] ??= []).push(`${key} ${o.n}: no ${g}`);
      o = ordered(o);
      const sk = JSON.stringify(o);
      let i = sig.get(sk);
      if (i === undefined) { i = cards.length; cards.push(o); sig.set(sk, i); }
      ids[key] = i;
    }
  }
  return { db: { source, sets: sets.map(([id]) => id), cards, ids }, report };
}
