import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { bestAttack, type Knowledge } from '../knowledge';
import {
  boostedTypes, deckAttach, moveEnergy, freeRetreat, abilitiesOn,
  counterMove, exactCounterKO, abilitySwitch, healItem, handDisruption, attackDiscardsFromHand,
} from '../effects';
import { pokemon } from '../cards';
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
