// Prize card inference for the user's own deck.
import type { Side, Snapshot } from './game';
import { visibleCounts } from './game';
import type { LogEvent, ParsedLog } from './parser';
import { lookup } from './cards';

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

/** The text of what an event used: a Trainer, an Ability, an attack or an Energy card. */
function textOf(e: LogEvent, parsed: ParsedLog): string {
  const c = e.card ? lookup(e.card, parsed.cardIds) : undefined;
  if (!c) return '';
  if (c.s === 'P') return e.kind === 'ability' || e.kind === 'attack' ? [...(c.ab ?? []), ...c.at].filter(x => x.n === e.attack).map(x => x.t ?? '').join(' ') : '';
  return e.kind === 'playTrainer' || e.kind === 'activated' || e.kind === 'attach' ? c.t ?? '' : '';
}

/**
 * Events where the user saw their whole deck (or their Prize cards), and so could work out their Prizes: the card's text
 * says to search the deck, and the log shows it happened. A card that only draws or looks at the top of the deck (Teal
 * Dance, Recon Directive, Bug Catching Set) isn't one. The ratings (knownPrizes in policy.ts), the replay's search dots
 * and the Prize check (prizeCheck.ts) all use this rule.
 */
export function deckSearchEvents(parsed: ParsedLog, user: string): number[] {
  const evs = parsed.events;
  return evs.filter(e => {
    if (e.player !== user || e.sub) return false;
    const text = textOf(e, parsed);
    if (/look at your face-down Prize cards/i.test(text)) return true;
    if (!/search your deck|that player may search their deck/i.test(text)) return false; // the second: a Stadium's
    for (let j = e.idx + 1; j < evs.length && evs[j].sub; j++) {
      const s = evs[j];
      if (s.player === user && ['shuffle', 'draw', 'drawToBench', 'drawManyToBench'].includes(s.kind)) return true;
    }
    return false;
  }).map(e => e.idx);
}

/**
 * The snapshots where the user's Prizes start as a new set: a card went into them, they were swapped (Redeemable Ticket;
 * Team Rocket's Bother-Bot may switch one), or Sudden Death. What was known of the old set doesn't carry over.
 */
export function newPrizeSets(parsed: ParsedLog, snaps: Snapshot[], user: string): number[] {
  const out: number[] = [];
  for (const e of parsed.events) {
    const before = snaps[e.idx].sides[user], after = snaps[e.idx + 1]?.sides[user];
    if (!before || !after) continue;
    const swapped = e.kind === 'playTrainer' && (e.player === user ? e.card === 'Redeemable Ticket' : e.card === "Team Rocket's Bother-Bot");
    if (e.kind === 'suddenDeath' || swapped || after.prizesLeft > before.prizesLeft) out.push(e.idx + 1);
  }
  return out;
}

/** The first and last snapshot with the same set of Prizes as snapshot `at` (`last`: the game's last snapshot). */
export function prizeSetAround(sets: number[], at: number, last: number): { from: number; to: number } {
  return { from: Math.max(0, ...sets.filter(i => i <= at)), to: Math.min(last, ...sets.filter(i => i > at).map(i => i - 1)) };
}
