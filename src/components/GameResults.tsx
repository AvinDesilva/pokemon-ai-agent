// How the player did against the engine on one game, once every turn is rated or skipped: at the top of the game's last
// page, above the full replay. The turns that matched, the EXP the game's calls earned, and where to go next.
import type { Analysis } from '../engine/analyze';
import { callDistance } from '../engine/agreement';
import type { LabelRecord } from '../library';
import { linkProps, PATHS } from '../router';
import { ExpBar } from './ExpBar';
import { HumanBadge, LabelBadge } from './Panels';
import { RotomSays, type Mood } from './Rotom';

/** What Rotom makes of the calls: all matched, at least half, fewer, or none to compare. */
function said(matched: number, calls: number): { text: string; mood: Mood } {
  if (!calls) return { text: "There was nothing to compare this time: none of your ratings had one of mine to go against.", mood: 'standard' };
  if (matched === calls) return { text: calls > 1 ? 'We agreed on every single one!' : 'We agreed!', mood: 'joyous' };
  if (matched * 2 >= calls) return { text: 'We saw most of this game the same way.', mood: 'grin' };
  return { text: 'We saw this one differently. The turns furthest apart are worth another look.', mood: 'determined' };
}

/**
 * `xp` is the player's experience now, and `gained` what this game's calls earned of it. Each turn is compared as the
 * track record does: the rating given before Rotom's answer, against the engine's label at that moment. A turn the
 * player skipped, rated only after that answer, was unsure of, or the engine couldn't rate is listed but not counted.
 */
export function GameResults({ a, labels, xp, gained, onOpen }: {
  a: Analysis; labels: Map<number, LabelRecord>; xp: number; gained: number; onOpen: (seq: number) => void;
}) {
  const rows = a.reviews.map(r => {
    const l = labels.get(r.seq);
    const d = l ? callDistance(l) : null;
    const call = l && (l.engine.call ?? l.label);
    const engine = l ? l.engine.label : r.label;
    const text = !l ? 'Skipped' : l.engine.shown ? 'Rated after' : call === 'Unsure' ? 'You were unsure' : d === null ? 'Not rated' : d === 0 ? 'Match' : `${d} step${d === 1 ? '' : 's'} off`;
    return { r, d, call, engine, text };
  });
  const count = (f: (d: number | null) => boolean) => rows.filter(x => f(x.d)).length;
  const matched = count(d => d === 0);
  const calls = count(d => d !== null);
  const rotom = said(matched, calls);
  return (
    <>
      <RotomSays mood={rotom.mood} title={<h1 className="page-title">How you did</h1>}>
        {calls > 0 && <p>You matched the engine on <b>{matched} of {calls}</b> turn{calls === 1 ? '' : 's'}.</p>}
        <p>{rotom.text}</p>
      </RotomSays>
      <div className="stat-tiles">
        <div><b>{matched}</b><span>matched</span></div>
        <div><b>{count(d => d === 1)}</b><span>one step off</span></div>
        <div><b>{count(d => d !== null && d > 1)}</b><span>further off</span></div>
        <div><b>{rows.length - calls}</b><span>not counted</span></div>
      </div>
      <div className="card">
        <div className="card-title">Experience</div>
        <p className="results-exp">{gained > 0 ? <><b>+{gained} EXP</b> from this game's ratings.</> : 'No EXP from this game. Ratings that beat your usual match rate earn it.'}</p>
        <ExpBar xp={xp} />
      </div>
      <nav className="results-next" aria-label="Where to next">
        <a className="btn primary" {...linkProps(PATHS.home)}>New game</a>
        <a className="btn" {...linkProps(PATHS.battlelogs)}>Battle logs</a>
        <a className="btn" {...linkProps(PATHS.stats)}>Your stats</a>
      </nav>
      <h2 className="section-title">Turn by turn</h2>
      <p className="section-desc">The rating you gave before Rotom's answer, next to the engine's. “Rated after” means you had already seen it. Tap a turn to open it.</p>
      <ul className="results-turns">
        {rows.map(({ r, d, call, engine, text }) => (
          <li key={r.seq}>
            <button type="button" onClick={() => onOpen(r.seq)}>
              <span className="results-turn">Turn {r.turn}</span>
              <span className="results-pair"><small>You</small>{call ? <><HumanBadge label={call} small /><span className="sr-only">{call}</span></> : '–'}</span>
              <span className="results-pair"><small>Engine</small><LabelBadge label={engine} small /><span className="sr-only">{engine}</span></span>
              <span className={`results-gap ${d === 0 ? 'match' : d !== null && d > 1 ? 'far' : ''}`}>{text}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
