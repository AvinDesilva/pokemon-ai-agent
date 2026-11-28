import { it, expect } from 'vitest';
import { toCompact, cardKey, legacyKey, buildDb, text } from '../../../scripts/tcgdex-shape.mjs';
import { idToKey, lookup, rememberId } from '../cards';
import raw from './fixtures/tcgdex-cards.json';

const card = (id: string) => {
  const c = raw.cards.find(x => x.id === id);
  if (!c) throw new Error(`no fixture ${id}`);
  return toCompact(c);
};

it('converts Pokémon: types, stage, prizes from the name, weakness, resistance, abilities and attacks', () => {
  expect(card('sv06-025')).toMatchObject({
    n: 'Teal Mask Ogerpon ex', s: 'P', hp: 210, ty: 'G', st: 0, pv: 2, w: 'R', rc: 1,
    ab: [{ n: 'Teal Dance', t: expect.stringContaining('attach a Basic Grass Energy card') }],
    at: [{ n: 'Myriad Leaf Shower', c: 'GGG', d: '30+' }],
  });
  expect(card('me02.5-172')).toMatchObject({ n: 'Mega Audino ex', pv: 3 });
  expect(card('me05-115')).toMatchObject({ n: 'Mega Chandelure ex', st: 2, ef: 'Lampent', pv: 3 });
  expect(card('sv06-065').r).toEqual(['F', -30]);
  // A free attack costs nothing (the old pokemon-tcg-data build turned "Free" into a Colorless Energy).
  expect(card('sv08.5-004').at[0]).toMatchObject({ n: 'Itchy Pollen', c: '', d: '10' });
});

it('works around TCGdex data errors', () => {
  // sv02-064 Raichu: TCGdex says suffix "ex" and evolves from "Pikachu ex"; it is a 1-Prize Raichu from Pikachu.
  expect(card('sv02-064')).toMatchObject({ n: 'Raichu', st: 1, ef: 'Pikachu', pv: 1 });
  // Ignition Energy is typed "Normal" in TCGdex, but it's a Special Energy.
  expect(card('me02-124')).toMatchObject({ n: 'Ignition Energy', s: 'E', k: 'Special' });
  // HTML in text is dropped.
  expect(card('me06-023').at[0].t).toBe('This attack does 30 damage for each Basic Fire Energy card in your discard pile. Then, shuffle those cards into your deck.');
});

it('converts Trainers and Energy the way the engine and the logs name them', () => {
  expect(card('mee-007')).toEqual({ n: 'Basic Darkness Energy', s: 'E', k: 'Basic' });
  expect(card('sv10-180')).toMatchObject({ s: 'T', k: 'Stadium', t: "Colorless Pokémon in play (both yours and your opponent's) have no Abilities." });
  expect(card('sv05-157')).toMatchObject({ k: 'Item', ace: true });
  expect(card('me04-082').t).not.toMatch(/\n/);
  expect(text('Attach a Basic {D} Energy.\n\nThen <em>shuffle</em>.')).toBe('Attach a Basic Darkness Energy. Then shuffle.');
});

it('files cards under keys the log ids map to', () => {
  expect(cardKey('sv06', '025')).toBe('sv06-25');
  expect(cardKey('me02.5', '172')).toBe('me02.5-172');
  expect(idToKey('sv6_25')).toBe('sv06-25');
  expect(idToKey('me2-5_172')).toBe('me02.5-172');
  expect(idToKey('mee_7')).toBe('mee-7');
  expect(idToKey('sv10_180')).toBe('sv10-180');
  expect(idToKey('svp_88')).toBe('svp-88');
  expect(legacyKey('sv6pt5-64')).toBe('sv06.5-64');
  expect(legacyKey('sv06.5-64')).toBe('sv06.5-64');
  // The shipped card data resolves a log id to that exact printing.
  rememberId('me4_82', 'Special Red Card');
  expect(lookup('Special Red Card')).toMatchObject({ s: 'T', k: 'Item' });
});

it('fills what TCGdex left blank from the previous build, applies fixes, and reports both', () => {
  const blank = { id: 'me06-090', localId: '090', name: 'Lantern', category: 'Trainer', trainerType: 'Item', effect: null };
  const evo = { id: 'me06-011', localId: '011', name: 'Bug ex', category: 'Pokemon', hp: 300, types: ['Grass'], stage: 'Basic', attacks: [{ cost: ['Grass'], name: 'Hit', damage: '10' }] };
  const fallback = {
    cards: [{ n: 'Lantern', s: 'T', k: 'Item', t: 'Draw a card.' }, { n: 'Bug ex', s: 'P', hp: 300, ty: 'G', st: 1, ef: 'Bug', pv: 2, rc: 1, at: [] }],
    ids: { 'me6-90': 0, 'me6-11': 1 },
  };
  const fixes = { 'me06-11': { why: 'test', set: { rc: 3 } } };
  const { db, report } = buildDb([['me06', [blank, evo]]], { fixes, fallback });
  const get = (k: string) => db.cards[db.ids[k]];
  expect(get('me06-90').t).toBe('Draw a card.');
  // TCGdex's own values win; only blanks are filled.
  expect(get('me06-11')).toMatchObject({ st: 1, ef: 'Bug', rc: 3, at: [{ n: 'Hit', c: 'G', d: '10' }] });
  expect(report.filled.me06).toEqual({ t: 1, ef: 1, st: 1 });
  expect(report.fixed).toEqual(['me06-11']);
  // A different card under the same number isn't used to fill.
  const other = buildDb([['me06', [{ ...blank, name: 'Other' }]]], { fallback });
  expect(other.report.missing.me06).toEqual(['me06-90 Other: no Trainer text']);
});
