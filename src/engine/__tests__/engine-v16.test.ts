// Engine 16: effects that no longer leave a turn Unrated (see the version note in policy.ts).
import { it, expect } from 'vitest';
import { bestAttack, type Knowledge } from '../knowledge';
import { handOnly, energyAccel, accelTargets, counterPlace, boardAttack, effectAttack, moveEnergy, deckAttach, megaFullHeal, devolveItem, copiesAttack, type Mon } from '../effects';
import { pokemon, trainer, pinPrinting, withCardIds } from '../cards';
import { parseLog } from '../parser';

const k: Knowledge = { mons: {} };
let uid = 1;
const mon = (name: string, energy: string[] = [], damage = 0): Mon => ({ uid: uid++, name, line: [name], energy, tools: [], damage, enteredTurn: 0 });
// The printing that has the move (Metang with Metal Maker, not the newest Metang).
const printing = (card: string, move: string) => { const pin = pinPrinting(card, [move]); return withCardIds(pin ? { [card.toLowerCase()]: pin } : {}, () => pokemon(card)!); };
const ab = (card: string, name: string) => printing(card, name).ab!.find(a => a.n === name)!.t;
const at = (card: string, name: string) => printing(card, name).at.find(a => a.n === name)!.t;

it('treats draw and search effects as only moving cards, and board effects as not', () => {
  expect(handOnly(ab('Mega Kangaskhan ex', 'Run Errand'))).toBe(true);
  expect(handOnly(ab('Fezandipiti ex', 'Flip the Script'))).toBe(true); // "if any were Knocked Out" is a condition
  expect(handOnly(ab('Drakloak', 'Recon Directive'))).toBe(true);
  expect(handOnly(ab("N's Zoroark ex", 'Trade'))).toBe(true);
  expect(handOnly(ab('Dudunsparce', 'Run Away Draw'))).toBe(true);
  expect(handOnly(at('Drilbur', 'Call for Family'))).toBe(true);
  expect(handOnly(ab('Toxtricity', 'Sinister Surge'))).toBe(false);
  expect(handOnly(ab('Dusknoir', 'Cursed Blast'))).toBe(false);
  expect(handOnly(trainer('Wondrous Patch')!.t)).toBe(false);
});

it('reads Energy acceleration in its common wordings', () => {
  expect(energyAccel(trainer('Wondrous Patch')!.t)).toMatchObject({ from: 'discard', type: 'P', count: 1, to: 'one', bench: true, cls: 'Psychic' });
  expect(energyAccel(ab("Ethan's Ho-Oh ex", 'Golden Flame'))).toMatchObject({ from: 'hand', type: 'R', count: 2, to: 'one', bench: true, cls: "Ethan's" });
  expect(energyAccel(ab('Toxtricity', 'Sinister Surge'))).toMatchObject({ from: 'deck', type: 'D', bench: true, cls: 'Darkness', counters: 2 });
  expect(energyAccel(ab('Metang', 'Metal Maker'))).toMatchObject({ from: 'deck', type: 'M', count: 1, to: 'spread' });
  expect(energyAccel(trainer('Electric Generator')!.t)).toMatchObject({ from: 'deck', type: 'L', to: 'spread', bench: true, cls: 'Lightning' });
  expect(energyAccel(trainer("Janine's Secret Art")!.t)).toMatchObject({ from: 'deck', type: 'D', to: 'each', most: 2, poisonsActive: true });
  expect(energyAccel(trainer("Misty's Vitality")!.t)).toMatchObject({ from: 'deck', type: 'W', count: 4, endsTurn: true });
  expect(energyAccel(ab("Iono's Bellibolt ex", 'Electric Streamer'))).toMatchObject({ from: 'hand', type: 'L', times: 3, cls: "Iono's" });
  expect(energyAccel(ab("Team Rocket's Spidops", 'Charging Up'))).toMatchObject({ from: 'discard', type: undefined, to: 'self' });
  // Wally's Compassion heals; it isn't acceleration.
  expect(energyAccel(trainer("Wally's Compassion")!.t)).toBeNull();
  const patch = energyAccel(trainer('Wondrous Patch')!.t)!;
  expect(accelTargets(patch, mon('Mega Kangaskhan ex'), true)).toBe(false); // Colorless
  expect(accelTargets(patch, mon('Mew ex'), false)).toBe(false); // Active
  expect(accelTargets(patch, mon('Mew ex'), true)).toBe(true);
});

it('places damage counters, Knocks Out by effect and changes their board', () => {
  expect(counterPlace('Dusknoir')).toMatchObject({ count: 13, selfKO: true });
  expect(counterPlace('Mega Greninja ex')).toMatchObject({ count: 6, selfKO: false, discard: 'W', activeOnly: true });
  expect(effectAttack(at('Mega Darkrai ex', 'Abyss Eye'))).toEqual({ kind: 'conditionKO' });
  expect(boardAttack(at('Elgyem', 'Slight Shift'))).toEqual({ kind: 'moveOppEnergy' });
  expect(boardAttack(at('Sinistcha', 'Matcha Spin'))).toEqual({ kind: 'spread', counters: 4, conditional: true });
  expect(moveEnergy("N's Plan")).toMatchObject({ count: 2, benchToActive: true });
  expect(deckAttach('Mega Gardevoir ex', 'Overflowing Wishes')).toMatchObject({ isAttack: true, type: 'P', to: 'eachBench' });
  expect(megaFullHeal("Wally's Compassion")).toBe(true);
  expect(devolveItem('Strange Timepiece')).toBe(true);
  expect(copiesAttack(at('Slowking', 'Seek Inspiration'))).toBe(true);
});

it('Powerful Hand does 2 damage counters per card in hand, with no Weakness; Abyss Eye Knocks Out a Pokemon with a Special Condition', () => {
  const zam = mon('Alakazam', ['Basic Psychic Energy']);
  const def = mon('Mega Lucario ex');
  expect(bestAttack(k, zam, { defender: def, myHand: 6 })).toMatchObject({ name: 'Powerful Hand', damage: 120, counters: true });
  expect(bestAttack(k, zam, { defender: def })).toBeNull(); // hand size unknown
  const dark = mon('Mega Darkrai ex', ['Basic Darkness Energy', 'Basic Darkness Energy', 'Basic Darkness Energy']);
  const atkName = (d: Mon) => bestAttack(k, dark, { defender: d })?.ko;
  expect(atkName({ ...def, status: 'Poisoned' })).toBe('effect');
});

it('picks the printing whose moves the log used, when the log prints no set ids', () => {
  const pin = pinPrinting('Metang', ['Metal Maker']);
  expect(pin).toMatch(/^=/);
  expect(withCardIds({ metang: pin! }, () => pokemon('Metang')!.ab?.[0].n)).toBe('Metal Maker');
  expect(pinPrinting('Mega Kangaskhan ex', ['Run Errand'])).toBeUndefined(); // the first printing already fits
});

it("reads fullbench's unnamed Ability line as the Pokemon's Ability", () => {
  const log = [
    "Player's Turn", 'Player drew a card.', 'Player played Dudunsparce.', '- Player drew 3 cards.', '',
    "Opponent's Turn", 'Opponent drew a card.', 'Opponent played a card.', '- Player discarded Meowth ex.',
  ].join('\n');
  const p = parseLog(log);
  expect(p.reader).toBe('fullbench');
  const e = p.events.find(x => x.card === 'Dudunsparce')!;
  expect(e).toMatchObject({ kind: 'ability', attack: 'Run Away Draw' });
  expect(p.events.find(x => /played a card/.test(x.raw))!.kind).toBe('info');
});
