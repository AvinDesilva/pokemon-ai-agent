// The Mistake label hand-check: 30 turns from the fullbench test games, each played on the reviewer's own mat. The player
// rates a turn blind, then sees the engine's rating and its line played on the same mat, and says whether they agree.
// Answers save to the artifact's database when the page runs as an artifact; otherwise on this device.
import { useEffect, useMemo, useRef, useState } from 'react';
import { mergeAnswers, type Ans } from './saving';
import { tryAnalyze, type Analysis } from '../src/engine/analyze';
import { ENGINE_VERSION } from '../src/engine/policy';
import { halfTurns, playedEvents, type HalfTurn } from '../src/engine/summary';
import { Mat } from '../src/components/Mat';
import { HandView } from '../src/components/Panels';
import { PixelIcon } from '../src/components/PixelIcon';
import { PrizeCheck } from '../src/components/PrizeCheck';
import { playLine, playOwnLine, type PlayStep } from '../src/components/lineSteps';

type Turn = { n: number; game: string; seq: number; kind: string; arch: string };
// The turns and their games' logs, made by scripts/mistake-handcheck-data.ts. The file stays out of the repo (it holds
// fullbench logs), so without it the page says how to make it.
type Data = { turns: Turn[]; logs: Record<string, string> };
const DATA = (Object.values(import.meta.glob<Data>('./turns.json', { eager: true, import: 'default' }))[0] ?? { turns: [], logs: {} });
const TURNS = DATA.turns;
const LOGS = DATA.logs;
const LABELS = ['Best', 'Good', 'Inaccuracy', 'Mistake', 'Not sure'];
const STEP_MS = 1800, LEAD_MS = 600;
const docId = (t: Turn) => `${t.game}_${t.seq}`;
const LS = 'mistake-check-v1';

// Each game is read once, when first needed.
const cache = new Map<string, Analysis | { error: string }>();
const read = (game: string) => { if (!cache.has(game)) cache.set(game, tryAnalyze(LOGS[game], '', false)); return cache.get(game)!; };

// --- Saving -------------------------------------------------------------------------------------------------------
type Db = { doc(p: string): { set(d: object): Promise<void>; get(): Promise<{ exists: boolean; data(): Record<string, unknown> | undefined }> }; collection(p: string): { get(): Promise<{ docs: { data(): Record<string, unknown> | undefined }[] }> } };
type ClaudeWin = { claude?: { use(n: string): Promise<unknown> } };
let db: Db | null = null, base: string | null = null, meDoc: string | null = null;
const loadLocal = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) || '') as T; } catch { return d; } };
const keepLocal = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
function useSaved() {
  const [ans, setAnsState] = useState<Record<string, Ans>>(() => loadLocal(LS, {}));
  // The latest answers, for saving from an event without waiting for a render.
  const ansRef = useRef(ans);
  const setAns = (all: Record<string, Ans>) => { ansRef.current = all; keepLocal(LS, all); setAnsState(all); };
  const [me, setMe] = useState<{ name: string; level: string }>(() => loadLocal(LS + '-me', { name: '', level: '' }));
  const [sync, setSync] = useState('Connecting…');
  useEffect(() => {
    let off = false;
    const timer = setTimeout(() => setSync('Saving on this device only'), 10000);
    (async () => {
      const c = (window as unknown as ClaudeWin).claude;
      db = c?.use ? (await c.use('db')) as Db | null : null;
      if (!db || off) { clearTimeout(timer); setSync('Saving on this device only'); return; }
      const user = await c!.use('user') as { isOwner(): Promise<boolean>; id(): Promise<string | null> } | null;
      const owner = (await user?.isOwner()) ?? false;
      const uid = owner ? null : await user?.id();
      base = owner ? 'answers/' : uid ? `reviews/${uid}/turns/` : null;
      meDoc = owner ? 'meta/owner' : uid ? `reviews/${uid}` : null;
      clearTimeout(timer);
      if (!base) { setSync('Saving on this device only'); return; }
      try {
        const snap = await db.collection(base.slice(0, -1)).get();
        const server: Record<string, Ans> = {};
        for (const d of snap.docs) { const v = d.data() as Ans | undefined; if (v?.key) server[v.key.replace('#', '_')] = v; }
        if (meDoc) { const w = await db.doc(meDoc).get(); if (w.exists) setMe(m => ({ ...m, ...(w.data() as object) })); }
        // Answers given on this device while the server was being read count too: the merge reads the latest.
        const { merged, toWrite } = mergeAnswers(ansRef.current, server);
        setAns(merged);
        for (const id of toWrite) await db.doc(base + id).set(merged[id]);
        setSync('Saving to the page');
      } catch { base = null; setSync('Saving on this device only'); }
    })();
    return () => { off = true; };
  }, []);
  const save = async (t: Turn, patch: Partial<Ans>) => {
    const id = docId(t);
    const next: Ans = { ...(ansRef.current[id] ?? {}), ...patch, key: `${t.game}#${t.seq}`, n: t.n, kind: t.kind, at: new Date().toString(), ts: Date.now() };
    setAns({ ...ansRef.current, [id]: next });
    if (!db || !base || !next.blind) return;
    try { await db.doc(base + id).set(next); setSync('Saved'); } catch { base = null; setSync('Saved on this device; use Copy my answers at the end'); }
  };
  const saveMe = (m: { name: string; level: string }) => {
    setMe(m); keepLocal(LS + '-me', m);
    if (db && base && meDoc) db.doc(meDoc).set({ ...m, at: new Date().toString() }).catch(() => {});
  };
  return { ans, save, me, saveMe, sync, online: () => !!base };
}

// --- One line played on the mat -----------------------------------------------------------------------------------
function reducedMotion() { return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false; }

function Board({ a, start, steps, startIdx, intro, auto, rated }: { a: Analysis; start: number; steps: PlayStep[]; startIdx: number; intro: string; auto: boolean; rated: boolean }) {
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
function TurnCard({ t, a, ans, save }: { t: Turn; a: Analysis; ans: Ans | undefined; save: (t: Turn, p: Partial<Ans>) => void }) {
  const hts = useMemo(() => halfTurns(a), [a]);
  const ht = hts.find(h => h.seq === t.seq)!;
  const review = a.reviews.find(r => r.seq === t.seq)!;
  const prev = [...hts].reverse().find(h => h.seq < t.seq && !h.mine);
  const [view, setView] = useState<'theirs' | 'yours' | 'engine'>('yours');
  const yours = useMemo(() => ownSteps(a, ht, a.user, a.opponent), [a, ht]);
  const theirs = useMemo(() => (prev ? ownSteps(a, prev, a.opponent, a.user) : null), [a, prev]);
  const engineAt = Math.min(ht.start + 2, a.snaps.length - 1);
  const sameAsYours = review.plan.length === 1 && review.plan[0].text === 'Your line';
  const engine = useMemo(() => (sameAsYours ? [] : playLine(a.snaps[engineAt], review.plan, a.user, a.opponent, review.highlight, a.k)), [a, review, engineAt, sameAsYours]);
  const blind = ans?.blind;
  const raw = a.parsed.events.slice(ht.start + 1, ht.end + 1).map(e => e.raw.replaceAll(a.user, 'You').replaceAll(a.opponent, 'Opponent'));
  const tabs: [typeof view, string, boolean][] = [['theirs', "Their last turn", !!theirs], ['yours', 'The turn to rate', true], ['engine', "Engine's line", !!blind]];
  return (
    <article className="hc-card hc-turn">
      <div className="hc-left">
      <header className="hc-head">
        <div className="muted small">Turn {t.n} of {TURNS.length} · their turn {review.turn}</div>
        <h2>{a.userDeck || 'Player'}</h2>
        <div className="muted small">vs {a.oppDeck || 'Opponent'}</div>
      </header>
      <div className="hc-tabs" role="tablist">
        {tabs.filter(x => x[2]).map(([k, label]) => <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{label}</button>)}
      </div>
      {view === 'theirs' && theirs && <Board rated={!!blind} key={`t${t.n}`} a={a} start={theirs.start} startIdx={theirs.start} steps={theirs.steps} intro="What the opponent did on their turn before this one" auto />}
      {view === 'yours' && <Board rated={!!blind} key={`y${t.n}`} a={a} start={yours.start} startIdx={yours.start} steps={yours.steps} intro="What the player did this turn, after their draw" auto />}
      {view === 'engine' && (sameAsYours
        ? <><p className="hc-note">The engine's best line is the same as what the player did.</p><Board rated={!!blind} key={`s${t.n}`} a={a} start={yours.start} startIdx={yours.start} steps={yours.steps} intro="What the player did this turn, after their draw" auto={false} /></>
        : <Board rated={!!blind} key={`e${t.n}`} a={a} start={engineAt} startIdx={engineAt} steps={engine} intro="The engine's line from the start of the turn, after the draw" auto />)}
      {view === 'yours' && <details className="hc-log"><summary>Full log for this turn</summary><ol>{raw.map((l, i) => <li key={i}>{l}</li>)}</ol></details>}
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
      </div>
    </article>
  );
}

function NoteBox({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  return <textarea className="hc-note-box" placeholder="Optional: why (what the engine missed, or what the player saw)" value={v} onChange={e => setV(e.target.value)} onBlur={() => v !== value && onSave(v)} />;
}

// --- The page ------------------------------------------------------------------------------------------------------
export function App() {
  if (!TURNS.length) return <main className="hc-wrap"><p className="hc-card">No turns to check: make mistake-handcheck/turns.json with scripts/mistake-handcheck-data.ts, then build again.</p></main>;
  return <Page />;
}

function Page() {
  const { ans, save, me, saveMe, sync, online } = useSaved();
  const done = TURNS.filter(t => ans[docId(t)]?.agree).length;
  const [cur, setCur] = useState(() => { const s = loadLocal<Record<string, Ans>>(LS, {}); const i = TURNS.findIndex(t => !s[docId(t)]?.agree); return i < 0 ? 0 : i; });
  const t = TURNS[cur];
  // The game read for the turn shown: a game read for another turn is never shown with this one.
  const [readFor, setReadFor] = useState<{ game: string; a: Analysis | { error: string } } | null>(null);
  const a = readFor?.game === t.game ? readFor.a : cache.get(t.game) ?? null;
  useEffect(() => {
    if (cache.has(t.game)) return;
    const id = setTimeout(() => setReadFor({ game: t.game, a: read(t.game) }), 30);
    return () => clearTimeout(id);
  }, [t.game]);
  // The next turn's game is read while this one is looked at.
  useEffect(() => { if (a && cur + 1 < TURNS.length) { const id = setTimeout(() => read(TURNS[cur + 1].game), 1500); return () => clearTimeout(id); } }, [a, cur]);
  const go = (d: number) => { setCur(c => Math.max(0, Math.min(TURNS.length - 1, c + d))); window.scrollTo({ top: 0 }); };
  return (
    <>
      <header className="hc-top"><b>{done} of {TURNS.length} done</b><div className="hc-bar"><i style={{ width: `${(100 * done) / TURNS.length}%` }} /></div><span className="muted small">{sync}</span></header>
      <main className="hc-wrap">
        {cur === 0 && !ans[docId(t)]?.blind && (
          <section className="hc-intro">
            <h1>Hand-check the engine's calls</h1>
            <p>30 turns from fullbench games, mostly the common decks. Each turn plays on the reviewer's mat. Watch it (and the opponent's turn before it, if that helps), give <b>your own</b> rating, then the engine's rating and line play out and you say whether you agree.</p>
            <p className="muted small">Some turns the engine rated well and some badly; you won't know which until you've rated. Rate on your own first, then talk it over. Answers save as you go. Engine version {ENGINE_VERSION}.</p>
          </section>
        )}
        {!a ? <div className="hc-card hc-loading">Reading game {t.n}…</div>
          : 'error' in a ? <div className="hc-card hc-loading">This game didn't read: {a.error}</div>
          : <TurnCard key={t.n} t={t} a={a} ans={ans[docId(t)]} save={save} />}
        <nav className="hc-nav">
          <button onClick={() => go(-1)} disabled={cur === 0}>Previous</button>
          <span className="muted small">{ans[docId(t)]?.agree ? 'Saved' : ''}</span>
          <button className="go" onClick={() => go(1)} disabled={cur === TURNS.length - 1}>Next</button>
        </nav>
        <Results ans={ans} />
        <About me={me} saveMe={saveMe} ans={ans} online={online()} />
      </main>
    </>
  );
}

function Results({ ans }: { ans: Record<string, Ans> }) {
  if (TURNS.some(t => !ans[docId(t)]?.agree)) return null;
  const rows = TURNS.map(t => ({ t, a: ans[docId(t)] }));
  const flagged = rows.filter(r => r.a.engine === 'Mistake');
  const agree = flagged.filter(r => r.a.agree === 'Agree').length;
  const pass = flagged.length > 0 && agree / flagged.length >= 0.8;
  return (
    <article className="hc-card"><div className="hc-head"><h2>Result</h2>
      <p className="hc-big" style={{ color: pass ? 'var(--best)' : 'var(--mistake, #e4572e)' }}>{agree} of {flagged.length}</p>
      <p>The engine called {flagged.length} of these turns a Mistake when you rated them, and you agreed with {agree} ({Math.round((100 * agree) / Math.max(1, flagged.length))}%), {pass ? 'which clears the 80% bar.' : 'which is under the 80% bar.'} Across all 30 you agreed {rows.filter(r => r.a.agree === 'Agree').length} times.</p></div>
      <div className="hc-sec" style={{ overflowX: 'auto' }}><table className="hc-res"><thead><tr><th>#</th><th>Deck</th><th>Engine</th><th>You</th><th>Agree</th></tr></thead>
        <tbody>{rows.map(({ t, a }) => <tr key={t.n}><td>{t.n}</td><td>{t.arch}</td><td>{a.engine}</td><td>{a.blind}</td><td>{a.agree}</td></tr>)}</tbody></table></div>
    </article>
  );
}

const LEVELS = ['', 'Casual', 'Ladder (Great Ball or below)', 'Ladder (Ultra Ball or Master Ball)', 'League Cups / Challenges', 'Regionals or above'];
function About({ me, saveMe, ans, online }: { me: { name: string; level: string }; saveMe: (m: { name: string; level: string }) => void; ans: Record<string, Ans>; online: boolean }) {
  const [copied, setCopied] = useState('');
  const mine = TURNS.filter(t => ans[docId(t)]?.blind);
  const code = JSON.stringify({ who: me, engineVersion: ENGINE_VERSION, answers: mine.map(t => { const x = ans[docId(t)]; return [x.key, x.blind, x.agree ?? '', x.note ?? '', x.engine ?? '']; }) });
  return (
    <article className="hc-card"><div className="hc-head"><h2>About you</h2><p className="muted small">So the answers can be weighed. Saved with your answers.</p>
      <label className="hc-q" htmlFor="who">Name or handle</label>
      <input id="who" className="hc-input" defaultValue={me.name} key={me.name} onBlur={e => saveMe({ ...me, name: e.target.value.trim().slice(0, 60) })} />
      <label className="hc-q" htmlFor="lvl">Your level</label>
      <select id="lvl" className="hc-input" value={me.level} onChange={e => saveMe({ ...me, level: e.target.value })}>{LEVELS.map(l => <option key={l} value={l}>{l || 'Choose…'}</option>)}</select></div>
      {!online && (
        <div className="hc-sec"><p className="hc-q">Send your answers ({mine.length} so far)</p>
          <p className="muted small">This page can't save to the server for you, so your answers stay on this device. Copy them and send them to whoever shared this page.</p>
          <button className="go" onClick={async () => { try { await navigator.clipboard.writeText(code); setCopied('Copied'); } catch { setCopied('Select the text below and copy it'); } }}>Copy my answers</button> <span className="muted small">{copied}</span>
          <textarea className="hc-note-box" readOnly value={code} /></div>
      )}
    </article>
  );
}
