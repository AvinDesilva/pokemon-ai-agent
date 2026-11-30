import { it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { DECK_LIMITS, deckSaveError, sameList, upsertDeck, type SavedDeck } from '../../decks';
import { DeckPicker } from '../../components/Decks';

const d = (name: string, list = '4 Ralts SVI 84'): SavedDeck => ({ name, list, updatedAt: '2026-11-30T00:00:00Z' });
const noop = () => {};
const ok = async () => null;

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
    <DeckPicker decks={[d('Charizard', '4 Charmander'), d('Gardevoir')]} list={'4 Ralts SVI 84\n'} onPick={noop} onSave={ok} onDelete={ok} onSignIn={noop} />,
  ).replace(/<!-- -->/g, '');
  expect(html).toContain('Saved decks (2)');
  expect(html).toMatch(/<option value="Gardevoir" selected="">/);
  // The name field starts with that deck's name, and the list matches, so there's nothing to save.
  expect(html).toContain('value="Gardevoir"');
  expect(html).toMatch(/disabled="">Saved<\/button>/);
  expect(html).toContain('Delete');

  const out = renderToString(<DeckPicker decks="signed-out" list="" onPick={noop} onSave={ok} onDelete={ok} onSignIn={noop} />);
  expect(out).toContain('Sign in');
  expect(out).not.toContain('<select');

  const empty = renderToString(<DeckPicker decks={[]} list="4 Ralts" onPick={noop} onSave={ok} onDelete={ok} onSignIn={noop} />);
  expect(empty).toContain('No saved decks yet');
  expect(empty).not.toContain('Delete');
});
