import { it, expect } from 'vitest';
import { cleanDeck, groupDeck, groupName } from '../archetypes';
import { buildProfile, OTHER_DECKS } from '../../profile';
import type { GameRecord } from '../../library';

it('strips TCG Live card ids from saved deck names', () => {
  expect(cleanDeck('(me2-5_60_ph2) Eelektrik / Mega Manectric ex')).toBe('Eelektrik / Mega Manectric ex');
  expect(cleanDeck('Mega Abomasnow ex / (me4_24_ph) Avalugg')).toBe('Avalugg / Mega Abomasnow ex');
  expect(groupDeck('(me2-5_60_ph2) Eelektrik / Mega Manectric ex').name).toBe('Mega Manectric ex');
});

it('puts decks on the archetype list in their archetype, support Pokemon or not', () => {
  const name = (d: string) => groupDeck(d).name;
  expect(name('Mega Venusaur ex / Teal Mask Ogerpon ex')).toBe('Grass Ogerpon');
  expect(name('Genesect / Teal Mask Ogerpon ex')).toBe('Grass Ogerpon');
  expect(name('Meganium / Teal Mask Ogerpon ex')).toBe('Grass Ogerpon');
  expect(name('Teal Mask Ogerpon ex / Teal Mask Ogerpon ex')).toBe('Grass Ogerpon');
  expect(name('Mega Venusaur ex / Ivysaur')).toBe('Mega Venusaur ex');
  expect(name('Hydrapple ex / Teal Mask Ogerpon ex')).toBe('Hydrapple ex');
  // Metal or another type alongside: not the Grass deck.
  expect(name('Mega Excadrill ex / Teal Mask Ogerpon ex')).toBe('Mega Excadrill ex');
  expect(name('Hariyama / Mega Lucario ex')).toBe('Mega Lucario ex');
  expect(name('Mega Lucario ex / Solrock')).toBe('Mega Lucario ex');
  expect(name('Mega Lucario ex / Riolu')).toBe('Mega Lucario ex');
  expect(name('Mega Rayquaza ex / Talonflame ex')).toBe('Mega Rayquaza ex');
  expect(name('Mega Rayquaza ex / Meowth ex')).toBe('Mega Rayquaza ex');
  expect(name('Dusknoir / Talonflame ex')).toBe('Talonflame Dusknoir');
  expect(name("Ethan's Quilava / Ethan's Typhlosion")).toBe("Ethan's Typhlosion");
  expect(name("N's Zoroark ex / Pecharunt ex")).toBe("N's Zoroark ex");
  expect(groupDeck('Dusknoir / Talonflame ex').listed).toBe(true);
});

it('groups a deck off the list by its main Pokemon and evolution line', () => {
  const key = (d: string) => groupDeck(d).key;
  expect(key('Meganium / Munkidori')).toBe(key('Bayleef / Munkidori'));
  expect(key('Meganium / Munkidori')).toBe(key('Mega Meganium ex / Fezandipiti ex'));
  expect(groupName(['Meganium', 'Bayleef', 'Mega Meganium ex'])).toBe('Meganium');
  expect(groupDeck('Mega Darkrai ex / Talonflame ex').name).toBe('Mega Darkrai ex');
  expect(groupDeck('Mega Kangaskhan ex / Talonflame ex').key).toBe(groupDeck('Annihilape / Mega Kangaskhan ex').key);
  expect(groupDeck('Latias ex / Yveltal').name).toBe('Yveltal');
  expect(groupDeck('Meowth ex / Munkidori').name).toBe('Meowth ex');
  expect(groupDeck('').name).toBe('Unknown deck');
});

let n = 0;
const game = (userDeck: string, oppDeck: string, won: boolean): GameRecord => {
  n++;
  return {
    id: `a${n}`, log: '', deck: '', swap: false, source: 'manual', addedAt: `2026-12-01T00:00:${String(n).padStart(2, '0')}Z`,
    user: 'Me', opponent: 'Opp', userDeck, oppDeck, turns: 5, playedOn: '2026-12-01', winner: won ? 'Me' : 'Opp',
  };
};

it('shortens the profile tables: variants share a row and stray decks go to "Other decks"', () => {
  const gs = [
    game('Meganium / Teal Mask Ogerpon ex', 'Hariyama / Mega Lucario ex', true),
    game('Bayleef / Teal Mask Ogerpon ex', 'Mega Lucario ex / Solrock', true),
    game('Mega Meganium ex / Teal Mask Ogerpon ex', 'Mega Rayquaza ex / Talonflame ex', false),
    game('Mega Venusaur ex / Teal Mask Ogerpon ex', 'Mega Rayquaza ex / Meowth ex', false),
    game('Mega Venusaur ex / Teal Mask Ogerpon ex', '(me2-5_60_ph2) Eelektrik / Mega Manectric ex', true),
    game('Mega Venusaur ex / Teal Mask Ogerpon ex', '(me4_24_ph) Avalugg / Mega Abomasnow ex', true),
    game('Mega Venusaur ex / Teal Mask Ogerpon ex', 'Gardevoir ex / Munkidori', true),
    game('Mega Venusaur ex / Teal Mask Ogerpon ex', 'Metagross / Minccino', false),
    game('Mega Venusaur ex / Teal Mask Ogerpon ex', 'Tornadus', true),
    game('Mega Venusaur ex / Teal Mask Ogerpon ex', 'Flareon ex / Talonflame ex', false),
    game('Mega Venusaur ex / Teal Mask Ogerpon ex', 'Mega Charizard Y ex / Talonflame ex', false),
    game('Mega Venusaur ex / Teal Mask Ogerpon ex', 'Latias ex / Yveltal', true),
  ];
  const p = buildProfile(gs, new Map(), 0);
  expect(p.decks.map(d => [d.deck, d.games])).toEqual([['Grass Ogerpon', 12]]);
  expect(p.decks[0].variants.map(v => v.deck)).toEqual([
    'Mega Venusaur ex / Teal Mask Ogerpon ex', 'Bayleef / Teal Mask Ogerpon ex', 'Mega Meganium ex / Teal Mask Ogerpon ex',
    'Meganium / Teal Mask Ogerpon ex',
  ]);
  expect(p.matchups.slice(0, 2).map(d => [d.deck, d.games])).toEqual([['Mega Lucario ex', 2], ['Mega Rayquaza ex', 2]]);
  const other = p.matchups[p.matchups.length - 1];
  expect(other.deck).toBe(OTHER_DECKS);
  expect(p.matchups.length).toBe(3);
  expect(other.variants.some(v => v.deck === 'Eelektrik / Mega Manectric ex')).toBe(true);
  expect(JSON.stringify(p)).not.toMatch(/_ph/);
});
