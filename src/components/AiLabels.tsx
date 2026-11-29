import { useState } from 'react';
import type { Analysis } from '../engine/analyze';
import { exportForAi, parseAiLabels, type ImportedLabel } from '../engine/aiLabels';
import { RotomSays } from './Rotom';
import { AI_PREFIX, IMPORT_LIMITS, KEYS, aiLabeler } from '../library';

/** Models people are likely to paste into; any other name works too. */
const SUGGESTED = ['claude', 'gpt', 'gemini', 'llama', 'mistral', 'deepseek', 'grok', 'qwen'];

const lastModel = () => {
  try { return (typeof localStorage !== 'undefined' && localStorage.getItem(KEYS.aiModel)) || ''; } catch { return ''; }
};

/**
 * The AI labeling loop on a game's summary, for any chat model: copy the game as a revised battle log with its
 * instructions, paste it into the model, and paste the reply back as labels under "ai:<model>". Nothing here shows
 * what the engine thinks, so it's safe while blind labeling is on.
 */
export function AiLabels({ a, gameId, existing, onImport, onDownload, calibration }: {
  a: Analysis; gameId: string;
  /** The turns (seq) of this game a labeler name has labeled already. */
  existing: (name: string) => Set<number>;
  /** Saves the labels; returns why they couldn't be saved, if they couldn't. */
  onImport: (labels: ImportedLabel[], name: string) => string | undefined | Promise<string | undefined>;
  onDownload: (name: string, text: string) => void;
  /**
   * A gold game on the calibration page: the model's labels are its calibration answers, final once saved (turns it
   * has answered already keep their answer), and an account can calibrate `maxModels` models.
   */
  calibration?: { maxModels: number };
}) {
  const [model, setModel] = useState(lastModel);
  const [reply, setReply] = useState('');
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  // Labels go under "ai:<model>", a name a person's own labeler name can't take, so they never fill the user's
  // own blind label mode.
  const who = model.trim() ? aiLabeler(model) : '';

  const copy = async () => {
    const text = exportForAi(a, gameId);
    try {
      await navigator.clipboard.writeText(text);
      setStatus({ ok: true, text: 'Copied. Paste it into a new chat with any AI model, then paste its reply below.' });
    } catch {
      onDownload(`battle-review-${gameId}-for-ai.txt`, text);
      setStatus({ ok: true, text: 'The clipboard is blocked, so I downloaded it as a file instead. Attach it in a chat with the model.' });
    }
  };

  const save = async () => {
    const r = parseAiLabels(reply, a, gameId);
    if ('error' in r) { setStatus({ ok: false, text: r.error }); return; }
    if (!r.labels.length) { setStatus({ ok: false, text: `No labels to save.${r.skipped.length ? ` Skipped: ${r.skipped.join('; ')}.` : ''}` }); return; }
    const before = existing(who);
    const replaced = r.labels.filter(x => before.has(x.review.seq)).length;
    if (calibration && replaced === r.labels.length) {
      setStatus({ ok: false, text: `“${who}” has answered every turn in this reply already, and answers are final, so nothing changed.` });
      return;
    }
    setBusy(true);
    const err = await Promise.resolve(onImport(r.labels, who)).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
    setBusy(false);
    // The reply stays in the box when the save failed, so it isn't lost.
    if (err) { setStatus({ ok: false, text: `Not saved: ${err}` }); return; }
    try { localStorage.setItem(KEYS.aiModel, model.trim()); } catch { /* storage blocked */ }
    const n = r.labels.length - (calibration ? replaced : 0);
    setStatus({
      ok: true,
      text: `Saved ${n} ${calibration ? 'answer' : 'label'}${n > 1 ? 's' : ''} as “${who}” (${a.reviews.length} turns in this game)`
        + (calibration
          ? `${replaced ? `. ${replaced} turn${replaced > 1 ? 's' : ''} it had answered already kept their answer` : ''}`
          : `${replaced ? `, ${replaced} replacing earlier ones` : ''}`)
        + `.${r.skipped.length ? ` Skipped: ${r.skipped.join('; ')}.` : ''}`,
    });
    // The reply stays in the box: saving it again replaces the same labels, so nothing is lost if an account save
    // fails later (that shows as a message on the page).
  };

  return (
    <details className="card ai-labels">
      <summary className="card-title">Label with an AI model</summary>
      <RotomSays mood="inspired">
        <p>
          <b>1.</b> Copy this game: the instructions, the battle log and, after each of your turns, the board, your hand
          and the lines the engine considered, in no order and without its verdicts. Names become Me and Opp.{' '}
          <b>2.</b> Paste it into a chat with any AI model (Claude, ChatGPT, Gemini, ...). <b>3.</b> Paste its reply here,
          with the model's name.{' '}
          {calibration
            ? <>Its answers go into calibration under the model's name, so each model earns its own tier. They're final once saved, and an account can calibrate at most {calibration.maxModels} models.</>
            : <>Its labels are saved as “{AI_PREFIX}model”, apart from yours, so Stats can compare you, the model and the engine.</>}
        </p>
      </RotomSays>
      <div className="row gap wrap">
        <button className="btn small" onClick={copy}>Copy for the AI</button>
        <label className="row gap small">Model
          <input className="text-input" value={model} maxLength={IMPORT_LIMITS.labelerChars - AI_PREFIX.length} list="ai-models"
            placeholder="e.g. claude" onChange={e => setModel(e.target.value)} aria-label="Which AI model labeled this game" />
        </label>
        <datalist id="ai-models">{SUGGESTED.map(m => <option key={m} value={m} />)}</datalist>
        {who && <span className="muted small">saved as “{who}”</span>}
      </div>
      <label className="field small-field">
        <span>The model's reply</span>
        <textarea rows={5} value={reply} onChange={e => setReply(e.target.value)} spellCheck={false}
          placeholder={'{"battleReview":1,"game":"…","labels":[{"turn":1,"label":"Good","confidence":2,"better":"B"}]}'} />
      </label>
      <div className="row gap wrap">
        <button className="btn small primary" disabled={busy || !reply.trim() || !who} onClick={save}>{busy ? 'Saving…' : calibration ? "Save the model's answers" : "Save the model's labels"}</button>
        {!who && reply.trim() && <span className="muted small">Name the model first.</span>}
      </div>
      {status && <p className={`small ${status.ok ? 'muted' : 'callout'}`} role="status">{status.text}</p>}
    </details>
  );
}
