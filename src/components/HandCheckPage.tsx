// /handcheck: signed-in players rate chosen turns blind, then say whether they agree with the engine's rating
// (src/handcheck/HandCheck.tsx). The turns and their games' logs live in the database (handcheck_turns), loaded by an
// admin from this page, so the logs never go in the repo. Answers go to handcheck_answers; admins see everyone's here.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  addHandcheckTurns, loadHandcheck, loadHandcheckAll, saveHandcheckAnswer, saveHandcheckReviewer, setHandcheckTurnActive,
  type HandcheckAnswerRow, type HandcheckReviewerRow, type HandcheckTurnRow,
} from '../cloud';
import { HandCheck, Intro, type Store, type Turn } from '../handcheck/HandCheck';
import { cutBytes, docId, type Ans } from '../handcheck/saving';
import { readTurnsFile, scoreReviewers, setNameFor } from '../handcheck/admin';
import { localDate } from '../library';
import { PATHS, handcheckPath, linkProps, navigate, pathOf, returnAfterSignIn } from '../router';
import { RotomSays } from './Rotom';
import { SiteBar } from './SiteNav';
import { useBarHeight } from '../useBarHeight';
import '../handcheck/handcheck.css';

type Loaded = { uid: string; turns: HandcheckTurnRow[]; answers: HandcheckAnswerRow[]; me?: HandcheckReviewerRow } | { uid: string; error: string };

/** A saved answer as the page keeps it. */
const toAns = (r: HandcheckAnswerRow, t: HandcheckTurnRow): Ans => ({
  key: `${t.game}#${t.seq}`, n: t.n, blind: r.blind, agree: r.agree ?? undefined, note: r.note || undefined,
  engine: r.engine, engineVersion: r.engine_version, ts: Number(r.ts),
});

/** Answers saved to the player's account: the turns of one set, by their id in the answers. */
function accountStore(c: SupabaseClient, uid: string, turns: HandcheckTurnRow[], answers: HandcheckAnswerRow[], me?: HandcheckReviewerRow): Store {
  const byDoc = new Map(turns.map(t => [docId(t), t]));
  const byId = new Map(turns.map(t => [t.id, t]));
  return {
    where: 'Saving to your account',
    async load() {
      const out: Record<string, Ans> = {};
      for (const r of answers) { const t = byId.get(r.turn_id); if (t) out[docId(t)] = toAns(r, t); }
      return { answers: out, me: me ? { name: me.name, level: me.level } : undefined };
    },
    async put(id, a) {
      const t = byDoc.get(id);
      if (!t || !a.blind || !a.engine) return;
      await saveHandcheckAnswer(c, uid, {
        turn_id: t.id, blind: a.blind, agree: a.agree ?? null, note: cutBytes(a.note ?? '', 2000),
        engine: a.engine, engine_version: a.engineVersion ?? 0, ts: a.ts ?? Date.now(),
      });
    },
    putMe: m => saveHandcheckReviewer(c, uid, m.name, m.level),
  };
}

export function HandCheckPage({ c, userId, admin, set, footer }: {
  c: SupabaseClient | null; userId?: string; admin?: boolean;
  /** The set being checked, or none for the only set (or the list of sets). */
  set?: string;
  footer: (note?: ReactNode) => ReactNode;
}) {
  const [data, setData] = useState<Loaded>();
  const [reload, setReload] = useState(0);
  // The set an admin just added, for the notice with its link.
  const [added, setAdded] = useState<{ set: string; count: number }>();
  const mine = data && data.uid === userId ? data : undefined;
  useEffect(() => {
    if (!c || !userId) return;
    let live = true;
    loadHandcheck(c, userId).then(r => { if (live) setData({ uid: userId, ...r }); });
    return () => { live = false; };
  }, [c, userId, reload]);

  const ok = mine && !('error' in mine) ? mine : undefined;
  const sets = useMemo(() => [...new Set((ok?.turns ?? []).filter(t => t.active).map(t => t.set_name))].sort(), [ok]);
  const name = set ?? (sets.length === 1 ? sets[0] : undefined);
  const setTurns = useMemo(() => (ok && name ? ok.turns.filter(t => t.set_name === name && t.active) : []), [ok, name]);
  const turns = useMemo<Turn[]>(() => setTurns.map(({ n, game, seq, arch, log }) => ({ n, game, seq, arch, log })), [setTurns]);
  const store = useMemo(() => (c && ok && userId ? Promise.resolve(accountStore(c, userId, setTurns, ok.answers, ok.me)) : null), [c, ok, userId, setTurns]);

  const topbar = useRef<HTMLElement>(null);
  // The progress bar sits just below this bar (--topbar-h).
  useBarHeight(topbar, '--topbar-h');
  const bar = <SiteBar barRef={topbar} title={<b>Hand-check</b>} sub={<span className="muted"> · rate the engine's calls</span>} />;
  const shell = (body: ReactNode) => (
    <main className="review-screen">
      {bar}
      <section className="page">{body}</section>
      {footer()}
    </main>
  );
  const title = <h1 className="page-title">Hand-check</h1>;

  if (!c) return shell(<RotomSays mood="dizzy" title={title}><p>Accounts aren't set up on this site, so there's no hand-check.</p></RotomSays>);
  if (!userId) {
    return shell(
      <>
        <RotomSays mood="standard" title={title}>
          <p>The hand-check shows real turns on the reviewer's mat. You rate each one yourself, then see how the engine rated it and say
            whether you agree. It's how we find out where the engine's calls are wrong. Sign in to take part, so your answers are kept.</p>
        </RotomSays>
        <div className="row gap wrap"><a className="btn primary" {...linkProps(PATHS.signin, () => returnAfterSignIn(pathOf({ name: 'handcheck', id: set })))}>Sign in</a></div>
      </>,
    );
  }
  if (!mine) return shell(<RotomSays title={<h1 className="page-title">Loading…</h1>}><p>Fetching the turns. One moment!</p></RotomSays>);
  if ('error' in mine) return shell(<RotomSays mood="dizzy" title={title}><p className="error-text">{mine.error}</p></RotomSays>);

  const adminCard = admin ? <AdminCard c={c} turns={mine.turns} set={name} onChanged={() => setReload(r => r + 1)}
    onAdded={(s, count) => { setAdded({ set: s, count }); setReload(r => r + 1); navigate(handcheckPath(s)); window.scrollTo({ top: 0 }); }} /> : null;
  const notice = added && <AddedNotice {...added} />;
  const picker = <SetPicker sets={sets} set={name} turns={mine.turns} answers={mine.answers} />;

  if (!name || !turns.length) {
    return shell(
      <>
        {notice}
        <RotomSays mood="surprised" title={title}>
          {set ? <p>There's no hand-check called “{set}”. The link may be wrong, or the set was retired.</p>
            : sets.length ? <p>Pick a set of turns to check.</p>
            : <p>There are no turns to check right now. Thanks for looking. Check back later!</p>}
        </RotomSays>
        {sets.length > 0 && picker}
        {adminCard}
      </>,
    );
  }

  return (
    <main className="review-screen hc-site">
      {bar}
      {(notice || sets.length > 1) && <div className="hc-wrap hc-sets">{notice}{sets.length > 1 && picker}</div>}
      <HandCheck key={`${userId}-${name}`} turns={turns} store={store!} localKey={`handcheck-${userId}-${name}`} intro={<Intro count={turns.length} />} />
      <div className="hc-wrap">{adminCard}</div>
      {footer()}
    </main>
  );
}

/** Which set to check: each with its turns and how many of them the player has done. */
function SetPicker({ sets, set, turns, answers }: { sets: string[]; set?: string; turns: HandcheckTurnRow[]; answers: HandcheckAnswerRow[] }) {
  const done = new Set(answers.filter(a => a.agree).map(a => a.turn_id));
  return (
    <label className="hc-pick">Set of turns
      <select className="hc-input" value={set && sets.includes(set) ? set : ''} onChange={e => navigate(handcheckPath(e.target.value))}>
        <option value="" disabled>Choose a set…</option>
        {sets.map(s => { const ts = turns.filter(t => t.set_name === s && t.active); return <option key={s} value={s}>{s} ({ts.length} turns, {ts.filter(t => done.has(t.id)).length} done)</option>; })}
      </select>
    </label>
  );
}

/** Shown to the admin after adding a set: the link to send to players. */
function AddedNotice({ set, count }: { set: string; count: number }) {
  const [copied, setCopied] = useState(false);
  const link = location.origin + handcheckPath(set);
  return (
    <div className="hc-card" role="status">
      <p><b>{count} turns are ready.</b> Send players this link: <a href={link}>{link}</a></p>
      <button className="btn small" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy the link'}</button>
    </div>
  );
}

// --- Admins: load turns, see everyone's answers ------------------------------------------------------------------------
function AdminCard({ c, turns, set, onChanged, onAdded }: {
  c: SupabaseClient; turns: HandcheckTurnRow[]; set?: string; onChanged: () => void; onAdded: (set: string, count: number) => void;
}) {
  const [msg, setMsg] = useState<string>();
  const [all, setAll] = useState<{ answers: HandcheckAnswerRow[]; reviewers: HandcheckReviewerRow[] } | { error: string }>();
  useEffect(() => { let live = true; loadHandcheckAll(c).then(r => { if (live) setAll(r); }); return () => { live = false; }; }, [c, turns]);
  const inSet = turns.filter(t => t.set_name === set);
  const scores = all && !('error' in all) ? scoreReviewers(inSet, all.answers, all.reviewers) : [];

  const upload = async (f: File) => {
    const r = readTurnsFile(await f.text());
    if ('error' in r) { setMsg(r.error); return; }
    setMsg('Adding…');
    const name = setNameFor(r, turns, localDate());
    const err = await addHandcheckTurns(c, r.rows.map(t => ({ ...t, set_name: name })));
    setMsg(err ? `Couldn't add them: ${err}` : undefined);
    if (!err) onAdded(name, r.rows.length);
  };

  return (
    <article className="hc-card">
      <div className="hc-head"><h2>Admin</h2><p className="muted small">Only admins see this.</p></div>
      <div className="hc-sec">
        <label className="hc-q" htmlFor="hc-file">Add turns</label>
        <p className="muted small">Choose a turns.json from your computer. It's added straight away, and you get a link to send to players.</p>
        <input id="hc-file" type="file" accept=".json,application/json" onChange={e => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ''; }} />
        {msg && <p className="muted small">{msg}</p>}
      </div>
      {inSet.length > 0 && (
        <div className="hc-sec" style={{ overflowX: 'auto' }}>
          <p className="hc-q">Answers so far ({set})</p>
          {all && 'error' in all ? <p className="error-text">{all.error}</p> : (
            <table className="hc-res">
              <thead><tr><th>Who</th><th>Level</th><th>Rated</th><th>Engine said Mistake</th><th>Agreed</th></tr></thead>
              <tbody>{scores.map(s => <tr key={s.userId}><td>{s.name || 'No name given'}</td><td>{s.level}</td><td>{s.rated} of {inSet.filter(t => t.active).length}</td><td>{s.mistakes}</td><td>{s.mistakes ? `${s.agreed} (${Math.round((100 * s.agreed) / s.mistakes)}%)` : ''}</td></tr>)}</tbody>
            </table>
          )}
          {all && !('error' in all) && (
            <button className="btn small" style={{ marginTop: 8 }} onClick={() => {
              const blob = new Blob([JSON.stringify({ turns: inSet.map(({ log: _log, ...t }) => t), answers: all.answers.filter(a => inSet.some(t => t.id === a.turn_id)), reviewers: all.reviewers }, null, 1)], { type: 'application/json' });
              const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `handcheck-${set}-answers.json`; a.click(); URL.revokeObjectURL(a.href);
            }}>Download the answers</button>
          )}
          <details style={{ marginTop: 8 }}><summary className="muted small">Retire or bring back turns</summary>
            <ul>{inSet.map(t => <li key={t.id}>{t.n}. {t.arch} <span className="muted small">({t.game}, turn {t.seq})</span>{' '}
              <button className="btn small ghost" onClick={async () => { const err = await setHandcheckTurnActive(c, t.id, !t.active); if (err) setMsg(err); else onChanged(); }}>{t.active ? 'Retire' : 'Bring back'}</button></li>)}</ul>
          </details>
        </div>
      )}
    </article>
  );
}
