// What the last open Bench spot is worth, for docs/bench-room-value.md.
//
//   npx tsx scripts/bench-room.ts [--games 1000] [--seed 80000000] [--jobs 4] [--json events.json]
//
// Every deck in DECKS against every other: at each turn a side ends with one Bench spot open, the game is played on with
// the spot, without it, with an ordinary Pokémon in it, and with an extra Prize card (src/sim/benchRoom.ts).
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { W } from '../src/engine/policy';
import { DECKS } from '../src/sim/index';
import { roomEvents, roomValue, type RoomEvent } from '../src/sim/benchRoom';
import type { Estimate } from '../src/sim/itemLock';

// `--from events.json` reports on a saved run.
const args = process.argv.slice(2);
const arg = (name: string, d: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : d; };
const names = Object.keys(DECKS), games = +arg('games', '1000'), jobs = +arg('jobs', '4'), seed0 = +arg('seed', '80000000');
type Tagged = RoomEvent & { deck: string; against: string };

/** What filling the spot adds with a Pokémon still to come less with none, in points of win chance: compared within each
 *  deck and turn, weighed by how many of both kinds it has, with the standard error from resampling whole games. */
function sameDeckAndTurn(events: Tagged[], rounds = 500): { diff: number; se: number } {
  const byGame = new Map<number, { cell: string; some: boolean; add: number }[]>();
  for (const e of events) {
    if (e.fill === undefined) continue;
    const row = { cell: `${e.deck} ${e.turn}`, some: e.hidden.length + e.held.length > 0, add: e.fill - e.open };
    byGame.set(e.game, [...(byGame.get(e.game) ?? []), row]);
  }
  const all = [...byGame.values()];
  const diff = (sample: typeof all) => {
    const cells = new Map<string, number[]>(); // sum and count with some to come, then with none
    for (const g of sample) for (const r of g) {
      const c = cells.get(r.cell) ?? [0, 0, 0, 0], i = r.some ? 0 : 2;
      c[i] += r.add; c[i + 1]++;
      cells.set(r.cell, c);
    }
    let sum = 0, weight = 0;
    for (const [a, na, b, nb] of cells.values()) if (na && nb) { const w = (na * nb) / (na + nb); sum += w * (a / na - b / nb); weight += w; }
    return (100 * sum) / weight;
  };
  let seed = 1;
  const rand = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 2 ** 32; };
  const draws = Array.from({ length: rounds }, () => diff(all.map(() => all[Math.floor(rand() * all.length)])));
  const mean = draws.reduce((x, y) => x + y, 0) / rounds;
  return { diff: diff(all), se: Math.sqrt(draws.reduce((x, y) => x + (y - mean) ** 2, 0) / (rounds - 1)) };
}

if (arg('worker', '')) {
  const k = +arg('worker', '') - 1, out: Tagged[] = [];
  for (const [i, deck] of names.entries()) for (const [j, against] of names.entries()) {
    if (deck === against) continue;
    for (let g = k; g < games; g += jobs) {
      const seat = (Math.floor(g / jobs) % 2) as 0 | 1, [a, b] = seat === 0 ? [deck, against] : [against, deck];
      for (const e of roomEvents(DECKS[a], DECKS[b], seed0 + (i * names.length + j) * 100_000 + g, seat)) out.push({ ...e, deck, against });
    }
  }
  process.stdout.write(JSON.stringify(out));
} else {
  const run = (k: number) => new Promise<Tagged[]>((res, rej) => {
    const ch = spawn('npx', ['tsx', process.argv[1], '--games', `${games}`, '--jobs', `${jobs}`, '--seed', `${seed0}`, '--worker', `${k + 1}`], { stdio: ['ignore', 'pipe', 'inherit'] });
    const buf: Buffer[] = [];
    ch.stdout.on('data', d => buf.push(d));
    ch.on('close', code => (code === 0 ? res(JSON.parse(Buffer.concat(buf).toString())) : rej(new Error(`worker exited ${code}`))));
  });
  const events: Tagged[] = arg('from', '') ? JSON.parse(readFileSync(arg('from', ''), 'utf8')) : (await Promise.all(Array.from({ length: jobs }, (_, k) => run(k)))).flat();
  if (arg('json', '')) writeFileSync(arg('json', ''), JSON.stringify(events));
  const row = (...cells: (string | number)[]) => console.log(`| ${cells.join(' | ')} |`);
  const pts = (e: Estimate, by: number, d: number) => `${(e.mean * by).toFixed(d)} (${(e.lo * by).toFixed(d)} to ${(e.hi * by).toFixed(d)})`;
  const line = (name: string, es: RoomEvent[]) => {
    if (es.length < 200) { row(name, es.length, 'too few', '', '', ''); return; }
    const v = roomValue(es);
    row(name, v.events, pts(v.spot, 100, 1), pts(v.ratio, W.prizes, 0), pts(v.fill, 100, 1), pts(v.fillRatio, W.prizes, 0));
  };
  console.log(`${events.length} turns that ended with one spot open.\n`);
  row('Turns', 'Count', 'Having the spot adds to win chance (points of %)', `In engine points (Prize card = ${W.prizes})`, 'Filling it now adds (points of %)', 'In engine points');
  row(...Array(6).fill('---'));
  const n = (e: RoomEvent) => e.hidden.length + e.held.length, has = (e: RoomEvent, c: string) => [...e.hidden, ...e.held].includes(c);
  line('All', events);
  line('None still to come', events.filter(e => !n(e)));
  const some = events.filter(e => n(e) > 0);
  line('Some still to come', some); // the engine's question, and the weight
  line('One still to come', events.filter(e => n(e) === 1));
  line('Two or more', events.filter(e => n(e) > 1));
  line('In hand', events.filter(e => e.held.length > 0));
  line('Not in hand, in the deck or Prize cards', events.filter(e => !e.held.length && e.hidden.length > 0));
  line('Only Fezandipiti ex', events.filter(e => has(e, 'Fezandipiti ex') && !has(e, 'Meowth ex')));
  line('Only Meowth ex', events.filter(e => !has(e, 'Fezandipiti ex') && has(e, 'Meowth ex')));
  line('Both', events.filter(e => has(e, 'Fezandipiti ex') && has(e, 'Meowth ex')));
  for (const t of [1, 2, 3, 4, 5]) line(`Some, turn ${t}`, some.filter(e => e.turn === t));
  line('Some, turn 6 or later', some.filter(e => e.turn > 5));
  line('Some, no other Basic to come', some.filter(e => !e.basics));
  line('None, without festival', events.filter(e => !n(e) && e.deck !== 'festival'));
  line('None, other Basics to come', events.filter(e => !n(e) && e.basics > 0));
  for (const d of names) line(`Some, ${d}`, some.filter(e => e.deck === d));
  const gap = sameDeckAndTurn(events);
  console.log(`\nFilling the spot, turns with some to come less turns with none, within the same deck and turn: ${gap.diff.toFixed(1)} points of win chance (standard error ${gap.se.toFixed(1)}).`);
}
