// The learned solver's client (docs/solver-aws.md). Off unless VITE_SOLVER_URL is set at build time. Every failure
// (no URL, offline, slow, a bad reply) comes back as null, so the review shows the engine alone, as it always has.
import type { SolverRequest, SolverResponse } from './encode';

export const SOLVER_TIMEOUT_MS = 2500;

export const solverUrl = (): string | undefined => (import.meta.env.VITE_SOLVER_URL as string | undefined)?.trim() || undefined;

const isResponse = (j: unknown, keys: Set<string>): j is SolverResponse => {
  if (!j || typeof j !== 'object') return false;
  const r = j as SolverResponse;
  return typeof r.model === 'string' && Array.isArray(r.values) &&
    r.values.every(v => v && keys.has(v.key) && typeof v.pWin === 'number' && v.pWin >= 0 && v.pWin <= 1);
};

/** Asks the solver for each line's chance to win. Null when it is off or doesn't answer in time. */
export async function askSolver(req: SolverRequest, url = solverUrl(), fetchFn: typeof fetch = fetch, timeoutMs = SOLVER_TIMEOUT_MS): Promise<SolverResponse | null> {
  if (!url || !req.lines.length) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req), signal: ctl.signal });
    if (!res.ok) return null;
    const j: unknown = await res.json();
    return isResponse(j, new Set(req.lines.map(l => l.key))) ? j : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
