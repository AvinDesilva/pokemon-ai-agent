import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { bestAttack, koOf, maxHp, type Knowledge } from '../knowledge';
import {
  boostedTypes, deckAttach, moveEnergy, freeRetreat, abilitiesOn,
  counterMove, exactCounterKO, abilitySwitch, healItem, handDisruption, attackDiscardsFromHand, onEvolveAttach, attackDefence,
} from '../effects';
import { pokemon, withCardIds } from '../cards';
import { parseLog } from '../parser';
import { replay, inferHiddenHand, type Mon } from '../game';

const k: Knowledge = { mons: {} };
let uid = 1;
const mon = (name: string, energy: string[] = []): Mon => ({ uid: uid++, name, line: [name], energy, tools: [], damage: 0, enteredTurn: 0 });
const G = 'Basic Grass Energy'; const D = 'Basic Darkness Energy'; const P = 'Basic Psychic Energy';

it('matches the damage TCG Live printed, with Wild Growth doubling Grass Energy', () => {
  const zilla = [mon('Teal Mask Ogerpon ex', [G, G]), mon('Meganium')];
  const boost = boostedTypes(zilla, undefined);
  expect(boost).toEqual(['G']);
  // "7 attached Energy ... Weakness to Grass ... Total damage: 480"
  const absol = mon('Mega Absol ex', [D, D, D]);
  expect(bestAttack(k, zilla[0], { defender: absol, myBoost: boost })?.damage).toBe(480);
  // Without Meganium, Myriad Leaf Shower (GGG) can't even be paid with 2 Grass.
  expect(bestAttack(k, zilla[0], { defender: absol })).toBeNull();
  // "Ear Force ... 4 attached Energy: 320 damage ... Total damage: 340"
  expect(bestAttack(k, mon('Mega Audino ex', [P, P, P]), { defender: mon('Teal Mask Ogerpon ex', [G, G]), oppBoost: boost })?.damage).toBe(340);
  // "9 attached Energy ... Total damage: 300"
  expect(bestAttack(k, mon('Teal Mask Ogerpon ex', [G, G, G]), { defender: mon('Mega Audino ex', [P, P, P]), myBoost: boost })?.damage).toBe(300);
});

it('reads the Mega Absol deck effects from card text', () => {
  expect(counterMove('Munkidori')).toEqual({ count: 3, needType: 'D', ability: 'Adrena-Brain' });
  expect(exactCounterKO(pokemon('Mega Absol ex')!.at.find(a => a.n === 'Terminal Period')!.t)).toEqual({ n: 6, any: false });
  expect(abilitySwitch('Pecharunt ex')).toEqual({ type: 'D', except: 'Pecharunt ex', status: 'Poisoned', ability: 'Subjugating Chains' });
  expect(healItem('Jumbo Ice Cream')).toEqual({ amount: 80, minEnergy: 3 });
  expect(handDisruption("Xerosic's Machinations")).toMatchObject({ to: 3, random: false, selfShuffle: false });
  expect(handDisruption('Special Red Card')).toMatchObject({ to: 3, random: true, maxOppPrizes: 3 });
  expect(handDisruption('Judge')).toMatchObject({ to: 4, random: true, selfShuffle: true });
  expect(handDisruption('Unfair Stamp')).toMatchObject({ to: 2, random: true, needKoLastTurn: true });
  expect(handDisruption('Iono')).toMatchObject({ to: 'prizes', random: true });
  expect(handDisruption("Boss's Orders")).toBeNull();
  expect(attackDiscardsFromHand(pokemon('Mega Absol ex')!.at.find(a => a.n === 'Claw of Darkness')!.t)).toBe(true);
  expect(counterMove('Mega Absol ex')).toBeNull();
});

it('reads effects from card text', () => {
  expect(deckAttach('Mega Audino ex', 'Kaleidowaltz')).toMatchObject({ isAttack: true, flips: 3, perHeads: 2, to: 'any' });
  expect(moveEnergy('Energy Switch')).toEqual({ count: 1, basicOnly: true });
  const board = [mon('Mega Audino ex'), mon('Latias ex')];
  expect(freeRetreat(board, board[0], undefined)).toBe(true);
  const tower = { name: "Team Rocket's Watchtower", owner: 'x' };
  expect(abilitiesOn('Meowth ex', tower)).toBe(false);
  expect(abilitiesOn('Teal Mask Ogerpon ex', tower)).toBe(true);
});

it('infers hidden hand cards from later reveals', () => {
  const parsed = parseLog(readFileSync(new URL('../../sample/realLog1.txt', import.meta.url), 'utf8'));
  const snaps = replay(parsed);
  const hidden = inferHiddenHand(parsed, snaps, 'PlayerMe');
  const judge = parsed.events.find(e => e.kind === 'shuffleN' && e.player === 'PlayerMe' && e.cards?.includes("Boss's Orders"))!;
  // Just before Judge, Boss's Orders and Jumbo Ice Cream were the two unnamed cards in hand.
  expect([...hidden[judge.idx]].sort()).toEqual(["Boss's Orders", 'Jumbo Ice Cream']);
  expect(snaps[judge.idx].sides.PlayerMe.handUnknown).toBe(2);
  // After the hand is shuffled away there is nothing left to infer.
  expect(hidden[snaps.length - 1]).toEqual([]);
});

it('tracks Confused from the log and clears it when the Pokemon leaves the Active Spot', () => {
  const parsed = parseLog(readFileSync(new URL('../../sample/realLog1.txt', import.meta.url), 'utf8'));
  const snaps = replay(parsed);
  const conf = parsed.events.find(e => e.kind === 'status')!;
  expect(snaps[conf.idx + 1].sides.PlayerOpp.active?.status).toBe('Confused');
  // Their next Knock Out promotes a fresh Ogerpon, which isn't Confused.
  expect(snaps[snaps.length - 1].sides.PlayerOpp.active?.status).toBeUndefined();
});

it('reads search-a-Trainer cards (Team Rocket\'s Petrel, Team Rocket\'s Transceiver)', async () => {
  const { tutor } = await import('../effects');
  expect(tutor("Team Rocket's Petrel")).toEqual({ find: 'Trainer', named: undefined });
  expect(tutor("Team Rocket's Transceiver")).toEqual({ find: 'Supporter', named: 'Team Rocket' });
  expect(tutor("Boss's Orders")).toBeNull();
  expect(tutor('Cyrano')).toBeNull();
});

it("reads Punk Up's Energy from the deck, onto Marnie's Pokémon only", () => {
  expect(deckAttach("Marnie's Grimmsnarl ex", 'Punk Up')).toMatchObject({ isAttack: false, perHeads: 5, type: 'D', to: 'any', cls: "Marnie's" });
  expect(onEvolveAttach("Marnie's Grimmsnarl ex")?.name).toBe('Punk Up');
});

it("keeps the defender's own Abilities in the damage: Mysterious Rock Inn, Sturdy", () => {
  const F = 'Basic Fighting Energy';
  // Destined Rivals Crustle (sv10_12): no damage from Pokémon ex, but a Pokémon without a Rule Box still hits it.
  withCardIds({ crustle: 'sv10_12' }, () => {
    const inn = mon('Crustle');
    expect(attackDefence(inn, 'Mega Absol ex', undefined)).toMatchObject({ blocked: true });
    expect(bestAttack(k, mon('Mega Absol ex', [D, D, D]), { defender: inn })).toBeNull();
    expect(attackDefence(inn, 'Lucario', undefined).blocked).toBe(false);
    expect(bestAttack(k, mon('Lucario', [F, F, F]), { defender: inn })?.damage).toBeGreaterThan(0);
  });
  // Black Bolt Crustle (Sturdy): from full HP a big hit leaves it at 10 HP; with damage on it, the hit Knocks it Out.
  withCardIds({ crustle: 'zsv10-5_52' }, () => {
    const full = mon('Crustle');
    const hp = maxHp(k, full);
    const atk = bestAttack(k, mon('Mega Absol ex', [D, D, D]), { defender: full })!;
    expect(atk.damage).toBe(hp - 10);
    expect(koOf(k, full, atk)).toBe(0);
    const hurt = { ...mon('Crustle'), damage: 10 };
    const atk2 = bestAttack(k, mon('Mega Absol ex', [D, D, D]), { defender: hurt })!;
    expect(atk2.damage).toBeGreaterThan(hp - 10);
    expect(koOf(k, hurt, atk2)).toBe(1);
  });
});

it('takes Bronze Body style damage cuts off each hit', () => {
  const plain = bestAttack(k, mon('Mega Absol ex', [D, D, D]), { defender: mon('Pikachu') })!.damage;
  const cut = bestAttack(k, mon('Mega Absol ex', [D, D, D]), { defender: mon('Mega Diancie ex') })!.damage;
  expect(attackDefence(mon('Mega Diancie ex'), 'Mega Absol ex', undefined).less).toBe(30);
  expect(cut).toBeLessThan(plain);
});

it('cuts a full-HP-only reduction off the first hit only, and leaves a copied attack as the log showed it', () => {
  const steelix = mon('Steelix'); // High Density Armor: from full HP, 60 less
  expect(attackDefence(steelix, 'Mega Absol ex', undefined)).toMatchObject({ less: 0, lessFirst: 60 });
  expect(attackDefence({ ...steelix, damage: 10 }, 'Mega Absol ex', undefined).lessFirst).toBe(0);
  const once = bestAttack(k, mon('Mega Absol ex', [D, D, D]), { defender: steelix })!.damage;
  const plain = bestAttack(k, mon('Mega Absol ex', [D, D, D]), { defender: { ...steelix, damage: 10 } })!.damage;
  expect(once).toBe(plain - 60);
  expect(bestAttack(k, mon('Mega Absol ex', [D, D, D]), { defender: steelix, twice: true })!.damage).toBe(2 * plain - 60);
  // Seek Inspiration copied onto a Diamond Coat defender: the 120 the log showed already has the 30 off.
  withCardIds({ slowking: 'sv7_58' }, () => {
    const slowking = mon('Slowking', [P, P]);
    expect(bestAttack(k, slowking, { defender: mon('Mega Diancie ex'), copied: { attack: 'Seek Inspiration', damage: 120 } })?.damage).toBe(120);
  });
});
