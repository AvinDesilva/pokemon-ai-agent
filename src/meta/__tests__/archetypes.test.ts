import { it, expect } from 'vitest';
import { cleanDeck, groupDeck, groupMyDeck, groupName, savedDeckFor } from '../archetypes';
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

const venusaur = {
  name: 'Venusaur Meganium', updatedAt: '2026-12-10T00:00:00Z',
  list: 'Pokémon: 14\n3 Bulbasaur MEG 1\n3 Ivysaur MEG 2\n2 Mega Venusaur ex MEG 3\n2 Chikorita MEG 10\n1 Bayleef MEG 11\n1 Meganium MEG 12\n4 Teal Mask Ogerpon ex TWM 25\n1 Genesect BLK 3\nTrainer: 30\n4 Ultra Ball MEG 131\nEnergy: 12\n12 Basic {G} Energy',
};
const absol = {
  name: 'Absol', updatedAt: '2026-12-01T00:00:00Z',
  list: 'Pokémon: 8\n3 Mega Absol ex MEG 86\n2 Mega Audino ex MEG 7\n2 Meowth ex POR 55\nTrainer: 40\n4 Ultra Ball MEG 131\nEnergy: 12\n12 Basic {D} Energy',
};

it('groups your own games under the saved deck that holds their key Pokemon', () => {
  const saved = [venusaur, absol];
  expect(savedDeckFor('Meganium / Teal Mask Ogerpon ex', '', saved)?.name).toBe('Venusaur Meganium');
  expect(savedDeckFor('Genesect / Teal Mask Ogerpon ex', '', saved)?.name).toBe('Venusaur Meganium');
  expect(savedDeckFor('Mega Absol ex / Meowth ex', '', saved)?.name).toBe('Absol');
  // A Pokemon the list doesn't hold: not that deck.
  expect(savedDeckFor('Mega Lucario ex / Riolu', '', saved)).toBeUndefined();
  // Reviewed with a list: that list's deck, whatever the game showed.
  expect(savedDeckFor('Unknown deck', absol.list + '\n', saved)?.name).toBe('Absol');
  expect(groupMyDeck('Mega Lucario ex / Riolu', '', saved).name).toBe('Mega Lucario ex');

  const gs = [
    game('Meganium / Teal Mask Ogerpon ex', 'Tornadus', true),
    game('Mega Venusaur ex / Teal Mask Ogerpon ex', 'Tornadus', false),
    game('Mega Absol ex / Mega Audino ex', 'Tornadus', true),
    game('Mega Lucario ex / Riolu', 'Tornadus', true),
  ];
  const p = buildProfile(gs, new Map(), 0, saved);
  expect(p.decks.map(d => [d.deck, d.games, !!d.saved])).toEqual([['Venusaur Meganium', 2, true], ['Absol', 1, true], ['Mega Lucario ex', 1, false]]);
});

it("doesn't put a game reviewed with another list under a saved deck", () => {
  const saved = [venusaur, absol];
  // The same staples as the Absol list but other Pokemon: a deck the player didn't save.
  const bolt = 'Pokémon: 8\n4 Raging Bolt ex TEF 123\n4 Teal Mask Ogerpon ex TWM 25\nTrainer: 40\n4 Ultra Ball MEG 131\nEnergy: 12\n12 Basic {D} Energy';
  expect(savedDeckFor('Raging Bolt ex / Teal Mask Ogerpon ex', bolt, saved)).toBeUndefined();
  // A list with other Pokemon, though the game showed two the saved Absol list holds.
  const otherAbsol = 'Pokémon: 8\n3 Mega Absol ex MEG 86\n2 Meowth ex POR 55\n2 Pecharunt ex SFA 39\n2 Munkidori TWM 95\n2 Fezandipiti ex SFA 38\nEnergy: 12\n12 Basic {D} Energy';
  expect(savedDeckFor('Mega Absol ex / Meowth ex', otherAbsol, saved)).toBeUndefined();
  // An edit that swaps one Pokemon is still the saved deck.
  const edited = absol.list.replace('2 Meowth ex POR 55', '2 Fezandipiti ex SFA 38');
  expect(savedDeckFor('Mega Absol ex / Mega Audino ex', edited, saved)?.name).toBe('Absol');
  // Curly apostrophes match straight ones.
  const ethan = { name: 'Ethan', updatedAt: '2026-12-11T00:00:00Z', list: "Pokémon: 4\n2 Ethan's Quilava DRI 33\n2 Ethan's Typhlosion DRI 34" };
  expect(savedDeckFor('Ethan’s Quilava / Ethan’s Typhlosion', '', [ethan])?.name).toBe('Ethan');
});

it('keeps rows apart that share a name', () => {
  const dragapult = { name: 'Dragapult ex', updatedAt: '2026-12-11T00:00:00Z', list: 'Pokémon: 4\n4 Dreepy TWM 128\n2 Dragapult ex TWM 130' };
  const loud = { name: 'ABSOL', updatedAt: '2026-11-01T00:00:00Z', list: absol.list.replace('2 Meowth ex POR 55', '2 Pecharunt ex SFA 39') };
  const gs = [
    game('Dragapult ex / Dreepy', 'Tornadus', true),
    game('Dragapult ex / Pidgeot ex', 'Tornadus', true), // Pidgeot ex isn't in the saved list: the archetype row
    game('Unknown deck', 'Tornadus', true),
  ];
  gs[2].deck = loud.list;
  const p = buildProfile(gs, new Map(), 0, [dragapult, absol, loud]);
  expect(p.decks.map(d => [d.deck, !!d.saved])).toEqual([['ABSOL', true], ['Dragapult ex', false], ['Dragapult ex', true]]);
  expect(new Set(p.decks.map(d => d.key)).size).toBe(3);
});
