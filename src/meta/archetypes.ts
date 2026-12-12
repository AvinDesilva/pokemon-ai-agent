// Deck archetypes, so the profile's "Your decks" and "Matchups" tables group games by the deck being played rather than
// by the two Pokemon the log happened to show. A saved game's deck name is its two main Pokemon ("Bayleef / Teal Mask
// Ogerpon ex"); this file turns that into one archetype ("Meganium").
//
// The list follows the archetypes Limitless (limitlesstcg.com/decks) showed for the standard format on 2026-12-11. It is
// our own short mapping of Pokemon names to those archetypes, not a copy of their data. Update it by hand when the meta
// moves; a deck missing from it still lands in a sensible group (its main Pokemon's evolution line, see groupDeck).
//
// The player's own games go under their saved decks first (groupMyDeck): a game joins a saved deck when it was reviewed
// with that list, or (reviewed without a list) when the deck's list holds the key Pokemon the game showed.
import { pokemon } from '../engine/cards';
import { parseDecklist } from '../engine/prizes';
import { sameList, type SavedDeck } from '../decks';

export interface Archetype {
  name: string;
  /** Each of these Pokemon (or one of its earlier stages) must be in the deck name. */
  all: string[];
  /** And every Pokemon in the deck name must be of this type. */
  type?: string;
}

/** Checked in order, so a pair (Talonflame Dusknoir) comes before a single Pokemon (Dragapult ex). */
export const ARCHETYPES: Archetype[] = [
  { name: 'Talonflame Dusknoir', all: ['Talonflame ex', 'Dusknoir'] },
  { name: 'Alakazam Dudunsparce', all: ['Alakazam', 'Dudunsparce'] },
  { name: 'Alakazam Dusknoir', all: ['Alakazam', 'Dusknoir'] },
  { name: 'Sharpedo Toxtricity', all: ['Sharpedo', 'Toxtricity'] },
  { name: 'Festival Lead', all: ['Thwackey', 'Dipplin'] },
  { name: 'Hydrapple ex', all: ['Hydrapple ex'] },
  { name: 'Beedrill ex', all: ['Beedrill ex'] },
  // Ogerpon with Grass attackers is one deck whichever one a game shows (Mega Venusaur ex, Meganium, Genesect): the
  // player who plays it says so (2026-12-12). Not on Limitless's list, which names Mega Venusaur ex on its own.
  { name: 'Grass Ogerpon', all: ['Teal Mask Ogerpon ex'], type: 'G' },
  ...[
    'Dragapult ex', "N's Zoroark ex", 'Mega Excadrill ex', 'Mega Rayquaza ex', 'Mega Lucario ex',
    "Rocket's Honchkrow", 'Mega Sharpedo ex', 'Mega Lopunny ex', "Cynthia's Garchomp ex", "Ethan's Typhlosion", 'Greninja ex',
    'Mega Venusaur ex', "Marnie's Grimmsnarl ex", 'Raging Bolt ex', "Rocket's Mewtwo ex", 'Mega Starmie ex',
  ].map(n => ({ name: n, all: [n] })),
  { name: 'Slowking', all: ['Slowking'] },
  { name: 'Crustle', all: ['Crustle'] },
  { name: 'Alakazam', all: ['Alakazam'] },
  { name: 'Dhelmise', all: ['Dhelmise'] },
  { name: 'Festival Lead', all: ['Thwackey'] },
];

/**
 * Pokemon many decks play beside their attacker. A deck isn't named after one of these when it shows another Pokemon
 * ("Mega Rayquaza ex / Talonflame ex" is a Mega Rayquaza deck).
 */
export const SUPPORT = new Set([
  'Teal Mask Ogerpon ex', 'Talonflame ex', 'Meowth ex', 'Fezandipiti ex', 'Munkidori', 'Pecharunt ex', 'Latias ex',
  'Squawkabilly ex', 'Lunatone', 'Solrock', 'Dusknoir', 'Hariyama', 'Budew', 'Shaymin', 'Tatsugiri',
]);

// "(sv6_25) Nest Ball", "(me6_34_ph) Rotom", "(me2-5_60_ph2) Eelektrik": the same pattern the parser strips (parser.ts ID_RE).
const ID_RE = /\(([a-z0-9-]+_[a-z0-9-]+(?:_[a-z0-9]+)*)\)\s*/gi;

/** A saved deck name without TCG Live's card ids, its Pokemon in a fixed order. Older saves kept the ids. */
export function cleanDeck(name: string): string {
  return name.replace(ID_RE, '').split(' / ').map(s => s.trim()).filter(Boolean).sort().join(' / ');
}

/** The Pokemon this one evolves from, back to its Basic ("Mega Meganium ex": Bayleef, Chikorita). */
function earlier(name: string): string[] {
  const out: string[] = [];
  for (let p = pokemon(name)?.ef; p && !out.includes(p) && out.length < 4; p = pokemon(p)?.ef) out.push(p);
  return out;
}

/** True when `have` is `want` or one of its earlier stages ("Riolu" for Mega Lucario ex). */
const fits = (have: string, want: string) => have === want || earlier(want).includes(have);

/** The archetype list's group for the deck's Pokemon, if any: the first entry that fits. */
export function listed(mons: string[]): string | undefined {
  return ARCHETYPES.find(a => a.all.every(w => mons.some(m => fits(m, w))) && (!a.type || mons.every(m => pokemon(m)?.ty === a.type)))?.name;
}

/** The deck's main Pokemon: not a support Pokemon when there's another, then the most Prize cards, stage and HP. */
export function mainOf(mons: string[]): string | undefined {
  const pool = mons.some(m => !SUPPORT.has(m)) ? mons.filter(m => !SUPPORT.has(m)) : mons;
  const rank = (n: string) => { const p = pokemon(n); return p ? [p.pv, p.st, p.hp] : [0, 0, 0]; };
  return [...pool].sort((a, b) => {
    const x = rank(a); const y = rank(b);
    return y[0] - x[0] || y[1] - x[1] || y[2] - x[2] || a.localeCompare(b);
  })[0];
}

/** The species a card belongs to, for a group's name: "Mega Charizard Y ex" is Charizard. */
const species = (n: string) => n.replace(/^Mega /, '').replace(/ ex$/, '').replace(/ [XY]$/, '');

export interface DeckGroup {
  /** Groups match on this. */
  key: string;
  /** The archetype's name, or the main Pokemon's when the deck isn't on the list. */
  name: string;
  /** True when the name came from the archetype list or a saved deck (never folded into "Other decks"). */
  listed: boolean;
  /** True when the name is one of the player's saved decks. */
  saved?: boolean;
}

/**
 * The group a saved deck name falls in: an archetype on the list, else its main Pokemon's evolution line (so "Bayleef /
 * Teal Mask Ogerpon ex" and "Meganium / Teal Mask Ogerpon ex" are one group). groupName then names a line's group.
 */
export function groupDeck(name: string): DeckGroup {
  const clean = cleanDeck(name);
  const mons = clean ? clean.split(' / ') : [];
  if (!mons.length || clean === 'Unknown deck') return { key: 'Unknown deck', name: 'Unknown deck', listed: false };
  const hit = listed(mons);
  if (hit) return { key: `list:${hit}`, name: hit, listed: true };
  const main = mainOf(mons)!;
  const line = earlier(main);
  return { key: `line:${line.length ? line[line.length - 1] : main}`, name: main, listed: false };
}

/** One name for a line's group: the main Pokemon when every game shows the same one, else the species ("Meganium"). */
export function groupName(mains: string[]): string {
  const set = [...new Set(mains)];
  if (set.length === 1) return set[0];
  // The latest stage names the line: Meganium over Bayleef.
  const top = mainOf(set.filter(m => (pokemon(m)?.st ?? 0) === Math.max(...set.map(n => pokemon(n)?.st ?? 0))))!;
  return species(top);
}

/** A name as the deck list parser writes it, lower-cased for matching ("Ethan’s" and "Ethan's" are one name). */
const monKey = (n: string) => n.replace(/[’‘]/g, "'").trim().toLowerCase();

/** The Pokemon names in a deck list (TCG Live's export), as monKey writes them. */
function listMons(list: string): Set<string> {
  return new Set(parseDecklist(list).filter(e => e.kind === 'pokemon').map(e => monKey(e.name)));
}

/**
 * Whether two lists play the same Pokemon, give or take a few: at least half of the bigger set of names in both. Only
 * the Pokemon count, since most trainer and Energy lines are staples every deck shares.
 */
function samePokemon(a: string, b: string): boolean {
  const x = listMons(a), y = listMons(b);
  const most = Math.max(x.size, y.size);
  if (!most) return false;
  let shared = 0;
  for (const n of x) if (y.has(n)) shared++;
  return shared * 2 >= most;
}

/**
 * The saved deck a game was played with. A game reviewed with a list joins the deck with that list (the same list, or
 * one playing mostly the same Pokemon), and no other: a list that fits no saved deck is a deck the player didn't save.
 * A game reviewed without a list joins the deck whose list holds every key Pokemon the game showed ("Meganium / Teal
 * Mask Ogerpon ex"). With more than one such deck, the most recently saved wins.
 */
export function savedDeckFor(userDeck: string, gameList: string, saved: SavedDeck[]): SavedDeck | undefined {
  if (!saved.length) return undefined;
  const newest = (ds: SavedDeck[]) => [...ds].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name))[0];
  if (gameList.trim()) {
    const same = saved.filter(d => sameList(d.list, gameList));
    if (same.length) return newest(same);
    const close = saved.filter(d => samePokemon(d.list, gameList));
    return close.length ? newest(close) : undefined;
  }
  const clean = cleanDeck(userDeck);
  if (!clean || clean === 'Unknown deck') return undefined;
  const mons = clean.split(' / ').map(monKey);
  const holds = saved.filter(d => { const have = listMons(d.list); return mons.every(m => have.has(m)); });
  return holds.length ? newest(holds) : undefined;
}

/** groupDeck, but a game played with one of the player's saved decks groups under that deck's name. */
export function groupMyDeck(userDeck: string, gameList: string, saved: SavedDeck[]): DeckGroup {
  const d = savedDeckFor(userDeck, gameList, saved);
  return d ? { key: `saved:${d.name}`, name: d.name, listed: true, saved: true } : groupDeck(userDeck);
}
