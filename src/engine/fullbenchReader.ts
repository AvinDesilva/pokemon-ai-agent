// The reader for fullbench.gg replays (docs/fullbench-dataset.md), kept apart from the TCG Live reader in parser.ts.
//
// scripts/fullbench-prep.ts turns a fullbench replay into a TCG Live style log, but fullbench writes some steps in its
// own words that TCG Live's export doesn't use. These rules read those lines; parseLog adds them only for a fullbench
// log, so the TCG Live reader stays as it is for logs pasted from the game. Each rule was checked against the board
// fullbench records after every step (the raw replays in fullbench_battle_logs/games/).
import type { LogEvent } from './parser';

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
  { re: /^(.+?) didn't take an action in time\.?$/i, make: m => ({ kind: 'info', player: m[1] }) },
  // fullbench logs a Stadium twice: "Opp attached Legendary Pyroduct to Legendary Pyroduct." then "Opp played Legendary
  // Pyroduct to the Stadium spot." The second line is the real one.
  { re: /^(.+?) attached (.+?) to \2\.?$/i, make: m => ({ kind: 'info', player: m[1], card: m[2] }) },
];
