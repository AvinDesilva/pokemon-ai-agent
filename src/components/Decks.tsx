// The saved-decks row under the deck list on the home page: pick a deck saved to the account, or save the list in the
// box under a name (saving under an existing name updates that deck; a quite different list asks first).
import { useEffect, useRef, useState } from 'react';
import { DECK_LIMITS, deckNamed, deckSaveError, sameList, sameName, similarLists, type SavedDeck } from '../decks';

export function DeckPicker({ decks, user, list, onPick, onSave, onDelete, onSignIn, onRetry }: {
  /** The account's decks; 'loading' while they load; why they didn't load; or 'signed-out' to offer signing in. */
  decks: SavedDeck[] | 'loading' | 'signed-out' | { error: string };
  /** The signed-in account's id: switching accounts clears what was typed and said for the one before. */
  user?: string;
  /** The deck list in the box. */
  list: string;
  /** Puts a saved deck's list in the box. */
  onPick: (list: string) => void;
  /** Saves (or updates) a deck; each returns why it couldn't, or null. */
  onSave: (name: string, list: string) => Promise<string | null>;
  onDelete: (name: string) => Promise<string | null>;
  onSignIn: () => void;
  /** Loads the decks again after they failed to load. */
  onRetry: () => void;
}) {
  // The name typed since a deck was last picked (undefined: none typed, so the name follows the deck being edited).
  const [typed, setTyped] = useState<string>();
  // The saved deck the list in the box came from: picked from the menu, or the one the box matched. It stays while
  // the list is edited (a card changed), and lets go once the box holds a different list (the sample game, a paste).
  const [base, setBase] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean }>();
  const [owner, setOwner] = useState(user);
  if (owner !== user) { setOwner(user); setTyped(undefined); setBase(undefined); setStatus(undefined); setBusy(false); }
  // The account now, for a save or delete that finishes after a switch: its result belongs to the account before.
  const userRef = useRef(user);
  useEffect(() => { userRef.current = user; }, [user]);

  const saved = Array.isArray(decks) ? decks : [];
  // The saved deck whose list is in the box, if any: the menu shows it as chosen.
  const shown = saved.find(d => sameList(d.list, list));
  // Adjusting state while rendering, as React suggests for state that follows a prop: a list that matches a saved
  // deck makes that deck the one being edited, however the list got into the box.
  if (shown && shown.name !== base) setBase(shown.name);

  if (decks === 'signed-out') {
    return (
      <p className="small muted deck-hint">
        <button className="link" onClick={onSignIn}>Sign in</button> to save your deck lists and pick them here next time.
      </p>
    );
  }
  if (!Array.isArray(decks) && decks !== 'loading') {
    return (
      <div className="deck-saves">
        <p className="error small" role="status">{decks.error}</p>
        <div className="row gap"><button className="btn small" onClick={onRetry}>Try again</button></div>
      </div>
    );
  }

  const baseDeck = saved.find(d => d.name === base);
  const editing = baseDeck && similarLists(baseDeck.list, list) ? baseDeck : undefined;
  const name = typed ?? editing?.name ?? '';
  const n = name.trim();
  // A name that differs only in capitals is the same deck: saving updates it, under the name it was saved as.
  const existing = deckNamed(saved, n);
  const unchanged = !!existing && sameList(existing.list, list);
  // One check for the button and for Enter in the name field. Until the decks load, the names taken aren't known.
  const canSave = !busy && decks !== 'loading' && !!n && !!list.trim() && !unchanged;

  /** Runs a save or delete, shows how it went, and returns its error (null when it worked). If the account changed
   * while it ran, it shows nothing and returns undefined: the row now belongs to the other account. */
  const run = async (work: () => Promise<string | null>, done: string) => {
    const started = user;
    setBusy(true);
    let err: string | null;
    try { err = await work(); } catch (e) { err = e instanceof Error && e.message ? e.message : 'That didn’t work. Try again.'; }
    if (userRef.current !== started) return undefined;
    setBusy(false);
    setStatus(err ? { text: err, error: true } : { text: done });
    return err;
  };
  const save = () => {
    if (!canSave) return;
    const err = deckSaveError(saved, n, list);
    if (err) { setStatus({ text: err, error: true }); return; }
    // An edit of the saved list (a card or two changed) updates it; a different list asks first, so the sample game or
    // another deck pasted into the box can't quietly replace a saved deck.
    const as = existing?.name ?? n;
    if (existing && !similarLists(existing.list, list) && !confirm(`Replace the saved list of “${as}” with the different list in the box?`)) return;
    run(() => onSave(as, list.trim()), existing ? `Updated “${as}”.` : `Saved “${as}”.`)
      .then(e => { if (e === null) { setBase(as); setTyped(undefined); } });
  };
  const remove = () => {
    if (!shown || !confirm(`Delete the saved deck “${shown.name}”? The list stays in the box.`)) return;
    const gone = shown.name;
    run(() => onDelete(gone), `Deleted “${gone}”.`).then(e => {
      if (e !== null) return;
      if (sameName(n, gone)) setTyped(undefined);
      if (base === gone) setBase(undefined);
    });
  };

  return (
    <div className="deck-saves">
      <div className="row gap">
        <select
          value={shown?.name ?? ''} disabled={decks === 'loading' || !saved.length} aria-label="Saved decks"
          onChange={e => {
            const d = saved.find(x => x.name === e.target.value);
            if (d) { onPick(d.list); setBase(d.name); setTyped(undefined); setStatus(undefined); }
          }}
        >
          <option value="">{decks === 'loading' ? 'Loading your decks…' : saved.length ? `Saved decks (${saved.length})` : 'No saved decks yet'}</option>
          {saved.map(d => <option key={d.name} value={d.name}>{d.name}</option>)}
        </select>
        {shown && <button className="btn ghost" disabled={busy} onClick={remove}>Delete</button>}
      </div>
      <div className="row gap">
        {/* maxLength counts UTF-16 units, so an emoji takes two; typing stops at the limit in characters instead. */}
        <input
          className="text-input deck-name" value={name} maxLength={DECK_LIMITS.nameChars * 2} placeholder="Deck name"
          aria-label="Name to save this deck under" onChange={e => { setTyped([...e.target.value].slice(0, DECK_LIMITS.nameChars).join('')); setStatus(undefined); }}
          onKeyDown={e => { if (e.key === 'Enter') save(); }}
        />
        <button className="btn" disabled={!canSave} onClick={save}>
          {unchanged ? 'Saved' : existing ? 'Update deck' : 'Save deck'}
        </button>
      </div>
      {status && <p className={status.error ? 'error small' : 'small muted'} role="status">{status.text}</p>}
    </div>
  );
}
