// The saved-decks row under the deck list on the home page: pick a deck saved to the account, or save the list in the
// box under a name (saving under an existing name updates that deck).
import { useState } from 'react';
import { DECK_LIMITS, deckSaveError, sameList, type SavedDeck } from '../decks';

export function DeckPicker({ decks, list, onPick, onSave, onDelete, onSignIn }: {
  /** The account's decks; 'loading' while they load; 'signed-out' to offer signing in instead. */
  decks: SavedDeck[] | 'loading' | 'signed-out';
  /** The deck list in the box. */
  list: string;
  /** Puts a saved deck's list in the box. */
  onPick: (list: string) => void;
  /** Saves (or updates) a deck; each returns why it couldn't, or null. */
  onSave: (name: string, list: string) => Promise<string | null>;
  onDelete: (name: string) => Promise<string | null>;
  onSignIn: () => void;
}) {
  // The name typed, or (until something is typed) the name of the saved deck in the box.
  const [typed, setName] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean }>();

  if (decks === 'signed-out') {
    return (
      <p className="small muted deck-hint">
        <button className="link" onClick={onSignIn}>Sign in</button> to save your deck lists and pick them here next time.
      </p>
    );
  }
  const saved = decks === 'loading' ? [] : decks;
  // The saved deck whose list is in the box, if any: the menu shows it as chosen.
  const shown = saved.find(d => sameList(d.list, list));
  const name = typed ?? shown?.name ?? '';
  const n = name.trim();
  const existing = saved.find(d => d.name === n);
  const unchanged = !!existing && sameList(existing.list, list);

  const run = async (work: () => Promise<string | null>, done: string) => {
    setBusy(true);
    const err = await work();
    setBusy(false);
    setStatus(err ? { text: err, error: true } : { text: done });
  };
  const save = () => {
    const err = deckSaveError(saved, n, list);
    if (err) { setStatus({ text: err, error: true }); return; }
    run(() => onSave(n, list.trim()), existing ? `Updated “${n}”.` : `Saved “${n}”.`);
  };
  const remove = () => {
    if (!shown || !confirm(`Delete the saved deck “${shown.name}”? The list stays in the box.`)) return;
    const gone = shown.name;
    run(() => onDelete(gone), `Deleted “${gone}”.`).then(() => { if (n === gone) setName(undefined); });
  };

  return (
    <div className="deck-saves">
      <div className="row gap">
        <select
          value={shown?.name ?? ''} disabled={decks === 'loading' || !saved.length} aria-label="Saved decks"
          onChange={e => {
            const d = saved.find(x => x.name === e.target.value);
            if (d) { onPick(d.list); setName(d.name); setStatus(undefined); }
          }}
        >
          <option value="">{decks === 'loading' ? 'Loading your decks…' : saved.length ? `Saved decks (${saved.length})` : 'No saved decks yet'}</option>
          {saved.map(d => <option key={d.name} value={d.name}>{d.name}</option>)}
        </select>
        {shown && <button className="btn ghost" disabled={busy} onClick={remove}>Delete</button>}
      </div>
      <div className="row gap">
        <input
          className="text-input deck-name" value={name} maxLength={DECK_LIMITS.nameChars} placeholder="Deck name"
          aria-label="Name to save this deck under" onChange={e => { setName(e.target.value); setStatus(undefined); }}
          onKeyDown={e => { if (e.key === 'Enter' && n && !unchanged && !busy) save(); }}
        />
        <button className="btn" disabled={busy || decks === 'loading' || !n || !list.trim() || unchanged} onClick={save}>
          {unchanged ? 'Saved' : existing ? 'Update deck' : 'Save deck'}
        </button>
      </div>
      {status && <p className={status.error ? 'error small' : 'small muted'} role="status">{status.text}</p>}
    </div>
  );
}
