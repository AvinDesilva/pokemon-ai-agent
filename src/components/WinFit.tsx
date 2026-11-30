import { useState } from 'react';
import { ENGINE_VERSION } from '../engine/policy';
import { WIN_KEYS, type WinKey } from '../engine/summary';
import { buildWinDataset, ENDING_LABEL, proposeWin, WINFIT, type Bin, type Ending, type WinProposal } from '../engine/winfit';
import type { GameRecord } from '../library';
import { RotomSays } from './Rotom';

const WEIGHT_LABEL: Record<WinKey, string> = {
  intercept: 'Starting lean (intercept)', prizeLead: 'Prize lead', activeReady: 'Active Pokémon can attack',
  energyLead: 'Energy lead', nextToAct: 'Moves next', wentFirst: 'Went first', phase: 'Prize lead late in the game',
};
const num = (x: number | null, d = 3) => (x === null ? '–' : x.toFixed(d));
const pct = (x: number | null) => (x === null ? '–' : `${Math.round(100 * x)}%`);

/**
 * Phase B on the Stats page: fit the win chart's weights to the results of saved games, check the fit on the latest
 * games, and download it as a proposal. Nothing here changes the chart.
 */
export function WinFit({ games, onDownload }: { games: GameRecord[]; onDownload: (name: string, text: string) => void }) {
  const [includeConceded, setIncludeConceded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [p, setP] = useState<WinProposal>();
  const withResult = games.filter(g => g.winner).length;

  const run = () => {
    setBusy(true);
    setTimeout(() => {
      try { setP(proposeWin(buildWinDataset(games, { includeConceded }), ENGINE_VERSION, { includeConceded })); } finally { setBusy(false); }
    }, 0);
  };

  return (
    <div className="card tuning">
      <div className="card-title">Fit the win chart</div>
      <RotomSays mood="determined">
        <p>
          The win chart's weights are a first guess. I can fit them to who actually won your saved games, then check the
          fit on your latest {Math.round(100 * WINFIT.testShare)}% of games, which it never sees. Each game counts once,
          however long it was. Games that ended on time are left out, because the board didn't decide them. Nothing here
          changes the chart: you get a proposal file to review.
        </p>
      </RotomSays>
      <div className="row gap wrap">
        <label className="row gap small">
          <input type="checkbox" checked={includeConceded} onChange={e => { setIncludeConceded(e.target.checked); setP(undefined); }} />
          Include games that ended in a concession
        </label>
        <span style={{ flex: 1 }} />
        <button className="btn small primary" onClick={run} disabled={busy || !withResult}>{busy ? 'Fitting…' : 'Fit the win chart'}</button>
      </div>
      {!withResult && <p className="muted small">Save some finished games first: the fit needs to know who won.</p>}
      {p && <WinProposalView p={p} onDownload={onDownload} />}
    </div>
  );
}

function WinProposalView({ p, onDownload }: { p: WinProposal; onDownload: (name: string, text: string) => void }) {
  const v = p.validation;
  const excluded = Object.entries(p.dataset.excluded).filter(([, n]) => n > 0);
  return (
    <>
      {p.gate.ready ? (
        <RotomSays mood="joyous"><p><b>Ready for review.</b> On your latest games the fit predicts the winner better than today's weights. Download the proposal and check it before changing the chart.</p></RotomSays>
      ) : (
        <RotomSays mood="sigh">
          <p><b>Not ready yet.</b> Keep it as a preview: </p>
          <ul className="small">{p.gate.reasons.map(r => <li key={r}>{r}</li>)}</ul>
        </RotomSays>
      )}

      <div className="stat-tiles">
        <div><b>{p.dataset.games}</b><span>games ({p.dataset.test} held out)</span></div>
        <div><b>{num(v.current.logLoss)}</b><span>today, log loss on held out</span></div>
        <div><b>{num(v.fitted.logLoss)}</b><span>fit, log loss on held out</span></div>
        <div><b>{num(v.base.logLoss)}</b><span>flat guess ({pct(p.dataset.trainWinRate)} wins, as in the older games)</span></div>
      </div>
      <p className="muted small">
        Lower is better. Log loss punishes a confident wrong call; the Brier score is {num(v.current.brier)} today and {num(v.fitted.brier)} for the fit.
        Fitting only the starting lean gives a log loss of {num(v.leanOnly.logLoss)}: the fit has to beat that too, so its gain comes from the board, not your win rate.
        {p.dataset.testFrom && <> The held-out games were played from {p.dataset.testFrom} to {p.dataset.testTo}.</>}
      </p>

      <table className="confusion breakdown">
        <thead><tr><th>Weight</th><th>Today</th><th>Proposed</th></tr></thead>
        <tbody>
          {WIN_KEYS.map(k => (
            <tr key={k}>
              <th>{WEIGHT_LABEL[k]}</th>
              <td>{p.weights.current[k]}</td>
              <td className={Math.abs(p.weights.proposed[k] - p.weights.current[k]) >= 0.1 ? 'off' : ''}>{p.weights.proposed[k]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {Math.abs(p.weights.proposed.intercept) >= 0.1 && (
        <p className="callout small">
          The starting lean ({p.weights.proposed.intercept}) is your own win rate ({pct(p.dataset.winRate)}) showing through. Adopting it
          moves an even board off 50% on your games; you may prefer to adopt the other weights and keep the lean at 0.
        </p>
      )}

      {p.dataset.test > 0 && <ReliabilityPlot today={v.reliability.current} fitted={v.reliability.fitted} />}

      <details className="small">
        <summary>How the games ended</summary>
        <ul>{(Object.entries(p.dataset.endings) as [Ending, number][]).filter(([, n]) => n > 0).map(([k, n]) => <li key={k}>{n} {ENDING_LABEL[k]}</li>)}</ul>
      </details>
      {excluded.length > 0 && (
        <details className="small">
          <summary>Left out of the fit</summary>
          <ul>{excluded.map(([why, n]) => <li key={why}>{n} {why}</li>)}</ul>
        </details>
      )}
      <div className="row gap wrap">
        <button className="btn small" onClick={() => onDownload(`battle-review-wincurve-v${p.engineVersion}-${p.dataset.fingerprint}.json`, JSON.stringify(p, null, 1))}>Download proposal</button>
        <span className="muted small">Fingerprint {p.dataset.fingerprint}. To adopt it: change WIN_WEIGHTS in summary.ts to the proposed weights.</span>
      </div>
    </>
  );
}

/** Predicted chance against how often those positions were actually won, on the held-out games: closer to the diagonal is better. */
export function ReliabilityPlot({ today, fitted }: { today: Bin[]; fitted: Bin[] }) {
  const w = 320; const h = 220; const pad = 30;
  const X = (q: number) => pad + q * (w - 2 * pad);
  const Y = (q: number) => h - pad - q * (h - 2 * pad);
  const shown = (bins: Bin[]) => bins.filter(b => b.meanP !== null && b.rate !== null);
  const path = (bins: Bin[]) => shown(bins).map((b, i) => `${i ? 'L' : 'M'}${X(b.meanP!).toFixed(1)},${Y(b.rate!).toFixed(1)}`).join(' ');
  const tip = (who: string, b: Bin) => `${who}: predicted ${pct(b.meanP)}, won ${pct(b.rate)} (${b.points} positions)`;
  return (
    <figure className="diagram">
      <div className="chart-wrap reliability">
        <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Reliability on held-out games: predicted chance of winning against how often those positions were won, for today's weights and the fit. The table below lists the values.">
          <line className="grid" x1={X(0)} x2={X(1)} y1={Y(0)} y2={Y(0)} />
          <line className="grid" x1={X(0)} x2={X(0)} y1={Y(0)} y2={Y(1)} />
          <line className="diag" x1={X(0)} y1={Y(0)} x2={X(1)} y2={Y(1)} />
          <path className="today-line" d={path(today)} />
          <path className="fitted-line" d={path(fitted)} />
          {shown(today).map(b => (
            <rect key={`t${b.lo}`} className="today" x={X(b.meanP!) - 5} y={Y(b.rate!) - 5} width={10} height={10}><title>{tip("Today's weights", b)}</title></rect>
          ))}
          {shown(fitted).map(b => (
            <circle key={`f${b.lo}`} className="fitted" cx={X(b.meanP!)} cy={Y(b.rate!)} r={5}><title>{tip('Fit', b)}</title></circle>
          ))}
          <text className="axis" x={X(0) - 4} y={h - 8}>0%</text>
          <text className="axis" x={X(1) - 30} y={h - 8}>100%</text>
          <text className="axis" x={4} y={Y(1) + 4}>100%</text>
        </svg>
      </div>
      <div className="axis-caption">Across: predicted chance. Up: how often it was won. On the dashed line, the chart is exactly right.</div>
      <div className="legend"><span><i className="key today" />Today's weights</span><span><i className="key fitted" />Fit (older games only)</span></div>
      <details className="small">
        <summary>Table of these points</summary>
        <table className="confusion breakdown">
          <thead><tr><th>Predicted</th><th>Positions</th><th>Today: predicted / won</th><th>Fit: predicted / won</th></tr></thead>
          <tbody>
            {today.map((b, i) => (b.points || fitted[i].points) ? (
              <tr key={b.lo}>
                <th>{pct(b.lo)}–{pct(b.hi)}</th><td>{b.points} / {fitted[i].points}</td>
                <td>{pct(b.meanP)} / {pct(b.rate)}</td><td>{pct(fitted[i].meanP)} / {pct(fitted[i].rate)}</td>
              </tr>
            ) : null)}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
