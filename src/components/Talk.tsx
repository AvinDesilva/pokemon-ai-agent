// Talking a turn over with Rotom: the turn's verdict, the suggested lines and labeling in one dialogue box. Rotom says a
// line, and the reader answers by picking one of a few replies under it, as with someone to talk to in a game. A reply
// can show a line on the board, ask why the turn got its rating, or rate the turn (blind, before Rotom says anything).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ENGINE_VERSION, termLabel, uncertainNote, liveBugNote, unreadNote, type TurnReview, type Terms } from '../engine/policy';
import { distance, type CallRecord } from '../engine/agreement';
import { ExpToast } from './ExpBar';
import type { HumanLabel, LabelInput, LabelRecord } from '../library';
import type { StepCost } from '../engine/stepCheck';
import { stepText, type PlayedStep } from '../engine/summary';
import { HumanBadge, LabelBadge, OrderNote, OrderDetail, type LabelOpts } from './Panels';
import { RotomSays, type Mood } from './Rotom';
import { DrawReports, ReportButton } from './Report';
import { drawLines } from './reportContext';
import type { LineDiff } from './lineDiff';
import { talkReplies, SURE, type Reply, type Row, type Scene, type TalkCtx } from './talkScenes';
import { playedBefore } from './compareSteps';

/** The replies with their keys: their own (a rating's 1 to 4 and U) or their place in the list. */
const keyed = (rs: Reply[]) => {
  const taken = new Set(rs.map(r => r.key).filter(Boolean));
  let n = 0;
  const free = () => { do n++; while (taken.has(String(n))); return n <= 9 ? String(n) : undefined; };
  return rs.map(r => ({ ...r, key: r.key ?? free() }));
};

/** How Rotom answers a rating, before it says what it thinks. */
const RATE_MOOD: Record<HumanLabel, Mood> = { Best: 'joyous', Good: 'grin', Inaccuracy: 'worried', Mistake: 'pained', Unsure: 'dizzy' };
const RATE_SAY: Record<HumanLabel, string> = {
  Best: 'The best line, huh?', Good: 'Good, but not the best?', Inaccuracy: 'A small slip, you think?', Mistake: 'A mistake, you think?', Unsure: 'Not sure? That happens.',
};

/** The terms where the engine's best line beat yours the most, biggest first (sign -1: where yours beat it). */
function gaps(r: TurnReview, sign: 1 | -1 = 1) {
  return (Object.keys(r.engineTerms) as (keyof Terms)[])
    .map(k => ({ k, e: Math.round(r.engineTerms[k]), y: Math.round(r.actualTerms[k]) }))
    .filter(x => sign * (x.e - x.y) >= 1).sort((p, q) => sign * ((q.e - q.y) - (p.e - p.y))).slice(0, 3);
}

/**
 * Whether the best line's own reason is told apart from the turn's: the draw check put its sentence in its place, and the
 * line compared is the engine's best one (diff isn't undefined).
 */
const hasLineReason = (r: TurnReview, diff?: LineDiff | null) => r.engineBetter && diff !== undefined && !!r.lineReason && !r.reason.includes(r.lineReason);


const Plays = ({ who, plays, drew }: { who: string; plays: string[]; drew?: boolean }) => (
  <div className="why-side"><h4>{who}</h4>{plays.length ? <ul>{plays.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="muted">{drew ? "Only draws and searches my line doesn't need" : 'Nothing more'}</p>}</div>
);

/**
 * Why the engine's line scored better, in short sections to skim: the plays that differ, what they change, the parts of the
 * score that moved, and (folded away) the plays both share and what the draw check says.
 */
export function WhyBetter({ review, diff }: { review: TurnReview; diff?: LineDiff | null }) {
  // A point or two is noise beside the parts that decide it.
  const all = [...gaps(review), ...gaps(review, -1)];
  const parts = all.filter(x => Math.abs(x.e - x.y) >= 5);
  // The draw check's sentence is about the draws, which the two lines can share: what sets them apart is said first.
  const own = hasLineReason(review, diff);
  return (
    <div className="why">
      {diff && <section>
        <h3>What's different</h3>
        <div className="why-sides"><Plays who="You" plays={diff.yours} drew={diff.drew} /><Plays who="My line" plays={diff.mine} /></div>
        {(diff.after || diff.both.length > 0) && <details>
          <summary>What's the same</summary>
          <ul>{diff.after && <li>Everything up to {diff.after}, draws included</li>}{diff.both.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </details>}
      </section>}
      <section><h3>Why it matters</h3><p>{own ? review.lineReason : review.reason}</p></section>
      {(parts.length || all.length) > 0 && <section>
        <h3>Points</h3>
        <table className="why-points">
          <thead><tr><td /><th scope="col">You</th><th scope="col">Mine</th></tr></thead>
          <tbody>{(parts.length ? parts : all).map(x => <tr key={x.k}><th scope="row">{termLabel(x.k, review)}</th><td className={x.y > x.e ? 'ahead' : ''}>{x.y}</td><td className={x.e > x.y ? 'ahead' : ''}>{x.e}</td></tr>)}</tbody>
        </table>
      </section>}
      {own && <section><details>
        <summary>About your draws</summary>
        <ul>{drawLines(review.reason).map((x, i) => <li key={i}>{x}</li>)}</ul>
      </details></section>}
    </div>
  );
}

/** A step's cost, beside its text in a list of steps. */
export function CostMark({ step }: { step: StepCost }) {
  return <b className="step-cost"><span className="sr-only">cost {step.cost} points</span><span aria-hidden>−{step.cost}</span></b>;
}

/** The steps of yours that cost points, each with what would have been better at that moment (stepCheck.ts). */
export function StepCosts({ costs, own, turn }: { costs: StepCost[]; own: PlayedStep[];
  /** The turn the steps are from, for a report on one; without it there's no report button. */
  turn?: { seq: number; turn: number } }) {
  // (Ending the turn isn't one of the steps played.)
  const name = (s: StepCost) => { const p = own.find(x => x.idx === s.idx); return p ? stepText(p) : 'End your turn'; };
  return (
    <section className="step-costs">
      <h3>Steps that cost points</h3>
      <ul>{costs.map(s => <li key={s.idx}><p>{name(s)} <CostMark step={s} /></p><p className="muted">Better: {s.better}</p>{turn && <ReportButton about={{ seq: turn.seq, turn: turn.turn, on: 'step', n: s.idx, what: name(s), better: s.better, cost: s.cost }} />}</li>)}</ul>
    </section>
  );
}

/**
 * Your steps this turn, listed as on the split screen, shown while you rate the turn. It's a short box that scrolls on a
 * long turn, so the replies stay close. While the line plays on the board, the step shown is lit and a tap jumps to one.
 */
function Recap({ steps, step, onStep, onWatch }: { steps: PlayedStep[]; step?: number; onStep: (i: number) => void; onWatch: () => void }) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const box = list.current;
    const li = box?.querySelector<HTMLElement>('li.current');
    if (box && li && (li.offsetTop < box.scrollTop || li.offsetTop + li.offsetHeight > box.scrollTop + box.clientHeight)) box.scrollTop = li.offsetTop - box.clientHeight / 2;
  }, [step]);
  if (!steps.length) return <p className="muted">You didn't play anything this turn.</p>;
  return (
    <div className="recap">
      <ol ref={list} className={step !== undefined ? 'plan playable' : 'plan'} aria-label="What you did this turn">{steps.map((p, i) => step === undefined
        ? <li key={i}>{stepText(p)}</li>
        : <li key={i} className={i === step ? 'current' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
            <button type="button" className="step-btn" onClick={() => onStep(i)}>{stepText(p)}</button>
          </li>)}</ol>
      <button type="button" className="rotom-next" aria-label="Watch it on the board below" onClick={onWatch} />
    </div>
  );
}

export function TurnTalk({ review, head, rows, own, say, mood, labelMode, mine, onSave, opts = {}, view, onView, onReplay, onCompare, step, onStep,
  onJumpEnd, atTurnEnd, onNextUnlabeled, onResults, onPeek, record, skillXp = 0, diff }: {
  review: TurnReview; head: ReactNode; rows: Row[];
  /** What the reader did this turn (summary.ts playedEvents), recapped while they rate it. */
  own: PlayedStep[];
  /** Where the engine's best line parts from your turn (lineDiff.ts). null: it can't be told; undefined: the
   *  line Rotom offers first isn't the engine's best (the draw check's own), so its reason doesn't apply. */
  diff?: LineDiff | null;
  /** Rotom's verdict on the turn, and how it looks saying it. */
  say: string; mood: Mood;
  labelMode: boolean; mine?: LabelRecord; onSave: (l: LabelInput) => void; opts?: LabelOpts;
  /** The line shown on the board, and showing one (null: none). onReplay plays the open line again from its start. */
  view: string | null; onView: (key: string | null) => void; onReplay: () => void;
  /** Opens an engine line next to the reader's own on a split screen. */
  onCompare: (key: string) => void;
  /** While the open line plays on the board: the step shown (-1 before the first), and a way to jump to a step. */
  step?: number; onStep: (i: number) => void;
  onJumpEnd: () => void; atTurnEnd: boolean; onNextUnlabeled?: () => void;
  /** Opens the game's results, once every turn is rated or skipped. */
  onResults?: () => void;
  /** Skips rating this turn, to hear Rotom's verdict straight away (the turn stays unlabeled). */
  onPeek?: () => void;
  /** The labeler's track record of calls (agreement.ts callRecord): Rotom cheers a run of agreement on the latest call. */
  record?: CallRecord;
  /** The player's EXP from games (profile.ts loadSkillExp), added to Instinct's for the level shown. */
  skillXp?: number;
}) {
  const [editing, setEditing] = useState(false);
  const blind = labelMode && (!mine || editing);
  const [scene, setScene] = useState<Scene>(blind ? { k: 'rate' } : { k: 'root' });
  // What the reader said last, shown above Rotom's answer so the talk reads as one.
  const [said, setSaid] = useState<string | null>(null);
  const [better, setBetter] = useState(mine?.betterLine ?? '');
  // Calls rated here (not changes to a label): one that beats the player's Instinct pops up the EXP it earned, and Rotom
  // tells of a run, once the saved label comes back as the latest call.
  const [saved, setSaved] = useState(0);
  const withBetter = opts.betterLine ?? true;
  const ctx: TalkCtx = { rows, hasLabel: !!mine, labelMode, final: !!opts.final, atTurnEnd, canSkip: !!onNextUnlabeled, editing, canPeek: !!onPeek && !opts.final, canFinish: !!onResults };
  // Labeling blind keeps Rotom to the rating scenes: nothing the engine thinks shows until the label is saved.
  const shown: Scene = blind && scene.k !== 'sure' && scene.k !== 'lock' ? { k: 'rate' } : scene;
  // Turning labeling on or off starts the talk afresh: what the reader said last belongs to the talk before.
  const [wasBlind, setWasBlind] = useState(blind);
  if (wasBlind !== blind) { setWasBlind(blind); if (!blind && scene.k !== 'sure' && scene.k !== 'lock') setScene({ k: 'root' }); if (blind) setSaid(null); }
  const replies = talkReplies(shown, ctx);

  const pick = (r: Reply) => {
    const id = r.id;
    if (id === 'end') { onJumpEnd(); return; }
    if (id === 'replay') { onReplay(); return; }
    if (id.startsWith('compare:')) { onCompare(id.slice(8)); return; }
    if (id === 'skip' || id === 'next') { onNextUnlabeled?.(); return; }
    if (id === 'results') { onResults?.(); return; }
    setSaid(r.text);
    // Skipping the rating: the parent stops asking for this turn, and the talk goes on to Rotom's verdict.
    if (id === 'peek') { onPeek?.(); return; }
    if (id.startsWith('line:')) { const key = id.slice(5); onView(key); setScene({ k: 'line', key }); return; }
    if (scene.k === 'line') onView(null);
    if (id.startsWith('l:')) { setScene({ k: 'sure', label: id.slice(2) as HumanLabel }); return; }
    // A Best turn has no better line to give: its box is hidden, so whatever was typed earlier isn't saved.
    const save = (label: HumanLabel, confidence: 1 | 2 | 3) => {
      // Changing a label after Rotom's verdict keeps the call first made, so it doesn't count as a new one.
      onSave({ label, confidence, betterLine: (withBetter && label !== 'Best' && better.trim()) || undefined, call: editing && mine ? mine.engine.call ?? mine.label : undefined });
      setEditing(false); setScene({ k: 'root' }); if (!editing) setSaved(n => n + 1);
    };
    if (id.startsWith('c:') && scene.k === 'sure') {
      const confidence = +id.slice(2) as 1 | 2 | 3;
      // A final answer is asked once more, so a slip of the finger can't lock it in.
      if (opts.final) setScene({ k: 'lock', label: scene.label, confidence }); else save(scene.label, confidence);
      return;
    }
    if (id === 'lock' && scene.k === 'lock') { save(scene.label, scene.confidence); return; }
    if (id === 'relabel') { setEditing(true); setScene({ k: 'rate' }); return; }
    if (id === 'cancel') { setEditing(false); setScene({ k: 'root' }); return; }
    setScene({ k: id as 'root' | 'lines' | 'why' | 'rate' });
  };

  const sceneKey = JSON.stringify(shown);

  // Your own line playing on the board, from its start: it shows only what you did, so a blind rating stays blind.
  const recap = <Recap steps={own} step={view === 'you' ? step : undefined} onStep={onStep} onWatch={() => (view === 'you' ? onReplay() : onView('you'))} />;

  // What Rotom says, and how it looks, in each scene.
  let face: Mood = mood;
  let words: ReactNode;
  if (shown.k === 'rate') {
    face = editing ? 'standard' : 'determined';
    words = <>
      <p>{editing ? 'Changed your mind? How would you rate it now?' : <>Before I tell you what I found: how do you think you played turn {review.turn}?</>}</p>
      {recap}
      {opts.final && <p className="muted">Your answer is final once you lock it in.</p>}
    </>;
  } else if (shown.k === 'sure') {
    face = RATE_MOOD[shown.label];
    words = <>
      <p>{RATE_SAY[shown.label]} How sure are you?</p>
      {recap}
      {withBetter && shown.label !== 'Best' && (
        <label className="talk-better">
          <span className="muted">If you'd play it differently, tell me how (optional).</span>
          <textarea rows={2} value={better} onChange={e => setBetter(e.target.value)} placeholder="e.g. Boss's Orders the Meowth ex, then Terminal Period" />
        </label>
      )}
    </>;
  } else if (shown.k === 'lock') {
    face = 'determined';
    words = <p>{shown.label}, {SURE.find(x => x.c === shown.confidence)?.text.toLowerCase().replace('.', '')}. Is that your final answer?</p>;
  } else if (shown.k === 'lines') {
    face = 'inspired';
    words = <p>I looked at {rows.length} lines this turn, best first. Which one should I play on the board?</p>;
  } else if (shown.k === 'line') {
    const r = rows.find(x => x.key === shown.key);
    const yours = rows.find(x => x.yours);
    face = r?.yours ? 'standard' : 'inspired';
    // Your line's steps come from `own`, in the same order.
    const mark = (i: number) => {
      const s = r?.yours ? review.steps?.find(x => x.idx === own[i]?.idx) : undefined;
      return s && <> <CostMark step={s} /></>;
    };
    const before = r && !r.yours ? playedBefore(own, r) : [];
    const diff = r && !r.yours && r.accuracy !== null && yours?.accuracy != null ? r.accuracy - yours.accuracy : null;
    words = !r ? null : <>
      <p>{r.yours ? <>Here's what you did: <b>{r.name}</b>.</> : <><b>{r.name}</b>.</>}{r.rest && <> {r.rest}.</>}</p>
      {!r.yours && <p>It scores <b>{r.accuracy ?? '–'}</b> ({r.label}){diff === null ? '.' : diff > 0 ? `, ${diff} more than yours.` : diff < 0 ? `, ${-diff} less than yours.` : ', the same as yours.'}</p>}
      {r.solver !== undefined && <p className="muted">The learned solver gives it {Math.round(r.solver * 100)}% to win (experimental).</p>}
      {before.length > 0 && <p className="muted">You had already played: {before.join(' · ')}</p>}
      {r.plan ? (
        <ol className={step !== undefined ? 'plan playable talk-plan' : 'plan talk-plan'}>{r.plan.map((p, i) => step === undefined
          ? <li key={i}>{p.text}{mark(i)}</li>
          : <li key={i} className={i === step ? 'current' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
              <button type="button" className="step-btn" onClick={() => onStep(i)}>{p.text}{mark(i)}</button>
            </li>)}</ol>
      ) : r.yours && <p className="muted">You didn't play anything this turn, so the board shows how you left it.</p>}
    </>;
  } else if (shown.k === 'why') {
    // The draw check's sentence can be both the reason and a note: said once.
    const notes = review.notes.filter(n => n !== review.reason);
    const hasNotes = notes.length > 0 || review.uncertain || review.order?.show === 'note' || review.liveBug || review.unread;
    face = review.engineBetter ? 'sigh' : 'grin';
    words = <>
      <p>{review.accuracy === null ? 'I could not score this turn.' : <>Your line scored <b>{review.actualScore}</b>; the best I found scored <b>{review.engineScore}</b>.</>}{!review.engineBetter && <> {review.reason}</>}</p>
      {review.engineBetter && <WhyBetter review={review} diff={diff} />}
      {!!review.steps?.length && <div className="why"><StepCosts costs={review.steps} own={own} turn={review} /></div>}
      <DrawReports review={review} />
      {hasNotes && <ul className="notes talk-notes">{notes.map((n, i) => <li key={i}>{n}</li>)}<OrderNote r={review} />{review.uncertain && <li className="muted">{uncertainNote(review)}</li>}{review.liveBug && <li className="muted">{liveBugNote(review.liveBug)}</li>}{review.unread && <li className="muted">{unreadNote(review.unread)}</li>}</ul>}
      <OrderDetail r={review} />
    </>;
  } else {
    // Rotom's verdict, after what the reader said, if they rated the turn.
    let compare: ReactNode = null;
    // Rotom sets your label beside its own in label mode, where you gave it blind.
    if (mine && labelMode) {
      const d = distance({ human: mine.label, engine: review.label });
      const after = mine.label === 'Unsure' ? 'Here’s how I see it.' : review.label === 'Unrated' ? "I couldn't rate it myself." : d === 0 ? 'We agree!' : d === 1 ? 'Close: one step apart.' : `We're ${d} steps apart. Let's look.`;
      face = mine.label === 'Unsure' || d === null ? mood : d === 0 ? 'joyous' : d === 1 ? 'grin' : 'surprised';
      words = <>
        <p className="talk-compare">You said <HumanBadge label={mine.label} small /> <b>{mine.label}</b>. I say <LabelBadge label={review.label} small /> <b>{review.label}</b>. {after}</p>
        {mine.betterLine && <p className="muted">Your better line: {mine.betterLine}</p>}
        {record && saved > 0 && record.lastAt === mine.at && <Streak r={record} agreed={d === 0} />}
      </>;
      const changed = mine.engine.label !== review.label || mine.engine.version !== ENGINE_VERSION;
      if (changed) compare = <p className="muted">When you labeled it, the engine (v{mine.engine.version}) said {mine.engine.label}; the current engine (v{ENGINE_VERSION}) says {review.label}.</p>;
    }
    words = <>{words}<p>{say}</p>{review.engineBetter && <p>{review.reason}</p>}{compare}</>;
  }

  return (
    <>
    {saved > 0 && record && mine && record.lastAt === mine.at && record.gain > 0 && <ExpToast key={saved} xp={record.xp + skillXp} gain={record.gain} />}
    <RotomSays mood={face} title={head} className="talk" noNext>
      {said && <p className="talk-said"><span aria-hidden>▸ </span><span className="sr-only">You said: </span>{said}</p>}
      <div aria-live="polite"><div className="talk-line" key={sceneKey}>{words}</div></div>
      <TalkReplies replies={replies} onPick={pick} on={view ? `line:${view}` : undefined} scene={sceneKey} />
    </RotomSays>
    </>
  );
}

/**
 * The reader's replies under Rotom's words: a list set off by a rule, with a diamond on the reply under the pointer or
 * focus. Each reply's key picks it (unless the reader is typing), and the arrow keys move through the list. `on` marks a
 * reply that's showing (a line on the board); `scene` changes when the list does, to keep keyboard focus in it.
 */
export function TalkReplies({ replies: given, onPick, on, scene }: { replies: Reply[]; onPick: (r: Reply) => void; on?: string; scene: string }) {
  const replies = keyed(given);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      // The split screen over the page (Compare.tsx) has its own keys.
      if (document.documentElement.classList.contains('comparing')) return;
      if (el?.tagName === 'TEXTAREA' || el?.tagName === 'INPUT' || el?.tagName === 'SELECT' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      // Only with nothing focused or focus in Rotom's box: not on the pager's buttons or the site menu, which have their own keys.
      if (el && el !== document.body && !list.current?.closest('.rotom')?.contains(el)) return;
      const r = replies.find(x => x.key?.toLowerCase() === e.key.toLowerCase());
      if (r) { e.preventDefault(); onPick(r); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });
  useEffect(() => {
    const ul = list.current;
    if (ul && ul.contains(document.activeElement)) ul.querySelector<HTMLButtonElement>('button')?.focus();
  }, [scene]);
  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const bs = [...(list.current?.querySelectorAll<HTMLButtonElement>('.talk-reply') ?? [])];
    const i = bs.indexOf(document.activeElement as HTMLButtonElement);
    bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length]?.focus();
    e.preventDefault();
  };
  return (
    <ul className="talk-replies" ref={list} onKeyDown={onListKey} aria-label="Your reply">
      {replies.map(r => (
        <li key={r.id}>
          <button type="button" className={`talk-reply ${r.id === on ? 'on' : ''}`} onClick={() => onPick(r)}>
            <span className="cursor" aria-hidden>◆</span>
            <span className="talk-text">{r.text}</span>
            {r.tag && <span className="talk-tag">
              {r.tag.accuracy !== undefined && <b>{r.tag.accuracy ?? '–'}</b>}
              {r.tag.label && (r.tag.label === 'Unsure' ? <HumanBadge label="Unsure" small /> : <LabelBadge label={r.tag.label} small />)}
              {r.tag.label && <span className="talk-tag-name">{r.tag.label}</span>}
              {r.tag.text}
            </span>}
            {r.key && <kbd className="talk-key" aria-hidden>{r.key}</kbd>}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Rotom on the labeler's record, after their latest call: a run of agreement, then how their calls add up so far. */
export function Streak({ r, agreed }: { r: CallRecord; agreed: boolean }) {
  return agreed && r.streak >= 2
    ? <p>That's <b>{r.streak} calls in a row</b> we agree on!{r.streak === r.best && r.best >= 3 ? ' Your best run yet.' : ''}</p>
    : null;
}
