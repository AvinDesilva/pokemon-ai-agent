// Calibration (docs/training-pool-plan.md, part 3): the gold set the admin labels, and players' blind answers on it.
// The shapes the pages use, and the pure sums they show. Reading and writing Supabase is in cloud.ts.
import type { Analysis } from './engine/analyze';
import { ENGINE_VERSION, type TurnReview } from './engine/policy';
import { MAX_CALIBRATION_MODELS, RECHECK_ODDS, type Tier } from './engine/pool';
import type { HumanLabel, LabelInput, LabelRecord } from './library';
import { analyzePool, poolModel } from './share';

/** A gold game as a player reads it: the anonymised log, never the admin's note or who added it. */
export interface GoldGame { id: string; log: string; deck: string; active: boolean; createdAt: string }

/** A gold game as an admin reads it (admin_gold_games). */
export interface AdminGoldGame extends GoldGame { note: string | null; addedBy: string | null }

/** One of the admin's gold labels. */
export interface GoldLabel { goldGameId: string; seq: number; turn: number; label: HumanLabel; confidence: 1 | 2 | 3; at: string }

/** One blind answer on a gold turn: the player's own (model '') or one of their AI models'. Final once saved. */
export interface CalibrationAnswer {
  goldGameId: string; seq: number; turn: number; kind: 'person' | 'ai'; model: string;
  label: HumanLabel; confidence: 1 | 2 | 3; at: string;
}

/** A labeler's tier, as a player can read it: no agreement numbers. */
export interface TierRow { model: string; tier: Tier; updatedAt: string }

/** A gold game and the engine's reading of it (from PlayerMe's side), or why it doesn't read. */
export type ReadGold<G extends GoldGame = GoldGame> = { game: G; a: Analysis } | { game: G; error: string };

/**
 * A saved answer or gold label, in the shape the game screen shows a label in. The engine's verdict "then" is the
 * current one: neither table keeps it, and the comparison card would otherwise say it changed.
 */
export function asLabelRecord(x: { goldGameId: string; seq: number; turn: number; label: HumanLabel; confidence: 1 | 2 | 3; at: string }, r: TurnReview | undefined, labeler: string): LabelRecord {
  return {
    gameId: x.goldGameId, seq: x.seq, turn: x.turn, labeler, label: x.label, confidence: x.confidence, at: x.at,
    engine: { label: r?.label ?? 'Unrated', gap: r?.gap ?? 0, version: ENGINE_VERSION },
  };
}

/** One labeler's labels on a game, by turn (seq), for the game screen. */
export function labelMap<T extends { goldGameId: string; seq: number; turn: number; label: HumanLabel; confidence: 1 | 2 | 3; at: string }>(
  a: Analysis, gameId: string, rows: T[], labeler: string,
): Map<number, LabelRecord> {
  const bySeq = new Map(a.reviews.map(r => [r.seq, r]));
  return new Map(rows.filter(x => x.goldGameId === gameId && bySeq.has(x.seq)).map(x => [x.seq, asLabelRecord(x, bySeq.get(x.seq), labeler)]));
}

/** The person's own answers (model ''), or one AI model's. */
export const answersBy = (answers: CalibrationAnswer[], model = '') =>
  answers.filter(x => (model ? x.kind === 'ai' && x.model === model : x.kind === 'person'));

/** The AI model names this account has calibrated, in the order first used. */
export function modelsUsed(answers: CalibrationAnswer[]): string[] {
  const out: string[] = [];
  for (const x of [...answers].sort((p, q) => p.at.localeCompare(q.at))) if (x.kind === 'ai' && !out.includes(x.model)) out.push(x.model);
  return out;
}

/** How far a labeler is through the gold set: turns answered, of them the rated ones (not Unsure), and all turns. */
export function progress(games: ReadGold[], answers: CalibrationAnswer[]): { done: number; rated: number; total: number; byGame: Map<string, number> } {
  const byGame = new Map<string, number>();
  let done = 0; let rated = 0; let total = 0;
  for (const g of games) {
    if ('error' in g) continue;
    const seqs = new Set(g.a.reviews.map(r => r.seq));
    const mine = answers.filter(x => x.goldGameId === g.game.id && seqs.has(x.seq));
    byGame.set(g.game.id, mine.length);
    done += mine.length;
    rated += mine.filter(x => x.label !== 'Unsure').length;
    total += seqs.size;
  }
  return { done, rated, total, byGame };
}

/**
 * New answers for a gold game, as calibration_labels takes them. Turns already answered under the same labeler are
 * left out (answers are final), and counted in `kept`.
 */
export function newAnswers(
  goldGameId: string, items: { review: TurnReview; input: LabelInput }[], who: { kind: 'person' } | { kind: 'ai'; model: string },
  existing: CalibrationAnswer[],
): { rows: CalibrationAnswer[]; kept: number } | { error: string } {
  const model = who.kind === 'ai' ? poolModel(who.model) : '';
  if (model === null) return { error: `“${who.kind === 'ai' ? who.model : ''}” can't be used as a model name in calibration.` };
  const done = new Set(existing.filter(x => x.goldGameId === goldGameId && x.kind === who.kind && x.model === model).map(x => x.seq));
  const at = new Date().toISOString();
  const rows: CalibrationAnswer[] = [];
  let kept = 0;
  for (const { review: r, input } of items) {
    if (done.has(r.seq)) { kept++; continue; }
    done.add(r.seq);
    rows.push({ goldGameId, seq: r.seq, turn: r.turn, kind: who.kind, model, label: input.label, confidence: input.confidence, at });
  }
  return { rows, kept };
}

/**
 * Whether to offer a trusted labeler a gold game as they start labeling a game of their own (1 in RECHECK_ODDS
 * sessions), so drift shows up after calibration. Only when they're trusted and some gold turn is still unanswered.
 */
export const offerRecheck = (tiers: TierRow[], unanswered: number, roll: number) =>
  unanswered > 0 && tiers.some(t => t.model === '' && t.tier === 'trusted') && roll < RECHECK_ODDS;

/** What a tier means, for the player. */
export const TIER_TEXT: Record<Tier | 'none', string> = {
  none: 'Not rated yet',
  calibrating: 'Calibrating',
  trusted: 'Trusted: your shared games can count automatically',
  demoted: 'Not trusted for now: your shared games wait for an admin',
};

/**
 * A gold game's short name, from its id: the same for admins and players, and unchanged when other games are retired
 * (players see active games only, so a number in the list would shift).
 */
export const goldCode = (id: string) => id.replace(/-/g, '').slice(0, 6).toUpperCase();

/** Reads each gold game from PlayerMe's side, oldest first. */
export function readGold<G extends GoldGame>(games: G[]): ReadGold<G>[] {
  return [...games].sort((p, q) => p.createdAt.localeCompare(q.createdAt) || p.id.localeCompare(q.id)).map(game => {
    const a = analyzePool(game.log, game.deck);
    return 'error' in a ? { game, error: a.error } : { game, a };
  });
}

/**
 * The admin's AI labels on a game going into the gold set, as each model's calibration answers (one per turn per model:
 * the latest), or why they can't go in: a labeler name calibration can't use, two names that would be the same model,
 * or more model names than one account may calibrate, counting the ones it has already (`used`).
 */
export function aiAnswersFrom(labels: LabelRecord[], gameId: string, seqs: Set<number>, names: string[], used: string[]):
  { rows: Omit<CalibrationAnswer, 'goldGameId'>[] } | { error: string } {
  const byModel = new Map<string, string>();
  for (const name of names) {
    const model = poolModel(name);
    if (!model) return { error: `“${name}” can't be used as a model name in calibration.` };
    const other = byModel.get(model);
    if (other) return { error: `“${other}” and “${name}” would both be “${model}” in calibration. Tick only one of them.` };
    byModel.set(model, name);
  }
  const fresh = [...byModel.keys()].filter(m => !used.includes(m));
  if (used.length + fresh.length > MAX_CALIBRATION_MODELS) {
    return { error: `One account can calibrate at most ${MAX_CALIBRATION_MODELS} AI model names, and yours has ${used.length} already${used.length ? ` (${used.join(', ')})` : ''}. Tick fewer models, or only ones it has already.` };
  }
  const rows = [...byModel].flatMap(([model, name]) => {
    const latest = new Map(labels.filter(l => l.gameId === gameId && l.labeler === name && seqs.has(l.seq))
      .sort((p, q) => p.at.localeCompare(q.at)).map(l => [l.seq, l]));
    return [...latest.values()].map(l => ({ seq: l.seq, turn: l.turn, kind: 'ai' as const, model, label: l.label, confidence: l.confidence, at: l.at }));
  });
  return { rows };
}

/** Where one gold game stands, for the admin: what's left to label, or whether it counts. */
export function goldState(g: { turns: number; labeled: number; rated: number; active: boolean }): { done: boolean; text: string } {
  if (!g.turns) return { done: true, text: 'This game has no turns of PlayerMe\'s to label, so it doesn\'t count' };
  if (g.labeled < g.turns) return { done: false, text: `${g.labeled} of ${g.turns} turns labeled. Next: label the other ${g.turns - g.labeled}` };
  if (!g.rated) return { done: true, text: `All ${g.turns} turns labeled, but all Unsure, so none count` };
  if (!g.active) return { done: true, text: `All ${g.turns} turns labeled. Retired: answers already given count, and it takes no new ones` };
  return { done: true, text: `All ${g.turns} turns labeled: ${g.rated} count toward calibration` };
}
