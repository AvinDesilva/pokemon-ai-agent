import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyze, type Analysis } from '../analyze';
import { ENGINE_VERSION } from '../policy';
import { SAMPLE_LOG, SAMPLE_DECKLIST } from '../../sample/sampleLog';
import { SOLVER_FEATURES, SOLVER_SCHEMA, turnRequest, type SolverRequest } from '../../solver/encode';
import { askSolver } from '../../solver/client';

// Reviews a real game (see summary.test.ts for the timeout).
vi.setConfig({ testTimeout: 30_000 });

const run = (log: string, deck = ''): Analysis => {
  const a = analyze(log, deck);
  if ('error' in a) throw new Error(a.error);
  return a;
};

it("matches the features the server's model was fitted on", () => {
  const model = JSON.parse(readFileSync(new URL('../../../solver/serve/model.json', import.meta.url), 'utf8'));
  expect(model.schema).toBe(SOLVER_SCHEMA);
  expect(model.features).toEqual(SOLVER_FEATURES);
});

it('sends one row per line of a rated turn, numbers only, and nothing for an Unrated turn', () => {
  const a = run(SAMPLE_LOG, SAMPLE_DECKLIST);
  const rated = a.reviews.find(r => r.label !== 'Unrated' && r.alternatives.length);
  expect(rated).toBeDefined();
  const req = turnRequest(a, rated!, ENGINE_VERSION)!;
  expect(req.lines.map(l => l.key)).toEqual(['you', ...rated!.alternatives.map((_, i) => `e${i}`)]);
  for (const l of req.lines) {
    expect(l.x).toHaveLength(SOLVER_FEATURES.length);
    expect(l.x.every(Number.isFinite)).toBe(true);
  }
  // The board part is the same for every line of a turn; the rest is the line's own terms, which sum to its score.
  const board = SOLVER_FEATURES.filter(f => f.startsWith('board.')).length;
  const terms = SOLVER_FEATURES.filter(f => f.startsWith('term.')).length;
  expect(new Set(req.lines.map(l => JSON.stringify(l.x.slice(0, board)))).size).toBe(1);
  const e0 = req.lines[1].x.slice(board, board + terms).reduce((s, v) => s + v, 0);
  expect(Math.abs(e0 - rated!.alternatives[0].score)).toBeLessThanOrEqual(terms); // scores are rounded
  // Nothing in the request names a card or a player.
  const text = JSON.stringify(req);
  for (const name of [a.user, a.opponent]) expect(text).not.toContain(name);
  const unrated = a.reviews.find(r => r.label === 'Unrated');
  if (unrated) expect(turnRequest(a, unrated, ENGINE_VERSION)).toBeNull();
});

const req: SolverRequest = { schema: SOLVER_SCHEMA, engineVersion: ENGINE_VERSION, features: SOLVER_FEATURES, lines: [{ key: 'you', x: [] }, { key: 'e0', x: [] }] };
const reply = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;

it("returns the solver's answer, and null for anything else", async () => {
  const good = { model: 'stub-0', values: [{ key: 'you', pWin: 0.4 }, { key: 'e0', pWin: 0.6 }] };
  expect(await askSolver(req, 'https://x', reply(good))).toEqual(good);
  expect(await askSolver(req, undefined, reply(good))).toBeNull(); // off
  expect(await askSolver(req, 'https://x', reply(good, false))).toBeNull(); // HTTP error
  expect(await askSolver(req, 'https://x', reply({ model: 'm', values: [{ key: 'zz', pWin: 0.5 }] }))).toBeNull(); // unknown key
  expect(await askSolver(req, 'https://x', reply({ model: 'm', values: [{ key: 'you', pWin: 2 }] }))).toBeNull(); // not a chance
  const down = (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch;
  expect(await askSolver(req, 'https://x', down)).toBeNull();
});

it('gives up after the timeout', async () => {
  const hang = ((_u: string, init: RequestInit) => new Promise((_, no) => init.signal!.addEventListener('abort', () => no(new Error('aborted'))))) as unknown as typeof fetch;
  expect(await askSolver(req, 'https://x', hang, 20)).toBeNull();
});
