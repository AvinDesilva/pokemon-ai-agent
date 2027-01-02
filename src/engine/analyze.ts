import { parseLog, detectUser, firstPlayer, type ParsedLog } from './parser';
import { replay, inferHiddenHand, type Snapshot } from './game';
import { buildKnowledge, archetype, type Knowledge } from './knowledge';
import { reviewGame, type TurnReview, type ReviewOptions } from './policy';
import { parseDecklist, deckSearchEvents, type DeckEntry } from './prizes';
import { withCardIds } from './cards';
import { settleMootDoubts } from './worlds';
import { turnScript } from './order';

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
 * Without it, a turn whose doubt allows no other board (like copies traded, or boards a damage breakdown rules out) is
 * still marked, as that needs no second review.
 */
export interface AnalyzeOptions {
  checkWorlds?: boolean;
  /** Run the order check on every turn (order.ts). Slow: the app runs it in a background worker (orderWorker.ts). */
  order?: ReviewOptions['order'];
  /** Run the draw-Supporter check on every turn (drawCheck.ts). Slow like the order check; it can change labels. */
  draw?: ReviewOptions['draw'];
}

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
    const reviews = reviewGame(parsed, snaps, k, user, opponent, deck, opponent === det.user, undefined, { order: opts.order, draw: opts.draw });
    // Uncertain turns where the doubt changes nothing: the same verdict (and training row) on every board it allows.
    // Without checkWorlds only the cheap part runs: turns whose every other board is the same board or one the turn's own
    // lines rule out.
    settleMootDoubts(reviews, parsed, snaps, k, user, opponent, deck, opponent === det.user, firstPlayer(parsed) ?? parsed.events.find(e => e.kind === 'turn')?.player, !!opts.checkWorlds);
    const accuracy = gameAccuracy(reviews);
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

/**
 * One turn's background result, by half-turn: the order check (TurnReview.order / orderSkipped) and the draw-Supporter
 * check (TurnReview.draw / drawSkipped). Where the draw check ran, it also carries the turn's new label, gap, accuracy,
 * plan, reason and notes, which replace the first pass's. For an uncertain turn it carries the worlds check's verdict,
 * which the first pass in the app leaves out: TurnReview.sameEitherWay, or, when the boards disagree, the label, gap and
 * accuracy from their mean gap and TurnReview.boards (engine 35), which replace the first pass's.
 */
export type OrderResult = { seq: number } & Partial<Pick<TurnReview, 'order' | 'orderSkipped' | 'draw' | 'drawSkipped' | 'steps' | 'label' | 'gap' | 'accuracy' | 'plan' | 'reason' | 'notes' | 'unread' | 'engineBetter' | 'engineScore' | 'sameEitherWay' | 'boards' | 'boardUnrated'>>;

/** The review's game accuracy (Analysis.accuracy): the mean over its rated turns. */
export function gameAccuracy(reviews: TurnReview[]): number | null {
  const rated = reviews.flatMap(r => (r.accuracy === null ? [] : [r.accuracy]));
  return rated.length ? Math.round(rated.reduce((a, x) => a + x, 0) / rated.length) : null;
}

/**
 * The order check for a whole game, a turn at a time, for a background worker (src/orderWorker.ts): the turns most
 * likely to have an order problem first (a commitment before a draw), then the rest. `onTurn` reports each turn as it
 * finishes. The review itself is analyze's; this adds TurnReview.order, the draw-Supporter check's verdict (TurnReview.draw) and what single steps cost (TurnReview.steps). Throws like analyze on a broken game.
 */
export function orderCheckGame(log: string, decklist: string, swap: boolean, order: NonNullable<AnalyzeOptions['order']>,
  onTurn?: (r: OrderResult, done: number, total: number) => void): OrderResult[] {
  const a = analyze(log, decklist, swap);
  if ('error' in a) throw new Error(a.error);
  return withCardIds(a.parsed.cardIds, () => {
    const oppExported = a.opponent === detectUser(a.parsed).user;
    const evs = a.parsed.events;
    const first = a.firstPlayer ?? evs.find(e => e.kind === 'turn')?.player;
    const commitFirst = (r: TurnReview) => {
      const s = turnScript(evs, r.startEvent + 1, r.endEvent, a.user);
      return s.some((x, i) => x.how === 'draw' && i > 0 && s[i - 1].kind === 'commit');
    };
    const turns = [...a.reviews].sort((x, y) => +commitFirst(y) - +commitFirst(x) || x.seq - y.seq);
    const out: OrderResult[] = [];
    for (const r of turns) {
      const rv = reviewGame(a.parsed, a.snaps, a.k, a.user, a.opponent, a.deck, oppExported, new Set([r.startEvent]), { order, draw: order })[0];
      const res: OrderResult = {
        seq: r.seq, ...(rv?.order ? { order: rv.order } : {}), ...(rv?.orderSkipped ? { orderSkipped: rv.orderSkipped } : {}),
        ...(rv?.drawSkipped ? { drawSkipped: rv.drawSkipped } : {}), ...(rv?.steps ? { steps: rv.steps } : {}),
        // The draw check's verdict replaces the first pass's label, plan and notes (the worlds check isn't re-run here).
        ...(rv?.draw ? { draw: rv.draw, label: rv.draw.label, gap: rv.gap, accuracy: rv.accuracy, plan: rv.plan, reason: rv.reason, notes: rv.notes, unread: rv.unread, engineBetter: rv.engineBetter, engineScore: rv.engineScore } : {}),
      };
      // An uncertain turn the review left open is reviewed on the other boards its doubt allows (worlds.ts), which the
      // first pass skips for time. Not after a draw-check verdict, which the other boards weren't checked against.
      if (r.uncertain && !r.sameEitherWay && !rv?.draw) {
        const one = { ...r };
        settleMootDoubts([one], a.parsed, a.snaps, a.k, a.user, a.opponent, a.deck, oppExported, first);
        if (one.sameEitherWay) res.sameEitherWay = one.sameEitherWay;
        if (one.boards) Object.assign(res, { boards: one.boards, label: one.label, gap: one.gap, accuracy: one.accuracy, reason: one.reason });
        if (one.boardUnrated) res.boardUnrated = true;
      }
      out.push(res);
      onTurn?.(res, out.length, turns.length);
    }
    return out;
  });
}
