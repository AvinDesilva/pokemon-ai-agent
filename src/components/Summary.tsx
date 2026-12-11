// The guided review of a game: Summary, Key turns, one page per half-turn, then the full replay (in App.tsx).
// Layout: one centred column, big headings, a short lede, tables with hairline rows, and a fixed bar at the bottom
// to move between pages.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Analysis } from '../engine/analyze';
import { ENGINE_VERSION, uncertainNote, liveBugNote, type Label, type TurnReview, type Highlight } from '../engine/policy';
import { foldSteps, playedEvents, type Luck, type WinPoint, type HalfTurn, type KeyTurnItem } from '../engine/summary';
import type { LabelRecord } from '../library';
import { HandView, LabelCard, CompareCard, OrderNote, OrderDetail, type LabelInput, type LabelOpts } from './Panels';
import { Mat } from './Mat';
import { useBarHeight } from '../useBarHeight';
import { scrollToElement } from '../viewport';
import { RotomSays, type Mood } from './Rotom';
import { PixelIcon } from './PixelIcon';
import { useSolver } from '../solver/useSolver';
import { playLine, playOwnLine } from './lineSteps';

/** How long each step of a suggested line stays on the board while it plays, and the pause before the first. */
const STEP_MS = 1800;
const LEAD_MS = 700;
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const pct = (p: number) => `${Math.round(100 * p)}%`;

/** When a turn's page shows the board beside the lines: the same test as the turn page's two-column rules in index.css. */
const TWO_COLUMNS = '(min-width: 800px) and (min-height: 460px) and (min-aspect-ratio: 1/1), (horizontal-viewport-segments: 2)';
/** What a turn's page can hold the reader's place by, in reading order. */
const PLACES = '.turn-head, .label-card, .compare, .section-title, .rotom, .lines tbody tr, .notes, .turn-board';

/**
 * Keeps the reader's place when the page switches between one and two columns (folding or unfolding a foldable, or
 * turning a tablet): whatever was at the top of the screen stays there. A resize freezes the place it last noted, so the
 * scroll the browser makes while resizing doesn't move it.
 */
function useKeepPlace(page: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(TWO_COLUMNS);
    let place: { el: Element; top: number } | null = null;
    let frozen: ReturnType<typeof setTimeout> | undefined;
    const note = () => {
      if (frozen) return;
      const el = [...(page.current?.querySelectorAll(PLACES) ?? [])].find(e => e.getBoundingClientRect().bottom > 90);
      place = el ? { el, top: el.getBoundingClientRect().top } : null;
    };
    const freeze = () => { clearTimeout(frozen); frozen = setTimeout(() => { frozen = undefined; note(); }, 400); };
    const restore = () => {
      if (place?.el.isConnected) window.scrollBy(0, place.el.getBoundingClientRect().top - place.top);
      clearTimeout(frozen); frozen = undefined; note();
    };
    note();
    window.addEventListener('scroll', note, { passive: true });
    window.addEventListener('resize', freeze);
    // Safari before 14 has only the older addListener on a media query.
    const watch = (on: boolean) => {
      if (typeof mq.addEventListener === 'function') { if (on) mq.addEventListener('change', restore); else mq.removeEventListener('change', restore); }
      else if (on) mq.addListener(restore); else mq.removeListener(restore);
    };
    watch(true);
    return () => {
      window.removeEventListener('scroll', note); window.removeEventListener('resize', freeze);
      watch(false); clearTimeout(frozen);
    };
  }, [page]);
}

/**
 * Fits the pinned board between the bars (the .fitted rules in index.css). In two columns it measures what the mat and its
 * step controls need besides the cards, and gives the cards the rest as --card-room: the height for one player's bench
 * row and Active row together. CSS keeps each card between a readable floor and its natural height. It measures again
 * after every render (a step can change what's on the board), whenever the board or the window resizes (folding,
 * unfolding, or Safari's toolbar showing and hiding), and when the top bar or the page bar changes height. In one column the board isn't pinned, so its cards keep their natural shape.
 */
function useFitBoard(board: React.RefObject<HTMLElement | null>) {
  const fit = useCallback(() => {
    const el = board.current;
    if (!el) return;
    const on = typeof matchMedia === 'function' && matchMedia(TWO_COLUMNS).matches;
    el.classList.toggle('fitted', on);
    const mat = el.querySelector<HTMLElement>(':scope > .mat');
    const style = getComputedStyle(el);
    const max = parseFloat(style.maxHeight);
    if (!on || !mat || !Number.isFinite(max)) { el.style.removeProperty('--card-room'); return; }
    const h = (e: Element | null) => (e ? e.getBoundingClientRect().height : 0);
    const cards = [...mat.querySelectorAll('.bench, .active-row')].reduce((sum, r) => sum + h(r), 0);
    const controls = el.querySelector(':scope > .controls');
    const rest = h(mat) - cards + (controls ? h(controls) + (parseFloat(style.rowGap) || 0) : 0);
    const room = `${Math.floor((max - rest) / 2)}px`;
    // Setting the same value again would only start another round of resizing.
    if (el.style.getPropertyValue('--card-room') !== room) el.style.setProperty('--card-room', room);
  }, [board]);
  useLayoutEffect(fit);
  useEffect(() => {
    const el = board.current;
    const watch = el && typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : undefined;
    if (el) watch?.observe(el);
    window.addEventListener('resize', fit);
    window.visualViewport?.addEventListener('resize', fit);
    // The bars publish their heights on the root's style (useBarHeight); a bar changing height changes the room.
    const bars = typeof MutationObserver === 'function' ? new MutationObserver(fit) : undefined;
    bars?.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    return () => {
      bars?.disconnect();
      watch?.disconnect();
      window.removeEventListener('resize', fit);
      window.visualViewport?.removeEventListener('resize', fit);
    };
  }, [board, fit]);
}

/** "After your turn 3" / "After their turn 2" / "Start of the game" / "Final". */
function pointName(p: WinPoint, a: Analysis, last: boolean): string {
  if (last && a.winner) return a.winner === a.user ? 'Final: you won' : 'Final: you lost';
  if (!p.player) return 'Start of the game';
  return `After ${p.player === a.user ? 'your' : 'their'} turn ${p.turn}`;
}

// ---------- Control of game chart ----------

/** Chance the user wins over the game: one line from Losing to Winning, a snapping crosshair, a readout and a table view. */
export function WinChart({ a, curve, onOpen }: { a: Analysis; curve: WinPoint[]; onOpen: (p: WinPoint) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<SVGSVGElement>(null);
  const W = 536, H = 200, L = 64, R = 12, T = 10, B = 28;
  const x = (i: number) => L + (curve.length > 1 ? (i * (W - L - R)) / (curve.length - 1) : (W - L - R) / 2);
  const y = (p: number) => T + (1 - p) * (H - T - B);
  const path = curve.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.p).toFixed(1)}`).join(' ');
  const area = `${path} L${x(curve.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`;
  const nearest = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || !curve.length) return null;
    const vx = ((clientX - r.left) / r.width) * W;
    let best = 0;
    curve.forEach((_, i) => { if (Math.abs(x(i) - vx) < Math.abs(x(best) - vx)) best = i; });
    return best;
  };
  const last = curve.length - 1;
  const h = hover !== null ? curve[hover] : null;
  const shown = h ?? curve[last];
  // Turn numbers on the user's own turns, thinned so they never crowd.
  const ticks = curve.map((p, i) => ({ p, i })).filter(({ p }) => p.player === a.user);
  const step = Math.max(1, Math.ceil(ticks.length / 8));

  if (curve.length < 2) return <p className="muted small">Not enough turns to chart.</p>;
  return (
    <div className="win-chart">
      {/* The reading sits above the plot, so it never covers the line: the hovered point, else the last. */}
      <div className="chart-readout" role="status">
        <b>{pct(shown.p)}</b> <span>{pointName(shown, a, (hover ?? last) === last)}</span>
        <span className="muted"> · Prizes left: you {shown.userPrizes}, them {shown.oppPrizes}</span>
      </div>
      <div className="chart-wrap">
        <svg
          ref={box} viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0}
          aria-label={`Chance you win, from ${pct(curve[0].p)} at the start to ${pct(curve[last].p)} at the end. Use the left and right arrow keys to read each turn, and Enter to open it.`}
          onPointerMove={e => { if (e.pointerType === 'mouse') setHover(nearest(e.clientX)); }}
          onPointerLeave={e => { if (e.pointerType === 'mouse') setHover(null); }}
          onClick={e => {
            // Mouse: hover already showed the reading, so a click opens it. Touch: the first tap shows the reading.
            const i = nearest(e.clientX);
            if (i === null) return;
            if (i === hover) onOpen(curve[i]); else setHover(i);
          }}
          onKeyDown={e => {
            if (e.key === 'ArrowRight') { setHover(v => Math.min(last, (v ?? -1) + 1)); e.preventDefault(); e.stopPropagation(); }
            if (e.key === 'ArrowLeft') { setHover(v => Math.max(0, (v ?? last + 1) - 1)); e.preventDefault(); e.stopPropagation(); }
            if (e.key === 'Enter' && hover !== null) onOpen(curve[hover]);
          }}
          onBlur={() => setHover(null)}
        >
          {([[1, 'Winning'], [0.5, 'Even'], [0, 'Losing']] as const).map(([v, name]) => (
            <g key={v}>
              <line className="grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
              <text className="axis" x={0} y={y(v) + 4}>{name.toUpperCase()}</text>
            </g>
          ))}
          {ticks.filter((_, k) => k % step === 0).map(({ p, i }) => (
            <g key={i}>
              <line className="grid" x1={x(i)} x2={x(i)} y1={y(0)} y2={y(0) + 5} />
              <text className="axis" x={x(i)} y={H - 6} textAnchor="middle">{p.turn}</text>
            </g>
          ))}
          <path className="win-area" d={area} />
          <path className="win-line" d={path} />
          {h && <line className="crosshair" x1={x(hover!)} x2={x(hover!)} y1={T} y2={y(0)} />}
          <circle className="win-dot" cx={x(hover ?? last)} cy={y(shown.p)} r={4.5} />
        </svg>
      </div>
      <div className="axis-caption">YOUR TURNS</div>
      <details className="terms">
        <summary>Table view</summary>
        <table>
          <thead><tr><th>When</th><th>Chance you win</th><th>Your Prizes</th><th>Their Prizes</th></tr></thead>
          <tbody>
            {curve.map((p, i) => (
              <tr key={i}><td>{pointName(p, a, i === last)}</td><td>{pct(p.p)}</td><td>{p.userPrizes}</td><td>{p.oppPrizes}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

// ---------- Summary ----------

/** How the game went, in Rotom's words, and the face Rotom makes saying it. */
function verdict(a: Analysis, curve: WinPoint[]): { text: string; mood: Mood } {
  const beforeEnd = curve[curve.length - (a.winner ? 2 : 1)]?.p ?? 0.5;
  const standing = beforeEnd > 0.55 ? 'ahead' : beforeEnd < 0.45 ? 'behind' : 'level';
  const conceded = a.parsed.events.find(e => e.kind === 'concede');
  if (a.winner === a.user) {
    return conceded
      ? { text: `Your opponent conceded while you were ${standing}. Let's review your game.`, mood: 'joyous' }
      : { text: "You won this game! Let's review it.", mood: 'joyous' };
  }
  if (a.winner) {
    const how = conceded?.player === a.user ? 'You conceded' : 'You lost';
    const mood: Mood = standing === 'ahead' ? 'teary-eyed' : standing === 'level' ? 'sad' : 'sigh';
    return { text: `${how} when you were ${standing}. Let's review your game.`, mood };
  }
  return { text: `The log ends with you ${standing}. Let's review your game.`, mood: 'standard' };
}

export function SummaryPage({ a, curve, mine, hidden, labeled, onOpen }: {
  a: Analysis; curve: WinPoint[]; mine: Luck;
  /** Blind labeling isn't finished: hide what the engine thinks of the user's turns. */
  hidden: boolean; labeled: number; onOpen: (p: WinPoint) => void;
}) {
  const last = a.snaps[a.snaps.length - 1];
  const taken = 6 - (last.sides[a.user]?.prizesLeft ?? 6);
  const num = (v: number | null) => (v === null ? '–' : v);
  const said = verdict(a, curve);
  return (
    <section className="page">
      <RotomSays mood={said.mood} title={<h1 className="page-title">Summary</h1>}>
        <p>{said.text}</p>
        <p>{hidden
          ? `Finish labeling your turns (${labeled} of ${a.reviews.length} done) and I'll show you your Strategy score.`
          : <>Tap <b>Start review</b> below and I'll take you through the turns that mattered.</>}</p>
      </RotomSays>
      <table className="versus">
        <tbody>
          <tr>
            <th scope="row"><b>Strategy</b><span>How closely your turns matched the engine's best lines.</span></th>
            <td><strong>{hidden ? '–' : num(a.accuracy)}</strong><span>{hidden ? 'hidden while labeling' : 'out of 100'}</span></td>
          </tr>
          <tr>
            <th scope="row"><b>Luck</b><span>How lucky you were with coin flips, mulligans and draws. 50 is average.</span></th>
            <td><strong>{num(mine.score)}</strong><span>out of 100</span></td>
          </tr>
          <tr>
            <th scope="row"><b>Prizes</b><span>Prize cards you took before the game ended.</span></th>
            <td><strong>{taken}</strong><span>of 6</span></td>
          </tr>
        </tbody>
      </table>

      <h2 className="section-title">Control of game</h2>
      <p className="section-desc">Your estimated chance of winning after each turn. Tap a point to open that turn.</p>
      <WinChart a={a} curve={curve} onOpen={onOpen} />

      <details className="explain">
        <summary>How these are worked out</summary>
        <p>
          <b>Control of game</b> isn't calibrated yet. It weighs the Prize lead, whether each Active Pokémon can attack, Energy in play
          and who moves next, with hand-set weights that will be fitted once enough games are saved.
        </p>
        <p>
          <b>Strategy</b> comes from engine v{ENGINE_VERSION}, whose ratings haven't been checked against expert labels yet.
          {hidden ? ` Yours shows once you finish labeling (${labeled} of ${a.reviews.length} turns).` : ''}
        </p>
        <p><b>Your luck</b></p>
        <ul>
          {mine.parts.map(p => (
            <li key={p.key}>
              <b>{p.title}</b>
              {p.z !== undefined && <span className={`luck-tag ${p.z > 0.5 ? 'up' : p.z < -0.5 ? 'down' : ''}`}> {p.z > 0.5 ? '▲ luckier' : p.z < -0.5 ? '▼ unluckier' : '● as expected'}</span>}
              : {p.detail}
            </li>
          ))}
          {mine.caveats.map((c, i) => <li key={`c${i}`} className="muted">{c}</li>)}
        </ul>
      </details>
    </section>
  );
}

// ---------- Key turns ----------

export function KeyTurnsPage({ a, items, turns, hidden, labeled, onOpen }: {
  a: Analysis; items: KeyTurnItem[]; turns: HalfTurn[]; hidden: boolean; labeled: number; onOpen: (seq: number) => void;
}) {
  const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
  const title = <h1 className="page-title">The key turns we'll review</h1>;
  return (
    <section className="page">
      {hidden ? (
        <RotomSays mood="determined" title={title}>
          <p>Key turns come from the engine's ratings, so they stay hidden until you finish labeling this game ({labeled} of {a.reviews.length} turns labeled).</p>
        </RotomSays>
      ) : (
        <>
          <RotomSays mood={items.length ? 'inspired' : 'grin'} title={title}>
            <p>{items.length ? `We'll review ${words[items.length] ?? items.length} key turn${items.length === 1 ? '' : 's'}. Tap one to jump straight to it.` : 'No turn stood out. Nice and steady!'}</p>
            <p>You can open any other turn from the bar at the bottom.</p>
          </RotomSays>
          {items.length > 0 && (
            <table className="key-table">
              <thead><tr><th scope="col">Turn</th><th scope="col">Move</th><th scope="col">Strategy</th></tr></thead>
              <tbody>
                {items.map(t => (
                  <tr key={t.review.seq}>
                    <td className="num">{t.review.turn}.</td>
                    <td><button className="link-row" onClick={() => onOpen(t.review.seq)}>{turns.find(x => x.seq === t.review.seq)?.move ?? `Turn ${t.review.turn}`}</button></td>
                    <td><span className={`dot ${t.tone}`} aria-hidden /> {t.phrase}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}


// ---------- One half-turn ----------

// A line is named by its most telling step: the attack, then a gust, an evolution, a Trainer, Energy, a Benched Pokemon.
const STEP_RANK: RegExp[] = [/ uses /, /Boss's Orders|Counter Catcher|Prime Catcher|on .* to the Active|gust/i, /Evolve|Rare Candy/i, /^[A-Z][^:]*:/, /^Attach/i, /^Bench/i];

/** A line's short name (its most telling step) and the rest of its steps. */
function lineName(plan: { text: string }[]): { name: string; rest: string } {
  const steps = plan.length ? plan : [{ text: 'Pass' }];
  const rank = (t: string) => { const i = STEP_RANK.findIndex(r => r.test(t)); return i < 0 ? STEP_RANK.length : i; };
  const key = [...steps].sort((p, q) => rank(p.text) - rank(q.text))[0];
  const m = key.text.match(/ uses (.+?)(?: \(| for | on |:|$)/);
  return { name: m ? m[1] : key.text, rest: steps.filter(p => p !== key).map(p => p.text).join(' · ') };
}

interface Row { key: string; name: string; rest: string; accuracy: number | null; label: Label; plan?: { text: string }[]; hl?: Highlight; yours?: boolean; solver?: number }

export function TurnPage({ a, t, review, labelMode, mine, onSaveLabel, onNextUnlabeled, labelOpts }: {
  a: Analysis; t: HalfTurn; review?: TurnReview;
  labelMode: boolean; mine?: LabelRecord; onSaveLabel: (r: TurnReview, l: LabelInput) => void;
  /** Opens the next of the user's turns not labeled yet, if any. */
  onNextUnlabeled?: () => void;
  labelOpts?: LabelOpts;
}) {
  // The board starts at the end of the turn (before Pokemon Checkup), the way it was left.
  const [idx, setIdx] = useState(t.end);
  const [view, setView] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const board = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLElement>(null);
  useKeepPlace(pageRef);
  useFitBoard(board);
  const go = (i: number) => { setIdx(Math.max(t.start, Math.min(t.end, i))); setView(null); };
  // A suggested line being played on the board: the step shown (-1: the board before its first step), and whether it
  // moves on by itself. Opening a line plays it from the start, unless the reader asked for less motion.
  const [step, setStep] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const openLine = (key: string | null) => { setView(key); setStep(-1); setPlaying(!!key && !reducedMotion()); };
  // What you did this turn, step by step, with each step's log event: your line's row and its playback both read it.
  const ownAll = useMemo(() => playedEvents(a, t), [a, t]);

  // The learned solver's chance to win for each line (docs/solver-aws.md). Shown beside the engine's rating, never
  // instead of it; absent unless the site was built with VITE_SOLVER_URL.
  const solver = useSolver(a, review);
  const rows: Row[] = useMemo(() => {
    if (!review) return [];
    const alts: Row[] = review.alternatives.map((x, i) => ({ key: `e${i}`, ...lineName(x.plan), accuracy: x.accuracy, label: x.label, plan: x.plan, hl: x.highlight, solver: solver?.pWin[`e${i}`] }));
    // Your line is named like the page (by the turn's main play) and, like the engine's lines, says what else it did.
    const played = foldSteps(ownAll);
    const once = (s: string) => s.replace(/ ×\d+$/, '');
    const key = played.find(p => { const s = once(p.text); return s === `Play ${t.move}` || s.endsWith(`: ${t.move}`) || s.includes(` uses ${t.move}`); });
    const rest = played.filter(p => p !== key).map(p => p.text).join(' · ');
    // Its steps one by one, as played, for playing it back on the board.
    const plan = ownAll.map(p => ({ text: p.text }));
    const yours: Row = { key: 'you', name: t.move, rest, accuracy: review.accuracy, label: review.label, plan: plan.length ? plan : undefined, yours: true, solver: solver?.pWin.you };
    return [yours, ...alts].sort((p, q) => (q.accuracy ?? -1) - (p.accuracy ?? -1) || (p.yours ? -1 : q.yours ? 1 : 0));
  }, [t, review, solver, ownAll]);

  const viewing = rows.find(r => r.key === view);
  // An engine line shows on the board at the start of the turn, after the draw, with its targets marked.
  const engineAt = Math.min(t.start + 2, a.snaps.length - 1);
  const snapIdx = viewing?.hl ? engineAt : idx + 1;
  // The line played out step by step from that board: the board after each step and the step's marker on the mat.
  // Your own line plays from the log's real boards instead, from just before your first step.
  const linePlan = viewing?.plan;
  const lineHl = viewing?.hl;
  const ownLine = !!viewing?.yours;
  const ownSteps = useMemo(() => ownLine ? ownAll : [], [ownLine, ownAll]);
  const lineStart = ownLine && ownSteps.length ? ownSteps[0].idx : engineAt;
  const played = useMemo(() => ownLine
    ? (ownSteps.length ? playOwnLine(a.snaps, a.parsed.events, ownSteps, a.user, a.opponent, t.end) : null)
    : linePlan && lineHl ? playLine(a.snaps[engineAt], linePlan, a.user, a.opponent, lineHl, a.k) : null,
  [ownLine, ownSteps, linePlan, lineHl, a, t, engineAt]);
  const last = (played?.length ?? 0) - 1;
  // It stops by itself on the last step.
  const running = !!played && playing && step < last;
  const toStep = (i: number) => { setStep(Math.max(-1, Math.min(last, i))); setPlaying(false); };
  useEffect(() => {
    if (!running) return;
    const id = setTimeout(() => setStep(s => s + 1), step < 0 ? LEAD_MS : STEP_MS);
    return () => clearTimeout(id);
  }, [running, step]);
  const shown = played && step >= 0 ? played[step] : null;
  // The arrow keys step through the turn, or through the line while one plays on the board.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as Element)?.tagName?.toLowerCase();
      if (['textarea', 'input', 'select', 'svg'].includes(tag)) return;
      if (played) {
        if (e.key === 'ArrowRight') toStep(step + 1);
        if (e.key === 'ArrowLeft') toStep(step - 1);
        return;
      }
      if (e.key === 'ArrowRight') go(idx + 1);
      if (e.key === 'ArrowLeft') go(idx - 1);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });
  const snap = shown?.board ?? (played ? a.snaps[lineStart] : a.snaps[snapIdx]);
  const ev = a.parsed.events[idx];
  const blind = labelMode && t.mine && !!review && (!mine || editing);
  const they = a.opponent;

  // Said from the turn's rating, which a missed Knock Out that mattered lowers even when the scores are close.
  let say = '';
  let mood: Mood = 'standard';
  if (review) {
    const ko = review.notes.find(n => n.startsWith('You had a KO'));
    if (review.label === 'Unrated') { say = "The engine can't rate this turn: it used an effect the engine can't simulate."; mood = 'dizzy'; }
    else if (ko && /won the game/.test(ko)) { say = 'You missed a Knock Out that would have won the game.'; mood = 'stunned'; }
    else if (ko && (review.label === 'Best' || review.label === 'Good')) { say = 'You skipped a Knock Out, but your line scores about as well.'; mood = 'grin'; }
    else if (ko) { say = 'You missed a Knock Out the engine found.'; mood = 'surprised'; }
    else if (review.label === 'Best') { say = 'You played the best line the engine found.'; mood = 'joyous'; }
    else if (review.label === 'Good') { say = 'Close: the engine found a slightly better line.'; mood = 'grin'; }
    else { say = 'The engine found a better line.'; mood = review.label === 'Mistake' ? 'pained' : 'worried'; }
  }

  // Showing a line on the board brings the board into view when it's off-screen (below the lines on a narrow screen).
  // It runs after the page has updated, once the line's steps have opened above the board and moved it down. It scrolls
  // the window, not scrollIntoView, which on iOS can leave the bars stuck partway up the screen (viewport.ts).
  const [toBoard, setToBoard] = useState(0);
  useEffect(() => {
    const el = board.current;
    if (!toBoard || !el) return;
    const r = el.getBoundingClientRect();
    if (r.top > window.innerHeight * 0.5 || r.bottom < 80) scrollToElement(el, !matchMedia('(prefers-reduced-motion: reduce)').matches);
  }, [toBoard]);

  const head = (
    <div className="turn-head">
      <div className="eyebrow">{t.mine ? 'Your turn' : `${they}'s turn`} {t.turn}</div>
      <h1 className="page-title">{t.title}</h1>
    </div>
  );

  // Narrow (a phone, or a foldable folded): title, suggested lines, the lines, then the board, in one column.
  // Wide (a foldable opened, a tablet, a desktop): the board on the left, and the same column on the right.
  return (
    <section className="page turn-page" ref={pageRef}>
      <div className="turn-main">
        {/* The title sits beside Rotom's portrait when Rotom speaks: the engine's verdict on your turn, or a note on theirs.
            While a turn is being labeled blind, Rotom stays quiet and the title stands alone. */}
        {!blind && review ? (
          <RotomSays mood={mood} title={head}>
            <p>{say}</p>
            {review.engineBetter && <p>{review.reason}</p>}
            {rows.length > 1 && <p className="muted">Tap <b>View</b> on a line to see it on the board.</p>}
          </RotomSays>
        ) : !t.mine ? (
          <RotomSays title={head}><p>Your opponent's hand is hidden, so the engine doesn't rate their turns. Step through it with <PixelIcon name="prev" inline /> <PixelIcon name="next" inline /> under the board to see what they did.</p></RotomSays>
        ) : head}

        {blind && review && (
          <LabelCard
            key={`${review.seq}-${editing}`} turn={review.turn}
            initial={editing && mine ? { label: mine.label, confidence: mine.confidence, betterLine: mine.betterLine } : undefined}
            onSave={l => { onSaveLabel(review, l); setEditing(false); }}
            onCancel={editing ? () => setEditing(false) : undefined}
            onJumpEnd={() => go(t.end)} atTurnEnd={idx >= t.end} onNextUnlabeled={onNextUnlabeled} opts={labelOpts}
          />
        )}
        {!blind && labelMode && t.mine && mine && review && <CompareCard mine={mine} r={review} onEdit={labelOpts?.final ? undefined : () => setEditing(true)} onNextUnlabeled={onNextUnlabeled} />}

        {!blind && review && (
          <>
            <h2 className="section-title">Suggested lines</h2>
            <table className="lines">
              <thead><tr><th scope="col">Line</th><th scope="col">Strategy</th><th scope="col"><span className="sr-only">View</span></th></tr></thead>
              <tbody>
                {rows.map(r => (
                  <LineRow key={r.key} r={r} open={view === r.key} step={view === r.key && played ? step : undefined} onStep={toStep} onView={() => {
                    // Closing a line stays put; opening one goes to the board. Your own line plays what you did, and
                    // closing it leaves the board at your end of turn.
                    const closing = view === r.key;
                    if (r.yours) setIdx(t.end);
                    // With no steps to play (you passed), your line shows the board as you left it. With less motion
                    // asked for, it opens like a suggested line: paused before its first step, stepped through by hand.
                    if (r.yours && !r.plan) go(t.end); else openLine(closing ? null : r.key);
                    if (!closing) setToBoard(n => n + 1);
                  }} />
                ))}
              </tbody>
            </table>
            {(review.notes.length > 0 || review.uncertain || review.order?.show === 'note' || review.liveBug) && <ul className="notes">{review.notes.map((n, i) => <li key={i}>{n}</li>)}<OrderNote r={review} />{review.uncertain && <li className="muted">{uncertainNote(review.uncertain, review.sameEitherWay)}</li>}{review.liveBug && <li className="muted">{liveBugNote(review.liveBug)}</li>}</ul>}
            <OrderDetail r={review} />
          </>
        )}
      </div>

      <div className="turn-board" ref={board} role="region" aria-label="Board">
        {/* While a line plays, each step's marker stands in for the line's marks; before its first step and with no
            steps to play, the board shows the line's marks as before. */}
        <Mat snap={snap} user={a.user} opponent={a.opponent} k={a.k} activeNames={viewing?.hl || played || !ev ? [] : [ev.card, ev.target].filter(Boolean) as string[]}
          engine={shown ? null : viewing?.hl ?? null} fx={shown?.fx ?? null} fxKey={`${view}-${step}`}
          before={shown ? (step > 0 ? played![step - 1].board : a.snaps[lineStart]) : undefined} />
        {t.mine
          ? snap.sides[a.user] && <HandView side={snap.sides[a.user]} inferred={(shown ? shown.at === undefined ? [] : a.hidden[shown.at] : a.hidden[played ? lineStart : snapIdx]) ?? []} a={a} />
          : <p className="tray muted small">{they}'s hand: {(snap.sides[they]?.handKnown.length ?? 0) + (snap.sides[they]?.handUnknown ?? 0)} cards, hidden</p>}
        {played ? (
          <div className="controls line-controls">
            <button className="icon-btn" onClick={() => toStep(-1)} aria-label="Before the line's first step"><PixelIcon name="first" /></button>
            <button className="icon-btn" onClick={() => toStep(step - 1)} disabled={step < 0} aria-label="Previous step"><PixelIcon name="prev" /></button>
            <div className="event-text" aria-live="polite">
              {shown
                ? <span><span className="step-count">Step {step + 1} of {played.length}</span> {shown.text}</span>
                : <span className="engine-note">{ownLine ? 'Your line, from your first play' : "The engine's line from the start of the turn"}</span>}
            </div>
            <button className="icon-btn" onClick={() => { if (step >= last) { setStep(-1); setPlaying(true); } else setPlaying(!running); }}
              aria-label={running ? 'Pause' : step >= last ? 'Play the line again' : 'Play the line'}>
              <PixelIcon name={running ? 'pause' : step >= last ? 'replay' : 'play'} />
            </button>
            <button className="icon-btn" onClick={() => toStep(step + 1)} disabled={step >= last} aria-label="Next step"><PixelIcon name="next" /></button>
          </div>
        ) : (
        <div className="controls">
          <button className="icon-btn" onClick={() => go(t.start)} aria-label="Start of turn"><PixelIcon name="first" /></button>
          <button className="icon-btn" onClick={() => go(idx - 1)} aria-label="Previous"><PixelIcon name="prev" /></button>
          <div className="event-text" aria-live="polite">{viewing?.hl ? <span className="engine-note">The engine's line from the start of the turn</span> : ev?.raw}</div>
          <button className="icon-btn" onClick={() => go(idx + 1)} aria-label="Next"><PixelIcon name="next" /></button>
          <button className="icon-btn" onClick={() => go(t.end)} aria-label="End of turn"><PixelIcon name="last" /></button>
        </div>
        )}
      </div>
    </section>
  );
}

function LineRow({ r, open, onView, step, onStep }: {
  r: Row; open: boolean; onView: () => void;
  /** While the line plays on the board: the step shown (-1 before the first), and a way to jump to a step. */
  step?: number; onStep?: (i: number) => void;
}) {
  return (
    <>
      <tr className={`${r.yours ? 'yours' : ''} ${open ? 'open' : ''}`}>
        <td>
          <b className="line-name">{r.name}</b>
          {r.yours && <span className="muted small"> · your line</span>}
          {r.rest && <span className="line-rest">{r.rest}</span>}
        </td>
        <td>
          <span className="score">
            <b>{r.accuracy ?? '–'}</b>
            <span className="meter" aria-hidden><span className={r.label.toLowerCase()} style={{ width: `${r.accuracy ?? 0}%` }} /></span>
            <span className="score-label">{r.label}</span>
          </span>
          {r.solver !== undefined && <span className="muted small solver" title="The learned solver's chance that this line goes on to win (experimental)">Solver: {Math.round(r.solver * 100)}% to win</span>}
        </td>
        <td className="view-cell">
          <button className={`btn small ${open ? 'on' : 'ghost'}`} onClick={onView} aria-expanded={r.yours && !r.plan ? undefined : open}>View</button>
        </td>
      </tr>
      {open && r.plan && (
        <tr className="plan-row"><td colSpan={3}><ol className={step !== undefined ? 'plan playable' : 'plan'}>{r.plan.map((p, i) => step === undefined
          ? <li key={i}>{p.text}</li>
          : <li key={i} className={i === step ? 'current' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
              <button type="button" className="step-btn" onClick={() => onStep?.(i)}>{p.text}</button>
            </li>)}</ol></td></tr>
      )}
    </>
  );
}

// ---------- Bottom bar ----------

export interface PageRef { id: string; title: string; sub?: string; key?: boolean; mine?: boolean }

/** When the page bar is one row (Back, the page strip, Next) instead of the strip above the two buttons. */
const ONE_ROW = '(min-width: 800px)';

/** Whether a media query matches, kept up to date. Rendered on a server (no matchMedia): false. */
function useMedia(query: string): boolean {
  const subscribe = useCallback((change: () => void) => {
    if (typeof matchMedia !== 'function') return () => {};
    const mq = matchMedia(query);
    // Safari before 14 has only the older addListener on a media query.
    if (typeof mq.addEventListener === 'function') { mq.addEventListener('change', change); return () => mq.removeEventListener('change', change); }
    mq.addListener(change);
    return () => mq.removeListener(change);
  }, [query]);
  return useSyncExternalStore(subscribe, () => typeof matchMedia === 'function' && matchMedia(query).matches, () => false);
}

export function PagerBar({ pages, at, onGo, backLabel, nextLabel, onBack, onNext }: {
  pages: PageRef[]; at: number; onGo: (i: number) => void;
  backLabel: string; nextLabel: string; onBack?: () => void; onNext?: () => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLElement>(null);
  // The page makes room at its end for this bar, and a pinned board fits above it (--pager-h in index.css).
  useBarHeight(bar, '--pager-h');
  const oneRow = useMedia(ONE_ROW);
  useEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>('.chip.on');
    const box = strip.current;
    if (el && box) box.scrollTo({ left: el.offsetLeft - box.clientWidth / 2 + el.clientWidth / 2, behavior: 'smooth' });
  }, [at, oneRow]);
  const back = <button className="btn" onClick={onBack} disabled={!onBack}>{backLabel}</button>;
  const next = <button className="btn primary" onClick={onNext} disabled={!onNext}>{nextLabel}</button>;
  // The order on screen is the order in the page, so Tab moves through the bar the way it reads.
  const pager = (
    <div className="pager">
      <button className="icon-btn" onClick={() => onGo(at - 1)} disabled={at <= 0} aria-label="Previous page">‹</button>
      <div className="chips" ref={strip}>
        {pages.map((p, i) => (
          <button key={p.id} className={`chip ${i === at ? 'on' : ''} ${p.mine === false ? 'theirs' : ''}`} onClick={() => onGo(i)} aria-current={i === at ? 'page' : undefined}>
            {p.sub ? <><small>{p.title}{p.key && <span className="key-dot" aria-label="key turn" />}</small><span>{p.sub}</span></> : p.title}
          </button>
        ))}
      </div>
      <button className="icon-btn" onClick={() => onGo(at + 1)} disabled={at >= pages.length - 1} aria-label="Next page">›</button>
    </div>
  );
  return (
    <nav className={`pager-bar ${oneRow ? 'one-row' : ''}`} aria-label="Review pages" ref={bar}>
      {oneRow ? <>{back}{pager}{next}</> : <>{pager}<div className="pager-buttons">{back}{next}</div></>}
    </nav>
  );
}
