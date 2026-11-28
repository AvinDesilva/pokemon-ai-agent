import { it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Library } from '../../components/Library';
import { Stats } from '../../components/Stats';
import { hashLog, normalizeGame, type GameRecord, type LabelRecord } from '../../library';
import { SAMPLE_LOG } from '../../sample/sampleLog';

const g: GameRecord = normalizeGame({
  id: hashLog(SAMPLE_LOG), log: SAMPLE_LOG, deck: '', swap: false, source: 'manual', addedAt: '2026-11-20T12:00:00Z',
  user: 'AshK', opponent: 'RivalM', userDeck: 'Gardevoir ex', oppDeck: 'Charizard ex', winner: 'RivalM', turns: 4,
});
const l: LabelRecord = { gameId: g.id, seq: 2, turn: 1, labeler: 'me', label: 'Good', confidence: 2, at: '2026-11-20T13:00:00Z', engine: { label: 'Best', gap: 0, version: 4 } };
const noop = () => {};

it('renders the library with who went first and the date played', () => {
  const html = renderToString(
    <Library games={[g]} labels={[l]} labeler="me" onLabeler={noop} onOpen={noop} onDelete={noop} onPlayedOn={noop}
      onExport={noop} onImport={noop} onStats={noop} onBack={noop} bytes={1000} />,
  );
  expect(html).toContain('Went second');
  expect(html).toContain('value="2026-11-20"');
  // Log checks fill in after the list shows (one game at a time), so the first render lists the game without one.
  expect(html).toContain('Gardevoir ex');
  // Imported games without addedAt or a date still sort without crashing.
  const bare = { ...g, addedAt: undefined as unknown as string, playedOn: undefined };
  expect(() => renderToString(
    <Library games={[bare, { ...bare, id: 'b2' }]} labels={[]} labeler="me" onLabeler={noop} onOpen={noop} onDelete={noop} onPlayedOn={noop}
      onExport={noop} onImport={noop} onStats={noop} onBack={noop} bytes={0} />,
  )).not.toThrow();
});

it('renders stats with the first-player and month breakdowns and deck trust', () => {
  const html = renderToString(<Stats games={[g]} labels={[l]} onOpenTurn={noop} onBack={noop} />).replace(/<!-- -->/g, "");
  expect(html).toContain('By who went first');
  expect(html).toContain('You went second');
  expect(html).toContain('By month played');
  expect(html).toContain('2026-11');
  expect(html).toContain('can their labels be trusted?');
  // A game with no date goes under Unknown, listed after the dated months.
  const undated = { ...g, id: 'undated', playedOn: undefined, addedAt: '' };
  const two = renderToString(<Stats games={[g, undated]} labels={[l, { ...l, gameId: 'undated' }]} onOpenTurn={noop} onBack={noop} />).replace(/<!-- -->/g, '');
  const months = two.slice(two.indexOf('By month played'));
  expect(months.indexOf('2026-11')).toBeLessThan(months.indexOf('Unknown'));
});

it('ships the TCGdex licence notice with the app', async () => {
  const { default: App } = await import('../../App');
  const html = renderToString(<App />);
  expect(html).toContain('Card data: TCGdex, MIT License');
  expect(html).toContain('Copyright (c) 2021 TCGdex');
});
