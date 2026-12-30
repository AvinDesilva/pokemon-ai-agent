// Runs the order check for a game in a background worker (src/orderWorker.ts) and keeps its results, per game and
// engine version, in the browser's storage, so a game is checked once per engine version.
import { useEffect, useMemo, useState } from 'react';
import type { OrderResult } from './engine/analyze';
import { ORDER } from './engine/order';
import { ENGINE_VERSION } from './engine/policy';
import { hashLog } from './library';
import type { OrderJob, OrderMessage } from './orderWorker';

export interface OrderProgress { results: Map<number, OrderResult>; done: number; total: number; finished: boolean; error?: string }

/** What the check reports. Raise it when that grows without a new engine version, so saved results are worked out again. */
const REPORT = 3;
const storeKey = (job: OrderJob) => `tcgr.order.v${ENGINE_VERSION}.r${REPORT}.${hashLog(`${job.swap}|${job.deck}|${job.log}`)}`;

/**
 * The check runs once the agreement gate has passed (ORDER.ship). With it off, `?order=1` in the address (or the
 * 'tcgr.orderPreview' storage flag) turns the check on for testing the background run.
 */
export function orderCheckOn(): boolean {
  if (typeof Worker === 'undefined') return false; // tests, old browsers: the review shows without order notes
  if (ORDER.ship) return true;
  try {
    return new URLSearchParams(window.location.search).get('order') === '1' || window.localStorage.getItem('tcgr.orderPreview') === '1';
  } catch { return false; }
}

function load(job: OrderJob): OrderResult[] | null {
  try { const s = window.localStorage.getItem(storeKey(job)); return s ? JSON.parse(s) as OrderResult[] : null; } catch { return null; }
}
function save(job: OrderJob, rs: OrderResult[]) {
  try { window.localStorage.setItem(storeKey(job), JSON.stringify(rs)); } catch { /* storage full: the check runs again next time */ }
}

const STARTING: OrderProgress = { results: new Map(), done: 0, total: 0, finished: false };

export function useOrderCheck(job: OrderJob | null): OrderProgress | null {
  const log = job?.log, deck = job?.deck, swap = job?.swap;
  const on = log !== undefined && deck !== undefined && swap !== undefined && orderCheckOn();
  const key = on ? storeKey({ log, deck, swap }) : '';
  // A game checked before under this engine version comes back from storage; otherwise the worker's results fill in.
  const cached = useMemo((): OrderProgress | null => {
    const rs = on ? load({ log, deck, swap }) : null;
    return rs ? { results: new Map(rs.map(r => [r.seq, r])), done: rs.length, total: rs.length, finished: true } : null;
  }, [on, log, deck, swap]);
  const [live, setLive] = useState<{ key: string; p: OrderProgress } | null>(null);
  useEffect(() => {
    if (!on || cached) return;
    const j: OrderJob = { log, deck, swap };
    const results = new Map<number, OrderResult>();
    const w = new Worker(new URL('./orderWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<OrderMessage>) => {
      const m = e.data;
      if (m.kind === 'turn') { results.set(m.result.seq, m.result); setLive({ key, p: { results: new Map(results), done: m.done, total: m.total, finished: false } }); }
      if (m.kind === 'done') { save(j, [...results.values()]); setLive({ key, p: { results: new Map(results), done: results.size, total: results.size, finished: true } }); w.terminate(); }
      if (m.kind === 'error') { setLive({ key, p: { results: new Map(results), done: results.size, total: results.size, finished: true, error: m.message } }); w.terminate(); }
    };
    // A worker that can't start (the single-file build opened from disk) ends the check with an error, not a hang.
    w.onerror = () => { setLive({ key, p: { results: new Map(results), done: results.size, total: results.size, finished: true, error: "The order check couldn't start here." } }); w.terminate(); };
    w.postMessage(j);
    return () => w.terminate();
  }, [on, cached, key, log, deck, swap]);
  if (!on) return null;
  if (cached) return cached;
  return live?.key === key ? live.p : STARTING;
}
