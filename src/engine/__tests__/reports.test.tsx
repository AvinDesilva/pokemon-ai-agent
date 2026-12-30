// "This seems wrong" reports (reports.ts, ops#83): kept on the device, carried by the export, apart from labels.
import { renderToString } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { StepCosts } from '../../components/Talk';
import { DrawReports } from '../../components/Report';
import { ReportsContext, drawLines } from '../../components/reportContext';
import { exportBundle, importBundle, hashLog, type GameRecord, type Store } from '../../library';
import { loadReports, saveReports, upsertReport, reportKey, REPORT_LIMITS, REPORTS_KEY, type ReportRecord } from '../../reports';
import type { TurnReview } from '../policy';

const log = 'a log';
const game = { id: hashLog(log), log, deck: '', swap: false, source: 'manual', addedAt: '', user: 'Player', opponent: 'Opponent', userDeck: '', oppDeck: '', turns: 1 } as GameRecord;
const report: ReportRecord = { gameId: game.id, seq: 3, turn: 2, on: 'step', n: 40, what: "Play Boss's Orders", better: 'Trade first', cost: 120, engine: 57, at: '2026-12-28T12:00:00.000Z' };
const memory = (): Store => {
  const m = new Map<string, string>();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
};

describe('saving', () => {
  it('keeps one report for each thing, the latest, and cuts a long note', () => {
    const all = upsertReport(upsertReport([report], { ...report, note: 'x'.repeat(2000) }), { ...report, on: 'draw', n: 0 });
    expect(all.map(reportKey)).toEqual([`${game.id}#3#step#40`, `${game.id}#3#draw#${report.what}`]);
    expect(all[0].note).toHaveLength(REPORT_LIMITS.noteChars);
  });
  it('reads back what it saved, and skips what it cannot use', () => {
    const store = memory();
    saveReports(store, [report]);
    expect(loadReports(store)).toEqual([report]);
    store.setItem(REPORTS_KEY, JSON.stringify([{ gameId: 1 }, report]));
    expect(loadReports(store)).toEqual([report]);
    store.setItem(REPORTS_KEY, 'not json');
    expect(loadReports(store)).toEqual([]);
  });
});

describe('the export', () => {
  it('carries the reports on its games, and an import leaves them out', () => {
    const file = exportBundle([game], [], undefined, [report, { ...report, gameId: 'gone' }]);
    expect(file.reports).toEqual([report]);
    expect(exportBundle([game], [])).not.toHaveProperty('reports');
    const r = importBundle([], [], file);
    if ('error' in r) throw new Error(r.error);
    expect(r).not.toHaveProperty('reports');
    expect(r.labels).toEqual([]);
  });
});

describe('a draw verdict', () => {
  it('keeps its suggestion with it', () => {
    expect(drawLines('Trade 1: worth 5 points. Better: draw first, worth 9 points. Trade 2: fine.')).toEqual(['Trade 1: worth 5 points. Better: draw first, worth 9 points.', 'Trade 2: fine.']);
  });
  it('is known by its sentence, not its place', () => {
    const draw: ReportRecord = { ...report, on: 'draw', n: 0, what: 'Trade 1: fine.' };
    expect(reportKey(draw)).toBe(reportKey({ ...draw, n: 1 }));
    expect(reportKey(draw)).not.toBe(reportKey({ ...draw, what: 'Trade 1: a mistake.' }));
  });
});

describe('the button', () => {
  const costs = [{ idx: 40, cost: 120, better: 'Trade first' }];
  const html = (reports: ReportRecord[]) => renderToString(
    <ReportsContext.Provider value={{ gameId: game.id, reports, save: () => {}, remove: () => {} }}>
      <StepCosts own={[]} costs={costs} turn={{ seq: 3, turn: 2 }} />
      <DrawReports review={{ seq: 3, turn: 2, draw: { text: 'Lillie was good. Trade 1: draw first.' } } as TurnReview} />
    </ReportsContext.Provider>);
  it('is on each step cost and each draw verdict', () => {
    expect(html([]).match(/This seems wrong/g)).toHaveLength(3);
  });
  it('says what was reported', () => {
    expect(html([{ ...report, note: 'no' }])).toContain('Reported as wrong.');
    expect(html([{ ...report, note: 'no' }]).match(/This seems wrong/g)).toHaveLength(2);
  });
  it('is not there where no report can be filed', () => {
    expect(renderToString(<StepCosts own={[]} costs={costs} turn={{ seq: 3, turn: 2 }} />)).not.toContain('This seems wrong');
  });
});
