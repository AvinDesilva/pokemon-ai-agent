// The reader for fullbench.gg replays (docs/fullbench-dataset.md), kept apart from the TCG Live reader in parser.ts.
//
// scripts/fullbench-prep.ts turns a fullbench replay into a TCG Live style log, but fullbench writes some steps in its
// own words that TCG Live's export doesn't use. These rules read those lines; parseLog adds them only for a fullbench
// log, so the TCG Live reader stays as it is for logs pasted from the game. Each rule was checked against the board
// fullbench records after every step (the raw replays in fullbench_battle_logs/games/).
import type { LogEvent } from './parser';
import { nameKey, pinPrinting, pokemon, trainer, type CardIds } from './cards';

export interface ReaderRule { re: RegExp; make: (m: RegExpMatchArray) => Partial<LogEvent> }

export type Reader = 'tcgLive' | 'fullbench';

/**
 * A fullbench log: the converter names the players "Player" and "Opponent", and fullbench has no set ids, which every
 * TCG Live export prints. Both turn headers must be there.
 */
export function isFullbenchLog(text: string): boolean {
  return /^Player's Turn\s*$/m.test(text) && /^Opponent's Turn\s*$/m.test(text) && !/\([a-z0-9-]+_[a-z0-9-]+\)/i.test(text);
}

/** Tried before the TCG Live rules, so a line both could read goes the fullbench way. */
export const FULLBENCH_RULES: ReaderRule[] = [
  // Strange Timepiece: "- Player devolved Player's Alakazam to Abra on the Bench." (the Evolution cards then go to the
  // hand in a "moved Player's 2 cards to their hand." line).
  { re: /^(.+?) devolved (.+?)'s (.+?) to (.+?) (in the Active Spot|on the Bench)\.?$/i, make: m => ({ kind: 'devolve', player: m[1], owner: m[2], from: m[3], card: m[4], spot: /active/i.test(m[5]) ? 'active' : 'bench' }) },
  // Damage an attack does besides its main hit: to the Bench (Trifrost, Phantom Dive), to the attacker itself (Goliath's
  // Punch), or more to the target (Torrential Pump, Jetting Blow). "- Opponent's Mew ex took 30 damage." It adds to the
  // "used X on Y for N damage" line: in all 463 such cases across the 737 replays, the board grew by the sum of both.
  { re: /^(.+?)'s (.+?) took (\d+) damage\.?$/i, make: m => ({ kind: 'damageCounters', targetOwner: m[1], target: m[2], count: Math.round(+m[3] / 10) }) },
  // Battle Cage and the like: nothing happens.
  { re: /^Damage to (.+?) was prevented\.?$/i, make: m => ({ kind: 'info', card: m[1] }) },
  // An option picked on a card: a copied attack (Seek Inspiration, Night Joker, Festival Lead) or a Supporter's mode
  // (Kieran). The lines below it do the work.
  { re: /^(.+?) chose (?!(?:heads|tails) for the opening coin flip)(.+?)\.?$/i, make: m => ({ kind: 'info', player: m[1], attack: m[2] }) },
  // Academy at Night: a card from the hand on top of the deck, named for the player's own side, "a card" for the other.
  { re: /^(.+?) put (a card|\d+ cards) on top of their deck\.?$/i, make: m => ({ kind: 'shuffleN', player: m[1], count: m[2] === 'a card' ? 1 : parseInt(m[2], 10), target: 'top' }) },
  { re: /^(.+?) put (.+?) on top of their deck\.?$/i, make: m => ({ kind: 'shuffleN', player: m[1], count: 1, cards: [m[2]], target: 'top' }) },
  // Deep Sea Draw: a card from the hand to the bottom of the deck.
  { re: /^(.+?) put (?!a card\b|\d+ cards\b)(.+?) on the bottom of their deck\.?$/i, make: m => ({ kind: 'shuffleN', player: m[1], count: 1, cards: [m[2]], target: 'bottom' }) },
  // Evidence Gathering swaps a hand card with the top card of the deck: "Player moved Player's Vivillon to their deck."
  // (the hand card going on top), then "moved ... to their hand" for the top card.
  { re: /^(.+?) moved \1's (.+?) to their deck\.?$/i, make: m => ({ kind: 'shuffleN', player: m[1], count: 1, cards: [m[2]], target: 'top' }) },
  // A step fullbench words as a card played when none was: the Bench shrinking back to 5 after Area Zero Underdepths
  // leaves play. The discard lines under it do the work.
  { re: /^(.+?) played a card\.?$/i, make: m => ({ kind: 'info', player: m[1] }) },
  { re: /^(.+?) didn't take an action in time\.?$/i, make: m => ({ kind: 'info', player: m[1] }) },
  // fullbench logs a Stadium twice: "Opp attached Legendary Pyroduct to Legendary Pyroduct." then "Opp played Legendary
  // Pyroduct to the Stadium spot." The second line is the real one.
  { re: /^(.+?) attached (.+?) to \2\.?$/i, make: m => ({ kind: 'info', player: m[1], card: m[2] }) },
  // Lines the 2026-12-19 crawl brought (docs/fullbench-dataset.md), each checked against fullbench's board:
  // "- Player's Munkidori was healed for 20 damage." (Adrena-Brain, Ripening Charge)
  { re: /^(.+?)'s (.+?) was healed for (\d+) damage\.?$/i, make: m => ({ kind: 'heal', owner: m[1], card: m[2], damage: +m[3] }) },
  // "- Opponent placed 13 damage counters on Player's Hydrapple ex." (Cursed Blast, Phantom Dive): the "put" line's twin.
  { re: /^(.+?) placed (a|\d+) damage counters? on (.+?)'s (.+?)\.?$/i, make: m => ({ kind: 'damageCounters', player: m[1], count: m[2] === 'a' ? 1 : +m[2], targetOwner: m[3], target: m[4] }) },
  // Night Stretcher with no owner on the card: "- Player moved Basic Grass Energy to their hand."
  { re: /^(.+?) moved (?!\1's )(?!a damage|\d+ damage)(.+?) to their hand\.?$/i, make: m => ({ kind: 'moveTo', player: m[1], owner: m[1], card: m[2], target: 'their hand' }) },
  // A Pokémon put into play in another's place (Transformation Tome from the discard pile, Ditto from the deck): "- Player
  // moved Player's N's Zorua to the Active Spot." then "- Player moved Player's Mega Kangaskhan ex to the discard pile."
  { re: /^(.+?) moved \1's (.+?) to the (Active Spot|Bench)\.?$/i, make: m => ({ kind: 'moveTo', player: m[1], owner: m[1], card: m[2], target: m[3], spot: /active/i.test(m[3]) ? 'active' : 'bench' }) },
  // A Stadium or an unnamed Ability used: "Opponent used Academy at Night." (the line under it does the work) and
  // "Opponent used Dudunsparce." (fullbenchAfter names the Ability, as for "played Dudunsparce.").
  { re: /^(Player|Opponent) used (.+?)\.$/, make: m => (trainer(m[2]) ? { kind: 'info', player: m[1], card: m[2] } : { kind: 'playTrainer', player: m[1], card: m[2] }) },
  // A Special Energy or Tool doing its job, like "X was activated.": "Telepathic Psychic Energy's effect was triggered."
  { re: /^(.+?)'s effect was (?:triggered|activated)\.?$/i, make: m => ({ kind: 'activated', card: m[1] }) },
  { re: /^(.+?)'s (.+?) has recovered from all Special Conditions\.?$/i, make: m => ({ kind: 'statusEnd', player: m[1], card: m[2], target: 'all' }) },
  // Nothing happens: a heal Life-Locked stopped, a Tera Pokémon's damage prevention (the "Damage to X was prevented."
  // line follows), Redeemable Ticket's shuffle (the lines under it move the cards), the opening hand's count, VSTAR used.
  { re: /^(.+?) was not healed\.?$/i, make: m => ({ kind: 'info', card: m[1] }) },
  { re: /^(.+?)'s (.+?)'s Tera effect was used\.?$/i, make: m => ({ kind: 'info', player: m[1], card: m[2] }) },
  { re: /^(.+?) shuffled their Prize cards\.?$/i, make: m => ({ kind: 'info', player: m[1] }) },
  { re: /^\d+ cards? (?:was|were) drawn\.?$/i, make: () => ({ kind: 'info' }) },
  { re: /^(.+?) can no longer use VSTAR Powers\.?$/i, make: m => ({ kind: 'info', player: m[1] }) },
  // A tied game starts over with 1 Prize card each; a new Setup follows (5 games of the 2026-12-19 crawl).
  { re: /^Entering Sudden Death\.?$/i, make: () => ({ kind: 'suddenDeath' }) },
];

/**
 * After reading: fullbench prints no set ids, so each Pokémon name is pinned to the printing that has the attacks and
 * Abilities the log used it for (pinPrinting). Then "Opponent played Dudunsparce." (fullbench's line for an Ability whose
 * name it leaves out: its step is kind "ability" with an empty name) becomes that Pokémon's Ability.
 */
export function fullbenchAfter(events: LogEvent[], cardIds: CardIds): void {
  const moves = new Map<string, { name: string; moves: Set<string>; unnamed: boolean }>();
  const note = (name: string) => {
    const k = nameKey(name);
    const m = moves.get(k) ?? { name, moves: new Set<string>(), unnamed: false };
    moves.set(k, m);
    return m;
  };
  const unnamed = (e: LogEvent) => e.kind === 'playTrainer' && !e.sub && !!e.card && !trainer(e.card);
  for (const e of events) {
    if ((e.kind === 'ability' || e.kind === 'attack') && e.card && e.attack) note(e.card).moves.add(e.attack);
    if (unnamed(e)) note(e.card!).unnamed = true;
  }
  for (const [k, m] of moves) {
    if (cardIds[k]) continue;
    const pin = pinPrinting(m.name, [...m.moves], m.unnamed);
    if (pin) cardIds[k] = pin;
  }
  for (const e of events) {
    if (!unnamed(e)) continue;
    const abs = pokemon(e.card!, cardIds)?.ab ?? [];
    const ab = abs.length === 1 ? abs[0] : abs.find(a => /^Once during your turn/i.test(a.t));
    if (!ab) continue;
    e.kind = 'ability'; e.attack = ab.n;
  }
}
