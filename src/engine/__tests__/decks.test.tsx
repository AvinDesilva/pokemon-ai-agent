import { it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { DECK_LIMITS, deckNamed, deckSaveError, sameList, sameName, similarLists, upsertDeck, type SavedDeck } from '../../decks';
import { DEMO_DECKLIST } from '../../sample/demoGame';
import { SAMPLE_DECKLIST } from '../../sample/sampleLog';
import { DeckPicker } from '../../components/Decks';

const d = (name: string, list = '4 Ralts SVI 84'): SavedDeck => ({ name, list, updatedAt: '2026-11-30T00:00:00Z' });
const noop = () => {};
const all = { onPick: noop, onSave: async () => null, onDelete: async () => null, onSignIn: noop, onRetry: noop };

it('says why a deck cannot be saved', () => {
  expect(deckSaveError([], '  ', 'x')).toMatch(/name/);
  expect(deckSaveError([], 'n'.repeat(DECK_LIMITS.nameChars + 1), 'x')).toMatch(/60 characters/);
  expect(deckSaveError([], 'Gardevoir', ' \n')).toMatch(/Paste a deck list/);
  expect(deckSaveError([], 'Gardevoir', 'é'.repeat(DECK_LIMITS.listBytes / 2 + 1))).toMatch(/too long/);
  expect(deckSaveError([], 'Gardevoir', '4 Ralts SVI 84')).toBeUndefined();
  // At the limit, only an existing deck can be saved (an update).
  const full = Array.from({ length: DECK_LIMITS.count }, (_, i) => d(`Deck ${i}`));
  expect(deckSaveError(full, 'New', 'x')).toMatch(/at most 100/);
  expect(deckSaveError(full, 'Deck 3', 'x')).toBeUndefined();
});

it('replaces a deck of the same name and keeps them sorted by name', () => {
  const decks = upsertDeck(upsertDeck([d('zoroark')], d('Gardevoir')), d('Charizard'));
  expect(decks.map(x => x.name)).toEqual(['Charizard', 'Gardevoir', 'zoroark']);
  const updated = upsertDeck(decks, d('Gardevoir', 'new'));
  expect(updated).toHaveLength(3);
  expect(updated.find(x => x.name === 'Gardevoir')?.list).toBe('new');
  expect(sameList('4 Ralts\n', ' 4 Ralts')).toBe(true);
});

it('shows the saved deck in the box as chosen, and offers to sign in when signed out', () => {
  const html = renderToString(
    <DeckPicker decks={[d('Charizard', '4 Charmander'), d('Gardevoir')]} list={'4 Ralts SVI 84\n'} {...all} />,
  ).replace(/<!-- -->/g, '');
  expect(html).toContain('Saved decks (2)');
  expect(html).toMatch(/<option value="Gardevoir" selected="">/);
  // The name field starts with that deck's name, and the list matches, so there's nothing to save.
  expect(html).toContain('value="Gardevoir"');
  expect(html).toMatch(/disabled="">Saved<\/button>/);
  expect(html).toContain('Delete');

  const out = renderToString(<DeckPicker decks="signed-out" list="" {...all} />);
  expect(out).toContain('Sign in');
  expect(out).not.toContain('<select');

  const empty = renderToString(<DeckPicker decks={[]} list="4 Ralts" {...all} />);
  expect(empty).toContain('No saved decks yet');
  expect(empty).not.toContain('Delete');
});

it('tells an edited deck list from a different one', () => {
  // One card changed: still the same deck, so its name is kept and saving updates it without asking.
  const edited = SAMPLE_DECKLIST.replace(/^4 /m, '3 ');
  expect(edited).not.toBe(SAMPLE_DECKLIST);
  expect(similarLists(SAMPLE_DECKLIST, edited)).toBe(true);
  // Another deck in the box (the sample game's, say) is not an edit of it.
  expect(similarLists(SAMPLE_DECKLIST, DEMO_DECKLIST)).toBe(false);
  expect(similarLists(SAMPLE_DECKLIST, '')).toBe(false);
});

it('says why the decks did not load and offers to try again, instead of loading for ever', () => {
  const html = renderToString(<DeckPicker decks={{ error: "Couldn't load your saved decks: offline" }} list="" {...all} />);
  expect(html).toContain('load your saved decks: offline');
  expect(html).toContain('Try again');
  expect(html).not.toContain('Loading your decks');
});

it('does not offer to save while the decks load', () => {
  const html = renderToString(<DeckPicker decks="loading" list="4 Ralts" {...all} />).replace(/<!-- -->/g, '');
  expect(html).toContain('Loading your decks');
  expect(html).toMatch(/disabled="">Save deck<\/button>/);
});

it('counts a name in characters as the database does, and treats a change of capitals as the same deck', () => {
  // 60 emoji are 120 UTF-16 units but 60 characters: within the limit.
  expect(deckSaveError([], '🔥'.repeat(DECK_LIMITS.nameChars), 'x')).toBeUndefined();
  expect(deckSaveError([], '🔥'.repeat(DECK_LIMITS.nameChars + 1), 'x')).toMatch(/60 characters/);
  expect(sameName('Gardevoir', 'gardevoir')).toBe(true);
  expect(sameName('Pokémon', 'Pokemon')).toBe(false);
  // Older decks can differ only in capitals: the exact name wins, so each can still be updated.
  const pair = [d('Gardevoir', 'A'), d('gardevoir', 'B')];
  expect(deckNamed(pair, 'gardevoir')?.list).toBe('B');
  expect(deckNamed(pair, 'GARDEVOIR')?.list).toBe('A');
  // At the limit, a change of capitals updates the existing deck rather than counting as a new one.
  const full = Array.from({ length: DECK_LIMITS.count }, (_, i) => d(`Deck ${i}`));
  expect(deckSaveError(full, 'deck 3', 'x')).toBeUndefined();
});
