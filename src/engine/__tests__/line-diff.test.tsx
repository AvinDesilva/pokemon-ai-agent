import { readFileSync } from 'node:fs';
import { renderToString } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import type { Analysis } from '../analyze';
import type { PlanStep, TurnReview } from '../policy';
import { withCardIds } from '../cards';
import { halfTurns, playedEvents } from '../summary';
import { turnStartSnap, type LogEvent } from '../parser';
import { offeredFirst, recommended } from '../../components/lineNames';
import { playLine, playOwnLine, type PlayStep } from '../../components/lineSteps';
import { lineDiff, type LineDiff } from '../../components/lineDiff';
import { WhyBetter } from '../../components/Talk';
import { reviewOk } from './reviewed';

// A Mega Greninja ex deck against Dragapult ex. On turn 2 the player retreated into Budew for Itchy Pollen; the engine's
// line makes the same draws and plays, then retreats into Frogadier.
const a = reviewOk(readFileSync(new URL('../../sample/realLogItchyPollen.txt', import.meta.url), 'utf8'));

function diffOf(g: Analysis, turn: number, plan?: PlanStep[]): LineDiff | null {
  const t = halfTurns(g).find(x => x.mine && x.turn === turn)!;
  const best = g.reviews.find(r => r.seq === t.seq)!.alternatives[0];
  const own = playedEvents(g, t);
  const steps = plan ?? best.plan;
  return withCardIds(g.parsed.cardIds, () => lineDiff({
    own, ownPlayed: playOwnLine(g.snaps, g.parsed.events, own, g.user, g.opponent, t.end),
    plan: steps, planPlayed: playLine(g.snaps[turnStartSnap(g.parsed.events, t.start, g.user)], steps, g.user, g.opponent, best.highlight, g.k, g.snaps),
    events: g.parsed.events, me: g.user,
  }));
}
const start = (turn: number) => a.reviews.find(r => r.turn === turn)!.alternatives[0].plan[0];

describe('where the engine\'s line parts from the player\'s turn', () => {
  it('says the draws are the same and names the one choice that differs', () => {
    const said = diffOf(a, 2, [
      start(2), { text: 'Evolve Benched Froakie into Frogadier' }, { text: 'Attach Basic Water Energy to Frogadier' }, { text: 'Attach Air Balloon to Meowth ex' },
      { text: 'Retreat Meowth ex for Frogadier' }, { text: 'Frogadier uses Aqua Edge for 50 on Drakloak' },
    ]);
    expect(said).toEqual({
      after: 'your second Trade',
      both: ['Evolve Benched Froakie into Frogadier', 'Attach Basic Water Energy to Frogadier', 'Attach Air Balloon to Meowth ex'],
      yours: ['Retreat Meowth ex for Budew', "Use Budew's Itchy Pollen on Drakloak"],
      mine: ['Retreat Meowth ex for Frogadier', "Use Frogadier's Aqua Edge on Drakloak"],
    });
  });

  it('never gives the order of the same plays as a difference', () => {
    const rest = [{ text: 'Retreat Meowth ex for Budew' }, { text: 'Budew uses Itchy Pollen for 10 on Drakloak' }];
    const balloon = { text: 'Attach Air Balloon to Meowth ex' };
    expect(diffOf(a, 2, [start(2), balloon, { text: 'Evolve Froakie into Frogadier' }, { text: 'Attach Basic Water Energy to Frogadier' }, ...rest])).toBeNull();
    // The Energy goes on before the evolution, under the Pokémon's old name.
    expect(diffOf(a, 2, [start(2), balloon, { text: 'Attach Basic Water Energy to Froakie' }, { text: 'Evolve Froakie into Frogadier' }, ...rest])).toBeNull();
  });

  it('counts the Pokémon a search put onto the Bench as benched', () => {
    // The player's Buddy-Buddy Poffin found Froakie and N's Zorua, and their Poké Pad another N's Zorua.
    expect(diffOf(a, 1, [{ text: "Bench N's Zorua" }, { text: 'Bench Froakie' }, { text: 'Attach Basic Water Energy to Meowth ex' }])).toMatchObject({
      both: ["Bench N's Zorua", 'Bench Froakie'], yours: ['Attach Basic Water Energy to Froakie', "Bench N's Zorua"], mine: ['Attach Basic Water Energy to Meowth ex'], drew: true,
    });
  });

  it('tells a retreat into another copy of the same Pokémon apart', () => {
    const mon = (uid: number, name: string) => ({ uid, name, line: [name], energy: [], tools: [], damage: 0 });
    const board = (active: number) => ({ sides: { me: { active: mon(active, active === 1 ? 'Budew' : 'Dreepy'), bench: [mon(2, 'Dreepy'), mon(3, 'Dreepy')].filter(m => m.uid !== active) } } });
    const step = (up: number) => ({ board: board(up), fx: { kind: 'switch', to: up, label: 'Switch' } }) as unknown as PlayStep;
    const events = [{ idx: 0, kind: 'attach', player: 'me', card: 'Air Balloon', target: 'Budew' }, { idx: 1, kind: 'retreat', player: 'me', card: 'Budew' }] as unknown as LogEvent[];
    const own = [{ text: '', idx: 0 }, { text: '', idx: 1 }];
    const ownPlayed = [{ board: board(1), fx: { kind: 'tool', to: 1, label: 'Tool' } } as unknown as PlayStep, step(2)];
    const d = (label: string, up: number) => lineDiff({ own, ownPlayed, plan: [{ text: 'Attach Air Balloon to Budew' }, { text: `Retreat Budew for ${label}` }], planPlayed: [ownPlayed[0], step(up)], events, me: 'me' });
    expect(d('Benched Dreepy', 2)).toBeNull();
    expect(d('2nd Benched Dreepy', 3)).toMatchObject({ yours: ['Retreat Budew for Benched Dreepy'], mine: ['Retreat Budew for 2nd Benched Dreepy'] });
  });

  it('names a play the turn left out, and what a shared attack does besides', () => {
    const said = diffOf(a, 4, [start(4), { text: 'Attach Basic Water Energy to Active Mega Greninja ex' }, { text: 'Mega Greninja ex uses Ninja Spinner for 200 on Dragapult ex, Knocking it Out, putting Basic Water Energy back into your hand' }]);
    expect(said?.both.at(-1)).toMatch(/, mine putting Basic Water Energy back into your hand$/);
    expect(said).toMatchObject({ yours: ['Put Neo Upper Energy back into your hand'], mine: ['Attach Basic Water Energy to Active Mega Greninja ex'] });
  });

  it('leaves out draws the engine\'s line has no need of, but not a Supporter it plays another instead of', () => {
    const rest: PlanStep[] = [{ text: "Bench N's Zorua" }];
    expect(diffOf(a, 3, [start(3), ...rest])!.yours).not.toContain("Play Lillie's Determination");
    expect(diffOf(a, 3, [start(3), ...rest, { text: 'Judge: their hand becomes 4 new cards (their gust odds 46% → 35%)' }])!.yours).toContain("Play Lillie's Determination");
  });

  it('says nothing when it can\'t read a step or compare its details', () => {
    expect(diffOf(a, 2, [start(2), { text: 'Something new the engine says' }])).toBeNull();
    // Both play it, and what it searched out can differ.
    expect(diffOf(a, 1, [{ text: "Poké Pad: search your deck for N's Zorua" }])).toBeNull();
  });
});

describe('Rotom on why a line is better', () => {
  const r = a.reviews.find(x => x.turn === 2)!;
  const d: LineDiff = { after: 'your second Trade', both: ['Bench Budew'], yours: ['Attack with Budew'], mine: ['Attack with Frogadier'] };
  const html = (review: TurnReview, diff?: LineDiff | null) => renderToString(<WhyBetter review={review} diff={diff} />).replace(/<!-- -->/g, '').replace(/&#x27;/g, "'");
  const checked = { ...r, reason: "Lillie's Determination was a good choice before the draw. Trade 1: draw 2. The choice cost nothing. Trade 2: draw 2." };

  it('sets the two lines side by side, then says what it changes', () => {
    const said = html(checked, d);
    expect(said).toMatch(/You<\/h4><ul><li>Attack with Budew<.*My line<\/h4><ul><li>Attack with Frogadier</);
    expect(said).toContain('Everything up to your second Trade, draws included');
    expect(said.indexOf('Attack with Budew')).toBeLessThan(said.indexOf(r.lineReason!));
  });
  it('gives the line\'s own reason, and folds the draw check away a stage at a time', () => {
    const said = html(checked, d);
    expect(said).toMatch(/<summary>About your draws<\/summary><ul><li>Lillie's Determination was a good choice before the draw\.<\/li><li>Trade 1: draw 2\. The choice cost nothing\.<\/li><li>Trade 2: draw 2\.<\/li>/);
    // The draw check's own line isn't the one lineReason is about.
    expect(html(checked, undefined)).not.toContain(r.lineReason!);
    // Without the draw check there is one reason, said once.
    expect(html(r, d).split(r.lineReason!)).toHaveLength(2);
  });
  it('lists the points where either side is ahead, without the ones that hardly differ', () => {
    const said = html({ ...r, engineTerms: { ...r.engineTerms, added: 0, bench: 40 }, actualTerms: { ...r.actualTerms, added: 100, bench: 41 } }, null);
    expect(said).toContain('Item lock</th><td class="ahead">100</td><td class="">0</td>');
    expect(said).not.toContain('Bench</th>');
  });
  it('knows when the draw check recommends another line than the engine\'s best', () => {
    expect(recommended(r, r.alternatives[0].plan)).toBe(true);
    expect(recommended({ ...r, plan: r.alternatives[1].plan }, r.alternatives[0].plan)).toBe(false);
  });
});

describe('an attack that takes Energy back (Ninja Spinner, Mega Greninja ex game, turn 5)', () => {
  const g = reviewOk(readFileSync(new URL('./fixtures/mega-greninja-kangaskhan.txt', import.meta.url), 'utf8'));
  const plan = (step: string) => [g.reviews.find(r => r.turn === 5)!.alternatives.find(x => /second Trade/.test(x.plan[0].text))!.plan[0], { text: step }];
  const spin = "Mega Greninja ex uses Ninja Spinner for 240 on Ethan's Ho-Oh ex, Knocking it Out";

  it('says that only the player put the Energy back into their hand', () => {
    const said = diffOf(g, 5, plan(spin))!;
    expect(said.both).toEqual(["Use Mega Greninja ex's Ninja Spinner on Ethan's Ho-Oh ex"]);
    expect(said.yours).toEqual(['Put Neo Upper Energy back into your hand']);
    expect(said.mine).toEqual(['Keep Neo Upper Energy attached']);
  });

  it('puts the line the rating recommends first, though it was not the best of the first pass', () => {
    const r = g.reviews.find(x => x.turn === 5)!;
    const last = r.alternatives.length - 1;
    const rows = [{ key: 'you', name: '', rest: '', accuracy: 100, label: r.label, yours: true }, ...r.alternatives.map((x, i) => ({ key: `e${i}`, name: '', rest: '', accuracy: 90, label: x.label, plan: x.plan }))];
    expect(last).toBeGreaterThan(0);
    const said = { ...r, engineBetter: true, plan: r.alternatives[last].plan };
    expect(offeredFirst(said, rows).map(x => x.key)).toEqual([`e${last}`, 'you', ...r.alternatives.slice(0, -1).map((_, i) => `e${i}`)]);
    expect(offeredFirst({ ...said, engineBetter: false }, rows)).toBe(rows);
  });

  it('finds no difference when both take it back', () => {
    expect(diffOf(g, 5, plan(`${spin}, putting Neo Upper Energy back into your hand`))).toBeNull();
  });
});
