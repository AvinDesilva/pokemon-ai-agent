// Scenario tests for the Mega Absol pilot deck's effects: Adrena-Brain + Terminal Period, Subjugating Chains,
// Jumbo Ice Cream, hand disruption, and Prize-count damage.
import { it, expect } from 'vitest';
import { __test } from '../policy';
import { bestAttack, type Knowledge } from '../knowledge';
import type { Mon, Side, Snapshot } from '../game';

const k: Knowledge = { mons: {} };
let uid = 1;
const D = 'Basic Darkness Energy';
const mon = (name: string, energy: string[] = [], damage = 0): Mon => ({ uid: uid++, name, line: [name], energy, tools: [], damage, enteredTurn: 0 });
const side = (name: string, active: Mon | null, bench: Mon[] = [], extra: Partial<Side> = {}): Side => ({
  name, active, bench, prizesLeft: 6, handKnown: [], handUnknown: 5, deck: 40, discard: [], seen: {}, prizeCardsSeen: [],
  supporterPlayed: false, energyAttached: false, ...extra,
});
const snap = (me: Side, opp: Side): Snapshot => ({ eventIdx: 0, turn: 3, seq: 5, sides: { me, opp } });
const gen = (start: Snapshot, res: string[] = []) => __test.generate({
  start, user: 'me', opp: 'opp', res, k, seq: 5, ownTurn: 3, canAttack: true, canSupporter: true, stadium: undefined,
  supporterGust: true, fetched: null, defaultEnergy: D, supporterFree: true,
});
const planText = (c: { plan: { text: string }[] }) => c.plan.map(p => p.text).join(' > ');

it('moves damage counters with Adrena-Brain to set up an exact Terminal Period Knock Out', () => {
  const start = snap(
    side('me', mon('Mega Absol ex', [D, D]), [mon('Munkidori', [D]), mon('Latias ex', [], 50)]),
    side('opp', mon('Mega Kangaskhan ex', [], 30), [mon('Meowth ex')]),
  );
  const cands = gen(start);
  const ko = cands.find(c => /Terminal Period: Knocks Out Mega Kangaskhan ex/.test(planText(c)));
  expect(ko, cands.map(planText).join('\n')).toBeDefined();
  expect(planText(ko!)).toMatch(/Adrena-Brain moves 3 damage counters from Latias ex to Mega Kangaskhan ex/);
  expect(ko!.koP).toBe(1);
  expect(ko!.board.prizesTaken).toBe(3);
});

it('stops at exactly 6 counters when fewer are needed', () => {
  const start = snap(
    side('me', mon('Mega Absol ex', [D, D]), [mon('Munkidori', [D]), mon('Latias ex', [], 50)]),
    side('opp', mon('Mega Kangaskhan ex', [], 40)),
  );
  const ko = gen(start).find(c => /Terminal Period/.test(planText(c)));
  expect(planText(ko!)).toMatch(/moves 2 damage counters/);
});

it('needs Darkness Energy on Munkidori to use Adrena-Brain', () => {
  const start = snap(
    side('me', mon('Mega Absol ex', [D, D]), [mon('Munkidori'), mon('Latias ex', [], 50)]),
    side('opp', mon('Mega Kangaskhan ex', [], 30)),
  );
  // Without a Darkness Energy in hand to attach, no line can move counters.
  expect(gen(start).some(c => /Adrena-Brain/.test(planText(c)))).toBe(false);
  // With one in hand, attaching it to Munkidori turns the Ability on.
  expect(gen(start, [D]).some(c => /Attach Basic Darkness Energy to Munkidori.*Adrena-Brain/.test(planText(c)))).toBe(true);
});

it('uses Subjugating Chains to bring up a Benched Darkness Pokemon, which is Poisoned at Checkup', () => {
  const start = snap(
    side('me', mon('Munkidori'), [mon('Mega Absol ex', [D, D, D]), mon('Pecharunt ex')]),
    side('opp', mon('Teal Mask Ogerpon ex')),
  );
  const c = gen(start).find(x => /Subjugating Chains brings up Mega Absol ex \(now Poisoned\)/.test(planText(x)));
  expect(c, gen(start).map(planText).join('\n')).toBeDefined();
  expect(c!.board.me.active?.name).toBe('Mega Absol ex');
  expect(c!.board.me.active?.status).toBe('Poisoned');
  expect(c!.board.me.active?.damage).toBe(10);
  // Pecharunt ex can't bring itself up.
  expect(gen(start).some(x => /Chains brings up Pecharunt ex/.test(planText(x)))).toBe(false);
});

it('heals the Active with Jumbo Ice Cream only when it has 3 or more Energy', () => {
  const three = snap(side('me', mon('Mega Absol ex', [D, D, D], 100)), side('opp', mon('Teal Mask Ogerpon ex')));
  const healed = gen(three, ['Jumbo Ice Cream']).find(c => /Jumbo Ice Cream: heal 80/.test(planText(c)));
  expect(healed).toBeDefined();
  expect(healed!.board.me.active?.damage).toBe(20);
  const two = snap(side('me', mon('Mega Absol ex', [D, D], 100)), side('opp', mon('Teal Mask Ogerpon ex')));
  expect(gen(two, ['Jumbo Ice Cream']).some(c => /Jumbo Ice Cream/.test(planText(c)))).toBe(false);
});

it('lowers their gust odds after a hand refresh, but not after Xerosic (they keep their best cards)', () => {
  const opp = side('opp', mon('Teal Mask Ogerpon ex'), [], { handUnknown: 8, prizesLeft: 3 });
  const base = { k, stadium: undefined, oppSeen: {}, myEnergy: [D] };
  const none = __test.oppCtx(base, opp, [], false);
  const red = __test.oppCtx(base, opp, [{ card: 'Special Red Card', to: 3, random: true, selfShuffle: false }], false);
  const xero = __test.oppCtx(base, opp, [{ card: "Xerosic's Machinations", to: 3, random: false, selfShuffle: false }], false);
  const claw = __test.oppCtx(base, opp, [], true);
  expect(red.pGust).toBeLessThan(none.pGust);
  expect(red.pAttach).toBeLessThan(none.pAttach);
  expect(xero.pGust).toBe(none.pGust);
  expect(claw.pGust).toBeLessThan(red.pGust);
});

it('scales Irritated Outburst with the Prize cards the opponent has taken', () => {
  const t = mon('Teal Mask Ogerpon ex');
  expect(bestAttack(k, mon('Pecharunt ex', [D, D]), { defender: t, defenderTaken: 3 })?.damage).toBe(180);
  expect(bestAttack(k, mon('Pecharunt ex', [D, D]), { defender: t, defenderTaken: 0 })).toBeNull();
});

it('treats Terminal Period as a Knock Out only at exactly 6 damage counters', () => {
  const absol = mon('Mega Absol ex', [D, D]);
  expect(bestAttack(k, absol, { defender: mon('Mega Kangaskhan ex', [], 60) })).toMatchObject({ name: 'Terminal Period', ko: 'exact' });
  expect(bestAttack(k, absol, { defender: mon('Mega Kangaskhan ex', [], 50) })).toBeNull();
  expect(bestAttack(k, absol, { defender: mon('Mega Kangaskhan ex', [], 70) })).toBeNull();
});
