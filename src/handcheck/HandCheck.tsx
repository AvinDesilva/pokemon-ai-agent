// The hand-check: chosen turns, each played on the reviewer's own mat. The player rates a turn blind, then sees the
// engine's rating and its line played on the same mat, and says whether they agree. Two pages use it: the site's
// /handcheck (answers in Supabase, components/HandCheckPage.tsx) and the single-file page in mistake-handcheck/ (answers
// in the artifact's database). Each passes a Store; answers are kept on the device too, and the newer copy wins.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { LEVELS, docId, mergeAnswers, type Ans } from './saving';
import { turnStartSnap } from '../engine/parser';
import { tryAnalyze, type Analysis } from '../engine/analyze';
import { ENGINE_VERSION } from '../engine/policy';
import { halfTurns, playedEvents, type HalfTurn } from '../engine/summary';
import { Mat } from '../components/Mat';
import { HandView } from '../components/Panels';
import { DeckPanels } from './DeckPanels';
import { toPlayer } from './logText';
import { PixelIcon } from '../components/PixelIcon';
import { PrizeCheck } from '../components/PrizeCheck';
import { playLine, playOwnLine, type PlayStep } from '../components/lineSteps';

/** One turn to check: its place in the set, the game (its anonymised log) and the turn in it, and the player's deck. */
export type Turn = { n: number; game: string; seq: number; arch: string; log: string };
export type Me = { name: string; level: string };
/** Where a page keeps answers beyond the device. Each call throws when it can't reach it. */
export type Store = {
  load(): Promise<{ answers: Record<string, Ans>; me?: Me }>;
  put(id: string, a: Ans): Promise<void>;
  putMe(m: Me): Promise<void>;
  /** Shown at the top once loaded, such as "Saving to your account". */
  where: string;
};

const LABELS = ['Best', 'Good', 'Inaccuracy', 'Mistake', 'Not sure'];
const STEP_MS = 1800, LEAD_MS = 600;

// The turns of the set showing, for the turn count and results.
const TurnsCtx = createContext<Turn[]>([]);

// Each game is read once, when first needed.
const cache = new Map<string, Analysis | { error: string }>();
const read = (t: Turn) => { if (!cache.has(t.game)) cache.set(t.game, tryAnalyze(t.log, '', false)); return cache.get(t.game)!; };

// --- Saving -------------------------------------------------------------------------------------------------------
const loadLocal = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) || '') as T; } catch { return d; } };
const keepLocal = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
function useSaved(storeP: Promise<Store | null>, LS: string) {
  const [ans, setAnsState] = useState<Record<string, Ans>>(() => loadLocal(LS, {}));
  // The latest answers, for saving from an event without waiting for a render.
  const ansRef = useRef(ans);
  const setAns = useCallback((all: Record<string, Ans>) => { ansRef.current = all; keepLocal(LS, all); setAnsState(all); }, [LS]);
  const [me, setMe] = useState<Me>(() => loadLocal(LS + '-me', { name: '', level: '' }));
  // The latest name and level, for the same reason.
  const meRef = useRef(me);
  const [sync, setSync] = useState('Connecting…');
  const storeRef = useRef<Store | null>(null);
  // Answers given here that haven't reached the store.
  const unsent = useRef(new Set<string>());
  useEffect(() => {
    let off = false;
    const timer = setTimeout(() => setSync('Saving on this device only'), 10000);
    (async () => {
      const store = await storeP.catch(() => null);
      clearTimeout(timer);
      if (!store || off) { setSync('Saving on this device only'); return; }
      try {
        const server = await store.load();
        if (off) return;
        if (server.me) { meRef.current = { ...meRef.current, ...server.me }; setMe(meRef.current); }
        // Answers given on this device while the server was being read count too: the merge reads the latest.
        const { merged, toWrite } = mergeAnswers(ansRef.current, server.answers);
        setAns(merged);
        // One refused write (a turn retired since) doesn't stop the rest.
        for (const id of toWrite) await store.put(id, merged[id]).catch(() => {});
        storeRef.current = store;
        setSync(store.where);
      } catch { setSync('Saving on this device only'); }
    })();
    return () => { off = true; };
  }, [storeP, setAns]);
  const save = async (t: Turn, patch: Partial<Ans>) => {
    const id = docId(t);
    const next: Ans = { ...(ansRef.current[id] ?? {}), ...patch, key: `${t.game}#${t.seq}`, n: t.n, at: new Date().toString(), ts: Date.now() };
    setAns({ ...ansRef.current, [id]: next });
    const store = storeRef.current;
    if (!store || !next.blind) return;
    // A write that fails (no connection, or the turn was retired since the page opened) is tried again with the next one.
    unsent.current.add(id);
    for (const x of [...unsent.current]) {
      try { const sent = ansRef.current[x]; await store.put(x, sent); if (ansRef.current[x] === sent) unsent.current.delete(x); } catch { /* still unsent */ }
    }
    const left = [...unsent.current].map(x => ansRef.current[x].n).sort((p, q) => p - q);
    setSync(left.length ? `Turn${left.length > 1 ? 's' : ''} ${left.join(', ')} saved on this device only` : 'Saved');
  };
  // A change to one field: two fields changed together (a name, then the level) each keep the other's change.
  const saveMe = (patch: Partial<Me>) => {
    const m = { ...meRef.current, ...patch };
    meRef.current = m;
    setMe(m); keepLocal(LS + '-me', m);
    storeRef.current?.putMe(m).catch(() => {});
  };
  return { ans, save, me, saveMe, sync, online: () => !!storeRef.current };
}

// --- One line played on the mat -----------------------------------------------------------------------------------
function reducedMotion() { return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false; }

function Board({ a, start, steps, startIdx, intro, auto, rated, deckSlot }: { a: Analysis; start: number; steps: PlayStep[]; startIdx: number; intro: string; auto: boolean; rated: boolean; deckSlot: HTMLElement | null }) {
  const [step, setStep] = useState(-1);
  const [playing, setPlaying] = useState(auto && !reducedMotion());
  const last = steps.length - 1;
  const running = playing && step < last;
  useEffect(() => {
    if (!running) return;
    const id = setTimeout(() => setStep(s => s + 1), step < 0 ? LEAD_MS : STEP_MS);
    return () => clearTimeout(id);
  }, [running, step]);
  const to = (i: number) => { setStep(Math.max(-1, Math.min(last, i))); setPlaying(false); };
  const shown = step >= 0 ? steps[step] : null;
  const snap = shown?.board ?? a.snaps[start];
  const hiddenAt = shown ? shown.at : startIdx;
  return (
    <div className="turn-board">
      <Mat snap={snap} user={a.user} opponent={a.opponent} k={a.k} activeNames={[]} engine={null} fx={shown?.fx ?? null} fxKey={`${start}-${step}`}
        before={shown ? (step > 0 ? steps[step - 1].board : a.snaps[start]) : undefined} />
      <div className="controls line-controls">
        <button className="icon-btn" onClick={() => to(-1)} aria-label="Before the first step"><PixelIcon name="first" /></button>
        <button className="icon-btn" onClick={() => to(step - 1)} disabled={step < 0} aria-label="Previous step"><PixelIcon name="prev" /></button>
        <div className="event-text" aria-live="polite">
          {shown ? <span><span className="step-count">Step {step + 1} of {steps.length}</span> {shown.text}</span> : <span className="engine-note">{intro}</span>}
        </div>
        <button className="icon-btn" onClick={() => { if (step >= last) { setStep(-1); setPlaying(true); } else setPlaying(!running); }}
          aria-label={running ? 'Pause' : step >= last ? 'Play again' : 'Play'}>
          <PixelIcon name={running ? 'pause' : step >= last ? 'replay' : 'play'} />
        </button>
        <button className="icon-btn" onClick={() => to(step + 1)} disabled={step >= last} aria-label="Next step"><PixelIcon name="next" /></button>
      </div>
      {snap.sides[a.user] && <HandView side={snap.sides[a.user]} inferred={(hiddenAt === undefined ? [] : a.hidden[hiddenAt]) ?? []} a={a} />}
      {deckSlot && createPortal(<DeckPanels a={a} snap={snap} />, deckSlot)}
      {/* It shows Prizes by when they are taken later, so a blind rating comes first. */}
      {rated ? <PrizeCheck a={a} at={hiddenAt ?? start} /> : <p className="muted small">The Prize check opens once you've rated the turn: it gives away Prizes taken later.</p>}
    </div>
  );
}

function ownSteps(a: Analysis, t: HalfTurn, me: string, op: string) {
  const steps = playedEvents(a, t);
  return { steps: steps.length ? playOwnLine(a.snaps, a.parsed.events, steps, me, op, t.end) : [], start: steps.length ? steps[0].idx : t.start + 1 };
}

// --- One turn -----------------------------------------------------------------------------------------------------
type CardProps = { t: Turn; a: Analysis; ans: Ans | undefined; save: (t: Turn, p: Partial<Ans>) => void };
/** A turn the game doesn't have (a file made from other logs, or turns numbered by another engine) says so. */
function TurnCard(p: CardProps) {
  const hts = useMemo(() => halfTurns(p.a), [p.a]);
  const ht = hts.find(h => h.seq === p.t.seq);
  const review = p.a.reviews.find(r => r.seq === p.t.seq);
  if (!ht || !review) return <div className="hc-card hc-loading">Turn {p.t.n} can't be shown: its game has no rated turn {p.t.seq}.</div>;
  return <ShownTurn {...p} hts={hts} ht={ht} review={review} />;
}

function ShownTurn({ t, a, ans, save, hts, ht, review }: CardProps & { hts: HalfTurn[]; ht: HalfTurn; review: Analysis['reviews'][number] }) {
  const total = useContext(TurnsCtx).length;
  const prev = [...hts].reverse().find(h => h.seq < t.seq && !h.mine);
  const [view, setView] = useState<'theirs' | 'yours' | 'engine'>('yours');
  const [deckSlot, setDeckSlot] = useState<HTMLDivElement | null>(null);
  const yours = useMemo(() => ownSteps(a, ht, a.user, a.opponent), [a, ht]);
  const theirs = useMemo(() => (prev ? ownSteps(a, prev, a.opponent, a.user) : null), [a, prev]);
  const engineAt = turnStartSnap(a.parsed.events, ht.start, a.user);
  const sameAsYours = review.plan.length === 1 && review.plan[0].text === 'Your line';
  const engine = useMemo(() => (sameAsYours ? [] : playLine(a.snaps[engineAt], review.plan, a.user, a.opponent, review.highlight, a.k, a.snaps)), [a, review, engineAt, sameAsYours]);
  const blind = ans?.blind;
  const raw = a.parsed.events.slice(ht.start + 1, ht.end + 1).map(e => toPlayer(e.raw, a.user, a.opponent));
  const tabs: [typeof view, string, boolean][] = [['theirs', "Their last turn", !!theirs], ['yours', 'The turn to rate', true], ['engine', "Engine's line", !!blind]];
  return (
    <article className="hc-card hc-turn">
      <div className="hc-left">
      <header className="hc-head">
        <div className="muted small">Turn {t.n} of {total} · their turn {review.turn}</div>
        <h2>{a.userDeck || 'Player'}</h2>
        <div className="muted small">vs {a.oppDeck || 'Opponent'}</div>
      </header>
      <div className="hc-tabs" role="tablist">
        {tabs.filter(x => x[2]).map(([k, label]) => <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{label}</button>)}
      </div>
      {view === 'theirs' && theirs && <Board rated={!!blind} deckSlot={deckSlot} key={`t${t.n}`} a={a} start={theirs.start} startIdx={theirs.start} steps={theirs.steps} intro="What the opponent did on their turn before this one" auto />}
      {view === 'yours' && <Board rated={!!blind} deckSlot={deckSlot} key={`y${t.n}`} a={a} start={yours.start} startIdx={yours.start} steps={yours.steps} intro="What the player did this turn, after their draw" auto />}
      {view === 'engine' && (sameAsYours
        ? <><p className="hc-note">The engine's best line is the same as what the player did.</p><Board rated={!!blind} deckSlot={deckSlot} key={`s${t.n}`} a={a} start={yours.start} startIdx={yours.start} steps={yours.steps} intro="What the player did this turn, after their draw" auto={false} /></>
        : <Board rated={!!blind} deckSlot={deckSlot} key={`e${t.n}`} a={a} start={engineAt} startIdx={engineAt} steps={engine} intro="The engine's line from the start of the turn, after the draw" auto />)}
      </div>
      <div className="hc-right">
      <section className="hc-sec" style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }}>
        <p className="hc-q">Your rating of this turn, before seeing the engine's</p>
        <div className="hc-btns">{LABELS.map(l => <button key={l} className={blind === l ? 'on' : ''} disabled={!!blind} onClick={() => { save(t, { blind: l, engine: review.label, engineVersion: ENGINE_VERSION }); setView('engine'); }}>{l}</button>)}</div>
        {!blind && <p className="muted small">Locked once chosen, so it stays blind. Watch the opponent's last turn too if it helps.</p>}
      </section>
      {blind && (
        <section className="hc-sec hc-reveal">
          <div className="muted small">The engine rated it</div>
          <div className="hc-eng">{review.label}{review.label !== 'Best' && <span className="muted small"> ({Math.round(review.gap)} points behind its line)</span>}</div>
          {ans?.engine && ans.engine !== review.label && <p className="muted small">You rated this when the engine said {ans.engine}. Your answer stays with that rating.</p>}
          {!sameAsYours && <ol className="hc-plan">{review.plan.map((p, i) => <li key={i}>{p.text}</li>)}</ol>}
          {review.reason && <p><b>Why:</b> {review.reason}</p>}
          {review.notes.length > 0 && <ul className="muted small">{review.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
          <p className="hc-q">Do you agree with the engine's {ans?.engine ?? review.label} rating?</p>
          <div className="hc-btns">{['Agree', 'Disagree', 'Not sure'].map(v => <button key={v} className={ans?.agree === v ? 'on' : ''} onClick={() => save(t, { agree: v })}>{v}</button>)}</div>
          <NoteBox key={ans?.note ?? ''} value={ans?.note ?? ''} onSave={note => save(t, { note })} />
        </section>
      )}
      <details className="hc-log"><summary>Full log for this turn</summary><ol>{raw.map((l, i) => <li key={i}>{l}</li>)}</ol></details>
      {/* The board shown on the left fills this, so the list follows it step by step. */}
      <div ref={setDeckSlot} />
      </div>
    </article>
  );
}

function NoteBox({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  return <textarea className="hc-note-box" placeholder="Optional: why (what the engine missed, or what the player saw)" value={v} onChange={e => setV(e.target.value)} onBlur={() => v !== value && onSave(v)} />;
}

// --- The page ------------------------------------------------------------------------------------------------------
/**
 * The hand-check for a set of turns. `store` resolves to where answers are kept beyond this device, or null for this
 * device only; `localKey` names the device's copy (one per player and set). `intro` shows above the first turn.
 */
export function HandCheck({ turns, store, localKey, intro }: { turns: Turn[]; store: Promise<Store | null>; localKey: string; intro: ReactNode }) {
  const { ans, save, me, saveMe, sync, online } = useSaved(store, localKey);
  const done = turns.filter(t => ans[docId(t)]?.agree).length;
  const [cur, setCur] = useState(() => { const s = loadLocal<Record<string, Ans>>(localKey, {}); const i = turns.findIndex(t => !s[docId(t)]?.agree); return i < 0 ? 0 : i; });
  const t = turns[Math.min(cur, turns.length - 1)];
  // The game read for the turn shown: a game read for another turn is never shown with this one.
  const [readFor, setReadFor] = useState<{ game: string; a: Analysis | { error: string } } | null>(null);
  const a = readFor?.game === t.game ? readFor.a : cache.get(t.game) ?? null;
  useEffect(() => {
    if (cache.has(t.game)) return;
    const id = setTimeout(() => setReadFor({ game: t.game, a: read(t) }), 30);
    return () => clearTimeout(id);
  }, [t]);
  // The next turn's game is read while this one is looked at.
  useEffect(() => { if (a && cur + 1 < turns.length) { const id = setTimeout(() => read(turns[cur + 1]), 1500); return () => clearTimeout(id); } }, [a, cur, turns]);
  const show = (i: number) => { setCur(Math.max(0, Math.min(turns.length - 1, i))); window.scrollTo({ top: 0 }); };
  const go = (d: number) => show(cur + d);
  const state = (x: Turn) => { const y = ans[docId(x)]; return y?.agree ? ' (done)' : y?.blind ? ' (rated, no verdict yet)' : ''; };
  return (
    <TurnsCtx.Provider value={turns}>
      <div className="hc-page">
      <header className="hc-top"><b>{done} of {turns.length} done</b>
        <select className="hc-input hc-turns" aria-label="Turn to check" value={cur} onChange={e => show(Number(e.target.value))}>
          {turns.map((x, i) => <option key={docId(x)} value={i}>{x.n}. {x.arch || 'Turn'}{state(x)}</option>)}
        </select>
        <div className="hc-bar"><i style={{ width: `${(100 * done) / turns.length}%` }} /></div><span className="muted small">{sync}</span></header>
      <div className="hc-wrap">
        {cur === 0 && !ans[docId(t)]?.blind && <section className="hc-intro">{intro}</section>}
        {!a ? <div className="hc-card hc-loading">Reading game {t.n}…</div>
          : 'error' in a ? <div className="hc-card hc-loading">This game didn't read: {a.error}</div>
          : <TurnCard key={t.n} t={t} a={a} ans={ans[docId(t)]} save={save} />}
        <nav className="hc-nav">
          <button onClick={() => go(-1)} disabled={cur === 0}>Previous</button>
          <span className="muted small">{ans[docId(t)]?.agree ? 'Saved' : ''}</span>
          <button className="go" onClick={() => go(1)} disabled={cur === turns.length - 1}>Next</button>
        </nav>
        <Results ans={ans} />
        <About me={me} saveMe={saveMe} ans={ans} online={online()} />
      </div>
      </div>
    </TurnsCtx.Provider>
  );
}

/** The intro both pages show above the first turn. */
export function Intro({ count }: { count: number }) {
  return (
    <>
      <h1>Hand-check the engine's calls</h1>
      <p>{count} turns from real games. Each turn plays on the reviewer's mat. Watch it (and the opponent's turn before it, if that helps), give <b>your own</b> rating, then the engine's rating and line play out and you say whether you agree.</p>
      <p className="muted small">Some turns the engine rated well and some badly; you won't know which until you've rated. Rate on your own first, then talk it over. Answers save as you go. Engine version {ENGINE_VERSION}.</p>
    </>
  );
}

function Results({ ans }: { ans: Record<string, Ans> }) {
  const turns = useContext(TurnsCtx);
  if (turns.some(t => !ans[docId(t)]?.agree)) return null;
  const rows = turns.map(t => ({ t, a: ans[docId(t)] }));
  const flagged = rows.filter(r => r.a.engine === 'Mistake');
  const agree = flagged.filter(r => r.a.agree === 'Agree').length;
  const pass = flagged.length > 0 && agree / flagged.length >= 0.8;
  return (
    <article className="hc-card"><div className="hc-head"><h2>Result</h2>
      <p className="hc-big" style={{ color: pass ? 'var(--best)' : 'var(--mistake, #e4572e)' }}>{agree} of {flagged.length}</p>
      <p>The engine called {flagged.length} of these turns a Mistake when you rated them, and you agreed with {agree} ({Math.round((100 * agree) / Math.max(1, flagged.length))}%), {pass ? 'which clears the 80% bar.' : 'which is under the 80% bar.'} Across all {turns.length} you agreed {rows.filter(r => r.a.agree === 'Agree').length} times.</p></div>
      <div className="hc-sec" style={{ overflowX: 'auto' }}><table className="hc-res"><thead><tr><th>#</th><th>Deck</th><th>Engine</th><th>You</th><th>Agree</th></tr></thead>
        <tbody>{rows.map(({ t, a }) => <tr key={t.n}><td>{t.n}</td><td>{t.arch}</td><td>{a.engine}</td><td>{a.blind}</td><td>{a.agree}</td></tr>)}</tbody></table></div>
    </article>
  );
}

function About({ me, saveMe, ans, online }: { me: Me; saveMe: (m: Partial<Me>) => void; ans: Record<string, Ans>; online: boolean }) {
  const turns = useContext(TurnsCtx);
  const [copied, setCopied] = useState('');
  const mine = turns.filter(t => ans[docId(t)]?.blind);
  const code = JSON.stringify({ who: me, engineVersion: ENGINE_VERSION, answers: mine.map(t => { const x = ans[docId(t)]; return [x.key, x.blind, x.agree ?? '', x.note ?? '', x.engine ?? '']; }) });
  return (
    <article className="hc-card"><div className="hc-head"><h2>About you</h2><p className="muted small">So the answers can be weighed. Saved with your answers.</p>
      <label className="hc-q" htmlFor="who">Name or handle</label>
      <input id="who" className="hc-input" defaultValue={me.name} key={me.name} onBlur={e => saveMe({ name: e.target.value.trim().slice(0, 60) })} />
      <label className="hc-q" htmlFor="lvl">Your level</label>
      <select id="lvl" className="hc-input" value={me.level} onChange={e => saveMe({ level: e.target.value })}>{LEVELS.map(l => <option key={l} value={l}>{l || 'Choose…'}</option>)}</select></div>
      {!online && (
        <div className="hc-sec"><p className="hc-q">Send your answers ({mine.length} so far)</p>
          <p className="muted small">This page can't save to the server for you, so your answers stay on this device. Copy them and send them to whoever shared this page.</p>
          <button className="go" onClick={async () => { try { await navigator.clipboard.writeText(code); setCopied('Copied'); } catch { setCopied('Select the text below and copy it'); } }}>Copy my answers</button> <span className="muted small">{copied}</span>
          <textarea className="hc-note-box" readOnly value={code} /></div>
      )}
    </article>
  );
}
