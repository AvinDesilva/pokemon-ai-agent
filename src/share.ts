// Sharing a game into the training pool (docs/training-pool-plan.md, part 2): the game anonymised to PlayerMe /
// PlayerOpp, its labels in the shape the database's share_pool_game takes, and the key the database files it under, so
// a library game can be matched to its share. Pure, apart from the hash (Web Crypto), so tests run it in node.
import { anonymiser, gameCardNames } from './engine/aiLabels';
import { tryAnalyze, type Analysis } from './engine/analyze';
import { isAiLabeler, type HumanLabel, type LabelRecord } from './library';

/** The two players' names in a pool log: the player who shares it, and their opponent. */
export const POOL_ME = 'PlayerMe';
export const POOL_OPP = 'PlayerOpp';

/** The consent text's version (Share.tsx): recorded with each share. Raise it whenever that text changes. */
export const CONSENT_VERSION = 1;

/** What the database takes (supabase/migrations/20261129120100_training_pool.sql). */
export const POOL_LIMITS = { logBytes: 256_000, deckBytes: 20_000, labels: 200, betterLineChars: 500, perDay: 50 };

export type PoolStatus = 'pending' | 'held' | 'approved' | 'rejected';

/** One of the player's shared games, as they can read it back. */
export interface PoolShare { id: string; logKey: string; status: PoolStatus; reason: string | null; createdAt: string }

/** One label, as share_pool_game takes it. */
export interface PoolLabel {
  seq: number; turn: number; kind: 'person' | 'ai'; model?: string; label: HumanLabel; confidence: 1 | 2 | 3;
  better_line?: string; at: string;
}

/** A game ready to share: the anonymised log and deck list, and the labels. */
export interface Shareable { log: string; deck: string; labels: PoolLabel[] }

/** The model name the pool files an AI labeler's labels under ("ai:gpt-5" is "gpt-5"), or null if none fits. */
export function poolModel(labeler: string): string | null {
  const m = labeler.trim().toLowerCase().replace(/^ai:/, '').replace(/\s+/g, '-').replace(/[^a-z0-9._-]/g, '-')
    .replace(/^[^a-z0-9]+/, '').slice(0, 37);
  return /^[a-z0-9][a-z0-9._-]{0,36}$/.test(m) ? m : null;
}

/** Replaces the game's two player names with PlayerMe (the player sharing it) and PlayerOpp. */
export const poolAnonymiser = (a: Analysis) => anonymiser(a.user, a.opponent, gameCardNames(a), [POOL_ME, POOL_OPP]);

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** The player names a parsed line carries. */
const namesIn = (a: Analysis) => a.parsed.events.flatMap(e => [e.player, e.owner, e.targetOwner, e.turnPlayer]).filter((x): x is string => !!x);

/**
 * The game as the pool takes it, or why it can't be shared. `labels` are this game's labels; `person` is the player's
 * own labeler name, and `models` the AI labeler names they ticked. Before anything is sent it checks:
 * - the log names only PlayerMe and PlayerOpp, the check the pool's job makes again;
 * - the anonymised log reads as the same game, with the same turns, so every label still points at its turn;
 * - the sizes and the label count fit what the database takes.
 */
export function prepareShare(a: Analysis, game: { log: string; deck: string }, labels: LabelRecord[], person: string, models: string[]): Shareable | { error: string } {
  if (isAiLabeler(person)) return { error: `“${person}” is an AI model's labeler name. Pick your own name on the battle logs page first.` };
  const anon = poolAnonymiser(a);
  const log = anon(game.log);
  const deck = anon(game.deck ?? '');
  const fail = { error: "I couldn't take the player names out of this game's log safely, so it can't be shared." };
  // The same game read again, with PlayerMe as the player.
  let b = tryAnalyze(log, '', false);
  if (!('error' in b) && b.user !== POOL_ME) b = tryAnalyze(log, '', true);
  if ('error' in b || b.user !== POOL_ME || b.opponent !== POOL_OPP) return fail;
  if (!namesIn(b).every(n => n === POOL_ME || n === POOL_OPP) || b.parsed.players.length !== 2) return fail;
  const turns = (x: Analysis) => JSON.stringify(x.reviews.map(r => [r.seq, r.turn]));
  if (turns(a) !== turns(b)) return fail;
  if (bytes(log) > POOL_LIMITS.logBytes) return { error: 'This game\'s log is too long to share (over 256 KB).' };
  if (bytes(deck) > POOL_LIMITS.deckBytes) return { error: 'This game\'s deck list is too long to share.' };

  const seqs = new Set(a.reviews.map(r => r.seq));
  const out: PoolLabel[] = [];
  const add = (l: LabelRecord, kind: 'person' | 'ai', model?: string) => {
    if (!seqs.has(l.seq)) return;
    const better = l.betterLine ? anon(l.betterLine).trim().slice(0, POOL_LIMITS.betterLineChars) : '';
    out.push({
      seq: l.seq, turn: l.turn, kind, ...(model ? { model } : {}), label: l.label, confidence: l.confidence,
      ...(better ? { better_line: better } : {}), at: isNaN(Date.parse(l.at)) ? new Date().toISOString() : l.at,
    });
  };
  for (const l of labels) if (l.labeler === person) add(l, 'person');
  const taken = new Map<string, string>();
  for (const name of models) {
    const model = poolModel(name);
    if (!model) return { error: `“${name}” can't be used as a model name in the pool.` };
    const other = taken.get(model);
    if (other) return { error: `“${other}” and “${name}” would both be “${model}” in the pool. Tick only one of them.` };
    taken.set(model, name);
    for (const l of labels) if (l.labeler === name) add(l, 'ai', model);
  }
  if (!out.length) return { error: 'There are no labels to share. Label some of your turns first.' };
  if (out.length > POOL_LIMITS.labels) return { error: `That's ${out.length} labels: the pool takes at most ${POOL_LIMITS.labels} for one game. Tick fewer AI models.` };
  return { log, deck, labels: out };
}

/**
 * The key the pool files a log under, worked out as the database does (pool_normal_log, then pool_games_before_insert):
 * line endings normalised, outer whitespace trimmed (JavaScript's trim, which the database copies), both player names
 * blanked, then SHA-256 in hex. Undefined where Web Crypto isn't available (a page not served over https).
 */
export async function logKey(log: string): Promise<string | undefined> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return undefined;
  const s = log.replace(/\r\n?/g, '\n').trim().split(POOL_OPP).join('Player').split(POOL_ME).join('Player');
  const d = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return [...d].map(x => x.toString(16).padStart(2, '0')).join('');
}

/** The key a library game would have in the pool. */
export const shareKey = (a: Analysis, log: string) => logKey(poolAnonymiser(a)(log));

/** What a shared game's status means, for its chip. */
export const STATUS_TEXT: Record<PoolStatus, string> = {
  pending: 'Shared: waiting for its check',
  held: 'Shared: on hold',
  approved: 'Shared: in the training pool',
  rejected: 'Shared: not used',
};
