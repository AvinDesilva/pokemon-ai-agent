// /calibrate (docs/training-pool-plan.md, part 3): signed-in players label the gold games blind, themselves and with up
// to 3 AI models. Their answers go to calibration_labels, never the library, and are final. The checker job compares
// them with the gold labels and sets each labeler's tier. Players never see the gold labels or their agreement, only
// how many gold turns they've done and their tier.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { addCalibrationAnswers, loadCalibration } from '../cloud';
import {
  TIER_TEXT, answersBy, labelMap, modelsUsed, newAnswers, progress, readGold,
  type CalibrationAnswer, type GoldGame, type ReadGold, type TierRow,
} from '../calibration';
import { MAX_CALIBRATION_MODELS, TIERS } from '../engine/pool';
import type { ImportedLabel } from '../engine/aiLabels';
import { poolModel } from '../share';
import { PATHS, calibratePath, linkProps } from '../router';
import { GameScreen } from './Game';
import { AiLabels } from './AiLabels';
import { RotomSays } from './Rotom';
import { SiteBar } from './SiteNav';

type Data = { uid: string; games: GoldGame[]; answers: CalibrationAnswer[]; tiers: TierRow[] } | { uid: string; error: string };

/** A gold game's name on the page: its number in the set and its decks. */
export function GoldTitle({ g, i }: { g: ReadGold; i: number }) {
  return <><b>Gold game {i + 1}</b>{'a' in g && <span className="muted"> · {g.a.userDeck || 'PlayerMe'} vs {g.a.oppDeck || 'PlayerOpp'}</span>}</>;
}

export function CalibratePage({ c, userId, id, onDownload, footer }: {
  c: SupabaseClient | null; userId?: string;
  /** The gold game being labeled, or none for the list. */
  id?: string;
  onDownload: (name: string, text: string) => void;
  footer: (note?: ReactNode) => ReactNode;
}) {
  const [data, setData] = useState<Data>();
  const [message, setMessage] = useState<string>();
  const mine = data && data.uid === userId ? data : undefined;
  useEffect(() => {
    if (!c || !userId) return;
    let live = true;
    loadCalibration(c).then(r => { if (live) setData({ uid: userId, ...r }); });
    return () => { live = false; };
  }, [c, userId]);
  const ok = mine && !('error' in mine) ? mine : undefined;
  const goldGames = ok?.games;
  const gold = useMemo(() => (goldGames ? readGold(goldGames) : []), [goldGames]);
  const answers = ok?.answers ?? [];

  /** Saves new answers, shown at once and taken back if the database refuses them. Returns why it failed. */
  const save = async (rows: CalibrationAnswer[]): Promise<string | undefined> => {
    if (!c || !userId || !rows.length) return;
    const key = (x: CalibrationAnswer) => `${x.goldGameId} ${x.seq} ${x.kind} ${x.model}`;
    const added = new Set(rows.map(key));
    const put = (f: (a: CalibrationAnswer[]) => CalibrationAnswer[]) => setData(d => (d && !('error' in d) && d.uid === userId ? { ...d, answers: f(d.answers) } : d));
    put(a => [...a, ...rows]);
    const err = await addCalibrationAnswers(c, userId, rows);
    if (err) put(a => a.filter(x => !added.has(key(x))));
    return err ?? undefined;
  };

  const bar = (sub?: ReactNode) => <SiteBar title={<b>Calibrate</b>} sub={sub ?? <span className="muted"> · rate gold games blind</span>} />;
  const shell = (body: ReactNode) => (
    <main className="review-screen">
      {bar()}
      <section className="page">{body}</section>
      {footer()}
    </main>
  );

  if (!c) return shell(<RotomSays mood="dizzy" title={<h1 className="page-title">Calibrate</h1>}><p>Accounts aren't set up on this site, so there's no calibration.</p></RotomSays>);
  if (!userId) {
    return shell(
      <>
        <RotomSays mood="standard" title={<h1 className="page-title">Calibrate</h1>}>
          <p>Calibration is how the training pool learns whose labels to trust. Sign in to take part.</p>
        </RotomSays>
        <div className="row gap wrap"><a className="btn primary" {...linkProps(PATHS.signin)}>Sign in</a></div>
      </>,
    );
  }
  if (!mine) return shell(<RotomSays title={<h1 className="page-title">Loading…</h1>}><p>Fetching the gold games. One moment!</p></RotomSays>);
  if ('error' in mine) return shell(<RotomSays mood="dizzy" title={<h1 className="page-title">Calibrate</h1>}><p className="error-text">{mine.error}</p></RotomSays>);

  if (id) {
    const i = gold.findIndex(g => g.game.id === id);
    const g = gold[i];
    if (!g || 'error' in g) {
      return shell(
        <>
          <RotomSays mood="surprised" title={<h1 className="page-title">Gold game not found</h1>}>
            <p>{g && 'error' in g ? `This gold game doesn't read: ${g.error}` : "That gold game isn't here. It may have been retired, or the link is wrong."}</p>
          </RotomSays>
          <div className="row gap wrap"><a className="btn" {...linkProps(PATHS.calibrate)}>All gold games</a></div>
        </>,
      );
    }
    const { a } = g;
    const labels = labelMap(a, id, answersBy(answers), 'you');
    const used = modelsUsed(answers);
    const existing = (name: string) => {
      const m = poolModel(name);
      return new Set(answers.filter(x => x.goldGameId === id && x.kind === 'ai' && x.model === m).map(x => x.seq));
    };
    const importAi = async (items: ImportedLabel[], name: string) => {
      const m = poolModel(name);
      if (m && !used.includes(m) && used.length >= MAX_CALIBRATION_MODELS) {
        return `This account has calibrated ${used.length} models already (${used.join(', ')}), the most it can. Use one of those names.`;
      }
      const r = newAnswers(id, items, { kind: 'ai', model: name }, answers);
      if ('error' in r) return r.error;
      return save(r.rows);
    };
    return (
      <GameScreen
        key={id} a={a} deck={g.game.deck} initial={{ page: 'label' }}
        labelMode labels={labels} labelOpts={{ final: true, betterLine: false }}
        onSaveLabel={(r, input) => {
          const n = newAnswers(id, [{ review: r, input }], { kind: 'person' }, answers);
          if ('error' in n) { setMessage(n.error); return; }
          save(n.rows).then(err => { if (err) setMessage(err); });
        }}
        message={message} onDismiss={() => setMessage(undefined)} footer={footer}
        topNote={
          <RotomSays mood="determined">
            <p><b>Calibration, <GoldTitle g={g} i={i} />.</b> Rate PlayerMe's turns as if you were playing them. Each answer is final once saved.</p>
            <div className="rotom-actions"><a className="btn small ghost" {...linkProps(PATHS.calibrate)}>All gold games</a></div>
          </RotomSays>
        }
        aiCard={<AiLabels a={a} gameId={id} existing={existing} onImport={importAi} onDownload={onDownload} calibration={{ maxModels: MAX_CALIBRATION_MODELS }} />}
      />
    );
  }

  const you = progress(gold, answersBy(answers));
  const used = modelsUsed(answers);
  const tierOf = (model: string) => TIER_TEXT[mine.tiers.find(t => t.model === model)?.tier ?? 'none'];
  return shell(
    <>
      <RotomSays mood="inspired" title={<h1 className="page-title">Calibrate</h1>}>
        <p>Gold games are games the site's admin has labeled turn by turn. Label them blind, as if you were PlayerMe, and a
          check compares your labels with theirs. Once you agree often enough, the games you share for training count
          without waiting for an admin.</p>
        <p>Each answer is final once saved. You'll never see the gold labels or your score, only how many turns you've done and your tier.</p>
      </RotomSays>
      {!gold.length ? (
        <p className="muted">There are no gold games yet. The admin is still building the gold set.</p>
      ) : (
        <>
          <div className="card">
            <div className="card-title">Your progress</div>
            <p className="small">
              You've answered <b>{you.done}</b> of {you.total} gold turns{you.done > you.rated ? `, ${you.rated} of them rated (not Unsure)` : ''}.
              {you.rated < TIERS.minTurns && ` Your tier is set after ${TIERS.minTurns} rated turns. A turn the admin marked Unsure doesn't count either.`}
            </p>
            <p className="small"><b>You:</b> {tierOf('')}</p>
            {used.map(m => (
              <p key={m} className="small"><b>{m}</b> ({progress(gold, answersBy(answers, m)).done} turns): {tierOf(m)}</p>
            ))}
            <p className="muted small">
              AI models: {used.length} of {MAX_CALIBRATION_MODELS} used. Label a gold game with a model from its summary page.
              Tiers update when the hourly check runs.
            </p>
          </div>
          <h2 className="section-title">Gold games</h2>
          <ul className="library">
            {gold.map((g, i) => {
              const n = 'a' in g ? g.a.reviews.length : 0;
              const done = you.byGame.get(g.game.id) ?? 0;
              return (
                <li key={g.game.id} className="library-row">
                  <div className="lib-main">
                    <div><GoldTitle g={g} i={i} /></div>
                    <div className="muted small">{'error' in g ? "This game doesn't read." : `${done} of ${n} turns answered`}</div>
                  </div>
                  {'a' in g && <a className={`btn small ${done < n ? 'primary' : 'ghost'}`} {...linkProps(calibratePath(g.game.id))}>{done < n ? (done ? 'Continue' : 'Label') : 'Look again'}</a>}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>,
  );
}
