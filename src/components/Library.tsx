import { useRef } from 'react';
import { SOURCE_LABEL, STORAGE_WARN_BYTES, type GameRecord, type LabelRecord } from '../library';

export function Library({ games, labels, labeler, onLabeler, onOpen, onDelete, onExport, onImport, onStats, onBack, message, bytes }: {
  games: GameRecord[]; labels: LabelRecord[]; labeler: string; onLabeler: (n: string) => void;
  onOpen: (id: string, label: boolean) => void; onDelete: (id: string) => void;
  onExport: () => void; onImport: (file: File) => void; onStats: () => void; onBack: () => void;
  message?: string; bytes: number;
}) {
  const file = useRef<HTMLInputElement>(null);
  const done = (g: GameRecord) => new Set(labels.filter(l => l.gameId === g.id && l.labeler === labeler).map(l => l.seq)).size;
  const sorted = [...games].sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  const mb = (bytes / 1024 / 1024).toFixed(2);
  return (
    <main className="review-screen">
      <header className="topbar">
        <button className="icon-btn" onClick={onBack} aria-label="Back to paste screen">←</button>
        <div className="matchup"><b>Game library</b> <span className="muted">{games.length} games · {labels.length} labels</span></div>
        <button className="btn small" onClick={onStats} disabled={!labels.length}>Stats</button>
      </header>
      <div className="card row gap wrap">
        <label className="row gap small">Labeler
          <input className="text-input" value={labeler} onChange={e => onLabeler(e.target.value)} aria-label="Your labeler name" />
        </label>
        <span style={{ flex: 1 }} />
        <button className="btn small" onClick={onExport} disabled={!games.length}>Export</button>
        <button className="btn small" onClick={() => file.current?.click()}>Import</button>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) onImport(f); e.target.value = ''; }} />
      </div>
      {message && <p className="callout">{message}</p>}
      {bytes > STORAGE_WARN_BYTES && <p className="callout">The library uses {mb} MB of the browser's ~5 MB. Export it to a file soon.</p>}
      {!games.length && <p className="muted center">No games yet. Paste a log and choose “Save to library”.</p>}
      <ul className="library">
        {sorted.map(g => {
          const result = g.winner ? (g.winner === g.user ? 'Win' : 'Loss') : '–';
          const n = done(g);
          return (
            <li key={g.id} className="library-row">
              <div className="lib-main">
                <div><b>{g.userDeck || g.user}</b> <span className="muted">vs</span> {g.oppDeck || g.opponent}</div>
                <div className="muted small">
                  <span className={`result-chip ${result.toLowerCase()}`}>{result}</span> · {SOURCE_LABEL[g.source]} · {g.addedAt.slice(0, 10)} · labeled {n}/{g.turns}
                </div>
              </div>
              <div className="row gap">
                <button className="btn small ghost" onClick={() => onOpen(g.id, false)}>Review</button>
                <button className={`btn small ${n < g.turns ? 'on' : ''}`} onClick={() => onOpen(g.id, true)}>Label</button>
                <button className="icon-btn" aria-label="Delete game" onClick={() => { if (confirm('Delete this game and its labels?')) onDelete(g.id); }}>✕</button>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="muted small center foot">Stored in this browser only ({mb} MB). Export to move labels between browsers or share them.</p>
    </main>
  );
}
