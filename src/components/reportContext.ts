import { createContext } from 'react';
import type { ReportRecord } from '../reports';

/** What the page needs to file a report on the open game. Without it (a shared game, a calibration turn) no button shows. */
export interface Reports {
  gameId: string;
  reports: ReportRecord[];
  save: (r: ReportRecord) => void;
  remove: (r: ReportRecord) => void;
}
export const ReportsContext = createContext<Reports | null>(null);

/** The draw check's sentences, one list item for the Supporter and one for each stage ("Trade 1: ..."). A "Better: ..."
 *  belongs to the verdict before it. */
export const drawLines = (t: string) => t.split(/(?<=[.)]) (?=(?!Better: )[A-Z][^.:]{1,60}: )/);
