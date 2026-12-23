// Replay-only decks (src/sim/replayDecks.ts, scripts/replay-decks.ts): reading Limitless lists, picking the list that
// holds the most of what the games showed, the logs-only fallback, and the rules check taking a replay-only deck.
import { afterEach, describe, expect, it } from 'vitest';
import { allKeys, cardByKey } from '../../engine/cards';
import { DECKS } from '../decks';
import { deckFor, keyFor, printingFor } from '../replayCheck';
import { REPLAY_DECKS, byName, coverage, floorByName, limitlessKeys, logsList, medianDate, pickList, replayDeckFor, replayKey, type LimitlessCard } from '../replayDecks';

/** A Mega Venusaur list in the API's shape (set code, number, name), 60 cards. */
const VENUSAUR: LimitlessCard[] = [
  [4, 'TWM', '25', 'Teal Mask Ogerpon ex'], [2, 'MEG', '1', 'Bulbasaur'], [2, 'MEG', '2', 'Ivysaur'], [2, 'MEG', '3', 'Mega Venusaur ex'],
  [1, 'MEG', '12', 'Celebi'], [1, 'PFL', '8', 'Genesect'], [1, 'PRE', '86', 'Regigigas'], [1, 'ASC', '142', 'Fezandipiti ex'],
  [1, 'POR', '62', 'Meowth ex'], [4, 'MEG', '119', "Lillie's Determination"], [2, 'POR', '76', 'Judge'], [2, 'MEG', '114', "Boss's Orders"],
  [1, 'PFL', '87', 'Dawn'], [4, 'TWM', '143', 'Bug Catching Set'], [4, 'MEG', '131', 'Ultra Ball'], [3, 'SSP', '189', 'Tera Orb'],
  [2, 'ASC', '196', 'Night Stretcher'], [1, 'TWM', '162', 'Scoop Up Cyclone'], [1, 'SVI', '171', 'Energy Retrieval'], [1, 'ASC', '181', 'Air Balloon'],
  [3, 'MEG', '117', 'Forest of Vitality'], [16, 'MEE', '9', 'Grass Energy'], [1, 'POR', '86', 'Growing Grass Energy'],
].map(([count, set, number, name]) => ({ count: count as number, set: set as string, number: number as string, name: name as string }));

const names = (keys: string[]) => keys.map(k => cardByKey(k)!.n);

describe('replay-only decks', () => {
  afterEach(() => { for (const k of Object.keys(REPLAY_DECKS)) if (k.startsWith('test-')) delete REPLAY_DECKS[k]; });

  it('reads a Limitless list through the TCG Live set codes', () => {
    const { keys, problems } = limitlessKeys(VENUSAUR);
    expect(problems).toEqual([]);
    expect(keys).toHaveLength(60);
    expect(keys.filter(k => k === 'sv06-25')).toHaveLength(4);
    expect(names(keys)).toContain('Mega Venusaur ex');
  });

  it("reads Limitless's 30C lines as the 30th Celebration set", () => {
    const { keys, problems } = limitlessKeys([{ count: 1, set: '30C', number: '72', name: 'Unown' }, { count: 4, set: '30C', number: '120', name: 'Igglybuff' }]);
    expect(problems).toEqual([]);
    expect(keys).toEqual(['30th-72', '30th-120', '30th-120', '30th-120', '30th-120']);
  });

  it('builds without reading the replay-only decks it is rebuilding: printings from DECKS, then the card data', () => {
    // Not in DECKS: the card data's first printing, whatever the replay-only decks hold.
    const first = allKeys().find(k => cardByKey(k)!.n === 'Igglybuff');
    expect(keyFor('Igglybuff', false)).toBe(first);
    // In DECKS: the DECKS printing.
    expect(keyFor('Dreepy', false)).toBe('sv06-128');
  });

  it('measures coverage as the share of shown copies a list holds', () => {
    const list = byName(limitlessKeys(VENUSAUR).keys);
    // 4 Ogerpon shown, list has 4; 2 Meganium shown, list has none.
    expect(coverage(list, [floorByName({ 'Teal Mask Ogerpon ex': 4, Meganium: 2 })])).toBeCloseTo(4 / 6);
    // A fullbench Basic Energy name matches the list's Grass Energy.
    expect(coverage(list, [floorByName({ 'Basic Grass Energy': 10 })])).toBe(1);
  });

  it('picks the list that holds the most of what the games showed, the better placing on a tie', () => {
    const v = limitlessKeys(VENUSAUR).keys;
    const floors = [floorByName({ 'Mega Venusaur ex': 2, 'Tera Orb': 3 })];
    const cands = [
      { keys: DECKS.dragapult, placing: 1, players: 300, date: '2026-12-20' },
      { keys: v, placing: 8, players: 100, date: '2026-12-20' },
      { keys: v, placing: 3, players: 100, date: '2026-12-19' },
      { keys: v.slice(0, 59), placing: 1, players: 100, date: '2026-12-20' },
    ];
    expect(pickList(cands, floors)).toEqual({ index: 2, coverage: 1 });
  });

  it("takes a deck's median day, so one early game doesn't set which cards are legal", () => {
    expect(medianDate(['2026-12-01', '2026-11-02', '2026-11-20'])).toBe('2026-11-20');
    expect(medianDate(['2026-12-01', '2026-11-20', '2026-11-02', '2026-11-10'])).toBe('2026-11-10');
    expect(medianDate(['2026-11-02'])).toBe('2026-11-02');
  });

  it('builds a 60-card list from the games alone when no tournament list fits', () => {
    const floors: Record<string, number>[] = [
      { 'Teal Mask Ogerpon ex': 4, Meganium: 2, 'Basic Grass Energy': 9, 'Rare Tech': 1 },
      { 'Teal Mask Ogerpon ex': 3, Meganium: 2, 'Basic Grass Energy': 7 },
      { 'Teal Mask Ogerpon ex': 4, Meganium: 1, 'Basic Grass Energy': 8 },
      { 'Teal Mask Ogerpon ex': 4, 'Basic Grass Energy': 6 },
    ];
    const list = logsList(floors, n => printingFor(n));
    expect(list).toHaveLength(60);
    const n = byName(list);
    expect(n.get('teal mask ogerpon ex')).toBe(4);
    expect(n.get('meganium')).toBe(2);
    // Filled to 60 with the Basic Energy shown most.
    expect(n.get('basic grass energy')).toBe(54);
  });

  it('maps a fullbench deck name to its replay-only deck, and the rules check fills from it', () => {
    REPLAY_DECKS['test-venusaur'] = { fullbench: ['Test Venusaur'], list: limitlessKeys(VENUSAUR).keys, source: 'test', coverage: 1, games: 5 };
    expect(replayKey('Ogerpon Meganium Hydrapple')).toBe('ogerpon-meganium-hydrapple');
    expect(replayDeckFor('Test Venusaur')).toBe('test-venusaur');
    expect(replayDeckFor('Dragapult')).toBeNull();
    const { keys } = deckFor('test-venusaur', { 'Teal Mask Ogerpon ex': 2, Meganium: 1 });
    expect(keys).toHaveLength(60);
    // The game's shown Meganium is added; the list fills the rest.
    expect(names(keys)).toContain('Meganium');
    expect(names(keys).filter(n => n === 'Tera Orb')).toHaveLength(3);
    expect(() => deckFor('test-missing', {})).toThrow(/No simulator or replay-only deck/);
  });
});
