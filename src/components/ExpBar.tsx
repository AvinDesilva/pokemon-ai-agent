// The player's level with an EXP bar, like a Pokémon's in the games. EXP comes from getting better on the skill chart
// (profile.ts playerExp), most of all from calls (turns rated before Rotom says) that beat the player's Instinct
// (agreement.ts callXp). The bar sits under the player's name on their profile. After a call that earns some, the bar
// pops up over the page (ExpToast), fills from where it was (on a new level: fills up, says so, starts the next) and goes.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { expLevel, trainerClass } from '../engine/agreement';

const FILL_MS = 900;
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** `gain` with `animate`: the experience just earned, shown filling the bar. */
export function ExpBar({ xp, gain = 0, animate = false }: { xp: number; gain?: number; animate?: boolean }) {
  const end = expLevel(xp);
  const start = expLevel(Math.max(0, xp - gain));
  const leveled = end.level > start.level;
  const still = !animate || gain <= 0 || reducedMotion();
  // start: the bar as it was; fill: filling (to the top, on a new level); up: the new level, empty; done: as it is now.
  const [phase, setPhase] = useState<'start' | 'fill' | 'up' | 'done'>(still ? 'done' : 'start');
  useEffect(() => {
    if (still) return;
    const ts = [setTimeout(() => setPhase('fill'), 60)];
    if (leveled) ts.push(setTimeout(() => setPhase('up'), 60 + FILL_MS), setTimeout(() => setPhase('done'), 120 + FILL_MS));
    else ts.push(setTimeout(() => setPhase('done'), 60 + FILL_MS));
    return () => ts.forEach(clearTimeout);
  }, [still, leveled]);
  const before = phase === 'start' || (phase === 'fill' && leveled);
  const level = before ? start.level : end.level;
  const width = phase === 'start' ? start.into / start.span
    : phase === 'fill' ? (leveled ? 1 : end.into / end.span)
    : phase === 'up' ? 0 : end.into / end.span;
  return (
    <div className={`exp ${animate && leveled && !before ? 'leveled' : ''}`}>
      <div className="exp-row">
        <span className="exp-level">Lv. {level} <span className="exp-class">{trainerClass(level)}</span></span>
        {animate && gain > 0 && <span className="exp-gain">+{gain} EXP</span>}
        {animate && leveled && !before && <span className="exp-up" role="status">Level up!</span>}
        {phase === 'done' && <span className="exp-next muted">{end.span - end.into} to Lv. {end.level + 1}</span>}
      </div>
      <div className="exp-bar" role="progressbar" aria-label={`Level ${end.level}: experience toward level ${end.level + 1}`}
        aria-valuemin={0} aria-valuemax={end.span} aria-valuenow={end.into}>
        <span className="exp-tag" aria-hidden>EXP</span>
        <span className="exp-track"><span className={`exp-fill ${phase === 'up' ? 'jump' : ''}`} style={{ width: `${100 * width}%` }} /></span>
      </div>
    </div>
  );
}

/** How long the pop-up stays once the bar has filled, and its fade at the end. */
const TOAST_MS = 2600;
const FADE_MS = 400;

/**
 * The EXP a call just earned, in a pop-up that floats above the page's bottom bar while the bar fills, then fades away.
 * It never takes clicks, so nothing under it is blocked. It's drawn into the page's body, outside the dialogue box (whose
 * cut corners would clip it); on the server there's no page to draw it on, so it doesn't show.
 */
export function ExpToast({ xp: nowXp, gain: nowGain }: { xp: number; gain: number }) {
  // What the call earned, as it was when the pop-up came up: a later change to the record doesn't redraw it mid-fill.
  const [{ xp, gain }] = useState({ xp: nowXp, gain: nowGain });
  const [shown, setShown] = useState<'on' | 'fading' | 'gone'>('on');
  useEffect(() => {
    const level = expLevel(xp).level > expLevel(xp - gain).level ? FILL_MS : 0;
    const stay = 60 + FILL_MS + level + TOAST_MS;
    const ts = [setTimeout(() => setShown('fading'), stay), setTimeout(() => setShown('gone'), stay + FADE_MS)];
    return () => ts.forEach(clearTimeout);
  }, [xp, gain]);
  if (shown === 'gone' || typeof document === 'undefined') return null;
  return createPortal(<div className={`exp-toast ${shown === 'fading' ? 'fading' : ''}`}><ExpBar xp={xp} gain={gain} animate /></div>, document.body);
}
