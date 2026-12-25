// /admin (docs/training-pool-plan.md, parts 3 and 5): for the site's admins. Part 3 is the gold set: the admin adds
// games from their own battle logs (anonymised), labels each one blind at /admin/gold/<id>, writes a note, and retires
// games. The queue of shared games is /admin/pool (PoolQueue.tsx); the pool fit (part 5) comes later. Row-level security is the real gate: for anyone
// else, the database returns nothing and refuses every change.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { addCalibrationAnswers, addGoldGame, deleteGoldGame, loadCalibration, loadGoldSet, saveGoldLabels, updateGoldGame } from '../cloud';
import {
  aiAnswersFrom, goldCode, goldState, labelMap, modelsUsed, progress, readGold,
  type AdminGoldGame, type CalibrationAnswer, type GoldLabel,
} from '../calibration';
import { GOLD_TARGET, MAX_CALIBRATION_MODELS, TIERS } from '../engine/pool';
import { tryAnalyze } from '../engine/analyze';
import { anonymiseForPool, logKey, poolModel } from '../share';
import { afterVerdict, isAiLabeler, localDate, type GameRecord, type LabelRecord } from '../library';
import { PATHS, goldPath, linkProps, navigate } from '../router';
import { GameScreen } from './Game';
import { RotomSays } from './Rotom';
import { SiteBar } from './SiteNav';
import { GoldTitle } from './Calibrate';
import { AdminTabs } from './PoolQueue';

type Data = { uid: string; games: AdminGoldGame[]; labels: GoldLabel[] } | { uid: string; error: string };

export function AdminPage({ c, userId, admin, id, games, labels, labeler, libraryReady, footer }: {
  c: SupabaseClient | null; userId?: string;
  /** Whether the player is an admin: undefined while that's being checked. */
  admin?: boolean;
  /** The gold game being labeled, or none for the gold set. */
  id?: string;
  /** The admin's own battle logs and labels, which gold games are made from. */
  games: GameRecord[]; labels: LabelRecord[]; labeler: string; libraryReady: boolean;
  footer: (note?: ReactNode) => ReactNode;
}) {
  const [data, setData] = useState<Data>();
  const [message, setMessage] = useState<string>();
  /** AI calibration answers that didn't save as their gold game went in, kept so they can be tried again. */
  const [retryAi, setRetryAi] = useState<{ goldGameId: string; rows: CalibrationAnswer[]; error: string }>();
  const [retrying, setRetrying] = useState(false);
  const mine = data && data.uid === userId ? data : undefined;
  const reload = async () => {
    if (!c || !userId) return;
    const r = await loadGoldSet(c, userId);
    setData({ uid: userId, ...r });
  };
  useEffect(() => {
    if (!c || !userId || !admin) return;
    let live = true;
    loadGoldSet(c, userId).then(r => { if (live) setData({ uid: userId, ...r }); });
    return () => { live = false; };
  }, [c, userId, admin]);
  const ok = mine && !('error' in mine) ? mine : undefined;
  const goldGames = ok?.games;
  const gold = useMemo(() => (goldGames ? readGold(goldGames) : []), [goldGames]);

  const shell = (body: ReactNode) => (
    <main className="review-screen admin-screen">
      <SiteBar title={<b>Admin</b>} sub={<span className="muted"> · the gold set</span>} />
      <section className="page">{body}</section>
      {footer()}
    </main>
  );
  if (!c || !userId || admin === false) {
    return shell(<RotomSays mood="surprised" title={<h1 className="page-title">Admins only</h1>}><p>This page is for the site's admins.</p></RotomSays>);
  }
  if (admin === undefined || !mine) return shell(<RotomSays title={<h1 className="page-title">Loading…</h1>}><p>Fetching the gold set. One moment!</p></RotomSays>);
  if ('error' in mine) return shell(<RotomSays mood="dizzy" title={<h1 className="page-title">Admin</h1>}><p className="error-text">{mine.error}</p></RotomSays>);
  const goldLabels = mine.labels;

  if (id) {
    const g = gold.find(x => x.game.id === id);
    if (!g || 'error' in g) {
      return shell(
        <>
          <RotomSays mood="surprised" title={<h1 className="page-title">Gold game not found</h1>}>
            <p>{g && 'error' in g ? `This gold game doesn't read: ${g.error}` : "There's no gold game at this address."}</p>
          </RotomSays>
          <div className="row gap wrap"><a className="btn" {...linkProps(PATHS.admin)}>The gold set</a></div>
        </>,
      );
    }
    const { a } = g;
    const mineHere = a.reviews.flatMap(r => goldLabels.filter(x => x.goldGameId === id && x.seq === r.seq));
    const state = goldState({ turns: a.reviews.length, labeled: mineHere.length, rated: mineHere.filter(x => x.label !== 'Unsure').length, active: g.game.active });
    return (
      <GameScreen
        key={id} a={a} deck={g.game.deck} initial={{ page: 'label' }}
        labelMode labels={labelMap(a, id, goldLabels, 'gold')} labelOpts={{ betterLine: false }}
        onSaveLabel={(r, input) => {
          const row: GoldLabel = { goldGameId: id, seq: r.seq, turn: r.turn, label: input.label, confidence: input.confidence, at: new Date().toISOString() };
          // Shown at once; if the save fails, this turn goes back to the label it had.
          const prev = goldLabels.find(x => x.goldGameId === id && x.seq === r.seq);
          const put = (f: (l: GoldLabel[]) => GoldLabel[]) => setData(d => (d && !('error' in d) && d.uid === userId ? { ...d, labels: f(d.labels) } : d));
          const others = (l: GoldLabel[]) => l.filter(x => !(x.goldGameId === id && x.seq === r.seq));
          put(l => [...others(l), row]);
          saveGoldLabels(c, userId, [row]).then(err => { if (err) { put(l => [...others(l), ...(prev ? [prev] : [])]); setMessage(err); } });
        }}
        message={message} onDismiss={() => setMessage(undefined)} footer={footer}
        topNote={
          <RotomSays mood="determined">
            <p><b>Gold labels, <GoldTitle g={g} />{g.game.active ? '' : ' (retired)'}.</b> Rate PlayerMe's turns blind. Players never see these labels: their answers are compared with them.</p>
            <p className="small">
              <b>{state.text}.</b>{' '}
              {state.done
                ? `Add another from the gold set, until it has about ${GOLD_TARGET.games} games and ${GOLD_TARGET.turns} labeled turns.`
                : 'Each label saves as you go, and you can stop and come back.'}
            </p>
            <div className="rotom-actions">
              <a className={`btn small ${state.done ? 'primary' : 'ghost'}`} {...linkProps(PATHS.admin)}>The gold set</a>
            </div>
          </RotomSays>
        }
      />
    );
  }

  const active = gold.filter(g => g.game.active);
  const done = progress(active, goldLabels.map(l => ({ ...l, kind: 'person' as const, model: '' })));
  return shell(
    <>
      <AdminTabs on="gold" />
      <RotomSays mood="inspired" title={<h1 className="page-title">The gold set</h1>}>
        <p>Players calibrate by labeling these games blind, and their labels are compared with yours to set their tier.
          Aim for about {GOLD_TARGET.games} games and {GOLD_TARGET.turns} or more of your labeled turns.</p>
        <p>Every signed-in player can read an active gold game (anonymised, without your note), so gold games come from
          your own battle logs only. Players who share a game were told that other players can't see it.</p>
      </RotomSays>
      <div className="card">
        <div className="card-title">Progress</div>
        <p className="small">
          <b>{active.length}</b> active gold game{active.length === 1 ? '' : 's'} of about {GOLD_TARGET.games}.
          {' '}<b>{done.rated}</b> of your labeled turns count (not Unsure), of {GOLD_TARGET.turns} or more; {done.done} of {done.total} turns labeled.
        </p>
      </div>
      <GoldSteps games={active.length} rated={done.rated} labeled={done.done} total={done.total} />
      {message && <p className="callout small" role="alert">{message}</p>}
      {retryAi && (
        <div className="callout small" role="alert">
          <p>The AI labels for gold game {goldCode(retryAi.goldGameId)} weren't saved as calibration answers: {retryAi.error}.</p>
          <div className="row gap wrap">
            <button className="btn small primary" disabled={retrying} onClick={async () => {
              setRetrying(true);
              const err = await addCalibrationAnswers(c, userId, retryAi.rows, 'admin');
              setRetrying(false);
              setRetryAi(err ? { ...retryAi, error: err } : undefined);
            }}>{retrying ? 'Saving…' : 'Try again'}</button>
            <button className="btn small ghost" disabled={retrying} onClick={() => setRetryAi(undefined)}>Dismiss</button>
          </div>
        </div>
      )}
      <h2 className="section-title">Gold games</h2>
      {gold.length ? (
        <table className="gold-table">
          <thead>
            <tr><th>Game</th><th>Decks</th><th>Progress</th><th>Added</th><th>Note <span className="muted">(admins only)</span></th><th>Actions</th></tr>
          </thead>
          <tbody>
          {gold.map(g => {
            const seqs = new Set('a' in g ? g.a.reviews.map(r => r.seq) : []);
            const here = goldLabels.filter(l => l.goldGameId === g.game.id && seqs.has(l.seq));
            return <GoldRow key={g.game.id} g={g.game}
              decks={'a' in g ? `${g.a.userDeck || 'PlayerMe'} vs ${g.a.oppDeck || 'PlayerOpp'}` : '–'} readError={'error' in g ? g.error : undefined}
              state={goldState({ turns: seqs.size, labeled: here.length, rated: here.filter(l => l.label !== 'Unsure').length, active: g.game.active })}
              onChange={async ch => { const err = await updateGoldGame(c, g.game.id, ch); if (!err) await reload(); return err; }}
              onDelete={async () => { const err = await deleteGoldGame(c, g.game.id); if (!err) await reload(); return err; }} />;
          })}
          </tbody>
        </table>
      ) : <p className="muted">No gold games yet. Add one from your battle logs below.</p>}
      <AddGold games={games} labels={labels} labeler={labeler} ready={libraryReady} gold={mine.games}
        usedModels={async () => {
          const r = await loadCalibration(c, userId);
          return 'error' in r ? r : modelsUsed(r.answers);
        }}
        onAdd={async (g, l, ai) => {
          const r = await addGoldGame(c, userId, g, l);
          if (!('id' in r)) return { error: r.error, added: false };
          // A game that went in is listed (and its key known) even if its labels didn't.
          await reload();
          const problems = r.error ? [r.error] : [];
          // The AI answers go in whether or not the gold labels did: they don't depend on each other.
          if (ai.length) {
            const rows = ai.map(x => ({ ...x, goldGameId: r.id }));
            const err = await addCalibrationAnswers(c, userId, rows, 'admin');
            if (err) {
              setRetryAi({ goldGameId: r.id, rows, error: err });
              problems.push('Its AI labels weren\'t saved as calibration answers: try again from the note above the gold games.');
            } else if (r.error) problems.push('Its AI labels were saved as calibration answers.');
          }
          if (problems.length) return { error: problems.join(' '), added: true };
          navigate(goldPath(r.id));
          return { error: null, added: true };
        }} />
    </>,
  );
}

/** One gold game, a row of the table (a card on a narrow screen): its labels so far, its note, and Label, Retire (or Bring back) and Delete. */
function GoldRow({ g, decks, state, readError, onChange, onDelete }: {
  g: AdminGoldGame; decks: string; state: { done: boolean; text: string }; readError?: string;
  onChange: (ch: { note?: string | null; active?: boolean }) => Promise<string | null>; onDelete: () => Promise<string | null>;
}) {
  const [note, setNote] = useState(g.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async (f: () => Promise<string | null>) => {
    setBusy(true); setError(undefined);
    const err = await f().catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
    setBusy(false);
    if (err) setError(err);
  };
  return (
    <tr className="gold-row">
      <td className="gold-code">Gold game {goldCode(g.id)}{!g.active && <span className="muted"> · retired</span>}</td>
      <td>{decks}</td>
      <td className="muted">{readError ? `Doesn't read: ${readError}` : state.text}</td>
      <td className="muted gold-added"><span className="gold-narrow">Added </span>{localDate(new Date(g.createdAt))}</td>
      <td className="gold-note">
        <label className="field small-field">
          <span className="gold-narrow">Note <span className="muted">(admins only)</span></span>
          <textarea rows={2} value={note} maxLength={2000} aria-label={`Note on gold game ${goldCode(g.id)}`} onChange={e => setNote(e.target.value)} />
        </label>
        {note !== (g.note ?? '') && (
          <button className="btn small" disabled={busy} onClick={() => run(() => onChange({ note: note.trim() || null }))}>Save note</button>
        )}
      </td>
      <td className="gold-actions">
        <div className="row gap wrap">
          {!readError && <a className={`btn small ${state.done ? 'ghost' : 'primary'}`} {...linkProps(goldPath(g.id))}>Label</a>}
          <button className="btn small ghost" disabled={busy} onClick={() => run(() => onChange({ active: !g.active }))}>{g.active ? 'Retire' : 'Bring back'}</button>
          <button className="btn small ghost" disabled={busy} onClick={() => {
            if (confirm('Delete this gold game and your gold labels on it? This can\'t be undone.')) run(onDelete);
          }}>Delete</button>
        </div>
        {error && <p className="callout small" role="alert">{error}</p>}
      </td>
    </tr>
  );
}

/** Adds one of the admin's own games to the gold set, anonymised, optionally with their labels on it from the library. */
function AddGold({ games, labels, labeler, ready, gold, usedModels, onAdd }: {
  games: GameRecord[]; labels: LabelRecord[]; labeler: string; ready: boolean; gold: AdminGoldGame[];
  /** The AI model names this account has calibrated already (each account may calibrate at most 3). */
  usedModels: () => Promise<string[] | { error: string }>;
  /** Adds the game; `added` says whether it went in, even when something after it (its labels) failed. */
  onAdd: (g: { log: string; deck: string; note: string }, labels: Omit<GoldLabel, 'goldGameId'>[], ai: Omit<CalibrationAnswer, 'goldGameId'>[]) => Promise<{ error: string | null; added: boolean }>;
}) {
  const sorted = useMemo(
    () => [...games].sort((a, b) => (b.playedOn ?? '').localeCompare(a.playedOn ?? '') || (b.addedAt ?? '').localeCompare(a.addedAt ?? '')),
    [games],
  );
  const [pick, setPick] = useState('');
  const [note, setNote] = useState('');
  const [copy, setCopy] = useState(false);
  /** The AI labeler names whose labels on the game go in as that model's calibration answers. */
  const [aiPick, setAiPick] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // The gold games' keys, so a game already in the set isn't added twice (by log, whichever names it has).
  const [keys, setKeys] = useState<Set<string>>();
  useEffect(() => {
    let live = true;
    Promise.all(gold.map(g => logKey(g.log))).then(k => { if (live) setKeys(new Set(k.filter((x): x is string => !!x))); }, () => {});
    return () => { live = false; };
  }, [gold]);
  const game = sorted.find(g => g.id === pick);
  const person = isAiLabeler(labeler) ? undefined : labeler;
  const own = game && person ? labels.filter(l => l.gameId === game.id && l.labeler === person && !afterVerdict(l)) : [];
  // The game's AI labels, by labeler name, with the model name calibration files them under.
  const aiLabelers = game
    ? [...new Set(labels.filter(l => l.gameId === game.id && isAiLabeler(l.labeler)).map(l => l.labeler))].sort()
      .map(name => ({ name, model: poolModel(name), n: labels.filter(l => l.gameId === game.id && l.labeler === name).length }))
    : [];

  const add = async () => {
    if (!game) return;
    setBusy(true); setError(undefined);
    const err = await (async () => {
      const a = tryAnalyze(game.log, game.deck, game.swap);
      if ('error' in a) return `This game doesn't read: ${a.error}`;
      const anon = anonymiseForPool(a, game, 'made a gold game');
      if ('error' in anon) return anon.error;
      const k = await logKey(anon.log);
      if (!k || !keys) return 'Your browser can\'t check whether this game is in the gold set already (it needs a page served over https).';
      if (keys.has(k)) return 'This game is in the gold set already.';
      const seqs = new Set(a.reviews.map(r => r.seq));
      const l = copy ? own.filter(x => seqs.has(x.seq)).map(x => ({ seq: x.seq, turn: x.turn, label: x.label, confidence: x.confidence, at: x.at })) : [];
      // Every check on the AI answers runs before the game goes in, so a refusal leaves nothing half done.
      let ai: Omit<CalibrationAnswer, 'goldGameId'>[] = [];
      if (aiPick.length) {
        const used = await usedModels();
        if ('error' in used) return used.error;
        const r = aiAnswersFrom(labels, game.id, seqs, aiPick, used);
        if ('error' in r) return r.error;
        ai = r.rows;
      }
      const r = await onAdd({ log: anon.log, deck: anon.deck, note }, l, ai);
      // Once the game is in, the form starts again (adding it twice is refused), and any problem stays shown.
      if (r.added) { setPick(''); setNote(''); setCopy(false); setAiPick([]); }
      return r.error;
    })().catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
    setBusy(false);
    setError(err ?? undefined);
  };

  return (
    <div className="card">
      <div className="card-title">Add a gold game</div>
      {!ready ? <p className="muted small">Your battle logs are loading…</p> : !games.length ? (
        <p className="muted small">Your battle logs are empty. Save a game you played first.</p>
      ) : (
        <>
          <p className="small">Pick one of your games. Its log goes in with both names taken out (you become PlayerMe), and you label it blind next.</p>
          <select value={pick} onChange={e => { setPick(e.target.value); setCopy(false); setAiPick([]); setError(undefined); }} aria-label="Game to add to the gold set">
            <option value="">Choose a game…</option>
            {sorted.map(g => (
              <option key={g.id} value={g.id}>{g.userDeck || g.user} vs {g.oppDeck || g.opponent} · {g.playedOn ?? (g.addedAt ? localDate(new Date(g.addedAt)) : 'no date')} · {g.turns} turns</option>
            ))}
          </select>
          <label className="field small-field">
            <span>Note <span className="muted">(optional, admins only)</span></span>
            <textarea rows={2} value={note} maxLength={2000} onChange={e => setNote(e.target.value)} placeholder="e.g. T4 is the turn that matters" />
          </label>
          {own.length > 0 && (
            <label className="row gap small">
              <input type="checkbox" checked={copy} onChange={e => setCopy(e.target.checked)} />
              Copy my {own.length} label{own.length === 1 ? '' : 's'} on this game (“{person}”) as gold labels. Only if you labeled it blind, before seeing the engine's view or any AI labels on it.
            </label>
          )}
          {aiLabelers.length > 0 && (
            <div className="small">
              <p>This game also has AI labels. They can't be gold labels (gold is your own answer key, which AI models are
                scored against too), but they can go in as each model's <b>calibration answers</b>, so the model starts
                earning its own tier from your gold labels. Answers are final, and one account can calibrate at most {MAX_CALIBRATION_MODELS} model names.
                Only tick a model if your gold labels on this game are your own blind view, made before you read its labels:
                otherwise it's scored against an answer key it shaped.</p>
              {aiLabelers.map(x => (
                <label key={x.name} className="row gap small">
                  <input type="checkbox" disabled={!x.model} checked={aiPick.includes(x.name)}
                    onChange={e => setAiPick(p => (e.target.checked ? [...p, x.name] : p.filter(y => y !== x.name)))} />
                  {x.model
                    ? <>Save the {x.n} label{x.n === 1 ? '' : 's'} from “{x.name}” as calibration answers for <b>{x.model}</b></>
                    : <>“{x.name}” ({x.n} labels) can't be used as a model name in calibration</>}
                </label>
              ))}
            </div>
          )}
          <div className="row gap wrap">
            <button className="btn small primary" disabled={busy || !game} onClick={add}>{busy ? 'Adding…' : 'Add to the gold set'}</button>
          </div>
          {error && <p className="callout small" role="alert">{error}</p>}
        </>
      )}
    </div>
  );
}

/** What happens after a game goes into the gold set, step by step, with where the set is now. */
export function GoldSteps({ games, rated, labeled, total }: { games: number; rated: number; labeled: number; total: number }) {
  const step = (done: boolean, body: ReactNode) => <li className={done ? 'muted' : undefined}>{done ? '✓ ' : ''}{body}</li>;
  const enough = games >= GOLD_TARGET.games && rated >= GOLD_TARGET.turns;
  return (
    <div className="card">
      <div className="card-title">What happens next</div>
      <ol className="small consent">
        {step(games > 0, <><b>Add a game</b> from your battle logs (below). It's active at once: players can open it on their Calibrate page straight away.</>)}
        {step(total > 0 && labeled >= total, <><b>Label every turn of it blind</b> (Label on its row). Each label saves as you go. Players' answers on a turn count once your label on it exists, whenever they gave them.{total > labeled ? ` ${total - labeled} turns left across your games.` : ''}</>)}
        {step(enough, <><b>Grow the set</b> to about {GOLD_TARGET.games} games and {GOLD_TARGET.turns} labeled turns, so a labeler's tier rests on enough turns. Now: {games} games, {rated} turns.</>)}
        <li><b>The hourly check compares.</b> Each player's (and AI model's) answers are scored against your labels. After {TIERS.minTurns} comparable turns they're trusted or demoted, and a trusted labeler's shared games can be approved. Your own labels are trusted as soon as you have gold labels, so your shared games can pass then.</li>
        <li><b>See the results</b> under Shared games: each game's status and the check's reason. Retire a gold game (rather than delete it) once players have answered it.</li>
      </ol>
    </div>
  );
}
