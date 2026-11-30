// Scenario tests from the pro videos (docs/engine-evaluation-roadmap.md, Phase A item 5). Each comes from a row of the
// table "Labeled examples, with the hindsight they carry" in the research report: a decision a strong player later
// called right or wrong. The boards are built by hand from the narration, so a test checks the direction of a verdict,
// not its size. Behaviour a later phase adds stays it.todo and names that phase. The row the report marks as hindsight
// (AzulGG R2, not attacking with an aggressive Absol: it relies on the opponent's later top-deck) is left out.
//
// Sources: AzulGG's Mega Absol tournament (R2-R8), AzulGG's bad-matchup video, and six tcg's tips video.
import { describe, it, expect } from 'vitest';
import { __test } from '../policy';
import { comebacksTurnedOn } from '../format';
import { DECKS } from '../decks';
import type { Knowledge } from '../knowledge';
import type { Mon, Side, Snapshot } from '../game';

const k: Knowledge = { mons: {} };
let uid = 1;
const D = 'Basic Darkness Energy';
const R = 'Basic Fire Energy';
const P = 'Basic Psychic Energy';
const mon = (name: string, energy: string[] = [], damage = 0): Mon => ({ uid: uid++, name, line: [name], energy, tools: [], damage, enteredTurn: 0 });
const side = (name: string, active: Mon | null, bench: Mon[] = [], extra: Partial<Side> = {}): Side => ({
  name, active, bench, prizesLeft: 6, handKnown: [], handUnknown: 5, deck: 30, discard: [], seen: {}, prizeCardsSeen: [],
  supporterPlayed: false, energyAttached: false, ...extra,
});
const snap = (me: Side, opp: Side): Snapshot => ({ eventIdx: 0, turn: 5, seq: 9, sides: { me, opp } });
const gen = (start: Snapshot, res: string[] = []) => __test.generate({
  start, user: 'me', opp: 'opp', res, k, seq: 9, ownTurn: 5, canAttack: true, canSupporter: true, stadium: undefined,
  supporterGust: true, fetched: null, defaultEnergy: D, supporterFree: true,
});
const ctx = (pGust = 0.5) => ({ k, pGust, pAttach: 0.85, stadium: undefined, oppSeen: {}, myEnergy: [D], seq: 9 });
const planText = (c: { plan: { text: string }[] }) => c.plan.map(p => p.text).join(' > ');

describe('six tcg: Bossed Meowth ex instead of Knocking Out the lone Dragapult ex', () => {
  // He could KO the opponent's only attacker, Dragapult ex. He feared a "four-Prize turn" (Boss's Orders on Latias ex,
  // then another gust) and Bossed up Meowth ex instead. He called that wrong: the Knock Out on Dragapult ex would have
  // made them rebuild an attacker, and the turn he feared needs two Supporters.
  const board = () => snap(
    side('me', mon('Mega Absol ex', [D, D, D]), [mon('Latias ex'), mon("Lillie's Clefairy ex"), mon('Munkidori')], { prizesLeft: 4 }),
    side('opp', mon('Dragapult ex', [R, P], 120), [mon('Dreepy'), mon('Drakloak'), mon('Meowth ex')], { prizesLeft: 4 }),
  );

  it('scores the Knock Out on the lone Dragapult ex above Boss on Meowth ex', () => {
    const cands = gen(board(), ["Boss's Orders"]);
    const koDrag = cands.find(c => !/Boss's Orders/.test(planText(c)) && /Claw of Darkness for 200 on Dragapult ex, Knocking it Out/.test(planText(c)));
    const bossMeowth = cands.find(c => /Boss's Orders on Meowth ex > .*on Meowth ex, Knocking it Out/.test(planText(c)));
    expect(koDrag, cands.map(planText).join('\n')).toBeDefined();
    expect(bossMeowth, cands.map(planText).join('\n')).toBeDefined();
    const score = (c: typeof koDrag) => __test.evalDeep(c!.board, ctx(), 0);
    expect(score(koDrag).total).toBeGreaterThan(score(bossMeowth).total);
    // The difference is their reply: with Dragapult ex gone, nothing of theirs can attack next turn.
    expect(score(koDrag).terms.reply).toBeGreaterThan(score(bossMeowth).terms.reply);
  });

  it('sees Dragapult ex as their only Pokémon ready to attack next turn', () => {
    expect(__test.onlyAttacker(k, board().sides.opp, undefined)?.name).toBe('Dragapult ex');
  });

  it('never has their reply take Prize cards from two gusted Pokémon (one Supporter a turn)', () => {
    const cands = gen(board(), ["Boss's Orders"]);
    const bossMeowth = cands.find(c => /Boss's Orders on Meowth ex/.test(planText(c)))!;
    // Even when they surely hold a gust, the reply Knocks Out one Pokémon: at most its 2 Prize cards, never 4.
    const r = __test.bestReply(bossMeowth.board.me, bossMeowth.board.opp, ctx(1));
    expect(r.prizes).toBeLessThanOrEqual(2);
  });

  it.todo('Phase D: the turns-to-win clock keeps the missed-KO floor when a smaller Knock Out leaves their only attacker standing');
});

describe('missed-KO rule: kept only when the Knock Out mattered', () => {
  const ko = { koP: 1, prizesTaken: 0, wins: false, onlyAttacker: false };

  it('marks down a missed winning Knock Out as a Mistake, however close the scores', () => {
    expect(__test.missedKoFloor({ ...ko, wins: true, gap: 0 })).toBe('Mistake');
  });

  it("keeps Inaccuracy for a missed Knock Out on their only ready attacker (six tcg's Dragapult ex)", () => {
    expect(__test.missedKoFloor({ ...ko, onlyAttacker: true, gap: 10 })).toBe('Inaccuracy');
  });

  it('keeps Inaccuracy when the engine prefers the Knock Out by more than a Good gap', () => {
    expect(__test.missedKoFloor({ ...ko, gap: 61 })).toBe('Inaccuracy');
  });

  it('leaves a setup turn that scores about as well as the Knock Out alone', () => {
    expect(__test.missedKoFloor({ ...ko, gap: 40 })).toBeNull();
  });

  it('only applies when the best line Knocks Out and the user took no Prize card', () => {
    expect(__test.missedKoFloor({ ...ko, wins: true, gap: 0, koP: 0.5 })).toBeNull();
    expect(__test.missedKoFloor({ ...ko, wins: true, gap: 0, prizesTaken: 1 })).toBeNull();
  });

  it('finds no lone attacker when two of theirs can attack next turn', () => {
    const opp = side('opp', mon('Dragapult ex', [R, P]), [mon('Mega Absol ex', [D, D])]);
    expect(__test.onlyAttacker(k, opp, undefined)).toBeUndefined();
  });
});

describe('AzulGG R2: declined Knock Outs for fear of Unfair Stamp (the report labels it Unsure)', () => {
  // Fair at the time: Unfair Stamp is an ACE SPEC most decks may hold. His later "boss KO plus KO" preference was judged
  // after seeing their reply, so the test checks only that the engine names the risk, not which line was right.
  it('notes that a Knock Out turns on their Unfair Stamp when it would cost a real hand', () => {
    const cards = comebacksTurnedOn({ meBefore: 6, meAfter: 4, oppLeft: 5, myHand: 6 }, {}).map(c => c.card);
    expect(cards).toContain('Unfair Stamp');
  });

  it('drops the note once they have played their one Unfair Stamp, or when the hand is already small', () => {
    expect(comebacksTurnedOn({ meBefore: 6, meAfter: 4, oppLeft: 5, myHand: 6 }, { 'Unfair Stamp': 1 }).map(c => c.card)).not.toContain('Unfair Stamp');
    expect(comebacksTurnedOn({ meBefore: 6, meAfter: 4, oppLeft: 5, myHand: 2 }, {}).map(c => c.card)).not.toContain('Unfair Stamp');
  });

  it.todo('Phase E: a comeback-cost term (their chance of holding the card times what the user would lose)');
});

describe('AzulGG R8: did not check Prizes early (Prize knowledge by elimination)', () => {
  // The check is fair; the size of his regret ("trolley's prized and so is boss") is hindsight. The engine only uses a
  // Prize card's identity after a deck search had shown it missing from the deck.
  const snaps = (prizesSeenBy: string[][]) => prizesSeenBy.map(seen => ({ sides: { me: { prizeCardsSeen: seen } } })) as unknown as Snapshot[];
  // Snapshot i = before event i. The user takes Boss's Orders as a Prize at event 2, then Precious Trolley at event 6.
  const s = snaps([[], [], [], ["Boss's Orders"], ["Boss's Orders"], ["Boss's Orders"], ["Boss's Orders"], ["Boss's Orders", 'Precious Trolley']]);

  it('knows no Prize card before any deck search', () => {
    expect(__test.knownPrizes(s, 'me', [], 5)).toEqual([]);
    expect(__test.knownPrizes(s, 'me', [5], 5)).toEqual([]);
  });

  it('after a search, knows the Prize cards taken later (they were missing from the deck it showed)', () => {
    expect(__test.knownPrizes(s, 'me', [1], 2)).toEqual(["Boss's Orders", 'Precious Trolley']);
    // Boss's Orders was taken by then, so it's in the hand, not a Prize card.
    expect(__test.knownPrizes(s, 'me', [1], 5)).toEqual(['Precious Trolley']);
  });
});

describe('Bad matchup: discarded Munkidori while the other copy was prized', () => {
  // Uncertain in the report: it isn't clear he knew the copy was prized. So the engine counts a copy as prized only
  // when a deck search had already shown it, and says nothing otherwise.
  const deck = [{ name: 'Munkidori', count: 2, kind: 'pokemon' as const }];
  const after = side('me', mon('Mega Absol ex'), [], { discard: ['Munkidori'] });

  it('calls it the last copy only when a deck search had shown the other one prized', () => {
    expect(__test.copiesLeft('Munkidori', deck, after, ['Munkidori'])).toBe(0);
    expect(__test.copiesLeft('Munkidori', deck, after, [])).toBe(1);
  });

  it("says nothing about a card the deck list doesn't name", () => {
    expect(__test.copiesLeft('Basic Psychic Energy', deck, after, [])).toBeNull();
  });

  it('counts Munkidori as needed (its Ability) and a copy in play as one the user has', () => {
    expect(__test.neededBy('Munkidori', after)).toMatch(/Adrena-Brain/);
    const inPlay = side('me', mon('Mega Absol ex'), [mon('Munkidori')], { discard: ['Munkidori'] });
    expect(__test.copiesLeft('Munkidori', [{ ...deck[0], count: 3 }], inPlay, ['Munkidori'])).toBe(0);
  });
});

describe('AzulGG R7: the discard from a revealed hand, by the drop in their best reply', () => {
  // He weighed which card to take with Claw of Darkness by what it would cost them next turn. TCG Live's log doesn't
  // list the revealed hand, so the engine chooses among the cards the log showed them taking (a search names them).
  const BOSS = "Boss's Orders";
  const F = 'Basic Fighting Energy';
  const opp = side('opp', mon('Mega Lucario ex', [F, F]), [], { handKnown: [BOSS, 'Judge'], handUnknown: 3, prizesLeft: 4 });
  const board = { me: { active: mon('Mega Absol ex', [D, D, D]), bench: [mon('Latias ex'), mon('Munkidori', [D])], prizesLeft: 4 }, opp: { active: opp.active, bench: [], prizesLeft: 4 }, prizesTaken: 0 };
  const base = { k, stadium: undefined, oppSeen: {}, myEnergy: [D], seq: 9 };
  const score = (take?: string) => __test.evalDeep(board, __test.oppCtx(base, opp, [], true, null, take), 0.3).total;

  it("takes their Boss's Orders, which their reply on the Benched Latias ex needs, over a Judge", () => {
    expect(__test.clawTakes(opp, [])).toEqual([undefined, BOSS, 'Judge']);
    expect(score(BOSS)).toBeGreaterThan(score('Judge'));
    // An unnamed card can't be the Boss's Orders they are known to hold.
    expect(score(BOSS)).toBeGreaterThan(score(undefined));
  });
});

describe('Bad matchup: pushed Zoroark ex Active instead of Munkidori (exposure by the cards they still need)', () => {
  // With Munkidori Active, the damaged Zoroark ex on the Bench is at risk only through a gust. Once their deck type has
  // no gust left, it is safe there; Active, it is not.
  const G = 'Basic Grass Energy';
  const BOSS = "Boss's Orders";
  const hydrapple = DECKS.find(d => d.key === 'hydrapple')!;
  const munk = mon('Munkidori', [P, D]);
  const zoro = mon("N's Zoroark ex", [D, D], 260);
  const base = { k, stadium: undefined, oppSeen: {}, myEnergy: [D], seq: 9 };
  const risk = (bossSeen: number, up: 'munk' | 'zoro') => {
    const opp = side('opp', mon('Hydrapple ex', [G, G]), [], { discard: Array(bossSeen).fill(BOSS), seen: { [BOSS]: bossSeen, Applin: 1 } });
    const me = up === 'munk' ? { active: munk, bench: [zoro], prizesLeft: 4 } : { active: zoro, bench: [munk], prizesLeft: 4 };
    return __test.lossFrom({ active: opp.active, bench: [], prizesLeft: 6 }, me, __test.oppCtx(base, opp, [], false, hydrapple)).loss;
  };

  it('keeps the Benched Zoroark ex at risk while they may still hold a gust', () => {
    expect(risk(0, 'munk')).toBeGreaterThan(0);
    expect(risk(0, 'munk')).toBeLessThan(risk(0, 'zoro'));
  });

  it('counts it safe on the Bench once their deck has no gust left, but not Active', () => {
    expect(risk(2, 'munk')).toBe(0);
    expect(risk(2, 'zoro')).toBe(2);
  });
});

describe('later phases', () => {
  it.todo('Phase E: AzulGG R7, benching Munkidori early fed their bench-scaling damage (a "hold" bench mode)');
  it.todo('Phase F: AzulGG R7, missing a Boss KO on Tatsugiri, their draw engine');
  it.todo('Phase F: AzulGG R4, Petrel for a Boss\'s Orders to hold (search-to-hold lines, gustNext)');
  it.todo('Phase E: AzulGG R3, benching Yveltal instead of keeping a slot for a second Munkidori (bench-slot value)');
  it.todo('Phase E: AzulGG R6, Energy not placed so Jumbo Ice Cream could heal (heal-threshold Energy)');
  it.todo('Phase F: bad matchup, discarding Punk Helmet to Trade gave up a way to win (liveWinRoutes)');
  it.todo('Phase F: bad matchup, trading away his own Stadium early (Stadium parity)');
  it.todo('Phase E: six tcg, Ultra Ball discarding the Grass Energy needed to retreat at 1 Prize, against an opponent out of disruption (Phase C counts their gusts and disruption left; the retention term is Phase E)');
});
