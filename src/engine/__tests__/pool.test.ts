import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  checkPatch, computeTiers, decideGame, labelerKey, lostTrust, nextTier, pickBatch, poolDecks, reusedIds, tierChanges,
  CHECK, TIERS, type CheckLabel, type GameCheck, type GameReading, type GoldAnswer, type PoolRow, type TierAnswer, type TierRecord,
} from '../pool';
import { readPoolGame } from '../../share';
import type { HumanLabel } from '../../library';

// These tests review real games: up to ~9 s each on a fast machine and ~21 s on the Amplify
// build box (measured 2026-11-30), past Vitest's 5 s default. A test that needs longer still
// says so itself.
vi.setConfig({ testTimeout: 30_000 });

// A real game, already anonymised (PlayerMe / PlayerOpp): what a pool log looks like.
const log = readFileSync(new URL('../../sample/realLog1.txt', import.meta.url), 'utf8');

describe('tiers', () => {
  const ORD: HumanLabel[] = ['Best', 'Good', 'Inaccuracy', 'Mistake'];
  // Gold turns 0..n-1 on game G, labeled by the admin in a spread of labels.
  const gold = (n: number, by = 'admin'): GoldAnswer[] => Array.from({ length: n }, (_, i) => ({ goldGameId: 'G', seq: i, labeledBy: by, label: ORD[i % 4] }));
  const answers = (userId: string, labels: HumanLabel[], model = ''): TierAnswer[] =>
    labels.map((label, seq) => ({ userId, goldGameId: 'G', seq, model, label }));
  const agree = (n: number) => gold(n).map(g => g.label);

  it('sets a tier only after 15 comparable turns, then by kappa', () => {
    expect(nextTier(undefined, TIERS.minTurns - 1, 1)).toBe('calibrating');
    expect(nextTier(undefined, TIERS.minTurns, 0.5)).toBe('trusted');
    expect(nextTier(undefined, TIERS.minTurns, 0.29)).toBe('demoted');
    // In between, or with kappa undefined, the tier stays as it was.
    expect(nextTier(undefined, 20, 0.4)).toBe('calibrating');
    expect(nextTier('trusted', 20, 0.4)).toBe('trusted');
    expect(nextTier('demoted', 20, null)).toBe('demoted');
    // Fewer comparable turns than needed (gold labels removed) means calibrating again.
    expect(nextTier('trusted', 3, 0.9)).toBe('calibrating');
  });

  it('compares each labeler with the gold labels, leaving out Unsure', () => {
    const t = computeTiers([
      ...answers('alice', agree(16)),
      ...answers('alice', agree(16).map(l => (l === 'Best' ? 'Mistake' : l === 'Mistake' ? 'Best' : l)), 'gpt-5'),
      ...answers('bob', [...agree(14), 'Unsure', 'Unsure']),
    ], gold(16), []);
    const of = (u: string, m = '') => t.find(x => x.userId === u && x.model === m);
    expect(of('alice')).toMatchObject({ tier: 'trusted', goldN: 16, goldKappa: 1 });
    expect(of('alice', 'gpt-5')).toMatchObject({ tier: 'demoted', goldN: 16 });
    expect(of('alice', 'gpt-5')!.goldKappa).toBeLessThan(TIERS.demoted);
    expect(of('bob')).toMatchObject({ tier: 'calibrating', goldN: 14 });
  });

  it('trusts the admins who labeled gold, and never pairs an admin with their own gold labels', () => {
    const t = computeTiers(answers('admin', agree(16)), [...gold(16), { goldGameId: 'G', seq: 16, labeledBy: 'admin', label: 'Unsure' }], []);
    expect(t).toEqual([{ userId: 'admin', model: '', tier: 'trusted', goldN: 16, goldKappa: null }]);
    // A second admin's answers are compared with the first admin's gold labels.
    const two = computeTiers(answers('admin2', agree(16)), [...gold(16), ...gold(2, 'admin2')], []);
    expect(two.find(x => x.userId === 'admin2')).toMatchObject({ tier: 'trusted', goldN: 2, goldKappa: null });
    // An admin's AI model is compared with the admin's own gold labels.
    const ai = computeTiers(answers('admin', agree(16), 'claude'), gold(16), []);
    expect(ai.find(x => x.model === 'claude')).toMatchObject({ tier: 'trusted', goldN: 16, goldKappa: 1 });
  });

  it('writes only the tiers that changed, and finds who lost trust', () => {
    const prev: TierRecord[] = [
      { userId: 'alice', model: '', tier: 'trusted', goldN: 16, goldKappa: 1 },
      { userId: 'gone', model: 'claude', tier: 'trusted', goldN: 20, goldKappa: 0.8 },
    ];
    const next = computeTiers(answers('alice', agree(16)), gold(16), prev);
    expect(next.find(x => x.userId === 'gone')).toMatchObject({ tier: 'calibrating', goldN: 0 });
    expect(tierChanges(prev, next).map(x => x.userId).sort()).toEqual(['admin', 'gone']);
    // kappa comes back from the database as a 4-byte real.
    expect(tierChanges([{ ...prev[0], goldKappa: Math.fround(0.123) }], [{ ...prev[0], goldKappa: 0.123 }])).toEqual([]);
    expect([...lostTrust(prev, next)]).toEqual([labelerKey('gone', 'claude')]);
  });
});

describe('deciding a game', () => {
  const turns = new Map([[10, 1], [20, 3], [30, 5]]);
  const read: GameReading = { deck: 'Mega Absol ex / Meowth ex', turns, unrated: 0, unread: 0, unknownCards: [] };
  const label = (seq: number, x: Partial<CheckLabel> = {}): CheckLabel => ({ seq, turn: turns.get(seq) ?? 9, kind: 'person', model: '', label: 'Good', confidence: 2, ...x });
  const base: GameCheck = {
    reading: read, labels: [label(10), label(20), label(30)], userId: 'alice',
    tiers: new Map([[labelerKey('alice', ''), 'trusted'], [labelerKey('alice', 'claude'), 'trusted']]),
    decks: new Map([['Mega Absol ex / Meowth ex', { turns: 100, unrated: 15 }]]), reused: false, gold: false,
  };
  const decide = (x: Partial<GameCheck>) => decideGame({ ...base, ...x });

  it('approves a game that passes every check', () => {
    expect(decide({})).toEqual({ status: 'approved', reason: null });
    // The deck is looked up whichever order its two Pokémon are named in.
    expect(decide({ reading: { ...read, deck: 'Meowth ex / Mega Absol ex' } }).status).toBe('approved');
  });

  it('rejects a log that does not read, but holds one that broke the engine', () => {
    expect(decide({ reading: { error: 'This log names players other than PlayerMe and PlayerOpp.', engineFault: false } }))
      .toEqual({ status: 'rejected', reason: 'This log names players other than PlayerMe and PlayerOpp.' });
    expect(decide({ reading: { error: "This doesn't look like a TCG Live battle log. Copy it from the Battle Log screen.", engineFault: false } }).reason)
      .toBe("This doesn't look like a TCG Live battle log.");
    expect(decide({ reading: { error: 'The review failed on this game: x', engineFault: true } }).status).toBe('held');
  });

  it('rejects labels that do not fit the game', () => {
    expect(decide({ labels: [] }).status).toBe('rejected');
    expect(decide({ labels: [label(10, { label: 'Great' })] }).reason).toMatch(/isn't a valid label/);
    expect(decide({ labels: [label(10, { kind: 'ai', model: '' })] }).status).toBe('rejected');
    // One label in ten on a missing turn is let through (and ignored); more is rejected.
    const many = [...Array.from({ length: 9 }, () => label(10)), label(99)];
    expect(decide({ labels: many }).status).toBe('approved');
    expect(decide({ labels: [...many.slice(1), label(98)] }).reason).toBe("2 of its 10 labels point at turns the game doesn't have.");
    expect(decide({ labels: [label(10), label(20, { turn: 4 })] }).reason).toBe('A label says turn 4, but that move is on turn 3 of the log.');
  });

  it('holds, not rejects, an approved game whose labels no longer fit under a new engine version', () => {
    const d = decide({ labels: [label(10), label(20, { turn: 4 })], recheck: true });
    expect(d.status).toBe('held');
    expect(d.reason).toMatch(/^A label says turn 4.*reads the game differently/);
    expect(decide({ labels: [], recheck: true }).status).toBe('rejected');
  });

  it('holds a game for each labeler who is not trusted, naming them', () => {
    const labels = [label(10), label(20, { kind: 'ai', model: 'gpt-5' }), label(30, { kind: 'ai', model: 'claude' })];
    const d = decide({ labels, tiers: new Map([[labelerKey('alice', ''), 'demoted'], [labelerKey('alice', 'claude'), 'trusted']]) });
    expect(d.status).toBe('held');
    expect(d.reason).toBe("Your labels aren't trusted for now, after your calibration games. Waiting for gpt-5's labels to finish calibration.");
    // A labeler whose only labels point at missing turns doesn't hold the game.
    expect(decide({ labels: [...base.labels, ...Array.from({ length: 9 }, () => label(10)), label(99, { kind: 'ai', model: 'gpt-5' })] }).status).toBe('approved');
  });

  it('holds a deck the engine cannot rate yet, an unread log, a reused log and a gold game', () => {
    expect(decide({ decks: new Map([['Mega Absol ex / Meowth ex', { turns: 100, unrated: 16 }]]) }).reason)
      .toBe("The engine can't rate enough turns of Mega Absol ex / Meowth ex yet (16% Unrated across the pool; it needs 15% or less).");
    expect(decide({ decks: new Map() }).reason).toMatch(/100% Unrated/);
    expect(decide({ reading: { ...read, unread: 2, unknownCards: ['Mew ex'] } }).reason)
      .toBe("The engine found 2 lines of the log it couldn't read and cards it doesn't know yet (Mew ex). It's checked again when the parser or card data is updated.");
    expect(decide({ reused: true }).reason).toMatch(/Another account shared the same log first/);
    const all = decide({ gold: true, reused: true, tiers: new Map() });
    expect(all.status).toBe('held');
    expect(all.reason).toMatch(/^It's one of the calibration games.*Another account.*Waiting for your labels/);
    expect(decide({ reading: { ...read, deck: 'X'.repeat(1000) } }).reason!.length).toBe(CHECK.reasonChars);
  });

  it('reads a real pool game for the checks', () => {
    const r = readPoolGame(log);
    if ('error' in r) throw new Error(r.error);
    expect(r.deck).toBe('Mega Audino ex / Mega Absol ex');
    expect(r.turns.size).toBe(4);
    expect(readPoolGame('not a log')).toMatchObject({ engineFault: false });
    expect(readPoolGame(log.replace(/PlayerOpp/g, 'Mew'))).toMatchObject({ engineFault: false });
  });
});

describe('a run', () => {
  const row = (id: string, x: Partial<PoolRow> = {}): PoolRow => ({
    id, userId: 'alice', logKey: `k-${id}`, status: 'pending', decidedBy: 'job', checkedVersion: null, checkedAt: null,
    createdAt: '2026-11-29T00:00:00Z', deck: null, turns: null, unrated: null, ...x,
  });

  it('picks pending games, then approved games from an older engine, then held ones, never an admin\'s', () => {
    const rows = [
      row('held-old', { status: 'held', checkedVersion: 8, checkedAt: '2026-11-29T01:00:00Z' }),
      row('held-new', { status: 'held', checkedVersion: 8, checkedAt: '2026-11-29T02:00:00Z' }),
      row('appr-stale', { status: 'approved', checkedVersion: 7, checkedAt: '2026-11-28T00:00:00Z' }),
      row('appr-now', { status: 'approved', checkedVersion: 8 }),
      row('rejected', { status: 'rejected', checkedVersion: 7 }),
      row('admin-held', { status: 'held', decidedBy: 'admin' }),
      row('pend-2', { createdAt: '2026-11-29T05:00:00Z' }),
      row('pend-1', { createdAt: '2026-11-29T04:00:00Z' }),
    ];
    expect(pickBatch(rows, 8).map(r => r.id)).toEqual(['pend-1', 'pend-2', 'appr-stale', 'held-old', 'held-new']);
    expect(pickBatch(rows, 8, 3).map(r => r.id)).toEqual(['pend-1', 'pend-2', 'appr-stale']);
  });

  it('marks a log as reused when another account shared it first', () => {
    const rows = [
      row('b', { userId: 'bob', logKey: 'same', createdAt: '2026-11-29T02:00:00Z' }),
      row('a', { userId: 'alice', logKey: 'same', createdAt: '2026-11-29T01:00:00Z', status: 'approved' }),
      row('c', { userId: 'carol', logKey: 'same', createdAt: '2026-11-29T03:00:00Z' }),
      row('d', { userId: 'dan', logKey: 'other' }),
    ];
    expect([...reusedIds(rows)].sort()).toEqual(['b', 'c']);
  });

  it('counts each deck across the pool, each log once, leaving out rejected and gold games', () => {
    const rows = [
      row('1', { checkedVersion: 8, deck: 'A / B', turns: 10, unrated: 1 }),
      row('2', { checkedVersion: 8, deck: 'B / A', turns: 10, unrated: 3 }),
      // An older engine's counts stand in until the game is read again.
      row('3', { checkedVersion: 7, deck: 'A / B', turns: 10, unrated: 2 }),
      row('4', { checkedVersion: 8 }),
      // The same log shared again by other accounts counts once.
      row('5', { userId: 'bob', logKey: 'k-1', createdAt: '2026-11-29T01:00:00Z', checkedVersion: 8, deck: 'A / B', turns: 10, unrated: 0 }),
      row('6', { userId: 'carol', logKey: 'k-1', createdAt: '2026-11-29T02:00:00Z', checkedVersion: 8, deck: 'A / B', turns: 10, unrated: 0 }),
      row('7', { status: 'rejected', checkedVersion: 8, deck: 'A / B', turns: 10, unrated: 0 }),
      row('8', { logKey: 'gold', checkedVersion: 8, deck: 'A / B', turns: 10, unrated: 0 }),
    ];
    expect(poolDecks(rows, new Set(['gold']))).toEqual(new Map([['A / B', { turns: 30, unrated: 6 }]]));
  });

  it('changes a game\'s status only when the decision changes', () => {
    const r: GameReading = { deck: 'A / B', turns: new Map([[1, 1]]), unrated: 0, unread: 0, unknownCards: [] };
    const same = checkPatch(row('x', { status: 'held' }), { status: 'held', reason: 'why' }, r, 8, 'now');
    expect(same).toEqual({ reason: 'why', checked_version: 8, checked_at: 'now', check_deck: 'A / B', check_turns: 1, check_unrated: 0 });
    expect(checkPatch(row('x'), { status: 'rejected', reason: 'bad' }, { error: 'bad', engineFault: false }, 8, 'now'))
      .toMatchObject({ status: 'rejected', check_deck: null, check_turns: null, check_unrated: null });
  });
});
