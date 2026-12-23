// The admin's side of the site's hand-check: reading a turns.json to add, and scoring each player's answers. Pure, so
// it is tested in node (__tests__/admin.test.ts).
import type { HandcheckAnswerRow, HandcheckReviewerRow, HandcheckTurnRow } from '../cloud';

const SET = /^[a-z0-9][a-z0-9-]{0,39}$/;
const GAME = /^[A-Za-z0-9_-]{1,40}$/;

/**
 * The rows to add from a turns.json (scripts/mistake-handcheck-data.ts: `{ turns: [{ n, game, seq, arch }], logs }`), or
 * what's wrong with it. Checked here as the database would, so a bad file says why before anything is sent.
 */
export function readTurnsFile(text: string, setName: string): { rows: Omit<HandcheckTurnRow, 'id' | 'active'>[] } | { error: string } {
  if (!SET.test(setName)) return { error: 'The set name takes lower-case letters, digits and dashes (up to 40), such as mistake-2026-12.' };
  let data: { turns?: { n?: unknown; game?: unknown; seq?: unknown; arch?: unknown }[]; logs?: Record<string, unknown> };
  try { data = JSON.parse(text); } catch { return { error: "That file isn't JSON. Pick the turns.json that scripts/mistake-handcheck-data.ts makes." }; }
  if (!Array.isArray(data?.turns) || !data.turns.length || typeof data.logs !== 'object' || !data.logs) return { error: 'That file has no turns and logs in it.' };
  const rows: Omit<HandcheckTurnRow, 'id' | 'active'>[] = [];
  for (const t of data.turns) {
    const { n, game, seq } = t;
    const arch = typeof t.arch === 'string' ? t.arch.slice(0, 80) : '';
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 500) return { error: `A turn has a bad number: ${JSON.stringify(n)}.` };
    if (typeof game !== 'string' || !GAME.test(game)) return { error: `Turn ${n} has a bad game id.` };
    if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0 || seq > 2000) return { error: `Turn ${n} has a bad turn number.` };
    const log = data.logs[game];
    if (typeof log !== 'string' || !log.trim()) return { error: `Turn ${n}'s game (${game}) has no log in the file.` };
    if (new TextEncoder().encode(log).length > 256000) return { error: `Turn ${n}'s log is too long.` };
    rows.push({ set_name: setName, n, game, seq, arch, log });
  }
  if (new Set(rows.map(r => r.n)).size !== rows.length) return { error: 'Two turns in the file have the same number.' };
  if (new Set(rows.map(r => `${r.game} ${r.seq}`)).size !== rows.length) return { error: 'The file has the same turn twice.' };
  return { rows };
}

export type ReviewerScore = { userId: string; name: string; level: string; rated: number; mistakes: number; agreed: number };

/**
 * Each player's answers on a set's active turns: how many they rated, how many of those the engine called a Mistake
 * when they rated it, and how many of those they agreed with. Most rated first.
 */
export function scoreReviewers(turns: HandcheckTurnRow[], answers: HandcheckAnswerRow[], reviewers: HandcheckReviewerRow[]): ReviewerScore[] {
  const active = new Set(turns.filter(t => t.active).map(t => t.id));
  const by = new Map<string, ReviewerScore>();
  for (const a of answers) {
    if (!active.has(a.turn_id)) continue;
    const r = reviewers.find(x => x.user_id === a.user_id);
    const s = by.get(a.user_id) ?? { userId: a.user_id, name: r?.name ?? '', level: r?.level ?? '', rated: 0, mistakes: 0, agreed: 0 };
    s.rated++;
    if (a.engine === 'Mistake' && a.agree) { s.mistakes++; if (a.agree === 'Agree') s.agreed++; }
    by.set(a.user_id, s);
  }
  return [...by.values()].sort((p, q) => q.rated - p.rated || p.name.localeCompare(q.name));
}
