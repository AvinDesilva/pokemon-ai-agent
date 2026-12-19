// The player profile at the top of the battle logs page (profile.ts works out the numbers).
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { AXES, buildProfile, playerExp, loadRank, loadSkillExp, saveSkillExp, RANKS, RATED, saveRank, type Axis, type Exp, type GameFacts, type Point, type Profile as P, type Record3, type DeckRow } from '../profile';
import type { GameRecord, Store } from '../library';
import type { SavedDeck } from '../decks';
import { LabelBadge } from './Panels';
import { INSTINCT_MIN_CALLS, TREND_WINDOW, type CallRecord } from '../engine/agreement';
import { ExpBar } from './ExpBar';
import { useMedia } from '../useMedia';

/** When the results chart spans the page: the wide-screen rules in index.css, but not on an opened dual screen (its cards keep to one screen). */
const WIDE = '(min-width: 800px) and (min-height: 460px) and (min-aspect-ratio: 1/1)';
const DUAL = '(horizontal-viewport-segments: 2)';

const pct = (x: number | null) => (x === null ? '–' : `${Math.round(100 * x)}%`);
const wl = (r: Record3) => `${r.wins}–${r.losses}`;
const RANGES = [[20, 'Last 20'], [50, 'Last 50'], [0, 'All games']] as const;

/** The browser's storage when there is one (the rank is kept there), or none in node tests. */
const browserStore = (): Store | undefined => { try { return typeof localStorage === 'undefined' ? undefined : localStorage; } catch { return undefined; } };

export function Profile({ games, facts, updating = 0, onOpen, savedDecks, record }: {
  games: GameRecord[];
  /** The signed-in player's saved decks: "Your decks" groups their games under these first. */
  savedDecks?: SavedDeck[];
  /** Each game's review facts, by game id, as the battle logs page reads them (null: the review failed). */
  facts: Map<string, GameFacts | null>;
  /** Games whose facts are from an older engine version while the new engine reviews them. */
  updating?: number;
  onOpen: (id: string) => void;
  /** The player's track record of calls against Rotom (agreement.ts callRecord). */
  record?: CallRecord;
}) {
  const [last, setLast] = useState<number>(20);
  const store = browserStore();
  const [rank, setRank] = useState(() => (store ? loadRank(store) : ''));
  const p = useMemo(() => buildProfile(games, facts, last, savedDecks, record), [games, facts, last, savedDecks, record]);
  const exp = useMemo(() => playerExp(games, facts, record, store ? loadSkillExp(store) : 0), [games, facts, record, store]);
  // Kept, so the level never falls (a re-review, a deleted game) and the reviewer shows the same level.
  useEffect(() => { if (store) saveSkillExp(store, exp.total - exp.axes.instinct); }, [store, exp]);
  if (!games.length) return null;
  const reading = p.read + p.failed < p.games;
  return (
    <section className="profile" aria-label="Your profile">
      <div className="card profile-head p-head">
        <div className="profile-who">
          <div className="profile-id">
            <div className="profile-avatar" aria-hidden>{(p.name || '?').slice(0, 1).toUpperCase()}</div>
            <div className="profile-name">{p.name || 'You'}</div>
          </div>
          <div className="profile-pick small muted">
            <label htmlFor="profile-rank">League</label>
            <select id="profile-rank" value={rank} title="Battle logs don't include your league, so set it here if you like."
              onChange={e => { setRank(e.target.value); if (store) saveRank(store, e.target.value); }}>
              <option value="">Not set</option>
              {RANKS.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
            <label htmlFor="profile-range">Games</label>
            <select id="profile-range" value={last} onChange={e => setLast(+e.target.value)}>
              {RANGES.map(([n, t]) => <option key={n} value={n}>{t}</option>)}
            </select>
            {p.tags.length > 0 && <>
              <span className="profile-tags-label">Tags</span>
              <ul className="profile-tags" aria-label="Player tags">{p.tags.map(t => <li key={t.text} className={`tag ${t.tone}`} title={t.why}>{t.text}</li>)}</ul>
            </>}
          </div>
        </div>
        <div className="profile-nums">
        <div className="stat-tiles profile-tiles">
          <div><b>{wl(p.record)}</b><span>record{p.record.games > p.record.wins + p.record.losses ? ` · ${p.record.games - p.record.wins - p.record.losses} unfinished` : ''}</span></div>
          <div><b>{pct(p.record.rate)}</b><span>win rate</span></div>
          <div><b>{p.accuracy === null ? '–' : `${p.accuracy}%`}</b><span>accuracy</span></div>
        </div>
        <div className="profile-split small">
          <span>Going first <b>{pct(p.first.rate)}</b> <span className="muted">({wl(p.first)})</span></span>
          <span>Going second <b>{pct(p.second.rate)}</b> <span className="muted">({wl(p.second)})</span></span>
        </div>
        </div>
        {reading && <p className="muted small">Reading your games: {p.read} of {p.games} reviewed so far.</p>}
        {updating > 0 && <p className="muted small">The engine or card data was updated: re-reviewing {updating} game{updating === 1 ? '' : 's'}, so these numbers may shift a little.</p>}
      </div>

      <div className="card p-exp">
        <div className="card-title">Level</div>
        <ExpBar xp={exp.total} />
        <details className="small muted">
          <summary>How EXP works</summary>
          <p>EXP comes from improving, not from playing more. A game that beats your average on a skill chart axis earns EXP, and most of all a call that beats your Instinct, since you make one on every turn you rate before Rotom says. A weaker game or call earns nothing, and your level never drops: this device remembers the most you've earned from games. EXP counts all your games, whatever the Games range says.</p>
          {exp.total > 0 && <p>So far: {expWhy(exp)}.</p>}
        </details>
      </div>

      <div className="card p-skill">
        <div className="card-title">Skill chart <span className="muted small">engine's view</span></div>
        <Radar axes={p.axes} />
        {record && <TrackRecord r={record} />}
        <details className="small muted">
          <summary>What the axes mean</summary>
          <ul className="plain-axes">{p.axes.map(a => <li key={a.key}><b>{a.title}</b>: {a.about}</li>)}</ul>
          <p>Each turn axis is the turn's accuracy counting only that part of the engine's score: 100 when the engine found nothing better there. Grades: S 95+ (cyan), A 88+ (green), B 80+ (blue), C 70+ (amber), D below that (red). Instinct is graded on a gentler scale, since a call is harder to match than a turn is to play well: S 90+, A 80+, B 70+, C 60+.</p>
        </details>
      </div>
      <div className="card p-ratings">
        <div className="card-title">Turn ratings</div>
        <RatingBars p={p} />
      </div>

      <div className="card p-results">
        <div className="card-title">Results <span className="muted small">accuracy per game, oldest to newest</span></div>
        <Results points={p.points} onOpen={onOpen} />
      </div>

      <DeckTable title="Your decks" rows={p.decks} className="p-decks" note={p.decks.some(d => d.saved) ? 'by saved deck' : 'by archetype'} />
      <DeckTable title="Matchups" rows={p.matchups} className="p-matchups" note="by archetype" />
    </section>
  );
}

function DeckTable({ title, rows, className, note }: { title: string; rows: DeckRow[]; className: string; note: string }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const shown = all ? rows : rows.slice(0, 6);
  const toggle = (deck: string) => setOpen(o => (o === deck ? null : deck));
  return (
    <div className={`card ${className}`}>
      <div className="card-title">{title} <span className="muted small">{note}</span></div>
      <table className="confusion breakdown">
        <thead><tr><th /><th>Games</th><th>Record</th><th>Win</th></tr></thead>
        <tbody>{shown.map(r => {
          // A row that groups more than one deck name opens to list them.
          const many = r.variants.length > 1 || (r.variants.length === 1 && r.variants[0].deck !== r.deck);
          return (
            <Fragment key={r.key}>
              <tr>
                <th title={r.variants.map(v => v.deck).join('\n')}>
                  {many
                    ? <button className="deck-toggle" aria-expanded={open === r.key} onClick={() => toggle(r.key)}>{open === r.key ? '▾' : '▸'} {r.deck}</button>
                    : r.deck}
                  {r.saved && <span className="muted small" title="One of your saved decks"> ★</span>}
                </th>
                <td>{r.games}</td><td>{wl(r)}</td><td>{pct(r.rate)}</td>
              </tr>
              {many && open === r.key && r.variants.map(v => (
                <tr key={v.deck} className="deck-variant"><th title={v.deck}>{v.deck}</th><td>{v.games}</td><td /><td /></tr>
              ))}
            </Fragment>
          );
        })}</tbody>
      </table>
      {rows.length > 6 && <button className="btn small ghost" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
    </div>
  );
}

/** Where the player's EXP came from, skill by skill, most first. */
const expWhy = (e: Exp) => {
  const title = (k: string) => (k === 'instinct' ? 'Instinct' : AXES.find(a => a.key === k)?.title ?? k);
  const rows = [...Object.entries(e.axes).map(([k, x]) => [title(k), x] as const), ['Earlier games', e.earlier] as const].filter(([, x]) => x > 0).sort((a, b) => b[1] - a[1]);
  return rows.map(([t, x]) => `${t} ${x}`).join(' · ');
};

/** A grade's colour, the same on its letter and its node: S cyan, then the rating colours from green (A) to red (D). */
const GRADE_VAR: Record<string, string> = { S: 'var(--cyan)', A: 'var(--best)', B: 'var(--good)', C: 'var(--inacc)', D: 'var(--mistake)', '–': 'var(--muted)' };

/** The skill chart: a pentagon from 50 (centre) to 100 (edge), since axis scores rarely fall under 50. */
function Radar({ axes }: { axes: Axis[] }) {
  const S = 300; const cx = S / 2; const c = 180; const R = 120; const LOW = 50;
  const at = (i: number, v: number) => {
    const t = -Math.PI / 2 + (2 * Math.PI * i) / axes.length;
    const r = (R * (Math.max(LOW, Math.min(100, v)) - LOW)) / (100 - LOW);
    return [cx + r * Math.cos(t), c + r * Math.sin(t)] as const;
  };
  /** Where an axis's label goes: beyond the outer ring, along the axis (at() stops at the ring). */
  const labelAt = (i: number, out: number) => {
    const t = -Math.PI / 2 + (2 * Math.PI * i) / axes.length;
    return [cx + (R + out) * Math.cos(t), c + (R + out) * Math.sin(t)] as const;
  };
  const ring = (v: number) => axes.map((_, i) => at(i, v).join(',')).join(' ');
  const known = axes.every(a => a.score !== null);
  return (
    <div className="radar">
      {/* An even number of axes puts one at the bottom, whose label needs more room below the chart. */}
      <svg viewBox={`-69 16 418 ${axes.length % 2 ? 296 : 328}`} role="img" aria-label={`Skill chart: ${axes.map(a => `${a.title} ${a.score ?? 'not enough games'}${a.score !== null ? ` (${a.grade})` : ''}`).join(', ')}.`}>
        {[60, 70, 80, 90, 100].map(v => <polygon key={v} className="radar-ring" points={ring(v)} />)}
        {axes.map((_, i) => { const [x, y] = at(i, 100); return <line key={i} className="radar-ring" x1={cx} y1={c} x2={x} y2={y} />; })}
        {known && <polygon className="radar-shape" points={axes.map((a, i) => at(i, a.score!).join(',')).join(' ')} />}
        {axes.map((a, i) => {
          if (a.score === null) return null;
          const [x, y] = at(i, a.score);
          return <circle key={a.key} className="radar-dot" cx={x} cy={y} r={6.5} fill={GRADE_VAR[a.grade]}><title>{`${a.title}: ${a.score} (${a.grade})`}</title></circle>;
        })}
        {axes.map((a, i) => {
          const [x, y] = labelAt(i, 10);
          const anchor = Math.abs(x - cx) < 8 ? 'middle' : x < cx ? 'end' : 'start';
          const top = y < c - 40;
          return (
            <g key={a.key}>
              <text className="radar-label" x={x} y={top ? y - 14 : y} textAnchor={anchor}>{a.title}</text>
              <text className="radar-grade" fill={GRADE_VAR[a.grade]} x={x} y={top ? y + 6 : y + 20} textAnchor={anchor}>{a.score === null ? '–' : `${a.grade} · ${a.score}`}</text>
            </g>
          );
        })}
      </svg>
      {!known && <p className="muted small">Some axes need a few more reviewed games.</p>}
    </div>
  );
}

const LABEL_VAR: Record<string, string> = { Best: 'var(--best)', Good: 'var(--good)', Inaccuracy: 'var(--inacc)', Mistake: 'var(--mistake)' };

function RatingBars({ p }: { p: P }) {
  const total = RATED.reduce((s, l) => s + p.labels[l], 0);
  if (!total) return <p className="muted small">No rated turns yet.</p>;
  const max = Math.max(...RATED.map(l => p.labels[l]));
  const W = 300; const H = 170; const B = 140; const bw = 44; const gap = (W - RATED.length * bw) / (RATED.length + 1);
  return (
    <>
      <div className="chart-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Turn ratings: ${RATED.map(l => `${p.labels[l]} ${l}`).join(', ')}.`}>
          <line className="grid" x1={0} x2={W} y1={B} y2={B} />
          {RATED.map((l, i) => {
            const n = p.labels[l]; const h = max ? (n / max) * (B - 30) : 0; const x = gap + i * (bw + gap);
            return (
              <g key={l}>
                <rect x={x} y={B - h} width={bw} height={Math.max(h, 0)} fill={LABEL_VAR[l]}><title>{`${l}: ${n} turns (${Math.round((100 * n) / total)}%)`}</title></rect>
                <text className="axis" x={x + bw / 2} y={B - h - 6} textAnchor="middle">{n}</text>
                <text className="axis" x={x + bw / 2} y={B + 20} textAnchor="middle">{Math.round((100 * n) / total)}%</text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="rating-key">{RATED.map(l => <span key={l} className="small"><LabelBadge label={l} small /> {l}</span>)}</div>
      <p className="muted small">{p.labels.Mistake + p.labels.Inaccuracy} of {total} rated turns were an Inaccuracy or a Mistake ({(p.labels.Mistake / Math.max(1, p.read)).toFixed(1)} Mistakes a game).</p>
    </>
  );
}

/**
 * Each game's accuracy, oldest left, with W or L over its point. A mouse reads a point on hover and opens it on click; a
 * touch's first tap reads it and a second opens it; the keyboard reads on focus and opens with Enter or Space. The point
 * read is held by game id, so it stays on the same game when the range changes or more reviews come in.
 */
function Results({ points, onOpen }: { points: Point[]; onOpen: (id: string) => void }) {
  const [hoverId, setHoverId] = useState<string | null>(null);
  const isWide = useMedia(WIDE); const dual = useMedia(DUAL);
  const wide = isWide && !dual;
  // Whether the press on a point (if any) was a touch: set on pointerdown, before the click it leads to.
  const touch = useRef(false);
  const shown = points.filter(x => x.accuracy !== null);
  if (shown.length < 2) return <p className="muted small">The chart shows once two games are reviewed.</p>;
  const W = wide ? 1000 : 420; const H = wide ? 180 : 200; const L = 44; const R = 14; const T = 26; const Bm = 30;
  const x = (i: number) => L + ((W - L - R) * i) / (shown.length - 1);
  const y = (v: number) => T + ((H - T - Bm) * (100 - v)) / 100;
  const path = shown.map((q, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(q.accuracy!).toFixed(1)}`).join(' ');
  const at = shown.findIndex(q => q.id === hoverId);
  const h = at >= 0 ? shown[at] : undefined;
  const word = (q: Point) => (q.result === 'win' ? 'Win' : q.result === 'loss' ? 'Loss' : 'Unfinished');
  return (
    <>
      <div className="chart-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Accuracy in your last ${shown.length} reviewed games, ${shown.filter(q => q.result === 'win').length} of them wins.`}
          onPointerLeave={e => { if (e.pointerType === 'mouse') setHoverId(null); }}>
          {[0, 50, 100].map(v => (
            <g key={v}><line className="grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} /><text className="axis" x={0} y={y(v) + 5}>{v}%</text></g>
          ))}
          <path className="win-line" d={path} />
          {shown.map((q, i) => (
            <g key={q.id} className="result-point" role="link" tabIndex={0} aria-label={`${word(q)} vs ${q.opp}, ${q.accuracy}% accuracy. Open the game.`}
              onPointerDown={e => { touch.current = e.pointerType !== 'mouse'; }}
              onPointerEnter={e => { if (e.pointerType === 'mouse') setHoverId(q.id); }}
              onClick={() => {
                const first = touch.current && hoverId !== q.id;
                touch.current = false;
                if (first) setHoverId(q.id); else onOpen(q.id);
              }}
              // Only keyboard focus reads the point: a tap focuses it too, and reading it then would make that tap open it.
              onFocus={e => { if (e.currentTarget.matches(':focus-visible')) setHoverId(q.id); }}
              onBlur={() => setHoverId(v => (v === q.id && !touch.current ? null : v))}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(q.id); }
                if (e.key === 'Escape') setHoverId(null);
              }}>
              <rect x={x(i) - 10} y={T - 24} width={20} height={H - T} fill="transparent" />
              <circle cx={x(i)} cy={y(q.accuracy!)} r={6} className={`result-dot ${q.result}`} />
              {shown.length <= (wide ? 50 : 25) && <text className="axis" x={x(i)} y={y(q.accuracy!) - 12} textAnchor="middle">{q.result === 'win' ? 'W' : q.result === 'loss' ? 'L' : '–'}</text>}
            </g>
          ))}
          {h && <line className="crosshair" x1={x(at)} x2={x(at)} y1={T} y2={H - Bm} />}
        </svg>
      </div>
      <p className="small result-read">
        {h ? <>{word(h)} vs {h.opp} · {h.accuracy}% accuracy{h.playedOn ? ` · ${h.playedOn}` : ''}{h.wentFirst !== undefined ? ` · went ${h.wentFirst ? 'first' : 'second'}` : ''}</>
          : <span className="muted">Point at or tap a game to read it; click or tap again to open it.</span>}
      </p>
    </>
  );
}

/**
 * The player's track record, named Instinct on the skill chart: how well their calls (turns rated before Rotom said) match
 * Rotom's, with its trend over time. Rising, it says so in green and marks a new high, to reward rating
 * more turns; with too few calls it says how many more bring it onto the chart and then unlock the trend.
 */
export function TrackRecord({ r }: { r: CallRecord }) {
  const need = 2 * TREND_WINDOW;
  const now = r.rolling.at(-1);
  const high = now !== undefined && r.rolling.length > TREND_WINDOW && now >= Math.max(...r.rolling.slice(0, -1)) && (r.trend ?? 0) > 0;
  const pts = r.trend === null ? null : Math.round(100 * r.trend);
  const more = (n: number) => `${n} more turn${n === 1 ? '' : 's'}`;
  return (
    <div className="track-record">
      <div className="card-title">Instinct <span className="muted small">your calls vs Rotom</span></div>
      <div className="track-main">
        <b className="track-pct">{r.calls ? `${Math.round(100 * r.agreed / r.calls)}%` : '–'}</b>
        <span className="muted small">matched exactly</span>
        {pts !== null && (
          <span className={`track-trend ${pts > 0 ? 'up' : pts < 0 ? 'down' : ''}`} title={`Your last ${TREND_WINDOW} calls against the ${TREND_WINDOW} before them`}>
            {pts > 0 ? '▲' : pts < 0 ? '▼' : '■'} {pts > 0 ? '+' : ''}{pts} pts
          </span>
        )}
        {high && <span className="track-high">New high!</span>}
      </div>
      <p className="small track-note">
        {r.calls < INSTINCT_MIN_CALLS
          ? <>Rate {more(INSTINCT_MIN_CALLS - r.calls)} before Rotom tells you, and Instinct joins your skill chart.</>
          : r.calls < need
          ? <>Rate {more(need - r.calls)} before Rotom tells you, and your trend unlocks.</>
          : pts !== null && pts > 0 ? <>Your calls are getting sharper. Keep rating turns to push it higher.</>
          : <>Rate more turns before Rotom tells you to sharpen your eye.</>}
        {r.best >= 3 && <span className="muted"> Best run: {r.best} in a row.</span>}
      </p>
    </div>
  );
}
