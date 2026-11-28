// Card database: Scarlet & Violet + Mega Evolution sets, built by scripts/build-cards-tcgdex.mjs from TCGdex
// (tcgdex.dev, MIT licence). Text only, no images.
import data from '../data/cards.json';

export type TypeLetter = 'G' | 'R' | 'W' | 'L' | 'P' | 'F' | 'D' | 'M' | 'Y' | 'N' | 'C';
export interface Attack { n: string; c: string; d: string; t?: string }
export interface PokemonCard { n: string; s: 'P'; hp: number; ty: string; st: number; ef?: string; pv: number; w?: string; r?: [string, number]; rc: number; ab?: { n: string; t: string }[]; at: Attack[]; x?: string }
export interface TrainerCard { n: string; s: 'T'; k: string; ace?: boolean; t: string }
export interface EnergyCard { n: string; s: 'E'; k: 'Basic' | 'Special'; t?: string }
export type Card = PokemonCard | TrainerCard | EnergyCard;

const DB = data as unknown as { cards: Card[]; ids: Record<string, number> };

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
// Not known yet: 30th Celebration and 30th Classic Collection (no source lists their release code). me55 is a guess from
// pokemon-tcg-data's id for 30th. A wrong guess costs nothing: an id is used only when its card has the name the log
// printed (lookup), and otherwise the game's log check lists it under unmatched set ids, which is what to add here.
const LOG_SETS: Record<string, string> = {
  svbsp: 'svp',         // Scarlet & Violet Black Star Promos
  mebsp: 'mep',         // Mega Evolution Black Star Promos ("(mebsp_33) Mega Lucario ex" = mep-33)
  'zsv10-5': 'sv10.5b', // Black Bolt
  'rsv10-5': 'sv10.5w', // White Flare
  me55: '30th',         // unconfirmed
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

/** Whether this log id finds the card the log named (else the name decides, and the log check lists the id). */
export const hasId = (logId: string, name: string) => !!byId(logId, name);

/** The card a name refers to: the printing the log's set id names when there is one, else the first printing in the data. */
export function lookup(name: string, ids: CardIds = scope): Card | undefined {
  const key = nameKey(name);
  const id = ids[key];
  const exact = id ? byId(id, name) : undefined;
  if (exact) return exact;
  const c = byName.get(key);
  if (c) return c;
  const m = key.match(/^(?:basic )?(\w+) energy$/);
  if (m && ENERGY_NAMES[m[1]]) return { n: name, s: 'E', k: 'Basic' };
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
