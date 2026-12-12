// Reviews saved games for the battle logs page off the page's thread (useSummaries.ts), so the page never freezes while
// the library is read. Takes one game at a time and posts back its small summary, never the whole review.
import { summarise, type GameSummary } from './summaries';

export interface SummaryJob { id: string; log: string; deck: string; swap: boolean }
/** 'ready' once the worker has loaded, so the page can tell a worker that can't start from one game's error. */
export type SummaryMessage = { kind: 'ready' } | { kind: 'done'; id: string; summary: GameSummary };

const post = (m: SummaryMessage) => (self as unknown as Worker).postMessage(m);
self.onmessage = async (e: MessageEvent<SummaryJob>) => {
  post({ kind: 'done', id: e.data.id, summary: await summarise(e.data) });
};
post({ kind: 'ready' });
