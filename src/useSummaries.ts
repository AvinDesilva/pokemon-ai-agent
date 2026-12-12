// The battle logs page's game summaries (summaries.ts): kept ones from IndexedDB at once, then the reviews still needed
// under this engine, newest game first, in background workers (summaryWorker.ts). Where workers can't start (node tests,
// the single-file build opened from disk) the reviews run on the page a game at a time, as they used to.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { LogHealth } from './engine/health';
import type { GameRecord } from './library';
import type { GameFacts } from './profile';
import type { Label } from './engine/policy';
import { current, failedSummary, fits, forgetSummaries, loadSummaries, recordKey, saveSummaries, summarise, summaryVersion, toReview, type GameSummary } from './summaries';
import type { SummaryJob, SummaryMessage } from './summaryWorker';

export interface Summaries {
  /** Each game's log check and profile facts (null: the review failed); a game not read yet has none. */
  health: Map<string, LogHealth | null>;
  facts: Map<string, GameFacts | null>;
  /** Each game's key in the training pool, where it could be worked out. */
  keys: Map<string, string>;
  /** Each game's turn labels by half-turn, from this engine or the one before it while it re-reviews. */
  labels: Map<string, Map<number, Label>>;
  /** Games showing an older engine's or card data's summary while the game is reviewed again. */
  updating: number;
  /** Games with no summary yet. */
  unread: number;
}

/** Results reach the page in batches (at most every 200 ms), so the profile isn't rebuilt once per game. */
const FLUSH_MS = 200;

/** Workers to run: one per spare core, at most 3 (each holds its own copy of the card data). */
const workerCount = () => Math.max(1, Math.min(3, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2) - 1));

/** The review queue: hands games to idle workers and reports each summary. One per page visit. */
class Runner {
  private queue: GameRecord[] = [];
  private workers: { w: Worker; ready: boolean; job?: { g: GameRecord; record: string } }[] = [];
  private pageJob: { g: GameRecord; record: string } | undefined;
  private inPage = typeof Worker === 'undefined';
  private pageTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private done: (id: string, s: GameSummary) => void;
  constructor(done: (id: string, s: GameSummary) => void) { this.done = done; }

  /** What to review next, in order. Games already being reviewed under the same record aren't queued again. */
  set(todo: GameRecord[]) {
    const busy = new Set([...this.workers.map(x => x.job), this.pageJob].flatMap(j => (j ? [`${j.g.id}#${j.record}`] : [])));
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
        const x: (typeof this.workers)[number] = { w: new Worker(new URL('./summaryWorker.ts', import.meta.url), { type: 'module' }), ready: false };
        x.w.onmessage = (e: MessageEvent<SummaryMessage>) => {
          if (this.stopped) return;
          if (e.data.kind === 'ready') { x.ready = true; return; }
          x.job = undefined;
          this.done(e.data.id, e.data.summary);
          this.pump();
        };
        x.w.onerror = e => {
          if (this.stopped) return;
          // A worker that never loaded: every game goes back in the queue and the reviews run on the page instead.
          if (!x.ready) { this.fallBack(); return; }
          // An error in one game's review (summarise catches its own, so this is unexpected): that game counts as failed
          // and the worker goes on to the next.
          e.preventDefault();
          const j = x.job;
          x.job = undefined;
          if (j) this.done(j.g.id, failedSummary(j.g));
          this.pump();
        };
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
      if (g && !this.stopped) {
        this.pageJob = { g, record: recordKey(g) };
        const s = await summarise(g);
        this.pageJob = undefined;
        if (!this.stopped) this.done(g.id, s);
      }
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
        const h = have.get(id);
        if (h && h.version === summaryVersion()) continue;
        have.set(id, s);
        add.current(id, s, false);
      }
      flush.current();
      runner.current?.set(toReview(latest.current.games, have));
      // Deleted games' summaries go (and, signed out, the account's: they come back if it signs in again).
      void forgetSummaries(latest.current.games.map(g => g.id));
    })();
    return () => { cancelled = true; };
  }, [games]);

  return useMemo(() => {
    const health = new Map<string, LogHealth | null>(), facts = new Map<string, GameFacts | null>(), keys = new Map<string, string>();
    const labels = new Map<string, Map<number, Label>>();
    let updating = 0, unread = 0;
    for (const g of games) {
      const s = sums.get(g.id);
      if (!fits(s, g)) { unread++; continue; }
      health.set(g.id, s.health);
      facts.set(g.id, s.facts);
      labels.set(g.id, new Map(s.labels ?? []));
      if (s.poolKey) keys.set(g.id, s.poolKey);
      if (!current(s)) updating++;
    }
    return { health, facts, keys, labels, updating, unread };
  }, [games, sums]);
}
