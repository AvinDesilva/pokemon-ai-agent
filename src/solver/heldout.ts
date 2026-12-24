// The shared held-out list (docs/training-loop-mac.md, "Stage 2 gate"): the val games both the value net and the win
// chart are scored on, with the hash every number measured on them carries. scripts/heldout.ts writes heldout.json;
// solver/train/fit_value.py reads it and recomputes the hash. This file holds the parts that need no files or engine run.

/** The file scripts/heldout.ts writes. Ids are the split files' bare form (no "fullbench-" prefix). */
export interface HeldoutList {
  /** The engine version the list was built on. Always written: fit_value.py refuses rows from any other version. */
  engineVersion: number;
  /** Every val game, sorted. */
  ids: string[];
  /**
   * Each scored game's clean stage 1 turns (P1-Q9): its stage 1 rows (scripts/solver-dataset.ts with conceded games)
   * whose turn ends before the simulator's first divergence. A game with none is left out.
   */
  turns: Record<string, number>;
  /** Scored games the simulator replays to the end, sorted: the full-replay result is reported beside the verdict. */
  fullyReplayed: string[];
  /** listHash of the three fields above (P1-Q4). */
  hash: string;
  /** Recorded beside the hash, not in it: the replay-only deck registry and the simulator's commit. */
  registryDigest: string;
  simCommit: string;
}

/** What the simulator check found for one game, reduced to what the list needs. */
export interface GameCheck {
  id: string;
  /** Log lines each stage 1 row's turn ends on (solver-dataset.ts gameRows endLine), in turn order. */
  rowEndLines: number[];
  /** Whether the simulator plays both decks. Without them nothing is scored. */
  simulated: boolean;
  /** The first divergence's log line, or undefined if the whole game replayed. An 'error' reports line 0. */
  divergenceLine?: number;
}

/** Rows whose turn ends before the first divergence. The turn the divergence happens in doesn't count. */
export function cleanTurns(c: GameCheck): number {
  if (!c.simulated) return 0;
  if (c.divergenceLine === undefined) return c.rowEndLines.length;
  return c.rowEndLines.filter(l => l < c.divergenceLine!).length;
}

const byId = (a: [string, number], b: [string, number]) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

/** The text the hash is taken over: compact JSON of [engineVersion, sorted ids, [id, clean turns] pairs by id]. */
export function hashInput(engineVersion: number, ids: string[], turns: Record<string, number>): string {
  return JSON.stringify([engineVersion, [...ids].sort(), Object.entries(turns).sort(byId)]);
}

/** SHA-256 hex of hashInput. Python gets the same text with json.dumps(..., separators=(",", ":"), ensure_ascii=False). */
export async function listHash(engineVersion: number, ids: string[], turns: Record<string, number>): Promise<string> {
  const bytes = new TextEncoder().encode(hashInput(engineVersion, ids, turns));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export const bareId = (id: string) => id.replace(/^fullbench-/, '');

export async function buildList(
  engineVersion: number, checks: GameCheck[], recorded: { registryDigest: string; simCommit: string },
): Promise<HeldoutList> {
  const ids = [...new Set(checks.map(c => bareId(c.id)))].sort();
  if (ids.length !== checks.length) throw new Error('A game is on the list twice.');
  const turns: Record<string, number> = {};
  const fullyReplayed: string[] = [];
  for (const c of [...checks].sort((a, b) => (bareId(a.id) < bareId(b.id) ? -1 : 1))) {
    const n = cleanTurns(c);
    if (!n) continue;
    turns[bareId(c.id)] = n;
    if (c.divergenceLine === undefined) fullyReplayed.push(bareId(c.id));
  }
  return { engineVersion, ids, turns, fullyReplayed, hash: await listHash(engineVersion, ids, turns), ...recorded };
}

/** Why a saved list no longer matches a fresh build ("" when it does): the routine check of P1-Q3. */
export function staleness(saved: HeldoutList, fresh: HeldoutList): string {
  if (saved.hash === fresh.hash) return '';
  const why: string[] = [];
  if (saved.engineVersion !== fresh.engineVersion) why.push(`engine ${saved.engineVersion} → ${fresh.engineVersion}`);
  const a = new Set(saved.ids), b = new Set(fresh.ids);
  const gone = saved.ids.filter(i => !b.has(i)).length, added = fresh.ids.filter(i => !a.has(i)).length;
  if (gone || added) why.push(`val games: ${added} new, ${gone} gone`);
  // Only games on both lists: a game that came or went is counted above.
  const moved = saved.ids.filter(i => b.has(i) && (saved.turns[i] ?? 0) !== (fresh.turns[i] ?? 0)).length;
  if (moved) why.push(`${moved} games' clean turns changed`);
  return why.join('; ') || 'the hash differs';
}
