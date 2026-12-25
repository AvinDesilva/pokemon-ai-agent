// The split screen that plays your turn next to one of the engine's lines (components/Compare.tsx).
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { analyze } from '../analyze';
import { halfTurns, playedEvents } from '../summary';
import { SAMPLE_LOG } from '../../sample/sampleLog';
import { bothDone, stepBoth } from '../../components/compareSteps';
import { CompareView } from '../../components/Compare';
import type { Row } from '../../components/talkScenes';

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
    expect(html.match(/class="mat"/g)).toHaveLength(2);
    const [yours, engines] = html.split('compare-half engines');
    expect(yours).toContain('aria-label="You"');
    expect(engines).toContain('aria-label="Engine"');
    expect(yours.match(/step-btn/g)).toHaveLength(own.length);
    expect(engines.match(/step-btn/g)).toHaveLength(r.alternatives[0].plan.length);
  });
  it('gives each half a strip of its intro and steps, to read back and ahead', () => {
    const [yours] = draw(own).split('compare-half engines');
    expect(yours.match(/class="strip-step /g)).toHaveLength(own.length + 1);
    // Before the first step the intro is the current one, with the steps to come after it.
    expect(yours).toContain('class="strip-step current"');
    expect(yours.match(/class="strip-step next"/g)).toHaveLength(own.length);
  });
  it('shows the board as you left it when you played nothing', () => {
    expect(draw([])).toContain('You didn&#x27;t play anything');
  });
});
