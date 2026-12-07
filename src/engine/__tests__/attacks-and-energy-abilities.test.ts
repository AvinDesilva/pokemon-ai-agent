// Engine version 8: attack locks, snipe attacks, Prize cards taken mid-turn, and the Energy Abilities it now simulates.
import { it, expect } from 'vitest';
import { analyze } from '../analyze';
import { bestAttack, locked } from '../knowledge';
import { accelAbility, attackLock, onEvolveAttach, snipeAttack } from '../effects';
import type { Mon } from '../game';
import { SAMPLE_LOG, SAMPLE_DECKLIST } from '../../sample/sampleLog';
import { DEMO_LOG, DEMO_DECKLIST } from '../../sample/demoGame';

const mon = (name: string, energy: string[] = [], damage = 0, uid = 1): Mon => ({ uid, name, line: [name], energy, tools: [], damage, enteredTurn: 0 });
const run = (log: string, deck = '', swap = false) => {
  const a = analyze(log, deck, swap);
  if ('error' in a) throw new Error(a.error);
  return a;
};

it('reads the three wordings of an attack lock', () => {
  expect(attackLock("During your next turn, this Pokémon can't use Mega Brave.")).toEqual({ attack: 'Mega Brave' });
  expect(attackLock("During your next turn, this Pokémon can't attack.")).toEqual({});
  expect(attackLock("During your next turn, this Pokémon can't use attacks.")).toEqual({});
  expect(attackLock('Discard an Energy from this Pokémon.')).toBeNull();
  // A lock that hangs on a coin flip or a choice isn't certain, so it isn't applied.
  expect(attackLock("Flip a coin. If tails, during your next turn, this Pokémon can't attack.")).toBeNull();
  expect(attackLock("You may do 100 more damage. If you do, during your next turn, this Pokémon can't attack.")).toBeNull();
});

it("doesn't plan Mega Brave on the turn after it was used, by the replay or the engine", () => {
  const a = run(DEMO_LOG, DEMO_DECKLIST);
  // Turn 3 used Mega Brave; turn 4 starts with it locked, and turn 5 (after Aura Jab) is free again.
  const t4 = a.reviews.find(r => r.turn === 4)!;
  const lucario = a.snaps[t4.startEvent + 1].sides.Kestrel.active!;
  expect(lucario.lock).toEqual({ attack: 'Mega Brave', pending: false });
  expect(locked(lucario, 'Mega Brave')).toBe(true);
  expect(locked(lucario, 'Aura Jab')).toBe(false);
  for (const alt of t4.alternatives) expect(alt.plan.map(p => p.text).join(' > ')).not.toMatch(/Mega Brave/);
  const t5 = a.reviews.find(r => r.turn === 5)!;
  expect(a.snaps[t5.startEvent + 1].sides.Kestrel.active!.lock).toBeUndefined();
  expect(t5.plan.map(p => p.text).join(' > ')).toMatch(/Mega Brave/);
  // The look-ahead respects it too: a lock set this turn applies to the next one, not this one.
  const pending = { ...lucario, lock: { attack: 'Mega Brave', pending: true } };
  expect(locked(pending, 'Mega Brave', 'now')).toBe(false);
  expect(locked(pending, 'Mega Brave', 'next')).toBe(true);
});

it('gives snipe attacks their damage, on the Bench without Weakness', () => {
  expect(snipeAttack("This attack does 20 damage to 1 of your opponent's Pokémon for each damage counter on this Pokémon. (Don't apply Weakness and Resistance for Benched Pokémon.)"))
    .toEqual({ n: 20, benchOnly: false, per: 'own counters' });
  expect(snipeAttack("This attack does 100 damage to 1 of your opponent's Pokémon. (Don't apply Weakness and Resistance for Benched Pokémon.)")).toEqual({ n: 100, benchOnly: false });
  expect(snipeAttack("Flip a coin. If heads, this attack does 10 damage to 1 of your opponent's Pokémon.")).toBeNull();
  const k = run(SAMPLE_LOG).k;
  // Scream Tail (Psychic) with 8 damage counters, against Mega Lucario ex (weak to Psychic).
  const tail = mon('Scream Tail', ['Basic Psychic Energy', 'Basic Psychic Energy'], 80);
  const lucario = mon('Mega Lucario ex', [], 0, 2);
  expect(bestAttack(k, tail, { defender: lucario })).toMatchObject({ name: 'Roaring Scream', damage: 320, snipe: true });
  expect(bestAttack(k, tail, { defender: lucario, benched: true, snipeOnly: true })).toMatchObject({ name: 'Roaring Scream', damage: 160 });
});

it("doesn't count a Prize card taken this turn as playable earlier in it", () => {
  // Turn 2's Prize card was the second Mega Lucario ex (played on turn 3): it couldn't have been evolved on turn 2.
  const t2 = run(DEMO_LOG, DEMO_DECKLIST).reviews.find(r => r.turn === 2)!;
  expect(t2.resources.filter(c => c === 'Mega Lucario ex')).toHaveLength(1);
});

it('keeps cards played after a mid-turn Prize card, without counting them twice', () => {
  // A Knock Out that takes a Prize card, then more plays: the cards played after it were in hand all along.
  const log = DEMO_LOG.replace(`Kestrel drew Basic Fighting Energy.
Kestrel attached Basic Fighting Energy to Mega Lucario ex in the Active Spot.
Kestrel played Boss's Orders.`, `Kestrel drew Basic Fighting Energy.
Kestrel played Boss's Orders.`).replace(`Kestrel took a Prize card.
A card was added to Kestrel's hand.
Morrow's Munkidori is now in the Active Spot.
Kestrel ended their turn.

Turn # 5`, `Kestrel took a Prize card.
Switch was added to Kestrel's hand.
Morrow's Munkidori is now in the Active Spot.
Kestrel attached Basic Fighting Energy to Mega Lucario ex in the Active Spot.
Kestrel ended their turn.

Turn # 5`);
  expect(log).toContain('Switch was added to Kestrel');
  expect(log).toMatch(/Munkidori is now in the Active Spot\.\nKestrel attached Basic Fighting Energy/);
  const t4 = run(log, DEMO_DECKLIST).reviews.find(r => r.turn === 4)!;
  expect(t4.resources.filter(c => c === 'Basic Fighting Energy')).toHaveLength(1);
  expect(t4.resources.filter(c => c === "Boss's Orders")).toHaveLength(1);
  expect(t4.resources).not.toContain('Switch');
});

it('simulates Psychic Embrace, damage counters and all', () => {
  expect(accelAbility('Gardevoir ex')).toMatchObject({ ability: 'Psychic Embrace', from: 'discard', targetType: 'P', counters: 2 });
  const a = run(SAMPLE_LOG, SAMPLE_DECKLIST);
  const t3 = a.reviews.find(r => r.turn === 3)!;
  expect(t3.notes.join(' ')).not.toMatch(/Psychic Embrace/);
  expect(t3.label).not.toBe('Unrated');
  // Its line puts Energy and damage counters on Scream Tail, then Roaring Scream hits the Bench for 20 per counter.
  expect(t3.plan.map(p => p.text).join(' > ')).toMatch(/Psychic Embrace ×2 \(Basic Psychic Energy to Scream Tail, 4 damage counters\).*Roaring Scream for 80 on Pidgeotto \(on the Bench\)/);
});

it('simulates Infernal Reign when Charizard ex evolves', () => {
  expect(onEvolveAttach('Charizard ex')).toMatchObject({ name: 'Infernal Reign', perHeads: 3, type: 'R', isAttack: false });
  // The sample game from the Charizard player's side: turn 2's Rare Candy into Charizard ex fetches three Fire Energy.
  const plans = run(SAMPLE_LOG, '', true).reviews.find(r => r.turn === 2)!.alternatives.map(x => x.plan.map(p => p.text).join(' > '));
  expect(plans.some(p => /Charizard ex: Infernal Reign \(3 Basic Fire Energy to Charizard ex\)/.test(p))).toBe(true);
});
