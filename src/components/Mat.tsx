import type { Snapshot, Side, Mon } from '../engine/game';
import type { Knowledge } from '../engine/knowledge';
import { prizeValue, stageOf, hpEstimate } from '../engine/knowledge';
import type { Highlight } from '../engine/policy';
import { unitsOf } from '../engine/cards';
import { energyColor } from './energy';
import type { StepFx } from './lineSteps';
import { useLayoutEffect, useRef } from 'react';

interface Marks { active: Set<string>; engine: Highlight | null; fx: StepFx | null; fxKey: string }
/** A card's key: the card a step lands on is drawn afresh each step, so its marker plays again. */
const monKey = (m: Mon, marks: Marks) => marks.fx && (marks.fx.to === m.uid || marks.fx.from === m.uid) ? `${m.uid}-${marks.fxKey}` : m.uid;

function tagsFor(name: string, engine: Highlight | null, mine: boolean): string[] {
  if (!engine) return [];
  const t: string[] = [];
  if (mine) {
    if (engine.attachTo === name) t.push('attach');
    if (engine.attacker === name) t.push('attack');
    if (engine.evolved?.includes(name)) t.push('evolve');
    if (engine.benched?.includes(name)) t.push('bench');
  } else {
    if (engine.target === name) t.push('target');
    if (engine.gust === name) t.push('gust');
  }
  return t;
}

function MonCard({ mon, k, big, marks, mine }: { mon: Mon; k: Knowledge; big?: boolean; marks: Marks; mine: boolean }) {
  const st = stageOf(k, mon.name);
  const pv = prizeValue(mon.name, k.ids);
  const hp = hpEstimate(k, mon.name);
  const tags = tagsFor(mon.name, marks.engine, mine);
  // A suggested line's step being played: the Pokémon it lands on, and the one it starts from.
  const fx = marks.fx;
  const fxTo = fx?.to === mon.uid ? fx : null;
  const fxFrom = fx?.from === mon.uid && fx.to !== mon.uid ? fx : null;
  const cls = ['mon', big ? 'big' : '', marks.active.has(mon.name) ? 'pulse' : '', tags.length ? 'engine' : '',
    fxTo ? `fx fx-${fxTo.kind}${fxTo.ko ? ' fx-ko' : ''}` : '', fxFrom ? `fx-src fx-src-${fxFrom.kind}` : ''].join(' ');
  // The Energy (or Tool) the step added is the last one on the card: it pops in as the flying marker lands.
  const newPip = fxTo && (fxTo.kind === 'attach' || fxTo.kind === 'move') ? mon.energy.length - 1 : -1;
  const newTool = fxTo?.kind === 'tool' ? mon.tools.length - 1 : -1;
  return (
    <div className={cls} title={mon.line.join(' → ')} data-uid={mon.uid}>
      {fxTo && <span className="fx-badge" aria-hidden>{fxTo.label}{fxTo.damage ? ` ${fxTo.damage}` : ''}</span>}
      {/* The engine's marks (attack, target, gust...) take the stage's place, so the Prize value beside it stays in view:
          it's what a target or gust is judged by. */}
      <div className="mon-top">
        {tags.length > 0
          ? <span className="tags">{tags.map(t => <span key={t}>{t}</span>)}</span>
          : <span className="stage">{st === 0 ? 'Basic' : `Stage ${st}`}</span>}
        {pv > 1 && <span className="pv" title={`${pv} Prize cards if Knocked Out`}>{pv}P</span>}
      </div>
      <div className="mon-name">{mon.name}</div>
      {/* Energy and tools on the left, damage on the right, along the bottom: the card's height can shrink without
          the damage covering the name. */}
      <div className="mon-foot">
        <div className="pips">
          {/* One mark per card. A card that provides more than one Energy here (Neo Upper Energy on a Stage 2) has that many
              dots, joined. */}
          {mon.energy.map((e, i) => {
            const n = unitsOf(mon, e).length;
            const dot = (key: number, cls: string) => <span key={key} className={cls} style={{ background: energyColor(e) }} title={n > 1 ? undefined : e} />;
            if (n <= 1) return dot(i, i === newPip ? 'pip new' : 'pip');
            return <span key={i} className={i === newPip ? 'pip-group new' : 'pip-group'} title={`${e}: provides ${n} Energy`}>{Array.from({ length: n }, (_, j) => dot(j, 'pip'))}</span>;
          })}
          {mon.tools.map((t, i) => <span key={'t' + i} className={i === newTool ? 'tool new' : 'tool'} title={t}>T</span>)}
        </div>
        {mon.damage > 0 && (
          <div className={fxTo?.kind === 'attack' ? 'dmg new' : 'dmg'} title={`HP ${hp.known === 'guess' ? 'guess' : 'estimate'}: ~${hp.hp}`}>
            {mon.damage}
          </div>
        )}
      </div>
    </div>
  );
}

function Prizes({ side }: { side: Side }) {
  return (
    <div className="prizes" aria-label={`${side.prizesLeft} Prize cards left`}>
      {Array.from({ length: 6 }, (_, i) => <span key={i} className={i < side.prizesLeft ? 'prize' : 'prize taken'} />)}
    </div>
  );
}

function Counters({ side, before }: { side: Side; before?: Side }) {
  const hand = side.handKnown.length + side.handUnknown;
  // While a line plays, a count the step changed flashes: keyed by its value, so it plays each time it changes.
  const tick = (now: number, then: number | undefined) => (before && then !== now ? 'tick' : undefined);
  return (
    <div className="counters">
      {/* The player's name, shown here in place of the half's label when the board is fitted to a pinned column. */}
      <span className="who">{side.name}</span>
      <span title="Cards in deck (approximate)"><b key={`d${side.deck}`} className={tick(side.deck, before?.deck)}>{Math.max(0, side.deck)}</b>deck</span>
      <span title="Cards in hand"><b key={`h${hand}`} className={tick(hand, before && before.handKnown.length + before.handUnknown)}>{hand}</b>hand</span>
      <span title="Cards in discard pile"><b key={`x${side.discard.length}`} className={tick(side.discard.length, before?.discard.length)}>{side.discard.length}</b>discard</span>
    </div>
  );
}

function Half({ side, k, mine, marks, isTurn, before }: { side: Side; k: Knowledge; mine: boolean; marks: Marks; isTurn: boolean; before?: Side }) {
  const bench = (
    <div className="bench">
      {side.bench.map(m => <MonCard key={monKey(m, marks)} mon={m} k={k} marks={marks} mine={mine} />)}
      {Array.from({ length: Math.max(0, 5 - side.bench.length) }, (_, i) => <div key={'e' + i} className="slot" />)}
    </div>
  );
  const row = (
    <div className="active-row">
      <Prizes side={side} />
      <div className="active-wrap">
        {side.active ? <MonCard key={monKey(side.active, marks)} mon={side.active} k={k} big marks={marks} mine={mine} /> : <div className="slot big" />}
      </div>
      <Counters side={side} before={before} />
    </div>
  );
  return (
    <section className={`half ${mine ? 'mine' : 'theirs'} ${isTurn ? 'is-turn' : ''}`}>
      <div className="half-label">{mine ? 'You' : 'Opponent'} · {side.name}</div>
      {mine ? <>{row}{bench}</> : <>{bench}{row}</>}
    </section>
  );
}

/**
 * The marker that travels across the mat for a step: an Energy flying onto a Pokémon (from your hand, or from the
 * Pokémon it moves off), or an arrow from the attacker to its target. Measured from the cards on the mat once they're
 * laid out; it is drawn afresh each step (keyed by the step) so the same kind of step plays again.
 */
function FxLayer({ fx, mat }: { fx: StepFx; mat: React.RefObject<HTMLDivElement | null> }) {
  const fly = useRef<HTMLSpanElement>(null);
  const arrow = useRef<SVGSVGElement>(null);
  // Measured before the browser paints, and set on the marker directly: it starts hidden and its animation runs once placed.
  useLayoutEffect(() => {
    const box = mat.current;
    const to = fx.to !== undefined ? box?.querySelector<HTMLElement>(`[data-uid="${fx.to}"]`) : null;
    if (!box || !to) return;
    // Measured from the mat's padding box, where its absolutely placed markers sit (inside its border).
    const r0 = box.getBoundingClientRect();
    const ox = r0.left + box.clientLeft, oy = r0.top + box.clientTop;
    const c = (el: Element) => { const r = el.getBoundingClientRect(); return { x: r.left - ox + r.width / 2, y: r.top - oy + r.height / 2 }; };
    const end = c(to);
    const src = fx.from !== undefined ? box.querySelector(`[data-uid="${fx.from}"]`) : null;
    // With no Pokémon to start from, an Energy comes from your hand: the bottom edge of the mat, inside it (it's clipped).
    const start = src ? c(src) : { x: box.clientWidth / 2, y: box.clientHeight - 10 };
    if (fly.current) {
      const st = fly.current.style;
      st.left = `${start.x}px`; st.top = `${start.y}px`;
      st.setProperty('--dx', `${end.x - start.x}px`); st.setProperty('--dy', `${end.y - start.y}px`);
      st.visibility = 'visible';
    }
    const svg = arrow.current;
    const line = svg?.querySelector('line');
    if (svg && line) {
      svg.setAttribute('viewBox', `0 0 ${box.clientWidth} ${box.clientHeight}`);
      svg.setAttribute('width', `${box.clientWidth}`); svg.setAttribute('height', `${box.clientHeight}`);
      line.setAttribute('x1', `${start.x}`); line.setAttribute('y1', `${start.y}`);
      line.setAttribute('x2', `${end.x}`); line.setAttribute('y2', `${end.y}`);
      const len = `${Math.hypot(end.x - start.x, end.y - start.y)}`;
      line.style.strokeDasharray = len; line.style.strokeDashoffset = len;
      svg.style.visibility = 'visible';
    }
  }, [fx, mat]);
  if (fx.kind === 'attach' || fx.kind === 'move' || fx.kind === 'tool') {
    const tool = fx.kind === 'tool';
    return <span ref={fly} className={`fx-fly ${tool ? 'tool' : ''}`} style={{ visibility: 'hidden', background: tool ? '#374151' : energyColor(fx.card ?? '') }} aria-hidden>{tool ? 'T' : ''}</span>;
  }
  if (fx.kind === 'attack' && fx.from !== undefined) {
    return (
      <svg ref={arrow} className="fx-arrow" style={{ visibility: 'hidden' }} aria-hidden>
        <defs><marker id="fx-head" markerWidth="6" markerHeight="6" refX="3" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="currentColor" /></marker></defs>
        <line markerEnd="url(#fx-head)" />
      </svg>
    );
  }
  return null;
}

export function Mat({ snap, user, opponent, k, activeNames, engine, fx = null, fxKey = '', before }: {
  snap: Snapshot; user: string; opponent: string; k: Knowledge; activeNames: string[]; engine: Highlight | null;
  /** A suggested line's step being played back, with a key that changes each step. */
  fx?: StepFx | null; fxKey?: string;
  /** The board before that step, so the counts it changed can flash. */
  before?: Snapshot;
}) {
  const marks: Marks = { active: new Set(activeNames), engine, fx, fxKey };
  const mat = useRef<HTMLDivElement>(null);
  return (
    <div className={fx ? 'mat playing' : 'mat'} ref={mat}>
      {/* Its own key: sharing one with the marker below left old cards behind on the mat as steps went by. */}
      {fx?.kind === 'card' && <div key={`card-${fxKey}`} className="fx-card" aria-hidden>{fx.card}</div>}
      {fx && <FxLayer key={fxKey} fx={fx} mat={mat} />}
      <Half side={snap.sides[opponent]} k={k} mine={false} marks={marks} isTurn={snap.turnPlayer === opponent} before={before?.sides[opponent]} />
      <div className="midline">
        <span className="turn-chip">{snap.turn === 0 ? 'Setup' : `Turn ${snap.turn}`}</span>
        {snap.stadium ? <span className="stadium" title={`Played by ${snap.stadium.owner}`}>{snap.stadium.name}</span> : <span className="stadium empty">No Stadium</span>}
      </div>
      <Half side={snap.sides[user]} k={k} mine marks={marks} isTurn={snap.turnPlayer === user} before={before?.sides[user]} />
    </div>
  );
}
