// A TCG Live deck export ("Pokémon: 12 / 2 Bayleef MEG 9 / ...") as the simulator's deck: one TCGdex key per card.
// Used by the deck comparison (compare.ts) on lists players saved (src/decks.ts).
import data from '../data/cards.json';
import { nameKey, type Card } from '../engine/cards';
import { canonicalName } from '../engine/prizes';

/**
 * TCG Live's set codes and their TCGdex sets, Scarlet & Violet on (the card data's sets). A code not listed falls back
 * to the card's name.
 */
export const SET_CODES: Record<string, string> = {
  SVI: 'sv01', PAL: 'sv02', OBF: 'sv03', MEW: 'sv03.5', PAR: 'sv04', PAF: 'sv04.5', TEF: 'sv05', TWM: 'sv06', SFA: 'sv06.5',
  SCR: 'sv07', SSP: 'sv08', PRE: 'sv08.5', JTG: 'sv09', DRI: 'sv10', BLK: 'sv10.5b', WHT: 'sv10.5w', MEG: 'me01', PFL: 'me02',
  ASC: 'me02.5', POR: 'me03', CRI: 'me04', PBL: 'me05', DLR: 'me06', SVE: 'sve', MEE: 'mee', SVP: 'svp', 'PR-SV': 'svp', MEP: 'mep',
  // Pokémon 30th Celebration (2026-09-16): Limitless writes 30C. Its set code starts with a digit, which the line pattern allows.
  '30C': '30th',
};

const db = data as unknown as { cards: Card[]; ids: Record<string, number> };
let firstByName: Map<string, string> | undefined;
/** The first-listed printing of a card name (newest main set first), for lines without a set code we know. */
function keyByName(name: string): string | undefined {
  if (!firstByName) {
    firstByName = new Map();
    for (const [k, i] of Object.entries(db.ids)) { const n = nameKey(db.cards[i].n); if (!firstByName.has(n)) firstByName.set(n, k); }
  }
  return firstByName.get(nameKey(name));
}

export interface ParsedDeck {
  /** One TCGdex key per card. */
  keys: string[];
  /** Lines that named no card we have, and lines whose set and number held another card (the name won). */
  problems: string[];
}

/** Reads a TCG Live export. Each line's set and number pick the printing; the name is the fallback. */
export function deckKeys(text: string): ParsedDeck {
  const keys: string[] = [];
  const problems: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/[’]/g, "'").trim();
    if (!line || /^(pok[eé]mon|trainer|energy|total)\b/i.test(line)) continue;
    const m = line.match(/^\*?\s*(\d+)\s*x?\s+(.+?)(?:\s+([A-Z0-9][A-Za-z0-9-]{1,5})\s+([A-Z]*\d+[a-z]?))?$/);
    if (!m) { problems.push(`Not a card line: "${line}"`); continue; }
    const n = +m[1];
    const name = canonicalName(m[2].trim().replace(/\s+(PH|\{.\})$/, ''));
    const set = m[3] && SET_CODES[m[3].toUpperCase()];
    let key = set ? `${set}-${m[4].replace(/^0+(?=\d)/, '')}` : undefined;
    const atKey = key !== undefined && db.ids[key] !== undefined ? db.cards[db.ids[key]] : undefined;
    if (!atKey || nameKey(atKey.n) !== nameKey(name)) {
      const byName = keyByName(name);
      if (atKey && byName) problems.push(`${line}: ${m[3]} ${m[4]} is ${atKey.n}, so the deck uses ${name} by name`);
      key = byName;
    }
    if (!key) { problems.push(`${line}: not in the card data`); continue; }
    for (let i = 0; i < n; i++) keys.push(key);
  }
  return { keys, problems };
}
