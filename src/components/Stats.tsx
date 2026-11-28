import { useMemo, useState } from 'react';
import { analyze } from '../engine/analyze';
import { ENGINE_VERSION, type Label } from '../engine/policy';
import { agreement, confusion, distance, ENGINE_COLS, HUMAN_ROWS, type Pair } from '../engine/agreement';
import { SOURCE_LABEL, type GameRecord, type LabelRecord } from '../library';
import { HumanBadge, LabelBadge } from './Panels';

type Basis = 'live' | 'stored';
interface Row extends Pair { l: LabelRecord; g: GameRecord }

const pct = (x: number | null) => (x === null ? '–' : `${Math.round(100 * x)}%`);
const kap = (x: number | null) => (x === null ? '–' : x.toFixed(2));

export function Stats({ games, labels, onOpenTurn, onBack }: {
  games: GameRecord[]; labels: LabelRecord[]; onOpenTurn: (gameId: string, seq: number) => void; onBack: () => void;
}) {
  const [basis, setBasis] = useState<Basis>('live');
  const [who, setWho] = useState('all');
  // The current engine's label for every turn: re-run the review on each stored log (deterministic).
  const live = useMemo(() => {
    const m = new Map<string, Label>();
    for (const g of games) {
      const a = analyze(g.log, g.deck, g.swap);
      if ('error' in a) continue;
      for (const r of a.reviews) m.set(`${g.id}#${r.seq}`, r.label);
    }
    return m;
  }, [games]);
  const labelers = [...new Set(labels.map(l => l.labeler))].sort();
  const byId = new Map(games.map(g => [g.id, g]));
  const rows: Row[] = labels.flatMap(l => {
    const g = byId.get(l.gameId);
    if (!g || (who !== 'all' && l.labeler !== who)) return [];
    const engine = basis === 'live' ? live.get(`${g.id}#${l.seq}`) ?? l.engine.label : l.engine.label;
    return [{ human: l.label, engine, l, g }];
  });
  const all = agreement(rows);
  const m = confusion(rows);
  const stale = labels.filter(l => l.engine.version !== ENGINE_VERSION).length;
  const groups: [string, (r: Row) => string][] = [
    ['Source', r => SOURCE_LABEL[r.g.source]],
    ['Your deck', r => r.g.userDeck || '–'],
    ['Opponent deck', r => r.g.oppDeck || '–'],
    ['Engine version', r => (basis === 'live' ? `v${ENGINE_VERSION} (current)` : `v${r.l.engine.version}`)],
    ['Labeler', r => r.l.labeler],
    ['Confidence', r => ['Low', 'Medium', 'High'][r.l.confidence - 1]],
  ];
  const far = rows.map(r => ({ r, d: distance(r) })).filter(x => x.d !== null && x.d >= 2).sort((a, b) => b.d! - a.d!).slice(0, 20);

  return (
    <main className="review-screen">
      <header className="topbar">
        <button className="icon-btn" onClick={onBack} aria-label="Back to library">←</button>
        <div className="matchup"><b>You vs the engine</b> <span className="muted">{rows.length} labeled turns</span></div>
      </header>
      <div className="card row gap wrap">
        <span className="muted small">Compare with</span>
        <button className={`btn small ${basis === 'live' ? 'on' : 'ghost'}`} onClick={() => setBasis('live')}>Current engine</button>
        <button className={`btn small ${basis === 'stored' ? 'on' : 'ghost'}`} onClick={() => setBasis('stored')}>Engine when labeled</button>
        {labelers.length > 1 && (
          <select value={who} onChange={e => setWho(e.target.value)} aria-label="Labeler">
            <option value="all">All labelers</option>
            {labelers.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        )}
      </div>
      {stale > 0 && <p className="callout">{stale} labels were made with an older engine. “Current engine” re-runs the review on those games.</p>}

      <div className="card">
        <div className="stat-tiles">
          <div><b>{all.n}</b><span>comparable turns</span></div>
          <div><b>{pct(all.exact)}</b><span>exact match</span></div>
          <div><b>{pct(all.withinOne)}</b><span>within one step</span></div>
          <div><b>{kap(all.kappa)}</b><span>weighted kappa</span></div>
        </div>
        <p className="muted small">Kappa: 1 is perfect agreement, 0 is no better than chance. Left out: {all.unsure} unsure, {all.unrated} unrated by the engine.</p>
      </div>

      <div className="card">
        <div className="card-title">Your label × engine label</div>
        <table className="confusion">
          <thead><tr><th>You \ Engine</th>{ENGINE_COLS.map(c => <th key={c}><LabelBadge label={c} small /></th>)}</tr></thead>
          <tbody>
            {HUMAN_ROWS.map((h, i) => (
              <tr key={h}>
                <th><HumanBadge label={h} small /> <span className="small">{h}</span></th>
                {m[i].map((v, j) => <td key={j} className={v ? (h === ENGINE_COLS[j] ? 'diag' : 'off') : ''}>{v || ''}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {groups.map(([title, key]) => {
        const buckets = new Map<string, Row[]>();
        for (const r of rows) buckets.set(key(r), [...(buckets.get(key(r)) ?? []), r]);
        if (buckets.size < 1) return null;
        return (
          <div className="card" key={title}>
            <div className="card-title">By {title.toLowerCase()}</div>
            <table className="confusion breakdown">
              <thead><tr><th /><th>n</th><th>Exact</th><th>±1</th><th>Kappa</th></tr></thead>
              <tbody>
                {[...buckets.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, rs]) => {
                  const a = agreement(rs);
                  return <tr key={k}><th>{k}</th><td>{a.n}</td><td>{pct(a.exact)}</td><td>{pct(a.withinOne)}</td><td>{kap(a.kappa)}</td></tr>;
                })}
              </tbody>
            </table>
          </div>
        );
      })}

      <div className="card">
        <div className="card-title">Biggest disagreements</div>
        {!far.length && <p className="muted small">None two or more steps apart.</p>}
        <ul className="disagree">
          {far.map(({ r, d }) => (
            <li key={`${r.l.gameId}#${r.l.seq}#${r.l.labeler}`}>
              <button className="move" onClick={() => onOpenTurn(r.g.id, r.l.seq)}>
                <HumanBadge label={r.human} small /> vs <LabelBadge label={r.engine} small /> <b>Turn {r.l.turn}</b>
                <span className="muted"> · {r.g.userDeck} vs {r.g.oppDeck} · {d} steps</span>
                {r.l.betterLine && <div className="small">“{r.l.betterLine}”</div>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
