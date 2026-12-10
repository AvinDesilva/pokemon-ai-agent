// Scenario tests for the Phase 2b effects: HP and damage from attached cards, retreat-reducing Tools, this turn's damage
// boosts (Black Belt's Training, Kieran, Gladion's Final Battle), Crispin, Tuck Tail and Festival Lead.
import { it, expect } from 'vitest';
import { __test } from '../policy';
import { readFileSync } from 'node:fs';
import { analyze } from '../analyze';
import { parseLog } from '../parser';
import { logHealth } from '../health';
import { bestAttack, koChance, maxHp, retreatFor } from '../knowledge';
import { withCardIds } from '../cards';
import type { Mon } from '../game';
import { D, P, G, k, mon as boardMon, side, snap, generator, planText } from './board';

// A fourth argument here is the Pokemon's Tools.
const mon = (name: string, energy: string[] = [], damage = 0, tools: string[] = []): Mon => boardMon(name, energy, damage, { tools });
const gen = generator();
const all = (cs: { plan: { text: string }[] }[]) => cs.map(planText).join('\n');

// ---- attached cards ----------------------------------------------------------------------------------------------------

it('adds HP from Tools and Special Energy, only for the class the card names', () => {
  expect(maxHp(k, mon('Munkidori', [], 0, ["Hero's Cape"]))).toBe(210);
  expect(maxHp(k, mon('Teal Mask Ogerpon ex', ['Growing Grass Energy']))).toBe(230);
  expect(maxHp(k, mon('Munkidori', ['Growing Grass Energy']))).toBe(110); // not a Grass Pokemon
  expect(maxHp(k, mon('Munkidori', [], 0, ['Bravery Charm']))).toBe(160); // Basic
  expect(maxHp(k, mon('Munkidori', [], 0, ['Ancient Booster Energy Capsule']))).toBe(110); // "Ancient" isn't in the card data
  // Hero's Cape on their Active stops a 230-damage Knock Out on Teal Mask Ogerpon ex.
  expect(koChance(k, mon('Teal Mask Ogerpon ex'), 230)).toBe(1);
  expect(koChance(k, mon('Teal Mask Ogerpon ex', [], 0, ["Hero's Cape"]), 230)).toBe(0);
});

it('adds damage from Tools before Weakness, with their conditions', () => {
  const oger = mon('Teal Mask Ogerpon ex');
  const pidgey = mon('Pidgey');
  // Brave Bangle: no Rule Box on the attacker, Pokemon ex as the defender.
  expect(bestAttack(k, mon('Munkidori', [P, P], 0, ['Brave Bangle']), { defender: oger })?.damage).toBe(90);
  expect(bestAttack(k, mon('Munkidori', [P, P], 0, ['Brave Bangle']), { defender: pidgey })?.damage).toBe(60);
  expect(bestAttack(k, mon('Mega Absol ex', [D, D, D], 0, ['Brave Bangle']), { defender: oger })?.damage).toBe(200);
  // Vitality Band: any attacker, any defender. Maximum Belt: Pokemon ex only.
  expect(bestAttack(k, mon('Munkidori', [P, P], 0, ['Vitality Band']), { defender: pidgey })?.damage).toBe(70);
  expect(bestAttack(k, mon('Mega Absol ex', [D, D, D], 0, ['Maximum Belt']), { defender: oger })?.damage).toBe(250);
  // Defiance Band: only while the attacker has more Prize cards left (fewer taken) than the defender.
  const band = mon('Munkidori', [P, P], 0, ['Defiance Band']);
  expect(bestAttack(k, band, { defender: pidgey, attackerTaken: 1, defenderTaken: 3 })?.damage).toBe(90);
  expect(bestAttack(k, band, { defender: pidgey, attackerTaken: 3, defenderTaken: 3 })?.damage).toBe(60);
  // Weakness applies after the boost: Lucario is weak to Psychic, so (60 + 10) x 2.
  expect(bestAttack(k, mon('Munkidori', [P, P], 0, ['Vitality Band']), { defender: mon('Lucario') })?.damage).toBe(140);
  // No boost on an attack that does no damage (rulebook p. 20). Lechonk sv1-154: Repelling Odor, 1 Energy, no damage
  // (pinned the way a log's set id pins it; other printings have damaging 1-Energy attacks).
  withCardIds({ lechonk: 'sv1_154' }, () => {
    expect(bestAttack(k, mon('Lechonk', [D], 0, ['Vitality Band']), { defender: pidgey })).toBeNull();
  });
});

it('lowers Retreat Cost with Air Balloon and Rescue Board', () => {
  expect(retreatFor(k, mon('Mega Absol ex'))).toBe(2);
  expect(retreatFor(k, mon('Mega Absol ex', [], 0, ['Air Balloon']))).toBe(0);
  expect(retreatFor(k, mon('Mega Absol ex', [], 0, ['Rescue Board']))).toBe(1);
  expect(retreatFor(k, mon('Mega Absol ex', [], 250, ['Rescue Board']))).toBe(0); // 30 HP left
});

// ---- engine lines ------------------------------------------------------------------------------------------------------

it('attaches Air Balloon to retreat for free', () => {
  const start = snap(side('me', mon('Mega Absol ex'), [mon('Munkidori', [P, P])]), side('opp', mon('Pidgey')));
  expect(gen(start).some(c => c.board.me.active?.name === 'Munkidori')).toBe(false);
  const c = gen(start, ['Air Balloon']).find(x => x.board.me.active?.name === 'Munkidori');
  expect(c, all(gen(start, ['Air Balloon']))).toBeDefined();
  expect(planText(c!)).toMatch(/Attach Air Balloon to Mega Absol ex > Retreat Mega Absol ex for Munkidori/);
  expect(c!.board.me.bench.find(m => m.name === 'Mega Absol ex')?.tools).toEqual(['Air Balloon']);
});

it('attaches Hero\'s Cape to an Active that would otherwise be Knocked Out, and the look-ahead prefers it', () => {
  const start = snap(
    side('me', mon('Munkidori', [P])),
    side('opp', mon('Cornerstone Mask Ogerpon ex', ['Basic Fighting Energy', 'Basic Fighting Energy', 'Basic Fighting Energy'])),
  );
  const cands = gen(start, ["Hero's Cape"], { canAttack: false });
  const cape = cands.find(c => /Attach Hero's Cape to Munkidori/.test(planText(c)));
  const none = cands.find(c => !c.uses.length);
  expect(cape, all(cands)).toBeDefined();
  const ctx = { k, pGust: 0.3, pAttach: 0.85, stadium: undefined, oppSeen: {}, myEnergy: [P] };
  const a = __test.evalDeep(cape!.board, ctx, 0);
  const b = __test.evalDeep(none!.board, ctx, 0);
  expect(a.terms.reply).toBeGreaterThan(b.terms.reply);
  // Each Pokemon can have only 1 Pokemon Tool attached (rulebook p. 44).
  const tooled = snap(side('me', mon('Munkidori', [P], 0, ['Vitality Band'])), side('opp', mon('Pidgey')));
  expect(gen(tooled, ["Hero's Cape"], { canAttack: false }).some(c => c.uses.includes("Hero's Cape"))).toBe(false);
});

it('plays Black Belt\'s Training for a Knock Out on a Pokemon ex, and needs the turn\'s Supporter for it', () => {
  const start = snap(side('me', mon('Mega Absol ex', [D, D, D])), side('opp', mon('Teal Mask Ogerpon ex')));
  expect(gen(start).some(c => c.koP >= 0.9)).toBe(false);
  const ko = gen(start, ["Black Belt's Training"]).find(c => c.koP >= 0.9);
  expect(ko, all(gen(start, ["Black Belt's Training"]))).toBeDefined();
  expect(planText(ko!)).toMatch(/Black Belt's Training: attacks do 40 more damage this turn to Pokémon ex > Mega Absol ex uses Claw of Darkness for 240/);
  // Not on a line that keeps the Supporter the user played, nor on the first turn.
  expect(gen(start, ["Black Belt's Training"], { supporterFree: false, played: ["Professor's Research"] }).some(c => c.koP >= 0.9)).toBe(false);
  expect(gen(start, ["Black Belt's Training"], { canSupporter: false }).some(c => c.koP >= 0.9)).toBe(false);
});

it('uses Kieran as a switch or as a boost, but only as the turn\'s one Supporter', () => {
  const start = snap(side('me', mon('Lechonk'), [mon('Mega Absol ex', [D, D, D])], {}), side('opp', mon('Teal Mask Ogerpon ex'), [mon('Pidgey')]));
  const cands = gen(start, ['Kieran', "Boss's Orders"]);
  expect(cands.some(c => /Kieran: bring up Mega Absol ex/.test(planText(c)))).toBe(true);
  expect(cands.some(c => c.uses.includes('Kieran') && c.uses.includes("Boss's Orders"))).toBe(false);
  expect(gen(start, ['Kieran'], { canSupporter: false }).some(c => c.uses.includes('Kieran'))).toBe(false);
  // As a boost: Mega Absol ex already Active, Claw of Darkness 200 + 30 Knocks Out a 210-HP Pokemon ex.
  const boost = snap(side('me', mon('Mega Absol ex', [D, D, D])), side('opp', mon('Teal Mask Ogerpon ex')));
  const ko = gen(boost, ['Kieran']).find(c => c.koP >= 0.9);
  expect(ko && planText(ko)).toMatch(/Kieran: attacks do 30 more damage this turn to Pokémon ex and V/);
});

it('plays Gladion\'s Final Battle only when the user did (the engine can\'t check it was the last card in hand)', () => {
  const start = snap(side('me', mon('Munkidori', [P, P])), side('opp', mon('Snorlax')));
  expect(gen(start, ["Gladion's Final Battle"]).some(c => c.uses.includes("Gladion's Final Battle"))).toBe(false);
  const played = gen(start, ["Gladion's Final Battle"], { supporterFree: false, played: ["Gladion's Final Battle"] });
  expect(played.some(c => /Gladion's Final Battle: attacks do 80 more damage/.test(planText(c)))).toBe(true);
});

it('finds Energy with Crispin: one attached from the deck, one of another type to the hand', () => {
  const start = snap(side('me', mon('Mega Absol ex', [D, D])), side('opp', mon('Teal Mask Ogerpon ex', [], 20)));
  const cands = gen(start, ['Crispin'], { myEnergy: [D, P] });
  const ko = cands.find(c => /Crispin: attach Basic Darkness Energy to Mega Absol ex, Basic Psychic Energy to your hand/.test(planText(c)) && c.koP >= 0.9);
  expect(ko, all(cands)).toBeDefined();
  expect(planText(ko!)).toMatch(/Claw of Darkness for 200/);
  // The Psychic Energy put in the hand can be this turn's attachment.
  expect(cands.some(c => /Crispin: .*Psychic Energy to your hand > Attach Basic Psychic Energy/.test(planText(c)))).toBe(true);
});

it('puts Meowth ex back in the hand after Tuck Tail, and moves a Benched Pokemon up', () => {
  const start = snap(side('me', mon('Meowth ex', [D, D, D], 90), [mon('Munkidori'), mon('Pecharunt ex')]), side('opp', mon('Pidgey')));
  const tucked = gen(start).filter(c => /Tuck Tail/.test(planText(c)));
  expect(tucked.length).toBeGreaterThan(0);
  for (const c of tucked) expect(c.board.me.active?.name === 'Meowth ex' || c.board.me.bench.some(m => m.name === 'Meowth ex')).toBe(false);
  expect(tucked.map(c => c.board.me.active?.name).sort()).toEqual(['Munkidori', 'Pecharunt ex']);
  expect(planText(tucked[0])).toMatch(/Meowth ex goes back to your hand with 3 attached cards; \w+/);
});

// The Dipplin with Festival Lead.
it('attacks twice with Festival Lead when Festival Grounds is in play', () => withCardIds({ dipplin: 'sv6_18' }, () => {
  const stadium = { name: 'Festival Grounds', owner: 'me' };
  const me = () => side('me', mon('Dipplin', [G]), [mon('Pidgey'), mon('Lechonk'), mon('Munkidori')]);
  // Do the Wave: 20 for each Benched Pokemon = 60. The first Knocks Out Pidgey; they promote the Pokemon it hurts least.
  const start = snap(me(), side('opp', mon('Pidgey'), [mon('Lechonk'), mon('Snorlax')]));
  const twice = gen(start, [], { stadium }).find(c => /Festival Lead/.test(planText(c)));
  expect(twice, all(gen(start, [], { stadium }))).toBeDefined();
  expect(planText(twice!)).toMatch(/Dipplin uses Do the Wave for 60 on Pidgey, Knocking it Out > Festival Lead: attacks again with Do the Wave for 60 on Snorlax/);
  expect(twice!.board.prizesTaken).toBe(1);
  // Without Festival Grounds it attacks once.
  expect(gen(start).some(c => /Festival Lead/.test(planText(c)))).toBe(false);
  // No Knock Out on the first: both attacks hit the same Active (50 + 60 + 60 >= 160).
  const same = snap(me(), side('opp', mon('Snorlax', [], 50)));
  const c = gen(same, [], { stadium }).find(x => /Festival Lead/.test(planText(x)));
  expect(planText(c!)).toMatch(/attacks again with Do the Wave for 60 on Snorlax, Knocking it Out/);
}));

// A friend's TCG Live game (2026-12-10) came back Unrated: TCG Live prints "- Me chose Do the Wave" under Festival Lead,
// and only the fullbench reader read that line. Both Knock Outs here go through the second attack.
it('rates a TCG Live Festival Lead turn and reads its "chose" line', () => {
  const log = readFileSync(new URL('./fixtures/festival-lead-tcglive.txt', import.meta.url), 'utf8');
  const p = parseLog(log);
  expect(p.reader).toBe('tcgLive');
  expect(p.events.find(e => /chose Do the Wave/.test(e.raw))).toMatchObject({ kind: 'info', attack: 'Do the Wave' });
  const a = analyze(log, '');
  if ('error' in a) throw new Error(a.error);
  expect(logHealth(a).unread).toEqual([]);
  expect(logHealth(a).unrated).toEqual([]);
  expect(a.reviews.find(r => r.turn === 2)?.label).toBe('Best');
  expect(a.snaps[a.snaps.length - 1].sides.PlayerMe.prizesLeft).toBe(4);
  // A "chose" line that names no attack or Ability is still unread.
  expect(parseLog('Me chose the blue sleeves.').events[0].kind).toBe('unknown');
});

it('marks a Tuck Tail turn Unrated when the replay leaves the Pokemon on the board', () => {
  const log = `Setup
Me drew 7 cards for the opening hand.
- 7 drawn cards.
   • Meowth ex, Munkidori, Basic Darkness Energy, Basic Darkness Energy, Basic Darkness Energy, Pidgey, Lechonk
Opp drew 7 cards for the opening hand.
- 7 drawn cards.
Me played Meowth ex to the Active Spot.
Me played Munkidori to the Bench.
Opp played Snorlax to the Active Spot.

Turn # 1 - Opp's Turn
Opp drew a card.
Opp ended their turn.

Turn # 1 - Me's Turn
Me drew Pidgey.
Me attached Basic Darkness Energy to Meowth ex in the Active Spot.
Me ended their turn.

Turn # 2 - Opp's Turn
Opp drew a card.
Opp ended their turn.

Turn # 2 - Me's Turn
Me drew Lechonk.
Me attached Basic Darkness Energy to Meowth ex in the Active Spot.
Me ended their turn.

Turn # 3 - Opp's Turn
Opp drew a card.
Opp ended their turn.

Turn # 3 - Me's Turn
Me drew Pidgey.
Me attached Basic Darkness Energy to Meowth ex in the Active Spot.
Me's Meowth ex used Tuck Tail on Opp's Snorlax for 60 damage.
Me ended their turn.`;
  const a = analyze(log, '');
  if ('error' in a) throw new Error(a.error);
  const t3 = a.reviews.find(r => r.turn === 3)!;
  expect(t3.notes.join(' ')).toMatch(/Engine can't simulate Meowth ex going back to your hand/);
  expect(t3.label).not.toBe('Best');
});
