// Engine lines (ENGINE_VERSION 10), from the AI reviews of two Mega Absol ex games (f8381da0 vs Mew ex / Mega Golurk ex,
// 787451b6 vs Mega Feraligatr ex / Mega Greninja ex). Each board below is the one a review turn started from.
import { it, expect } from 'vitest';
import { __test } from '../policy';
import type { Knowledge } from '../knowledge';
import { withCardIds } from '../cards';
import { analyze } from '../analyze';
import type { Mon, Side, Snapshot } from '../game';

const k: Knowledge = { mons: {} };
let uid = 1;
const D = 'Basic Darkness Energy';
const P = 'Basic Psychic Energy';
const mon = (name: string, energy: string[] = [], damage = 0, extra: Partial<Mon> = {}): Mon =>
  ({ uid: uid++, name, line: [name], energy, tools: [], damage, enteredTurn: 0, ...extra });
const side = (name: string, active: Mon | null, bench: Mon[] = [], extra: Partial<Side> = {}): Side => ({
  name, active, bench, prizesLeft: 6, handKnown: [], handUnknown: 5, deck: 40, discard: [], seen: {}, prizeCardsSeen: [],
  supporterPlayed: false, energyAttached: false, ...extra,
});
const SEQ = 7;
const snap = (me: Side, opp: Side, stadium?: Snapshot['stadium']): Snapshot => ({ eventIdx: 0, turn: 4, seq: SEQ, sides: { me, opp }, stadium });
type GenExtra = Partial<Parameters<typeof __test.generate>[0]>;
const gen = (start: Snapshot, res: string[] = [], extra: GenExtra = {}) => __test.generate({
  start, user: 'me', opp: 'opp', res, k, seq: SEQ, ownTurn: 4, canAttack: true, canSupporter: true, stadium: start.stadium,
  supporterGust: true, fetched: null, fetchedEvolve: null, defaultEnergy: D, supporterFree: true, myEnergy: [D, P], ...extra,
});
const ctx = { k, pGust: 0.3, pAttach: 0.85, stadium: undefined, oppSeen: {}, myEnergy: [D, P], seq: SEQ };
const planText = (c: { plan: { text: string }[] }) => c.plan.map(p => p.text).join(' > ');
const score = (c: ReturnType<typeof gen>[number]) => __test.evalBoard(c.board, ctx).total;

it('spreads Kaleidowaltz Energy to what each Pokemon can use (f8381da0 turn 3)', () => {
  // Six Darkness from Kaleidowaltz: one turns Munkidori's Adrena-Brain on; three on Munkidori, or on Mega Audino ex, do nothing.
  const start = snap(
    side('me', mon('Mega Audino ex', [P]), [mon('Munkidori'), mon('Mega Absol ex'), mon('Mega Absol ex'), mon('Latias ex')]),
    side('opp', mon('Smoochum', ['Telepathic Psychic Energy']), [mon('Mew ex', [P, P, P]), mon('Mega Golurk ex', [P, P])]),
  );
  const cands = gen(start, [], { fetched: Array(6).fill(D) });
  const waltz = cands.filter(c => /Kaleidowaltz/.test(planText(c)));
  const fitted = waltz.find(c => /1 to Munkidori, 3 to Mega Absol ex, 2 to the other Mega Absol ex/.test(planText(c)));
  expect(fitted, waltz.map(planText).join('\n')).toBeDefined();
  const lopsided = waltz.find(c => /3 to Munkidori, 3 to Mega Absol ex$/.test(planText(c)))!;
  const onAudino = waltz.find(c => /3 to Mega Audino ex, 3 to Mega Absol ex$/.test(planText(c)))!;
  expect(score(fitted!)).toBeGreaterThan(score(lopsided));
  expect(score(fitted!)).toBeGreaterThan(score(onAudino));
});

it("doesn't attack into Chaos Crawler's shield, but Terminal Period's Knock Out still works (f8381da0 turn 4)", () => {
  // Mew ex used Chaos Crawler on the opponent's last turn: damage from attacks is prevented during this one.
  const shield = { seq: SEQ - 1, effects: false };
  const start = snap(
    side('me', mon('Mega Absol ex', [D, D, D]), [mon('Munkidori', [D]), mon('Mega Audino ex', [P], 120)]),
    side('opp', mon('Mew ex', [P, P, P], 0, { shield }), [mon('Mega Golurk ex', [P, P], 30), mon('Giratina')]),
  );
  const cands = gen(start);
  expect(cands.some(c => /Claw of Darkness for \d+ on Mew ex/.test(planText(c))), cands.map(planText).join('\n')).toBe(false);
  // Adrena-Brain's counters are an Ability, not an attack: 3 + 3 onto Mew ex is exactly 6, and Terminal Period Knocks it Out.
  const twoUsers = snap(
    side('me', mon('Mega Absol ex', [D, D]), [mon('Munkidori', [D]), mon('Munkidori', [D]), mon('Mega Audino ex', [P], 120)]),
    side('opp', mon('Mew ex', [P, P, P], 0, { shield }), [mon('Giratina')]),
  );
  expect(gen(twoUsers).some(c => /Terminal Period: Knocks Out Mew ex/.test(planText(c)))).toBe(true);
});

it("counts the attacks Mew ex borrows from its Bench with Memory Helix as its threat", () => {
  // f8381da0: Mew ex used Mega Golurk ex's Goliath's Punch (300) on Mega Absol ex.
  const me = side('me', mon('Mega Absol ex', [D, D, D]), [mon('Latias ex')]);
  const opp = side('opp', mon('Mew ex', [P, P, P]), [mon('Mega Golurk ex', [P, P])]);
  const lone = side('opp', mon('Mew ex', [P, P, P]), [mon('Giratina')]);
  // The 160 HP Mew ex is a 30th Celebration card, found by card number (its log code isn't known).
  const threat = (o: Side) => withCardIds({ 'mew ex': 'zz1_66' }, () => __test.evalBoard({ me, opp: o, prizesTaken: 0 }, ctx).threat);
  expect(threat(opp)).toMatchObject({ by: 'Mew ex', dmg: 300, victim: 'Mega Absol ex' });
  expect(threat(lone).dmg ?? 0).toBeLessThan(300);
});

it('moves Energy with Energy Switch onto a Benched attacker before Kaleidowaltz (787451b6 turn 2)', () => {
  // Energy Switch a Darkness from Munkidori to Mega Absol ex, then Kaleidowaltz's Darkness and Psychic make Claw of Darkness.
  const start = snap(
    side('me', mon('Mega Audino ex', [D]), [mon('Munkidori', [D, D]), mon('Mega Absol ex'), mon('Latias ex'), mon('Mega Absol ex')]),
    side('opp', mon('Mega Kangaskhan ex'), [mon('Mega Feraligatr ex', ['Basic Water Energy'])]),
  );
  const cands = gen(start, ['Energy Switch'], { fetched: [D, P] });
  const line = cands.find(c => /Energy Switch: move Basic Darkness Energy from Munkidori to Mega Absol ex > .*Kaleidowaltz: 2 to Mega Absol ex/.test(planText(c)));
  expect(line, cands.filter(c => /Energy Switch/.test(planText(c))).map(planText).join('\n')).toBeDefined();
  const absol = line!.board.me.bench.find(m => m.name === 'Mega Absol ex' && m.energy.length === 3);
  expect(absol?.energy.sort()).toEqual([D, D, P]);
});

const W_ = 'Basic Water Energy';
const deep = (c: ReturnType<typeof gen>[number]) => __test.evalDeep(c.board, ctx, false).total;
const best = (cands: ReturnType<typeof gen>) => cands.reduce((a, c) => (deep(c) > deep(a) ? c : a));

it('takes the Knock Out and uses the free Adrena-Brain too (787451b6 turn 4)', () => {
  const start = snap(
    side('me', mon('Mega Absol ex', [D, D, P], 200), [mon('Munkidori', [D, D]), mon('Latias ex'), mon('Mega Absol ex', [D]), mon('Mega Audino ex')]),
    side('opp', mon('Mega Feraligatr ex', [W_, W_, 'Basic Grass Energy'], 200), [mon('Mega Kangaskhan ex'), mon('Snorunt', [], 20)]),
  );
  const b = best(gen(start));
  expect(planText(b)).toMatch(/Adrena-Brain moves 3 damage counters from Mega Absol ex to (Mega Kangaskhan ex|Snorunt)/);
  expect(planText(b)).toMatch(/Claw of Darkness for 200 on Mega Feraligatr ex, Knocking it Out/);
  expect(b.board.prizesTaken).toBe(3);
});

it('uses a Darkness Energy from the Prize card just taken for a second Adrena-Brain (787451b6 turn 5)', () => {
  const start = snap(
    side('me', mon('Mega Absol ex', [D, D, P], 90), [mon('Munkidori', [D, D]), mon('Latias ex'), mon('Mega Absol ex', [D]), mon('Mega Audino ex')]),
    side('opp', mon('Mega Kangaskhan ex'), [mon('Snorunt', [], 50), mon('Froakie', [W_], 20)]),
  );
  const cands = gen(start, ['Munkidori'], { prizeCards: [D] });
  const chain = cands.find(c => /Snorunt, Knocking it Out > Attach Basic Darkness Energy \(from the Prize card just taken\) to Munkidori > Munkidori: Adrena-Brain moves 3/.test(planText(c)));
  expect(chain, cands.filter(c => /Prize card/.test(planText(c))).map(planText).join('\n')).toBeDefined();
  // Without the Prize card the second Munkidori has no Darkness, so no line uses Adrena-Brain twice.
  expect(gen(start, ['Munkidori']).some(c => (planText(c).match(/Adrena-Brain/g) ?? []).length > 1)).toBe(false);
});

const TP = 'Telepathic Psychic Energy';

it('finds Boss on Mega Golurk ex, Adrena-Brain to exactly 6 counters and Terminal Period (f8381da0 turn 5)', () => {
  // As the board is now replayed: the Mega Absol ex that came up holds the 2 Darkness Kaleidowaltz gave it.
  const start = snap(
    side('me', mon('Mega Absol ex', [D, D]), [mon('Latias ex'), mon('Munkidori', [D]), mon('Mega Audino ex', [P], 90)]),
    side('opp', mon('Mew ex', [P, P, P]), [mon('Mega Golurk ex', [P, P], 30, { tools: ['Air Balloon'] }), mon('Giratina'), mon('Smoochum', [TP])], { prizesLeft: 3 }),
  );
  const b = best(gen(start, ['Special Red Card', 'Special Red Card', "Lillie's Determination", "Team Rocket's Petrel", 'Jumbo Ice Cream', "Boss's Orders"]));
  expect(planText(b)).toMatch(/Boss's Orders on Mega Golurk ex > .*Adrena-Brain moves 3 damage counters from Mega Audino ex to Mega Golurk ex > Mega Absol ex uses Terminal Period: Knocks Out Mega Golurk ex/);
  expect(b.board.prizesTaken).toBe(3);
});

it('finds the winning Boss on Lillie\'s Clefairy ex and Claw of Darkness (f8381da0 turn 7)', () => {
  const start = snap(
    side('me', mon('Munkidori', [D]), [mon('Latias ex'), mon('Mega Audino ex', [P], 60), mon('Munkidori'), mon('Munkidori'), mon('Mega Absol ex', [D, D, P], 90)], { prizesLeft: 2 }),
    side('opp', mon('Giratina', [TP]), [mon("Lillie's Clefairy ex"), mon('Giratina'), mon('Golett'), mon('Mew ex', [P, P, P]), mon('Golett')], { prizesLeft: 3 }),
  );
  const cands = gen(start, ["Team Rocket's Watchtower", "Team Rocket's Petrel", D, D, 'Psyduck', "Boss's Orders", 'Meowth ex']);
  const win = cands.find(c => c.board.me.prizesLeft <= 0);
  expect(win, cands.slice(0, 5).map(planText).join('\n')).toBeDefined();
  expect(planText(win!)).toMatch(/Retreat Active Munkidori for Mega Absol ex \(no Retreat Cost\).*Boss's Orders on Lillie's Clefairy ex.*Claw of Darkness for 200 on Lillie's Clefairy ex, Knocking it Out/);
  // The line the engine ranks first wins too (it may add free Adrena-Brain moves on the way).
  const top = best(cands);
  expect(top.board.me.prizesLeft).toBeLessThanOrEqual(0);
  expect(planText(top)).toMatch(/Boss's Orders on Lillie's Clefairy ex.*Claw of Darkness for 200 on Lillie's Clefairy ex, Knocking it Out/);
});

it("doesn't put an unpowered Mega Absol ex up on a turn that can't attack (f8381da0 turn 2)", () => {
  const start = snap(
    side('me', mon('Munkidori', [P]), [mon('Mega Absol ex')]),
    side('opp', mon('Smoochum', [TP]), [mon('Mew ex', [P, P]), mon('Golett')]),
  );
  const cands = gen(start, ["Team Rocket's Watchtower", 'Special Red Card', "Lillie's Determination", "Team Rocket's Petrel", 'Energy Switch']);
  expect(cands.some(c => /Retreat Munkidori for Mega Absol ex/.test(planText(c))), cands.map(planText).join('\n')).toBe(false);
  // With two Darkness on it (Terminal Period is ready), coming up is a real option again.
  const ready = snap(side('me', mon('Munkidori', [P]), [mon('Mega Absol ex', [D, D])]), start.sides.opp);
  expect(gen(ready).some(c => /Retreat Munkidori for Mega Absol ex/.test(planText(c)))).toBe(true);
});

it("notes a Special Red Card shuffled away by the user's own Lillie's Determination (f8381da0 turn 6)", () => {
  const log = `PlayerMe decided to go first.
PlayerMe drew 7 cards for the opening hand.
- 7 drawn cards.
   • Mega Absol ex, Special Red Card, Lillie's Determination, Boss's Orders, Basic Darkness Energy, Basic Darkness Energy, Munkidori
PlayerOpp drew 7 cards for the opening hand.
- 7 drawn cards.
PlayerMe played Mega Absol ex to the Active Spot.
PlayerMe played Munkidori to the Bench.
PlayerOpp played Mega Kangaskhan ex to the Active Spot.

PlayerMe's Turn
PlayerMe drew Basic Darkness Energy.
PlayerMe ended their turn.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp took 3 Prize cards.
A card was added to PlayerOpp's hand.
A card was added to PlayerOpp's hand.
A card was added to PlayerOpp's hand.
PlayerOpp ended their turn.

PlayerMe's Turn
PlayerMe drew Basic Darkness Energy.
PlayerMe played Lillie's Determination.
- PlayerMe shuffled 6 cards into their deck.
   • Special Red Card, Boss's Orders, Basic Darkness Energy, Basic Darkness Energy, Basic Darkness Energy, Basic Darkness Energy
- PlayerMe drew 6 cards.
PlayerMe ended their turn.
`;
  const a = analyze(log, '');
  if ('error' in a) throw new Error(a.error);
  const t2 = a.reviews.find(r => r.turn === 2)!;
  expect(t2.notes).toContain("Lillie's Determination shuffled Special Red Card back into your deck. Playing Special Red Card first would have cost nothing.");
});

it('never chains a second Adrena-Brain Knock Out past the Prize cards left', () => {
  const start = snap(
    side('me', mon('Mega Absol ex', [D, D, P], 90), [mon('Munkidori', [D, D]), mon('Latias ex')], { prizesLeft: 1 }),
    side('opp', mon('Mega Kangaskhan ex'), [mon('Snorunt', [], 50), mon('Froakie', [W_], 50)]),
  );
  const cands = gen(start, ['Munkidori'], { prizeCards: [D] });
  expect(cands.some(c => /Prize card just taken/.test(planText(c)))).toBe(false);
  expect(Math.max(...cands.map(c => c.board.prizesTaken))).toBeLessThanOrEqual(1);
});

it('still switches out of a Special Condition into a bigger, unready Pokemon', () => {
  const start = snap(
    side('me', mon('Munkidori', [], 0, { status: 'Confused' }), [mon('Mega Absol ex')]),
    side('opp', mon('Mega Kangaskhan ex')),
  );
  expect(gen(start, ['Switch']).some(c => /Switch: bring up Mega Absol ex/.test(planText(c)))).toBe(true);
});

it('moves up to 2 Energy with Poppy, using the Supporter', () => {
  const start = snap(
    side('me', mon('Mega Absol ex'), [mon('Munkidori', [D, D])]),
    side('opp', mon('Mega Kangaskhan ex', [], 100)),
  );
  const cands = gen(start, ['Poppy', "Boss's Orders"]);
  const two = cands.find(c => /^Poppy: move 2 Basic Darkness Energy from Munkidori to Mega Absol ex/.test(planText(c)));
  expect(two, cands.map(planText).join('\n')).toBeDefined();
  // Poppy and Boss's Orders are both Supporters: never in one line.
  expect(cands.some(c => /Poppy/.test(planText(c)) && /Boss's Orders/.test(planText(c)))).toBe(false);
});
