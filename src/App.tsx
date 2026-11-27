import { useEffect, useMemo, useState, useCallback } from 'react';
import { analyze, type Analysis } from './engine/analyze';
import { Mat } from './components/Mat';
import { ReviewCard, MoveList, RevealedCards, PrizePanel, LabelBadge } from './components/Panels';
import { SAMPLE_LOG, SAMPLE_DECKLIST } from './sample/sampleLog';

const LS = { log: 'tcgr.log', deck: 'tcgr.deck' };
type Tab = 'moves' | 'opponent' | 'prizes';

function PasteScreen({ onAnalyze, initialLog, initialDeck, error, openDeck }: {
  onAnalyze: (log: string, deck: string) => void; initialLog: string; initialDeck: string; error?: string; openDeck?: boolean;
}) {
  const [log, setLog] = useState(initialLog);
  const [deck, setDeck] = useState(initialDeck);
  const paste = async () => {
    try { setLog(await navigator.clipboard.readText()); } catch { /* clipboard blocked; user can paste manually */ }
  };
  return (
    <main className="paste">
      <header className="hero">
        <div className="logo" aria-hidden>◐</div>
        <h1>Battle Review</h1>
        <p>Paste a battle log from Pokémon TCG Live to replay the game, see what your opponent showed, and find the turns where a better line existed.</p>
      </header>
      <label className="field">
        <span>Battle log</span>
        <textarea value={log} onChange={e => setLog(e.target.value)} placeholder={'In TCG Live: after a match, open Battle Log and tap the export button. Then paste here.\n\nTurn # 1 - YourName\'s Turn\nYourName drew Nest Ball.\n...'} rows={9} spellCheck={false} />
      </label>
      <div className="row gap wrap">
        <button className="btn ghost" onClick={paste}>Paste from clipboard</button>
        <button className="btn ghost" onClick={() => { setLog(SAMPLE_LOG); setDeck(SAMPLE_DECKLIST); }}>Load sample game</button>
      </div>
      <details className="field" open={openDeck || !!deck}>
        <summary>Your deck list <span className="muted">(optional, unlocks Prize odds)</span></summary>
        <textarea value={deck} onChange={e => setDeck(e.target.value)} placeholder={'Export from TCG Live deck builder, e.g.\nPokémon: 16\n4 Ralts SVI 84\n...'} rows={6} spellCheck={false} />
      </details>
      {error && <p className="error">{error}</p>}
      <button className="btn primary block" disabled={!log.trim()} onClick={() => onAnalyze(log, deck)}>Review game</button>
      <p className="muted small center">Everything runs in your browser. Nothing is uploaded.</p>
    </main>
  );
}

function ReviewScreen({ a, onBack, onSwap, onEditDeck }: { a: Analysis; onBack: () => void; onSwap: () => void; onEditDeck: () => void }) {
  const N = a.parsed.events.length;
  const [idx, setIdx] = useState(-1);
  const [tab, setTab] = useState<Tab>('moves');
  const [showEngine, setShowEngine] = useState(false);
  const [marked, setMarked] = useState<Record<string, number>>({});
  const snap = a.snaps[idx + 1];
  const ev = idx >= 0 ? a.parsed.events[idx] : undefined;

  const review = useMemo(() => a.reviews.find(r => idx >= r.startEvent && idx <= r.endEvent), [a, idx]);
  const go = useCallback((i: number) => { setIdx(Math.max(-1, Math.min(N - 1, i))); setShowEngine(false); }, [N]);
  const userTurns = a.reviews;

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'TEXTAREA') return;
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

  // When showing the engine line, show the board at the start of that turn with the engine's targets marked.
  const engineSnap = showEngine && review ? a.snaps[review.startEvent + 2] ?? snap : snap;
  const activeNames = ev ? [ev.card, ev.target].filter(Boolean) as string[] : [];
  const result = a.winner ? (a.winner === a.user ? 'Win' : 'Loss') : 'Unfinished';

  return (
    <main className="review-screen">
      <header className="topbar">
        <button className="icon-btn" onClick={onBack} aria-label="New log">←</button>
        <div className="matchup">
          <div><b>{a.user}</b> <span className="muted">{a.userDeck}</span></div>
          <div className="vs">vs <b>{a.opponent}</b> <span className="muted">{a.oppDeck}</span></div>
        </div>
        <div className={`result ${result.toLowerCase()}`}>{result}{a.accuracy !== null && <small title="Average accuracy of your turns">{a.accuracy}% acc.</small>}</div>
      </header>
      {a.confidence < 0.5 && (
        <div className="callout row space">
          <span>Is <b>{a.user}</b> you? We guessed from whose draws are named.</span>
          <button className="btn small" onClick={onSwap}>Swap</button>
        </div>
      )}

      <div className="turn-strip" role="tablist" aria-label="Your turns">
        {userTurns.map(r => (
          <button key={r.seq} className={`turn-pill ${review?.seq === r.seq ? 'on' : ''}`} onClick={() => go(r.startEvent)}>
            T{r.turn} <LabelBadge label={r.label} small />
          </button>
        ))}
      </div>

      <Mat snap={engineSnap} user={a.user} opponent={a.opponent} k={a.k} activeNames={showEngine ? [] : activeNames} engine={showEngine && review ? review.highlight : null} />

      <div className="controls">
        <button className="icon-btn" onClick={() => go(-1)} aria-label="Start">⏮</button>
        <button className="icon-btn" onClick={() => go(idx - 1)} aria-label="Previous">◀</button>
        <div className="event-text" aria-live="polite">
          {showEngine ? <span className="engine-note">Engine's line from the start of turn {review?.turn}</span> : ev ? ev.raw : 'Start of game'}
        </div>
        <button className="icon-btn" onClick={() => go(idx + 1)} aria-label="Next">▶</button>
        <button className="icon-btn" onClick={() => go(N - 1)} aria-label="End">⏭</button>
      </div>
      <input className="scrub" type="range" min={-1} max={N - 1} value={idx} onChange={e => go(+e.target.value)} aria-label="Scrub through the game" />

      {review && <ReviewCard r={review} showEngine={showEngine} onToggle={() => setShowEngine(s => !s)} onJumpEnd={() => go(review.endEvent)} />}

      <nav className="tabs">
        {(['moves', 'opponent', 'prizes'] as Tab[]).map(t => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'moves' ? 'Moves' : t === 'opponent' ? 'Opponent cards' : 'Prizes'}
          </button>
        ))}
      </nav>
      {tab === 'moves' && <MoveList a={a} idx={idx} onJump={go} />}
      {tab === 'opponent' && <RevealedCards side={snap.sides[a.opponent]} a={a} title={`${a.opponent} has shown`} />}
      {tab === 'prizes' && <PrizePanel a={a} side={snap.sides[a.user]} stadium={snap.stadium} marked={marked} setMarked={setMarked} atSearch={a.searches.includes(idx)} onNeedDeck={onEditDeck} />}
      <p className="muted small center foot">
        The engine only knows what the log shows: no card database, so HP and attack costs are learned from this game.
        {a.parsed.unknownCount > 0 && ` ${a.parsed.unknownCount} log lines weren't understood and are shown in grey.`}
      </p>
    </main>
  );
}

export default function App() {
  const [log, setLog] = useState(() => localStorage.getItem(LS.log) ?? '');
  const [deck, setDeck] = useState(() => localStorage.getItem(LS.deck) ?? '');
  const [swap, setSwap] = useState(false);
  const [view, setView] = useState<'paste' | 'review'>('paste');
  const [openDeck, setOpenDeck] = useState(false);
  const result = useMemo(() => (log ? analyze(log, deck, swap) : null), [log, deck, swap]);

  if (view === 'review' && result && !('error' in result)) {
    return <ReviewScreen key={`${swap}-${deck.length}`} a={result} onBack={() => setView('paste')} onSwap={() => setSwap(s => !s)} onEditDeck={() => { setOpenDeck(true); setView('paste'); }} />;
  }
  return (
    <PasteScreen
      initialLog={log} initialDeck={deck} openDeck={openDeck}
      error={view === 'review' && result && 'error' in result ? result.error : undefined}
      onAnalyze={(l, d) => {
        setLog(l); setDeck(d); setSwap(false);
        try { localStorage.setItem(LS.log, l); localStorage.setItem(LS.deck, d); } catch { /* storage full or blocked */ }
        setView('review');
      }}
    />
  );
}
