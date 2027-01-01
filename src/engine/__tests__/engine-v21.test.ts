// Engine lines (ENGINE_VERSION 21): Abilities that move Energy between your own Pokemon as often as you like (Mega
// Venusaur ex's Solar Transfer). Before 21 a turn that used one was left unrated; the regression game is Avin's
// Mega Meganium ex / Mega Venusaur ex game (review 2f3f707b), whose last two turns used Solar Transfer.
import { it, expect, vi } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { __test } from '../policy';
import type { Knowledge } from '../knowledge';
import { analyze } from '../analyze';
import { energyMoveAbility } from '../effects';
import { logHealth } from '../health';
import { applyStep } from '../../components/lineSteps';
import type { Mon, Side, Snapshot } from '../game';

// Whole games: seconds each on a busy CI runner, over the 5 s default (2026-12-30).
vi.setConfig({ testTimeout: 30_000 });

const k: Knowledge = { mons: {} };
let uid = 1;
const G = 'Basic Grass Energy';
const F = 'Basic Fighting Energy';
const mon = (name: string, energy: string[] = [], damage = 0, extra: Partial<Mon> = {}): Mon =>
  ({ uid: uid++, name, line: [name], energy, tools: [], damage, enteredTurn: 0, ...extra });
const side = (name: string, active: Mon | null, bench: Mon[] = [], extra: Partial<Side> = {}): Side => ({
  name, active, bench, prizesLeft: 6, handKnown: [], handUnknown: 5, deck: 40, discard: [], seen: {}, prizeCardsSeen: [],
  supporterPlayed: false, energyAttached: false, ...extra,
});
const SEQ = 7;
const snap = (me: Side, opp: Side): Snapshot => ({ eventIdx: 0, turn: 4, seq: SEQ, sides: { me, opp } });
const gen = (start: Snapshot, res: string[] = []) => __test.generate({
  start, user: 'me', opp: 'opp', res, k, seq: SEQ, ownTurn: 4, canAttack: true, canSupporter: true, stadium: undefined,
  supporterGust: true, fetched: null, fetchedEvolve: null, defaultEnergy: G, supporterFree: true, myEnergy: [G],
});
const planText = (c: { plan: { text: string }[] }) => c.plan.map(p => p.text).join(' > ');

it('reads Abilities that move Energy as often as you like', () => {
  expect(energyMoveAbility('Mega Venusaur ex')).toEqual({ ability: 'Solar Transfer', type: 'G', basicOnly: true, benchOnly: false, to: 'any' });
  expect(energyMoveAbility('Dewgong')).toEqual({ ability: 'Wash Out', type: 'W', basicOnly: false, benchOnly: true, to: 'active' });
  expect(energyMoveAbility('Azumarill ex')).toEqual({ ability: 'Bubble Gathering', type: undefined, basicOnly: false, benchOnly: false, to: 'self' });
  // Once a turn, or only when it moves up: not this.
  expect(energyMoveAbility('Blissey ex')).toBeNull();
  expect(energyMoveAbility('Iron Moth')).toBeNull();
});

it('gathers Grass Energy onto the Active with Solar Transfer for a bigger Giant Bouquet', () => {
  const start = snap(
    side('me', mon('Mega Meganium ex', [G, G, G]), [mon('Mega Venusaur ex'), mon('Teal Mask Ogerpon ex', [G, G]), mon('Fezandipiti ex')]),
    side('opp', mon('Mega Lucario ex', [F, F, F]), [mon('Riolu', [F])]),
  );
  const cands = gen(start);
  const line = cands.find(c => /Mega Venusaur ex: move 2 Basic Grass Energy from Teal Mask Ogerpon ex to Mega Meganium ex \(Solar Transfer\) > .*Giant Bouquet/.test(planText(c)));
  expect(line, cands.map(planText).join('\n')).toBeDefined();
  expect(line!.board.me.active!.energy).toHaveLength(5);
  // Only Grass moves: a Fighting Energy stays where it is.
  const mixed = snap(
    side('me', mon('Mega Meganium ex', [G]), [mon('Mega Venusaur ex'), mon('Riolu', [F])]),
    side('opp', mon('Mega Lucario ex', [F, F, F])),
  );
  expect(gen(mixed).some(c => /move .*Fighting Energy.*\(Solar Transfer\)/.test(planText(c)))).toBe(false);
});

it('plays a Solar Transfer step on the mat', () => {
  const me = side('me', mon('Mega Meganium ex', [G]), [mon('Mega Venusaur ex'), mon('Teal Mask Ogerpon ex', [G, G])]);
  const b = snap(me, side('opp', mon('Riolu')));
  const r = applyStep(b, 'Mega Venusaur ex: move 2 Basic Grass Energy from Teal Mask Ogerpon ex to Mega Meganium ex (Solar Transfer)', 'me', 'opp', {});
  expect(r.fx).toMatchObject({ kind: 'move', label: 'Move' });
  const after = r.board.sides.me;
  expect(after.active!.energy).toHaveLength(3);
  expect(after.bench.find(m => m.name === 'Teal Mask Ogerpon ex')!.energy).toHaveLength(0);
});

it('takes each moved Energy from the copy that still has it', () => {
  // Two Benched Ogerpon each give one Grass Energy: two identical steps, one from each.
  const me = side('me', mon('Mega Meganium ex'), [mon('Mega Venusaur ex'), mon('Teal Mask Ogerpon ex', [G]), mon('Teal Mask Ogerpon ex', [G])]);
  const step = 'Mega Venusaur ex: move Basic Grass Energy from Teal Mask Ogerpon ex to Mega Meganium ex (Solar Transfer)';
  let b = snap(me, side('opp', mon('Riolu')));
  b = applyStep(b, step, 'me', 'opp', {}).board;
  b = applyStep(b, step, 'me', 'opp', {}).board;
  expect(b.sides.me.active!.energy).toEqual([G, G]);
  expect(b.sides.me.bench.filter(m => m.name === 'Teal Mask Ogerpon ex').map(m => m.energy.length)).toEqual([0, 0]);
});

it('names which copy gives up the Energy when two share a name', () => {
  const me = side('me', mon('Mega Meganium ex', [G, G]), [mon('Mega Venusaur ex'), mon('Teal Mask Ogerpon ex'), mon('Teal Mask Ogerpon ex', [G, G])]);
  const cands = gen(snap(me, side('opp', mon('Mega Lucario ex', [F, F, F]))));
  const text = cands.map(planText).find(t => /Solar Transfer/.test(t)) ?? '';
  expect(text, cands.map(planText).join('\n')).toMatch(/move 2 Basic Grass Energy from 2nd Benched Teal Mask Ogerpon ex to Mega Meganium ex \(Solar Transfer\)/);
  const step = text.split(' > ').find(x => /Solar Transfer/.test(x))!;
  const after = applyStep(snap(me, side('opp', mon('Riolu'))), step, 'me', 'opp', {}).board.sides.me;
  expect(after.active!.energy).toHaveLength(4);
  expect(after.bench.filter(m => m.name === 'Teal Mask Ogerpon ex').map(m => m.energy.length)).toEqual([0, 0]);
});

it('rates every turn of the Solar Transfer game (2f3f707b)', () => {
  const log = readFileSync(fileURLToPath(new URL('./fixtures/solar-transfer-2f3f707b.txt', import.meta.url)), 'utf8');
  const a = analyze(log, '');
  if ('error' in a) throw new Error(a.error);
  expect(a.user).toBe('MonkadTCG');
  // The whole game reads: 8 turns, nothing unread, and MonkadTCG takes their last Prize cards.
  expect(a.parsed.events.filter(e => e.kind === 'turn')).toHaveLength(8);
  expect(a.winner).toBe('MonkadTCG');
  const h = logHealth(a);
  expect(h.unread).toEqual([]);
  expect(a.reviews.map(r => r.turn)).toEqual([1, 2, 3, 4]);
  expect(h.unrated.filter(u => u.reasons.some(x => /Solar Transfer/.test(x)))).toEqual([]);
  expect(a.reviews.find(r => r.turn === 3)!.accuracy).not.toBeNull();
  expect(a.reviews.find(r => r.turn === 4)!.accuracy).not.toBeNull();
  // Energy that Solar Transfer moved isn't counted as cards from the hand: turn 4 had 5 Basic Grass Energy to play, not
  // 7 (the 2 it moved onto Mega Meganium ex).
  expect(a.reviews.find(r => r.turn === 4)!.resources.filter(c => c === G)).toHaveLength(5);
});
