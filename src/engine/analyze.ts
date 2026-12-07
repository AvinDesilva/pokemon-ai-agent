import { parseLog, detectUser, firstPlayer, type ParsedLog } from './parser';
import { replay, inferHiddenHand, type Snapshot } from './game';
import { buildKnowledge, archetype, type Knowledge } from './knowledge';
import { reviewGame, type TurnReview } from './policy';
import { parseDecklist, deckSearchEvents, type DeckEntry } from './prizes';
import { withCardIds } from './cards';
import { settleMootDoubts } from './worlds';

export interface Analysis {
  parsed: ParsedLog;
  snaps: Snapshot[];
  k: Knowledge;
  user: string;
  opponent: string;
  confidence: number;
  userDeck: string;
  oppDeck: string;
  reviews: TurnReview[];
  /** hidden[i]: cards in the user's hand at snapshot i that the log only names later (e.g. the hand kept after mulligans). */
  hidden: string[][];
  searches: number[];
  deck: DeckEntry[];
  accuracy: number | null;
  winner?: string;
  /** Who took the first turn of the game. */
  firstPlayer?: string;
}

/**
 * checkWorlds: review each uncertain turn again on every board its doubt allows (worlds.ts; marks sameEitherWay). It can
 * take several times as long as the review itself, so the app leaves it off and the dataset and eval scripts turn it on.
 */
export interface AnalyzeOptions { checkWorlds?: boolean }

export function analyze(log: string, decklist: string, swap = false, opts: AnalyzeOptions = {}): Analysis | { error: string } {
  const parsed = parseLog(log);
  if (parsed.players.length < 2 || !parsed.events.some(e => e.kind === 'turn')) {
    return { error: "This doesn't look like a TCG Live battle log. Copy it from the Battle Log screen after a match (the export button at the top right), then paste it here." };
  }
  // Every card lookup in the review uses this game's own set ids.
  return withCardIds(parsed.cardIds, () => {
    const det = detectUser(parsed);
    const user = swap ? det.opponent : det.user;
    const opponent = swap ? det.user : det.opponent;
    const snaps = replay(parsed);
    const k = buildKnowledge(parsed, snaps);
    const last = snaps[snaps.length - 1];
    const deck = decklist.trim() ? parseDecklist(decklist) : [];
    // In a swapped review the opponent exported the log, so the hand it names for them is theirs alone.
    const reviews = reviewGame(parsed, snaps, k, user, opponent, deck, opponent === det.user);
    // Uncertain turns where the doubt changes nothing: the same verdict (and training row) on every board it allows.
    if (opts.checkWorlds) settleMootDoubts(reviews, parsed, snaps, k, user, opponent, deck, opponent === det.user, firstPlayer(parsed) ?? parsed.events.find(e => e.kind === 'turn')?.player);
    const rated = reviews.flatMap(r => (r.accuracy === null ? [] : [r.accuracy]));
    const accuracy = rated.length ? Math.round(rated.reduce((a, x) => a + x, 0) / rated.length) : null;
    return {
      parsed, snaps, k, user, opponent, confidence: det.confidence,
      userDeck: archetype(parsed, k, user, last.sides[user].seen),
      oppDeck: archetype(parsed, k, opponent, last.sides[opponent].seen),
      reviews, hidden: inferHiddenHand(parsed, snaps, user), searches: deckSearchEvents(parsed, user), deck,
      accuracy, winner: last.winner, firstPlayer: firstPlayer(parsed),
    };
  });
}

/** How tryAnalyze's error starts when the engine threw (a fault in the engine, not in the log). */
export const REVIEW_FAILED = 'The review failed on this game';

/**
 * analyze, but a log that makes the engine throw comes back as an error for that log instead of crashing the screen
 * showing it.
 */
export function tryAnalyze(log: string, decklist: string, swap = false, opts: AnalyzeOptions = {}): Analysis | { error: string } {
  try {
    return analyze(log, decklist, swap, opts);
  } catch (e) {
    return { error: `${REVIEW_FAILED}: ${e instanceof Error ? e.message : String(e)}` };
  }
}
