import { useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { cloud, deleteDeck, isAdmin, loadAccount, loadDecks, saveDeck, loadCalibration, loadPoolShares, saveChanges, sendSignInLink, sharePoolGame, signInWithGoogle, signInMethods, withdrawPoolGame } from './cloud';
import { prepareShare, shareKey, type PoolShare } from './share';
import { answersBy, offerRecheck, progress, readGold } from './calibration';
import { RECHECK_ODDS } from './engine/pool';
import { CalibratePage } from './components/Calibrate';
import { HandCheckPage } from './components/HandCheckPage';
import { AdminPage } from './components/Admin';
import { PoolQueuePage } from './components/PoolQueue';
import { ShareCard } from './components/Share';
import { fitForAccount, createSaver } from './sync';
import { SignIn } from './components/Account';
import { AccountContext, type AccountState } from './components/accountContext';
import { DeckPicker } from './components/Decks';
import { upsertDeck, type SavedDeck } from './decks';
import { tryAnalyze, type Analysis } from './engine/analyze';
import { callRecord, gameCallXp } from './engine/agreement';
import { parseDecklist } from './engine/prizes';
import { ENGINE_VERSION, type TurnReview } from './engine/policy';
import { AiLabels } from './components/AiLabels';
import type { ImportedLabel } from './engine/aiLabels';
import type { LabelInput } from './components/Panels';
import { GameScreen, type Start } from './components/Game';
import { Library } from './components/Library';
import { RotomSays, Announce } from './components/Rotom';
import { Stats } from './components/Stats';
import { forgetSummaries } from './summaries';
import { loadSkillExp } from './profile';
import { AboutPage } from './components/About';
import { ReviewerIndex, GameMissing, NotFound } from './components/Pages';
import { SiteBar, SiteFooter, SiteMenu } from './components/SiteNav';
import { PATHS, gamePath, linkProps, navigate, pathOf, scrollForPage, sectionOf, takeReturnAfterSignIn, useRoute } from './router';
import { forgetSaved } from './engine/health';
import { DEMO_LOG, DEMO_DECKLIST } from './sample/demoGame';
import {
  KEYS, SOURCE_LABEL, hashLog, archetypeKey, loadGames, loadLabels, saveAll, upsertGame, upsertLabel,
  exportBundle, importBundle, newLabelsUnder, IMPORT_LIMITS, storageBytes, localDate, isDate, chooseDate, setPlayedOn, type GameRecord, type LabelRecord, type Source, type Store,
  addSeen, loadSeen, seenKey, type SeenTurns,
} from './library';
import { importReports, loadReports, reportKey, saveReports, upsertReport, type ReportRecord } from './reports';
import { ReportsContext, type Reports } from './components/reportContext';

const LS = { log: 'tcgr.log', deck: 'tcgr.deck' };
/**
 * What was in the home page's boxes when the player left to sign in. Signing in can reload the page (Google comes back
 * to a new page load), and the boxes otherwise hold only the last game reviewed, so the deck list they wanted to save
 * would be lost. Kept until the home page shows it again.
 */
const DRAFT = 'tcgr.draft';
const DRAFT_MS = 60 * 60 * 1000;
type Boxes = { log: string; deck: string };
let draft: Boxes | undefined = (() => {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT) ?? 'null');
    // A draft from a sign-in given up on long ago is stale: the boxes go back to the last game reviewed.
    const fresh = typeof d?.at === 'number' && Date.now() - d.at < DRAFT_MS;
    return fresh && typeof d.log === 'string' && typeof d.deck === 'string' ? { log: d.log, deck: d.deck } : undefined;
  } catch { return undefined; }
})();
function keepDraft(d: Boxes) {
  draft = d;
  try { localStorage.setItem(DRAFT, JSON.stringify({ ...d, at: Date.now() })); } catch { /* storage full or blocked: kept in this page only */ }
}
function dropDraft() {
  draft = undefined;
  try { localStorage.removeItem(DRAFT); } catch { /* storage blocked */ }
}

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

function PasteScreen({ onAnalyze, onSave, libraryCount, initialLog, initialDeck, error, openDeck, savedDate, notice, decks, boxesRef, footer }: {
  /** playedOn is the date the user picked, or undefined when they left it alone (or cleared it). */
  onAnalyze: (log: string, deck: string, playedOn?: string) => void;
  onSave: (log: string, deck: string, source: Source, playedOn?: string) => void;
  /** The date already stored for this log, when it's in the library. */
  savedDate: (log: string) => string | undefined;
  libraryCount: number;
  initialLog: string; initialDeck: string; openDeck?: boolean;
  /** Why the log in `log` couldn't be reviewed or saved. Shown only while that log is still the one in the box. */
  error?: { text: string; log: string };
  /** A note about saving to the account. */
  notice?: string;
  /** The saved-decks row's data and actions, when the app is set up for accounts. */
  decks?: Omit<React.ComponentProps<typeof DeckPicker>, 'list' | 'onPick'>;
  /** Kept up to date with what's in the boxes, so leaving to sign in can keep it (DRAFT). */
  boxesRef?: React.RefObject<Boxes | undefined>;
  footer: React.ReactNode;
}) {
  const logBox = useRef<HTMLTextAreaElement>(null);
  const deckBox = useRef<HTMLTextAreaElement>(null);
  // Back from signing in, the boxes hold what they held when the player left (DRAFT), not the last game reviewed.
  const [log, setLog] = useState(() => draft?.log ?? initialLog);
  const [deck, setDeck] = useState(() => draft?.deck ?? initialDeck);
  useEffect(() => { if (draft) dropDraft(); }, []);
  useEffect(() => {
    if (!boxesRef) return;
    boxesRef.current = { log, deck };
    return () => { boxesRef.current = undefined; };
  }, [boxesRef, log, deck]);
  const [source, setSource] = useState<Source>('manual');
  // A date picked for one log doesn't carry over to another pasted log.
  const [picked, setPicked] = useState<{ log: string; date: string }>();
  const pickedDate = picked?.log === hashLog(log) ? picked.date : undefined;
  const playedOn = isDate(pickedDate) ? pickedDate : undefined;
  // Editing the log (or loading another) clears the error about the old one.
  const failed = error && error.log === log ? error.text : undefined;
  // The deck list is required: the review counts what the user could still draw, and which cards are Prize cards, from it.
  const deckOk = parseDecklist(deck).length > 0;
  const ready = !!log.trim() && deckOk;
  const paste = async () => {
    try { setLog(await navigator.clipboard.readText()); } catch { /* clipboard blocked; user can paste manually */ }
  };
  return (
    <main className="review-screen home">
      <SiteBar title={<b>Home</b>} sub={<span className="muted"> · review a battle log</span>} />
      <div className="paste">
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
          {deckOk
            ? <p>Got your log and deck list! Tap <b>Review game</b> and I'll walk you through it, turn by turn.</p>
            : <p>Got your log! Now paste your deck list below. I need it to know which cards you could still draw and which are in your Prizes.</p>}
        </RotomSays>
      ) : (
        <RotomSays mood="joyous">
          <p>Paste a battle log from Pokémon TCG Live to replay the game, see what your opponent showed, and find the turns where a better line existed.</p>
          <p>In TCG Live, open the <b>Battle Log</b> after a match and tap export. No log handy? Load the sample game.</p>
        </RotomSays>
      )}
      <label className="field">
        <span>Battle log</span>
        <textarea ref={logBox} value={log} onChange={e => setLog(e.target.value)} placeholder={'In TCG Live: after a match, open Battle Log and tap the export button. Then paste here.\n\nTurn # 1 - YourName\'s Turn\nYourName drew Nest Ball.\n...'} rows={9} spellCheck={false} />
      </label>
      <div className="row gap wrap">
        <button className="btn ghost" onClick={paste}>Paste from clipboard</button>
        {/* The box keeps the last log reviewed; this empties it for the next game (and leaves the deck list). */}
        <button className="btn ghost" disabled={!log} aria-label="Clear the battle log" onClick={() => { setLog(''); logBox.current?.focus(); }}>Clear</button>
        <button className="btn ghost" onClick={() => { setLog(DEMO_LOG); setDeck(DEMO_DECKLIST); }}>Load sample game</button>
      </div>
      <label className="field">
        <span>Your deck list</span>
        <textarea ref={deckBox} value={deck} onChange={e => setDeck(e.target.value)} autoFocus={openDeck} required aria-invalid={!!deck.trim() && !deckOk} placeholder={'Export from TCG Live deck builder, e.g.\nPokémon: 16\n4 Ralts SVI 84\n...'} rows={6} spellCheck={false} />
      </label>
      <div className="row gap wrap">
        {/* Empties the deck list for a different deck, as Clear above does for the log (the log stays). */}
        <button className="btn ghost" disabled={!deck} aria-label="Clear the deck list" onClick={() => { setDeck(''); deckBox.current?.focus(); }}>Clear</button>
      </div>
      {decks && <DeckPicker {...decks} list={deck} onPick={setDeck} />}
      {deck.trim() && !deckOk && <p className="error">I can't read any cards in that deck list. Copy it with the export button in TCG Live's deck builder.</p>}
      {/* Also by the buttons, so the error shows where the user tapped even when Rotom's box is scrolled away. */}
      {failed && <p className="error">{failed}</p>}
      <button className="btn primary block" disabled={!ready} onClick={() => onAnalyze(log, deck, playedOn)}>Review game</button>
      <div className="row gap wrap">
        <button className="btn" disabled={!ready} onClick={() => onSave(log, deck, source, playedOn)}>Save to battle logs</button>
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
  // What's in the home page's boxes while it shows, so leaving to sign in can keep it (DRAFT).
  const boxesRef = useRef<Boxes>(undefined);
  const [swap, setSwap] = useState(false);
  // The page comes from the address bar (see router.ts).
  const route = useRoute();
  const routePath = pathOf(route);
  const [openDeck, setOpenDeck] = useState(false);
  // This browser's library. Signed in, the account's library (below) is shown instead, and this one is left as it is.
  const [local, setLocal] = useState(() => ({ games: loadGames(store), labels: loadLabels(store) }));
  // "This seems wrong" reports stay in this browser, signed in or not (ops#83): the database has no place for them.
  const [reports, setReports] = useState<ReportRecord[]>(() => loadReports(store));
  // The box keeps what was typed; everything else uses the trimmed name.
  const [labelerInput, setLabeler] = useState(() => store.getItem(KEYS.labeler) || 'me');
  const labeler = labelerInput.trim() || 'me';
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
    setLog(toLoad.log); setDeck(toLoad.deck); setSwap(toLoad.swap); setStartPage({ page: 'summary' });
  }
  // Signed in (say, by a link opened in another tab), or with no accounts set up, the sign-in page gives way to the home page.
  // A page that sent the player here (a shared hand-check link) gets them back.
  useEffect(() => { if (route.name === 'signin' && (!cloud || userId)) navigate((userId && takeReturnAfterSignIn()) || PATHS.home, { replace: true }); }, [route.name, userId]);
  // Loading another game (from the battle logs, a link, a review) drops the draft: the boxes should show that game.
  const loadedRef = useRef(`${log}\0${deck}`);
  useEffect(() => {
    const k = `${log}\0${deck}`;
    if (k === loadedRef.current) return;
    loadedRef.current = k;
    dropDraft();
  }, [log, deck]);
  /** Goes to sign in, keeping what's in the home page's boxes, if it's showing, for when the player comes back. */
  const goSignIn = () => {
    const d = boxesRef.current;
    if (d) keepDraft(d); // empty boxes too: a player who cleared them gets them back empty
    navigate(PATHS.signin);
  };
  useEffect(() => {
    const names: Record<string, string> = { battlelogs: 'Battle logs', stats: 'Stats', reviewer: 'Reviewer', game: 'Review', about: 'About', signin: 'Sign in', calibrate: 'Calibrate', handcheck: 'Hand-check', admin: 'Admin', pool: 'Shared games', notfound: 'Not found' };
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
    // The account's game summaries leave this device with it (they'd otherwise go on the next battle logs visit).
    void forgetSummaries([]);
    setRemote(null); saver.reset();
    setMessage(undefined);
  };
  // The account button in every top bar: signed in or out, and what it offers.
  const accountState: AccountState = cloud
    ? { signedIn: !!userId, email: session?.user.email, loading: account === 'loading', unsaved, onRetry: () => { saver.retry(); }, onSignIn: goSignIn, onSignOut: signOut }
    : null;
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
  // Saved deck lists, for the account they belong to, or why they didn't load (shown in the deck row, with a retry,
  // rather than as the page's note: that belongs to the games, whose errors matter more).
  const [decksOf, setDecksOf] = useState<{ uid: string; decks: SavedDeck[] } | { uid: string; error: string }>();
  const [deckTries, setDeckTries] = useState(0);
  const savedDecks = decksOf && decksOf.uid === userId ? ('error' in decksOf ? { error: decksOf.error } : decksOf.decks) : undefined;
  useEffect(() => {
    if (!cloud || !userId) return;
    let live = true;
    loadDecks(cloud).then(r => { if (live) setDecksOf('error' in r ? { uid: userId, error: r.error } : { uid: userId, decks: r }); });
    return () => { live = false; };
  }, [userId, deckTries]);
  /** The account's decks after a save or delete, if they're the ones loaded. */
  const changeDecks = (f: (d: SavedDeck[]) => SavedDeck[]) =>
    setDecksOf(p => (p && p.uid === userId && 'decks' in p ? { uid: p.uid, decks: f(p.decks) } : p));
  const deckActions: React.ComponentProps<typeof PasteScreen>['decks'] = cloud ? {
    decks: !userId ? 'signed-out' : savedDecks ?? 'loading',
    user: userId,
    onSignIn: goSignIn,
    // Back to loading, then load again.
    onRetry: () => { setDecksOf(undefined); setDeckTries(t => t + 1); },
    onSave: async (name, list) => {
      if (!cloud || !userId) return 'Sign in to save decks.';
      const d = { name, list, updatedAt: new Date().toISOString() };
      const err = await saveDeck(cloud, userId, d);
      if (!err) changeDecks(x => upsertDeck(x, d));
      return err;
    },
    onDelete: async name => {
      if (!cloud || !userId) return 'Sign in to delete decks.';
      const err = await deleteDeck(cloud, userId, name);
      if (!err) changeDecks(x => x.filter(d => d.name !== name));
      return err;
    },
  } : undefined;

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

  // Whether the player is an admin: only what the menu and the admin page show. Row-level security is the gate.
  const [adminOf, setAdminOf] = useState<{ uid: string; is: boolean }>();
  const admin = userId && adminOf?.uid === userId ? adminOf.is : undefined;
  useEffect(() => {
    if (!cloud || !userId) return;
    let live = true;
    isAdmin(cloud).then(is => { if (live) setAdminOf({ uid: userId, is }); });
    return () => { live = false; };
  }, [userId]);
  /**
   * Starting to label one of your games: 1 time in 10, a trusted labeler with gold turns left is offered a gold game,
   * so drift shows up after calibration (docs/training-pool-plan.md, "Ongoing checks"). The note shows on `path`.
   */
  const maybeOfferRecheck = (path: string) => {
    const roll = Math.random();
    if (!cloud || !userId || roll >= RECHECK_ODDS) return;
    loadCalibration(cloud, userId).then(r => {
      if ('error' in r) return;
      const p = progress(readGold(r.games), answersBy(r.answers));
      if (!offerRecheck(r.tiers, p.total - p.done, roll)) return;
      // Only into an empty slot: a note already showing there (a label that didn't save) matters more than this one.
      const text = `Time for a calibration check: there are ${p.total - p.done} gold turns you haven't labeled. Open Calibrate from the menu when you have a moment.`;
      setNote(n => (n && (n.path === '*' || n.path === path) ? n : { text, path }));
    }, () => {});
  };

  // Every game opens with Rotom asking for ratings (GameScreen's labelMode), so opening one, from the library or an address, is when a
  // calibration check may be offered. It's worked out once per game opened.
  useEffect(() => {
    if (route.name === 'game' && gameId && wanted === gameId) maybeOfferRecheck(routePath);
    // Only when the game changes: not on every render, which would roll the 1-in-10 chance again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.name, gameId]);

  // Turns the player had shown to them unrated ("Just tell me what you found", "Just show me everything"). Kept on this
  // device, so they aren't asked for a "blind" rating of an answer they've seen, even after a reload.
  const [seen, setSeen] = useState<SeenTurns>(() => loadSeen(store));
  const peekKey = seenKey(gameId, swap, labeler);

  const labelsBySeq = useMemo(
    () => new Map(labels.filter(l => l.gameId === gameId && l.labeler === labeler).map(l => [l.seq, l])),
    [labels, gameId, labeler],
  );

  // The player's track record of calls against the engine, for Rotom to cheer runs of agreement.
  const record = useMemo(() => callRecord(labels.filter(l => l.labeler === labeler)), [labels, labeler]);
  const gameXp = useMemo(() => gameCallXp(labels.filter(l => l.labeler === labeler), gameId), [labels, labeler, gameId]);
  // The player's EXP from games, as the profile last worked it out (kept per device), for the level shown after a call.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const skillXp = useMemo(() => loadSkillExp(store), [route.name, record]);

  const openGame = (id: string, label: boolean, seq?: number) => {
    const g = games.find(x => x.id === id);
    if (!g) return;
    // A turn opened from Stats opens that turn's page; labeling opens the first unlabeled turn; reviewing starts at the summary.
    setLog(g.log); setDeck(g.deck); setSwap(g.swap); setStartPage(seq !== undefined ? { page: 'turn', seq } : label ? { page: 'label' } : { page: 'summary' });
    navigate(gamePath(hashLog(g.log)));
  };

  const saveLabel = (r: TurnReview, input: LabelInput) => {
    if (!result || 'error' in result) return;
    // Labeling a game that isn't in the library yet saves it, as a game the user played.
    const g = games.some(x => x.id === gameId) ? games : upsertGame(games, gameRecord(result, log, deck, swap, 'manual', chooseDate(pendingDate)));
    const { call, ...given } = input;
    const rec: LabelRecord = {
      gameId, seq: r.seq, turn: r.turn, labeler, ...given, at: new Date().toISOString(),
      engine: { label: r.label, gap: r.gap, version: ENGINE_VERSION, ...(call ? { call } : {}) },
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

  const keepReports = (next: ReportRecord[]) => {
    setReports(next);
    const err = saveReports(store, next);
    if (err) setMessage(err);
  };
  const reporting: Reports | null = result && !('error' in result) ? {
    gameId, reports,
    save: r => {
      // Like labeling, reporting on a game that isn't in the library yet saves it, so the export can carry the report.
      if (!games.some(x => x.id === gameId)) commit(upsertGame(games, gameRecord(result, log, deck, swap, 'manual', chooseDate(pendingDate))), labels);
      keepReports(upsertReport(reports, r));
    },
    remove: r => keepReports(reports.filter(x => reportKey(x) !== reportKey(r))),
  } : null;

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
            savedDecks={Array.isArray(savedDecks) ? savedDecks : undefined}
            games={games} labels={labels} labeler={labelerInput} onLabeler={n => setLabeler(n.slice(0, IMPORT_LIMITS.labelerChars))}
            message={message} bytes={storageBytes(games, labels)}
            signedIn={!!userId} browserOnly={browserOnly.length} onAddBrowser={addBrowserGames}
            pool={cloud && userId ? { shares, onShare: (g, a, m) => shareGame(a, g, m), onWithdraw: withdrawGame } : undefined}
            onOpen={(id, label) => openGame(id, label)}
            onPlayedOn={(id, date) => commit(setPlayedOn(games, id, date), labels)}
            onExport={() => download(`battle-review-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(exportBundle(games, labels, undefined, reports), null, 1))}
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
                keepReports(importReports(reports, data, fit.games));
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
            <ReportsContext.Provider key={gameId} value={reporting}>
            <GameScreen
              key={`${gameId}-${swap}-${deck.length}-${startPage.page}-${startPage.seq ?? ''}`} a={result} deck={deck}
              orderJob={{ log, deck, swap }}
              initial={startPage}
              onSwap={() => { setSwap(!swap); resync(log, deck, !swap); }}
              onEditDeck={() => { setOpenDeck(true); navigate(PATHS.home); }}
              labelMode canReveal record={record} gameXp={gameXp} skillXp={skillXp}
              peeked={new Set(seen[peekKey] ?? [])} onPeek={seqs => setSeen(addSeen(store, seen, peekKey, seqs))} labels={labelsBySeq} onSaveLabel={saveLabel}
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
            </ReportsContext.Provider>
          );
        }
        return <GameMissing loading={account === 'loading'} error={wanted === gameId && result && 'error' in result ? result.error : undefined} footer={footer()} />;
      case 'calibrate':
        return <CalibratePage c={cloud} userId={userId} id={route.id} onDownload={download} footer={footer} />;
      case 'handcheck':
        return <HandCheckPage c={cloud} userId={userId} admin={admin} set={route.id} footer={footer} />;
      case 'admin':
        return (
          <AdminPage c={cloud} userId={userId} admin={admin} id={route.id} games={games} labels={labels} labeler={labeler}
            libraryReady={account === 'ready'} footer={footer} />
        );
      case 'pool':
        return <PoolQueuePage c={cloud} userId={userId} admin={admin} id={route.id} footer={footer} />;
      case 'notfound':
        return <NotFound path={route.path} footer={footer()} />;
      default:
    }
    return (
      <PasteScreen
        initialLog={log} initialDeck={deck} boxesRef={boxesRef} openDeck={openDeck} libraryCount={games.length} notice={message}
        decks={deckActions}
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
    <SiteMenu current={sectionOf(route)} page={routePath} signedIn={!!cloud && !!userId} admin={!!admin}>
      <Announce text={message} />
      <AccountContext.Provider value={accountState}>{screen()}</AccountContext.Provider>
    </SiteMenu>
  );
}
