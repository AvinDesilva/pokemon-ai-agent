// Engine 13 (docs/engine-evaluation-roadmap.md, Phase C): the opponent's card counts by deck type, the Energy each of
// their attackers actually lacks, the hand the log showed them taking, and the discard choice of Claw of Darkness.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { __test } from '../policy';
import {
  DECKS, deckTypeOf, oppCards, gustChance, gustsLeft, energyChance, energyKinds, refreshHand, discardFromHand, pAny, pAtLeast, wantedEnergy,
} from '../decks';
import { parseLog } from '../parser';
import { replay, revealsFound } from '../game';
import { analyze } from '../analyze';
import { withCardIds } from '../cards';
import type { Knowledge } from '../knowledge';
import type { Mon, Side } from '../game';

// These tests review real games: up to ~9 s each on a fast machine and ~21 s on the Amplify
// build box (measured 2026-11-30), past Vitest's 5 s default. A test that needs longer still
// says so itself.
vi.setConfig({ testTimeout: 30_000 });

const k: Knowledge = { mons: {} };
let uid = 1;
const R = 'Basic Fire Energy';
const P = 'Basic Psychic Energy';
const D = 'Basic Darkness Energy';
const BOSS = "Boss's Orders";
const mon = (name: string, energy: string[] = [], damage = 0): Mon => ({ uid: uid++, name, line: [name], energy, tools: [], damage, enteredTurn: 0 });
const side = (name: string, active: Mon | null, bench: Mon[] = [], extra: Partial<Side> = {}): Side => ({
  name, active, bench, prizesLeft: 6, handKnown: [], handUnknown: 5, deck: 30, discard: [], seen: {}, prizeCardsSeen: [],
  supporterPlayed: false, energyAttached: false, ...extra,
});
const dragapult = DECKS.find(d => d.key === 'dragapult')!;

describe('deck type, from the Pokemon shown before the turn', () => {
  it('is unknown until a signature Pokemon shows, then names the deck', () => {
    expect(deckTypeOf({})).toBeNull();
    expect(deckTypeOf({ 'Teal Mask Ogerpon ex': 1 })).toBeNull(); // in several decks
    expect(deckTypeOf({ Applin: 1, 'Teal Mask Ogerpon ex': 2 })?.key).toBe('hydrapple');
    expect(deckTypeOf({ Dreepy: 2 })?.key).toBe('dragapult');
  });

  it('names nothing from one shared tech, which would zero out cards the real deck plays', () => {
    expect(deckTypeOf({ "Lillie's Clefairy ex": 1 })).toBeNull();
    expect(deckTypeOf({ Applin: 1 })).toBeNull();
    expect(deckTypeOf({ 'Latias ex': 1, 'Gardevoir ex': 1, Ralts: 2 })).toBeNull();
    // Two common staples name nothing either: a Mega Lucario ex deck may bench both.
    expect(deckTypeOf({ "Lillie's Clefairy ex": 1, 'Latias ex': 1, 'Teal Mask Ogerpon ex': 1, Riolu: 1 })).toBeNull();
    // A combo specific to one deck does.
    expect(deckTypeOf({ Applin: 1, 'Teal Mask Ogerpon ex': 1 })?.key).toBe('hydrapple');
  });

  it('takes the deck with a main Pokemon shown, then the most shown, and the earlier one on a tie', () => {
    expect(deckTypeOf({ 'Mega Kangaskhan ex': 1 })?.key).toBe('basics');
    expect(deckTypeOf({ 'Mega Kangaskhan ex': 1, Dwebble: 1 })?.key).toBe('crustle');
  });
});

describe('cards left: the starting count less the copies visible now', () => {
  it('has no gust left once their deck type plays none they have not shown (zero means zero)', () => {
    const opp = side('opp', mon('Dragapult ex'), [], { discard: [BOSS, BOSS, BOSS], seen: { [BOSS]: 3 } });
    expect(gustChance(oppCards(opp, undefined, dragapult))).toBe(0);
    // Without a deck type the old default holds: at least one gust may be left until four are seen.
    expect(gustChance(oppCards(opp, undefined, null))).toBeGreaterThan(0);
  });

  it('raises the count when the game shows more copies than the deck type plays', () => {
    const opp = side('opp', mon('Dragapult ex'), [], { discard: [BOSS, BOSS, BOSS], seen: { [BOSS]: 4 } });
    // Four were seen at once (one has gone back to the deck since): one is left.
    expect(gustsLeft(oppCards(opp, undefined, dragapult))).toBe(1);
  });

  it('counts a known card shuffled back into the deck as unknown again', () => {
    const held = side('opp', mon('Dragapult ex'), [], { handKnown: [BOSS], seen: { [BOSS]: 1 } });
    const back = side('opp', mon('Dragapult ex'), [], { seen: { [BOSS]: 1 } });
    expect(gustsLeft(oppCards(held, undefined, dragapult))).toBe(2);
    expect(gustsLeft(oppCards(back, undefined, dragapult))).toBe(3);
  });

  it('works out the hypergeometric odds, fractional counts included', () => {
    expect(pAny(40, 0, 6)).toBe(0);
    expect(pAny(40, 40, 1)).toBe(1);
    expect(pAny(10, 1, 3)).toBeCloseTo(0.3, 6);
    expect(pAny(40, 0.5, 4)).toBeGreaterThan(0);
    expect(pAny(40, 0.5, 4)).toBeLessThan(pAny(40, 1, 4));
  });
});

describe('the hand the log showed them taking', () => {
  it('makes a gust or Energy they are known to hold certain', () => {
    const o = oppCards(side('opp', mon('Dragapult ex'), [], { handKnown: [BOSS, P] }), undefined, dragapult);
    expect(gustChance(o)).toBe(1);
    expect(energyChance(o, [P])).toBe(1);
    expect(energyChance(o, [R])).toBeLessThan(1);
  });

  it('puts the known hand back among the unknown cards after a hand refresh', () => {
    const o = oppCards(side('opp', mon('Dragapult ex'), [], { handKnown: [BOSS], seen: { [BOSS]: 1 } }), undefined, dragapult);
    const r = refreshHand(o, 3);
    expect(r.handKnown).toEqual([]);
    expect(gustsLeft(r)).toBe(3);
    // The known card joins the pool they draw from, so the pool grows with it.
    expect(r.unknown).toBe(o.unknown + 1);
    // Without a deck type too: the old defaults count the known gust as back among the unknown cards.
    const d = refreshHand(oppCards(side('opp', mon('Dragapult ex'), [], { handKnown: [BOSS, P], seen: { [BOSS]: 1, [P]: 1 } }), undefined, null), 3);
    expect(gustsLeft(d)).toBe(3);
    expect(d.shownEnergy).toBe(0);
    expect(gustChance(r)).toBeLessThan(1);
  });

  it('takes a discard from the known hand when it is there, else from the cards the log never named', () => {
    const o = oppCards(side('opp', mon('Dragapult ex'), [], { handKnown: [BOSS], handUnknown: 4 }), undefined, dragapult);
    const known = discardFromHand(o, BOSS);
    expect(known.handKnown).toEqual([]);
    expect(known.handUnknown).toBe(4);
    // The user saw the unnamed cards too: whatever they took, those are taken to hold no gust they'd rather have taken.
    expect(known.noHiddenGust).toBe(true);
    const hidden = discardFromHand(o, 'Judge');
    expect(hidden.handKnown).toEqual([BOSS]);
    expect(hidden.handUnknown).toBe(3);
    expect(hidden.noHiddenGust).toBe(true);
  });

  it("keeps only what the user saw of the opponent's hand in a swapped review (the log's exporter is the opponent)", () => {
    const parsed = parseLog(readFileSync(new URL('../../sample/realLog3.txt', import.meta.url), 'utf8'));
    const snaps = replay(parsed);
    const i = snaps.length - 1;
    const real = snaps[i].sides.PlayerMe;
    const exporter = __test.publicView(snaps, 'PlayerMe', true)(i);
    expect(real.handKnown.length).toBeGreaterThan((real.handPublic ?? []).length);
    expect(exporter.handKnown).toEqual(real.handPublic ?? []);
    expect(exporter.handUnknown).toBe(real.handUnknown + real.handKnown.length - exporter.handKnown.length);
    // Their Prize cards, which the log names only because they exported it, aren't known either.
    expect(exporter.prizeCardsSeen).toEqual([]);
    // The other player's side is as the replay has it: only what the log showed them taking is named.
    expect(__test.publicView(snaps, 'PlayerOpp', false)(i)).toBe(snaps[i].sides.PlayerOpp);
    // analyze says which side exported the log; the review doesn't guess it from the events.
    expect(__test.publicView(snaps, 'PlayerMe', false)(i)).toBe(real);
  });

  it('counts a card a search revealed as public, and the turn draw and Prize cards as private', () => {
    const parsed = parseLog(readFileSync(new URL('../../sample/realLog2.txt', import.meta.url), 'utf8'));
    const snaps = replay(parsed);
    const gear = parsed.events.find(e => e.kind === 'draw' && e.sub && e.card === BOSS && e.player === 'PlayerMe')!;
    const after = snaps[gear.idx + 1].sides.PlayerMe;
    expect(after.handPublic).toContain(BOSS);
    const draw = parsed.events.find(e => e.kind === 'draw' && !e.sub && e.player === 'PlayerMe')!;
    expect(snaps[draw.idx + 1].sides.PlayerMe.handPublic ?? []).not.toContain(draw.card);
    // A public card leaves the public part with the hand: it never names more copies than the hand holds.
    for (const sn of snaps) for (const sd of Object.values(sn.sides)) {
      for (const c of new Set(sd.handPublic ?? [])) expect(sd.handPublic!.filter(x => x === c).length).toBeLessThanOrEqual(sd.handKnown.filter(x => x === c).length);
    }
  });

  it('shows a searched card only when the search shows it', () => {
    expect(revealsFound('Look at the top 7 cards of your deck. You may reveal a Supporter card you find there and put it into your hand.')).toBe(true);
    expect(revealsFound('Search your deck for a Supporter card, reveal it, and put it into your hand.')).toBe(true);
    expect(revealsFound('Search your deck for a Pokémon and put it into your hand.')).toBe(true);
    expect(revealsFound('Search your deck for up to 2 cards and put them into your hand.')).toBe(false);
    expect(revealsFound('Search your deck for a card and put it into your hand.')).toBe(false);
    expect(revealsFound('Draw 2 cards.')).toBe(false);
  });

  it('takes the public copy out first when a card the hand holds twice leaves it', () => {
    // A draws a Boss's Orders privately, finds a second with Pokégear 3.0 (public), then plays one: the other player can
    // only assume the one they saw is gone.
    const log = [
      'A drew 7 cards for the opening hand.', 'B drew 7 cards for the opening hand.',
      "Turn # 1 - A's Turn", "A drew (me1_114) Boss's Orders.", 'A played (sv1_186) Pokégear 3.0.', "- A drew (me1_114) Boss's Orders.",
      "A played (me1_114) Boss's Orders.", 'A ended their turn.',
    ].join('\n');
    const p = parseLog(log);
    const snaps = replay(p);
    const gear = p.events.find(e => e.kind === 'draw' && e.sub)!;
    expect(snaps[gear.idx + 1].sides.A.handPublic).toEqual([BOSS]);
    const last = snaps.at(-1)!.sides.A;
    expect(last.handKnown).toEqual([BOSS]);
    expect(last.handPublic ?? []).toEqual([]);
    expect(__test.publicView(snaps, 'A', true)(snaps.length - 1).handKnown).toEqual([]);
  });

  it('hides a privately drawn gust in a swapped review, so it no longer makes their gust certain', () => {
    const me = side('me', mon('Mega Absol ex'), [], { handKnown: [BOSS, 'Judge'], handPublic: ['Judge'], handUnknown: 1, prizeCardsSeen: [BOSS] });
    const snaps = [{ eventIdx: 0, turn: 1, seq: 1, sides: { me } }];
    const v = __test.publicView(snaps, 'me', true)(0);
    expect(v.handKnown).toEqual(['Judge']);
    expect(v.handUnknown).toBe(2);
    expect(v.seen[BOSS] ?? 0).toBe(0);
    expect(gustChance(oppCards(v, undefined, dragapult))).toBeLessThan(1);
  });
});

describe('the Energy their attacker actually lacks', () => {
  it('wants the type its attack still needs (Psychic for a Dragapult ex with a Fire)', () => {
    expect(wantedEnergy('Dragapult ex', [R], [R, P, D])).toEqual({ kinds: [P], matters: true });
    expect(wantedEnergy('Dragapult ex', [R, P], [R, P, D]).matters).toBe(false);
  });

  it("answers for this game's printing of a name, not one cached from another game", () => {
    const G = 'Basic Grass Energy';
    // sv01 Heracross: GC and GGC (90). sv02 Heracross: GG and GGG (110), which only a third Grass pays.
    const ask = () => wantedEnergy('Heracross', [G, G], [G, R]);
    expect(withCardIds({ heracross: 'sv1_2' }, ask)).toEqual({ kinds: [G, R], matters: true });
    expect(withCardIds({ heracross: 'sv2_6' }, ask)).toEqual({ kinds: [G], matters: true });
  });

  it('powers it only by the odds they hold that type, and not at all with none left', () => {
    const dp = mon('Dragapult ex', [R]);
    const some = oppCards(side('opp', dp), undefined, dragapult);
    const w = __test.withAttach(dp, [dp], undefined, false, some);
    expect(w.mon.energy).toEqual([R, P]);
    expect(w.p).toBeCloseTo(energyChance(some, [P]), 9);
    // All three Psychic Energy seen: Phantom Dive can't be paid next turn (Jet Headbutt still can, so any Energy will do).
    const none = oppCards(side('opp', dp, [], { discard: [P, P, P], seen: { [P]: 3 } }), undefined, dragapult);
    expect(energyKinds(none)).not.toContain(P);
    const w0 = __test.withAttach(dp, [dp], undefined, false, none);
    expect(w0.mon.energy).not.toContain(P);
    expect(w0.p).toBeCloseTo(energyChance(none, energyKinds(none)), 9);
  });

  it('no longer counts it as their only ready attacker when the Energy it needs has run out', () => {
    const G = 'Basic Grass Energy';
    const hydrapple = DECKS.find(d => d.key === 'hydrapple')!;
    const og = mon('Teal Mask Ogerpon ex', [G, G]);
    const sim = { active: og, bench: [], prizesLeft: 6 };
    const some = side('opp', og, [], { discard: Array(9).fill(G), seen: { [G]: 11 } });
    expect(__test.onlyAttacker(k, sim, undefined, oppCards(some, undefined, hydrapple))?.name).toBe('Teal Mask Ogerpon ex');
    // All 13 Grass Energy shown: no third one for Myriad Leaf Shower (Teal Dance needs one in hand too).
    const out = side('opp', og, [], { discard: Array(11).fill(G), seen: { [G]: 13 } });
    expect(energyKinds(oppCards(out, undefined, hydrapple))).toEqual([]);
    expect(__test.onlyAttacker(k, sim, undefined, oppCards(out, undefined, hydrapple))).toBeUndefined();
  });
});

describe("oppCtx with their card counts", () => {
  const base = { k, stadium: undefined, oppSeen: {}, myEnergy: [D] };
  it('keeps the old directions: a refresh lowers their odds, Xerosic does not, a claw takes the gust', () => {
    const opp = side('opp', mon('Teal Mask Ogerpon ex'), [], { handUnknown: 8, prizesLeft: 3 });
    const none = __test.oppCtx(base, opp, [], false, dragapult);
    const red = __test.oppCtx(base, opp, [{ card: 'Special Red Card', to: 3, random: true, selfShuffle: false }], false, dragapult);
    const xero = __test.oppCtx(base, opp, [{ card: "Xerosic's Machinations", to: 3, random: false, selfShuffle: false }], false, dragapult);
    expect(red.pGust).toBeLessThan(none.pGust);
    expect(red.pAttach).toBeLessThan(none.pAttach);
    expect(xero.pGust).toBe(none.pGust);
    expect(__test.oppCtx(base, opp, [], true, dragapult).pGust).toBeLessThan(red.pGust);
  });

  it('lets a claw choose among the cards they were known to hold (none after a random new hand)', () => {
    const opp = side('opp', mon('Dragapult ex'), [], { handKnown: [BOSS, 'Judge', BOSS] });
    expect(__test.clawTakes(opp, [])).toEqual([undefined, BOSS, 'Judge']);
    expect(__test.clawTakes(opp, [{ card: 'Judge', to: 4, random: true, selfShuffle: true }])).toEqual([undefined]);
    // The user's own Claw took a named card though they saw the rest: no unnamed card for the engine on that hand.
    expect(__test.clawTakes(opp, [], true)).toEqual([BOSS, 'Judge']);
    expect(__test.clawTakes(opp, [{ card: 'Judge', to: 4, random: true, selfShuffle: true }], true)).toEqual([undefined]);
    // Taking one Boss's Orders of two leaves the other.
    expect(__test.oppCtx(base, opp, [], true, dragapult, BOSS).pGust).toBe(1);
  });
});

describe('Claw of Darkness: the user and the engine judged alike', () => {
  const base = { k, stadium: undefined, oppSeen: {}, myEnergy: [D] };
  it("gives the user's named take the same unnamed-gust assumption as the engine's lines", () => {
    const opp = side('opp', mon('Dragapult ex'), [], { handKnown: ['Judge'], handUnknown: 3 });
    const user = __test.oppCtx(base, opp, [], true, null, 'Judge');
    // The only option left to the engine is the user's own take, at the same odds.
    expect(__test.clawTakes(opp, [], true)).toEqual(['Judge']);
    expect(user.pGust).toBeCloseTo(pAny(user.opp!.unknown, gustsLeft(user.opp!), 1), 9);
  });

  it('scores a discard that leaves their odds as another did only once', () => {
    const opp = side('opp', mon('Dragapult ex'), [], { handKnown: ['Judge', 'Ultra Ball', BOSS], handUnknown: 0 });
    let scored = 0;
    const pick = __test.bestTake(__test.clawTakes(opp, []), t => __test.oppCtx(base, opp, [], true, null, t), cx => (scored++, { total: 1 - cx.pGust } as never));
    expect(scored).toBe(2); // Judge and Ultra Ball change nothing the odds read; Boss's Orders does
    expect(pick.take).toBe(BOSS);
  });
});

describe('the Energy Abilities that attach from the hand', () => {
  it('needs a copy of its own for Teal Dance, on top of the attachment', () => {
    const G = 'Basic Grass Energy';
    const hydrapple = DECKS.find(d => d.key === 'hydrapple')!;
    const og = mon('Teal Mask Ogerpon ex', [G]);
    const opp = (seen: number) => oppCards(side('opp', og, [], { discard: Array(seen - 1).fill(G), seen: { [G]: seen } }), undefined, hydrapple);
    // One Grass left: the attachment can use it, Teal Dance can't use a second.
    const one = __test.withAttach(og, [og], undefined, false, opp(12));
    const many = __test.withAttach(og, [og], undefined, false, opp(5));
    expect(one.p).toBe(0);
    // ...but the attachment alone still can, at the odds they hold that one.
    expect(one.alone?.mon.energy).toEqual([G, G]);
    expect(one.alone?.p).toBeCloseTo(energyChance(opp(12), [G]), 9);
    expect(many.mon.energy.filter(e => e === G).length).toBe(3);
    expect(many.p).toBeCloseTo(energyChance(opp(5), [G], 2), 9);
    expect(energyChance(opp(5), [G], 2)).toBeLessThan(energyChance(opp(5), [G], 1));
  });

  it('counts at least m copies by the hypergeometric odds', () => {
    expect(pAtLeast(10, 2, 2, 2)).toBeCloseTo(1 / 45, 9);
    expect(pAtLeast(10, 3, 4, 1)).toBeCloseTo(pAny(10, 3, 4), 9);
    expect(pAtLeast(10, 1, 9, 2)).toBe(0);
  });
});

describe('Claw of Darkness: what the log shows of the discard', () => {
  const base = { k, stadium: undefined, oppSeen: {}, myEnergy: [D] };
  it('takes nothing from an empty hand', () => {
    const o = oppCards(side('opp', mon('Dragapult ex'), [], { handUnknown: 0 }), undefined, dragapult);
    const after = discardFromHand(o);
    expect(after.unknown).toBe(o.unknown);
    expect(after.handUnknown).toBe(0);
    expect(__test.oppCtx(base, side('opp', mon('Dragapult ex'), [], { handUnknown: 0 }), [], true, dragapult).pGust).toBe(gustChance({ ...o, noHiddenGust: true }));
  });

  it("gives the user the best discard, with no note, when the log doesn't name the card", () => {
    const log = readFileSync(new URL('../../sample/realLog3.txt', import.meta.url), 'utf8');
    const anchor = '- PlayerOpp drew (me2-5_122) Okidogi.\n- PlayerOpp shuffled their deck.\n';
    const unnamed = log.replace(anchor, `${anchor}PlayerOpp played (sv1_186) Pokégear 3.0.\n- PlayerOpp drew (me1_114) Boss's Orders.\n- PlayerOpp shuffled their deck.\n`)
      .replace('- PlayerOpp discarded (me3_76) Judge.', '- PlayerOpp discarded 1 card.');
    const a = analyze(unnamed, '');
    if ('error' in a) throw new Error(a.error);
    const r = a.reviews.find(x => x.turn === 10)!;
    expect(r.notes.some(n => /could have discarded/.test(n))).toBe(false);
    expect(['Best', 'Good']).toContain(r.label);
  });
});

describe('Claw of Darkness: the discard, judged end to end on a real game', () => {
  // realLog3, the user's turn 10: Claw of Darkness took their Judge. Here their turn before also found a Boss's Orders
  // with Pokégear 3.0, which the log names, so the user knew they held it.
  const log = readFileSync(new URL('../../sample/realLog3.txt', import.meta.url), 'utf8');
  const anchor = '- PlayerOpp drew (me2-5_122) Okidogi.\n- PlayerOpp shuffled their deck.\n';
  const withBoss = log.replace(anchor, `${anchor}PlayerOpp played (sv1_186) Pokégear 3.0.\n- PlayerOpp drew (me1_114) Boss's Orders.\n- PlayerOpp shuffled their deck.\n`);
  const turn10 = (l: string) => {
    const a = analyze(l, '');
    if ('error' in a) throw new Error(a.error);
    return a.reviews.find(r => r.turn === 10)!;
  };

  it("prefers taking the Boss's Orders they were known to hold, and says so", () => {
    expect(withBoss).not.toBe(log);
    const r = turn10(withBoss);
    expect(r.plan.map(p => p.text)).toContain("Discard their Boss's Orders (the log showed it going to their hand)");
    expect(r.notes.some(n => /Claw of Darkness could have discarded their Boss's Orders .* instead of Judge/.test(n))).toBe(true);
    expect(['Inaccuracy', 'Mistake']).toContain(r.label);
    // Without the search, the log names nothing in their hand that matters, and the turn is Good.
    const plain = turn10(log);
    expect(plain.notes.some(n => /could have discarded/.test(n))).toBe(false);
    expect(plain.label).toBe('Good');
  });
});

describe('a revealed hand', () => {
  const lines = (hand: string[]) => [
    'A drew 2 cards for the opening hand.', 'B drew 7 cards for the opening hand.',
    "Turn # 1 - A's Turn", 'A drew a card.', 'A ended their turn.',
    "Turn # 1 - B's Turn", 'B drew a card.', 'A revealed their hand.', `   • ${hand.join(', ')}`,
    'B ended their turn.', "Turn # 2 - A's Turn", 'A drew a card.',
  ].join('\n');

  it('sets their hand to the cards it shows, and keeps cards drawn after it unknown', () => {
    const p = parseLog(lines(["(me1_114) Boss's Orders", '(mee_6) Basic Fighting Energy', '(me3_76) Judge']));
    expect(p.events.find(e => e.kind === 'reveal')?.cards).toEqual([BOSS, 'Basic Fighting Energy', 'Judge']);
    const snaps = replay(p);
    const a = snaps.at(-1)!.sides.A;
    expect(a.handKnown).toEqual([BOSS, 'Basic Fighting Energy', 'Judge']);
    expect(a.handPublic).toEqual(a.handKnown);
    expect(a.handUnknown).toBe(1);
    expect(snaps.some(sn => sn.fixes?.length)).toBe(false); // 2 + 1 cards: the count agrees
  });

  it('takes a reveal with no card list as an empty hand, and says so', () => {
    const p = parseLog(lines([]).replace(/\n {3}• \n/, '\n'));
    const snaps = replay(p);
    const at = p.events.find(e => e.kind === 'reveal')!.idx + 1;
    expect(snaps[at].sides.A.handKnown).toEqual([]);
    expect(snaps[at].sides.A.handUnknown).toBe(0);
    expect(snaps[at].fixes?.[0]?.text).toMatch(/revealed an empty hand \(the log listed no cards\), but the replay had 3/);
  });

  it('drops a card the replay thought they held that the reveal does not show, and says so', () => {
    const p = parseLog(lines(['(me3_76) Judge']));
    const snaps = replay(p);
    const at = p.events.find(e => e.kind === 'reveal')!.idx + 1;
    expect(snaps[at].sides.A.handKnown).toEqual(['Judge']);
    expect(snaps[at].sides.A.handUnknown).toBe(0);
    expect(snaps[at].fixes?.[0]?.text).toMatch(/revealed a hand of 1 card, but the replay had 3/);
  });
});
