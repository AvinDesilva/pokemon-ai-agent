import type { Snapshot, Side, Mon } from '../engine/game';
import type { Knowledge } from '../engine/knowledge';
import { prizeValue, stageOf, hpEstimate } from '../engine/knowledge';
import type { Highlight } from '../engine/policy';

const ENERGY_COLORS: [RegExp, string][] = [
  [/psychic/i, '#9b5de5'], [/fire/i, '#e4572e'], [/water/i, '#3a86ff'], [/grass/i, '#2fa86b'],
  [/lightning/i, '#f2b705'], [/fighting/i, '#b5651d'], [/darkness/i, '#3d3d5c'], [/metal/i, '#8d99ae'],
  [/fairy/i, '#f06cae'], [/dragon/i, '#c9a227'],
];
export const energyColor = (n: string) => ENERGY_COLORS.find(([r]) => r.test(n))?.[1] ?? '#a0a4ab';

interface Marks { active: Set<string>; engine: Highlight | null }

function tagsFor(name: string, engine: Highlight | null, mine: boolean): string[] {
  if (!engine) return [];
  const t: string[] = [];
  if (mine) {
    if (engine.attachTo === name) t.push('attach');
    if (engine.attacker === name) t.push('attack');
    if (engine.evolved?.includes(name)) t.push('evolve');
    if (engine.benched?.includes(name)) t.push('bench');
  } else {
    if (engine.target === name) t.push('target');
    if (engine.gust === name) t.push('gust');
  }
  return t;
}

function MonCard({ mon, k, big, marks, mine }: { mon: Mon; k: Knowledge; big?: boolean; marks: Marks; mine: boolean }) {
  const st = stageOf(k, mon.name);
  const pv = prizeValue(mon.name, k.ids);
  const hp = hpEstimate(k, mon.name);
  const tags = tagsFor(mon.name, marks.engine, mine);
  const cls = ['mon', big ? 'big' : '', marks.active.has(mon.name) ? 'pulse' : '', tags.length ? 'engine' : ''].join(' ');
  return (
    <div className={cls} title={mon.line.join(' → ')}>
      {/* The engine's marks (attack, target, gust...) take the stage's place, so the Prize value beside it stays in view:
          it's what a target or gust is judged by. */}
      <div className="mon-top">
        {tags.length > 0
          ? <span className="tags">{tags.map(t => <span key={t}>{t}</span>)}</span>
          : <span className="stage">{st === 0 ? 'Basic' : `Stage ${st}`}</span>}
        {pv > 1 && <span className="pv" title={`${pv} Prize cards if Knocked Out`}>{pv}P</span>}
      </div>
      <div className="mon-name">{mon.name}</div>
      {/* Energy and tools on the left, damage on the right, along the bottom: the card's height can shrink without
          the damage covering the name. */}
      <div className="mon-foot">
        <div className="pips">
          {mon.energy.map((e, i) => <span key={i} className="pip" style={{ background: energyColor(e) }} title={e} />)}
          {mon.tools.map((t, i) => <span key={'t' + i} className="tool" title={t}>T</span>)}
        </div>
        {mon.damage > 0 && (
          <div className="dmg" title={`HP ${hp.known === 'guess' ? 'guess' : 'estimate'}: ~${hp.hp}`}>
            {mon.damage}
          </div>
        )}
      </div>
    </div>
  );
}

function Prizes({ side }: { side: Side }) {
  return (
    <div className="prizes" aria-label={`${side.prizesLeft} Prize cards left`}>
      {Array.from({ length: 6 }, (_, i) => <span key={i} className={i < side.prizesLeft ? 'prize' : 'prize taken'} />)}
    </div>
  );
}

function Counters({ side }: { side: Side }) {
  const hand = side.handKnown.length + side.handUnknown;
  return (
    <div className="counters">
      {/* The player's name, shown here in place of the half's label when the board is fitted to a pinned column. */}
      <span className="who">{side.name}</span>
      <span title="Cards in deck (approximate)"><b>{Math.max(0, side.deck)}</b>deck</span>
      <span title="Cards in hand"><b>{hand}</b>hand</span>
      <span title="Cards in discard pile"><b>{side.discard.length}</b>discard</span>
    </div>
  );
}

function Half({ side, k, mine, marks, isTurn }: { side: Side; k: Knowledge; mine: boolean; marks: Marks; isTurn: boolean }) {
  const bench = (
    <div className="bench">
      {side.bench.map(m => <MonCard key={m.uid} mon={m} k={k} marks={marks} mine={mine} />)}
      {Array.from({ length: Math.max(0, 5 - side.bench.length) }, (_, i) => <div key={'e' + i} className="slot" />)}
    </div>
  );
  const row = (
    <div className="active-row">
      <Prizes side={side} />
      <div className="active-wrap">
        {side.active ? <MonCard mon={side.active} k={k} big marks={marks} mine={mine} /> : <div className="slot big" />}
      </div>
      <Counters side={side} />
    </div>
  );
  return (
    <section className={`half ${mine ? 'mine' : 'theirs'} ${isTurn ? 'is-turn' : ''}`}>
      <div className="half-label">{mine ? 'You' : 'Opponent'} · {side.name}</div>
      {mine ? <>{row}{bench}</> : <>{bench}{row}</>}
    </section>
  );
}

export function Mat({ snap, user, opponent, k, activeNames, engine }: {
  snap: Snapshot; user: string; opponent: string; k: Knowledge; activeNames: string[]; engine: Highlight | null;
}) {
  const marks: Marks = { active: new Set(activeNames), engine };
  return (
    <div className="mat">
      <Half side={snap.sides[opponent]} k={k} mine={false} marks={marks} isTurn={snap.turnPlayer === opponent} />
      <div className="midline">
        <span className="turn-chip">{snap.turn === 0 ? 'Setup' : `Turn ${snap.turn}`}</span>
        {snap.stadium ? <span className="stadium" title={`Played by ${snap.stadium.owner}`}>{snap.stadium.name}</span> : <span className="stadium empty">No Stadium</span>}
      </div>
      <Half side={snap.sides[user]} k={k} mine marks={marks} isTurn={snap.turnPlayer === user} />
    </div>
  );
}
