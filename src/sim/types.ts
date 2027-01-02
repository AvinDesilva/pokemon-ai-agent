// The simulator's state (docs/simulator.md). Plain data only, so a game copies with structuredClone (search needs
// copies) and serialises to JSON (replays, worker messages). Cards are numbers: `keys[uid]` is the card's TCGdex key.

export type PlayerId = 0 | 1;

export interface Conditions {
  poisoned?: boolean;
  burned?: boolean;
  asleep?: boolean;
  confused?: boolean;
  /** The game turn it was Paralyzed on; it recovers at the Checkup after its owner's next turn. */
  paralyzed?: number;
}

/** A Pokémon in play: its cards (the Basic first, the top card last) and what is attached. */
export interface Mon {
  stack: number[];
  energy: number[];
  tool: number | null;
  /** Damage in HP (10 per damage counter). */
  dmg: number;
  cond: Conditions;
  /** Game turn it came into play, and the turn it last evolved (no evolving it again that turn). */
  playedTurn: number;
  evolvedTurn: number;
  /** "During your next turn, this Pokémon can't use attacks": the game turn that holds. */
  noAttackTurn?: number;
  /** "During your opponent's next turn, the Defending Pokémon can't retreat." */
  noRetreatTurn?: number;
  /** "Prevent all damage from and effects of attacks done to this Pokémon" during this game turn. */
  shieldTurn?: number;
  /** "This Pokémon takes 30 less damage from attacks" during this game turn (Protect Charge). */
  guardTurn?: number;
  /** How much less damage Protect Charge takes (30 unless the card says otherwise). */
  guardBy?: number;
  /** Growl: "During your opponent's next turn, attacks used by the Defending Pokémon do 20 less damage": the game turn. */
  weakTurn?: number;
  /** How much less (Growl: 20). */
  weakBy?: number;
  /** "During your next turn, this Pokémon can't use <attack>" (Impact Blow): the attack and the game turn. */
  lockAttack?: [string, number];
  /** The game turn it last took damage from an opponent's attack (Lillie's Pearl). */
  hitTurn?: number;
}

export interface Player {
  /** Index 0 is the top of the deck. */
  deck: number[];
  hand: number[];
  discard: number[];
  prizes: number[];
  active: Mon | null;
  bench: Mon[];
  /** Game turn one of this player's Pokémon was last Knocked Out on (-1 if never). */
  koTurn: number;
  mulligans: number;
  /**
   * What the other player knows about this one's hidden cards (the sampler, src/sim/sampler.ts, keeps these fixed):
   * cards in this hand the opponent has seen go in (searched and revealed, taken back from the discard pile or play).
   */
  shown: number[];
  /** This player has looked through their deck since the Prize cards were set, so knows which cards are prized. */
  prizesSeen: boolean;
  /** Cards this player put on the bottom of their deck since it was last shuffled, in order (the last is the bottom). */
  bottom: number[];
  /**
   * Evidence memory for the other player's beliefs: for each card (TCGdex key), the most copies of this player's they
   * have seen at once (in play, discarded, a Stadium, revealed in the hand), as of the last time public cards went back
   * into hiding. Read it with `seenMax(state, player)` (engine.ts), which adds what is public now. The sampler doesn't
   * check guessed lists against it, since those cards may be hidden again.
   */
  seenMax: Record<string, number>;
  /** Cards this player put on top of their deck (Ciphermaniac's Codebreaking) since it was last shuffled, in order. */
  top: number[];
}

export interface Option {
  /** What a person would read: "Attach Basic Darkness Energy to N's Zorua (Bench 2)". */
  label: string;
  /** Machine-readable payload for the continuation. */
  v: number[];
}

/** A continuation: which handler runs next and the data it needs. Data, not a closure, so the state stays copyable. */
export interface Cont { fn: string; d?: unknown }

/** A decision a player must make now. Pick between min and max distinct option indices. */
export interface Choice {
  player: PlayerId;
  kind: string;
  prompt: string;
  options: Option[];
  min: number;
  max: number;
  cont: Cont;
  /** For a choice of Pokémon (pickMon): whose they are. */
  owner?: PlayerId;
}

export interface TurnFlags {
  energyAttached: boolean;
  supporterPlayed: boolean;
  retreated: boolean;
  stadiumPlayed: boolean;
  /** Abilities used this turn: "uid:Ability" for once-per-Pokémon ones, "p0:Name" for once-per-player ones. */
  used: string[];
  /** Black Belt's Training: extra damage to the opponent's Active Pokémon ex this turn. */
  exBoost: number;
  /** Gladion's Final Battle: extra damage to the opponent's Active Pokémon from attackers without a Rule Box. */
  plainBoost: number;
}

export interface GameState {
  keys: string[];
  p: [Player, Player];
  /** Game turn, 1 = the first player's first turn; 0 during setup. */
  turn: number;
  cur: PlayerId;
  first: PlayerId;
  phase: 'setup' | 'main' | 'between' | 'over';
  stadium: { uid: number; owner: PlayerId } | null;
  rng: number;
  flags: TurnFlags;
  /** The game turn each player can't play Items in (Itchy Pollen), else -1. */
  itemLock: [number, number];
  /** Bench spots taken away from each player, for measuring what a spot is worth (benchRoom.ts); absent in a real game. */
  benchCut?: [number, number];
  pending: Choice | null;
  stack: Cont[];
  /** 1 if player 0 won, 0 if player 1 won, 0.5 for a draw; null while the game goes on. */
  result: number | null;
  /** Why the game ended. */
  reason?: string;
  /** Turn limit: past it the game is a draw (a guard against agents that never attack). */
  maxTurns: number;
  log?: string[];
  /**
   * Coin flips to use instead of random ones (true = heads), taken in order: the rules check (replayCheck.ts) replays a
   * real game's flips this way. `coinsShort` counts flips asked for once the list was empty.
   */
  coins?: boolean[];
  coinsShort?: number;
  /** A tiebreaker game after both players met a win condition at once: the first Prize card taken wins. */
  tiebreaker?: boolean;
}
