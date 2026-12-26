import { readFileSync } from 'node:fs';
import { renderToString } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import type { Analysis } from '../analyze';
import type { PlanStep, TurnReview } from '../policy';
import { withCardIds } from '../cards';
import { halfTurns, playedEvents } from '../summary';
import { playLine, playOwnLine } from '../../components/lineSteps';
import { lineDiff } from '../../components/lineDiff';
import { WhyBetter } from '../../components/Talk';
import { reviewOk } from './reviewed';

// A Mega Greninja ex deck against Dragapult ex. On turn 2 the player retreated into Budew for Itchy Pollen; the engine's
// line makes the same draws and plays, then retreats into Frogadier.
const a = reviewOk(readFileSync(new URL('../../sample/realLogItchyPollen.txt', import.meta.url), 'utf8'));

function diffOf(g: Analysis, turn: number, plan?: PlanStep[]): string | null {
  const t = halfTurns(g).find(x => x.mine && x.turn === turn)!;
  const best = g.reviews.find(r => r.seq === t.seq)!.alternatives[0];
  const own = playedEvents(g, t);
  const steps = plan ?? best.plan;
  return withCardIds(g.parsed.cardIds, () => lineDiff({
    own, ownPlayed: playOwnLine(g.snaps, g.parsed.events, own, g.user, g.opponent, t.end),
    plan: steps, planPlayed: playLine(g.snaps[t.start + 2], steps, g.user, g.opponent, best.highlight, g.k, g.snaps),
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
    expect(said).toContain('My line starts after your second Trade, so everything before that, draws included, is the same as yours.');
    expect(said).toContain('From there we both evolve Benched Froakie into Frogadier, attach Basic Water Energy to Frogadier and attach Air Balloon to Meowth ex.');
    expect(said).toContain("The difference: you retreated Meowth ex for Budew and used Budew's Itchy Pollen on Drakloak; I'd retreat Meowth ex for Frogadier and use Frogadier's Aqua Edge on Drakloak.");
  });

  it('never gives the order of the same plays as a difference', () => {
    expect(diffOf(a, 2, [
      start(2), { text: 'Attach Air Balloon to Meowth ex' }, { text: 'Attach Basic Water Energy to Froakie' }, { text: 'Evolve Froakie into Frogadier' },
      { text: 'Retreat Meowth ex for Budew' }, { text: 'Budew uses Itchy Pollen for 10 on Drakloak' },
    ])).toContain('The difference: you attached Basic Water Energy to Frogadier; I\'d attach Basic Water Energy to Froakie.');
    expect(diffOf(a, 2, [
      start(2), { text: 'Attach Air Balloon to Meowth ex' }, { text: 'Evolve Froakie into Frogadier' }, { text: 'Attach Basic Water Energy to Frogadier' },
      { text: 'Retreat Meowth ex for Budew' }, { text: 'Budew uses Itchy Pollen for 10 on Drakloak' },
    ])).toBeNull();
  });

  it('names a play the turn left out, and what a shared attack does besides', () => {
    const said = diffOf(a, 4, [start(4), { text: 'Attach Basic Water Energy to Active Mega Greninja ex' }, { text: 'Mega Greninja ex uses Ninja Spinner for 200 on Dragapult ex, Knocking it Out, putting Basic Water Energy back into your hand' }]);
    expect(said).toContain('(mine putting Basic Water Energy back into your hand)');
    expect(said).toContain("The difference: I'd attach Basic Water Energy to Active Mega Greninja ex, and you didn't.");
  });

  it('leaves out draws the engine\'s line has no need of, but not a Supporter it plays another instead of', () => {
    const rest: PlanStep[] = [{ text: "Bench N's Zorua" }];
    expect(diffOf(a, 3, [start(3), ...rest])).not.toContain("Lillie's Determination");
    expect(diffOf(a, 3, [start(3), ...rest, { text: 'Judge: their hand becomes 4 new cards (their gust odds 46% → 35%)' }])).toContain("played Lillie's Determination");
  });

  it('says nothing when it can\'t read a step or compare its details', () => {
    expect(diffOf(a, 2, [start(2), { text: 'Something new the engine says' }])).toBeNull();
    // Both play it, and what it searched out can differ.
    expect(diffOf(a, 1, [{ text: "Poké Pad: search your deck for N's Zorua" }])).toBeNull();
  });
});

describe('Rotom on why a line is better', () => {
  const r = a.reviews.find(x => x.turn === 2)!;
  const html = (review: TurnReview, diff?: string | null) => renderToString(<WhyBetter review={review} diff={diff} />).replace(/<!-- -->/g, '').replace(/&#x27;/g, "'");
  it('keeps the line\'s own reason when the draw check\'s sentence took its place', () => {
    expect(r.lineReason).toBe(r.reason);
    const checked = { ...r, reason: "Lillie's Determination was a good choice before the draw." };
    const said = html(checked, 'The difference: this.');
    expect(said.indexOf('The difference: this.')).toBeLessThan(said.indexOf(r.lineReason!));
    expect(said.indexOf(r.lineReason!)).toBeLessThan(said.indexOf("Lillie's Determination was a good choice"));
    // The draw check's own line isn't the one lineReason is about.
    expect(html(checked, undefined)).not.toContain(r.lineReason!);
    // Without the draw check the reason is already said beside the scores.
    expect(html(r, 'The difference: this.')).not.toContain(r.lineReason!);
  });
  it('says where the player\'s turn is ahead too', () => {
    expect(html({ ...r, engineTerms: { ...r.engineTerms, added: 0 }, actualTerms: { ...r.actualTerms, added: 100 } }, null)).toContain('Where yours is ahead: <span><b>Item lock</b> (0 vs your 100)');
  });
});
