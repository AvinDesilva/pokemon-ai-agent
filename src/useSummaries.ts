// The battle logs page's game summaries (summaries.ts): kept ones from IndexedDB at once, then the reviews still needed
// under this engine, newest game first, in background workers (summaryWorker.ts). Where workers can't start (node tests,
// the single-file build opened from disk) the reviews run on the page a game at a time, as they used to.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { LogHealth } from './engine/health';
import { ENGINE_VERSION } from './engine/policy';
import type { GameRecord } from './library';
import type { GameFacts } from './profile';
import { fits, loadSummaries, recordKey, saveSummaries, summarise, toReview, type GameSummary } from './summaries';
import type { SummaryJob, SummaryMessage } from './summaryWorker';

export interface Summaries {
  /** Each game's log check and profile facts (null: the review failed); a game not read yet has none. */
  health: Map<string, LogHealth | null>;
  facts: Map<string, GameFacts | null>;
  /** Each game's key in the training pool, where it could be worked out. */
  keys: Map<string, string>;
  /** Games showing an older engine's summary while this engine's review runs. */
  updating: number;
}

/** Results reach the page in batches (at most every 200 ms), so the profile isn't rebuilt once per game. */
const FLUSH_MS = 200;

/** Workers to run: one per spare core, at most 3 (each holds its own copy of the card data). */
const workerCount = () => Math.max(1, Math.min(3, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2) - 1));

/** The review queue: hands games to idle workers and reports each summary. One per page visit. */
class Runner {
  private queue: GameRecord[] = [];
  private workers: { w: Worker; job?: { g: GameRecord; record: string } }[] = [];
  private inPage = typeof Worker === 'undefined';
  private pageTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private done: (id: string, s: GameSummary) => void;
  constructor(done: (id: string, s: GameSummary) => void) { this.done = done; }

  /** What to review next, in order. Games already being reviewed under the same record aren't queued again. */
  set(todo: GameRecord[]) {
    const busy = new Set(this.workers.flatMap(x => (x.job ? [`${x.job.g.id}#${x.job.record}`] : [])));
    this.queue = todo.filter(g => !busy.has(`${g.id}#${recordKey(g)}`));
    this.pump();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.pageTimer);
    for (const x of this.workers) x.w.terminate();
    this.workers = [];
  }

  private pump() {
    if (this.stopped) return;
    if (this.inPage) { this.pageStep(); return; }
    if (!this.workers.length) this.start();
    for (const x of this.workers) {
      if (x.job || this.inPage) continue;
      const g = this.queue.shift();
      if (!g) return;
      x.job = { g, record: recordKey(g) };
      x.w.postMessage({ id: g.id, log: g.log, deck: g.deck ?? '', swap: !!g.swap } satisfies SummaryJob);
    }
  }

  private start() {
    try {
      for (let i = 0; i < workerCount(); i++) {
        const x: (typeof this.workers)[number] = { w: new Worker(new URL('./summaryWorker.ts', import.meta.url), { type: 'module' }) };
        x.w.onmessage = (e: MessageEvent<SummaryMessage>) => {
          x.job = undefined;
          if (this.stopped) return;
          this.done(e.data.id, e.data.summary);
          this.pump();
        };
        // A worker that can't start: every game goes back in the queue and the reviews run on the page instead.
        x.w.onerror = () => this.fallBack();
        this.workers.push(x);
      }
    } catch { this.fallBack(); }
  }

  private fallBack() {
    if (this.inPage) return;
    this.inPage = true;
    this.queue = [...this.workers.flatMap(x => (x.job ? [x.job.g] : [])), ...this.queue];
    for (const x of this.workers) x.w.terminate();
    this.workers = [];
    this.pump();
  }

  // On the page: one game, then a yield, so taps and scrolling get a turn between games.
  private pageStep() {
    if (this.pageTimer !== undefined) return;
    this.pageTimer = setTimeout(async () => {
      const g = this.queue.shift();
      if (g && !this.stopped) this.done(g.id, await summarise(g));
      this.pageTimer = undefined;
      if (this.queue.length && !this.stopped) this.pageStep();
    }, 0);
  }
}

export function useSummaries(games: GameRecord[]): Summaries {
  const [sums, setSums] = useState<Map<string, GameSummary>>(() => new Map());
  // The latest games and summaries, for the callbacks below (they outlive a render).
  const latest = useRef({ games, sums });
  useEffect(() => { latest.current = { games, sums }; });
  // Games whose kept summary has been looked up already this visit.
  const looked = useRef(new Set<string>());

  // Batched results: worker summaries and kept ones go to the page together.
  const pending = useRef(new Map<string, GameSummary>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = useRef(() => {
    timer.current = undefined;
    const add = pending.current;
    pending.current = new Map();
    if (add.size) setSums(m => new Map([...m, ...add]));
  });
  const add = useRef((id: string, s: GameSummary, keep: boolean) => {
    // A result for a game that's gone, or whose deck list or Swap changed meanwhile, is dropped.
    const g = latest.current.games.find(x => x.id === id);
    if (!g || !fits(s, g)) return;
    pending.current.set(id, s);
    if (keep) void saveSummaries([[id, s]]);
    if (timer.current === undefined) timer.current = setTimeout(flush.current, FLUSH_MS);
  });

  const runner = useRef<Runner | null>(null);
  useEffect(() => {
    const r = new Runner((id, s) => add.current(id, s, true));
    runner.current = r;
    return () => { r.stop(); runner.current = null; clearTimeout(timer.current); timer.current = undefined; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const fresh = games.filter(g => !looked.current.has(g.id));
    (async () => {
      const kept = await loadSummaries(fresh.map(g => g.id));
      if (cancelled) return;
      for (const g of fresh) looked.current.add(g.id);
      const have = new Map([...latest.current.sums, ...pending.current]);
      // A kept summary never replaces one this engine has already worked out this visit.
      for (const [id, s] of kept) {
        if (have.get(id)?.engine === ENGINE_VERSION) continue;
        have.set(id, s);
        add.current(id, s, false);
      }
      flush.current();
      runner.current?.set(toReview(latest.current.games, have));
    })();
    return () => { cancelled = true; };
  }, [games]);

  return useMemo(() => {
    const health = new Map<string, LogHealth | null>(), facts = new Map<string, GameFacts | null>(), keys = new Map<string, string>();
    let updating = 0;
    for (const g of games) {
      const s = sums.get(g.id);
      if (!fits(s, g)) continue;
      health.set(g.id, s.health);
      facts.set(g.id, s.facts);
      if (s.poolKey) keys.set(g.id, s.poolKey);
      if (s.engine !== ENGINE_VERSION) updating++;
    }
    return { health, facts, keys, updating };
  }, [games, sums]);
}
