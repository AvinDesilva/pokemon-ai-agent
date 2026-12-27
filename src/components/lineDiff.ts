// Says in words where the engine's line and the player's turn part: what they share, then what only one of them plays
// (Talk.tsx shows it under "Why that rating?"). The engine lists a line's plays in its own order and doesn't score that
// order (order.ts checks it apart), so a difference in order alone is never given as a reason here.
// It says nothing rather than guess: a step it can't read, or one whose details (which Pokémon got the Energy, which card
// was searched out) it can't compare, gives no text at all.
import type { LogEvent } from '../engine/parser';
import type { PlanStep } from '../engine/policy';
import type { PlayedStep } from '../engine/summary';
import { pokemon, trainer } from '../engine/cards';
import { copyName, plainStep } from '../engine/copies';
import { isEnergyCard } from '../engine/decks';
import { splitFound } from '../engine/drawOrder';
import { tagStep } from '../engine/order';
import type { PlayStep } from './lineSteps';

/** One play. `now`: its words ("attach X to Y"). */
interface Move {
  key: string; now: string;
  /** The Pokémon it lands on, where its name alone doesn't tell two copies apart. */
  uid?: number;
  /** The key without that Pokémon's name, which an evolution before or after the play changes: with the same `uid`, the
   *  same play (an Energy on Froakie that then evolves, or on the Frogadier it became). */
  loose?: string;
  /** The step says more than its key holds, so the same key on both sides may still not be the same play. */
  detail?: boolean;
  /** What an attack does besides its damage ("putting Basic Water Energy back into your hand"). */
  extra?: string;
  /** The Energy the player's attack put back into their hand (Ninja Spinner). */
  back?: string;
  /** It draws or searches. The engine's line leaves out a draw nothing in it needs, which isn't advice against it. */
  reveals?: 'supporter' | 'other';
}

const move = (key: string, verb: string, rest: string, more: Partial<Move> = {}): Move =>
  ({ key: `${verb} ${key}`, now: `${verb} ${rest}`, ...more });
const attack = (by: string, name: string, on: string | undefined, more: Partial<Move> = {}) =>
  move(`${by}|${name}|${on ?? ''}`, 'use', `${by}'s ${name}${on ? ` on ${on}` : ''}`, more);

/** The player's play at a log event, or null for one that is part of another play (Rare Candy, whose evolution follows). */
function ownMove(e: LogEvent, step: PlayStep, before: PlayStep | undefined, me: string): Move | null | 'unread' {
  const uid = step.fx?.to;
  /** Which copy it was, as the engine words it, when the player had two. */
  const copy = (id: number | undefined, name: string) => {
    const s = before?.board.sides[me];
    const m = s && [...(s.active ? [s.active] : []), ...s.bench].find(x => x.uid === id);
    return s && m?.name === name ? copyName(s, m) : name;
  };
  switch (e.kind) {
    case 'drawToBench':
    case 'playToSpot': return e.spot === 'bench' ? move(`${e.card}`, 'bench', `${e.card}`) : 'unread';
    case 'attach': return e.sub || (e.targetOwner && e.targetOwner !== me) ? 'unread' : move(`${e.card}|${e.target}`, 'attach', `${e.card} to ${copy(uid, e.target ?? '')}`, { uid, loose: `attach ${e.card}` });
    case 'evolve': return move(`${e.from}|${e.card}`, 'evolve', `${e.from} into ${e.card}`, { uid });
    case 'retreat': {
      const up = step.board.sides[me]?.active;
      return up ? move(`${e.card}|${up.name}`, 'retreat', `${e.card} for ${copy(up.uid, up.name)}`, { uid: up.uid, loose: 'retreat' }) : 'unread';
    }
    case 'playStadium':
    case 'playTrainer': return e.card === 'Rare Candy' ? null : move(`${e.card}`, 'play', `${e.card}`);
    case 'ability': return pokemon(e.card ?? '')?.at.some(x => x.n === e.attack)
      ? attack(e.card ?? '', e.attack ?? '', undefined)
      : move(`${e.card}: ${e.attack}`, 'use', `${e.card}'s ${e.attack}`);
    case 'attack': return attack(e.card ?? '', e.attack ?? '', e.target);
    default: return 'unread';
  }
}

/** The Energy an attack put back from the player's Pokémon into their hand, or undefined. */
function attackReturned(events: LogEvent[], at: number, me: string): string | undefined {
  for (let i = at + 1; events[i]?.sub; i++) {
    const e = events[i];
    if (e.kind === 'moveTo' && e.owner === me && e.target === 'their hand' && e.card && isEnergyCard(e.card)) return e.card;
  }
  return undefined;
}

/** An engine step as a play, null for "Pass", or 'unread'. */
function engineMove(raw: string, uid: number | undefined): Move | null | 'unread' {
  const named = splitFound(raw.trim()).text;
  const t = plainStep(named);
  if (t === 'Pass') return null;
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^Attach (.+) to (.+)$/)) && !/\(/.test(t)) return move(`${m[1]}|${m[2]}`, 'attach', named.slice('Attach '.length), { uid, loose: `attach ${m[1]}` });
  if ((m = t.match(/^(?:Evolve|Rare Candy) (.+) into (.+)$/))) return move(`${m[1]}|${m[2]}`, 'evolve', named.replace(/^(?:Evolve|Rare Candy) /, ''), { uid });
  if ((m = t.match(/^Bench (.+)$/))) return move(m[1], 'bench', m[1]);
  if ((m = t.match(/^Retreat (.+) for (.+?)(?: \(no Retreat Cost\))?$/))) return move(`${m[1]}|${m[2]}`, 'retreat', named.replace(/^Retreat | \(no Retreat Cost\)$/g, ''), { uid, loose: 'retreat' });
  if ((m = t.match(/^(.+?) uses (.+?) for \d+ on ([^,(:]+)(?:, Knocking it Out)?(?:, (.+))?$/))) return attack(m[1], m[2], m[3], m[4] ? { extra: m[4] } : {});
  if ((m = t.match(/^(.+?) on (.+)$/)) && trainer(m[1])) return move(m[1], 'play', `${m[1]} on ${m[2]}`, { detail: true });
  if (trainer(t)) return move(t, 'play', t);
  if ((m = t.match(/^(.+?): (.+)$/))) {
    const [, by, what] = m;
    // Judge and Iono: what they do to the other hand is the same however they're played.
    if (trainer(by)) return /^their hand /.test(what) ? move(by, 'play', by) : move(by, 'play', `${by} (${what})`, { detail: true });
    const ab = pokemon(by)?.ab?.find(x => what.startsWith(x.n));
    if (ab) return move(`${by}: ${ab.n}`, 'use', `${by}'s ${what}`, what === ab.n ? {} : { detail: true });
  }
  return 'unread';
}

/** Where the engine's line and the player's turn part, as short plays to list. */
export interface LineDiff {
  /** The moment the engine's line starts from, when that is partway through the turn ("your second Trade"). */
  after?: string;
  /** The plays both make, then the ones only the player or only the engine's line makes. */
  both: string[]; yours: string[]; mine: string[];
  /** The player also drew or searched with cards the engine's line leaves out, which `yours` doesn't list. */
  drew?: boolean;
}
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface DiffInput {
  /** The player's steps, and the same steps played on the log's boards (playOwnLine). */
  own: PlayedStep[]; ownPlayed: PlayStep[];
  /** The engine's line, and the same line played on the board (playLine). */
  plan: PlanStep[]; planPlayed: PlayStep[];
  events: LogEvent[]; me: string;
}

/** What the engine's line shares with the player's turn and where the two part; null when it can't tell. */
export function lineDiff({ own, ownPlayed, plan, planPlayed, events, me }: DiffInput): LineDiff | null {
  // A line that starts partway through the turn ("After your second Trade") goes on from the player's own board there.
  const from = plan[0]?.from;
  const steps = plan.map((p, i) => ({ p, uid: planPlayed[i]?.fx?.to })).slice(from === undefined ? 0 : 1);
  if (steps.some(s => s.p.from !== undefined)) return null;
  const mine: Move[] = [], theirs: Move[] = [];
  for (const [i, s] of own.entries()) {
    if (from !== undefined && s.idx < from) continue;
    const m = ownPlayed[i] ? ownMove(events[s.idx], ownPlayed[i], ownPlayed[i - 1], me) : 'unread';
    if (m === 'unread') return null;
    if (!m) continue;
    const e = events[s.idx], tag = tagStep(e);
    if (e.kind === 'attack') m.back = attackReturned(events, s.idx, me);
    mine.push(tag?.how ? { ...m, reveals: trainer(e.card ?? '')?.k === 'Supporter' ? 'supporter' : 'other' } : m);
    // Two Pokémon a search put onto the Bench at once (Buddy-Buddy Poffin) are one log event, with no step of their own.
    for (let j = s.idx + 1; events[j]?.sub; j++) {
      if (events[j].kind === 'drawManyToBench' && events[j].player === me) mine.push(...(events[j].cards ?? []).map(c => move(c, 'bench', c)));
    }
  }
  for (const s of steps) {
    const m = engineMove(s.p.text, s.uid);
    if (m === 'unread') return null;
    if (m) theirs.push(m);
  }

  // A Pokémon the engine's line benched itself has a made-up (negative) uid: its name is all there is to compare.
  const sameMon = (a?: number, b?: number) => a === undefined || b === undefined || a < 0 || b < 0 || a === b;
  const real = (a?: number) => a !== undefined && a >= 0;
  const same = (x: Move, m: Move) => (x.key === m.key && sameMon(x.uid, m.uid)) || (!!m.loose && x.loose === m.loose && real(m.uid) && x.uid === m.uid);
  const both: Move[] = [], engineOnly: Move[] = [], left = [...mine];
  for (const m of theirs) {
    const i = left.findIndex(x => same(x, m));
    if (i < 0) { engineOnly.push(m); continue; }
    if (m.detail) return null;
    const { back } = left[i];
    left.splice(i, 1);
    // The same attack, but the player took Energy back for it. Where the engine's line took the same one, nothing differs.
    if (back && m.extra?.includes(back)) { both.push({ ...m, extra: undefined }); continue; }
    both.push(m);
    if (!back) continue;
    left.push(move(`back|${back}`, 'put', `${back} back into your hand`));
    if (!m.extra) engineOnly.push(move(`back|${back}`, 'keep', `${back} attached`));
  }
  // A Supporter that draws still counts where the engine's line spends the turn's Supporter on another.
  const supporter = engineOnly.some(m => m.now.startsWith('play ') && trainer(m.key.slice('play '.length))?.k === 'Supporter');
  const yours = left.filter(m => !m.reveals || (m.reveals === 'supporter' && supporter));
  if (!engineOnly.length && !yours.length) return null;
  // Two copies its words can't tell apart: the same play on both sides would only confuse.
  if (yours.some(y => engineOnly.some(m => m.now === y.now))) return null;

  const say = (m: Move, extra = '') => upper(m.now) + (m.extra ? `${extra || ', '}${m.extra}` : '');
  return {
    ...(from === undefined ? {} : { after: plan[0].text.replace(/, holding .*$/, '').replace(/^After /, '') }),
    both: both.map(m => say(m, ', mine ')), yours: yours.map(m => upper(m.now)), mine: engineOnly.map(m => say(m)),
    ...(left.length > yours.length ? { drew: true } : {}),
  };
}
