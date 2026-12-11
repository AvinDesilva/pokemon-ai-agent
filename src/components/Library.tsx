import { useEffect, useRef, useState } from 'react';
import { IMPORT_LIMITS, SOURCE_LABEL, STORAGE_WARN_BYTES, isAiLabeler, localDate, type GameRecord, type LabelRecord } from '../library';
import { analyzeSaved, logHealth, type LogHealth } from '../engine/health';
import { RotomSays } from './Rotom';
import { SiteBar } from './SiteNav';
import { ShareConsent, ShareStatus } from './Share';
import { shareKey, type PoolShare } from '../share';
import type { Analysis } from '../engine/analyze';
import { gameFacts, resultOf, type GameFacts } from '../profile';
import { Profile } from './Profile';

/** Sharing games into the training pool, signed in only (Share.tsx). */
export interface PoolProps {
  /** The player's shared games by their pool key, once loaded. */
  shares?: Map<string, PoolShare>;
  /** Shares a game with the AI models' labels ticked; returns why it failed, or null. */
  onShare: (g: GameRecord, a: Analysis, models: string[]) => Promise<string | null>;
  onWithdraw: (id: string) => Promise<string | null>;
}

/** What the engine couldn't read or rate in this game (Phase 3b: check every new log). */
function LogCheck({ h }: { h: LogHealth }) {
  const issues = h.unread.length + h.unknownCards.length + h.unmatchedIds.length + h.mixedIds.length + h.unrated.length + h.fixes.length;
  if (!issues) return <span className="small muted">Log check: all clear</span>;
  const parts = [
    h.unread.length && `${h.unread.length} unread line${h.unread.length > 1 ? 's' : ''}`,
    h.unknownCards.length && `${h.unknownCards.length} unknown card${h.unknownCards.length > 1 ? 's' : ''}`,
    h.unmatchedIds.length && `${h.unmatchedIds.length} unmatched set id${h.unmatchedIds.length > 1 ? 's' : ''}`,
    h.mixedIds.length && `${h.mixedIds.length} card${h.mixedIds.length > 1 ? 's' : ''} in two printings`,
    h.unrated.length && `${h.unrated.length}/${h.turns} turns Unrated`,
    h.fixes.length && `${h.fixes.length} board correction${h.fixes.length > 1 ? 's' : ''}`,
  ].filter(Boolean);
  return (
    <details className="log-check small">
      <summary>Log check: {parts.join(' · ')}</summary>
      {h.unread.length > 0 && (
        <>
          <div className="muted">Lines the replay can't read (send these so a rule can be added):</div>
          <ul>{h.unread.map(u => <li key={u.line}><code>{u.line}: {u.raw}</code></li>)}</ul>
        </>
      )}
      {h.unknownCards.length > 0 && (
        <>
          <div className="muted">Not in the card data (likely a newer set; re-import the card data):</div>
          <ul>{h.unknownCards.map(c => <li key={c.name}>{c.name}{c.logId && <span className="muted"> ({c.logId})</span>}</li>)}</ul>
        </>
      )}
      {h.unmatchedIds.length > 0 && (
        <>
          <div className="muted">Set codes the card data doesn't know (send these so the code can be added):</div>
          <ul>{h.unmatchedIds.map(c => (
            <li key={c.name}>{c.name} <span className="muted">({c.logId}): {c.matched ? `matched by card number to ${c.matched}` : 'matched by name, so the printing may differ'}</span></li>
          ))}</ul>
        </>
      )}
      {h.mixedIds.length > 0 && (
        <>
          <div className="muted">Printed with more than one set id (the engine uses the last for every copy, so some may be the wrong printing):</div>
          <ul>{h.mixedIds.map(c => <li key={c.name}>{c.name} <span className="muted">({c.logIds.join(', ')})</span></li>)}</ul>
        </>
      )}
      {h.fixes.length > 0 && (
        <>
          <div className="muted">Board corrections (a later line showed the replay's board was wrong; it fixed it there):</div>
          <ul>{h.fixes.map((f, i) => <li key={i}><code>{f.line}</code>: {f.text}</li>)}</ul>
        </>
      )}
      {h.unrated.length > 0 && (
        <>
          <div className="muted">Unrated turns:</div>
          <ul>{h.unrated.map(u => <li key={u.seq}>Turn {u.turn}: {u.reasons.join(' ') || 'nothing the engine found was better.'}</li>)}</ul>
        </>
      )}
    </details>
  );
}

export function Library({ games, labels, labeler: typed, onLabeler, onOpen, onDelete, onPlayedOn, onExport, onImport, onStats, message, bytes, accountBar, signedIn = false, browserOnly = 0, onAddBrowser, pool, footer }: {
  games: GameRecord[]; labels: LabelRecord[]; labeler: string; onLabeler: (n: string) => void;
  onOpen: (id: string, label: boolean) => void; onDelete: (id: string) => void; onPlayedOn: (id: string, date: string) => void;
  onExport: () => void; onImport: (file: File) => void; onStats: () => void;
  message?: string; bytes: number;
  /** Who is signed in (when the app is set up for accounts). Signed in, the list is the account's games. */
  accountBar?: React.ReactNode; signedIn?: boolean;
  /** Games saved in this browser that the account doesn't have, and the action that adds them. */
  browserOnly?: number; onAddBrowser?: () => void;
  /** Sharing into the training pool: given only when signed in. */
  pool?: PoolProps;
  /** The site footer, shown at the end of the page. */
  footer?: React.ReactNode;
}) {
  const file = useRef<HTMLInputElement>(null);
  // An empty box means the default name, "me".
  const labeler = typed.trim() || 'me';
  const done = (g: GameRecord) => new Set(labels.filter(l => l.gameId === g.id && l.labeler === labeler).map(l => l.seq)).size;
  const sorted = [...games].sort((a, b) => (b.playedOn ?? '').localeCompare(a.playedOn ?? '') || (b.addedAt ?? '').localeCompare(a.addedAt ?? ''));
  // Log checks need the full review of each game, so they're worked out one game at a time after the list shows,
  // instead of freezing the screen while every game is analysed.
  const [health, setHealth] = useState<Map<string, LogHealth | null>>(() => new Map());
  // Signed in, the same pass works out each game's key in the training pool, to find which games are shared.
  const [keys, setKeys] = useState<Map<string, string>>(() => new Map());
  // The same pass reads what the profile needs from each review (null: the review failed).
  const [facts, setFacts] = useState<Map<string, GameFacts | null>>(() => new Map());
  const sharing = !!pool;
  // Which record (deck list and Swap) each game's facts were read from: a changed record's old facts are dropped at once,
  // so the profile never shows them from the other player's side, and deleted games' facts go too.
  const factKeys = useRef(new Map<string, string>());
  useEffect(() => {
    let cancelled = false;
    const todo = [...games];
    const recordKey = (g: GameRecord) => `${g.swap}|${g.deck}`;
    setFacts(prev => new Map(games.flatMap(g => (prev.has(g.id) && factKeys.current.get(g.id) === recordKey(g) ? [[g.id, prev.get(g.id)!] as const] : []))));
    // Results are kept and handed on in batches (at most every 200 ms), so the profile isn't rebuilt once per game: with
    // the reviews cached (a second pass, after a date edit say) the whole library can take only a few batches.
    let health1 = new Map<string, LogHealth | null>(); let facts1 = new Map<string, GameFacts | null>(); let last = Date.now();
    const flush = () => {
      const h = health1; const f = facts1;
      health1 = new Map(); facts1 = new Map(); last = Date.now();
      if (h.size) setHealth(m => new Map([...m, ...h]));
      if (f.size) setFacts(m => new Map([...m, ...f]));
    };
    const step = () => {
      if (cancelled) return;
      const g = todo.shift();
      if (!g) { flush(); return; }
      const a = analyzeSaved(g);
      health1.set(g.id, 'error' in a ? null : logHealth(a));
      // A game whose facts can't be worked out counts as failed, so the pass goes on to the games after it.
      let f: GameFacts | null = null;
      if (!('error' in a)) { try { f = gameFacts(a); } catch { f = null; } }
      facts1.set(g.id, f);
      factKeys.current.set(g.id, recordKey(g));
      if (sharing && !('error' in a)) {
        shareKey(a, g.log).then(k => { if (!cancelled && k) setKeys(m => new Map(m).set(g.id, k)); }, () => {});
      }
      if (Date.now() - last >= 200 || !todo.length) flush();
      setTimeout(step, 0);
    };
    const t = setTimeout(step, 0);
    return () => { cancelled = true; clearTimeout(t); };
  }, [games, sharing]);
  /** The game whose consent panel is open. */
  const [sharingId, setSharingId] = useState<string>();
  const mb = (bytes / 1024 / 1024).toFixed(2);
  return (
    <main className="review-screen library-screen">
      <SiteBar title={<b>Battle logs</b>} sub={<span className="muted"> {games.length} games · {labels.length} labels</span>}>
        <button className="btn small" onClick={onStats} disabled={!labels.length}>Stats</button>
      </SiteBar>
      <Profile games={games} facts={facts} onOpen={id => onOpen(id, false)} />
      {games.length > 0 && <h2 className="section-title">Battle log history</h2>}
      <div className="card row gap wrap">
        <label className="row gap small">Your labeler name
          <input className="text-input" value={typed} placeholder="me" maxLength={IMPORT_LIMITS.labelerChars} onChange={e => onLabeler(e.target.value)} aria-label="Your labeler name" />
        </label>
        <span style={{ flex: 1 }} />
        <button className="btn small" onClick={onExport} disabled={!games.length}>Export</button>
        <button className="btn small" onClick={() => file.current?.click()}>Import</button>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) onImport(f); e.target.value = ''; }} />
      </div>
      {isAiLabeler(labeler) && (
        <RotomSays mood="worried">
          <p>“{labeler}” is an AI model's labeler name (names starting with “ai:”, or older ones starting with “claude”). Labeling as it would show the model's labels as yours, and the engine's view of those turns with them. Pick your own name: a model's name goes in its card on the game's summary.</p>
        </RotomSays>
      )}
      {message && <RotomSays><p>{message}</p></RotomSays>}
      {accountBar}
      {signedIn && browserOnly > 0 && onAddBrowser && (
        <RotomSays mood="surprised">
          <p>{browserOnly} game{browserOnly === 1 ? ' is' : 's are'} saved in this browser but not in your account.</p>
          <div className="rotom-actions"><button className="btn small" onClick={onAddBrowser}>Add to account</button></div>
        </RotomSays>
      )}
      {!signedIn && bytes > STORAGE_WARN_BYTES && (
        <RotomSays mood="worried"><p>Your battle logs use {mb} MB of the browser's ~5 MB. Export it to a file soon.</p></RotomSays>
      )}
      {!games.length && (
        <RotomSays mood="sad"><p>No games yet. Paste a log on the home page and choose “Save to battle logs”, and I'll keep it here for you.</p></RotomSays>
      )}
      <ul className="library">
        {sorted.map(g => {
          const result = { win: 'Win', loss: 'Loss', unfinished: '–' }[resultOf(g)];
          const n = done(g);
          const h = health.get(g.id);
          const key = keys.get(g.id);
          // Shared (its share), not shared (null), or not known yet (undefined).
          const share = pool?.shares && key ? pool.shares.get(key) ?? null : undefined;
          const a = sharingId === g.id ? analyzeSaved(g) : undefined;
          return (
            <li key={g.id} className={`library-row${sharingId === g.id ? ' open' : ''}`}>
              <div className="lib-main">
                <div><b>{g.userDeck || g.user}</b> <span className="muted">vs</span> {g.oppDeck || g.opponent}</div>
                <div className="muted small">
                  <span className={`result-chip ${result.toLowerCase()}`}>{result}</span>
                  {g.wentFirst !== undefined && <> · {g.wentFirst ? 'Went first' : 'Went second'}</>} · {SOURCE_LABEL[g.source]} · labeled {n}/{g.turns} ·{' '}
                  <input
                    type="date" className="date-input" value={g.playedOn ?? ''} max={localDate()} aria-label="Date played"
                    title="Date played (the log doesn't record it)" onChange={e => onPlayedOn(g.id, e.target.value)}
                  />
                </div>
                {h && <LogCheck h={h} />}
                {pool && share && <ShareStatus share={share} onWithdraw={pool.onWithdraw} />}
              </div>
              <div className="row gap">
                <button className="btn small ghost" onClick={() => onOpen(g.id, false)}>Review</button>
                <button className={`btn small ${n < g.turns ? 'on' : ''}`} onClick={() => onOpen(g.id, true)}>Label</button>
                {pool && share === null && (
                  <button className={`btn small ${sharingId === g.id ? 'on' : 'ghost'}`} aria-expanded={sharingId === g.id}
                    onClick={() => setSharingId(sharingId === g.id ? undefined : g.id)}>Share</button>
                )}
                <button className="icon-btn" aria-label="Delete game" onClick={() => {
                  const ask = share ? 'Delete this game and its labels from your battle logs?\n\nIt stays in the training pool: withdraw it there first if you want it gone too.' : 'Delete this game and its labels?';
                  if (confirm(ask)) onDelete(g.id);
                }}>✕</button>
              </div>
              {pool && share === null && sharingId === g.id && (
                <div className="share-panel">
                  {a && !('error' in a)
                    ? <ShareConsent person={labeler} labels={labels.filter(l => l.gameId === g.id)} onCancel={() => setSharingId(undefined)}
                        onShare={async m => { const e = await pool.onShare(g, a, m); if (!e) setSharingId(undefined); return e; }} />
                    : <p className="callout small">This game didn't load, so it can't be shared.</p>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {footer}
    </main>
  );
}
