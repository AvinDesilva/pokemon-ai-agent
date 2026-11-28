import { useMemo } from 'react';
import type { Analysis } from '../engine/analyze';
import type { TurnReview, Label, Terms } from '../engine/policy';
import { TERM_LABEL } from '../engine/policy';
import type { Side, Snapshot } from '../engine/game';
import { prizeCandidates } from '../engine/prizes';
import { energyColor } from './Mat';
import { lookup } from '../engine/cards';

export const LABEL_ICON: Record<Label, string> = { Best: '★', Good: '✓', Inaccuracy: '?!', Mistake: '?', Unrated: '–' };

export function LabelBadge({ label, small }: { label: Label; small?: boolean }) {
  return <span className={`badge ${label.toLowerCase()} ${small ? 'small' : ''}`}>{LABEL_ICON[label]}{small ? '' : ` ${label}`}</span>;
}

export function ReviewCard({ r, showEngine, onToggle, onJumpEnd }: { r: TurnReview; showEngine: boolean; onToggle: () => void; onJumpEnd: () => void }) {
  const keys = Object.keys(r.engineTerms) as (keyof Terms)[];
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
          <ol className="plan">{r.plan.map((p, i) => <li key={i}>{p.text}</li>)}</ol>
          <div className="row gap">
            <button className={`btn small ${showEngine ? 'on' : ''}`} onClick={onToggle}>{showEngine ? 'Hide' : 'Show'} on mat</button>
            <button className="btn small ghost" onClick={onJumpEnd}>See your end of turn</button>
          </div>
        </>
      ) : <p className="reason">{r.reason}</p>}
      {r.notes.length > 0 && <ul className="notes">{r.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      <details className="terms">
        <summary>Why? Score breakdown ({r.actualScore} yours vs {r.engineScore} engine)</summary>
        <table>
          <thead><tr><th /><th>You</th><th>Engine</th></tr></thead>
          <tbody>
            {keys.map(k => (r.engineTerms[k] || r.actualTerms[k]) ? (
              <tr key={k} className={Math.round(r.engineTerms[k] - r.actualTerms[k]) > 0 ? 'worse' : ''}>
                <td>{TERM_LABEL[k]}</td><td>{Math.round(r.actualTerms[k])}</td><td>{Math.round(r.engineTerms[k])}</td>
              </tr>
            ) : null)}
          </tbody>
        </table>
      </details>
    </div>
  );
}

export function MoveList({ a, idx, onJump }: { a: Analysis; idx: number; onJump: (i: number) => void }) {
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
              {r && <LabelBadge label={r.label} small />}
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
  const c = lookup(name);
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

export function PrizePanel({ a, side, stadium, marked, setMarked, atSearch, onNeedDeck }: {
  a: Analysis; side: Side; stadium?: Snapshot['stadium']; marked: Record<string, number>; setMarked: (m: Record<string, number>) => void; atSearch: boolean; onNeedDeck: () => void;
}) {
  if (!a.deck.length) {
    return (
      <div className="card">
        <div className="card-title">Your Prize cards</div>
        <p>Add your deck list to see which cards could be prized. Every card from your list that hasn't shown up yet is either in your deck or in your Prizes.</p>
        <button className="btn" onClick={onNeedDeck}>Add deck list</button>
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
