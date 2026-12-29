import { useContext, useState } from 'react';
import { ReportsContext, drawLines } from './reportContext';
import { ENGINE_VERSION, type TurnReview } from '../engine/policy';
import { REPORT_LIMITS, reportKey, type ReportRecord } from '../reports';

export type ReportAbout = Pick<ReportRecord, 'seq' | 'turn' | 'on' | 'n' | 'what' | 'better' | 'cost'>;

/** "This seems wrong" on one step cost or draw verdict, with an optional note. */
export function ReportButton({ about }: { about: ReportAbout }) {
  const ctx = useContext(ReportsContext);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  if (!ctx) return null;
  const saved = ctx.reports.find(r => reportKey(r) === reportKey({ ...about, gameId: ctx.gameId }));
  if (saved) return (
    <p className="report muted small" role="status">Reported as wrong.{saved.note && <> Your note: {saved.note}</>} <button type="button" className="btn ghost small" onClick={() => { ctx.remove(saved); setOpen(false); }}>Undo</button></p>
  );
  if (!open) return <p className="report"><button type="button" className="btn ghost small" onClick={() => setOpen(true)}>This seems wrong</button></p>;
  return (
    <form className="report" onSubmit={e => {
      e.preventDefault();
      ctx.save({ ...about, gameId: ctx.gameId, engine: ENGINE_VERSION, ...(note.trim() ? { note: note.trim() } : {}), at: new Date().toISOString() });
    }}>
      <label className="small">What's wrong? (optional)<textarea value={note} maxLength={REPORT_LIMITS.noteChars} rows={2} onChange={e => setNote(e.target.value)} /></label>
      <p className="muted small">Saved on this device, and in your battle logs export. It doesn't change the rating.</p>
      <button type="submit" className="btn small">Save report</button> <button type="button" className="btn ghost small" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}

/** Each draw verdict of a turn with its report button, folded away: the sentences are also in the turn's notes. */
export function DrawReports({ review }: { review: TurnReview }) {
  const ctx = useContext(ReportsContext);
  const text = review.draw?.text;
  if (!ctx || !text) return null;
  return (
    <details className="draw-reports">
      <summary>Is a draw verdict wrong?</summary>
      <ul>{drawLines(text).map((x, i) => <li key={i}>{x}<ReportButton about={{ seq: review.seq, turn: review.turn, on: 'draw', n: i, what: x }} /></li>)}</ul>
    </details>
  );
}
