// Parser for the text Battle Log exported from Pokemon TCG Live.
import { isMoveName, nameKey, type CardIds } from './cards';
import { FULLBENCH_RULES, fullbenchAfter, isFullbenchLog, type Reader, type ReaderRule } from './fullbenchReader';
// Line shapes are based on public sample exports (2024-2025). Anything not recognised is
// kept as an "unknown" event so it still shows in the timeline. GUESSES are marked.

export type Spot = 'active' | 'bench';

export type EventKind =
  | 'coin' | 'first' | 'openingHand' | 'reveal' | 'turn'
  | 'draw' | 'drawHidden' | 'drawToBench'
  | 'playToSpot' | 'playStadium' | 'playTrainer'
  | 'attach' | 'evolve' | 'devolve' | 'retreat' | 'nowActive' | 'switch'
  | 'ability' | 'attack' | 'damageCounters' | 'moveCounters' | 'heal' | 'checkup'
  | 'ko' | 'prize' | 'addedToHand' | 'cardAddedHidden'
  | 'discard' | 'discardFrom' | 'shuffle' | 'shuffleHand' | 'moveTo'
  | 'endTurn' | 'win' | 'concede' | 'mulligan' | 'activated'
  | 'drawManyToBench' | 'shuffleN' | 'discardedFromMon' | 'status' | 'statusEnd' | 'suddenDeath' | 'info' | 'unknown';

export interface LogEvent {
  idx: number;
  line: number;        // 1-based source line
  raw: string;
  sub: boolean;        // "- " sub-effect of the previous action
  kind: EventKind;
  player?: string;     // who performed it
  owner?: string;      // whose Pokemon is referenced (for "X's Y" lines)
  card?: string;
  cards?: string[];
  target?: string;
  targetOwner?: string;
  from?: string;       // evolve: from
  spot?: Spot;
  count?: number;
  damage?: number;
  attack?: string;
  turn: number;        // the turn player's own turn number (0 = setup)
  seq: number;         // global half-turn counter (1 = first turn of the game)
  turnPlayer?: string;
  /** nameKey(name) -> the set ids the line prints for it, in order ("sv6_25"): which printing of a card the line means. */
  prints?: Record<string, string[]>;
}

const decode = (s: string) =>
  s.replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// No space before ♀/♂ ("Nidoran♀"), matching the card data, so evolves-from names compare equal to the log's.
const norm = (s: string) =>
  decode(s).replace(/[’‘]/g, "'").replace(/ /g, ' ').replace(/\s+/g, ' ').replace(/ (?=[♀♂])/g, '').trim();

// TCG Live sometimes prefixes cards with set ids, e.g. "(sv1_181) Nest Ball".
// A printing's id, with any suffix TCG Live adds ("(me6_34_ph) Rotom", seen 2026-12-11).
const ID_RE = /\(([a-z0-9-]+_[a-z0-9-]+(?:_[a-z0-9]+)*)\)\s*/gi;
const stripIds = (s: string) => s.replace(ID_RE, '');

const spotOf = (s?: string): Spot | undefined =>
  !s ? undefined : /active/i.test(s) ? 'active' : /bench/i.test(s) ? 'bench' : undefined;

type Rule = ReaderRule;

// Order matters: more specific patterns first.
const RULES: Rule[] = [
  { re: /^Turn # ?(\d+) - (.+?)'s Turn$/i, make: m => ({ kind: 'turn', count: +m[1], player: m[2] }) },
  { re: /^(.+?)'s Turn$/i, make: m => ({ kind: 'turn', player: m[1] }) },
  { re: /^Damage breakdown:?$/i, make: () => ({ kind: 'info' }) },
  // Between turns, when a Special Condition does something. Seen (2026-11-28): "Pokémon Checkup", then
  // "1 damage counter was placed on Me's Mega Absol ex for the Special Condition Poisoned." Burn's line hasn't been seen;
  // the plural only lets a 2-counter line read the same way.
  { re: /^Pok[eé]mon Checkup$/i, make: () => ({ kind: 'checkup' }) },
  { re: /^(\d+) damage counters? (?:was|were) placed on (.+?)'s (.+?) for the Special Condition (\w+)\.?$/i, make: m => ({ kind: 'damageCounters', count: +m[1], targetOwner: m[2], target: m[3], attack: m[4] }) },
  { re: /^Cards revealed from Mulligan \d+$/i, make: () => ({ kind: 'info' }) },
  { re: /^(.+?) drew \d+ more cards? because .*mulligan.*$/i, make: m => ({ kind: 'info', player: m[1] }) },
  { re: /^(.+?) flipped .*coins?.*$/i, make: m => ({ kind: 'info', player: m[1] }) },
  { re: /^(.+?) flipped a coin.*$/i, make: m => ({ kind: 'info', player: m[1] }) },
  // Seen (2026-11-28) under Jumbo Ice Cream: "- Me's Mega Absol ex healed 80 damage."
  { re: /^(.+?)'s (.+?) healed (\d+) damage\.?$/i, make: m => ({ kind: 'heal', owner: m[1], card: m[2], damage: +m[3] }) },
  { re: /^(.+?)'s (.+?) is now (Confused|Asleep|Paralyzed|Poisoned|Burned)\.?$/i, make: m => ({ kind: 'status', player: m[1], card: m[2], target: m[3] }) },
  // "Player's Mega Manectric ex is no longer Asleep." TCG Live writes no such line when Paralysis ends (2026-12-11).
  { re: /^(.+?)'s (.+?) is no longer (Confused|Asleep|Paralyzed|Poisoned|Burned)\.?$/i, make: m => ({ kind: 'statusEnd', player: m[1], card: m[2], target: m[3] }) },
  // An effect that a Pokémon's Ability or Special Condition immunity stopped: nothing happens. Seen (2026-12, TCG Live and
  // fullbench): "- Effects of Phantom Dive did not affect (me3_124) Mega Zygarde ex." (Hide 'n' Sneak, Adrena-Brain on
  // Sinistcha) and "- (me3_118) Mega Starmie ex cannot be affected by Special Conditions."
  { re: /^Effects of (.+?) did not affect (.+?)\.?$/i, make: m => ({ kind: 'info', attack: m[1], card: m[2] }) },
  { re: /^(.+?) cannot be affected by Special Conditions\.?$/i, make: m => ({ kind: 'info', card: m[1] }) },
  { re: /^Opponent took all of their Prize cards\. (.+?) wins\.?$/i, make: m => ({ kind: 'win', player: m[1] }) },
  { re: /^.*\. (.+?) wins\.?$/i, make: m => ({ kind: 'win', player: m[1] }) },
  { re: /^(.+?) chose (heads|tails) for the opening coin flip\.?$/i, make: m => ({ kind: 'coin', player: m[1] }) },
  // An attack picked to use or copy: under Festival Lead ("- Me chose Do the Wave"), Seek Inspiration or Night Joker. The
  // attack line beside it does the work. Only a name some card's attack or Ability has, so other "chose" lines stay unread.
  { re: /^(.+?) chose (.+?)\.?$/i, make: m => ({ kind: isMoveName(m[2]) ? 'info' : 'unknown', player: m[1], attack: m[2] }) },
  { re: /^(.+?) won the coin toss\.?$/i, make: m => ({ kind: 'coin', player: m[1] }) },
  { re: /^(.+?) decided to go (first|second)\.?$/i, make: m => ({ kind: 'first', player: m[1], card: m[2] }) },
  { re: /^(.+?) drew (\d+) cards? for the opening hand\.?$/i, make: m => ({ kind: 'openingHand', player: m[1], count: +m[2] }) },
  { re: /^(.+?) took (?:a|\d+) mulligans?\.?$/i, make: m => ({ kind: 'mulligan', player: m[1] }) },
  { re: /^\d+ drawn cards?\.?$/i, make: () => ({ kind: 'info' }) },
  { re: /^(.+?) drew (\d+) cards? and played them to the Bench\.?$/i, make: m => ({ kind: 'drawManyToBench', player: m[1], count: +m[2] }) },
  { re: /^(.+?) shuffled (a|\d+) cards? into their deck\.?$/i, make: m => ({ kind: 'shuffleN', player: m[1], count: m[2] === 'a' ? 1 : +m[2] }) },
  // Seen (2026-11-28) under Special Red Card: "- Opp shuffled their hand." then "- Opp put 13 cards on the bottom of their
  // deck." (for the user's own hand, a bullet list of the cards follows). The second line carries the count, so it does the work.
  { re: /^(.+?) shuffled their hand\.?$/i, make: m => ({ kind: 'info', player: m[1] }) },
  // Seen (2026-11-30) under Mega Rayquaza ex's Ruler's Roar: "- Opp shuffled their cards." (it names the other player; the
  // cards go to the bottom of the deck, which the replay doesn't track).
  { re: /^(.+?) shuffled their cards\.?$/i, make: m => ({ kind: 'info', player: m[1] }) },
  // trainingcourt.app adds a Prize count under each turn header: "Opp: 6 → 3 prizes" and "Me: 6 prizes". Nothing to
  // apply (the replay counts Prize cards itself); count is the number after the turn.
  { re: /^(.+?): (\d+)(?: (?:→|->) (\d+))? prizes?\.?$/i, make: m => ({ kind: 'info', player: m[1], count: +(m[3] ?? m[2]) }) },
  // target 'bottom': the replay takes these from the hand only under a card that moves the hand (Special Red Card).
  { re: /^(.+?) put (a|\d+) cards? on the bottom of their deck\.?$/i, make: m => ({ kind: 'shuffleN', player: m[1], count: m[2] === 'a' ? 1 : +m[2], target: 'bottom' }) },
  { re: /^(\d+) cards? (?:was|were) discarded from (.+?)'s (.+?)\.?$/i, make: m => ({ kind: 'discardedFromMon', count: +m[1], targetOwner: m[2], target: m[3] }) },

  { re: /^(.+?) drew (.+?) and played it to the (Bench|Active Spot)\.?$/i, make: m => ({ kind: 'drawToBench', player: m[1], card: m[2], spot: spotOf(m[3]) }) },
  { re: /^(.+?) drew a card\.?$/i, make: m => ({ kind: 'drawHidden', player: m[1], count: 1 }) },
  { re: /^(.+?) drew (\d+) cards?\.?$/i, make: m => ({ kind: 'drawHidden', player: m[1], count: +m[2] }) },
  { re: /^(.+?) drew (.+?)\.$/i, make: m => ({ kind: 'draw', player: m[1], card: m[2] }) },

  { re: /^(.+?) played (.+?) to the (Active Spot|Bench)\.?$/i, make: m => ({ kind: 'playToSpot', player: m[1], card: m[2], spot: spotOf(m[3]) }) },
  { re: /^(.+?) played (.+?) to the Stadium spot\.?$/i, make: m => ({ kind: 'playStadium', player: m[1], card: m[2] }) },
  // Worded as a card played when none was: the Bench shrinking back to 5 after Area Zero Underdepths leaves play (TCG Live
  // and fullbench, seen 2026-12). The discard lines under it do the work.
  { re: /^(.+?) played a card\.?$/i, make: m => ({ kind: 'info', player: m[1] }) },
  { re: /^(.+?) played (.+?)\.$/i, make: m => ({ kind: 'playTrainer', player: m[1], card: m[2] }) },

  { re: /^(.+?) attached (.+?) to (.+?)'s (.+?) (in the Active Spot|on the Bench)\.?$/i, make: m => ({ kind: 'attach', player: m[1], card: m[2], targetOwner: m[3], target: m[4], spot: spotOf(m[5]) }) },
  { re: /^(.+?) attached (.+?) to (.+?) (in the Active Spot|on the Bench)\.?$/i, make: m => ({ kind: 'attach', player: m[1], card: m[2], target: m[3], spot: spotOf(m[4]) }) },
  { re: /^(.+?) evolved (.+?) to (.+?) (in the Active Spot|on the Bench)\.?$/i, make: m => ({ kind: 'evolve', player: m[1], from: m[2], card: m[3], spot: spotOf(m[4]) }) },
  { re: /^(.+?) retreated (.+?) to the Bench\.?$/i, make: m => ({ kind: 'retreat', player: m[1], card: m[2] }) },
  { re: /^(.+?)'s (.+?) is now in the Active Spot\.?$/i, make: m => ({ kind: 'nowActive', player: m[1], card: m[2] }) },
  { re: /^(.+?)'s (.+?) was switched with (.+?)'s (.+?) to become the Active Pok[eé]mon\.?$/i, make: m => ({ kind: 'switch', owner: m[1], card: m[2], targetOwner: m[3], target: m[4] }) },

  { re: /^(.+?)'s (.+?) used (.+?) on (.+?)'s (.+?) for (\d+) damage\.?(?: .*)?$/i, make: m => ({ kind: 'attack', player: m[1], card: m[2], attack: m[3], targetOwner: m[4], target: m[5], damage: +m[6] }) },
  { re: /^(.+?)'s (.+?) used (.+?)\.$/i, make: m => ({ kind: 'ability', player: m[1], card: m[2], attack: m[3] }) },
  // Seen (2026-11-28) under Munkidori's Adrena-Brain: "Me moved 3 damage counters from Me's Munkidori to Me's Meowth ex."
  // and "... moved a damage counter from ...". The log names the mover for BOTH owners, even when the counters go to the
  // opponent's Pokemon; the replay decides the target's owner from the card text (see game.ts).
  { re: /^(.+?) moved (a|\d+) damage counters? from (.+?)'s (.+?) to (.+?)'s (.+?)\.?$/i, make: m => ({ kind: 'moveCounters', player: m[1], count: m[2] === 'a' ? 1 : +m[2], owner: m[3], card: m[4], targetOwner: m[5], target: m[6] }) },
  // One counter reads "a": "Opp put a damage counter on Opp's Munkidori." (Froslass's Freezing Shroud, one line per Pokemon).
  { re: /^(.+?) put (a|\d+) damage counters? on (.+?)'s (.+?)\.?$/i, make: m => ({ kind: 'damageCounters', player: m[1], count: m[2] === 'a' ? 1 : +m[2], targetOwner: m[3], target: m[4] }) },

  { re: /^(.+?)'s (.+?) was Knocked Out!?$/i, make: m => ({ kind: 'ko', owner: m[1], card: m[2] }) },
  { re: /^(.+?) took (a|\d+) Prize cards?\.?$/i, make: m => ({ kind: 'prize', player: m[1], count: m[2] === 'a' ? 1 : +m[2] }) },
  { re: /^An? cards? (?:was|were) added to (.+?)'s hand\.?$/i, make: m => ({ kind: 'cardAddedHidden', player: m[1], count: 1 }) },
  { re: /^(\d+) cards were added to (.+?)'s hand\.?$/i, make: m => ({ kind: 'cardAddedHidden', player: m[2], count: +m[1] }) },
  { re: /^(.+?) (?:was|were) added to (.+?)'s hand\.?$/i, make: m => ({ kind: 'addedToHand', player: m[2], cards: m[1].split(/,\s*/) }) },

  { re: /^(.+?) was discarded from (.+?)'s (.+?)\.?$/i, make: m => ({ kind: 'discardFrom', card: m[1], targetOwner: m[2], target: m[3] }) },
  { re: /^(.+?) discarded (\d+) cards?\.?$/i, make: m => ({ kind: 'discard', player: m[1], count: +m[2] }) },
  { re: /^(.+?) discarded (.+?)\.$/i, make: m => ({ kind: 'discard', player: m[1], cards: m[2].split(/,\s*/) }) },
  // GUESS (no sample yet): a whole hand shown to both players, with the cards in a bullet list below it. Claw of
  // Darkness doesn't log one (2026-11-29: only the discarded card), so this is for effects that do.
  { re: /^(.+?) revealed their hand\.?$/i, make: m => ({ kind: 'reveal', player: m[1] }) },
  // Cards shown from the hand without leaving it (Weaponized Swords: "- PlayerMe revealed 2 cards." with them in a bullet
  // list, seen 2026-12). Nothing moves.
  { re: /^(.+?) revealed (\d+) cards?\.?$/i, make: m => ({ kind: 'info', player: m[1], count: +m[2] }) },
  { re: /^(.+?) shuffled their hand into their deck\.?$/i, make: m => ({ kind: 'shuffleHand', player: m[1] }) },
  { re: /^(.+?) shuffled (.+?) into their deck\.?$/i, make: m => ({ kind: 'shuffle', player: m[1], card: m[2] }) },
  { re: /^(.+?) shuffled their deck\.?$/i, make: m => ({ kind: 'shuffle', player: m[1] }) },
  // Seen (2026-11-28) under Meowth ex's Tuck Tail: "- Me moved Me's 4 cards to their hand." with the cards in a bullet
  // list below it (the Pokemon itself, then its Energy). Only the hand has been seen as the destination.
  { re: /^(.+?) moved (.+?)'s (\d+) cards to their hand\.?$/i, make: m => ({ kind: 'moveTo', player: m[1], owner: m[2], count: +m[3], target: 'their hand' }) },
  { re: /^(.+?) moved (.+?)'s (.+?) to (their hand|the Prize cards|the discard pile)\.?$/i, make: m => ({ kind: 'moveTo', player: m[1], owner: m[2], card: m[3], target: m[4] }) },
  { re: /^(.+?) ended their turn\.?$/i, make: m => ({ kind: 'endTurn', player: m[1] }) },
  { re: /^(.+?) conceded\.?$/i, make: m => ({ kind: 'concede', player: m[1] }) },
  { re: /^(.+?) wins\.?$/i, make: m => ({ kind: 'win', player: m[1] }) },
  { re: /^(.+?) was activated\.?$/i, make: m => ({ kind: 'activated', card: m[1] }) },
];

/**
 * Every word the log patterns above are written with (lowercase): "drew", "flipped", "damage", the Special
 * Conditions... A line whose words, once its names are taken out, aren't all among these isn't a TCG Live line as the
 * parser knows it (aiLabels.ts uses this to keep instructions out of what it sends an AI model).
 */
export const RULE_WORDS: ReadonlySet<string> = new Set(
  RULES.flatMap(r => r.re.source.replace(/\\[a-z]/gi, ' ').match(/[a-z]{2,}/gi) ?? []).map(w => w.toLowerCase()),
);

export interface ParsedLog {
  events: LogEvent[];
  players: string[];
  unknownCount: number;
  /** The set id this log printed for each card name (lowercase name -> "sv6_25"); lookups for this game use these. */
  cardIds: CardIds;
  /** Every set id the log printed for each name, in order; more than one means two printings of the same name. */
  cardIdsSeen: Record<string, string[]>;
  /** Which reader read it: TCG Live's, or fullbench.gg's for a converted fullbench replay (fullbenchReader.ts). */
  reader: Reader;
}

/** reader: which log format; by default, fullbench for a converted fullbench replay and TCG Live otherwise. */
export function parseLog(text: string, reader: Reader = isFullbenchLog(text) ? 'fullbench' : 'tcgLive'): ParsedLog {
  const rules = reader === 'fullbench' ? [...FULLBENCH_RULES, ...RULES] : RULES;
  const lines = text.split(/\r?\n/);
  const events: LogEvent[] = [];
  let turn = 0;
  let seq = 0;
  let turnPlayer: string | undefined;
  let lastOpening: LogEvent | undefined;
  const ownTurns: Record<string, number> = {};
  const cardIds: CardIds = {};
  const cardIdsSeen: Record<string, string[]> = {};
  const rememberIds = (original: string, names: (string | undefined)[]) => {
    for (const [raw, name] of idsOn(original, names)) {
      const id = raw.toLowerCase(); const k = nameKey(name);
      cardIds[k] = id;
      if (!(cardIdsSeen[k] ??= []).includes(id)) cardIdsSeen[k].push(id);
    }
  };

  lines.forEach((rawLine, i) => {
    // Remove table artifacts ("| ... |") some copy paths add.
    const original = norm(rawLine.replace(/^\s*\|/, '').replace(/\|\s*$/, ''));
    if (!original || /^setup$/i.test(original)) return;
    let s = stripIds(original);
    let sub = false;
    if (/^- /.test(s)) { sub = true; s = s.slice(2).trim(); }

    // Bullet lists name the cards of the line above them.
    if (/^•/.test(s)) {
      const cards = s.replace(/^•\s*/, '').split(/,\s*/).map(norm).filter(Boolean);
      rememberIds(original, cards);
      const parent = events[events.length - 1];
      if (!parent) return;
      parent.raw += (parent.raw.endsWith(':') ? ' ' : ': ') + cards.join(', ');
      if (parent.kind === 'info' && /drawn cards/i.test(parent.raw) && lastOpening) {
        lastOpening.cards = cards;
      } else if (parent.kind !== 'info') {
        parent.cards = [...(parent.cards ?? []), ...cards];
      }
      return;
    }

    let ev: LogEvent = { idx: events.length, line: i + 1, raw: s, sub, kind: 'unknown', turn, seq, turnPlayer };
    for (const r of rules) {
      const m = s.match(r.re);
      if (m) {
        ev = { ...ev, ...r.make(m) };
        for (const k of ['player', 'owner', 'card', 'target', 'targetOwner', 'from'] as const) {
          if (typeof ev[k] === 'string') (ev as unknown as Record<string, string>)[k] = norm(ev[k] as string);
        }
        if (ev.cards) ev.cards = ev.cards.map(norm).filter(Boolean);
        break;
      }
    }
    rememberIds(original, [ev.card, ev.target, ev.from, ...(ev.cards ?? [])]);
    const prints = printsOn(original, [ev.card, ev.target, ev.from]);
    if (prints) ev.prints = prints;
    if (ev.kind === 'turn' && ev.player) {
      seq++;
      ownTurns[ev.player] = (ownTurns[ev.player] ?? 0) + 1;
      turn = ev.count ?? ownTurns[ev.player];
      turnPlayer = ev.player;
      ev.count = turn; ev.turn = turn; ev.seq = seq; ev.turnPlayer = turnPlayer;
    }
    if (ev.kind === 'openingHand') lastOpening = ev;
    events.push(ev);
  });

  // Players: collect from turn headers and opening hands, in order of appearance.
  const players: string[] = [];
  for (const e of events) {
    if ((e.kind === 'turn' || e.kind === 'openingHand') && e.player && !players.includes(e.player)) players.push(e.player);
  }
  if (players.length < 2) {
    for (const e of events) if (e.player && !players.includes(e.player) && players.length < 2) players.push(e.player);
  }
  // "X's Y" patterns read a card name with its own "'s" (Ethan's Ho-Oh ex, N's Zoroark ex) as an owner when the line
  // names no owner ("Opp attached Fire Energy to Ethan's Ho-Oh ex on the Bench"). An owner that isn't a player is part of
  // the card's name.
  if (players.length === 2) {
    for (const e of events) {
      for (const [o, c] of [['owner', 'card'], ['targetOwner', 'target']] as const) {
        const who = e[o];
        if (who && !players.includes(who) && e[c]) { e[c] = `${who}'s ${e[c]}`; delete e[o]; }
      }
    }
  }
  if (reader === 'fullbench') fullbenchAfter(events, cardIds);
  return { events, players, unknownCount: events.filter(e => e.kind === 'unknown').length, cardIds, cardIdsSeen, reader };
}

/**
 * Lines the replay can't apply: unrecognised ones, and a "moved X's N cards to their hand" line with no card list
 * under it (the replay can't tell which cards moved). The log check counts these as unread.
 */
/**
 * The player's turn-start draw for the turn header at headerIdx, if the log shows it. It is the first line after the header,
 * past any info lines (trainingcourt.app puts its Prize count lines between the header and the draw).
 */
export function turnDraw(events: LogEvent[], headerIdx: number, player: string): LogEvent | undefined {
  let i = headerIdx + 1;
  while (events[i]?.kind === 'info' && !events[i].sub) i++;
  const d = events[i];
  return d && !d.sub && d.player === player && (d.kind === 'draw' || d.kind === 'drawHidden') ? d : undefined;
}
/**
 * The index of the board a turn starts on: after its draw, else after the header. snaps[i + 1] is the board after event i.
 * Engine lines are played from it, as the review rates them from it (policy.ts).
 */
export const turnStartSnap = (events: LogEvent[], headerIdx: number, player: string) => (turnDraw(events, headerIdx, player)?.idx ?? headerIdx) + 1;
export const isUnread = (e: LogEvent) => e.kind === 'unknown' || (e.kind === 'moveTo' && !e.card && !e.cards?.length);

/** Who took the first turn: the first turn header, or the setup line where a player chose to go first or second. */
export function firstPlayer(p: ParsedLog): string | undefined {
  const t = p.events.find(e => e.kind === 'turn' && e.player);
  if (t) return t.player;
  const d = p.events.find(e => e.kind === 'first' && e.player);
  if (!d) return undefined;
  return d.card?.toLowerCase() === 'first' ? d.player : p.players.find(x => x !== d.player);
}

/** [set id, name] for each name that the original line prefixes with a set id. */
function idsOn(original: string, names: (string | undefined)[]): [string, string][] {
  const out: [string, string][] = [];
  for (const n of names) {
    if (!n) continue;
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = original.match(new RegExp(`\\(([a-z0-9-]+_[a-z0-9-]+(?:_[a-z0-9]+)*)\\)\\s*${esc}`, 'i'));
    if (m) out.push([m[1], n]);
  }
  return out;
}

function printsOn(original: string, names: (string | undefined)[]): Record<string, string[]> | undefined {
  let out: Record<string, string[]> | undefined;
  for (const n of names) {
    if (!n || out?.[nameKey(n)]) continue;
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const ids = [...original.matchAll(new RegExp(`\\(([a-z0-9-]+_[a-z0-9-]+(?:_[a-z0-9]+)*)\\)\\s*${esc}(?![\\w-])`, 'gi'))].map(m => m[1].toLowerCase());
    if (ids.length) (out ??= {})[nameKey(n)] = ids;
  }
  return out;
}

/**
 * Decide which player is the user. In TCG Live the exporting player's own draws are named
 * ("Avin drew Nest Ball.") while the opponent's are hidden ("Opp drew a card."), and only
 * your own opening hand is listed. Score both players on that.
 */
export function detectUser(p: ParsedLog): { user: string; opponent: string; confidence: number } {
  const [a, b = 'Opponent'] = p.players;
  const score: Record<string, number> = { [a]: 0, [b]: 0 };
  for (const e of p.events) {
    if (!e.player || !(e.player in score)) continue;
    if (e.kind === 'draw' && !e.sub) score[e.player] += 2;          // "Avin drew Nest Ball." at turn start
    if (e.kind === 'drawHidden' && !e.sub && !e.cards) score[e.player] -= 2; // "Opp drew a card."
    if (e.kind === 'addedToHand') score[e.player] += 1;             // named Prize cards
    if (e.kind === 'cardAddedHidden') score[e.player] -= 1;         // hidden Prize cards
    if (e.kind === 'openingHand' && e.cards) score[e.player] += 1;
  }
  const user = score[a] >= score[b] ? a : b;
  const opponent = user === a ? b : a;
  const diff = Math.abs(score[a] - score[b]);
  return { user, opponent, confidence: Math.min(1, diff / 10) };
}
