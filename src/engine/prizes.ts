// Prize card inference for the user's own deck.
import type { Side, Snapshot } from './game';
import { visibleCounts } from './game';
import type { ParsedLog } from './parser';

export interface DeckEntry { name: string; count: number; kind: 'pokemon' | 'trainer' | 'energy' }

const ENERGY_TYPES: Record<string, string> = { G: 'Grass', R: 'Fire', W: 'Water', L: 'Lightning', P: 'Psychic', F: 'Fighting', D: 'Darkness', M: 'Metal' };

/** A deck list's card name as the battle log writes it: "Basic {P} Energy" and "Psychic Energy" are "Basic Psychic Energy". */
export function canonicalName(name: string): string {
  const m = name.match(/^(?:basic\s+)?(?:\{([GRWLPFDM])\}|(grass|fire|water|lightning|psychic|fighting|darkness|metal))\s+energy$/i);
  if (!m) return name;
  const type = m[1] ? ENERGY_TYPES[m[1].toUpperCase()] : m[2][0].toUpperCase() + m[2].slice(1).toLowerCase();
  return `Basic ${type} Energy`;
}

/** Parses the TCG Live deck export ("Pokémon: 16 / 4 Ralts SVI 84 / ..."). Tolerates lines without set codes. */
export function parseDecklist(text: string): DeckEntry[] {
  const out: DeckEntry[] = [];
  let kind: DeckEntry['kind'] = 'pokemon';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/[’]/g, "'").trim();
    if (!line) continue;
    if (/^pok[eé]mon\s*[:(]/i.test(line)) { kind = 'pokemon'; continue; }
    if (/^trainer/i.test(line)) { kind = 'trainer'; continue; }
    if (/^energy/i.test(line)) { kind = 'energy'; continue; }
    if (/^total/i.test(line)) continue;
    const m = line.match(/^\*?\s*(\d+)\s*x?\s+(.+?)(?:\s+[A-Z][A-Za-z0-9-]{1,5}\s+[A-Z]*\d+[a-z]?)?$/);
    if (!m) continue;
    // Basic Energy in exports can be "Basic {P} Energy" or "Psychic Energy": named as the log names it.
    const name = canonicalName(m[2].trim().replace(/\s+(PH|\{.\})$/, ''));
    const k: DeckEntry['kind'] = /energy/i.test(name) && kind !== 'pokemon' ? 'energy' : kind;
    const ex = out.find(o => o.name === name);
    if (ex) ex.count += +m[1]; else out.push({ name, count: +m[1], kind: k });
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/^basic\s+/, '').replace(/\s+energy$/, ' energy').trim();

export interface PrizeCandidate { name: string; unaccounted: number; expectedInPrizes: number; pAtLeastOne: number; markedPrized: number }

/**
 * Cards from the decklist not currently visible (known hand, board, discard) are either in the deck
 * or still in the Prize cards. Each unseen copy is a prize with probability prizesLeft / hiddenPool.
 */
export function prizeCandidates(deck: DeckEntry[], me: Side, marked: Record<string, number>, stadium?: Snapshot['stadium']): { list: PrizeCandidate[]; pool: number; prizesLeft: number; markedTotal: number } {
  const seen: Record<string, number> = {};
  for (const [n, c] of Object.entries(visibleCounts(me, stadium))) seen[norm(n)] = (seen[norm(n)] ?? 0) + c;
  const prizesLeft = me.prizesLeft;
  const pool = Math.max(1, me.deck + prizesLeft);
  // A mark counts only while the card has an unseen copy to hold it: marks made at an earlier deck search outlast copies
  // that have since come out of the Prizes, and those Prizes are free again.
  const counts = deck.map(d => {
    const unacc = Math.max(0, d.count - (seen[norm(d.name)] ?? 0));
    return { d, unacc, mk: Math.min(marked[d.name] ?? 0, unacc) };
  });
  const markedTotal = Math.min(prizesLeft, counts.reduce((a, c) => a + c.mk, 0));
  const freePrizes = Math.max(0, prizesLeft - markedTotal);
  const freePool = Math.max(1, pool - markedTotal);
  const list = counts.map(({ d, unacc, mk }) => {
    const rest = unacc - mk;
    const p = freePrizes / freePool;
    return {
      name: d.name, unaccounted: unacc, markedPrized: mk,
      expectedInPrizes: mk + rest * p,
      pAtLeastOne: mk > 0 ? 1 : 1 - Math.pow(1 - p, rest),
    };
  }).filter(c => c.unaccounted > 0).sort((a, b) => b.expectedInPrizes - a.expectedInPrizes);
  return { list, pool, prizesLeft, markedTotal };
}

const SEARCHERS = /Nest Ball|Ultra Ball|Arven|Buddy-Buddy Poffin|Earthen Vessel|Battle VIP Pass|Level Ball|Great Ball|Quick Search|Evolution|Irida|Lance|Ciphermaniac|Secret Box|Capturing Aroma|Hisuian Heavy Ball|Fan Rotom|Poké Pad|Pok[eé] Pad|Mesagoza|Tera Orb|Bug Catching Set/i;

/** Event indices where the user looked through their own deck (good moments to check prizes). */
export function deckSearchEvents(parsed: ParsedLog, user: string): number[] {
  const out: number[] = [];
  const evs = parsed.events;
  for (const e of evs) {
    if (e.player !== user || e.sub) continue;
    const name = e.kind === 'playTrainer' ? e.card : e.kind === 'ability' ? e.attack : undefined;
    if (!name) continue;
    const subs = [];
    for (let j = e.idx + 1; j < evs.length && evs[j].sub; j++) subs.push(evs[j]);
    const searched = SEARCHERS.test(name) || subs.some(s => s.kind === 'drawToBench' || (s.kind === 'draw' && s.player === user));
    if (searched && subs.some(s => s.kind === 'shuffle' || s.kind === 'drawToBench' || s.kind === 'draw' || s.kind === 'evolve' || s.kind === 'attach')) out.push(e.idx);
  }
  return out;
}
