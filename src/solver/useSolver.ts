import { useEffect, useState } from 'react';
import type { Analysis } from '../engine/analyze';
import { ENGINE_VERSION, type TurnReview } from '../engine/policy';
import { askSolver, solverUrl } from './client';
import { turnRequest } from './encode';

export interface SolverView { model: string; pWin: Record<string, number> }

/**
 * The learned solver's chance to win for each of a turn's lines (keys `you`, `e0`, `e1`...), once it answers. Undefined
 * while it is off, still asking, or failed: the page then shows the engine alone.
 */
export function useSolver(a: Analysis, review: TurnReview | undefined): SolverView | undefined {
  const [got, setGot] = useState<{ review: TurnReview; view: SolverView }>();
  useEffect(() => {
    if (!review || !solverUrl()) return;
    const req = turnRequest(a, review, ENGINE_VERSION);
    if (!req) return;
    let live = true;
    void askSolver(req).then(res => {
      if (live && res) setGot({ review, view: { model: res.model, pWin: Object.fromEntries(res.values.map(v => [v.key, v.pWin])) } });
    });
    return () => { live = false; };
  }, [a, review]);
  // A reply for an earlier turn never shows on this one.
  return got && got.review === review ? got.view : undefined;
}
