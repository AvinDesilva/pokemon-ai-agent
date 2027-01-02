import { it, expect } from 'vitest';
import { toCompact, cardKey, legacyKey, buildDb, text } from '../../../scripts/tcgdex-shape.mjs';
import { idToKey, lookup, pokemon, withCardIds, nameKey, hasId, idMatch } from '../cards';
import { analyze } from '../analyze';
import { SAMPLE_LOG } from '../../sample/sampleLog';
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
  expect(legacyKey('me55-12')).toBe('30th-12');
  expect(legacyKey('zsv10pt5-3')).toBe('sv10.5b-3');
  // Release codes that don't follow the pattern: Black Bolt, White Flare and the promo sets.
  expect(idToKey('zsv10-5_3')).toBe('sv10.5b-3');
  expect(idToKey('rsv10-5_3')).toBe('sv10.5w-3');
  expect(idToKey('svbsp_88')).toBe('svp-88');
  expect(idToKey('sv8-5_4')).toBe('sv08.5-4');
  expect(idToKey('me6_11')).toBe('me06-11');
  // Each id finds the named card in the shipped data (mebsp_33 is Mega Lucario ex in a real log), whatever the case.
  expect(hasId('mebsp_33', 'Mega Lucario ex')).toBe(true);
  expect(hasId('zsv10-5_1', 'Snivy')).toBe(true);
  expect(hasId('rsv10-5_1', 'Sewaddle')).toBe(true);
  expect(hasId('svbsp_88', 'Pikachu')).toBe(true);
  expect(hasId('MEBSP_33', 'Mega Lucario ex')).toBe(true);
  // An id whose card has another name is ignored: the name decides (a wrongly mapped set code can't swap in another card).
  expect(hasId('mebsp_33', 'Ultra Ball')).toBe(false);
  expect(lookup('Ultra Ball', { 'ultra ball': 'mebsp_33' })).toMatchObject({ s: 'T', n: 'Ultra Ball' });
  // An unmapped code misses the same way.
  expect(hasId('xx9_12', 'Snivy')).toBe(false);
  expect(legacyKey('sv06.5-64')).toBe('sv06.5-64');
  // The shipped card data resolves a log id to that exact printing.
  expect(lookup('Special Red Card', { 'special red card': 'me4_82' })).toMatchObject({ s: 'T', k: 'Item' });
});

it("resolves names with each game's own set ids, never another log's", () => {
  // Lechonk sv1-154 (Repelling Odor) vs sv9-139 (Ram), the newest printing a bare name gets.
  const odor = { lechonk: 'sv1_154' };
  expect(pokemon('Lechonk', odor)?.at[0].n).toBe('Repelling Odor');
  expect(pokemon('Lechonk')?.at[0].n).toBe('Ram');
  expect(withCardIds(odor, () => pokemon('Lechonk')?.at[0].n)).toBe('Repelling Odor');
  // The scope ends with the call, even when it throws.
  expect(() => withCardIds(odor, () => { throw new Error('x'); })).toThrow();
  expect(pokemon('Lechonk')?.at[0].n).toBe('Ram');

  // Two games print different Lechonks; analysing the second doesn't change what the first resolves.
  const game = (id: string) => SAMPLE_LOG.replace('AshK played Ralts to the Bench.', `AshK played (${id}) Lechonk to the Bench.`);
  const a = analyze(game('sv1_154'), '', false);
  const b = analyze(game('sv9_139'), '', false);
  if ('error' in a || 'error' in b) throw new Error('parse');
  expect(a.parsed.cardIds.lechonk).toBe('sv1_154');
  expect(pokemon('Lechonk', a.k.ids)?.at[0].n).toBe('Repelling Odor');
  expect(pokemon('Lechonk', b.k.ids)?.at[0].n).toBe('Ram');
  // Outside any analysis, nothing is left in scope.
  expect(pokemon('Lechonk')?.at[0].n).toBe('Ram');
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
  expect(report.stages).toEqual(['me06-11 Bug ex: Stage 1 from Bug']);
  // A blank evolution takes its stage from another TCGdex printing of the same name first, in any set (30th's Greninja ex).
  const printed = { ...evo, id: 'sv06-020', localId: '020', stage: 'Stage2', evolveFrom: 'Frog' };
  const r = buildDb([['sv06', [printed]], ['30th', [{ ...evo, id: '30th-021', localId: '021' }]]], {});
  expect(r.db.cards[r.db.ids['30th-21']]).toMatchObject({ st: 2, ef: 'Frog' });
  expect(r.report.filled['30th']).toEqual({ 'ef (from a reprint)': 1, 'st (from a reprint)': 1 });
  // An evolution left with no evolves-from is reported.
  const lone = buildDb([['me06', [{ ...evo, stage: 'Stage1' }]]], {});
  expect(lone.report.missing.me06).toEqual(['me06-11 Bug ex: no evolves-from']);
  // A different card under the same number isn't used to fill.
  const other = buildDb([['me06', [{ ...blank, name: 'Other' }]]], { fallback });
  expect(other.report.missing.me06).toEqual(['me06-90 Other: no Trainer text']);
});

it('matches Nidoran with or without a space before the symbol', () => {
  expect(nameKey('Nidoran ♀')).toBe(nameKey('Nidoran♀'));
  expect(pokemon('Nidoran ♀')?.n).toBe('Nidoran♀');
  expect(pokemon('Nidorina')?.ef).toBe('Nidoran♀');
  // The parser drops the space too, so a log's name equals the card's evolves-from.
  const a = analyze(SAMPLE_LOG.replace('AshK played Ralts to the Bench.', 'AshK played Nidoran ♀ to the Bench.'), '', false);
  if ('error' in a) throw new Error(a.error);
  expect(a.parsed.events.some(e => e.card === 'Nidoran♀')).toBe(true);
  expect(toCompact({ category: 'Pokemon', name: 'Nidorino', evolveFrom: 'Nidoran ♂', stage: 'Stage1', localId: '1' }).ef).toBe('Nidoran♂');
});

it('values and links the older rule-box Pokémon reprinted in 30th Classic Collection by name', () => {
  const p = (name: string, extra = {}) => toCompact({ category: 'Pokemon', name, stage: 'Basic', localId: '1', ...extra });
  expect(p('Mew VMAX', { stage: 'VMAX' })).toMatchObject({ pv: 3, st: 1, ef: 'Mew V' });
  expect(p('Arceus VSTAR')).toMatchObject({ pv: 2, st: 1, ef: 'Arceus V' });
  expect(p('Pikachu & Zekrom GX')).toMatchObject({ pv: 3, st: 0 });
  expect(p('M Gardevoir EX')).toMatchObject({ pv: 2, st: 1, ef: 'Gardevoir EX' });
  expect(p('Greninja BREAK', { stage: 'BREAK' })).toMatchObject({ pv: 1, st: 1, ef: 'Greninja' });
  for (const n of ['Zacian V', 'Buzzwole GX', 'Genesect EX', 'Darkrai & Cresselia LEGEND']) expect(p(n).pv).toBe(2);
  expect(p('Mega Absol ex').pv).toBe(3);
  expect(p('Pikachu').pv).toBe(1);
  // The shipped data has them that way.
  expect(lookup('Mew VMAX', { 'mew vmax': '30th-c_26' })).toBeDefined();
  expect(pokemon('Mew VMAX')).toMatchObject({ pv: 3, ef: 'Mew V' });
  expect(pokemon('Solgaleo GX')).toMatchObject({ st: 2, ef: 'Cosmoem' });
});

it('finds 30th Celebration cards by card number while their set code is unknown', () => {
  // Any code no set answers to: number + name pick the 30th printing (Greninja ex #21 is Stage 2 from Frogadier there).
  expect(idMatch('xx5-5_21', 'Greninja ex')).toEqual({ how: 'number', key: '30th-21' });
  expect(lookup('Greninja ex', { 'greninja ex': 'xx5-5_21' })).toMatchObject({ n: 'Greninja ex', st: 2, ef: 'Frogadier' });
  // Exeggcute #1 is also sv08.5-1 and sv08-1, but a log would print those sets' own codes, so the unknown code means 30th.
  expect(idMatch('xx5-5_1', 'Exeggcute')).toEqual({ how: 'number', key: '30th-1' });
  expect(idMatch('xx5-5c_17', 'Solgaleo GX')).toEqual({ how: 'number', key: '30th-c-17' });
  // A known code never falls back to the number; a number with another name doesn't match.
  expect(idMatch('sv1_21', 'Greninja ex')).toBeNull();
  expect(idMatch('xx5-5_21', 'Pikachu')).toBeNull();
  // 30th's product promos are MEP promos, identical to their 30th printings: mebsp_99 is Greninja ex.
  expect(idMatch('mebsp_99', 'Greninja ex')).toEqual({ how: 'id' });
  expect(lookup('Greninja ex', { 'greninja ex': 'mebsp_99' })).toEqual(lookup('Greninja ex', { 'greninja ex': 'xx5-5_21' }));
});

it('keeps the Tera marks TCGdex lacks when the data is rebuilt, on the Tera card only', () => {
  const ex = (localId: string, damage: number) => ({ category: 'Pokemon', localId, name: 'Charizard ex', hp: 330, stage: 'Stage2', evolveFrom: 'Charmeleon', types: ['Fire'], attacks: [{ name: 'Burn', cost: ['Fire'], damage }] });
  const sets = [['sv03', [ex('1', 180), ex('2', 180), ex('3', 90)]]];
  const first = buildDb(sets).db;
  const old = { ...first, cards: first.cards.map((c: { at: { d: string }[] }) => (c.at[0].d === '180' ? { ...c, tera: true } : c)) };
  const { db, report } = buildDb(sets, { fallback: old });
  const tera = (key: string) => db.cards[db.ids[key]].tera;
  expect([tera('sv03-1'), tera('sv03-2'), tera('sv03-3')]).toEqual([true, true, undefined]);
  expect(report.filled.sv03).toEqual({ tera: 2 });
});
