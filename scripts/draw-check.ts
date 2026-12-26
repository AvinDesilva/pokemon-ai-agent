// The draw-Supporter check on fullbench training games (docs/draw-supporter-plan.md):
//
//   npx tsx scripts/draw-check.ts <prepared dir> [--games N] [--shard i/n] [--ids a,b] [--json out.json] [--sample sample.json]
//   npx tsx scripts/draw-check.ts --merge out.json part1.json part2.json ... [--sample sample.json]
//
// Reads only the training games outside the engine regression set (scripts/fullbench-meta.ts); the held-out test bundle is
// never read. fullbench games have no saved deck list, so draws are sampled from a list the meta guesser completes.
//
// Reports how many turns the check ran on, how labels moved, and the time it took. --sample writes the review sample: turns
// a person can judge blind (the board and hand when the Supporter was chosen, the cards it could draw, the choices and
// what the player did), picked across the ways the check changes a verdict, with a few unchanged turns as decoys.
import { readFileSync, writeFileSync } from 'node:fs';
import { analyze } from '../src/engine/analyze';
import { ENGINE_VERSION, type TurnReview } from '../src/engine/policy';
import { engineStamp, stampText } from './engine-stamp';
import type { Mon } from '../src/engine/game';
import { rng, seedOf } from '../src/engine/order';
import { turnDraw } from '../src/engine/parser';
import { trainingGames, metaFor } from './fullbench-meta';

const args = process.argv.slice(2);
const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const jsonOut = opt('--json'), sampleOut = opt('--sample'), maxGames = Number(opt('--games') ?? Infinity), shard = opt('--shard');
const merging = args.includes('--merge');
const values = new Set([jsonOut, sampleOut, opt('--games'), shard, opt('--ids')]);
const dir = merging ? '' : args.find(a => !a.startsWith('--') && !values.has(a)) ?? '';
if (!dir && !merging) { console.error('Usage: npx tsx scripts/draw-check.ts <prepared dir> [--games N] [--json out.json] [--sample sample.json]'); process.exit(1); }

/** One checked turn, with what a reviewer needs to judge it blind. */
interface Item {
  key: string; game: string; seq: number; turn: number; kind: string;
  me: string; opp: string;
  /** The board and hand at the moment the Supporter was chosen (just before the one played, or the turn's start). */
  mine: Side; theirs: Side; stadium?: string; hand: string[]; handUnknown: number;
  /** The cards the draws could come from, and how many of each. */
  unseen: Record<string, number>;
  /** What the player did this turn, from the log. */
  played: string[];
  /** The engine's verdict (hidden on the review page until answered). */
  engine: { labelBefore: string; label: string; gapBefore: number; gap: number; text: string; plan: string[];
    options: { card: string; via?: string; draws: number; value: number; beats: number; before: string[]; asPlayed?: number }[]; other?: number; playedSupporter?: string };
}
interface Side { a: MonView | null; b: MonView[]; p: number; deck: number; discard: number }
interface MonView { n: string; e: string[]; t: string[]; d: number }

const res = {
  engine: ENGINE_VERSION, pending: engineStamp().pending, games: 0, turns: 0, checked: 0, skipped: {} as Record<string, number>,
  moved: {} as Record<string, number>, up: 0, down: 0, playedChecked: 0, heldChecked: 0,
  msPerGame: [] as number[], items: [] as Item[],
};

const view = (m: Mon | null): MonView | null => (m ? { n: m.name, e: [...m.energy], t: [...m.tools], d: m.damage } : null);
const kindOf = (r: TurnReview): string => {
  const d = r.draw!;
  if (d.label !== d.labelBefore) {
    if (d.played) return d.gap < d.gapBefore ? 'played-right-call' : 'played-wrong-call';
    return 'should-have-drawn';
  }
  return 'unchanged';
};

if (merging) {
  const parts = args.filter(a => a.endsWith('.json') && a !== jsonOut && a !== sampleOut).map(f => JSON.parse(readFileSync(f, 'utf8')) as typeof res);
  for (const p of parts) {
    res.games += p.games; res.turns += p.turns; res.checked += p.checked; res.up += p.up; res.down += p.down;
    res.playedChecked += p.playedChecked; res.heldChecked += p.heldChecked; res.msPerGame.push(...p.msPerGame); res.items.push(...p.items);
    for (const [k, v] of Object.entries(p.skipped)) res.skipped[k] = (res.skipped[k] ?? 0) + v;
    for (const [k, v] of Object.entries(p.moved)) res.moved[k] = (res.moved[k] ?? 0) + v;
  }
} else {
  const only = opt('--ids') ? new Set(opt('--ids')!.split(',')) : null;
  const games = trainingGames(dir, maxGames, shard).filter(g => !only || only.has(g.id));
  const metaOf = metaFor(dir);
  for (const g of games) {
    const meta = metaOf(g);
    const t0 = performance.now();
    const a = analyze(g.log, '', false, { draw: { meta } });
    res.msPerGame.push(Math.round(performance.now() - t0));
    if ('error' in a) continue;
    res.games++;
    for (const r of a.reviews) {
      res.turns++;
      if (r.drawSkipped) res.skipped[r.drawSkipped] = (res.skipped[r.drawSkipped] ?? 0) + 1;
      const d = r.draw;
      if (!d) continue;
      res.checked++;
      if (d.played) res.playedChecked++; else res.heldChecked++;
      if (d.label !== d.labelBefore) {
        const k = `${d.labelBefore} -> ${d.label}`;
        res.moved[k] = (res.moved[k] ?? 0) + 1;
        if (d.gap > d.gapBefore) res.up++; else res.down++;
      }
      // The moment the check judged from: just before the draw Supporter played, or just after the turn's draw.
      const at = d.at === 'supporter'
        ? a.parsed.events.slice(r.startEvent + 1, r.endEvent + 1).find(e => !e.sub && e.kind === 'playTrainer' && e.player === a.user && e.card === d.played)!.idx
        : (turnDraw(a.parsed.events, r.startEvent, a.user)?.idx ?? r.startEvent) + 1;
      const s = a.snaps[at];
      const side = (who: string): Side => ({ a: view(s.sides[who].active), b: s.sides[who].bench.map(m => view(m)!), p: s.sides[who].prizesLeft, deck: s.sides[who].deck, discard: s.sides[who].discard.length });
      res.items.push({
        key: `${g.id}#${r.seq}`, game: g.id, seq: r.seq, turn: r.turn, kind: kindOf(r), me: a.userDeck, opp: a.oppDeck,
        mine: side(a.user), theirs: side(a.opponent), ...(s.stadium ? { stadium: s.stadium.name } : {}),
        hand: [...s.sides[a.user].handKnown, ...(a.hidden[at] ?? [])], handUnknown: Math.max(0, s.sides[a.user].handUnknown - (a.hidden[at]?.length ?? 0)),
        unseen: d.unseen,
        played: a.parsed.events.slice(r.startEvent + 1, r.endEvent + 1).filter(e => e.player === a.user || !e.sub).map(e => e.raw).filter(Boolean).slice(0, 60),
        engine: { labelBefore: d.labelBefore, label: d.label, gapBefore: d.gapBefore, gap: d.gap, text: d.text, plan: r.plan.map(p => p.text),
          options: d.options.map(o => ({ card: o.card, ...(o.via ? { via: o.via } : {}), draws: o.draws, value: o.value, beats: o.beats, before: o.before, ...(o.asPlayed !== undefined ? { asPlayed: o.asPlayed } : {}) })),
          ...(d.other !== undefined ? { other: d.other } : {}), ...(d.played ? { playedSupporter: d.played } : {}) },
      });
    }
    process.stderr.write(`\r${res.games}/${games.length}`);
  }
}

const ms = [...res.msPerGame].sort((a, b) => a - b);
console.log(`\nEngine ${stampText()}. Training games: ${res.games} (engine-test and the held-out test bundle left out); turns ${res.turns}`);
console.log(`Draw check ran on ${res.checked} turns (${res.playedChecked} where a draw Supporter was played, ${res.heldChecked} where one was held or reachable); skipped: ${JSON.stringify(res.skipped)}`);
console.log(`Labels moved on ${res.up + res.down} turns: ${res.up} got a bigger gap, ${res.down} a smaller one. ${JSON.stringify(res.moved)}`);
const kinds: Record<string, number> = {};
for (const it of res.items) kinds[it.kind] = (kinds[it.kind] ?? 0) + 1;
console.log(`By kind: ${JSON.stringify(kinds)}`);
console.log(`Time per game (review + draw check): median ${ms[Math.floor(ms.length / 2)] ?? 0} ms, 90th ${ms[Math.floor(ms.length * 0.9)] ?? 0} ms, max ${ms.at(-1) ?? 0} ms`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(res));

if (sampleOut) {
  // The review sample: up to 8 turns of each kind that changed a verdict, one per game, and 6 unchanged decoys, shuffled.
  const r = rng(seedOf(`draw-sample-${res.engine}`));
  const shuffle = <T>(xs: T[]) => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const pick: Item[] = [];
  const games = new Set<string>();
  const take = (kind: string, n: number) => {
    for (const it of shuffle(res.items.filter(x => x.kind === kind))) {
      if (pick.filter(x => x.kind === kind).length >= n) break;
      if (games.has(it.game)) continue;
      games.add(it.game); pick.push(it);
    }
  };
  take('should-have-drawn', 8); take('played-wrong-call', 8); take('played-right-call', 8); take('unchanged', 6);
  writeFileSync(sampleOut, JSON.stringify(shuffle(pick), null, 1));
  console.log(`Review sample: ${pick.length} turns written to ${sampleOut}`);
}
