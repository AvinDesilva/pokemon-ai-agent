// Card database: Scarlet & Violet + Mega Evolution sets, built by scripts/build-cards-tcgdex.mjs from TCGdex
// (tcgdex.dev, MIT licence). Text only, no images.
import data from '../data/cards.json';

export type TypeLetter = 'G' | 'R' | 'W' | 'L' | 'P' | 'F' | 'D' | 'M' | 'Y' | 'N' | 'C';
export interface Attack { n: string; c: string; d: string; t?: string }
export interface PokemonCard { n: string; s: 'P'; hp: number; ty: string; st: number; ef?: string; pv: number; w?: string; r?: [string, number]; rc: number; ab?: { n: string; t: string }[]; at: Attack[]; x?: string }
export interface TrainerCard { n: string; s: 'T'; k: string; ace?: boolean; t: string }
export interface EnergyCard { n: string; s: 'E'; k: 'Basic' | 'Special'; t?: string }
export type Card = PokemonCard | TrainerCard | EnergyCard;

const DB = data as unknown as { cards: Card[]; ids: Record<string, number>; sets: string[] };

/**
 * The form a card name is matched in: lowercase, no space before ♀/♂. TCGdex writes "Nidoran♀", pokemon-tcg-data wrote
 * "Nidoran ♀", and no log has shown which TCG Live prints, so both match. The parser writes names without the space too.
 */
export const nameKey = (name: string) => name.replace(/\s+(?=[♀♂])/g, '').toLowerCase();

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
  const i = DB.ids[idToKey(logId)];
  const c = i === undefined ? undefined : DB.cards[i];
  return c && nameKey(c.n) === nameKey(name) ? c : undefined;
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

export function lookup(name: string, ids: CardIds = scope): Card | undefined {
  const key = nameKey(name);
  const id = ids[key];
  // A printing picked from the moves the log shows it using (printingFor): "#" and the data's own key.
  if (id?.startsWith('#')) { const i = DB.ids[id.slice(1)]; if (i !== undefined) return DB.cards[i]; }
  const exact = id ? byId(id, name) : undefined;
  if (exact) return exact;
  const numbered = id ? byNumber(id, name) : undefined;
  if (numbered) return DB.cards[DB.ids[numbered]];
  const c = byName.get(key);
  if (c) return c;
  const m = key.match(/^(?:basic )?(\w+) energy$/);
  if (m && ENERGY_NAMES[m[1]]) return { n: name, s: 'E', k: 'Basic' };
  return undefined;
}

const printings = new Map<string, string[]>();
for (const [k, i] of Object.entries(DB.ids)) {
  const c = DB.cards[i];
  if (c?.s !== 'P') continue;
  const n = nameKey(c.n);
  printings.set(n, [...(printings.get(n) ?? []), k]);
}

/**
 * For a log with no card ids (fullbench.gg replays): the printing of a Pokemon that has every move (attack or Ability)
 * the log shows it using, when the name alone would pick a different one (two Slowking: Seek Inspiration's or Wash the
 * Slate Clean's). Returns an id for CardIds ("#" and the data's key), or undefined to keep the default printing.
 */
export function printingFor(name: string, moves: string[]): string | undefined {
  const keys = printings.get(nameKey(name));
  if (!keys || keys.length < 2 || !moves.length) return undefined;
  const has = (c: PokemonCard) => moves.every(m => c.at.some(a => a.n === m) || !!c.ab?.some(a => a.n === m));
  const def = byName.get(nameKey(name));
  if (def?.s === 'P' && has(def)) return undefined;
  const k = keys.find(x => has(DB.cards[DB.ids[x]] as PokemonCard));
  return k ? `#${k}` : undefined;
}

export const pokemon = (name: string, ids?: CardIds): PokemonCard | undefined => {
  const c = lookup(name, ids);
  return c?.s === 'P' ? c : undefined;
};
export const trainer = (name: string, ids?: CardIds): TrainerCard | undefined => {
  const c = lookup(name, ids);
  return c?.s === 'T' ? c : undefined;
};

/** Energy type a card provides. Special energy counts as Colorless (approximation). */
export function energyType(name: string): TypeLetter {
  const m = name.toLowerCase().match(/(grass|fire|water|lightning|psychic|fighting|darkness|metal|fairy)/);
  if (m && /^(basic )?\w+ energy$/i.test(name)) return ENERGY_NAMES[m[1]];
  return 'C';
}

/** Can these attached energies pay this cost string (e.g. "GGC")? Basic Energy of a boosted type provides 2 of that type. */
export function canPay(cost: string, energies: string[], boost: TypeLetter[] = []): boolean {
  const have = energies.flatMap(e => {
    const t = energyType(e);
    return boost.includes(t) && /^basic /i.test(e) ? [t, t] : [t];
  });
  const need = cost.split('') as TypeLetter[];
  const pool = [...have];
  for (const t of need.filter(t => t !== 'C')) {
    const i = pool.indexOf(t);
    if (i < 0) return false;
    pool.splice(i, 1);
  }
  return pool.length >= need.filter(t => t === 'C').length;
}

/** Text describing where a card effect takes energy from, for replaying "attached" sub-lines. */
export function effectText(name: string, effect?: string): string {
  const c = lookup(name);
  if (!c) return '';
  if (c.s === 'T' || c.s === 'E') return c.t ?? '';
  const a = c.ab?.find(x => x.n === effect) ?? c.at.find(x => x.n === effect);
  return (a && 't' in a ? a.t : '') ?? '';
}

export const dbInfo = { cards: DB.cards.length };
