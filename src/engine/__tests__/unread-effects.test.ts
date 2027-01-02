// The review's "not fully counted" note: effects in play that the engine doesn't read. Each is either counted by the engine or
// named in the note, and the note stays away when the effect couldn't have mattered.
import { describe, it, expect } from 'vitest';
import { unreadEffects } from '../unread';
import { readsPassive } from '../effects';
import { pinPrinting, pokemon, withCardIds } from '../cards';
import { bestAttack } from '../knowledge';
import { unreadNote } from '../policy';
import type { Mon, Side } from '../game';
import { D, F, G, P, k, mon, side, snap } from './board';

const WATCHTOWER = { name: "Team Rocket's Watchtower", owner: 'opp' };
const names = (mine: Side, theirs: Side, opts: { plan?: string; lost?: boolean; stadium?: typeof WATCHTOWER } = {}) =>
  unreadEffects([snap(mine, theirs, { stadium: opts.stadium })], 'me', 'opp', k, opts.plan, opts.lost)
    .map(u => `${u.theirs ? 'opp' : 'me'} ${u.effect}${u.part === 'ability' ? '' : ` ${u.part}`}`);
const me = (active: Mon, ...bench: Mon[]) => side('me', active, bench);
const opp = (active: Mon, ...bench: Mon[]) => side('opp', active, bench);
const budew = () => mon('Budew');
const text = (name: string) => pokemon(name)!.ab![0].t;

describe('always-on Abilities', () => {
  it('leaves out the ones the engine counts', () => {
    for (const n of ['Latias ex', "Lillie's Clefairy ex", 'Meganium', 'Steelix', 'Crustle']) expect(readsPassive(text(n)), n).toBe(true);
    for (const n of ["Cynthia's Roserade", 'Mega Chandelure ex', "Steven's Carbink"]) expect(readsPassive(text(n)), n).toBe(false);
  });

  // Lines that play Switch are still tried under it; only the ones that fill the Bench from the deck stop.
  it('names an Item lock, for either side', () => {
    expect(names(me(budew()), opp(mon('Jellicent ex')))).toEqual(['opp Oceanic Curse']);
    expect(names(me(mon('Tyranitar')), opp(budew()))).toEqual(['me Daunting Gaze']);
  });

  it('leaves out Abilities the player uses', () => {
    expect(names(me(mon('Munkidori', [D])), opp(mon('Teal Mask Ogerpon ex')))).toEqual([]);
  });

  it("names a boost for a class of Pokémon only when one of them fights", () => {
    const roserade = mon("Cynthia's Roserade");
    expect(names(me(mon("Cynthia's Garchomp ex", [F]), roserade), opp(budew()))).toEqual(['me Cheer On to Glory']);
    expect(names(me(budew(), roserade), opp(budew()))).toEqual([]);
    // On the Bench, but the engine's line attacks with it.
    expect(names(me(budew(), roserade, mon("Cynthia's Garchomp ex", [F])), opp(budew()), { plan: "Retreat Budew for Cynthia's Garchomp ex" })).toEqual(['me Cheer On to Glory']);
  });

  // The Shaymin with Flower Curtain (Destined Rivals).
  it("names a Bench shield only against attacks that hit the Bench", () => withCardIds({ shaymin: pinPrinting('Shaymin', ['Flower Curtain'])! }, () => {
    expect(names(me(budew()), opp(budew(), mon('Shaymin')))).toEqual([]);
    expect(names(me(mon('Fezandipiti ex', [D, D, D])), opp(budew(), mon('Shaymin')))).toEqual(['opp Flower Curtain']);
  }));

  it("names a Pokémon's own limit only while it isn't met", () => {
    const mewtwo = () => mon("Team Rocket's Mewtwo ex", [P, P]);
    const rockets = ["Team Rocket's Articuno", "Team Rocket's Spidops", "Team Rocket's Spidops"].map(n => mon(n));
    expect(names(me(mewtwo()), opp(budew()))).toEqual(['me Power Saver']);
    expect(names(me(mewtwo(), ...rockets), opp(budew()))).toEqual([]);
    // On the Bench: when it has Energy towards an attack, so the score counts it as an attacker to come.
    expect(names(me(budew(), mewtwo()), opp(budew()))).toEqual(['me Power Saver']);
    expect(names(me(budew(), mon("Team Rocket's Mewtwo ex")), opp(budew()))).toEqual([]);
  });

  it('names an Ability that switches others off', () => {
    expect(names(me(budew()), opp(mon('Iron Thorns ex')))).toEqual(['opp Initialization']);
    expect(names(me(budew()), opp(budew(), mon('Iron Thorns ex')))).toEqual([]);
  });

  it("isn't there when a Stadium switches the Ability off", () => {
    const board = [me(mon("Hop's Snorlax", [D])), opp(budew())] as const;
    expect(names(...board)).toEqual(['me Extra Helpings']);
    expect(names(...board, { stadium: WATCHTOWER })).toEqual([]);
  });
});

describe("damage the engine can't work out", () => {
  it('names a count the engine leaves at the base damage', () => {
    const reuniclus = mon('Reuniclus', [P, P, P]);
    expect(names(me(reuniclus), opp(budew()))).toEqual(['me Evo-Lariat extra']);
    expect(bestAttack(k, reuniclus, { defender: budew(), myBench: 0, oppBench: 0 })!.damage).toBe(40);
    // Too far from its Energy cost to be used this turn.
    expect(names(me(mon('Mega Chandelure ex', [P])), opp(budew()))).toContain('me Phantom Maze extra');
    expect(names(me(mon('Mega Chandelure ex')), opp(budew()))).not.toContain('me Phantom Maze extra');
  });

  it('names it for a Benched attacker too, which replies and next turns count', () => {
    const board = [me(budew()), opp(budew(), mon('Reuniclus', [P]))] as const;
    expect(names(...board)).toEqual(['opp Evo-Lariat extra']);
    expect(names(me(budew(), mon('Reuniclus', [P])), opp(budew()))).toEqual(['me Evo-Lariat extra']);
    expect(names(me(budew()), opp(budew(), mon('Reuniclus')))).toEqual([]);
  });

  it('leaves out a count it reads, and a plain coin flip', () => {
    expect(names(me(mon("Lillie's Clefairy ex", [P, P])), opp(budew()))).toEqual([]);
    expect(names(me(mon('Teal Mask Ogerpon ex', [G, G, G])), opp(budew()))).toEqual([]);
    expect(names(me(mon('Comfey', [P, P])), opp(budew()))).toEqual([]);
  });

  it("leaves out a bonus for a Knock Out that didn't happen", () => {
    const board = [me(mon("Hop's Trevenant", [P, P, P])), opp(budew())] as const;
    expect(names(...board, { lost: false })).toEqual([]);
    expect(names(...board, { lost: true })).toEqual(['me Horrifying Revenge extra']);
  });
});

it('the note names each effect and whose it is, and never reads as a reason for Unrated', () => {
  const note = unreadNote(unreadEffects([snap(me(mon('Reuniclus', [P, P, P])), opp(mon("Hop's Snorlax")))], 'me', 'opp', k));
  expect(note).toBe("Not fully counted in this rating: your Reuniclus (Evo-Lariat's extra damage) and your opponent's Hop's Snorlax (Extra Helpings). Weigh them yourself.");
  expect(note).not.toMatch(/simulate|database/);
});
