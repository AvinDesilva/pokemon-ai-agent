// The split screen that plays your turn next to one of the engine's lines (components/Compare.tsx).
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { analyze } from '../analyze';
import { halfTurns, playedEvents } from '../summary';
import { SAMPLE_LOG } from '../../sample/sampleLog';
import { bothDone, playedBefore, startText, splitAt, stepBoth } from '../../components/compareSteps';
import { CompareView } from '../../components/Compare';
import { playLine, playOwnLine } from '../../components/lineSteps';
import { turnDraw } from '../parser';
import { ReviewCard } from '../../components/Panels';
import type { LogEvent } from '../parser';
import { Mat } from '../../components/Mat';
import { k, mon, side, snap } from './board';
import { reviewOk, realLog } from './reviewed';
import type { Row } from '../../components/talkScenes';

// Whole games: seconds each on a busy CI runner, over the 5 s default (2026-12-30).
vi.setConfig({ testTimeout: 30_000 });

describe('stepping both lines', () => {
  const n = { mine: 2, engine: 4 };
  it('keeps them on the same step, and the shorter line waits on its last board', () => {
    let at = { mine: -1, engine: -1 };
    const seen = [at];
    while (!bothDone(at, n)) { at = stepBoth(at, 1, n); seen.push(at); }
    expect(seen.map(p => [p.mine, p.engine])).toEqual([[-1, -1], [0, 0], [1, 1], [1, 2], [1, 3]]);
  });
  it('steps back from the line further along, and never before the start', () => {
    expect(stepBoth({ mine: 1, engine: 3 }, -1, n)).toEqual({ mine: 1, engine: 2 });
    expect(stepBoth({ mine: 1, engine: 2 }, -1, n)).toEqual({ mine: 1, engine: 1 });
    expect(stepBoth({ mine: -1, engine: -1 }, -1, n)).toEqual({ mine: -1, engine: -1 });
  });
  it('brings back a line that was stepped by itself', () => {
    expect(stepBoth({ mine: -1, engine: 2 }, 1, n)).toEqual({ mine: 1, engine: 3 });
  });
  it('handles a line with no steps (you passed)', () => {
    expect(stepBoth({ mine: -1, engine: -1 }, 1, { mine: 0, engine: 1 })).toEqual({ mine: -1, engine: 0 });
    expect(bothDone({ mine: -1, engine: 0 }, { mine: 0, engine: 1 })).toBe(true);
  });
  it('steps on side by side from a split that is further into one line than the other', () => {
    const long = { mine: 6, engine: 4 }, split = { mine: 3, engine: 1 };
    expect(stepBoth(split, 1, long, split)).toEqual({ mine: 4, engine: 2 });
    expect(stepBoth(split, -1, long, split)).toEqual({ mine: 2, engine: 0 });
    // From the start, the engine's line waits until yours has caught up with where it begins.
    let at = { mine: -1, engine: -1 };
    const seen: number[][] = [];
    while (!bothDone(at, long)) { at = stepBoth(at, 1, long, split); seen.push([at.mine, at.engine]); }
    expect(seen).toEqual([[0, -1], [1, -1], [2, 0], [3, 1], [4, 2], [5, 3]]);
  });
});

describe('where the two lines split', () => {
  /** Your turn and the engine's top line, as the split screen plays them, and the step each opens on. */
  const opening = (n: 2 | 4, turn: number, swap = false) => {
    const a = reviewOk(realLog(n), '', swap);
    const t = halfTurns(a).find(x => x.mine && x.turn === turn)!;
    const own = playedEvents(a, t);
    const top = a.reviews.find(x => x.seq === t.seq)!.alternatives[0];
    const start = a.snaps[turnDraw(a.parsed.events, t.start, a.user)!.idx + 1];
    const mine = { start: a.snaps[own[0].idx], steps: playOwnLine(a.snaps, a.parsed.events, own, a.user, a.opponent, t.end) };
    const engine = { start, steps: playLine(start, top.plan, a.user, a.opponent, top.highlight, a.k, a.snaps) };
    return { mine, engine, at: splitAt(mine, engine) };
  };
  it('passes the steps both play', () => {
    const { mine, engine, at } = opening(2, 1);
    expect(mine.steps[0].text).toBe('Bench Pecharunt ex');
    expect(engine.steps[0].text).toBe('Bench Pecharunt ex');
    expect(at).toEqual({ mine: 1, engine: 1 });
  });
  it('passes all of your steps that an "After your ..." step covers', () => {
    const { mine, engine, at } = opening(2, 2);
    expect(mine.steps[1].text).toBe("Play Lillie's Determination");
    expect(engine.steps[0].text).toMatch(/^After your Lillie's Determination/);
    // Both then bench Yveltal, which is all the engine's line does: it stays there while yours goes on.
    expect(mine.steps[2].text).toBe('Bench Yveltal');
    expect(engine.steps.map(s => s.text).slice(1)).toEqual(['Bench Yveltal']);
    expect(at).toEqual({ mine: 3, engine: 1 });
  });
  it('is the first step when the lines differ from the start, also in a log with Prize lines before the draw', () => {
    expect(opening(4, 3).at).toEqual({ mine: 0, engine: 0 });
  });
  it('is the start when the lines never part, and the last board of a line that ends first', () => {
    const { mine } = opening(2, 1);
    expect(splitAt(mine, mine)).toEqual({ mine: -1, engine: -1 });
    expect(splitAt(mine, { ...mine, steps: mine.steps.slice(0, 1) })).toEqual({ mine: 1, engine: 0 });
    expect(splitAt({ ...mine, steps: [] }, mine)).toEqual({ mine: -1, engine: 0 });
  });
});

describe('the split screen', () => {
  const a = analyze(SAMPLE_LOG, '');
  if ('error' in a) throw new Error(a.error);
  const t = halfTurns(a).find(x => x.mine && x.turn === 4)!;
  const r = a.reviews.find(x => x.seq === t.seq)!;
  const own = playedEvents(a, t);
  const rows: Row[] = [
    { key: 'you', name: t.move, rest: '', accuracy: r.accuracy, label: r.label, plan: own.map(p => ({ text: p.text })), yours: true },
    ...r.alternatives.map((x, i) => ({ key: `e${i}`, name: `Line ${i}`, rest: '', accuracy: x.accuracy, label: x.label, plan: x.plan, hl: x.highlight })),
  ];
  const draw = (steps: typeof own) => renderToString(<CompareView a={a} t={t} rows={rows} own={steps} engineKey="e0" onClose={() => {}} />).replace(/<!-- -->/g, '');

  it('shows both boards, each with its own steps', () => {
    expect(own.length).toBeGreaterThan(0);
    expect(r.alternatives.length).toBeGreaterThan(0);
    const html = draw(own);
    expect(html.match(/class="mat[ "]/g)).toHaveLength(2);
    const [yours, engines] = html.split('compare-half engines');
    expect(yours).toContain('aria-label="You"');
    expect(engines).toContain('aria-label="Engine"');
    expect(yours.match(/step-btn/g)).toHaveLength(own.length);
    expect(engines.match(/step-btn/g)).toHaveLength(r.alternatives[0].plan.length);
  });
  it('gives each half a strip of its intro and steps, to read back and ahead', () => {
    const [yours] = draw(own).split('compare-half engines');
    expect(yours.match(/class="strip-step /g)).toHaveLength(own.length + 1);
    // It opens on the first step, where this turn and the engine's line already differ, with the steps to come after it.
    expect(yours).toContain('class="strip-step current"');
    expect(yours.match(/class="strip-step past"/g)).toHaveLength(1);
    expect(yours.match(/class="strip-step next"/g)).toHaveLength(own.length - 1);
  });
  it('offers the start of the turn, as it opens on the first step that differs', () => {
    expect(draw(own)).toMatch(/<button class="btn small compare-restart">Start from beginning of turn/);
  });
  it('shows the board as you left it when you played nothing', () => {
    expect(draw([])).toContain('You didn&#x27;t play anything');
  });
});

describe('what the engine\'s line already has on its first board', () => {
  const own = [{ text: "N's Zoroark ex: Trade", idx: 10 }, { text: 'Attach Basic Water Energy to Frogadier', idx: 14 }, { text: "Play Lillie's Determination", idx: 15 }];
  it('lists what you had played before a line from your draw Supporter, or from after a draw', () => {
    expect(playedBefore(own, { from: 15 })).toEqual(["N's Zoroark ex: Trade", 'Attach Basic Water Energy to Frogadier']);
    expect(playedBefore(own, { plan: [{ text: 'After your Trade', from: 14 }, { text: 'Pass' }] })).toEqual(["N's Zoroark ex: Trade"]);
    expect(playedBefore(own, { plan: [{ text: 'Pass' }] })).toEqual([]);
  });
  it('says where the line starts: at the draw it is judged from', () => {
    const events = [{ kind: 'ability', attack: 'Trade' }, { kind: 'playTrainer', card: "Lillie's Determination" }, { kind: 'evolve', card: 'Frogadier' }] as LogEvent[];
    expect(startText(events, 0, ['Bench Budew'])).toBe('just before your Trade');
    expect(startText(events, 1, ['Bench Budew'])).toBe("just before your Lillie's Determination");
    expect(startText(events, 2, ['Bench Budew'])).toBe('partway through your turn');
    expect(startText(events, 0, [])).toBe('the start of the turn');
    expect(startText(events, undefined, [])).toBe('the start of the turn');
  });
  it('says it on the Replay page too', () => {
    const r = { ...reviewOk(SAMPLE_LOG, '').reviews[0], engineBetter: true };
    const card = (before?: string[]) => renderToString(<ReviewCard r={r} before={before} showEngine={false} onToggle={() => {}} onJumpEnd={() => {}} />).replace(/<!-- -->/g, '');
    expect(card(['Attach Basic Water Energy to Frogadier'])).toContain('You had already played: Attach Basic Water Energy to Frogadier');
    expect(card()).not.toContain('You had already played');
  });
  it('says it above the list of steps, and only for a line that starts partway', () => {
    const a = analyze(SAMPLE_LOG, '');
    if ('error' in a) throw new Error(a.error);
    const t = halfTurns(a).find(x => x.mine && x.turn === 4)!;
    const steps = playedEvents(a, t);
    const last = steps[steps.length - 1];
    const html = (from?: number) => renderToString(<CompareView a={a} t={t} own={steps} engineKey="e0" onClose={() => {}} rows={[
      { key: 'you', name: t.move, rest: '', accuracy: 50, label: 'Good', yours: true },
      { key: 'e0', name: 'Line', rest: '', accuracy: 100, label: 'Best', plan: [{ text: 'Pass' }], ...(from === undefined ? {} : { from }) },
    ]} />);
    expect(html(last.idx).split('compare-half engines')[1]).toContain('You had already played:');
    expect(html()).not.toContain('You had already played:');
  });
  it('draws one Neo Upper Energy as 2 Energy on a Stage 2, and as 1 on a Stage 1', () => {
    const board = (name: string) => renderToString(<Mat snap={snap(side('me', mon(name, ['Neo Upper Energy'])), side('opp', mon('Budew')))}
      user="me" opponent="opp" k={k} activeNames={[]} engine={null} />);
    expect(board('Mega Greninja ex').match(/class="pip"/g)).toHaveLength(2);
    expect(board('Mega Greninja ex')).toContain('Neo Upper Energy: provides 2 Energy');
    expect(board('Frogadier').match(/class="pip"/g)).toHaveLength(1);
  });
});
