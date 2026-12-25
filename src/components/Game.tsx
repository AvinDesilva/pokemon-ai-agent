// A game's guided review (summary, key turns, a page per half-turn, the full replay) and the replay itself. Used for
// the player's own games, and for gold games on the calibration and admin pages, where labeling is the point.
import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { gameAccuracy, type Analysis } from '../engine/analyze';
import type { TurnReview } from '../engine/policy';
import { Mat } from './Mat';
import { ReviewCard, MoveList, RevealedCards, PrizesTab, LabelBadge, HumanBadge, LabelCard, CompareCard, HandView, type LabelInput, type LabelOpts } from './Panels';
import { RotomSays } from './Rotom';
import { useBarHeight } from '../useBarHeight';
import { callDistance, type CallRecord } from '../engine/agreement';
import { MenuButton } from './SiteNav';
import { PixelIcon } from './PixelIcon';
import { GameResults } from './GameResults';
import { SummaryPage, KeyTurnsPage, TurnPage, PagerBar, type PageRef } from './Summary';
import { winCurve, luck, halfTurns, keyTurnList } from '../engine/summary';
import { logHealth } from '../engine/health';
import type { LabelRecord } from '../library';
import { useOrderCheck } from '../useOrderCheck';
import type { OrderJob } from '../orderWorker';

type Tab = 'moves' | 'opponent' | 'prizes';
/** Where a game opens: its summary, its full replay, or one turn's page (by half-turn number). */
export interface Start { page: 'summary' | 'turn' | 'label'; seq?: number }

/**
 * The guided review: Summary, Key turns, one page per half-turn, then the full replay. A fixed bar at the bottom moves
 * between them. `initial` picks the first page: the summary, the replay, or a turn (by its half-turn number).
 */
export function GameScreen({ a: base, orderJob, deck, initial, onSwap, onEditDeck, labelMode, canReveal, labels, record, gameXp, skillXp, peeked: peekedProp, onPeek, onSaveLabel: saveLabel, message, onDismiss, footer, aiCard, shareCard, labelOpts, topNote }: {
  a: Analysis; deck: string; initial: Start;
  /** The game's log, deck list and swap, for the background order check (useOrderCheck; off until ORDER.ship). */
  orderJob?: OrderJob;
  /** Swapping who's who and editing the deck list, on the player's own games. */
  onSwap?: () => void; onEditDeck?: () => void;
  /** The site footer, given this game's note about the card data: shown at the end of the summary. */
  footer: (note: React.ReactNode) => React.ReactNode;
  /** A note about saving (for example a label that couldn't be saved), shown under the top bar. */
  message?: string; onDismiss: () => void;
  /**
   * Whether Rotom asks for the user's rating of a turn before saying what it found (blind labeling). With canReveal, the
   * user can skip the asking for the whole game or turn by turn, and still rate those turns after seeing what it found
   * (LabelInput.shown); without it (a gold game) every turn is asked.
   */
  labelMode: boolean; canReveal?: boolean; labels: Map<number, LabelRecord>;
  /** The user's track record of calls against the engine, across their games (agreement.ts callRecord). */
  record?: CallRecord;
  /** The EXP this game's calls earned (agreement.ts gameCallXp), for the results on the last page. */
  gameXp?: number;
  /** The user's EXP from the skill chart's other axes (profile.ts playerExp), for the level shown after a call. */
  skillXp?: number;
  /**
   * Turns the user was shown without rating them first ("Just tell me what you found", "Just show me everything"). Kept by
   * the caller where they should outlast this screen; without it they're kept here.
   */
  peeked?: Set<number>; onPeek?: (seqs: number[]) => void;
  onSaveLabel: (r: TurnReview, l: LabelInput) => void;
  labelOpts?: LabelOpts;
  /** A note under the top bar on the summary page, above any message (what labeling this game is for). */
  topNote?: React.ReactNode;
  /** The AI labeling card, shown on the summary page. */
  aiCard?: React.ReactNode;
  /** Sharing the game into the training pool (signed in only), shown on the summary page. */
  shareCard?: React.ReactNode;
}) {
  // Order checks, draw-Supporter checks and the uncertain-board re-ratings fill in from the background worker as each
  // turn finishes.
  const order = useOrderCheck(orderJob ?? null);
  // The draw-Supporter check and the uncertain-board re-rating can change a turn's label too, so the game's accuracy is
  // worked out again.
  const a = useMemo(() => {
    if (!order?.results.size) return base;
    const reviews = base.reviews.map(r => ({ ...r, ...order.results.get(r.seq) }));
    return { ...base, reviews, accuracy: gameAccuracy(reviews) };
  }, [base, order]);
  const curve = useMemo(() => winCurve(a), [a]);
  const topbar = useRef<HTMLElement>(null);
  // A pinned board sits just below this bar (--topbar-h in index.css).
  useBarHeight(topbar, '--topbar-h');
  const mineLuck = useMemo(() => luck(a, deck), [a, deck]);
  const turns = useMemo(() => halfTurns(a), [a]);
  const keys = useMemo(() => keyTurnList(a, curve), [a, curve]);
  const [ownPeeked, setOwnPeeked] = useState<Set<number>>(() => new Set());
  const peeked = peekedProp ?? ownPeeked;
  const peek = (seqs: number[]) => (onPeek ? onPeek(seqs) : setOwnPeeked(p => new Set([...p, ...seqs])));
  // A turn first rated after the engine's view of it was shown is feedback, and stays so however it's changed later. One
  // rated blind stays blind (Talk.tsx and the replay keep its first call when it's changed).
  const onSaveLabel = (r: TurnReview, l: LabelInput) => {
    const had = labels.get(r.seq);
    saveLabel(r, (had ? had.engine.shown : peeked.has(r.seq)) ? { ...l, shown: true } : l);
  };
  const asking = (seq: number) => labelMode && !labels.has(seq) && !peeked.has(seq);
  // What the engine thinks of the game stays hidden while any turn is still waiting for the user's rating.
  const hidden = a.reviews.some(r => asking(r.seq));
  // The user's calls on this game against the engine's labels now (Unsure and unrated turns aren't calls).
  const calls = useMemo(() => {
    // Against the engine's label when each call was made, as the track record does (a later engine version doesn't change it).
    const ds = a.reviews.flatMap(r => { const l = labels.get(r.seq); const d = l ? callDistance(l) : null; return d === null ? [] : [d]; });
    return { agreed: ds.filter(d => d === 0).length, total: ds.length };
  }, [a, labels]);
  // The last page opens with how the user did once every turn is rated or skipped: their own games only (the ones with a
  // track record), and not when they rated none of it before seeing the engine's view.
  const results = !!record && !hidden && a.reviews.some(r => { const l = labels.get(r.seq); return !!l && !l.engine.shown; });
  const keySeqs = new Set(hidden ? [] : keys.map(k => k.review.seq));

  const pages: PageRef[] = [
    { id: 'summary', title: 'Summary' }, { id: 'keys', title: 'Key turns' },
    ...turns.map(t => ({ id: `t${t.seq}`, title: `${t.mine ? 'You' : 'Them'} · T${t.turn}`, sub: t.move, key: keySeqs.has(t.seq), mine: t.mine })),
    { id: 'replay', title: results ? 'Results & replay' : 'Replay' },
  ];
  const pageOfSeq = (seq: number) => pages.findIndex(p => p.id === `t${seq}`);
  const [at, setAt] = useState(() => {
    // Labeling opens the first of the user's turns not labeled yet.
    const seq = initial.page === 'label' ? (a.reviews.find(r => asking(r.seq)) ?? a.reviews.find(r => !labels.has(r.seq)) ?? a.reviews[0])?.seq : initial.seq;
    return seq !== undefined ? Math.max(0, pageOfSeq(seq)) : 0;
  });
  // The full replay opens on a moment: the start of a turn, or a point picked on the chart.
  const [replayIdx, setReplayIdx] = useState<{ idx?: number; n: number }>({ n: 0 });
  const go = (i: number) => setAt(Math.max(0, Math.min(pages.length - 1, i)));
  useEffect(() => { window.scrollTo(0, 0); }, [at]);

  const page = pages[at];
  const turn = turns.find(t => page.id === `t${t.seq}`);
  /** Opens the last page with its replay at the start of the turn on screen, if there is one. */
  const openReplay = (i: number) => { setReplayIdx(v => ({ idx: turn ? turn.start : v.idx, n: v.n + 1 })); go(i); };
  const nextKey = keys.find(k => pageOfSeq(k.review.seq) > at);
  /** The next of the user's turns not labeled yet, after this page (wrapping round), excluding this turn. */
  const nextUnlabeled = (() => {
    const todo = a.reviews.filter(r => asking(r.seq) && r.seq !== turn?.seq);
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
        <div className={`result ${result.toLowerCase()}`}>{result}</div>
      </header>
      {page.id === 'summary' && topNote}
      {order && !order.finished && (
        <p className="callout small order-progress" role="status">Checking card order: turn {order.done} of {order.total || '…'}</p>
      )}
      {onSwap && a.confidence < 0.5 && (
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
          <SummaryPage a={a} curve={curve} mine={mineLuck} hidden={hidden} labeled={labels.size} onOpen={p => go(p.seq ? pageOfSeq(p.seq) : 2)}
            onStart={() => { const r = a.reviews.find(x => asking(x.seq)); go(r ? pageOfSeq(r.seq) : 2); }} onRevealAll={canReveal ? () => peek(a.reviews.filter(r => asking(r.seq)).map(r => r.seq)) : undefined} calls={calls} />
          {aiCard && <section className="page">{aiCard}</section>}
          {shareCard && <section className="page">{shareCard}</section>}
        </>
      )}
      {page.id === 'keys' && <KeyTurnsPage a={a} items={keys} turns={turns} hidden={hidden} labeled={labels.size} onOpen={seq => go(pageOfSeq(seq))} />}
      {turn && (
        <TurnPage key={turn.seq} a={a} t={turn} review={turn.mine ? a.reviews.find(r => r.seq === turn.seq) : undefined}
          labelMode={labelMode && !peeked.has(turn.seq)} mine={labels.get(turn.seq)} onSaveLabel={onSaveLabel} onNextUnlabeled={nextUnlabeled} labelOpts={labelOpts}
          onResults={results ? () => openReplay(pages.length - 1) : undefined}
          onPeek={canReveal ? () => peek([turn.seq]) : undefined} record={record} skillXp={skillXp} />
      )}
      {page.id === 'replay' && (
        <section className="page">
          {results && record && <GameResults a={a} labels={labels} xp={record.xp + (skillXp ?? 0)} gained={gameXp ?? 0} onOpen={seq => go(pageOfSeq(seq))} />}
          <RotomSays title={results ? <h2 className="page-title">Replay</h2> : <h1 className="page-title">Replay</h1>}><p>Step through the whole game, move by move, with <PixelIcon name="prev" inline /> <PixelIcon name="next" inline /> or your arrow keys. Tap a red or green marker to jump to a Knock Out.</p></RotomSays>
          <ReviewScreen key={replayIdx.n} a={a} onEditDeck={onEditDeck} labelMode={labelMode} labels={labels} peeked={peeked} canReveal={canReveal} onSaveLabel={onSaveLabel} initialIdx={replayIdx.idx} labelOpts={labelOpts} />
        </section>
      )}
      {/* The footer ends the summary only: scrolling to the end of a turn shouldn't turn up the same notes every time. */}
      {page.id === 'summary' && footer(<>
        Card facts come from the card database; for cards outside it, HP and attack costs are learned from this game.
        {a.parsed.unknownCount > 0 && ` ${a.parsed.unknownCount} log lines weren't understood and are shown in grey in the replay.`}
        {unknownCards.length > 0 && ` Not in the card data: ${unknownCards.map(c => c.name).join(', ')}.`}
      </>)}
      <PagerBar
        pages={pages} at={at} onGo={i => (pages[i]?.id === 'replay' ? openReplay(i) : go(i))}
        backLabel="Back" onBack={at > 0 ? () => go(at - 1) : undefined} nextLabel={nextLabel}
        onNext={onNext && (() => { if (pages[at + 1]?.id === 'replay' && nextLabel === 'Next') setReplayIdx(v => ({ idx: turn?.start, n: v.n + 1 })); onNext!(); })}
      />
    </main>
  );
}

function ReviewScreen({ a, onEditDeck, labelMode, labels, peeked, canReveal, onSaveLabel, initialIdx, labelOpts }: {
  a: Analysis; onEditDeck?: () => void;
  labelMode: boolean; labels: Map<number, LabelRecord>;
  onSaveLabel: (r: TurnReview, l: LabelInput) => void; initialIdx?: number; labelOpts?: LabelOpts;
  /** Turns the user chose not to rate: shown with the engine's view, like a labeled turn. */
  peeked: Set<number>;
  /** Whether those turns can still be rated, as feedback. */
  canReveal?: boolean;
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
  const blind = (seq: number) => labelMode && !labels.has(seq) && !peeked.has(seq);
  const mine = review ? labels.get(review.seq) : undefined;
  const labeling = !!review && (blind(review.seq) || (labelMode && editing === review.seq));
  const allLabeled = a.reviews.every(r => !blind(r.seq));
  const nextUnlabeled = () => {
    const after = a.reviews.filter(r => blind(r.seq) && r.seq !== review?.seq);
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
              ? (labels.has(r.seq) ? <HumanBadge label={labels.get(r.seq)!.label} small /> : peeked.has(r.seq) ? <LabelBadge label={r.label} small /> : <span className="badge todo small" title="Not labeled yet">·</span>)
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
          onSave={l => { onSaveLabel(review, editing === review.seq && mine ? { ...l, call: mine.engine.call ?? mine.label } : l); setEditing(null); }}
          onCancel={!blind(review.seq) && editing === review.seq ? () => setEditing(null) : undefined}
          onJumpEnd={() => go(review.endEvent)} onNextUnlabeled={nextUnlabeled()} atTurnEnd={idx >= review.endEvent} opts={labelOpts}
          seen={mine ? mine.engine.shown : peeked.has(review.seq)}
        />
      )}
      {review && labelMode && mine && !labeling && <CompareCard mine={mine} r={review} onEdit={labelOpts?.final ? undefined : () => setEditing(review.seq)} onNextUnlabeled={nextUnlabeled()} />}
      {review && !labeling && <ReviewCard r={review} showEngine={showEngine} onToggle={() => setShowEngine(s => !s)} onJumpEnd={() => go(review.endEvent)} />}
      {review && labelMode && canReveal && !mine && !labeling && (
        <p><button className="btn small" onClick={() => setEditing(review.seq)}>Rate this turn yourself</button></p>
      )}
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
      {tab === 'prizes' && <PrizesTab a={a} at={idx + 1} side={snap.sides[a.user]} stadium={snap.stadium} marked={marked} setMarked={setMarked} atSearch={a.searches.includes(idx)} onNeedDeck={onEditDeck} />}
    </>
  );
}
