// A line may use a card only once the player holds it (drawOrder.ts, engine 28). From Avin's TCG Live game
// (src/sample/realLogJudgeDraws.txt, 2026-12-11): on their 4th turn the best line benched a Teal Mask Ogerpon ex that only
// their Judge drew, and a Teal Mask Ogerpon that only the new Ogerpon's Teal Dance drew, as if both were in hand from the
// start. The line now plays them after those draws, and says what each draw brought.
import { readFileSync } from 'node:fs';
import { it, expect, describe } from 'vitest';
import { lineHand, orderLine, splitFound, turnFinds, type Find, type Step } from '../drawOrder';
import { applyStep, playLine } from '../../components/lineSteps';
import { withCardIds } from '../cards';
import type { Snapshot } from '../game';
import { reviewOk } from './reviewed';

const log = readFileSync(new URL('../../sample/realLogJudgeDraws.txt', import.meta.url), 'utf8');
const steps = (xs: string[]) => xs.map(text => ({ text }));
const texts = (o: { plan: { text: string }[] } | null) => o?.plan.map(s => s.text) ?? null;

describe('the Judge turn (realLogJudgeDraws, turn 4)', () => {
  const a = reviewOk(log);
  const t4 = a.reviews.find(r => r.turn === 4)!;
  const lines = [t4.plan, ...t4.alternatives.map(x => x.plan)];

  it('plays a card the turn drew only on lines that start after that draw', () => {
    const drawn = ['Genesect', 'Teal Mask Ogerpon ex', 'Teal Mask Ogerpon', 'Night Stretcher'];
    const late = lines.map(plan => plan.map(p => p.text)).filter(l => l.some(t => drawn.some(c => t === `Bench ${c}`)));
    expect(late.length).toBeGreaterThan(0);
    for (const l of late) expect(l[0]).toMatch(/^After your (first|second) Teal Dance, holding |^After your Judge, holding /);
    // The draw itself is never handed to a line that comes before it.
    expect(lines.flat().filter(p => /^(Judge|Bug Catching Set)|Teal Dance/.test(p.text) && /; you get /.test(p.text))).toEqual([]);
  });

  it('shows on the mat a hand that holds every card each step plays', () => {
    withCardIds(a.parsed.cardIds, () => {
      // The app plays an engine line from the board after the turn's draw (Summary.tsx engineAt).
      const start = a.snaps[t4.startEvent + 2];
      for (const plan of lines) {
        let before: Snapshot = start;
        for (const s of playLine(start, plan, a.user, a.opponent, undefined, a.k, a.snaps)) {
          const hand = before.sides[a.user].handKnown;
          const card = s.text.match(/^Bench (.+)$/)?.[1] ?? s.text.match(/^Evolve .+ into (.+)$/)?.[1] ?? s.text.match(/^Attach (.+?) to /)?.[1];
          if (card) expect(hand, `${s.text}\n${plan.map(p => p.text).join('\n')}`).toContain(card);
          expect(s.board.sides[a.user].handUnknown).toBe(0);
          before = s.board;
        }
      }
    });
  });
});

describe('orderLine', () => {
  const judge: Find = { by: 'Judge', ability: false, gains: ['Teal Mask Ogerpon ex', 'Basic Grass Energy'], wipes: 'deck', lost: [] };
  const dance: Find = { by: 'Teal Dance', user: 'Teal Mask Ogerpon ex', ability: true, gains: ['Teal Mask Ogerpon'], lost: [] };

  it('leaves a line that only plays cards held from the start as it is', () => {
    const plan = steps(['Bench Bulbasaur', 'Mega Venusaur ex uses Jungle Dump for 240 on Zorua']);
    expect(orderLine(plan, ['Bulbasaur', 'Judge'], ['Mega Venusaur ex'], [judge], true)).toEqual({ plan, played: [] });
  });

  it('writes in the draw, plays the shuffled-away card before it, and the drawn card after', () => {
    const plan = steps(['Bench Teal Mask Ogerpon ex', 'Bench Bulbasaur', 'Mega Venusaur ex uses Jungle Dump for 240 on Zorua']);
    expect(texts(orderLine(plan, ['Bulbasaur', 'Judge'], ['Mega Venusaur ex'], [judge], true))).toEqual([
      'Bench Bulbasaur',
      'Judge; you get Teal Mask Ogerpon ex, Basic Grass Energy (your hand went into your deck first)',
      'Bench Teal Mask Ogerpon ex',
      'Mega Venusaur ex uses Jungle Dump for 240 on Zorua',
    ]);
    // The written-in Judge counts as played (for its disruption and the hand kept), and the hand after it is what it drew.
    const o = orderLine(plan, ['Bulbasaur', 'Judge', "Boss's Orders"], ['Mega Venusaur ex'], [judge], true)!;
    expect(o.played).toEqual(['Judge']);
    expect(lineHand(o.plan, ['Bulbasaur', 'Judge', "Boss's Orders"], ['Mega Venusaur ex'], [judge], { supporter: true }).hand).toEqual(['Basic Grass Energy']);
  });

  it("doesn't credit a line's own search with the turn's find by the same card", () => {
    const petrel: Find = { by: "Team Rocket's Petrel", ability: false, gains: ['Precious Trolley'], lost: [] };
    const plan = steps(["Team Rocket's Petrel: search your deck for Energy Switch", 'Energy Switch: move Basic Psychic Energy from Mega Audino ex to Latias ex']);
    const o = orderLine([...plan, { text: 'Bench Munkidori' }], ["Team Rocket's Petrel", 'Munkidori'], ['Mega Audino ex', 'Latias ex'], [petrel], true);
    expect(o?.plan.map(s => s.text)).not.toContainEqual(expect.stringMatching(/Precious Trolley/));
  });

  it('keeps a step naming a copy after the step that brings that copy into play', () => {
    const plan = steps(['Bench Teal Mask Ogerpon ex', '2nd Benched Teal Mask Ogerpon ex: Teal Dance (Basic Grass Energy to 2nd Benched Teal Mask Ogerpon ex)']);
    const o = orderLine(plan, ['Basic Grass Energy', 'Judge'], ['Teal Mask Ogerpon ex', 'Teal Mask Ogerpon ex'], [judge], true);
    expect(texts(o)?.indexOf('Bench Teal Mask Ogerpon ex')).toBe(texts(o)!.findIndex(t => t.startsWith('Judge')) + 1);
    expect(texts(o)?.at(-1)).toMatch(/^2nd Benched/);
  });

  it('names the copy a step means where it stands when the step is played', () => {
    // Scratchy's review of PR 180: Subjugating Chains goes first, and "Benched N's Zorua" was then another copy.
    const plan = ["Bench N's Zorua", "Bench N's Zorua", "Attach Basic Darkness Energy to Benched N's Zorua", "Pecharunt ex: Subjugating Chains brings up Benched N's Zorua (now Poisoned)", "N's Zorua uses Scratch for 60 on Budew"];
    const poffin: Find = { by: 'Buddy-Buddy Poffin', ability: false, gains: ["N's Zorua"], lost: [] };
    const hand = ["N's Zorua", 'Basic Darkness Energy', 'Buddy-Buddy Poffin'];
    expect(texts(orderLine(steps(plan), hand, ['Pecharunt ex', "N's Zorua"], [poffin], true)))
      .toEqual([plan[0], plan[3], "Buddy-Buddy Poffin; you get N's Zorua", plan[1], "Attach Basic Darkness Energy to Active N's Zorua", plan[4]]);
    // The Active one gets the Energy found later, after it retreated behind its other copy.
    const retreat = ['Attach Basic Water Energy to Active Froakie', "Retreat Active Froakie for N's Zorua (no Retreat Cost)"];
    const hilda: Find = { by: 'Hilda', ability: false, gains: ['Basic Water Energy'], lost: [] };
    expect(texts(orderLine(steps(retreat), ['Hilda'], ['Froakie', 'Froakie', "N's Zorua"], [hilda], true)))
      .toEqual([retreat[1], 'Hilda; you get Basic Water Energy', 'Attach Basic Water Energy to 2nd Benched Froakie']);
  });
  // Scratchy's review of PR 181: the card Hilda finds held the first step back, and the retreat went ahead of it.
  it('retreats after an Ability, a moved Energy or an Air Balloon that pays for it', () => {
    const found = (card: string): Find => ({ by: 'Hilda', ability: false, gains: [card], lost: [] });
    const grass = 'Basic Grass Energy', oger = 'Teal Mask Ogerpon ex';
    const order = (plan: Step[], card: string, board: string[]) => texts(orderLine(plan, ['Hilda'], board, [found(card)], true));
    const dance = [{ text: `${oger}: Teal Dance (${grass} to ${oger})` }, { text: `Retreat ${oger} for N's Zorua`, discards: [grass] }];
    expect(order(dance, grass, [oger, "N's Zorua"])).toEqual([`Hilda; you get ${grass}`, ...dance.map(p => p.text)]);
    const move = [{ text: `Energy Switch: move ${grass} from N's Zorua to ${oger}` }, dance[1]];
    expect(order(move, 'Energy Switch', [oger, "N's Zorua"])).toEqual(['Hilda; you get Energy Switch', ...move.map(p => p.text)]);
    const balloon = steps(['Attach Air Balloon to Fezandipiti ex', 'Retreat Fezandipiti ex for Budew']);
    expect(order(balloon, 'Air Balloon', ['Fezandipiti ex', 'Budew'])).toEqual(['Hilda; you get Air Balloon', ...balloon.map(p => p.text)]);
    const latias = steps(['Bench Latias ex', 'Retreat Fezandipiti ex for Budew (no Retreat Cost)']);
    expect(order(latias, 'Latias ex', ['Fezandipiti ex', 'Budew'])).toEqual(['Hilda; you get Latias ex', ...latias.map(p => p.text)]);
  });
  it('keeps a Tool on the copy a later switch brings up', () => {
    const plan = steps(["Switch: bring up 2nd Benched N's Zorua", "Attach Binding Mochi to Active N's Zorua"]);
    const hilda: Find = { by: 'Hilda', ability: false, gains: ['Switch'], lost: [] };
    expect(texts(orderLine(plan, ['Hilda', 'Binding Mochi'], ['Budew', "N's Zorua", "N's Zorua"], [hilda], true)))
      .toEqual(["Attach Binding Mochi to 2nd Benched N's Zorua", 'Hilda; you get Switch', plan[0].text]);
  });
  it('leaves a plain name as it is when it could mean either copy', () => {
    const plan = ['Munkidori: Adrena-Brain moves 3 damage counters from Budew to Duskull', 'Attach Basic Water Energy to Benched Munkidori'];
    const board = ['Budew', 'Munkidori', 'Munkidori'];
    expect(texts(orderLine(steps(plan), ['Basic Water Energy'], board, [], true))).toEqual(plan);
  });
  it('attaches the Energy that pays a Retreat Cost before the retreat', () => {
    const plan = [{ text: 'Attach Basic Water Energy to Active Froakie' }, { text: "Retreat Active Froakie for N's Zorua", discards: ['Basic Water Energy'] }];
    const hilda: Find = { by: 'Hilda', ability: false, gains: ['Basic Water Energy'], lost: [] };
    expect(texts(orderLine(plan, ['Hilda'], ['Froakie', 'Froakie', "N's Zorua"], [hilda], true))).toEqual(['Hilda; you get Basic Water Energy', ...plan.map(p => p.text)]);
  });
  it('attacks with the copy that got the Energy, as the line plays on the board', () => {
    // The third line of turn 3 from the other side of the same game.
    const a = reviewOk(log, '', true);
    const lines = a.reviews.find(r => r.turn === 3)!.alternatives.filter(x => x.plan.some(p => /N's Zorua uses Scratch/.test(p.text)));
    expect(lines.length).toBeGreaterThan(0);
    for (const x of lines) {
      const played = playLine(a.snaps[0], x.plan, a.user, a.opponent, x.highlight, a.k, a.snaps);
      expect(played.at(-1)!.board.sides[a.user].active).toMatchObject({ name: "N's Zorua", energy: ['Basic Darkness Energy'] });
    }
  });
  it('uses a once-per-turn draw Ability once per copy in play', () => {
    const quick = (gains: string[]): Find => ({ by: 'Quick Search', user: 'Pidgeot ex', ability: true, gains, lost: [] });
    const plan = steps(['Bench Pidgey', 'Bench Charmander']);
    expect(orderLine(plan, [], ['Pidgeot ex'], [quick(['Pidgey']), quick(['Charmander'])], true)).toBeNull();
    expect(texts(orderLine(plan, [], ['Pidgeot ex', 'Pidgeot ex'], [quick(['Pidgey']), quick(['Charmander'])], true))).toHaveLength(4);
  });

  it("drops a line that uses a Supporter's draw while playing another Supporter", () => {
    const plan = steps(['Bench Teal Mask Ogerpon ex']);
    expect(orderLine(plan, ['Judge'], ['Mega Venusaur ex'], [judge], false)).toBeNull();
  });

  it("drops a line that uses an Ability's draw without using the Ability", () => {
    const plan = steps(['Bench Teal Mask Ogerpon']);
    expect(orderLine(plan, ['Basic Grass Energy'], ['Teal Mask Ogerpon ex'], [dance], true)).toBeNull();
    const withDance = steps(['Teal Mask Ogerpon ex: Teal Dance (Basic Grass Energy to Teal Mask Ogerpon ex)', 'Bench Teal Mask Ogerpon']);
    expect(texts(orderLine(withDance.reverse(), ['Basic Grass Energy'], ['Teal Mask Ogerpon ex'], [dance], true))).toEqual([
      'Teal Mask Ogerpon ex: Teal Dance (Basic Grass Energy to Teal Mask Ogerpon ex); you get Teal Mask Ogerpon',
      'Bench Teal Mask Ogerpon',
    ]);
  });
});

describe('lineHand', () => {
  const lillie: Find = { by: "Lillie's Determination", ability: false, gains: ['Judge', 'Iono'], lost: [], wipes: 'deck', sent: ['Bulbasaur'] };
  const held = (plan: Parameters<typeof lineHand>[0], start: string[], finds: Find[] = [], o: Partial<Parameters<typeof lineHand>[4]> = {}, mons = ['Dunsparce']) =>
    lineHand(plan, start, mons, finds, { supporter: true, ...o });

  it('takes out every card the line plays, whether or not it is still in play', () => {
    const plan = steps(['Bench Duskull', 'Evolve Duskull into Dusclops', 'Dusclops: Cursed Blast puts 5 damage counters on Mew ex (Dusclops is Knocked Out: they take 1 Prize card)',
      'Attach Mist Energy to Dunsparce', 'Retreat Dunsparce for Duskull']);
    expect(held(plan, ['Duskull', 'Duskull', 'Dusclops', 'Mist Energy', 'Switch']).hand).toEqual(['Duskull', 'Switch']);
  });

  it("ends the turn with the player's draws the line doesn't show, and keeps what the line didn't play in the deck they shuffled", () => {
    const h = held(steps(['Attach Mist Energy to Dunsparce']), ['Bulbasaur', 'Mist Energy', "Lillie's Determination"], [{ ...lillie, sent: ['Mist Energy'] }]);
    expect(h).toEqual({ hand: ['Judge', 'Iono'], shown: ['Bulbasaur', "Lillie's Determination"], unshown: ["Lillie's Determination"], deckBack: ['Bulbasaur'], deckOut: ['Mist Energy'] });
  });

  it("keeps its first hand, and leaves the player's draw in the deck, when it plays another Supporter", () => {
    const h = held(steps(["Boss's Orders on Mew ex"]), ['Bulbasaur', "Boss's Orders", "Lillie's Determination"], [lillie], { supporter: false });
    expect(h.hand).toEqual(['Bulbasaur', "Lillie's Determination"]);
    expect(h.deckBack).toEqual(['Judge', 'Iono']);
    expect(h.deckOut).toEqual(['Bulbasaur']);
  });

  it("doesn't draw with an Ability whose Pokémon the line never brings in, or that took its Pokémon out of play", () => {
    const flip: Find = { by: 'Flip the Script', user: 'Fezandipiti ex', ability: true, gains: ['Iono'], lost: [] };
    expect(held([], ['Fezandipiti ex'], [flip]).hand).toEqual(['Fezandipiti ex']);
    expect(held(steps(['Bench Fezandipiti ex']), ['Fezandipiti ex'], [flip]).hand).toEqual(['Iono']);
    const run: Find = { by: 'Run Away Draw', user: 'Dudunsparce', ability: true, gains: ['Iono'], lost: [], leaves: true };
    expect(held([], [], [run], {}, ['Dudunsparce'])).toMatchObject({ hand: [], deckBack: ['Iono'] });
  });

  it("holds the line's Prize cards, less one it attached after taking it", () => {
    const plan = steps(['Attach Mist Energy (from the Prize card just taken) to Dunsparce']);
    expect(held(plan, ['Switch'], [], { prizes: ['Mist Energy', 'Iono'] }).hand).toEqual(['Switch', 'Iono']);
  });

  // a6dd1fce, the other side's turn 8: the player healed the Mega Froslass ex with the Energy, the line the one without.
  it("gets no Energy from Wally's Compassion on a copy that has none, whatever the player's own got", () => {
    const own: Find = { by: "Wally's Compassion", ability: false, gains: ['Basic Water Energy'], lost: [], recovered: ['Basic Water Energy'] };
    const heal = { text: "Wally's Compassion: heal all damage from Benched Mega Froslass ex; its Energy goes to your hand", returns: { to: 'hand' as const, cards: [] as string[] } };
    const board = ['Mega Froslass ex', 'Mega Froslass ex', 'Shaymin'];
    expect(held([heal], ["Wally's Compassion"], [own], {}, board).hand).toEqual([]);
    const plan = [heal, ...steps(['Attach Basic Water Energy to Shaymin'])];
    expect(orderLine(plan, ["Wally's Compassion"], board, [own], true)).toBeNull();
    // Nor by playing it off the page: the Energy is still on the Pokémon on the line's board.
    expect(orderLine([plan[1]], ["Wally's Compassion"], board, [own], true)).toBeNull();
    expect(held([], ["Wally's Compassion"], [own], {}, board).hand).toEqual(["Wally's Compassion"]);
    const active = { text: heal.text.replace('Benched', 'Active'), returns: { to: 'hand' as const, cards: ['Basic Water Energy'] } };
    expect(texts(orderLine([active, plan[1]], ["Wally's Compassion"], board, [own], true))).toEqual([active.text, plan[1].text]);
  });

  it("attaches to a Pokémon Wally's Compassion heals only after the heal", () => {
    const plan = [{ text: "Wally's Compassion: heal all damage from Mega Froslass ex; its Energy goes to your hand", returns: { to: 'hand' as const, cards: [] as string[] } }, ...steps(['Attach Basic Water Energy to Mega Froslass ex'])];
    const errand: Find = { by: 'Run Errand', user: 'Mega Kangaskhan ex', ability: true, gains: ["Wally's Compassion"], lost: [] };
    expect(texts(orderLine(plan, ['Basic Water Energy'], ['Mega Kangaskhan ex', 'Mega Froslass ex'], [errand], true))!.slice(-2)).toEqual(plan.map(p => p.text));
  });

  it('counts a card returned to the hand, and a discard paid with a card found later', () => {
    const wally = { text: "Wally's Compassion: heal all damage from Mega Lopunny ex; its Energy goes to your hand", returns: { to: 'hand' as const, cards: ['Mist Energy'] } };
    expect(held([wally], ["Wally's Compassion"], [], {}, ['Mega Lopunny ex']).hand).toEqual(['Mist Energy']);
    const ball: Find = { by: 'Ultra Ball', ability: false, gains: ['Mew ex'], lost: ['Unown', 'Iono'] };
    const errand: Find = { by: 'Run Errand', user: 'Mega Kangaskhan ex', ability: true, gains: ['Judge', 'Iono'], lost: [] };
    const h = held(steps(['Ultra Ball; you get Mew ex (Unown, Iono went to the discard pile)', 'Bench Mew ex']), ['Ultra Ball', 'Unown'], [errand, ball], {}, ['Mega Kangaskhan ex']);
    expect(h.hand).toEqual(['Judge']);
  });

  // realLog1 turn 2: the line's Petrel finds another card than the player's did, and they hold a second Petrel.
  it('plays one Supporter: a second copy never makes the draw of the first', () => {
    const petrel: Find = { by: "Team Rocket's Petrel", ability: false, gains: ["Lisia's Appeal"], lost: [] };
    const start = ["Team Rocket's Petrel", "Team Rocket's Petrel"];
    const search = "Team Rocket's Petrel: search your deck for Energy Switch";
    expect(held(steps([search]), start, [petrel]).hand).toEqual(["Team Rocket's Petrel", 'Energy Switch']);
    expect(orderLine(steps([search, "Lisia's Appeal on Mew ex"]), start, [], [petrel], true)).toBeNull();
  });

  // realLog3, the opponent's turn 4: they took back Energy they had paid to retreat.
  it("takes a card back from the discard pile only when the line's own has it", () => {
    const energy = 'Basic Fighting Energy';
    const stretcher: Find = { by: 'Night Stretcher', ability: false, gains: [energy], lost: [], recovered: [energy], fromDiscard: [energy] };
    const start = ['Night Stretcher', energy];
    expect(held(steps(['Pass']), start, [stretcher]).hand).toEqual(start);
    expect(held(steps(['Pass']), start, [stretcher], { discard: [energy] }).hand).toEqual([energy, energy]);
    const retreat = { text: 'Retreat Riolu for Dunsparce', discards: [energy] };
    expect(held([retreat], start, [stretcher]).hand).toEqual([energy, energy]);
    // An Energy the line attaches from the discard pile isn't there to take back.
    const patch = { text: `Wondrous Patch: Basic Psychic Energy to Dunsparce` };
    const psychic: Find = { ...stretcher, gains: ['Basic Psychic Energy'], recovered: ['Basic Psychic Energy'], fromDiscard: ['Basic Psychic Energy'] };
    expect(held([patch], ['Wondrous Patch', 'Night Stretcher'], [psychic], { discard: ['Basic Psychic Energy'] }).hand).toEqual(['Night Stretcher']);
    // Nor can a line play what it couldn't take back.
    const attach = { text: `Attach ${energy} to Dunsparce` };
    expect(orderLine([attach], ['Night Stretcher'], ['Dunsparce'], [stretcher], true)).toBeNull();
    expect(texts(orderLine([attach], ['Night Stretcher'], ['Dunsparce'], [stretcher], true, [energy]))).toEqual([`Night Stretcher; you get ${energy}`, attach.text]);
    expect(texts(orderLine([retreat, attach], ['Night Stretcher'], ['Riolu', 'Dunsparce'], [stretcher], true))).toEqual([retreat.text, `Night Stretcher; you get ${energy}`, attach.text]);
  });

  // realLog3, the opponent's turn 9: a Fighting Gong before their Lillie's Determination, which drew another.
  it("doesn't make a draw from before the player's hand shuffle again after it", () => {
    const gong: Find = { by: 'Fighting Gong', ability: false, gains: ['Riolu'], lost: [] };
    const draw: Find = { ...lillie, gains: ['Fighting Gong', 'Bulbasaur'], sent: ['Riolu'] };
    const plan = steps(["Lillie's Determination; you get Fighting Gong, Bulbasaur (your hand went into your deck first)", 'Bench Bulbasaur']);
    expect(held(plan, ["Lillie's Determination", 'Fighting Gong'], [gong, draw]).hand).toEqual(['Fighting Gong']);
  });

  it('takes out the Energy an Ability discards from the hand as its price', () => {
    const plan = steps(['Mega Greninja ex: Mortal Shuriken puts 6 damage counters on Mew ex (discarding a Basic Water Energy from your hand)']);
    expect(held(plan, ['Basic Water Energy', 'Iono'], [], {}, ['Mega Greninja ex']).hand).toEqual(['Iono']);
  });
});

it('plays a written-in draw on the mat: the hand goes back, the named cards come in', () => {
  const me = { name: 'me', active: null, bench: [], prizesLeft: 6, handKnown: ['Bulbasaur', 'Judge'], handUnknown: 0, deck: 30, discard: [], seen: {}, prizeCardsSeen: [], supporterPlayed: false, energyAttached: false };
  const op = { ...me, name: 'op', handKnown: [] };
  const board: Snapshot = { eventIdx: 0, turn: 3, seq: 5, turnPlayer: 'me', sides: { me, op } };
  const text = 'Judge; you get Teal Mask Ogerpon ex, Basic Grass Energy (your hand went into your deck first)';
  expect(splitFound(text)).toEqual({ text: 'Judge', found: ['Teal Mask Ogerpon ex', 'Basic Grass Energy'], wipes: 'deck', lost: [] });
  const r = applyStep(board, text, 'me', 'op', undefined);
  expect(r.board.sides.me.handKnown).toEqual(['Teal Mask Ogerpon ex', 'Basic Grass Energy']);
  expect(r.board.sides.me.discard).toEqual(['Judge']);
  expect(r.board.sides.me.deck).toBe(29); // Bulbasaur back in, two drawn
  expect(r.fx).toMatchObject({ kind: 'card', card: 'Judge' });
});

it("sends the hand to the discard pile for Professor's Research, and to the deck for Iono", () => {
  const me = { name: 'me', active: null, bench: [], prizesLeft: 6, handKnown: ['Bulbasaur', "Professor's Research"], handUnknown: 0, deck: 30, discard: [], seen: {}, prizeCardsSeen: [], supporterPlayed: false, energyAttached: false };
  const board: Snapshot = { eventIdx: 0, turn: 3, seq: 5, turnPlayer: 'me', sides: { me, op: { ...me, name: 'op', handKnown: [] } } };
  const r = applyStep(board, "Professor's Research; you get A, B (your hand went to the discard pile first)", 'me', 'op', undefined);
  expect(r.board.sides.me.discard).toEqual(["Professor's Research", 'Bulbasaur']);
  expect(r.board.sides.me.deck).toBe(28);
  expect(r.board.sides.me.handKnown).toEqual(['A', 'B']);
});

it('reads which Supporters reset the hand before their draw', () => {
  // turnFinds on two one-event "turns": the hand before and after each card.
  const run = (card: string, before: string[], after: string[]) => {
    const evs = [{ idx: 0, kind: 'playTrainer', player: 'me', card }] as never;
    const sn = { sides: { me: { active: null, bench: [], discard: [] } } } as never;
    return withCardIds({}, () => turnFinds(evs, [sn, sn], 'me', 0, 0, i => (i === 0 ? before : after))[0]);
  };
  expect(run('Iono', ['Iono', 'Rare Candy'], ['A', 'Rare Candy'])).toMatchObject({ wipes: 'deck', gains: ['A', 'Rare Candy'] });
  expect(run("Professor's Research", ["Professor's Research", 'X'], ['A', 'B'])).toMatchObject({ wipes: 'discard' });
  // Special Red Card shuffles the opponent's hand, not the player's.
  expect(run('Special Red Card', ['Special Red Card', "N's Zekrom"], ["N's Zekrom"])).toMatchObject({ gains: [], lost: [] });
  expect(run('Special Red Card', ['Special Red Card', "N's Zekrom"], ["N's Zekrom"]).wipes).toBeUndefined();
  // Amarys discards the hand only at the end of the turn, if it is still big: the cards held stay held.
  const amarys = run('Amarys', ['Amarys', 'Ivysaur'], ['Ivysaur', 'A', 'B', 'C', 'D']);
  expect(amarys.wipes).toBeUndefined();
  expect(amarys.gains).toEqual(['A', 'B', 'C', 'D']);
});
