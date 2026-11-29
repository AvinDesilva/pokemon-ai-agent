import { useState } from 'react';
import type { Analysis } from '../engine/analyze';
import { exportForClaude, parseClaudeLabels, type ImportedLabel } from '../engine/claudeExport';
import { RotomSays } from './Rotom';
import { CLAUDE_LABELER, IMPORT_LIMITS, isClaudeLabeler } from '../library';

/**
 * The Claude labeling loop on a game's summary: copy the game as a revised battle log, paste it into Claude, and paste
 * Claude's reply back as labels under their own labeler name. Nothing here shows what the engine thinks, so it's safe
 * while blind labeling is on.
 */
export function ClaudeLabels({ a, gameId, existing, onImport, onDownload }: {
  a: Analysis; gameId: string;
  /** The turns (seq) of this game a labeler name has labeled already. */
  existing: (name: string) => Set<number>;
  /** Saves the labels; returns why they couldn't be saved, if they couldn't. */
  onImport: (labels: ImportedLabel[], name: string) => string | undefined;
  onDownload: (name: string, text: string) => void;
}) {
  const [name, setName] = useState(CLAUDE_LABELER);
  const [reply, setReply] = useState('');
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();
  const who = name.trim();
  // Claude's labels go under a "claude…" name, which a person's own labeler name can't be, so they never fill the
  // user's own blind label mode.
  const clash = !isClaudeLabeler(who);

  const copy = async () => {
    const text = exportForClaude(a, gameId);
    try {
      await navigator.clipboard.writeText(text);
      setStatus({ ok: true, text: 'Copied. Paste it into a new Claude chat, then paste its reply below.' });
    } catch {
      onDownload(`battle-review-${gameId}-for-claude.txt`, text);
      setStatus({ ok: true, text: "The clipboard is blocked, so I downloaded it as a file instead. Attach it in a Claude chat." });
    }
  };

  const save = () => {
    const r = parseClaudeLabels(reply, a, gameId);
    if ('error' in r) { setStatus({ ok: false, text: r.error }); return; }
    if (!r.labels.length) { setStatus({ ok: false, text: `No labels to save.${r.skipped.length ? ` Skipped: ${r.skipped.join('; ')}.` : ''}` }); return; }
    const before = existing(who);
    const replaced = r.labels.filter(x => before.has(x.review.seq)).length;
    const err = onImport(r.labels, who);
    // The reply stays in the box when the save failed, so it isn't lost.
    if (err) { setStatus({ ok: false, text: `Not saved: ${err}` }); return; }
    setStatus({
      ok: true,
      text: `Saved ${r.labels.length} label${r.labels.length > 1 ? 's' : ''} as “${who}” (${a.reviews.length} turns in this game)`
        + `${replaced ? `, ${replaced} replacing earlier ones` : ''}.${r.skipped.length ? ` Skipped: ${r.skipped.join('; ')}.` : ''}`,
    });
    // The reply stays in the box: saving it again replaces the same labels, so nothing is lost if an account save
    // fails later (that shows as a message on the page).
  };

  return (
    <details className="card claude-labels">
      <summary className="card-title">Label with Claude</summary>
      <RotomSays mood="inspired">
        <p>
          <b>1.</b> Copy this game for Claude: the battle log plus, after each of your turns, the board, your hand and the
          lines the engine considered, in no order and without its verdicts. Names become Me and Opp.{' '}
          <b>2.</b> Paste it into Claude. <b>3.</b> Paste Claude's reply here. Its labels are saved under their own name, so
          Stats can compare you, Claude and the engine.
        </p>
      </RotomSays>
      <div className="row gap wrap">
        <button className="btn small" onClick={copy}>Copy for Claude</button>
        <label className="row gap small">Save as
          <input className="text-input" value={name} maxLength={IMPORT_LIMITS.labelerChars} onChange={e => setName(e.target.value)} aria-label="Labeler name for Claude's labels" />
        </label>
      </div>
      {clash && who && <p className="callout small">Claude's labels go under a name starting with “claude” (for example claude-opus), so they stay apart from people's.</p>}
      <label className="field small-field">
        <span>Claude's reply</span>
        <textarea rows={5} value={reply} onChange={e => setReply(e.target.value)} spellCheck={false}
          placeholder={'{"battleReview":1,"game":"…","labels":[{"turn":1,"label":"Good","confidence":2,"better":"B"}]}'} />
      </label>
      <div className="row gap wrap">
        <button className="btn small primary" disabled={!reply.trim() || !who || clash} onClick={save}>Save Claude's labels</button>
      </div>
      {status && <p className={`small ${status.ok ? 'muted' : 'callout'}`} role="status">{status.text}</p>}
    </details>
  );
}
