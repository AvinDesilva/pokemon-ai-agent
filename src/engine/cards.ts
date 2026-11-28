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
// Log set codes that don't follow the pattern, inferred from pokemon-tcg-data's ids, which mirror TCG Live's codes
// ("me2-5" in logs is its "me2pt5"): its me55 is TCGdex's 30th, zsv10pt5 is Black Bolt, rsv10pt5 is White Flare.
// No log has shown these yet; a miss falls back to the name, and the log check lists the id.
const LOG_SETS: Record<string, string> = { me55: '30th', 'zsv10-5': 'sv10.5b', 'rsv10-5': 'sv10.5w' };

export function idToKey(logId: string): string {
  const [set, num = ''] = logId.split('_');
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

/** The card a name refers to: the printing the log's set id names when there is one, else the first printing in the data. */
export function lookup(name: string, ids: CardIds = scope): Card | undefined {
  const key = nameKey(name);
  const id = ids[key];
  if (id) {
    const i = DB.ids[idToKey(id)];
    if (i !== undefined) return DB.cards[i];
  }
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
