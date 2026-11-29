// The admins' queue of shared games (docs/training-pool-plan.md, part 5): the shapes /admin/pool reads, and the pure
// sums it shows. Reading and writing Supabase is in cloud.ts. An admin's status change marks the game as theirs
// (decided_by 'admin', set by the database), so the checker job leaves it alone; pending hands it back.
import type { Analysis } from './engine/analyze';
import type { Label } from './engine/policy';
import type { HumanLabel } from './library';
import type { PoolStatus } from './share';

/** A shared game as the queue lists it: no log, no labels. */
export interface QueueGame {
  id: string; userId: string; status: PoolStatus; reason: string | null; decidedBy: 'job' | 'admin';
  checkedVersion: number | null; checkedAt: string | null; createdAt: string;
  /** What the job's last check read. */
  deck: string | null; turns: number | null; unrated: number | null;
}

/** One label on a shared game. */
export interface QueueLabel {
  seq: number; turn: number; kind: 'person' | 'ai'; model: string; label: HumanLabel; confidence: 1 | 2 | 3;
  betterLine: string | null; at: string;
}

/** A shared game opened in the queue: its anonymised log and deck list, and every label on it. */
export interface QueueDetail { log: string; deck: string; labels: QueueLabel[] }

export const STATUSES: PoolStatus[] = ['pending', 'held', 'approved', 'rejected'];

/**
 * Who labeled, as a key: "person" for the sharer's own labels, "ai:<model>" for an AI model's. Kind and model
 * together, so a model can't be named so its labels pass for the player's.
 */
export const labelerOf = (l: Pick<QueueLabel, 'kind' | 'model'>) => (l.kind === 'ai' ? `ai:${l.model}` : 'person');

/** A labeler key's name for the page: "player", or "AI: <model>". */
export const labelerName = (key: string) => (key === 'person' ? 'player' : `AI: ${key.slice(3)}`);

/** A short, stable code for the account that shared a game (admins see accounts, never their emails, here). */
export const accountCode = (userId: string) => userId.replace(/-/g, '').slice(0, 6).toUpperCase();

export interface QueueFilter { status: PoolStatus | 'all'; by: 'job' | 'admin' | 'all'; text: string }

/**
 * The games a filter keeps, newest share first. The text matches the reason, the deck, the game's id or the account's
 * code, ignoring case.
 */
export function filterQueue(games: QueueGame[], f: QueueFilter): QueueGame[] {
  const t = f.text.trim().toLowerCase();
  return games
    .filter(g => (f.status === 'all' || g.status === f.status) && (f.by === 'all' || g.decidedBy === f.by))
    .filter(g => !t || [g.reason ?? '', g.deck ?? '', g.id, accountCode(g.userId)].some(s => s.toLowerCase().includes(t)))
    .sort((p, q) => q.createdAt.localeCompare(p.createdAt) || p.id.localeCompare(q.id));
}

/** How many games have each status. */
export function statusCounts(games: QueueGame[]): Record<PoolStatus, number> {
  const out: Record<PoolStatus, number> = { pending: 0, held: 0, approved: 0, rejected: 0 };
  for (const g of games) out[g.status]++;
  return out;
}

/** One of the player's turns, with the engine's verdict and every labeler's label on it. */
export interface LabelRow { seq: number; turn: number; engine: Label; by: Map<string, QueueLabel> }

/**
 * The game's labels turn by turn: every one of PlayerMe's turns, in order, and the labels on turns the game doesn't
 * have (the job's "missing" labels) apart, so the admin sees both.
 */
export function labelTable(a: Analysis, labels: QueueLabel[]): { rows: LabelRow[]; labelers: string[]; missing: QueueLabel[] } {
  const labelers = [...new Set(labels.map(labelerOf))].sort((x, y) => (x === 'person' ? -1 : y === 'person' ? 1 : x.localeCompare(y)));
  const rows = a.reviews.map(r => ({
    seq: r.seq, turn: r.turn, engine: r.label,
    by: new Map(labels.filter(l => l.seq === r.seq).map(l => [labelerOf(l), l])),
  }));
  const seqs = new Set(a.reviews.map(r => r.seq));
  return { rows, labelers, missing: labels.filter(l => !seqs.has(l.seq)) };
}
