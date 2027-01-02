import { useEffect, useMemo, useState } from 'react';
import { DrawReports } from './Report';
import type { Analysis } from '../engine/analyze';
import type { TurnReview, Label, Terms } from '../engine/policy';
import { termLabel, ENGINE_VERSION, uncertainNote, liveBugNote, unreadNote } from '../engine/policy';
import { distance } from '../engine/agreement';
import { HUMAN_LABELS, type HumanLabel, type LabelInput, type LabelRecord } from '../library';
import type { Side, Snapshot } from '../engine/game';
import { prizeCandidates } from '../engine/prizes';
import { energyColor } from './energy';
import { PrizeCheck } from './PrizeCheck';
import { lookup } from '../engine/cards';

const LABEL_ICON: Record<Label, string> = { Best: '★', Good: '✓', Inaccuracy: '?!', Mistake: '?', Unrated: '–' };

export function LabelBadge({ label, small }: { label: Label; small?: boolean }) {
  return <span className={`badge ${label.toLowerCase()} ${small ? 'small' : ''}`}>{LABEL_ICON[label]}{small ? '' : ` ${label}`}</span>;
}

/** A human label: same colours as the engine's, with Unsure shown grey. */
export function HumanBadge({ label, small }: { label: HumanLabel; small?: boolean }) {
  return label === 'Unsure'
    ? <span className={`badge unrated ${small ? 'small' : ''}`} title="Unsure">~{small ? '' : ' Unsure'}</span>
    : <LabelBadge label={label} small={small} />;
}

export type { LabelInput } from '../library';

/** How labeling works on a game's screen. The player's own games take the defaults. */
export interface LabelOpts {
  /** A saved label can't be changed (calibration answers are final). */
  final?: boolean;
  /** Offer the better line box. The gold set and calibration don't keep one. Default true. */
  betterLine?: boolean;
}

/** Blind labeling: the user rates the turn before seeing anything the engine thinks. */
export function LabelCard({ turn, initial, onSave, onCancel, onJumpEnd, onNextUnlabeled, atTurnEnd, opts = {} }: {
  turn: number; initial?: LabelInput; onSave: (l: LabelInput) => void; onCancel?: () => void;
  onJumpEnd: () => void; onNextUnlabeled?: () => void; atTurnEnd: boolean; opts?: LabelOpts;
}) {
  const withBetter = opts.betterLine ?? true;
  const [label, setLabel] = useState<HumanLabel | undefined>(initial?.label);
  const [confidence, setConfidence] = useState<1 | 2 | 3>(initial?.confidence ?? 2);
  const [better, setBetter] = useState(initial?.betterLine ?? '');
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT' || e.metaKey || e.ctrlKey || e.altKey) return;
      const i = ['1', '2', '3', '4'].indexOf(e.key);
      if (i >= 0) setLabel(HUMAN_LABELS[i]);
      if (e.key.toLowerCase() === 'u') setLabel('Unsure');
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  return (
    <div className="card label-card">
      <div className="review-head">
        <b>Label turn {turn}</b>
        <span className="muted small">{opts.final ? 'Your answer is final once saved.' : "The engine's view stays hidden until you save."}</span>
      </div>
      {!atTurnEnd && (
        <p className="callout small">Step through the whole turn first, or <button className="link" onClick={onJumpEnd}>jump to the end of the turn</button>.</p>
      )}
      <div className="label-choices" role="radiogroup" aria-label="Your rating of this turn">
        {HUMAN_LABELS.map((l, i) => (
          <button key={l} role="radio" aria-checked={label === l} className={`choice ${l.toLowerCase()} ${label === l ? 'on' : ''}`} onClick={() => setLabel(l)}>
            <span className="key">{l === 'Unsure' ? 'U' : i + 1}</span>{l}
          </button>
        ))}
      </div>
      <div className="row gap wrap conf">
        <span className="muted small">Confidence</span>
        {([1, 2, 3] as const).map(c => (
          <button key={c} className={`btn small ${confidence === c ? 'on' : 'ghost'}`} onClick={() => setConfidence(c)}>{['Low', 'Medium', 'High'][c - 1]}</button>
        ))}
      </div>
      {withBetter && (
        <label className="field small-field">
          <span>Better line <span className="muted">(optional)</span></span>
          <textarea rows={2} value={better} onChange={e => setBetter(e.target.value)} placeholder="e.g. Boss's Orders the Meowth ex, then Terminal Period" />
        </label>
      )}
      <div className="row gap wrap">
        <button className="btn primary" disabled={!label} onClick={() => label && onSave({ label, confidence, betterLine: (withBetter && better.trim()) || undefined })}>Save label</button>
        {onCancel && <button className="btn ghost" onClick={onCancel}>Cancel</button>}
        {onNextUnlabeled && <button className="btn ghost" onClick={onNextUnlabeled}>Skip to next unlabeled</button>}
      </div>
    </div>
  );
}

/** After labeling: the user's label next to the engine's (then and now). Without onEdit, the label is final. */
export function CompareCard({ mine, r, onEdit, onNextUnlabeled }: { mine: LabelRecord; r: TurnReview; onEdit?: () => void; onNextUnlabeled?: () => void }) {
  const d = distance({ human: mine.label, engine: r.label });
  const verdict = mine.label === 'Unsure' ? 'You were unsure.'
    : r.label === 'Unrated' ? "The engine couldn't rate this turn."
    : d === 0 ? 'You agree.' : `${d} step${d === 1 ? '' : 's'} apart.`;
  const changed = mine.engine.label !== r.label || mine.engine.version !== ENGINE_VERSION;
  return (
    <div className={`card compare ${d === 0 ? 'agree' : d !== null && d >= 2 ? 'far' : ''}`}>
      <div className="row space">
        <div className="row gap">
          <span className="muted small">You</span><HumanBadge label={mine.label} />
          <span className="muted small">Engine</span><LabelBadge label={r.label} />
        </div>
        {onEdit && <button className="btn small ghost" onClick={onEdit}>Edit</button>}
      </div>
      <p className="reason">{verdict}</p>
      {mine.betterLine && <p className="small"><b>Your better line:</b> {mine.betterLine}</p>}
      {changed && (
        <p className="muted small">When you labeled it, the engine (v{mine.engine.version}) said {mine.engine.label}; the current engine (v{ENGINE_VERSION}) says {r.label}.</p>
      )}
      {onNextUnlabeled && <button className="btn small" onClick={onNextUnlabeled}>Next unlabeled turn →</button>}
    </div>
  );
}

/**
 * The order check's note on a turn (order.ts): over ORDER.note points it shows with the turn's notes; from ORDER.settle
 * to ORDER.note only in the detail, as a small edge. The review only fills TurnReview.order from the background check.
 */
export function OrderNote({ r }: { r: TurnReview }) {
  if (r.order?.show !== 'note' || !r.order.text) return null;
  return <li className="order-note">{r.order.text}</li>;
}
export function OrderDetail({ r }: { r: TurnReview }) {
  if (r.order?.show !== 'detail' || !r.order.text) return null;
  return <p className="muted small">Small edge: {r.order.text}</p>;
}

/** `before`: what you had already played where the engine's line starts, when that is partway through the turn. */
export function ReviewCard({ r, before = [], showEngine, onToggle, onJumpEnd }: { r: TurnReview; before?: string[]; showEngine: boolean; onToggle: () => void; onJumpEnd: () => void }) {
  const keys = Object.keys(r.engineTerms) as (keyof Terms)[];
  // The draw check's sentence can be both the reason and a note: said once.
  const notes = r.notes.filter(n => n !== r.reason);
  return (
    <div className="card review">
      <div className="review-head">
        <LabelBadge label={r.label} />
        <span className="muted">Turn {r.turn}{r.accuracy !== null ? ` · accuracy ${r.accuracy}%` : ' · not rated'}</span>
      </div>
      {r.engineBetter ? (
        <>
          <p className="reason">{r.reason}</p>
          <div className="plan-title">Engine line</div>
          {before.length > 0 && <p className="muted small">You had already played: {before.join(' · ')}</p>}
          <ol className="plan">{r.plan.map((p, i) => <li key={i}>{p.text}</li>)}</ol>
          <div className="row gap">
            <button className={`btn small ${showEngine ? 'on' : ''}`} onClick={onToggle}>{showEngine ? 'Hide' : 'Show'} on mat</button>
            <button className="btn small ghost" onClick={onJumpEnd}>See your end of turn</button>
          </div>
        </>
      ) : <p className="reason">{r.reason}</p>}
      {(notes.length > 0 || r.uncertain || r.order?.show === 'note' || r.liveBug || r.unread) && <ul className="notes">{notes.map((n, i) => <li key={i}>{n}</li>)}<OrderNote r={r} />{r.uncertain && <li className="muted">{uncertainNote(r)}</li>}{r.liveBug && <li className="muted">{liveBugNote(r.liveBug)}</li>}{r.unread && <li className="muted">{unreadNote(r.unread)}</li>}</ul>}
      <DrawReports review={r} />
      <details className="terms">
        <summary>Why? Score breakdown ({r.actualScore} yours vs {r.engineScore} engine)</summary>
        <OrderDetail r={r} />
        <table>
          <thead><tr><th /><th>You</th><th>Engine</th></tr></thead>
          <tbody>
            {keys.map(k => (r.engineTerms[k] || r.actualTerms[k]) ? (
              <tr key={k} className={Math.round(r.engineTerms[k] - r.actualTerms[k]) > 0 ? 'worse' : ''}>
                <td>{termLabel(k, r)}</td><td>{Math.round(r.actualTerms[k])}</td><td>{Math.round(r.engineTerms[k])}</td>
              </tr>
            ) : null)}
          </tbody>
        </table>
      </details>
    </div>
  );
}

/** showLabel: false hides the engine's label for that turn (blind labeling). */
/** The user's hand at this point: cards the log names, cards only revealed later, and the rest face down. */
export function HandView({ side, inferred, a }: { side: Side; inferred: string[]; a: Analysis }) {
  const unknown = Math.max(0, side.handUnknown - inferred.length);
  const rows: [string, number, boolean][] = [];
  const add = (names: string[], later: boolean) => {
    const counts: Record<string, number> = {};
    for (const n of names) counts[n] = (counts[n] ?? 0) + 1;
    for (const [n, c] of Object.entries(counts)) rows.push([n, c, later]);
  };
  add(side.handKnown, false);
  add(inferred.slice(0, side.handUnknown), true);
  const order = { 'Pokémon': 0, Trainer: 1, Energy: 2 };
  rows.sort((x, y) => order[classify(x[0], a)] - order[classify(y[0], a)] || x[0].localeCompare(y[0]));
  const total = side.handKnown.length + side.handUnknown;
  return (
    <div className="card hand-view" aria-label="Your hand">
      <div className="card-title">Your hand <span className="muted small">{total} card{total === 1 ? '' : 's'}</span></div>
      {total === 0 ? <p className="muted small">Empty.</p> : (
        <ul className="hand-list">
          {rows.map(([n, c, later]) => (
            <li key={`${n}-${later}`} className={`hand-card ${classify(n, a).toLowerCase().replace('é', 'e')} ${later ? 'later' : ''}`} title={later ? 'Revealed later in the game' : undefined}>
              {classify(n, a) === 'Energy' && <span className="pip" style={{ background: energyColor(n) }} />}
              <span>{n}</span>{c > 1 && <span className="count">×{c}</span>}{later && <span className="later-mark">*</span>}
            </li>
          ))}
          {unknown > 0 && <li className="hand-card unknown">{unknown} unknown</li>}
        </ul>
      )}
      {rows.some(r => r[2]) && <p className="muted small">* Not named by the log here; revealed later in the game.</p>}
    </div>
  );
}

export function MoveList({ a, idx, onJump, showLabel = () => true }: { a: Analysis; idx: number; onJump: (i: number) => void; showLabel?: (seq: number) => boolean }) {
  const groups = useMemo(() => {
    const g: { key: string; title: string; player?: string; seq: number; events: typeof a.parsed.events }[] = [];
    for (const e of a.parsed.events) {
      if (e.kind === 'turn' || !g.length) {
        g.push({ key: `${e.idx}`, title: e.kind === 'turn' ? `Turn ${e.count} · ${e.player}` : 'Setup', player: e.kind === 'turn' ? e.player : undefined, seq: e.kind === 'turn' ? e.seq : 0, events: [] });
        if (e.kind === 'turn') continue;
      }
      g[g.length - 1].events.push(e);
    }
    return g;
  }, [a]);
  return (
    <div className="moves">
      {groups.map(g => {
        const r = g.player === a.user ? a.reviews.find(x => x.seq === g.seq) : undefined;
        return (
          <div key={g.key} className={`move-group ${g.player === a.user ? 'mine' : ''}`}>
            <div className="move-head">
              <span>{g.player === a.user ? 'You' : g.player ? 'Opp' : ''} {g.title}</span>
              {r && showLabel(r.seq) && <LabelBadge label={r.label} small />}
            </div>
            {g.events.map(e => (
              <button key={e.idx} className={`move ${e.sub ? 'sub' : ''} ${e.idx === idx ? 'current' : ''} ${e.kind === 'unknown' ? 'unknown' : ''}`} onClick={() => onJump(e.idx)}>
                {a.searches.includes(e.idx) && <span className="search-dot" title="You searched your deck here" />}
                {e.raw}
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function classify(name: string, a: Analysis): 'Pokémon' | 'Trainer' | 'Energy' {
  const c = lookup(name, a.parsed.cardIds);
  if (c) return c.s === 'P' ? 'Pokémon' : c.s === 'E' ? 'Energy' : 'Trainer';
  if (/energy$/i.test(name)) return 'Energy';
  if (a.k.mons[name]) return 'Pokémon';
  return 'Trainer';
}

export function RevealedCards({ side, a, title }: { side: Side; a: Analysis; title: string }) {
  const groups: Record<string, [string, number][]> = { 'Pokémon': [], Trainer: [], Energy: [] };
  for (const [n, c] of Object.entries(side.seen)) groups[classify(n, a)].push([n, c]);
  const total = Object.values(side.seen).reduce((x, y) => x + y, 0);
  return (
    <div className="card">
      <div className="card-title">{title} <span className="muted">{total} of 60 seen</span></div>
      {Object.entries(groups).map(([g, list]) => list.length ? (
        <div key={g} className="rev-group">
          <div className="rev-head">{g}</div>
          <ul className="rev-list">
            {list.sort((x, y) => y[1] - x[1]).map(([n, c]) => (
              <li key={n}>
                {g === 'Energy' && <span className="pip" style={{ background: energyColor(n) }} />}
                <span className="rev-name">{n}</span><span className="count">×{c}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null)}
      <p className="muted small">Each count is the most copies seen at once so far, so it's a minimum for their deck list.</p>
    </div>
  );
}

/** The Prizes tab: the Prize check, and while it is closed, the odds from what had shown up by this moment. */
export function PrizesTab({ at, ...panel }: Parameters<typeof PrizePanel>[0] & { at: number }) {
  return <PrizeCheck a={panel.a} at={at} canPeek closed={<PrizePanel {...panel} />} />;
}

export function PrizePanel({ a, side, stadium, marked, setMarked, atSearch, onNeedDeck }: {
  a: Analysis; side: Side; stadium?: Snapshot['stadium']; marked: Record<string, number>; setMarked: (m: Record<string, number>) => void; atSearch: boolean;
  /** Where to add a deck list; none on a game whose deck list can't be changed (a gold game). */
  onNeedDeck?: () => void;
}) {
  if (!a.deck.length) {
    return (
      <div className="card">
        <div className="card-title">Your Prize cards</div>
        <p>Add your deck list to see which cards could be prized. Every card from your list that hasn't shown up yet is either in your deck or in your Prizes.</p>
        {onNeedDeck && <button className="btn" onClick={onNeedDeck}>Add deck list</button>}
        {side.prizeCardsSeen.length > 0 && <p className="small">Prize cards you've taken so far: {side.prizeCardsSeen.join(', ')}</p>}
      </div>
    );
  }
  const pc = prizeCandidates(a.deck, side, marked, stadium);
  const bump = (n: string, d: number, max: number) => {
    const v = Math.max(0, Math.min(max, (marked[n] ?? 0) + d));
    const next = { ...marked, [n]: v };
    if (!v) delete next[n];
    setMarked(next);
  };
  return (
    <div className="card">
      <div className="card-title">Your Prize cards <span className="muted">{pc.prizesLeft} left · {pc.pool} hidden cards</span></div>
      {atSearch
        ? <p className="callout">You searched your deck here. If you remember a card that should have been in the deck but wasn't, tap + to mark it as prized.</p>
        : <p className="muted small">Each unseen copy is in your Prizes with about {Math.round(100 * Math.max(0, pc.prizesLeft - pc.markedTotal) / Math.max(1, pc.pool - pc.markedTotal))}% odds. Jump to a ● deck search in the move list to mark cards you noticed were missing.</p>}
      {side.prizeCardsSeen.length > 0 && <p className="small">Taken so far: {side.prizeCardsSeen.join(', ')}</p>}
      <ul className="prize-list">
        {pc.list.map(c => (
          <li key={c.name}>
            <div className="pl-main">
              <span className="rev-name">{c.name}</span>
              <span className="muted small">{c.unaccounted} unseen</span>
            </div>
            <div className="bar"><span style={{ width: `${Math.round(c.pAtLeastOne * 100)}%` }} /></div>
            <span className="pct">{Math.round(c.pAtLeastOne * 100)}%</span>
            <div className="stepper">
              <button aria-label={`Unmark ${c.name}`} onClick={() => bump(c.name, -1, c.unaccounted)} disabled={!c.markedPrized}>−</button>
              <span>{c.markedPrized}</span>
              <button aria-label={`Mark ${c.name} as prized`} onClick={() => bump(c.name, 1, c.unaccounted)} disabled={c.markedPrized >= c.unaccounted || pc.markedTotal >= pc.prizesLeft}>+</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
