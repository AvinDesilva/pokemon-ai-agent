// Saved deck lists: the signed-in player's decks, kept in the account (the decks table, supabase/migrations) and
// picked on the home page instead of pasting the same list every game. A deck's name is its key.

export type SavedDeck = { name: string; list: string; updatedAt: string };

/** The database's own limits (20261130120000_saved_decks.sql), checked here first so the player hears why in words. */
export const DECK_LIMITS = { nameChars: 60, listBytes: 20_000, count: 100 };

const bytes = (s: string) => new TextEncoder().encode(s).length;
/** Characters as the database counts them (char_length: code points, so an emoji is one, not two). */
const chars = (s: string) => [...s].length;

/** Whether two deck names are the same deck: the same apart from capitals (accents still count). */
export const sameName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

/** The same list, give or take whitespace at the ends (pasting often adds a trailing newline). */
export const sameList = (a: string, b: string) => a.trim() === b.trim();

/**
 * Whether `b` reads as an edit of `a` rather than another list: at least half of the longer list's lines are in both
 * (lines compared trimmed, blank ones skipped). Changing a card or two keeps a list similar; the sample game's list
 * or a different deck pasted over it doesn't.
 */
export function similarLists(a: string, b: string): boolean {
  const lines = (s: string) => new Set(s.split('\n').map(x => x.trim()).filter(Boolean));
  const x = lines(a), y = lines(b);
  const most = Math.max(x.size, y.size);
  if (!most) return true;
  let shared = 0;
  for (const l of x) if (y.has(l)) shared++;
  return shared * 2 >= most;
}

/** Why `list` can't be saved as `name`, or undefined when it can. */
export function deckSaveError(decks: SavedDeck[], name: string, list: string): string | undefined {
  const n = name.trim();
  if (!n) return 'Give the deck a name.';
  if (chars(n) > DECK_LIMITS.nameChars) return `Deck names can be at most ${DECK_LIMITS.nameChars} characters.`;
  if (!list.trim()) return 'Paste a deck list to save.';
  if (bytes(list.trim()) > DECK_LIMITS.listBytes) return 'That deck list is too long to save.';
  if (!decks.some(d => sameName(d.name, n)) && decks.length >= DECK_LIMITS.count) return `You can save at most ${DECK_LIMITS.count} decks. Delete one to save another.`;
  return undefined;
}

/** The decks with `d` added, or replacing the deck of the same name, sorted by name. */
export function upsertDeck(decks: SavedDeck[], d: SavedDeck): SavedDeck[] {
  return [...decks.filter(x => x.name !== d.name), d].sort(byName);
}

export const byName = (a: SavedDeck, b: SavedDeck) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
