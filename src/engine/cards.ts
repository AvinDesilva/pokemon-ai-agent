// Card database: Scarlet & Violet + Mega Evolution sets, built by scripts/build-cards-tcgdex.mjs from TCGdex
// (tcgdex.dev, MIT licence). Text only, no images.
import data from '../data/cards.json';

export type TypeLetter = 'G' | 'R' | 'W' | 'L' | 'P' | 'F' | 'D' | 'M' | 'Y' | 'N' | 'C';
export interface Attack { n: string; c: string; d: string; t?: string }
export interface PokemonCard { n: string; s: 'P'; hp: number; ty: string; st: number; ef?: string; pv: number; w?: string; r?: [string, number]; rc: number; ab?: { n: string; t: string }[]; at: Attack[]; x?: string;
  /** A Tera Pokémon: attacks do no damage to it on the Bench. Per card, as some names have both versions (scripts/fill-tera-ptcg.mjs). */
  tera?: boolean }
export interface TrainerCard { n: string; s: 'T'; k: string; ace?: boolean; t: string }
export interface EnergyCard { n: string; s: 'E'; k: 'Basic' | 'Special'; t?: string }
export type Card = PokemonCard | TrainerCard | EnergyCard;

const DB = data as unknown as { cards: Card[]; ids: Record<string, number>; sets: string[] };

/**
 * The form a card name is matched in: lowercase, no space before ♀/♂. TCGdex writes "Nidoran♀", pokemon-tcg-data wrote
 * "Nidoran ♀", and no log has shown which TCG Live prints, so both match. The parser writes names without the space too.
 */
// Spacing evened too: a fullbench log writes "Victini  " with a trailing space.
/**
 * Remembers fn's answers by key. Emptied when it holds `cap` answers, so a worker that reviews a whole library doesn't keep
 * every string every log ever named (a game names a few hundred).
 */
export function remembered<K, V>(fn: (k: K) => V, cap = 20000): (k: K) => V {
  const m = new Map<K, V>();
  return k => {
    if (m.has(k)) return m.get(k) as V;
    const v = fn(k);
    if (m.size >= cap) m.clear();
    m.set(k, v);
    return v;
  };
}

// Remembered: the engine looks cards up by name hundreds of thousands of times per game, from a few hundred names.
const nameKeyOnce = (name: string) => name.replace(/\s+(?=[♀♂])/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
export const nameKey: (name: string) => string = remembered(nameKeyOnce);

const byName = new Map<string, Card>();
for (const c of DB.cards) {
  const key = nameKey(c.n);
  if (!byName.has(key)) byName.set(key, c);
}

/**
 * Log ids look like "sv6_25", "me2-5_172", "mee_7"; the data is keyed by TCGdex set id and the number without leading
 * zeros: "sv06-25", "me02.5-172", "mee-7" (see scripts/tcgdex-shape.mjs cardKey).
 */
// A log's set code is the set's official release code, lowercased: "SV6-5" (Shrouded Fable) prints as "sv6-5", "ME2-5"
// as "me2-5". Release codes are from the handy.cards set list (tcg_sets.release_code), checked against ids in real logs
// (sv6-5, me2-5, mee, mebsp). The pattern below covers the numbered sets; these are the rest.
// 30th Celebration's product promos are Mega Evolution promos (MEP 094-110, e.g. Greninja ex is mep-99) and print as
// mebsp. The 30th Celebration and 30th Classic Collection sets themselves came to TCG Live as an expansion whose release
// code no source lists yet. Their cards are found by card number instead (see byNumber), and the log check lists the
// code under unmatched set ids, which is what to add here.
const LOG_SETS: Record<string, string> = {
  svbsp: 'svp',         // Scarlet & Violet Black Star Promos
  mebsp: 'mep',         // Mega Evolution Black Star Promos ("(mebsp_33) Mega Lucario ex" = mep-33)
  'zsv10-5': 'sv10.5b', // Black Bolt
  'rsv10-5': 'sv10.5w', // White Flare
};

export function idToKey(logId: string): string {
  const [set, num = ''] = logId.toLowerCase().split('_');
  if (LOG_SETS[set]) return `${LOG_SETS[set]}-${num.replace(/^0+(?=\d)/, '')}`;
  const m = set.match(/^([a-z]+)(\d+)(?:-(\d+))?$/);
  const s = m ? `${m[1]}${m[2].padStart(2, '0')}${m[3] ? `.${m[3]}` : ''}` : set;
  return `${s}-${num.replace(/^0+(?=\d)/, '')}`;
}

/** nameKey(card name) -> the set id a log printed for it ("sv6_25"). Each parsed log has its own (ParsedLog.cardIds). */
export type CardIds = Record<string, string>;

// The ids of the game being analysed. Set only for the length of a synchronous call (withCardIds), so one log's ids never
// leak into another's lookups. Outside that, a name resolves to its first printing in the data (newest main set).
let scope: CardIds = {};

/** Runs fn with these ids in scope for every lookup inside it (the engine resolves cards by name throughout). */
export function withCardIds<T>(ids: CardIds, fn: () => T): T {
  const prev = scope;
  scope = ids;
  try { return fn(); } finally { scope = prev; }
}

const ENERGY_NAMES: Record<string, TypeLetter> = { grass: 'G', fire: 'R', water: 'W', lightning: 'L', psychic: 'P', fighting: 'F', darkness: 'D', metal: 'M', fairy: 'Y' };

/** The card this log id names, if the data has one there with this name (a different name means the id was mapped wrong). */
function byId(logId: string, name: string): Card | undefined {
  const i = DB.ids[logId.startsWith(PINNED) ? logId.slice(PINNED.length) : idToKey(logId)];
  const c = i === undefined ? undefined : DB.cards[i];
  return c && nameKey(c.n) === nameKey(name) ? c : undefined;
}

/** A CardIds value that names a data key itself ("=sv06-25"), set by pinPrintings rather than printed by a log. */
const PINNED = '=';

/**
 * For a log that prints no set ids (fullbench replays): the printing of a name that has every attack and Ability the log
 * used it for ("Metang used Metal Maker" is the Metang with that Ability, not the newest Metang). Without a move named,
 * wantAbility picks a printing that has an Ability ("Opponent played Dudunsparce." is fullbench's line for one). Undefined
 * when the first printing already fits or none does, so lookups stay as they were. The result goes in CardIds.
 */
export function pinPrinting(name: string, moves: string[], wantAbility = false): string | undefined {
  const key = nameKey(name);
  const fits = (c: Card) => c.s === 'P' && nameKey(c.n) === key
    && moves.every(m => c.at.some(x => x.n.toLowerCase() === m.toLowerCase()) || c.ab?.some(x => x.n.toLowerCase() === m.toLowerCase()))
    && (!wantAbility || !!c.ab?.length);
  const first = byName.get(key);
  if (!first || fits(first)) return undefined;
  const i = DB.cards.findIndex(fits);
  if (i < 0) return undefined;
  const dataKey = Object.keys(DB.ids).find(k => DB.ids[k] === i);
  return dataKey ? PINNED + dataKey : undefined;
}

const setOf = (key: string) => key.slice(0, key.lastIndexOf('-'));
const numOf = (key: string) => key.slice(key.lastIndexOf('-') + 1);
// Sets that some log code reaches: the pattern's output (sv06, me02.5), codes with no number (sve, mee), and LOG_SETS.
const reached = (set: string) => /^[a-z]+\d{2}(\.\d)?$/.test(set) || /^[a-z]+$/.test(set) || Object.values(LOG_SETS).includes(set);
// Card number + name -> keys, over the sets no known code reaches (today 30th and 30th-c).
const unreached = new Map<string, string[]>();
for (const [key] of Object.entries(DB.ids)) {
  if (reached(setOf(key))) continue;
  const k = `${numOf(key)}|${nameKey(DB.cards[DB.ids[key]].n)}`;
  unreached.set(k, [...(unreached.get(k) ?? []), key]);
}

/**
 * For a log code that no set answers to: the card with this number and name in a set no known code reaches. A code that
 * isn't known can't mean a set whose code is (that set would print its own), so 30th's Greninja ex #21 is found even
 * though its code isn't known. Used only when exactly one card (one content) fits.
 */
function byNumber(logId: string, name: string): string | undefined {
  const key = idToKey(logId);
  if ((DB.sets ?? []).includes(setOf(key))) return undefined;
  const keys = unreached.get(`${numOf(key)}|${nameKey(name)}`) ?? [];
  return new Set(keys.map(k => DB.ids[k])).size === 1 ? keys[0] : undefined;
}

/**
 * How a log id finds the card the log named: 'id' when its set code is known, 'number' when the code isn't known but the
 * card number and name fit one card (key: the card it matched), null when the name has to decide.
 */
export function idMatch(logId: string, name: string): { how: 'id' } | { how: 'number'; key: string } | null {
  if (byId(logId, name)) return { how: 'id' };
  const key = byNumber(logId, name);
  return key ? { how: 'number', key } : null;
}

/** Whether this log id finds the card the log named by its set code (else the log check lists the id). */
export const hasId = (logId: string, name: string) => !!byId(logId, name);

/** The card a name refers to: the printing the log's set id names when there is one, else the first printing in the data. */
let moves: Set<string> | undefined;
/** Whether any card in the data has an attack or Ability by this name (case ignored). */
export function isMoveName(name: string): boolean {
  if (!moves) {
    moves = new Set();
    for (const c of DB.cards) if (c.s === 'P') { for (const x of c.at) moves.add(x.n.toLowerCase()); for (const x of c.ab ?? []) moves.add(x.n.toLowerCase()); }
  }
  return moves.has(name.toLowerCase());
}

let evoCosts: Map<string, number> | undefined;
/**
 * The most Energy any attack of a Pokemon that evolves from this one costs (through Stage 2): Energy on a Riolu is for the
 * Mega Lucario ex it becomes. 0 when nothing in the data evolves from it.
 */
export function evolutionCost(name: string): number {
  if (!evoCosts) {
    const kids = new Map<string, { key: string; cost: number }[]>();
    for (const c of DB.cards) {
      if (c.s !== 'P' || !c.ef) continue;
      const k = nameKey(c.ef);
      kids.set(k, [...(kids.get(k) ?? []), { key: nameKey(c.n), cost: Math.max(0, ...c.at.map(a => a.c.length)) }]);
    }
    const walk = (k: string, depth: number): number => depth > 2 ? 0 : Math.max(0, ...(kids.get(k) ?? []).map(x => Math.max(x.cost, walk(x.key, depth + 1))));
    evoCosts = new Map([...kids.keys()].map(k => [k, walk(k, 1)]));
  }
  return evoCosts.get(nameKey(name)) ?? 0;
}

// lookup's answers, by log id (or none) and name. What a lookup returns depends only on those two and the card data, so
// one game's answers can't leak into another's: a game whose log prints another id for a name is keyed by that id.
const found = new Map<string, Map<string, Card | undefined>>();
let foundCount = 0;

export function lookup(name: string, ids: CardIds = scope): Card | undefined {
  const id = ids[nameKey(name)] ?? '';
  let byLogId = found.get(id);
  if (byLogId?.has(name)) return byLogId.get(name);
  const c = lookupOnce(name, id);
  // Emptied past 20,000 answers, like `remembered`.
  if (++foundCount > 20000) { found.clear(); foundCount = 1; byLogId = undefined; }
  if (!byLogId) { byLogId = new Map(); found.set(id, byLogId); }
  byLogId.set(name, c);
  return c;
}

function lookupOnce(name: string, id: string): Card | undefined {
  const key = nameKey(name);
  const exact = id ? byId(id, name) : undefined;
  if (exact) return exact;
  const numbered = id ? byNumber(id, name) : undefined;
  if (numbered) return DB.cards[DB.ids[numbered]];
  const c = byName.get(key);
  if (c) return c;
  const m = key.match(/^(?:basic )?(\w+) energy$/);
  // Frozen: lookup hands the same object to every later caller, so a change to it would leak into other games.
  if (m && ENERGY_NAMES[m[1]]) return Object.freeze({ n: name, s: 'E', k: 'Basic' }) as EnergyCard;
  return undefined;
}

export const pokemon = (name: string, ids?: CardIds): PokemonCard | undefined => {
  const c = lookup(name, ids);
  return c?.s === 'P' ? c : undefined;
};
export const trainer = (name: string, ids?: CardIds): TrainerCard | undefined => {
  const c = lookup(name, ids);
  return c?.s === 'T' ? c : undefined;
};

/** The Energy type of a card that isn't attached: a Special Energy's own types count only on a Pokémon (energyOn). */
export const energyType: (name: string) => TypeLetter = remembered(energyTypeOnce);

function energyTypeOnce(name: string): TypeLetter {
  const m = name.toLowerCase().match(/(grass|fire|water|lightning|psychic|fighting|darkness|metal|fairy)/);
  if (m && /^(basic )?\w+ energy$/i.test(name)) return ENERGY_NAMES[m[1]];
  return 'C';
}

/** One Energy of any type, as energyOn names it (Neo Upper Energy on a Stage 2). */
const ANY_TYPE = 'Every type of Energy';
/** The types one Energy, as energyOn names it, can be: one, any ("Every type of Energy"), or either of two. */
const unitTypes = remembered((unit: string): TypeLetter[] => {
  if (unit === ANY_TYPE) return ['G', 'R', 'W', 'L', 'P', 'F', 'D', 'M', 'C'];
  const two = unit.match(/^(\w+) or (\w+) Energy$/);
  return two ? [energyType(`${two[1]} Energy`), energyType(`${two[2]} Energy`)] : [energyType(unit)];
});
/** Can one Energy, as energyOn names it, be of this type? */
export const isOfType = (unit: string, type: TypeLetter): boolean => unitTypes(unit).includes(type);

interface Provides { units: string[]; on?: { stage: 'Basic' | 'Stage 2' | 'Evolution'; units: string[] }; alone: boolean }
/**
 * What a Special Energy card provides, read from its text, or null for a Basic Energy and one that provides 1 Colorless
 * Energy. `units`: on any Pokémon; `on`: on that kind of Pokémon instead; `alone`: only while the Pokémon has no other
 * Special Energy (Luminous Energy). Reversal Energy's 3 of any type hang on the Prize cards, which nothing here sees: 1
 * Colorless Energy.
 */
const provides = remembered((name: string): Provides | null => {
  if (lookup(name)?.s !== 'E' || /^basic /i.test(name)) return null;
  const t = effectText(name);
  const read = (what: string): string[] | null => {
    let m = what.match(/^every type of Energy but provides only (\d+) Energy at a time/);
    if (m) return Array<string>(+m[1]).fill(ANY_TYPE);
    m = what.match(/^(\d+) in any combination of (\w+) Energy and (\w+) Energy/);
    if (m) return Array<string>(+m[1]).fill(`${m[2]} or ${m[3]} Energy`);
    m = what.match(/^((?:Colorless)+|\w+) Energy\b/);
    // (Colorless Energy keeps the card's name.)
    if (m) return m[1].startsWith('Colorless') ? Array<string>(m[1].length / 'Colorless'.length).fill(name) : [`${m[1]} Energy`];
    return null;
  };
  const units = read(t.match(/As long as this card is attached to a Pok[eé]mon, it provides ([^.]+\.)/)?.[1] ?? '') ?? [name];
  const m = t.match(/If this card is attached to an? (Basic|Stage 2|Evolution) Pok[eé]mon, (?:it|this card) provides ([^.]+\.)/);
  const more = m && read(m[2]);
  if (!more && units.length === 1 && units[0] === name) return null;
  return { units, ...(more ? { on: { stage: m[1] as 'Basic' | 'Stage 2' | 'Evolution', units: more } } : {}), alone: /has any other Special Energy attached, this card provides Colorless Energy instead/.test(t) };
});

/** The Energy that one of a Pokémon's attached cards provides (energyOn). */
export function unitsOf(m: { name: string; energy: string[] }, card: string): string[] {
  const p = provides(card);
  if (!p) return [card];
  if (p.alone && m.energy.filter(e => !/^basic /i.test(e)).length > 1) return [card];
  const st = pokemon(m.name)?.st;
  const on = p.on && st !== undefined && (p.on.stage === 'Basic' ? st === 0 : p.on.stage === 'Stage 2' ? st === 2 : st > 0);
  return on ? p.on!.units : p.units;
}

/**
 * The Energy a Pokémon's attached cards provide, as the names `canPay`, `energyUnits` and `isOfType` read, with `more`
 * attached too: one per card, unless the card's text says otherwise (3 for an Ignition Energy on an Evolution Pokémon, 2 of
 * any type for a Neo Upper Energy on a Stage 2). For what the cards themselves are (what to discard or move), read
 * `m.energy`.
 */
export function energyOn(m: { name: string; energy: string[] }, ...more: string[]): string[] {
  const cards = more.length ? [...m.energy, ...more] : m.energy;
  if (!cards.some(e => provides(e))) return cards;
  const all = { name: m.name, energy: cards };
  return cards.flatMap(e => unitsOf(all, e));
}

/** The Energy of one type a Pokémon has, as energyOn names it: what "for each Water Energy attached" counts. */
export const energyOfType = (m: { name: string; energy: string[] }, type: TypeLetter): string[] => energyOn(m).filter(u => isOfType(u, type));

/** Does this card, attached to `m`, provide Energy of this type ("put a Water Energy attached to this Pokémon into your hand")? */
export const givesType = (m: { name: string; energy: string[] }, card: string, type: TypeLetter): boolean => unitsOf(m, card).some(u => isOfType(u, type));

/** Special Energy discarded at the end of its owner's turn (Ignition Energy). */
export const lastsOneTurn = remembered((name: string): boolean =>
  lookup(name)?.s === 'E' && /^If this card is attached to 1 of your Pok[eé]mon, discard it at the end of your turn\./.test(effectText(name)));

/** Can these attached energies pay this cost string (e.g. "GGC")? Basic Energy of a boosted type provides 2 of that type. */
export function canPay(cost: string, energies: string[], boost: TypeLetter[] = []): boolean {
  const pool = energies.flatMap(e => (boost.length && /^basic /i.test(e) && boost.includes(energyType(e)) ? [e, e] : [e]));
  const need = cost.split('') as TypeLetter[];
  for (const t of need.filter(t => t !== 'C')) {
    // The Energy that can be the fewest other types, so one that can be any is left for what only it can pay.
    let at = -1;
    for (let i = 0; i < pool.length; i++) if (isOfType(pool[i], t) && (at < 0 || unitTypes(pool[i]).length < unitTypes(pool[at]).length)) at = i;
    if (at < 0) return false;
    pool.splice(at, 1);
  }
  return pool.length >= need.filter(t => t === 'C').length;
}

/** Text describing where a card effect takes energy from, for replaying "attached" sub-lines. */
export function effectText(name: string, effect?: string): string {
  const c = lookup(name);
  if (!c) return '';
  if (c.s === 'T' || c.s === 'E') return c.t ?? '';
  const a = c.ab?.find(x => x.n === effect) ?? c.at.find(x => x.n === effect);
  if (a) return ('t' in a ? a.t : '') ?? '';
  // An attack this Pokemon copied (Mew ex's Genome Hacking, Seek Inspiration): the text of the card that has it.
  return effect ? copiedText(effect) : '';
}

let moveText: Map<string, string> | undefined;
function copiedText(move: string): string {
  if (!moveText) {
    moveText = new Map();
    for (const c of DB.cards) if (c.s === 'P') for (const x of [...c.at, ...(c.ab ?? [])]) if ('t' in x && x.t && !moveText.has(x.n)) moveText.set(x.n, x.t);
  }
  return moveText.get(move) ?? '';
}

export const dbInfo = { cards: DB.cards.length };

/** The card stored under a TCGdex key ("sv06-130", "mee-15"): one exact printing, for the simulator's deck lists. */
export function cardByKey(key: string): Card | undefined {
  const i = DB.ids[key];
  return i === undefined ? undefined : DB.cards[i];
}

let printingsOf: Map<number, string[]> | undefined;
/**
 * Every key that holds the same card as this one (its reprints, same name and text), first-listed first. A reprint is
 * the same card for deck building, so a card is Standard-legal when any of its printings is (src/meta/legality.ts).
 */
export function printings(key: string): string[] {
  const i = DB.ids[key];
  if (i === undefined) return [];
  if (!printingsOf) {
    printingsOf = new Map();
    for (const [k, j] of Object.entries(DB.ids)) printingsOf.set(j, [...(printingsOf.get(j) ?? []), k]);
  }
  return printingsOf.get(i)!;
}

/** Every TCGdex key in the card data. */
export const allKeys = () => Object.keys(DB.ids);
