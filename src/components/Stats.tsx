import { useMemo, useState } from 'react';
import { deckReadiness, TRUST_MAX_UNRATED } from '../engine/health';
import { useSummaries } from '../useSummaries';
import { ENGINE_VERSION, type Label } from '../engine/policy';
import { agreement, busiestPair, callRecord, confusion, distance, ENGINE_COLS, HUMAN_ROWS, ORDINAL, raterAgreement, raterConfusion, raterPairs, type Pair } from '../engine/agreement';
import { SOURCE_LABEL, afterVerdict, firstLabel, type GameRecord, type LabelRecord } from '../library';
import { HumanBadge, LabelBadge } from './Panels';
import { SiteBar } from './SiteNav';
import { Tuning } from './Tuning';
import { WinFit } from './WinFit';

type Basis = 'live' | 'stored';
interface Row extends Pair { l: LabelRecord; g: GameRecord }

const pct = (x: number | null) => (x === null ? '–' : `${Math.round(100 * x)}%`);
const kap = (x: number | null) => (x === null ? '–' : x.toFixed(2));

export function Stats({ games, labels, labeler, onOpenTurn, onBack, onDownload, footer }: {
  games: GameRecord[]; labels: LabelRecord[];
  /** The user's own labeler name: 'You vs the engine' starts on their labels, not every labeler's pooled. */
  labeler?: string;
  /** Saves a file (the weight-fit and win-chart proposals). Without it, the fits aren't offered. */
  onDownload?: (name: string, text: string) => void; onOpenTurn: (gameId: string, seq: number) => void; onBack: () => void;
  /** The site footer, shown at the end of the page. */
  footer?: React.ReactNode;
}) {
  const [basis, setBasis] = useState<Basis>('live');
  // The user's own track record of calls (agreement.ts callRecord), shown first: the part of this page that's about them.
  const mineRec = useMemo(() => callRecord(labels.filter(l => l.labeler === (labeler ?? 'me'))), [labels, labeler]);
  const [chosen, setWho] = useState<string>();
  /** The two labelers compared with each other (the pair with the most shared turns until one is picked). */
  const [pick, setPick] = useState<[string, string]>();
  // The current engine's label for every turn, from each game's kept summary or its review in the background
  // (useSummaries.ts), so the page never freezes; a turn not read yet falls back to the label stored with it.
  const sums = useSummaries(games);
  const live = useMemo(() => {
    const m = new Map<string, Label>();
    for (const [id, ls] of sums.labels) for (const [seq, label] of ls) m.set(`${id}#${seq}`, label);
    return m;
  }, [sums.labels]);
  const ready = useMemo(() => deckReadiness(games.flatMap(g => {
    const h = sums.health.get(g.id);
    return h ? [{ deck: g.userDeck || '–', health: h }] : [];
  })), [games, sums.health]);
  const trust = new Map(ready.map(d => [d.deck, d]));
  const labelers = [...new Set(labels.map(l => l.labeler))].sort();
  // Until one is picked: the user's own labels when they have any, else everyone's.
  const who = chosen ?? (labeler && labelers.includes(labeler) ? labeler : 'all');
  const byId = new Map(games.map(g => [g.id, g]));
  const rows: Row[] = labels.flatMap(l => {
    const g = byId.get(l.gameId);
    // A label given or changed after seeing the engine's view isn't blind, so it doesn't count as agreement (callRecord keeps the call).
    if (!g || (who !== 'all' && l.labeler !== who) || afterVerdict(l)) return [];
    const engine = basis === 'live' ? live.get(`${g.id}#${l.seq}`) ?? l.engine.label : l.engine.label;
    return [{ human: l.label, engine, l, g }];
  });
  const all = agreement(rows);
  const m = confusion(rows);
  const changed = labels.filter(l => byId.has(l.gameId) && (who === 'all' || l.labeler === who) && afterVerdict(l)).length;
  const stale = labels.filter(l => l.engine.version !== ENGINE_VERSION).length;
  // A group's rows sort by size, or by key (newest first) when byKey is set.
  const groups: [string, (r: Row) => string, boolean?][] = [
    ['Source', r => SOURCE_LABEL[r.g.source]],
    ['Your deck', r => r.g.userDeck || '–'],
    ['Who went first', r => firstLabel(r.g)],
    ['Month played', r => r.g.playedOn?.slice(0, 7) ?? 'Unknown', true],
    ['Opponent deck', r => r.g.oppDeck || '–'],
    ['Engine version', r => (basis === 'live' ? `v${ENGINE_VERSION} (current)` : `v${r.l.engine.version}`)],
    ['Labeler', r => r.l.labeler],
    ['Confidence', r => ['Low', 'Medium', 'High'][r.l.confidence - 1]],
  ];
  const known = (n?: string) => !!n && labelers.includes(n);
  const inLibrary = labels.filter(l => byId.has(l.gameId) && !afterVerdict(l));
  const pair = pick && known(pick[0]) && known(pick[1]) ? pick : busiestPair(inLibrary);
  const shared = pair ? raterPairs(inLibrary, pair[0], pair[1]) : [];
  const ra = raterAgreement(shared);
  const rm = raterConfusion(shared);
  const step = (l: string) => ORDINAL.indexOf(l as (typeof ORDINAL)[number]);
  const apart = shared.map(p => ({ p, d: step(p.a) >= 0 && step(p.b) >= 0 ? Math.abs(step(p.a) - step(p.b)) : 0 }))
    .filter(x => x.d >= 2).sort((a, b) => b.d - a.d).slice(0, 10);
  const far = rows.map(r => ({ r, d: distance(r) })).filter(x => x.d !== null && x.d >= 2).sort((a, b) => b.d! - a.d!).slice(0, 20);

  return (
    <main className="review-screen">
      <SiteBar title={<b>You vs the engine</b>} sub={<span className="muted"> {rows.length} labeled turns</span>} back={{ label: 'Back to battle logs', onClick: onBack }} />
      {mineRec.calls > 0 && (
        <div className="card calls-card">
          <div className="card-title">Your calls</div>
          <p className="muted small">{mineRec.calls} turns you rated before Rotom said what it thought.</p>
          <div className="stat-tiles">
            <div><b>{pct(mineRec.agreed / mineRec.calls)}</b><span>matched Rotom</span></div>
            <div><b>{pct(mineRec.close / mineRec.calls)}</b><span>within one step</span></div>
            <div><b>{mineRec.streak}</b><span>in a row now</span></div>
            <div><b>{mineRec.best}</b><span>best run</span></div>
          </div>
          {mineRec.calls > mineRec.recent.calls && (
            <p className="muted small">Your last {mineRec.recent.calls} calls: {pct(mineRec.recent.agreed / mineRec.recent.calls)} matched
              {mineRec.recent.agreed / mineRec.recent.calls > mineRec.agreed / mineRec.calls ? ', better than your overall.' : '.'}</p>
          )}
          <p className="muted small">Each call is checked against the engine's label when you made it.</p>
        </div>
      )}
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
      {basis === 'live' && sums.unread + sums.updating > 0 && (
        <p className="muted small">Reviewing {sums.unread + sums.updating} game{sums.unread + sums.updating === 1 ? '' : 's'} with the current engine: until each is done, its turns show the engine's label from when they were labeled.</p>
      )}
      {changed > 0 && <p className="muted small">{changed === 1 ? '1 label was' : `${changed} labels were`} given or changed after seeing the engine's view, so {changed === 1 ? "it isn't" : "they aren't"} counted here.</p>}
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

      {pair && (
        <div className="card">
          <div className="card-title">Labeler × labeler</div>
          <div className="row gap wrap">
            <select value={pair[0]} onChange={e => setPick([e.target.value, pair[1]])} aria-label="First labeler">
              {labelers.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
            <span className="muted small">vs</span>
            <select value={pair[1]} onChange={e => setPick([pair[0], e.target.value])} aria-label="Second labeler">
              {labelers.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          {pair[0] === pair[1] ? <p className="muted small">Pick two different labelers.</p> : (
            <>
              <div className="stat-tiles">
                <div><b>{shared.length}</b><span>turns both labeled</span></div>
                <div><b>{pct(ra.exact)}</b><span>exact match</span></div>
                <div><b>{pct(ra.withinOne)}</b><span>within one step</span></div>
                <div><b>{kap(ra.kappa)}</b><span>weighted kappa</span></div>
              </div>
              <p className="muted small">How far labelers agree with each other is the ceiling for the engine: it can't be expected to match a labeler better than another labeler does. Left out: {ra.unsure} turns where either was unsure.</p>
              {shared.length > 0 && (
                <table className="confusion">
                  <thead><tr><th>{pair[0]} \ {pair[1]}</th>{HUMAN_ROWS.map(c => <th key={c}><HumanBadge label={c} small /></th>)}</tr></thead>
                  <tbody>
                    {HUMAN_ROWS.map((h, i) => (
                      <tr key={h}>
                        <th><HumanBadge label={h} small /> <span className="small">{h}</span></th>
                        {rm[i].map((v, j) => <td key={j} className={v ? (i === j ? 'diag' : 'off') : ''}>{v || ''}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {apart.length > 0 && (
                <ul className="disagree">
                  {apart.map(({ p, d }) => {
                    const g = byId.get(p.gameId)!;
                    return (
                      <li key={`${p.gameId}#${p.seq}`}>
                        <button className="move" onClick={() => onOpenTurn(p.gameId, p.seq)}>
                          <HumanBadge label={p.a} small /> vs <HumanBadge label={p.b} small /> <b>Turn {p.turn}</b>
                          <span className="muted"> · {g.userDeck} vs {g.oppDeck} · {d} steps</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      )}

      <div className="card">
        <div className="card-title">Your decks: can their labels be trusted?</div>
        <table className="confusion breakdown">
          <thead><tr><th /><th>Games</th><th>Turns</th><th>Unrated</th><th /></tr></thead>
          <tbody>
            {ready.map(d => (
              <tr key={d.deck}>
                <th>{d.deck}</th><td>{d.games}</td><td>{d.turns}</td><td>{pct(d.share)}</td>
                <td className="small">{d.trusted ? 'Trusted' : 'Not yet'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">
          Counts every saved game, labeled or not. A deck's labels are trusted once no more than {pct(TRUST_MAX_UNRATED)} of its turns are Unrated.
          {ready.some(d => !d.trusted) && ' Open a game from your battle logs to see why its turns are Unrated: unread log lines and cards missing from the card data are the usual causes.'}
        </p>
      </div>

      {groups.map(([title, key, byKey]) => {
        const buckets = new Map<string, Row[]>();
        for (const r of rows) buckets.set(key(r), [...(buckets.get(key(r)) ?? []), r]);
        if (buckets.size < 1) return null;
        return (
          <div className="card" key={title}>
            <div className="card-title">By {title.toLowerCase()}</div>
            <table className="confusion breakdown">
              <thead><tr><th /><th>n</th><th>Exact</th><th>±1</th><th>Kappa</th></tr></thead>
              <tbody>
                {[...buckets.entries()].sort((a, b) => (byKey
                  ? +(a[0] === 'Unknown') - +(b[0] === 'Unknown') || b[0].localeCompare(a[0]) // newest first, Unknown last
                  : b[1].length - a[1].length)).map(([k, rs]) => {
                  const a = agreement(rs);
                  const untrusted = title === 'Your deck' && trust.get(k) && !trust.get(k)!.trusted;
                  return (
                    <tr key={k}>
                      <th>{k}{untrusted && <span className="muted small" title="Too many of this deck's turns are Unrated"> (not trusted yet)</span>}</th>
                      <td>{a.n}</td><td>{pct(a.exact)}</td><td>{pct(a.withinOne)}</td><td>{kap(a.kappa)}</td>
                    </tr>
                  );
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
      {labeler && onDownload && <Tuning games={games} labels={labels} labeler={labeler} onOpenTurn={onOpenTurn} onDownload={onDownload} />}
      {onDownload && <WinFit games={games} onDownload={onDownload} />}
      {footer}
    </main>
  );
}
