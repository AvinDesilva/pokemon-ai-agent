// Reviews saved games for the battle logs page off the page's thread (useSummaries.ts), so the page never freezes while
// the library is read. Takes one game at a time and posts back its small summary, never the whole review.
import { summarise, type GameSummary } from './summaries';

export interface SummaryJob { id: string; log: string; deck: string; swap: boolean }
export type SummaryMessage = { id: string; summary: GameSummary };

self.onmessage = async (e: MessageEvent<SummaryJob>) => {
  const summary = await summarise(e.data);
  (self as unknown as Worker).postMessage({ id: e.data.id, summary } satisfies SummaryMessage);
};
