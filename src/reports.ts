// "This seems wrong" reports on a step's cost or a draw verdict (ops#83). They stay in this browser and go out only in the
// library's export. They are kept apart from turn labels: nothing that rates, shares or trains reads them. An import leaves
// them out: a report has no author, so another player's would read as yours.
import type { GameRecord, Store } from './library';

export const REPORTS_KEY = 'tcgr.reports';
export const REPORT_LIMITS = { reports: 5000, noteChars: 500, textChars: 2000 };

export interface ReportRecord {
  gameId: string;
  /** TurnReview.seq, and the user's own turn number for display. */
  seq: number;
  turn: number;
  on: 'step' | 'draw';
  /** For a step: its log event. For a draw verdict: its place in the check's text when it was reported. */
  n: number;
  /** What it is about: the step the player made, or the draw verdict. */
  what: string;
  /** For a step: the engine's better choice, and what it said the step cost. */
  better?: string;
  cost?: number;
  /** ENGINE_VERSION that said it. */
  engine: number;
  note?: string;
  at: string;
}

/** What a report is on. A draw verdict goes by its sentence: after an engine change, the one in its place can say something else. */
export const reportKey = (r: Pick<ReportRecord, 'gameId' | 'seq' | 'on' | 'n' | 'what'>) => `${r.gameId}#${r.seq}#${r.on}#${r.on === 'draw' ? r.what : r.n}`;

const isReport = (x: unknown): x is ReportRecord => {
  const r = x as ReportRecord;
  return !!r && typeof r === 'object' && typeof r.gameId === 'string' && Number.isInteger(r.seq) && Number.isInteger(r.turn)
    && (r.on === 'step' || r.on === 'draw') && Number.isInteger(r.n) && typeof r.what === 'string' && Number.isFinite(r.engine)
    && typeof r.at === 'string' && !isNaN(Date.parse(r.at)) && (r.better === undefined || typeof r.better === 'string')
    && (r.cost === undefined || Number.isFinite(r.cost)) && (r.note === undefined || typeof r.note === 'string');
};
const capped = (r: ReportRecord): ReportRecord => ({
  ...r, what: r.what.slice(0, REPORT_LIMITS.textChars),
  ...(r.better !== undefined ? { better: r.better.slice(0, REPORT_LIMITS.textChars) } : {}),
  ...(r.note !== undefined ? { note: r.note.slice(0, REPORT_LIMITS.noteChars) } : {}),
});

export function loadReports(store: Store): ReportRecord[] {
  try {
    const v: unknown = JSON.parse(store.getItem(REPORTS_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter(isReport) : [];
  } catch {
    return [];
  }
}

/** Saves the list; returns an error message if the browser refused. */
export function saveReports(store: Store, reports: ReportRecord[]): string | null {
  try {
    store.setItem(REPORTS_KEY, JSON.stringify(reports));
    return null;
  } catch {
    return "Browser storage is full or blocked, so the report wasn't saved.";
  }
}

export const upsertReport = (reports: ReportRecord[], r: ReportRecord) => [...reports.filter(x => reportKey(x) !== reportKey(r)), capped(r)];

/** The reports on games in this list: what an export carries. */
export const reportsFor = (reports: ReportRecord[], games: Pick<GameRecord, 'id'>[]) => {
  const ids = new Set(games.map(g => g.id));
  return reports.filter(r => ids.has(r.gameId));
};
