import { useState } from 'react';
import { RotomSays } from './Rotom';
import { afterVerdict, isAiLabeler, type LabelRecord } from '../library';
import { CONSENT_VERSION, POOL_LIMITS, STATUS_TEXT, type PoolShare } from '../share';

/**
 * Sharing a game into the training pool (docs/training-pool-plan.md, part 2): the consent panel, and a shared game's
 * status with Withdraw. Signed in only. The database decides what's accepted; these only explain and ask.
 */

/** Turns labeled under a labeler name, among this game's labels. */
const turnsBy = (labels: LabelRecord[], name: string) => new Set(labels.filter(l => l.labeler === name).map(l => l.seq)).size;

/**
 * What the player agrees to (version CONSENT_VERSION: raise it in share.ts whenever this text changes, so each share
 * records which text it was given under).
 */
function ConsentText() {
  return (
    <ul className="consent small">
      <li><b>What's shared:</b> this game's battle log with both players' names taken out (you become PlayerMe, your
        opponent PlayerOpp), its deck list if you added one, your labels, and the labels of any AI models you tick below.</li>
      <li><b>What it's for:</b> tuning the engine that rates everyone's games. A check runs on each shared game, and the
        site's admins can read shared games and labels to curate the pool. Other players can't see them.</li>
      <li><b>You can withdraw it at any time,</b> here or on your battle logs page, and future fits won't use it.</li>
      <li><b>Weights already adopted can't be unlearned:</b> an engine version tuned with your game before you withdrew
        it stays as it is.</li>
    </ul>
  );
}

/**
 * The consent panel: who labeled this game, which AI models to include, and the share itself. `labels` are this game's
 * labels, `person` the player's own labeler name. onShare returns why the share failed, or null.
 */
export function ShareConsent({ person, labels: all, onShare, onCancel }: {
  person: string; labels: LabelRecord[];
  onShare: (models: string[]) => Promise<string | null>; onCancel?: () => void;
}) {
  // Labels given or changed after the engine's view was shown aren't shared (share.ts prepareShare).
  const labels = all.filter(l => !afterVerdict(l));
  const late = all.filter(l => l.labeler === person && afterVerdict(l)).length;
  const models = [...new Set(labels.map(l => l.labeler).filter(n => n !== person && isAiLabeler(n)))].sort();
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const mine = turnsBy(labels, person);
  const count = labels.filter(l => l.labeler === person || ticked.has(l.labeler)).length;
  const share = async () => {
    setBusy(true); setError(undefined);
    const err = await onShare([...ticked]).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
    setBusy(false);
    if (err) setError(err);
  };
  return (
    <div className="share-consent">
      <RotomSays mood="inspired">
        <p>Share this game to help tune the engine for everyone? Here's what that means:</p>
        <ConsentText />
      </RotomSays>
      <fieldset className="share-labels small">
        <legend>Labels to share</legend>
        <div>{mine ? `Yours (“${person}”): ${mine} turn${mine === 1 ? '' : 's'}` : `You (“${person}”) ${late ? "didn't label any of this game's turns before seeing the engine's view" : "haven't labeled this game yet"}.`}</div>
        {late > 0 && <div className="muted">{late} rating{late === 1 ? '' : 's'} you gave or changed after seeing the engine's view {late === 1 ? "isn't" : "aren't"} shared.</div>}
        {models.map(m => (
          <label key={m} className="row gap">
            <input type="checkbox" checked={ticked.has(m)} disabled={busy}
              onChange={e => setTicked(t => { const n = new Set(t); if (e.target.checked) n.add(m); else n.delete(m); return n; })} />
            {m}: {turnsBy(labels, m)} turns
          </label>
        ))}
        {count > POOL_LIMITS.labels && <div className="callout">That's {count} labels: the pool takes at most {POOL_LIMITS.labels} for one game.</div>}
      </fieldset>
      <div className="row gap wrap">
        <button className="btn small primary" disabled={busy || !count} onClick={share}>{busy ? 'Sharing…' : 'Agree and share'}</button>
        {onCancel && <button className="btn small ghost" disabled={busy} onClick={onCancel}>Not now</button>}
        {!count && <span className="muted small">Label some of your turns first.</span>}
      </div>
      <p className="muted small">At most {POOL_LIMITS.perDay} shares a day. Consent version {CONSENT_VERSION}.</p>
      {error && <p className="small callout" role="alert">{error}</p>}
    </div>
  );
}

/** A shared game's status, the reason for a hold or a rejection, and Withdraw. onWithdraw returns an error, or null. */
export function ShareStatus({ share, onWithdraw }: { share: PoolShare; onWithdraw: (id: string) => Promise<string | null> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const withdraw = async () => {
    if (!confirm('Withdraw this game from the training pool? Its labels go with it, and future fits won\'t use it.')) return;
    setBusy(true); setError(undefined);
    const err = await onWithdraw(share.id).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
    setBusy(false);
    if (err) setError(err);
  };
  return (
    <div className="share-status small">
      <div className="row gap wrap">
        <span className={`pool-chip ${share.status}`}>{STATUS_TEXT[share.status]}</span>
        <button className="btn small ghost" disabled={busy} onClick={withdraw}>{busy ? 'Withdrawing…' : 'Withdraw'}</button>
      </div>
      {share.reason && (share.status === 'held' || share.status === 'rejected') && <div className="muted">{share.reason}</div>}
      {error && <div className="callout" role="alert">{error}</div>}
    </div>
  );
}

/**
 * The share card on a game's summary. `share` is the game's share, null when it isn't shared, and undefined while that's
 * still being found out.
 */
export function ShareCard({ share, person, labels, onShare, onWithdraw }: {
  share: PoolShare | null | undefined; person: string; labels: LabelRecord[];
  onShare: (models: string[]) => Promise<string | null>; onWithdraw: (id: string) => Promise<string | null>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="card share-card">
      <div className="card-title">Share for training</div>
      {share === undefined && <p className="muted small">Checking whether you've shared this game…</p>}
      {share && <ShareStatus share={share} onWithdraw={onWithdraw} />}
      {share === null && (open
        ? <ShareConsent person={person} labels={labels} onCancel={() => setOpen(false)} onShare={async m => { const e = await onShare(m); if (!e) setOpen(false); return e; }} />
        : (
          <div className="row gap wrap">
            <span className="muted small">Add this game and your labels to the pool that tunes the engine for everyone.</span>
            <button className="btn small" onClick={() => setOpen(true)}>Share for training</button>
          </div>
        ))}
    </div>
  );
}
