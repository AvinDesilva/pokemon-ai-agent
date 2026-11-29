import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import type { Session } from '@supabase/supabase-js';
import { cloud, loadAccount, loadPoolShares, saveChanges, sendSignInLink, sharePoolGame, signInWithGoogle, signInMethods, withdrawPoolGame } from './cloud';
import { prepareShare, shareKey, type PoolShare } from './share';
import { ShareCard } from './components/Share';
import { fitForAccount, createSaver } from './sync';
import { AccountBar, SignIn } from './components/Account';
import { tryAnalyze, type Analysis } from './engine/analyze';
import { ENGINE_VERSION, type TurnReview } from './engine/policy';
import { Mat } from './components/Mat';
import { AiLabels } from './components/AiLabels';
import type { ImportedLabel } from './engine/aiLabels';
import { ReviewCard, MoveList, RevealedCards, PrizePanel, LabelBadge, HumanBadge, LabelCard, CompareCard, HandView, type LabelInput } from './components/Panels';
import { Library } from './components/Library';
import { RotomSays, Announce } from './components/Rotom';
import { useBarHeight } from './useBarHeight';
import { Stats } from './components/Stats';
import { AboutPage } from './components/About';
import { ReviewerIndex, GameMissing, NotFound } from './components/Pages';
import { MenuButton, SiteBar, SiteFooter, SiteMenu } from './components/SiteNav';
import { PixelIcon } from './components/PixelIcon';
import { PATHS, gamePath, linkProps, navigate, pathOf, scrollForPage, sectionOf, useRoute } from './router';
import { SummaryPage, KeyTurnsPage, TurnPage, PagerBar, type PageRef } from './components/Summary';
import { winCurve, luck, halfTurns, keyTurnList } from './engine/summary';
import { logHealth, forgetSaved } from './engine/health';
import { DEMO_LOG, DEMO_DECKLIST } from './sample/demoGame';
import {
  KEYS, SOURCE_LABEL, hashLog, archetypeKey, loadGames, loadLabels, saveAll, upsertGame, upsertLabel, removeGame,
  exportBundle, importBundle, newLabelsUnder, IMPORT_LIMITS, storageBytes, localDate, isDate, chooseDate, setPlayedOn, type GameRecord, type LabelRecord, type Source, type Store,
} from './library';

const LS = { log: 'tcgr.log', deck: 'tcgr.deck' };
type Tab = 'moves' | 'opponent' | 'prizes';
/** Where a game opens: its summary, its full replay, or one turn's page (by half-turn number). */
interface Start { page: 'summary' | 'turn' | 'label'; seq?: number }

/** The library shown while an account's games load (one object, so screens don't redo work on every render). */
const NO_GAMES: { games: GameRecord[]; labels: LabelRecord[] } = { games: [], labels: [] };

/**
 * The engine's review of a log, worked out once for each (log, deck list, swap) and kept for the last few: reviewing a
 * log checks it, then shows it, then may save it, and each needs the same analysis.
 */
const analyses = new Map<string, ReturnType<typeof tryAnalyze>>();
function analyzeOnce(log: string, deck: string, swap: boolean) {
  const key = `${swap ? 1 : 0}\u0000${deck}\u0000${log}`;
  let a = analyses.get(key);
  if (!a) {
    a = tryAnalyze(log, deck, swap);
    analyses.set(key, a);
    if (analyses.size > 4) analyses.delete(analyses.keys().next().value!);
  }
  return a;
}

/** The sample game's address is /reviewer/<this>, so it opens from a link (the About page has one) in any browser. */
const DEMO_ID = hashLog(DEMO_LOG);

const store: Store = {
  getItem: k => { try { return localStorage.getItem(k); } catch { return null; } },
  setItem: (k, v) => localStorage.setItem(k, v),
};

/**
 * Logs reviewed from the home page in this tab, newest first, so Back and Forward can reopen a game that wasn't saved
 * after another one was pasted over it. Kept for the tab only (sessionStorage), like its history.
 */
const REVIEWED = { key: 'tcgr.reviewed', max: 10 };
function reviewedLogs(): { log: string; deck: string }[] {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(REVIEWED.key) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is { log: string; deck: string } => typeof x?.log === 'string' && typeof x?.deck === 'string') : [];
  } catch { return []; }
}
function rememberReviewed(log: string, deck: string) {
  const id = hashLog(log);
  const list = [{ log, deck }, ...reviewedLogs().filter(x => hashLog(x.log) !== id)].slice(0, REVIEWED.max);
  // Logs are large: when the tab's storage is full, drop the oldest until the list fits.
  for (let n = list.length; n > 0; n--) {
    try { sessionStorage.setItem(REVIEWED.key, JSON.stringify(list.slice(0, n))); return; } catch { /* full or blocked */ }
  }
}

function PasteScreen({ onAnalyze, onSave, libraryCount, initialLog, initialDeck, error, openDeck, savedDate, account, notice, footer }: {
  /** playedOn is the date the user picked, or undefined when they left it alone (or cleared it). */
  onAnalyze: (log: string, deck: string, playedOn?: string) => void;
  onSave: (log: string, deck: string, source: Source, playedOn?: string) => void;
  /** The date already stored for this log, when it's in the library. */
  savedDate: (log: string) => string | undefined;
  libraryCount: number;
  initialLog: string; initialDeck: string; openDeck?: boolean;
  /** Why the log in `log` couldn't be reviewed or saved. Shown only while that log is still the one in the box. */
  error?: { text: string; log: string };
  /** The account bar, when the app is set up for accounts. */
  account?: React.ReactNode;
  /** A note about saving to the account. */
  notice?: string;
  footer: React.ReactNode;
}) {
  const [log, setLog] = useState(initialLog);
  const [deck, setDeck] = useState(initialDeck);
  const [source, setSource] = useState<Source>('manual');
  // A date picked for one log doesn't carry over to another pasted log.
  const [picked, setPicked] = useState<{ log: string; date: string }>();
  const pickedDate = picked?.log === hashLog(log) ? picked.date : undefined;
  const playedOn = isDate(pickedDate) ? pickedDate : undefined;
  // Editing the log (or loading another) clears the error about the old one.
  const failed = error && error.log === log ? error.text : undefined;
  const paste = async () => {
    try { setLog(await navigator.clipboard.readText()); } catch { /* clipboard blocked; user can paste manually */ }
  };
  return (
    <main className="review-screen home">
      <SiteBar title={<b>Home</b>} sub={<span className="muted"> · review a battle log</span>} />
      <div className="paste">
      {account}
      <Announce text={failed} />
      {/* index.html repeats this name, and the tagline in Rotom's first box below (its meta description and static
          placeholder, which Google's verification reads): change them there too. */}
      <header className="hero">
        <h1>Battle Review</h1>
      </header>
      {/* A note about the account gets its own box, so an error about the log never hides it. */}
      {notice && <RotomSays><p>{notice}</p></RotomSays>}
      {/* Rotom says what to do next: paste a log, then review it. */}
      {failed ? (
        <RotomSays mood="dizzy"><p>Bzzt… I couldn't read that log.</p><p className="error-text">{failed}</p></RotomSays>
      ) : log.trim() ? (
        <RotomSays mood="grin">
          <p>Got your log! Tap <b>Review game</b> and I'll walk you through it, turn by turn.</p>
          {!deck.trim() && <p>Add your deck list below too, and I can work out your Prize odds.</p>}
        </RotomSays>
      ) : (
        <RotomSays mood="joyous">
          <p>Paste a battle log from Pokémon TCG Live to replay the game, see what your opponent showed, and find the turns where a better line existed.</p>
          <p>In TCG Live, open the <b>Battle Log</b> after a match and tap export. No log handy? Load the sample game.</p>
        </RotomSays>
      )}
      <label className="field">
        <span>Battle log</span>
        <textarea value={log} onChange={e => setLog(e.target.value)} placeholder={'In TCG Live: after a match, open Battle Log and tap the export button. Then paste here.\n\nTurn # 1 - YourName\'s Turn\nYourName drew Nest Ball.\n...'} rows={9} spellCheck={false} />
      </label>
      <div className="row gap wrap">
        <button className="btn ghost" onClick={paste}>Paste from clipboard</button>
        <button className="btn ghost" onClick={() => { setLog(DEMO_LOG); setDeck(DEMO_DECKLIST); }}>Load sample game</button>
      </div>
      <details className="field" open={openDeck || !!deck}>
        <summary>Your deck list <span className="muted">(optional, unlocks Prize odds)</span></summary>
        <textarea value={deck} onChange={e => setDeck(e.target.value)} placeholder={'Export from TCG Live deck builder, e.g.\nPokémon: 16\n4 Ralts SVI 84\n...'} rows={6} spellCheck={false} />
      </details>
      {/* Also by the buttons, so the error shows where the user tapped even when Rotom's box is scrolled away. */}
      {failed && <p className="error">{failed}</p>}
      <button className="btn primary block" disabled={!log.trim()} onClick={() => onAnalyze(log, deck, playedOn)}>Review game</button>
      <div className="row gap wrap">
        <button className="btn" disabled={!log.trim()} onClick={() => onSave(log, deck, source, playedOn)}>Save to battle logs</button>
        <select value={source} onChange={e => setSource(e.target.value as Source)} aria-label="Who played this game">
          {(Object.keys(SOURCE_LABEL) as Source[]).map(s => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}
        </select>
        <input type="date" className="text-input date-input" value={pickedDate ?? savedDate(log) ?? localDate()} max={localDate()} onChange={e => setPicked({ log: hashLog(log), date: e.target.value })} aria-label="Date the game was played" title="Date played (the log doesn't record it)" />
        <span style={{ flex: 1 }} />
        <a className="btn ghost" {...linkProps(PATHS.battlelogs)}>Battle logs ({libraryCount})</a>
      </div>
      </div>
      {footer}
    </main>
  );
}

/**
 * The guided review: Summary, Key turns, one page per half-turn, then the full replay. A fixed bar at the bottom moves
 * between them. `initial` picks the first page: the summary, the replay, or a turn (by its half-turn number).
 */
function GameScreen({ a, deck, initial, onSwap, onEditDeck, labelMode, onToggleLabel, labels, onSaveLabel, message, onDismiss, footer, aiCard, shareCard }: {
  a: Analysis; deck: string; initial: Start; onSwap: () => void; onEditDeck: () => void;
  /** The site footer, given this game's note about the card data: shown at the end of the summary. */
  footer: (note: React.ReactNode) => React.ReactNode;
  /** A note about saving (for example a label that couldn't be saved), shown under the top bar. */
  message?: string; onDismiss: () => void;
  labelMode: boolean; onToggleLabel: () => void; labels: Map<number, LabelRecord>;
  onSaveLabel: (r: TurnReview, l: LabelInput) => void;
  /** The AI labeling card, shown on the summary page. */
  aiCard?: React.ReactNode;
  /** Sharing the game into the training pool (signed in only), shown on the summary page. */
  shareCard?: React.ReactNode;
}) {
  const curve = useMemo(() => winCurve(a), [a]);
  const topbar = useRef<HTMLElement>(null);
  // A pinned board sits just below this bar (--topbar-h in index.css).
  useBarHeight(topbar, '--topbar-h');
  const mineLuck = useMemo(() => luck(a, deck), [a, deck]);
  const turns = useMemo(() => halfTurns(a), [a]);
  const keys = useMemo(() => keyTurnList(a, curve), [a, curve]);
  const allLabeled = a.reviews.every(r => labels.has(r.seq));
  const hidden = labelMode && !allLabeled;
  const keySeqs = new Set(hidden ? [] : keys.map(k => k.review.seq));

  const pages: PageRef[] = [
    { id: 'summary', title: 'Summary' }, { id: 'keys', title: 'Key turns' },
    ...turns.map(t => ({ id: `t${t.seq}`, title: `${t.mine ? 'You' : 'Them'} · T${t.turn}`, sub: t.move, key: keySeqs.has(t.seq), mine: t.mine })),
    { id: 'replay', title: 'Replay' },
  ];
  const pageOfSeq = (seq: number) => pages.findIndex(p => p.id === `t${seq}`);
  const [at, setAt] = useState(() => {
    // Labeling opens the first of the user's turns not labeled yet.
    const seq = initial.page === 'label' ? (a.reviews.find(r => !labels.has(r.seq)) ?? a.reviews[0])?.seq : initial.seq;
    return seq !== undefined ? Math.max(0, pageOfSeq(seq)) : 0;
  });
  // The full replay opens on a moment: the start of a turn, or a point picked on the chart.
  const [replayIdx, setReplayIdx] = useState<{ idx?: number; n: number }>({ n: 0 });
  const go = (i: number) => setAt(Math.max(0, Math.min(pages.length - 1, i)));
  useEffect(() => { window.scrollTo(0, 0); }, [at]);

  const page = pages[at];
  const turn = turns.find(t => page.id === `t${t.seq}`);
  const nextKey = keys.find(k => pageOfSeq(k.review.seq) > at);
  /** The next of the user's turns not labeled yet, after this page (wrapping round), excluding this turn. */
  const nextUnlabeled = (() => {
    const todo = a.reviews.filter(r => !labels.has(r.seq) && r.seq !== turn?.seq);
    const r = todo.find(x => pageOfSeq(x.seq) > at) ?? todo[0];
    return r ? () => go(pageOfSeq(r.seq)) : undefined;
  })();
  const result = a.winner ? (a.winner === a.user ? 'Win' : 'Loss') : 'Unfinished';
  const unknownCards = useMemo(() => logHealth(a).unknownCards, [a]);
  let nextLabel = 'Next'; let onNext: (() => void) | undefined = () => go(at + 1);
  if (page.id === 'summary') nextLabel = 'Start review';
  else if (page.id === 'keys' && keys.length && !hidden) { nextLabel = 'First key turn'; onNext = () => go(pageOfSeq(keys[0].review.seq)); }
  else if (turn && labelMode && nextUnlabeled) { nextLabel = 'Next turn to label'; onNext = nextUnlabeled; }
  else if (turn && nextKey && !hidden) { nextLabel = 'Next key turn'; onNext = () => go(pageOfSeq(nextKey.review.seq)); }
  else if (page.id === 'replay') onNext = undefined;

  return (
    <main className="review-screen guided">
      <header className="topbar" ref={topbar}>
        <MenuButton />
        <div className="matchup">
          <div><b>{a.user}</b> <span className="muted">{a.userDeck}</span></div>
          <div className="vs">vs <b>{a.opponent}</b> <span className="muted">{a.oppDeck}</span></div>
        </div>
        <button className={`btn small ${labelMode ? 'on' : 'ghost'}`} title="Label your turns before seeing the engine's view"
          onClick={() => {
            // Turning labeling on from the summary or key turns opens your first unlabeled turn.
            if (!labelMode && !turn && page.id !== 'replay') {
              const first = a.reviews.find(r => !labels.has(r.seq)) ?? a.reviews[0];
              if (first) go(pageOfSeq(first.seq));
            }
            onToggleLabel();
          }}>Label</button>
        <div className={`result ${result.toLowerCase()}`}>{result}</div>
      </header>
      {a.confidence < 0.5 && (
        <RotomSays mood="worried">
          <p>Hmm, is <b>{a.user}</b> you? I guessed from whose draws are named.</p>
          <div className="rotom-actions"><button className="btn small" onClick={onSwap}>No, swap players</button></div>
        </RotomSays>
      )}
      {message && (
        <RotomSays mood="surprised">
          <p>{message}</p>
          <div className="rotom-actions"><button className="btn small" onClick={onDismiss}>OK</button></div>
        </RotomSays>
      )}
      {page.id === 'summary' && (
        <>
          <SummaryPage a={a} curve={curve} mine={mineLuck} hidden={hidden} labeled={labels.size} onOpen={p => go(p.seq ? pageOfSeq(p.seq) : 2)} />
          {aiCard && <section className="page">{aiCard}</section>}
          {shareCard && <section className="page">{shareCard}</section>}
        </>
      )}
      {page.id === 'keys' && <KeyTurnsPage a={a} items={keys} turns={turns} hidden={hidden} labeled={labels.size} onOpen={seq => go(pageOfSeq(seq))} />}
      {turn && (
        <TurnPage key={turn.seq} a={a} t={turn} review={turn.mine ? a.reviews.find(r => r.seq === turn.seq) : undefined}
          labelMode={labelMode} mine={labels.get(turn.seq)} onSaveLabel={onSaveLabel} onNextUnlabeled={nextUnlabeled} />
      )}
      {page.id === 'replay' && (
        <section className="page">
          <RotomSays title={<h1 className="page-title">Replay</h1>}><p>Step through the whole game, move by move, with <PixelIcon name="prev" inline /> <PixelIcon name="next" inline /> or your arrow keys. Tap a red or green marker to jump to a Knock Out.</p></RotomSays>
          <ReviewScreen key={replayIdx.n} a={a} onEditDeck={onEditDeck} labelMode={labelMode} labels={labels} onSaveLabel={onSaveLabel} initialIdx={replayIdx.idx} />
        </section>
      )}
      {/* The footer ends the summary only: scrolling to the end of a turn shouldn't turn up the same notes every time. */}
      {page.id === 'summary' && footer(<>
        Card facts come from the card database; for cards outside it, HP and attack costs are learned from this game.
        {a.parsed.unknownCount > 0 && ` ${a.parsed.unknownCount} log lines weren't understood and are shown in grey in the replay.`}
        {unknownCards.length > 0 && ` Not in the card data: ${unknownCards.map(c => c.name).join(', ')}.`}
      </>)}
      <PagerBar
        pages={pages} at={at} onGo={i => { if (pages[i]?.id === 'replay') setReplayIdx(v => ({ idx: turn ? turn.start : v.idx, n: v.n + 1 })); go(i); }}
        backLabel="Back" onBack={at > 0 ? () => go(at - 1) : undefined} nextLabel={nextLabel}
        onNext={onNext && (() => { if (pages[at + 1]?.id === 'replay' && nextLabel === 'Next') setReplayIdx(v => ({ idx: turn?.start, n: v.n + 1 })); onNext!(); })}
      />
    </main>
  );
}

function ReviewScreen({ a, onEditDeck, labelMode, labels, onSaveLabel, initialIdx }: {
  a: Analysis; onEditDeck: () => void;
  labelMode: boolean; labels: Map<number, LabelRecord>;
  onSaveLabel: (r: TurnReview, l: LabelInput) => void; initialIdx?: number;
}) {
  const N = a.parsed.events.length;
  const [idx, setIdx] = useState(initialIdx ?? -1);
  const [editing, setEditing] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>('moves');
  const [showEngine, setShowEngine] = useState(false);
  const [marked, setMarked] = useState<Record<string, number>>({});
  const snap = a.snaps[idx + 1];
  const ev = idx >= 0 ? a.parsed.events[idx] : undefined;

  const review = useMemo(() => a.reviews.find(r => idx >= r.startEvent && idx <= r.endEvent), [a, idx]);
  const knockOuts = useMemo(() => a.parsed.events.filter(e => e.kind === 'ko'), [a]);
  const go = useCallback((i: number) => { setIdx(Math.max(-1, Math.min(N - 1, i))); setShowEngine(false); }, [N]);
  const userTurns = a.reviews;

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (['TEXTAREA', 'INPUT', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) return;
      if (e.key === 'ArrowRight') go(idx + 1);
      if (e.key === 'ArrowLeft') go(idx - 1);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [idx, go]);

  useEffect(() => {
    // Keep the current move visible inside the list without scrolling the page.
    const list = document.querySelector<HTMLElement>('.moves');
    const el = list?.querySelector<HTMLElement>('.move.current');
    if (list && el) {
      const top = el.offsetTop - list.offsetTop;
      if (top < list.scrollTop + 30 || top > list.scrollTop + list.clientHeight - 40) list.scrollTop = top - list.clientHeight / 2;
    }
  }, [idx]);

  // Blind labeling: nothing the engine thinks about a turn shows until the user has labeled it.
  const blind = (seq: number) => labelMode && !labels.has(seq);
  const mine = review ? labels.get(review.seq) : undefined;
  const labeling = labelMode && !!review && (!mine || editing === review.seq);
  const allLabeled = a.reviews.every(r => labels.has(r.seq));
  const nextUnlabeled = () => {
    const after = a.reviews.filter(r => !labels.has(r.seq) && r.seq !== review?.seq);
    const next = after.find(r => r.seq > (review?.seq ?? -1)) ?? after[0];
    return next ? () => go(next.startEvent) : undefined;
  };
  const engineOn = showEngine && !labeling;
  // When showing the engine line, show the board at the start of that turn with the engine's targets marked.
  const engineAt = engineOn && review && a.snaps[review.startEvent + 2] ? review.startEvent + 2 : idx + 1;
  const engineSnap = a.snaps[engineAt];
  const activeNames = ev ? [ev.card, ev.target].filter(Boolean) as string[] : [];

  return (
    <>
      <div className="turn-strip" role="tablist" aria-label="Your turns">
        {userTurns.map(r => (
          <button key={r.seq} className={`turn-pill ${review?.seq === r.seq ? 'on' : ''}`} onClick={() => go(r.startEvent)}>
            T{r.turn} {labelMode
              ? (labels.has(r.seq) ? <HumanBadge label={labels.get(r.seq)!.label} small /> : <span className="badge todo small" title="Not labeled yet">·</span>)
              : <LabelBadge label={r.label} small />}
          </button>
        ))}
      </div>

      <Mat snap={engineSnap} user={a.user} opponent={a.opponent} k={a.k} activeNames={engineOn ? [] : activeNames} engine={engineOn && review ? review.highlight : null} />

      {engineSnap.sides[a.user] && <HandView side={engineSnap.sides[a.user]} inferred={a.hidden[engineAt] ?? []} a={a} />}

      <div className="controls">
        <button className="icon-btn" onClick={() => go(-1)} aria-label="Start"><PixelIcon name="first" /></button>
        <button className="icon-btn" onClick={() => go(idx - 1)} aria-label="Previous"><PixelIcon name="prev" /></button>
        <div className="event-text" aria-live="polite">
          {engineOn ? <span className="engine-note">Engine's line from the start of turn {review?.turn}</span> : ev ? ev.raw : 'Start of game'}
        </div>
        <button className="icon-btn" onClick={() => go(idx + 1)} aria-label="Next"><PixelIcon name="next" /></button>
        <button className="icon-btn" onClick={() => go(N - 1)} aria-label="End"><PixelIcon name="last" /></button>
      </div>
      <div className="scrub-wrap">
        <div className="ko-marks" aria-label="Knock Outs">
          {knockOuts.map(e => {
            const mine = e.owner === a.user;
            const p = (e.idx + 1) / Math.max(1, N);
            return (
              <button
                key={e.idx} className={`ko-mark ${mine ? 'mine' : 'theirs'} ${e.idx === idx ? 'on' : ''}`}
                style={{ left: `calc(8px + (100% - 16px) * ${p})` }} onClick={() => go(e.idx)}
                title={`${mine ? 'Your' : `${e.owner}'s`} ${e.card} was Knocked Out`}
                aria-label={`Jump to: ${mine ? 'your' : `${e.owner}'s`} ${e.card} Knocked Out`}
              />
            );
          })}
        </div>
        <input className="scrub" type="range" min={-1} max={N - 1} value={idx} onChange={e => go(+e.target.value)} aria-label="Scrub through the game" />
      </div>

      {review && labeling && (
        <LabelCard
          key={`${review.seq}-${editing}`} turn={review.turn}
          initial={editing === review.seq && mine ? { label: mine.label, confidence: mine.confidence, betterLine: mine.betterLine } : undefined}
          onSave={l => { onSaveLabel(review, l); setEditing(null); }}
          onCancel={editing === review.seq ? () => setEditing(null) : undefined}
          onJumpEnd={() => go(review.endEvent)} onNextUnlabeled={nextUnlabeled()} atTurnEnd={idx >= review.endEvent}
        />
      )}
      {review && labelMode && mine && !labeling && <CompareCard mine={mine} r={review} onEdit={() => setEditing(review.seq)} onNextUnlabeled={nextUnlabeled()} />}
      {review && !labeling && <ReviewCard r={review} showEngine={showEngine} onToggle={() => setShowEngine(s => !s)} onJumpEnd={() => go(review.endEvent)} />}
      {!review && labelMode && (
        <p className="callout">Label mode: step into one of your turns (or tap a turn above), play it through, then rate it.{allLabeled ? ' Every turn is labeled.' : ''}</p>
      )}

      <nav className="tabs">
        {(['moves', 'opponent', 'prizes'] as Tab[]).map(t => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'moves' ? 'Moves' : t === 'opponent' ? 'Opponent cards' : 'Prizes'}
          </button>
        ))}
      </nav>
      {tab === 'moves' && <MoveList a={a} idx={idx} onJump={go} showLabel={seq => !blind(seq)} />}
      {tab === 'opponent' && <RevealedCards side={snap.sides[a.opponent]} a={a} title={`${a.opponent} has shown`} />}
      {tab === 'prizes' && <PrizePanel a={a} side={snap.sides[a.user]} stadium={snap.stadium} marked={marked} setMarked={setMarked} atSearch={a.searches.includes(idx)} onNeedDeck={onEditDeck} />}
    </>
  );
}

function gameRecord(a: Analysis, log: string, deck: string, swap: boolean, source: Source, playedOn?: string): GameRecord {
  return {
    id: hashLog(log), log, deck, swap, source, addedAt: new Date().toISOString(),
    user: a.user, opponent: a.opponent, userDeck: archetypeKey(a.userDeck), oppDeck: archetypeKey(a.oppDeck),
    winner: a.winner, turns: a.reviews.length, playedOn,
    wentFirst: a.firstPlayer ? a.firstPlayer === a.user : undefined,
  };
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: name.endsWith('.txt') ? 'text/plain' : 'application/json' }));
  const el = document.createElement('a');
  el.href = url; el.download = name; el.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function App() {
  const [log, setLog] = useState(() => store.getItem(LS.log) ?? '');
  const [deck, setDeck] = useState(() => store.getItem(LS.deck) ?? '');
  const [swap, setSwap] = useState(false);
  // The page comes from the address bar (see router.ts).
  const route = useRoute();
  const routePath = pathOf(route);
  const [openDeck, setOpenDeck] = useState(false);
  // This browser's library. Signed in, the account's library (below) is shown instead, and this one is left as it is.
  const [local, setLocal] = useState(() => ({ games: loadGames(store), labels: loadLabels(store) }));
  // The box keeps what was typed; everything else uses the trimmed name.
  const [labelerInput, setLabeler] = useState(() => store.getItem(KEYS.labeler) || 'me');
  const labeler = labelerInput.trim() || 'me';
  const [labelMode, setLabelMode] = useState(false);
  const [startPage, setStartPage] = useState<Start>({ page: 'summary' });
  // A message belongs to the page it was left on ('*': whichever page is showing, for news from the account): moving to
  // another page clears it, so a note such as "Saved: …" doesn't follow the player around.
  const [note, setNote] = useState<{ text: string; path: string }>();
  const message = note && (note.path === '*' || note.path === routePath) ? note.text : undefined;
  /** Shows a message on `path` (the current page unless given), or clears it. */
  const setMessage = (text?: string, path = routePath) => setNote(text ? { text, path } : undefined);
  // On a new page: other pages' messages go (adjusted while rendering, as React suggests for state that follows a prop),
  // and the page starts at its top. The menu closes itself (SiteMenu).
  const [shownPath, setShownPath] = useState(routePath);
  if (shownPath !== routePath) {
    setShownPath(routePath);
    if (note && note.path !== routePath) setNote(undefined);
  }
  useEffect(() => { if (typeof window !== 'undefined') window.scrollTo(0, scrollForPage()); }, [routePath]);
  const [pasteError, setPasteError] = useState<{ text: string; log: string }>();
  /** The date picked on the paste screen for the game being reviewed, used if labeling saves it to the library. */
  const [pendingDate, setPendingDate] = useState<string>();
  // Accounts: the signed-in session, and whether the account's library has loaded. Signed in, the library is the
  // account's; signed out, it's this browser's.
  const [session, setSession] = useState<Session | null>(null);
  const userId = session?.user.id;
  /** The account's library once loaded, for the account it belongs to. */
  const [remote, setRemote] = useState<{ uid: string; games: GameRecord[]; labels: LabelRecord[] } | { uid: string; error: string } | null>(null);
  const loaded = userId && remote?.uid === userId ? remote : null;
  const account: 'none' | 'loading' | 'ready' | 'error' = !userId ? 'none' : !loaded ? 'loading' : 'error' in loaded ? 'error' : 'ready';
  const lib = loaded && !('error' in loaded) ? loaded : userId ? NO_GAMES : local;
  const { games, labels } = lib;
  // Saves to the account: the difference between what its database holds and what the page shows (see sync.ts).
  const [unsaved, setUnsaved] = useState(false);
  const [saver] = useState(() => createSaver(
    (uid, ch) => (cloud ? saveChanges(cloud, uid, ch) : Promise.resolve('Accounts are not set up.')),
    { unsaved: setUnsaved, error: text => setNote({ text, path: '*' }) },
  ));
  const result = useMemo(() => (log ? analyzeOnce(log, deck, swap) : null), [log, deck, swap]);
  const gameId = useMemo(() => (log ? hashLog(log) : ''), [log]);

  // /reviewer/<id> names a game: one in the battle logs, the last log reviewed from the home page, or the sample game.
  // Opening that address (a link, a reload, Back or Forward) loads the game when it isn't the one already loaded.
  // A game's id is the hash of its log, the same as gameId, so loading it settles the address. Games are matched by that
  // hash, not by their stored id: an imported record's id may differ, and loading it would never settle.
  const findGame = (id: string): { log: string; deck: string; swap: boolean } | undefined => {
    const saved = games.find(g => g.id === id && hashLog(g.log) === id) ?? games.find(g => hashLog(g.log) === id);
    if (saved) return saved;
    const pasted = store.getItem(LS.log);
    if (pasted && hashLog(pasted) === id) return { log: pasted, deck: store.getItem(LS.deck) ?? '', swap: false };
    const recent = reviewedLogs().find(x => hashLog(x.log) === id);
    if (recent) return { ...recent, swap: false };
    if (id === DEMO_ID) return { log: DEMO_LOG, deck: DEMO_DECKLIST, swap: false };
    return undefined;
  };
  const wanted = route.name === 'game' ? route.id : undefined;
  const toLoad = wanted && wanted !== gameId ? findGame(wanted) : undefined;
  if (toLoad && hashLog(toLoad.log) === wanted) {
    // Adjusting state while rendering (React re-renders straight away with it), so the old game never shows at the new address.
    setLog(toLoad.log); setDeck(toLoad.deck); setSwap(toLoad.swap); setLabelMode(false); setStartPage({ page: 'summary' });
  }
  // Signed in (say, by a link opened in another tab), or with no accounts set up, the sign-in page gives way to the home page.
  useEffect(() => { if (route.name === 'signin' && (!cloud || userId)) navigate(PATHS.home, { replace: true }); }, [route.name, userId]);
  useEffect(() => {
    const names: Record<string, string> = { battlelogs: 'Battle logs', stats: 'Stats', reviewer: 'Reviewer', game: 'Review', about: 'About', signin: 'Sign in', notfound: 'Not found' };
    if (typeof document !== 'undefined') document.title = names[route.name] ? `${names[route.name]} · Battle Review` : 'Battle Review';
  }, [route.name]);

  useEffect(() => { try { store.setItem(KEYS.labeler, labeler); } catch { /* storage blocked */ } }, [labeler]);
  useEffect(() => {
    if (!cloud) return;
    cloud.auth.getSession().then(({ data }) => setSession(data.session));
    // Only state is set here: calling the client from inside this callback can deadlock it.
    const { data } = cloud.auth.onAuthStateChange((event, s) => {
      setSession(s);
      // Signed out (here or by another tab): forget the account's library, so signing back in loads it afresh.
      if (event === 'SIGNED_OUT') { setRemote(null); saver.reset(); }
    });
    return () => data.subscription.unsubscribe();
  }, [saver]);
  // Signing in loads the account's library.
  useEffect(() => {
    if (!cloud || !userId) return;
    let live = true;
    loadAccount(cloud).then(r => {
      if (!live) return;
      if ('error' in r) { setNote({ text: r.error, path: '*' }); setRemote({ uid: userId, error: r.error }); return; }
      saver.loaded({ uid: userId, ...r });
      setRemote({ uid: userId, ...r });
    });
    return () => { live = false; };
  }, [userId, saver]);
  // Games saved in this browser before signing in, which the account doesn't have yet.
  const browserOnly = useMemo(
    () => (account === 'ready' ? local.games.filter(g => !games.some(x => x.id === g.id)) : []),
    [account, games, local.games],
  );
  // Drop cached analyses of games that were deleted or replaced.
  useEffect(() => forgetSaved(games.map(g => g.id)), [games]);

  /** Every library change goes through here: update state, and save it to the account or to browser storage. */
  /** Saves the library; returns why it couldn't, if it couldn't (that is also shown as the page's message). */
  const commit = (g: GameRecord[], l: LabelRecord[]): string | undefined => {
    if (cloud && userId) {
      // Until the account's library has loaded, a change would be worked out against the wrong library.
      if (account !== 'ready') {
        const err = account === 'error' ? "Your games didn't load, so changes can't be saved. Sign out and in again." : 'Your games are still loading. Try again in a moment.';
        setMessage(err);
        return err;
      }
      const next = { uid: userId, games: g, labels: l };
      setRemote(next);
      saver.set(next);
      return;
    }
    setLocal({ games: g, labels: l });
    const err = saveAll(store, g, l);
    if (err) setMessage(err);
    return err ?? undefined;
  };
  /** Copies the games (and labels) saved in this browser into the account. The browser keeps its copies. */
  const addBrowserGames = () => {
    const ids = new Set(browserOnly.map(x => x.id));
    // Old or imported records can lack fields the database needs: fill them in, or leave out what can't be saved.
    const fit = fitForAccount(browserOnly, local.labels.filter(x => ids.has(x.gameId)));
    let g = games; let l = labels;
    for (const x of fit.games) g = upsertGame(g, x);
    for (const x of fit.labels) l = upsertLabel(l, x);
    commit(g, l);
    const n = fit.games.length;
    const left = fit.dropped.games + fit.dropped.labels;
    setMessage(`Adding ${n} game${n === 1 ? '' : 's'} from this browser to your account.${left ? ` ${left} incomplete record${left === 1 ? ' was' : 's were'} left out.` : ''}`);
  };
  const signOut = async () => {
    await saver.idle();
    if (saver.unsaved && !confirm("Some changes aren't saved to your account yet. Sign out anyway and lose them?")) return;
    // This device only: signing out here shouldn't sign the player out of their other devices.
    await cloud?.auth.signOut({ scope: 'local' });
    setRemote(null); saver.reset();
    setMessage(undefined);
  };
  const accountBar = cloud ? (
    <AccountBar email={session?.user.email} loading={account === 'loading'} unsaved={unsaved} onRetry={() => { saver.retry(); }} onSignIn={() => navigate(PATHS.signin)} onSignOut={signOut} />
  ) : undefined;
  /** Re-save a library game after it's reviewed differently (Swap, or an edited deck list). */
  const resync = (l: string, d: string, sw: boolean, playedOn?: string) => {
    const g = games.find(x => x.id === hashLog(l));
    if (!g) return;
    const a = analyzeOnce(l, d, sw);
    if (!('error' in a)) commit(upsertGame(games, gameRecord(a, l, d, sw, g.source, chooseDate(playedOn, g.playedOn))), labels);
  };

  // The training pool: the player's shared games, and the current game's key there (to find its share).
  const [pool, setPool] = useState<{ uid: string; shares: Map<string, PoolShare> }>();
  const shares = pool && pool.uid === userId ? pool.shares : undefined;
  const byKey = (r: PoolShare[]) => new Map(r.map(x => [x.logKey, x]));
  /** Reads the shared games again, after a share or a withdrawal. Returns an error message, or null. */
  const refreshPool = async (): Promise<string | null> => {
    if (!cloud || !userId) return null;
    const r = await loadPoolShares(cloud);
    if ('error' in r) return r.error;
    setPool({ uid: userId, shares: byKey(r) });
    return null;
  };
  // Signing in loads the shared games (a failure is only a note: the rest of the site works without them).
  useEffect(() => {
    if (!cloud || !userId) return;
    let live = true;
    loadPoolShares(cloud).then(r => {
      if (!live) return;
      if ('error' in r) setNote({ text: r.error, path: '*' }); else setPool({ uid: userId, shares: byKey(r) });
    });
    return () => { live = false; };
  }, [userId]);
  const [currentKey, setCurrentKey] = useState<{ log: string; key?: string }>();
  useEffect(() => {
    if (!userId || !result || 'error' in result) return;
    let live = true;
    shareKey(result, log).then(key => { if (live) setCurrentKey({ log, key }); }, () => {});
    return () => { live = false; };
  }, [userId, result, log]);
  /** Shares a game with the ticked AI models' labels; returns why it failed, or null. */
  const shareGame = async (a: Analysis, g: { id: string; log: string; deck: string }, models: string[]): Promise<string | null> => {
    if (!cloud || !userId) return 'Sign in to share a game.';
    const s = prepareShare(a, g, labels.filter(l => l.gameId === g.id), labeler, models);
    if ('error' in s) return s.error;
    const r = await sharePoolGame(cloud, s);
    if ('error' in r) return r.error;
    return refreshPool();
  };
  const withdrawGame = async (id: string): Promise<string | null> => {
    if (!cloud) return 'Accounts are not set up.';
    return (await withdrawPoolGame(cloud, id)) ?? refreshPool();
  };

  const labelsBySeq = useMemo(
    () => new Map(labels.filter(l => l.gameId === gameId && l.labeler === labeler).map(l => [l.seq, l])),
    [labels, gameId, labeler],
  );

  const openGame = (id: string, label: boolean, seq?: number) => {
    const g = games.find(x => x.id === id);
    if (!g) return;
    // A turn opened from Stats opens that turn's page; labeling opens the first unlabeled turn; reviewing starts at the summary.
    setLog(g.log); setDeck(g.deck); setSwap(g.swap); setLabelMode(label); setStartPage(seq !== undefined ? { page: 'turn', seq } : label ? { page: 'label' } : { page: 'summary' });
    navigate(gamePath(hashLog(g.log)));
  };

  const saveLabel = (r: TurnReview, input: LabelInput) => {
    if (!result || 'error' in result) return;
    // Labeling a game that isn't in the library yet saves it, as a game the user played.
    const g = games.some(x => x.id === gameId) ? games : upsertGame(games, gameRecord(result, log, deck, swap, 'manual', chooseDate(pendingDate)));
    const rec: LabelRecord = {
      gameId, seq: r.seq, turn: r.turn, labeler, ...input, at: new Date().toISOString(),
      engine: { label: r.label, gap: r.gap, version: ENGINE_VERSION },
    };
    commit(g, upsertLabel(labels, rec));
  };

  /** Saves an AI model's labels for this game under their own labeler name, in one save (the game too, if it's new). Returns why it couldn't. */
  const importLabels = (items: ImportedLabel[], name: string): string | undefined => {
    if (!result || 'error' in result) return 'This game failed to load, so its labels can\'t be saved.';
    const g = games.some(x => x.id === gameId) ? games : upsertGame(games, gameRecord(result, log, deck, swap, 'manual', chooseDate(pendingDate)));
    const at = new Date().toISOString();
    let l = labels;
    for (const { review: r, input } of items) {
      l = upsertLabel(l, { gameId, seq: r.seq, turn: r.turn, labeler: name, ...input, at, engine: { label: r.label, gap: r.gap, version: ENGINE_VERSION } });
    }
    return commit(g, l);
  };

  const footer = (text?: React.ReactNode) => <SiteFooter note={text} signedIn={!!userId} />;
  const mb = (storageBytes(games, labels) / 1024 / 1024).toFixed(2);

  /** The screen for the page in the address bar. */
  const screen = (): React.ReactNode => {
    switch (route.name) {
      case 'signin':
        if (!cloud || userId) break; // on its way to the home page
        {
          const c = cloud;
          return <SignIn onSend={email => sendSignInLink(c, email)} onGoogle={() => signInWithGoogle(c)} methods={signInMethods} onBack={() => navigate(PATHS.home)} footer={footer()} />;
        }
      case 'stats':
        return <Stats games={games} labels={labels} labeler={labeler} onDownload={download} onBack={() => navigate(PATHS.battlelogs)} onOpenTurn={(id, seq) => openGame(id, true, seq)} footer={footer()} />;
      case 'battlelogs':
        return (
          <Library
            games={games} labels={labels} labeler={labelerInput} onLabeler={n => setLabeler(n.slice(0, IMPORT_LIMITS.labelerChars))}
            message={message} bytes={storageBytes(games, labels)}
            accountBar={accountBar} signedIn={!!userId} browserOnly={browserOnly.length} onAddBrowser={addBrowserGames}
            pool={cloud && userId ? { shares, onShare: (g, a, m) => shareGame(a, g, m), onWithdraw: withdrawGame } : undefined}
            onOpen={(id, label) => openGame(id, label)}
            onDelete={id => { const r = removeGame(games, labels, id); commit(r.games, r.labels); }}
            onPlayedOn={(id, date) => commit(setPlayedOn(games, id, date), labels)}
            onExport={() => download(`battle-review-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(exportBundle(games, labels), null, 1))}
            onImport={async f => {
              try {
                const data: unknown = JSON.parse(await f.text());
                // Your labels are the reference the weight fit trusts, so another player's file can't add to them
                // just because they kept the default labeler name too.
                const own = newLabelsUnder(games, labels, data, labeler);
                const theirs = own > 0 && !confirm(`This file has ${own} label${own === 1 ? '' : 's'} under your labeler name “${labeler}”.\n\nOK: they're mine (a backup of my own labels).\nCancel: they're another player's. Keep them under a separate name.`);
                const r = importBundle(games, labels, data, { mine: labeler, theirs });
                if ('error' in r) { setMessage(r.error); return; }
                // Into an account, records the database can't take are filled in or left out.
                const fit = userId ? fitForAccount(r.games, r.labels) : { games: r.games, labels: r.labels, dropped: { games: 0, labels: 0 } };
                commit(fit.games, fit.labels);
                const left = fit.dropped.games + fit.dropped.labels;
                const bad = left + r.skipped;
                setMessage(`Imported ${r.added.games} games and ${r.added.labels} labels.${r.renamedTo ? ` Their labels are under “${r.renamedTo}”.` : ''}${bad ? ` ${bad} record${bad === 1 ? ' was' : 's were'} left out (incomplete, too big, or a game whose log doesn't match its id).` : ''}`);
              } catch {
                setMessage("Couldn't read that file.");
              }
            }}
            onStats={() => navigate(PATHS.stats)}
            footer={footer(userId ? 'Saved to your account. Only you can see these games and labels.' : `Stored in this browser only (${mb} MB). Export to move labels between browsers or share them.`)}
          />
        );
      case 'about':
        return <AboutPage sampleHref={gamePath(DEMO_ID)} footer={footer()} />;
      case 'reviewer': {
        // The last log reviewed from the home page, while it isn't saved (and isn't the sample game). Hidden until the
        // account's games load, since it may be one of them.
        const last = store.getItem(LS.log);
        const lastId = last ? hashLog(last) : '';
        const lastA = last && lastId !== DEMO_ID && account !== 'loading' && !games.some(g => g.id === lastId) ? analyzeOnce(last, store.getItem(LS.deck) ?? '', false) : undefined;
        const pasted = lastA && !('error' in lastA) ? { id: lastId, a: lastA } : undefined;
        return <ReviewerIndex games={games} pasted={pasted} sampleId={DEMO_ID} loading={account === 'loading'} footer={footer()} />;
      }
      case 'game':
        if (wanted === gameId && result && !('error' in result)) {
          return (
            <GameScreen
              key={`${gameId}-${swap}-${deck.length}-${startPage.page}-${startPage.seq ?? ''}`} a={result} deck={deck}
              initial={startPage}
              onSwap={() => { setSwap(!swap); resync(log, deck, !swap); }}
              onEditDeck={() => { setOpenDeck(true); navigate(PATHS.home); }}
              labelMode={labelMode} onToggleLabel={() => setLabelMode(m => !m)} labels={labelsBySeq} onSaveLabel={saveLabel}
              message={message} onDismiss={() => setMessage(undefined)} footer={footer}
              aiCard={
                <AiLabels a={result} gameId={gameId} onImport={importLabels} onDownload={download}
                  existing={name => new Set(labels.filter(x => x.gameId === gameId && x.labeler === name).map(x => x.seq))} />
              }
              shareCard={cloud && userId && gameId !== DEMO_ID ? (
                <ShareCard key={gameId} person={labeler} labels={labels.filter(l => l.gameId === gameId)}
                  share={shares && currentKey?.log === log && currentKey.key ? shares.get(currentKey.key) ?? null : undefined}
                  onShare={m => shareGame(result, { id: gameId, log, deck }, m)} onWithdraw={withdrawGame} />
              ) : undefined}
            />
          );
        }
        return <GameMissing loading={account === 'loading'} error={wanted === gameId && result && 'error' in result ? result.error : undefined} footer={footer()} />;
      case 'notfound':
        return <NotFound path={route.path} footer={footer()} />;
      default:
    }
    return (
      <PasteScreen
        initialLog={log} initialDeck={deck} openDeck={openDeck} libraryCount={games.length} account={accountBar} notice={message}
        savedDate={l => { const id = hashLog(l); return games.find(g => g.id === id)?.playedOn; }}
        error={pasteError}
        onAnalyze={(l, d, playedOn) => {
          const sw = games.find(g => g.id === hashLog(l))?.swap ?? false;
          const a = analyzeOnce(l, d, sw);
          // A log that can't be read stays on the home page, with the reason.
          if ('error' in a) { setPasteError({ text: a.error, log: l }); return; }
          setPendingDate(playedOn);
          setLog(l); setDeck(d); setSwap(sw); setStartPage({ page: 'summary' }); setPasteError(undefined);
          resync(l, d, sw, playedOn); // a date picked for a saved game is kept
          // Signed in, every game reviewed is saved to the account's battle logs.
          if (userId && account === 'ready' && !games.some(g => g.id === hashLog(l))) commit(upsertGame(games, gameRecord(a, l, d, sw, 'manual', chooseDate(playedOn))), labels);
          try { localStorage.setItem(LS.log, l); localStorage.setItem(LS.deck, d); } catch { /* storage full or blocked */ }
          rememberReviewed(l, d);
          navigate(gamePath(hashLog(l)));
        }}
        onSave={(l, d, source, playedOn) => {
          const existing = games.find(g => g.id === hashLog(l));
          const a = analyzeOnce(l, d, existing?.swap ?? false);
          if ('error' in a) { setPasteError({ text: a.error, log: l }); return; }
          setPasteError(undefined);
          // Re-saving a game keeps its stored date unless the user picked another one.
          commit(upsertGame(games, gameRecord(a, l, d, existing?.swap ?? false, source, chooseDate(playedOn, existing?.playedOn))), labels);
          setMessage(existing ? 'That game was already in your battle logs; updated its details.' : `Saved: ${a.userDeck} vs ${a.oppDeck}.`, PATHS.battlelogs);
          navigate(PATHS.battlelogs);
        }}
        footer={footer()}
      />
    );
  };
  // One status region for the whole app, mounted before any screen and never replaced, so a message set as the screen
  // changes (such as "Saved: …" on opening the battle logs) is still read out. Paste errors have their own, on that screen.
  return (
    <SiteMenu current={sectionOf(route)} page={routePath}>
      <Announce text={message} />
      {screen()}
    </SiteMenu>
  );
}
