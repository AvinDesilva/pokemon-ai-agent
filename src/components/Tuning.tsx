import { useState } from 'react';
import { ENGINE_VERSION, LABEL_GAPS, TERM_LABEL, W } from '../engine/policy';
import { ADD_TERMS, buildDataset, propose, TERM_KEYS, TUNE, type Proposal, type TermKey } from '../engine/tuning';
import { isAiLabeler, type GameRecord, type LabelRecord } from '../library';
import { RotomSays } from './Rotom';

const pct = (x: number | null) => (x === null ? '–' : `${Math.round(100 * x)}%`);
const kap = (x: number | null) => (x === null ? '–' : x.toFixed(2));
const KIND = { reference: 'You', person: 'Player', ai: 'AI model' } as const;
/** What each W entry weighs. Prizes and Winning also weigh the look-ahead's Prize cards and win chances. */
const WEIGHT_LABEL: Record<TermKey, string> = {
  prizes: 'Prize cards (this turn and the next two)', win: 'Winning (now or on the next two turns)',
  exposure: TERM_LABEL.exposure, readyNext: TERM_LABEL.readyNext, pressure: TERM_LABEL.pressure,
  evolution: TERM_LABEL.evolution, bench: TERM_LABEL.bench, energy: TERM_LABEL.energy,
};

/**
 * Phase 5 on the Stats page: fit the engine's weights to the labels, check the fit on games it didn't see, and download
 * the result as a proposal for review. Nothing here changes the engine.
 */
export function Tuning({ games, labels, labeler, onOpenTurn, onDownload }: {
  games: GameRecord[]; labels: LabelRecord[];
  /** The user's own labeler name: the fit's trust root. */
  labeler: string;
  onOpenTurn: (gameId: string, seq: number) => void;
  onDownload: (name: string, text: string) => void;
}) {
  const [includeAi, setIncludeAi] = useState(true);
  const [busy, setBusy] = useState(false);
  const [p, setP] = useState<Proposal>();
  const mine = labels.filter(l => l.labeler === labeler).length;
  // The trust root must be a person: an AI model's name can't be the reference.
  const badRef = isAiLabeler(labeler);

  const run = () => {
    setBusy(true);
    // Let "Fitting…" paint before the work starts.
    setTimeout(() => {
      try { setP(propose(buildDataset(games, labels, labeler, includeAi), labeler, ENGINE_VERSION)); } finally { setBusy(false); }
    }, 0);
  };

  return (
    <div className="card tuning">
      <div className="card-title">Refine the engine</div>
      <RotomSays mood="determined">
        <p>
          I can fit the engine's weights to your labels and check the fit on games it didn't see. Your labels are the
          reference: another player's, or an AI model's, only count once they've labeled {TUNE.minShared}+ of the same turns
          as you and agree with you (kappa {TUNE.minKappa}+), and together they never outweigh you.
          Nothing here changes the engine. You get a proposal file to review; adopting it is a code change.
        </p>
      </RotomSays>
      <div className="row gap wrap">
        <label className="row gap small">
          <input type="checkbox" checked={includeAi} onChange={e => { setIncludeAi(e.target.checked); setP(undefined); }} />
          Include AI models' labels (they pass the same agreement check)
        </label>
        <span style={{ flex: 1 }} />
        <button className="btn small primary" onClick={run} disabled={busy || !mine || badRef}>{busy ? 'Fitting…' : 'Fit weights'}</button>
      </div>
      {badRef && <p className="callout small">Your labeler name looks like an AI model's (“ai:…”, or an older “claude…” name). Pick your own name in Battle logs first.</p>}
      {!mine && !badRef && <p className="muted small">Label some of your turns as “{labeler}” first: the fit is checked against your labels.</p>}
      {p && <ProposalView p={p} onOpenTurn={onOpenTurn} onDownload={onDownload} />}
    </div>
  );
}

function ProposalView({ p, onOpenTurn, onDownload }: { p: Proposal; onOpenTurn: (gameId: string, seq: number) => void; onDownload: (name: string, text: string) => void }) {
  const v = p.validation;
  const gaps = [['Best', LABEL_GAPS.best, p.fit.labelGaps.best], ['Good', LABEL_GAPS.good, p.fit.labelGaps.good], ['Inaccuracy', LABEL_GAPS.inaccuracy, p.fit.labelGaps.inaccuracy]] as const;
  const excluded = Object.entries(p.dataset.excluded).filter(([, n]) => n > 0);
  return (
    <>
      {p.gate.ready ? (
        <RotomSays mood="joyous"><p><b>Ready for review.</b> The fit beats today's weights on games it didn't see. Download the proposal and check it before changing W.</p></RotomSays>
      ) : (
        <RotomSays mood="sigh">
          <p><b>Not ready yet.</b> Keep it as a preview: </p>
          <ul className="small">{p.gate.reasons.map(r => <li key={r}>{r}</li>)}</ul>
        </RotomSays>
      )}

      <div className="stat-tiles">
        <div><b>{p.dataset.rows}</b><span>turns fitted ({p.dataset.referenceRows} yours)</span></div>
        <div><b>{kap(v.current.kappa)}</b><span>today, kappa with you</span></div>
        <div><b>{kap(v.fitted.kappa)}</b><span>fit, on unseen games</span></div>
        <div><b>{pct(v.fitted.exact)}</b><span>fit, exact on unseen</span></div>
      </div>

      <table className="confusion breakdown">
        <thead><tr><th>Labeler</th><th>Who</th><th>Turns</th><th>Shared</th><th>Kappa</th><th>Weight</th><th /></tr></thead>
        <tbody>
          {p.labelers.map(l => (
            <tr key={l.name}>
              <th>{l.name}</th><td className="small">{KIND[l.kind]}</td><td>{l.rows}</td><td>{l.kind === 'reference' ? '–' : l.shared}</td>
              <td>{l.kind === 'reference' ? '–' : kap(l.kappa)}</td><td>{l.status === 'counted' ? pct(l.share) : '0%'}</td>
              <td className="small">{l.status === 'counted' ? 'Counted' : <span title={l.reason}>{l.status === 'excluded' ? 'Left out' : 'Quarantined'}: {l.reason}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <table className="confusion breakdown">
        <thead><tr><th>Term</th><th>Today</th><th>Proposed</th><th>×</th></tr></thead>
        <tbody>
          {TERM_KEYS.map(k => {
            const x = p.fit.multipliers[k];
            return (
              <tr key={k}>
                <th>{WEIGHT_LABEL[k]}</th>
                <td>{W[k]}</td>
                <td>{p.fit.W[k]}</td>
                <td className={Math.abs(x - 1) >= 0.25 ? 'off' : ''}>{x.toFixed(2)}</td>
              </tr>
            );
          })}
          {/* Terms added from Phase B on start at 0 and are fitted additively (points per unit). */}
          {ADD_TERMS.map(t => (
            <tr key={t.key}>
              <th>{t.label} <span className="muted">(new)</span></th>
              <td>{t.w}</td>
              <td>{p.fit.added[t.key] ?? 0}</td>
              <td>–</td>
            </tr>
          ))}
          {gaps.map(([name, now, next]) => (
            <tr key={name}><th>{name} up to</th><td>{now}</td><td>{next}</td><td>{(next / now).toFixed(2)}</td></tr>
          ))}
        </tbody>
      </table>

      {v.decks.length > 0 && (
        <table className="confusion breakdown">
          <thead><tr><th>Deck left out</th><th>n</th><th>Today</th><th>Fit</th></tr></thead>
          <tbody>{v.decks.map(d => <tr key={d.deck}><th>{d.deck}</th><td>{d.n}</td><td>{kap(d.current)}</td><td>{kap(d.fitted)}</td></tr>)}</tbody>
        </table>
      )}

      {p.changes.length > 0 && (
        <details className="small">
          <summary>{p.changes.length} turns would change label</summary>
          <ul className="disagree">
            {p.changes.map(c => (
              <li key={`${c.gameId}#${c.seq}`}>
                <button className="move" onClick={() => onOpenTurn(c.gameId, c.seq)}>
                  <b>Turn {c.turn}</b> {c.from} → {c.to} <span className="muted">· {c.labeler} said {c.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {excluded.length > 0 && (
        <details className="small">
          <summary>Left out of the fit</summary>
          <ul>{excluded.map(([why, n]) => <li key={why}>{n} {why}</li>)}</ul>
        </details>
      )}
      <div className="row gap wrap">
        <button className="btn small" onClick={() => onDownload(`battle-review-proposal-v${p.engineVersion}-${p.dataset.fingerprint}.json`, JSON.stringify(p, null, 1))}>Download proposal</button>
        <span className="muted small">Fingerprint {p.dataset.fingerprint}. To adopt it: change W and LABEL_GAPS in policy.ts in a PR (it gets a new engine version when it merges), and re-check Stats.</span>
      </div>
    </>
  );
}
