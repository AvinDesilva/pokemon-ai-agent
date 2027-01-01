// Your turn and one of the engine's lines at the same time, each playing out on its own half of the screen: one above the
// other when the screen is taller than wide, side by side when it's wider (the .compare-view rules in index.css). It
// covers the page, bars included, so both boards get as much room as the screen has.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Analysis } from '../engine/analyze';
import type { Snapshot } from '../engine/game';
import { turnStartSnap } from '../engine/parser';
import type { HalfTurn, PlayedStep } from '../engine/summary';
import type { StepCost } from '../engine/stepCheck';
import { CostMark } from './Talk';
import { HandView, LabelBadge } from './Panels';
import { Mat } from './Mat';
import { PixelIcon } from './PixelIcon';
import { playLine, playOwnLine, STEP_MS, LEAD_MS, type PlayStep } from './lineSteps';
import { bothDone, startText, playedBefore, splitAt, stepBoth, type Pair } from './compareSteps';
import type { Row } from './talkScenes';

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** One line as its half shows it: the board before its first step (and that board's place in the log), then its steps. */
interface Line { row: Row; start: Snapshot; startAt: number; steps: PlayStep[]; intro: string;
  /** What you had already played on the line's first board, when it starts partway through the turn. */
  before?: string[] }

/**
 * The line as a strip that slides as it plays: the step on the board in the middle, the ones before it to its left and the
 * ones to come to its right. Tapping a neighbour moves this half alone there, and tapping the middle one opens or hides the
 * whole list. The line's intro stands before step 1.
 */
function StepStrip({ who, intro, steps, step, onStep, listing, onList }: {
  who: string; intro: string; steps: PlayStep[]; step: number; onStep: (i: number) => void; listing: boolean; onList: () => void;
}) {
  const items = [intro, ...steps.map(s => s.text)];
  const at = step + 1;
  return (
    <div className="compare-strip" role="group" aria-label={`${who}: steps`}>
      <ol style={{ '--at': at } as CSSProperties}>{items.map((text, i) => (
        <li key={i} style={{ '--d': Math.max(-2, Math.min(2, i - at)) } as CSSProperties}>
          {/* Only the step shown and its neighbours take focus: the rest are out of view. */}
          <button type="button" className={`strip-step ${i < at ? 'past' : i > at ? 'next' : 'current'}`} aria-current={i === at ? 'step' : undefined}
            aria-expanded={i === at && steps.length > 0 ? listing : undefined}
            tabIndex={Math.abs(i - at) <= 1 ? 0 : -1} onClick={() => i === at && steps.length > 0 ? onList() : onStep(i - 1)}><span>{text}</span></button>
        </li>
      ))}</ol>
      <span className="sr-only" aria-live="polite">{items[at]}</span>
    </div>
  );
}

function Half({ a, line, who, step, onStep, costs }: {
  a: Analysis; line: Line; who: string; step: number; onStep: (i: number) => void;
  /** What each of the line's steps cost, in the same order (stepCheck.ts): your line only. */
  costs?: (StepCost | undefined)[];
}) {
  const { row, steps, start } = line;
  const shown = step >= 0 ? steps[step] : null;
  const snap = shown?.board ?? start;
  // The whole list of steps is hidden until asked for, from the step count or the step in the middle of the strip.
  const [listing, setListing] = useState(false);
  const half = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const toggle = () => {
    if (!listing) {
      // Standing still while it's read; and a half scrolled down to the hand goes back up, where the list opens.
      onStep(step);
      if (half.current) half.current.scrollTop = 0;
    }
    setListing(!listing);
  };
  // The current step stays in view in the open list.
  useEffect(() => {
    const box = list.current;
    const li = box?.querySelector('li.current') as HTMLElement | null | undefined;
    if (listing && box && li && (li.offsetTop < box.scrollTop || li.offsetTop + li.offsetHeight > box.scrollTop + box.clientHeight)) box.scrollTop = li.offsetTop - box.clientHeight / 2;
  }, [step, listing]);
  // Escape hides the list first, and only the next one closes the split screen.
  useEffect(() => {
    if (!listing) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); setListing(false); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [listing]);
  const hidden = shown ? (shown.at === undefined ? [] : a.hidden[shown.at]) : a.hidden[line.startAt];
  return (
    <section ref={half} className={`compare-half ${row.yours ? 'yours' : 'engines'}`} aria-label={who}>
      <div className="compare-caption">
        <div className="compare-name">
          <b>{who}</b><span className="compare-move">{row.name}</span>
          {steps.length > 0 && (
            <button type="button" className="step-count list-toggle" aria-expanded={listing} aria-label={`${who}: all steps, at ${step + 1} of ${steps.length}`} onClick={toggle}>{step + 1}/{steps.length}</button>
          )}
          {row.accuracy !== null && <span className="compare-score">{row.accuracy}</span>}<LabelBadge label={row.label} small />
        </div>
        <StepStrip who={who} intro={line.intro} steps={steps} step={step} onStep={onStep} listing={listing} onList={toggle} />
      </div>
      <div className="compare-board">
        <Mat snap={snap} user={a.user} opponent={a.opponent} k={a.k} activeNames={[]} engine={shown ? null : row.hl ?? null}
          fx={shown?.fx ?? null} fxKey={`${row.key}-${step}`} before={shown ? (step > 0 ? steps[step - 1].board : start) : undefined} />
      </div>
      <div className="compare-more">
        {snap.sides[a.user] && <HandView side={snap.sides[a.user]} inferred={hidden ?? []} a={a} />}
      </div>
      {steps.length > 0 && (
        <div className="compare-list" ref={list} hidden={!listing}>
          <div className="compare-list-head">
            <span>All steps</span>
            <button type="button" className="btn small" onClick={() => setListing(false)}>Hide list</button>
          </div>
          {!!line.before?.length && <p className="compare-before">You had already played: {line.before.join(' · ')}</p>}
          <ol className="plan playable">{steps.map((s, i) => (
            <li key={i} className={i === step ? 'current' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
              <button type="button" className="step-btn" onClick={() => { onStep(i); setListing(false); }}>{s.text}{costs?.[i] && <> <CostMark step={costs[i]} /></>}</button>
            </li>
          ))}</ol>
        </div>
      )}
    </section>
  );
}

/**
 * The split screen. `rows` are the turn's lines (yours and the engine's), `own` your steps with their log events, and
 * `engineKey` the engine's line to open with; the bar at the bottom changes it, and steps both halves together.
 */
export function CompareView({ a, t, rows, own, engineKey, onClose, costs }: {
  a: Analysis; t: HalfTurn; rows: Row[]; own: PlayedStep[]; engineKey: string; onClose: () => void; costs?: StepCost[];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    // The page behind stays where it is: closing goes back to the same place in Rotom's talk.
    const back = document.activeElement as HTMLElement | null;
    const root = document.documentElement;
    if (!d.open) d.showModal();
    root.classList.add('comparing');
    // Not closed here: its close event would come after React's development double run opened it again, and shut it.
    return () => {
      root.classList.remove('comparing');
      // The reply that opened it is often gone by now (the talk moved on): the first of the replies showing, then.
      const to = back?.isConnected && back !== document.body && !d.contains(back) ? back : document.querySelector<HTMLElement>('.turn-page .talk-reply');
      to?.focus({ preventScroll: true });
    };
  }, []);

  const [key, setKey] = useState(engineKey);
  const alts = useMemo(() => rows.filter(r => !r.yours), [rows]);

  const mine = useMemo<Line | null>(() => {
    const yours = rows.find(r => r.yours);
    if (!yours) return null;
    // With nothing played (you passed), your half shows the board as you left it.
    if (!own.length) return { row: yours, start: a.snaps[t.end + 1], startAt: t.end + 1, steps: [], intro: "You didn't play anything" };
    return { row: yours, start: a.snaps[own[0].idx], startAt: own[0].idx, steps: playOwnLine(a.snaps, a.parsed.events, own, a.user, a.opponent, t.end), intro: 'Before your first play' };
  }, [a, t, own, rows]);
  const engine = useMemo<Line | null>(() => {
    const theirs = alts.find(r => r.key === key) ?? alts[0];
    if (!theirs) return null;
    // The start of the turn, after the draw, as on the turn's own page.
    // The draw check's line can start later: at the moment the player played their draw Supporter.
    const at = theirs.from ?? turnStartSnap(a.parsed.events, t.start, a.user);
    const before = playedBefore(own, theirs);
    const intro = startText(a.parsed.events, theirs.from, before);
    return { row: theirs, start: a.snaps[at], startAt: at, steps: playLine(a.snaps[at], theirs.plan ?? [], a.user, a.opponent, theirs.hl, a.k, a.snaps), intro: intro.charAt(0).toUpperCase() + intro.slice(1), before };
  }, [a, t, own, alts, key]);

  const lengths: Pair = { mine: mine?.steps.length ?? 0, engine: engine?.steps.length ?? 0 };
  // It opens on the first step where the two part, and again with each engine line chosen, until something moves it.
  const split = useMemo<Pair>(() => mine && engine ? splitAt(mine, engine) : { mine: -1, engine: -1 }, [mine, engine]);
  const [at, setAt] = useState<Pair | null>(null);
  const [playing, setPlaying] = useState(() => !reducedMotion());
  // A line can get shorter while it's open (the background check re-rates a turn): it stands on its last step then.
  const now = stepNow(at ?? split, lengths);
  const done = bothDone(now, lengths);
  const running = playing && !done;
  const together = (by: number) => setAt(stepBoth(now, by, lengths, split));
  const byHand = (p: Pair) => { setPlaying(false); setAt(p); };
  const fromStart = () => { setAt({ mine: -1, engine: -1 }); setPlaying(!reducedMotion()); };
  const started = now.mine >= 0 || now.engine >= 0;
  useEffect(() => {
    if (!running) return;
    const id = setTimeout(() => together(1), started ? STEP_MS : LEAD_MS);
    return () => clearTimeout(id);
  });

  // On the window, not the dialog: a step button that disables itself at either end drops focus to the page's body.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as Element)?.tagName === 'SELECT' || e.metaKey || e.ctrlKey || e.altKey) return;
      const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (by) { e.preventDefault(); setPlaying(false); together(by); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  if (!mine || !engine) return null;
  return (
    <dialog ref={dialog} className="compare-view" tabIndex={-1} aria-label={`Your turn ${t.turn} next to the engine's line`} onClose={onClose}>
      <div className="compare-halves">
        <Half a={a} line={mine} who="You" step={now.mine} onStep={i => byHand({ ...now, mine: i })}
          costs={own.map(p => costs?.find(c => c.idx === p.idx))} />
        <Half a={a} line={engine} who="Engine" step={now.engine} onStep={i => byHand({ ...now, engine: i })} />
      </div>
      <div className="compare-bar">
        {alts.length > 1 && (
          <select value={engine.row.key} aria-label="The engine's line to compare with" onChange={e => { setKey(e.target.value); setAt(null); setPlaying(!reducedMotion()); }}>
            {alts.map(r => <option key={r.key} value={r.key}>{r.accuracy ?? '–'} · {r.name}</option>)}
          </select>
        )}
        {/* It opens where the lines part, often well into the turn: this goes back over what came before. */}
        <button className="btn small compare-restart" onClick={fromStart} disabled={!started}>Start from beginning of turn</button>
        <div className="compare-steps">
          <button className="icon-btn" onClick={() => { setPlaying(false); together(-1); }} disabled={!started} aria-label="Both: previous step"><PixelIcon name="prev" /></button>
          <button className="icon-btn" onClick={() => { if (done) setAt({ mine: -1, engine: -1 }); setPlaying(done || !running); }} aria-label={running ? 'Pause both' : done ? 'Play both again' : 'Play both'}>
            <PixelIcon name={running ? 'pause' : done ? 'replay' : 'play'} />
          </button>
          <button className="icon-btn" onClick={() => { setPlaying(false); together(1); }} disabled={done} aria-label="Both: next step"><PixelIcon name="next" /></button>
        </div>
        <button className="btn small compare-close" onClick={() => dialog.current?.close()}>Close</button>
      </div>
    </dialog>
  );
}

/** Where the lines stand, kept within their lengths. */
const stepNow = (at: Pair, n: Pair): Pair => ({ mine: Math.min(at.mine, n.mine - 1), engine: Math.min(at.engine, n.engine - 1) });
