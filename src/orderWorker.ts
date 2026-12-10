// The order check in the background (docs/turn-order-and-resources-plan.md, "Cost and speed"): it can take far longer
// than the review, so it runs in a web worker and the page never freezes. Each turn's result is posted as it finishes.
import { orderCheckGame, type OrderResult } from './engine/analyze';

export interface OrderJob { log: string; deck: string; swap: boolean }
export type OrderMessage =
  | { kind: 'turn'; result: OrderResult; done: number; total: number }
  | { kind: 'done' }
  | { kind: 'error'; message: string };

self.onmessage = (e: MessageEvent<OrderJob>) => {
  const post = (m: OrderMessage) => (self as unknown as Worker).postMessage(m);
  try {
    orderCheckGame(e.data.log, e.data.deck, e.data.swap, {}, (result, done, total) => post({ kind: 'turn', result, done, total }));
    post({ kind: 'done' });
  } catch (err) {
    post({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
