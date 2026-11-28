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
 * Prize cards a Pokémon gives up. TCGdex has no rule text, so this goes by the name: in these eras the rule box is always in it
 * ("Mega Absol ex", "Teal Mask Ogerpon ex"). The `suffix` field isn't used because it's sometimes wrong (sv02-064 Raichu says ex).
 */
export const prizeValue = c => (/^mega .+ ex$/i.test(c.name) ? 3 : / ex$/.test(c.name) ? 2 : 1);

const BASIC_ENERGY = /^(basic )?(grass|fire|water|lightning|psychic|fighting|darkness|metal|fairy) energy$/i;

const letter = t => TYPE[t] ?? 'C';

export function toCompact(c) {
  if (c.category === 'Pokemon') {
    const w = c.weaknesses?.[0];
    const r = c.resistances?.[0];
    return {
      n: c.name, s: 'P', hp: +c.hp || 0,
      ty: (c.types ?? []).map(letter).join(''),
      st: c.stage === 'Stage2' ? 2 : c.stage === 'Stage1' ? 1 : 0,
      // Nothing evolves from a Pokémon ex in these eras; TCGdex sometimes names the ex card (sv02-064 Raichu, "Pikachu ex").
      ef: c.evolveFrom?.replace(/ ex$/, '') || undefined,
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
 * Fills what TCGdex left empty (it enters a new set's details over weeks) from the previous build of the same card.
 * Blank text is filled anywhere. A blank stage can't be told apart from a Basic (TCGdex marks unfinished cards "Basic"),
 * so stage and evolves-from are filled only in a set that is visibly unfinished, where some Trainer still has no text;
 * elsewhere a Basic in TCGdex is taken as a correction.
 */
function fillGaps(o, old, unfinished) {
  const filled = [];
  if (!old || old.s !== o.s) return filled;
  if (o.s === 'T' && !o.t && old.t) { o.t = old.t; filled.push('t'); }
  if (o.s === 'E' && o.k === 'Special' && !o.t && old.t) { o.t = old.t; filled.push('t'); }
  if (o.s === 'P' && unfinished) {
    if (!o.ef && old.ef) { o.ef = old.ef; filled.push('ef'); }
    if (!o.st && old.st && old.ef) { o.st = old.st; filled.push('st'); }
  }
  return filled;
}

/** What a set still lacks after filling: Trainers with no text, Pokémon with no attacks or abilities. */
export function gaps(o) {
  if (o.s === 'T' && !o.t) return 'Trainer text';
  if (o.s === 'E' && o.k === 'Special' && !o.t) return 'Special Energy text';
  if (o.s === 'P' && !o.at.length && !o.ab?.length) return 'attacks';
  return null;
}

const ORDER = ['n', 's', 'hp', 'ty', 'st', 'ef', 'pv', 'w', 'r', 'rc', 'ab', 'at', 'k', 'ace', 't'];
const ordered = o => Object.fromEntries(ORDER.filter(k => o[k] !== undefined).map(k => [k, o[k]]));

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
  // A Trainer's or Special Energy's text is the same in every printing, so a reprint TCGdex left blank takes it from another.
  const textByName = new Map();
  for (const [, list] of sets) for (const c of list) {
    const o = toCompact(c);
    if (o.s !== 'P' && o.t && !textByName.has(o.n)) textByName.set(o.n, o.t);
  }
  for (const [setId, list] of sets) {
    const unfinished = list.some(c => c.category === 'Trainer' && !c.effect);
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
      for (const f of fillGaps(o, previous(fallback, key, o.n), unfinished)) {
        const r = (report.filled[setId] ??= {});
        r[f] = (r[f] ?? 0) + 1;
        if (f === 'st') report.stages.push(`${key} ${o.n}: Stage ${o.st} from ${o.ef}`);
      }
      if (o.s !== 'P' && !o.t && (o.s === 'T' || o.k === 'Special') && textByName.has(o.n)) {
        o.t = textByName.get(o.n);
        const r = (report.filled[setId] ??= {});
        r['t (from a reprint)'] = (r['t (from a reprint)'] ?? 0) + 1;
      }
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
