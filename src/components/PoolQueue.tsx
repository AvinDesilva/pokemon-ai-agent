// /admin/pool (docs/training-pool-plan.md, part 5): the admins' queue of shared games. The list shows every game with
// the checker job's decision and reason, filtered by status, who decided and text. One game (/admin/pool/<id>) opens
// as its review, read-only, with every labeler's labels and the decision buttons: Approve, Hold or Reject with the
// reason its sharer sees, or hand it back to the job. Row-level security is the real gate.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadPoolGame, loadPoolQueue, setPoolStatus } from '../cloud';
import { analyzePool, STATUS_TEXT, type PoolStatus } from '../share';
import type { Analysis } from '../engine/analyze';
import { ENGINE_VERSION } from '../engine/policy';
import { localDate } from '../library';
import {
  accountCode, filterQueue, labelTable, labelerName, labelerOf, statusCounts, STATUSES,
  type QueueDetail, type QueueFilter, type QueueGame,
} from '../queue';
import { PATHS, linkProps, poolPath } from '../router';
import { GameScreen } from './Game';
import { RotomSays } from './Rotom';
import { SiteBar } from './SiteNav';

/** The admin pages' two sections, as links. */
export function AdminTabs({ on }: { on: 'gold' | 'pool' }) {
  return (
    <nav className="row gap wrap" aria-label="Admin sections">
      <a className={`btn small ${on === 'gold' ? 'primary' : 'ghost'}`} {...linkProps(PATHS.admin)} aria-current={on === 'gold' ? 'page' : undefined}>The gold set</a>
      <a className={`btn small ${on === 'pool' ? 'primary' : 'ghost'}`} {...linkProps(PATHS.pool)} aria-current={on === 'pool' ? 'page' : undefined}>Shared games</a>
    </nav>
  );
}

const when = (iso: string | null) => (iso ? localDate(new Date(iso)) : '');
const NOOP = () => {};

export function PoolQueuePage({ c, userId, admin, id, footer }: {
  c: SupabaseClient | null; userId?: string;
  /** Whether the player is an admin: undefined while that's being checked. */
  admin?: boolean;
  /** The shared game opened, or none for the list. */
  id?: string;
  footer: (note?: ReactNode) => ReactNode;
}) {
  const [games, setGames] = useState<{ uid: string; r: QueueGame[] | { error: string } }>();
  /** Loads the list again. If that fails, the last list stays (a saved decision isn't hidden) and the error comes back. */
  const reload = async (): Promise<string | null> => {
    if (!c || !userId) return null;
    const r = await loadPoolQueue(c);
    if ('error' in r && games && games.uid === userId && !('error' in games.r)) return r.error;
    setGames({ uid: userId, r });
    return 'error' in r ? r.error : null;
  };
  useEffect(() => {
    if (!c || !userId || !admin) return;
    let live = true;
    loadPoolQueue(c).then(r => { if (live) setGames({ uid: userId, r }); });
    return () => { live = false; };
  }, [c, userId, admin]);

  const shell = (body: ReactNode) => (
    <main className="review-screen">
      <SiteBar title={<b>Admin</b>} sub={<span className="muted"> · shared games</span>} />
      <section className="page">{body}</section>
      {footer()}
    </main>
  );
  if (!c || !userId || admin === false) {
    return shell(<RotomSays mood="surprised" title={<h1 className="page-title">Admins only</h1>}><p>This page is for the site's admins.</p></RotomSays>);
  }
  const mine = games && games.uid === userId ? games.r : undefined;
  if (admin === undefined || !mine) return shell(<RotomSays title={<h1 className="page-title">Loading…</h1>}><p>Fetching the shared games. One moment!</p></RotomSays>);
  if ('error' in mine) return shell(<RotomSays mood="dizzy" title={<h1 className="page-title">Shared games</h1>}><p className="error-text">{mine.error}</p></RotomSays>);

  if (id) {
    const g = mine.find(x => x.id === id);
    if (!g) {
      return shell(
        <>
          <RotomSays mood="surprised" title={<h1 className="page-title">Shared game not found</h1>}>
            <p>There's no shared game at this address. Its player may have withdrawn it.</p>
          </RotomSays>
          <AdminTabs on="pool" />
        </>,
      );
    }
    return <PoolGame key={id} c={c} g={g} onChanged={reload} shell={shell} footer={footer} />;
  }
  return shell(<Queue games={mine} onReload={reload} />);
}

/** The list of shared games, with filters. */
export function Queue({ games, onReload }: { games: QueueGame[]; onReload: () => Promise<string | null> }) {
  const [f, setF] = useState<QueueFilter>({ status: 'all', by: 'all', text: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = useMemo(() => filterQueue(games, f), [games, f]);
  const counts = statusCounts(games);
  return (
    <>
      <AdminTabs on="pool" />
      <RotomSays mood="inspired" title={<h1 className="page-title">Shared games</h1>}>
        <p>Every game players have shared for training, and what the hourly check decided. Open one to read it and
          approve, hold or reject it yourself. The check then leaves it alone, until you hand it back.</p>
      </RotomSays>
      <div className="card">
        <div className="card-title">The pool</div>
        <p className="small">
          {STATUSES.map((s, i) => <span key={s}>{i ? ' · ' : ''}<b>{counts[s]}</b> {s}</span>)}
          {' '}· {games.length} in all.
        </p>
        <div className="row gap wrap">
          <label className="field small-field">
            <span>Status</span>
            <select value={f.status} onChange={e => setF({ ...f, status: e.target.value as QueueFilter['status'] })}>
              <option value="all">All</option>
              {STATUSES.map(s => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
            </select>
          </label>
          <label className="field small-field">
            <span>Decided by</span>
            <select value={f.by} onChange={e => setF({ ...f, by: e.target.value as QueueFilter['by'] })}>
              <option value="all">Either</option>
              <option value="job">The check</option>
              <option value="admin">An admin</option>
            </select>
          </label>
          <label className="field small-field" style={{ flex: 1, minWidth: 160 }}>
            <span>Search</span>
            <input value={f.text} onChange={e => setF({ ...f, text: e.target.value })} placeholder="Reason, deck, id or account" />
          </label>
        </div>
        <div className="row gap wrap">
          <button className="btn small ghost" disabled={busy} onClick={async () => { setBusy(true); setError(await onReload()); setBusy(false); }}>{busy ? 'Reloading…' : 'Reload'}</button>
          {(f.status !== 'all' || f.by !== 'all' || f.text) && <button className="btn small ghost" onClick={() => setF({ status: 'all', by: 'all', text: '' })}>Clear filters</button>}
        </div>
        {error && <p className="callout small" role="alert">{error}</p>}
      </div>
      {shown.length ? (
        <ul className="library">
          {shown.map(g => (
            <li key={g.id} className="library-row open">
              <div className="lib-main">
                <div>
                  <span className={`pool-chip ${g.status}`}>{g.status}</span>{' '}
                  <b>{g.deck ?? 'Not read yet'}</b>
                  {g.decidedBy === 'admin' && <span className="muted"> · decided by an admin</span>}
                </div>
                <div className="muted small">
                  {g.turns !== null && `${g.turns} turns, ${g.unrated} Unrated · `}account {accountCode(g.userId)} · shared {when(g.createdAt)}
                  {g.checkedAt ? ` · checked ${when(g.checkedAt)} (engine v${g.checkedVersion})` : ' · not checked yet'}
                </div>
                {g.reason && <div className="small">{g.reason}</div>}
              </div>
              <a className="btn small" {...linkProps(poolPath(g.id))}>Open</a>
            </li>
          ))}
        </ul>
      ) : <p className="muted">{games.length ? 'No shared games match these filters.' : 'No one has shared a game yet.'}</p>}
    </>
  );
}

/** One shared game: its review, read-only, with the decision card on its summary page. */
function PoolGame({ c, g, onChanged, shell, footer }: {
  c: SupabaseClient; g: QueueGame; onChanged: () => Promise<string | null>;
  shell: (body: ReactNode) => ReactNode; footer: (note?: ReactNode) => ReactNode;
}) {
  const [detail, setDetail] = useState<QueueDetail | { error: string } | null>();
  useEffect(() => {
    let live = true;
    loadPoolGame(c, g.id).then(d => { if (live) setDetail(d); });
    return () => { live = false; };
  }, [c, g.id]);
  const a = useMemo(() => (detail && !('error' in detail) ? analyzePool(detail.log, detail.deck) : undefined), [detail]);

  if (detail === undefined) return shell(<RotomSays title={<h1 className="page-title">Loading…</h1>}><p>Fetching this shared game. One moment!</p></RotomSays>);
  if (detail === null || 'error' in detail) {
    return shell(
      <>
        <RotomSays mood="dizzy" title={<h1 className="page-title">Shared game</h1>}>
          <p className="error-text">{detail === null ? 'This game was withdrawn.' : detail.error}</p>
        </RotomSays>
        <AdminTabs on="pool" />
      </>,
    );
  }
  // Keyed on what the game now says, so the reason box starts again from the saved reason after any change.
  const card = <Decision key={`${g.status}|${g.decidedBy}|${g.reason ?? ''}`} c={c} g={g} detail={detail} a={a && !('error' in a) ? a : undefined} onChanged={onChanged} />;
  // A log the engine can't read has no review to show: the decision card alone, so it can still be rejected.
  if (!a || 'error' in a) {
    return shell(
      <>
        <AdminTabs on="pool" />
        <p className="callout small">The engine can't read this game: {a && 'error' in a ? a.error : 'unknown error'}</p>
        {card}
      </>,
    );
  }
  return (
    <GameScreen
      a={a} deck={detail.deck} initial={{ page: 'summary' }} labelMode={false} labels={new Map()} onSaveLabel={NOOP}
      onDismiss={NOOP} footer={footer} topNote={<><AdminTabs on="pool" />{card}</>}
    />
  );
}

/** The game's status, its labels turn by turn, and the admin's decision. */
export function Decision({ c, g, detail, a, onChanged }: {
  c: SupabaseClient; g: QueueGame; detail: QueueDetail; a?: Analysis; onChanged: () => Promise<string | null>;
}) {
  const [reason, setReason] = useState(g.reason ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const table = a ? labelTable(a, detail.labels) : undefined;
  // A button for the game's current status still counts: it makes the check's decision the admin's (or saves the reason).
  // The reason as it would be saved (trimmed, empty as none).
  const same = (to: PoolStatus) => g.status === to && g.decidedBy === 'admin' && (reason.trim() || null) === g.reason;
  const set = async (to: PoolStatus) => {
    if (to === 'rejected' && g.status !== 'rejected' && !confirm('Reject this game? The check never looks at a rejected game again, unless you hand it back.')) return;
    setBusy(true); setError(undefined);
    const err = await setPoolStatus(c, g.id, g.status, to, reason).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
    if (err) { setBusy(false); setError(err); return; }
    // On success the card is replaced (it's keyed on the game's status and reason), unless the list didn't reload.
    const reloadErr = await onChanged();
    setBusy(false);
    if (reloadErr) setError(`Saved, but the list couldn't be reloaded (${reloadErr}). Reload the page to see the game as it is now.`);
  };
  return (
    <div className="card">
      <div className="card-title">
        Shared game <span className={`pool-chip ${g.status}`}>{g.status}</span>
        {g.decidedBy === 'admin' ? <span className="muted small"> · decided by an admin</span> : <span className="muted small"> · decided by the check</span>}
      </div>
      <p className="small">
        Account {accountCode(g.userId)} · shared {when(g.createdAt)} ·{' '}
        {g.checkedAt ? `checked ${when(g.checkedAt)} with engine v${g.checkedVersion}${g.checkedVersion !== ENGINE_VERSION ? ` (now v${ENGINE_VERSION})` : ''}` : 'not checked yet'}
        {g.turns !== null && ` · ${g.turns} turns, ${g.unrated} Unrated`}
      </p>
      <p className="small"><b>The player sees:</b> {STATUS_TEXT[g.status]}{g.reason ? `: ${g.reason}` : ''}</p>

      {table ? (
        <>
          <div className="card-title">Labels</div>
          <table className="confusion">
            <thead><tr><th>Turn</th><th>Engine</th>{table.labelers.map(l => <th key={l}>{labelerName(l)}</th>)}</tr></thead>
            <tbody>
              {table.rows.map(r => (
                <tr key={r.seq}>
                  <th>T{r.turn}</th>
                  <td>{r.engine}</td>
                  {table.labelers.map(l => {
                    const x = r.by.get(l);
                    return <td key={l} title={x?.betterLine ? `Better: ${x.betterLine}` : undefined}>{x ? `${x.label}${x.betterLine ? ' *' : ''}` : '–'}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">* has a better line: hover or long-press to read it.</p>
          {table.missing.length > 0 && (
            <p className="small">{table.missing.length} label{table.missing.length === 1 ? '' : 's'} point at turns this game doesn't have
              ({table.missing.map(l => `${labelerName(labelerOf(l))} on T${l.turn}`).join(', ')}).</p>
          )}
          {detail.labels.some(l => l.betterLine) && (
            <details className="small">
              <summary>Better lines</summary>
              <ul>
                {detail.labels.filter(l => l.betterLine).map(l => <li key={`${l.seq}-${labelerOf(l)}`}><b>T{l.turn}, {labelerName(labelerOf(l))}:</b> {l.betterLine}</li>)}
              </ul>
            </details>
          )}
        </>
      ) : <p className="muted small">{detail.labels.length} labels (the game doesn't read, so they can't be laid out by turn).</p>}

      <label className="field small-field">
        <span>Reason <span className="muted">(the player sees this)</span></span>
        <textarea rows={2} value={reason} maxLength={600} onChange={e => setReason(e.target.value)} placeholder="e.g. Checked by hand: the labels look careful." />
      </label>
      <div className="row gap wrap">
        <button className="btn small primary" disabled={busy || same('approved')} onClick={() => set('approved')}>Approve</button>
        <button className="btn small" disabled={busy || same('held')} onClick={() => set('held')}>Hold</button>
        <button className="btn small" disabled={busy || same('rejected')} onClick={() => set('rejected')}>Reject</button>
        {g.status !== 'pending' && (
          <button className="btn small ghost" disabled={busy} onClick={() => set('pending')}>Hand back to the check</button>
        )}
        <a className="btn small ghost" {...linkProps(PATHS.pool)}>Back to the list</a>
      </div>
      <p className="muted small">
        Approve, Hold or Reject makes it your decision: the hourly check leaves it alone. Hand it back and the check
        decides it again on its next run.
      </p>
      {error && <p className="callout small" role="alert">{error}</p>}
    </div>
  );
}
