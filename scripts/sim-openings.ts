// Real openings of the simulator's meta decks: the numbers behind the opening plans (SETUP_PLANS, src/sim/setup.ts;
// docs/simulator.md "Opening plans") and the real records the calibration checks against (REAL_RECORDS,
// src/sim/compare.ts). For each side whose deck maps to one of the simulator's DECKS (games.jsonl playerSimDeck /
// opponentSimDeck), it replays the log and counts the Pokémon in play at the end of the side's second own turn, by the
// card they came into play as (a Drakloak counts as its Dreepy, a Metang as its Beldum). It also counts who went first,
// what the coin-toss winner chose where the log shows it, and Pokémon a deck puts down far more often against one
// opponent (Lillie's Clefairy ex against Dragapult).
//
//   npx tsx scripts/sim-openings.ts <prepared dir> [--split train|val] [--from 2026-10-14] [--to 2026-12-13]
//                                   [--json plans.json] [--records records.json] [--min-share 0.5]
//
// The default is the train split's games of 2026-10-14 to 12-13. --split val takes the validation games instead (no
// date limit unless one is given). Openings leave out the engine regression set (splits/engine-test.json); the records
// keep it, as scripts/fullbench-split.ts does for REAL_RECORDS. There is no --split test: the held-out set is never
// read. --json writes the plans in SETUP_PLANS' board shape (board, vs, choose, source); --records writes [wins, games]
// per pair in REAL_RECORDS' shape and each deck's pooled record against the other decks.
import fs from 'node:fs';
import { join } from 'node:path';
import { parseLog } from '../src/engine/parser';
import { replay, type Snapshot } from '../src/engine/game';
import { SETUP_PLANS } from '../src/sim/setup';
import { LATER_RECORDS, REAL_RECORDS, sameList } from '../src/sim/compare';

interface Row { id: string; status: string; date: string; winner: 'player' | 'opponent'; playerSimDeck: string | null; opponentSimDeck: string | null }
interface Game { id: string; log: string; user: string; opponent: string }
type Plan = { board: Record<string, number>; vs?: { opp: string; oppHas: string[]; board: Record<string, number> }[]; choose?: 'first' | 'second'; source: string };

const args = process.argv.slice(2);
const arg = (name: string, d?: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : d; };
const dir = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const split = arg('split', 'train')!;
if (!dir || !fs.existsSync(join(dir, 'games.jsonl')) || !['train', 'val'].includes(split)) {
  console.error('Usage: npx tsx scripts/sim-openings.ts <prepared dir> [--split train|val] [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--json plans.json] [--records records.json] [--min-share 0.5]');
  process.exit(1);
}
const from = arg('from', split === 'train' ? '2026-10-14' : '0000')!;
const to = arg('to', split === 'train' ? '2026-12-13' : '9999')!;
const minShare = Number(arg('min-share', '0.5'));

const bundle = JSON.parse(fs.readFileSync(join(dir, 'splits', `${split}.bundle.json`), 'utf8')) as { games: Game[] };
const games = new Map(bundle.games.map(g => [g.id.replace(/^fullbench-/, ''), g]));
const engineTest = new Set(JSON.parse(fs.readFileSync(join(dir, 'splits', 'engine-test.json'), 'utf8')) as string[]);
const rows = fs.readFileSync(join(dir, 'games.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as Row)
  .filter(r => r.status === 'ok' && games.has(r.id) && r.date >= from && r.date <= to);

// ---- Openings ----
interface Side { deck: string; opp: string | null; board: Record<string, number>; turns: number; wentFirst: boolean | null; chose: 'first' | 'second' | null }
const sides: Side[] = [];
let failed = 0;
for (const r of rows) {
  if (engineTest.has(r.id) || (!r.playerSimDeck && !r.opponentSimDeck)) continue;
  const g = games.get(r.id)!;
  const parsed = parseLog(g.log);
  let snaps: Snapshot[];
  try { snaps = replay(parsed); } catch { failed++; continue; }
  const firstSeq = parsed.events.find(e => e.seq === 1);
  const choice = parsed.events.find(e => e.kind === 'first');
  for (const [deck, opp, name] of [[r.playerSimDeck, r.opponentSimDeck, g.user], [r.opponentSimDeck, r.playerSimDeck, g.opponent]] as const) {
    if (!deck) continue;
    // The board at the end of the side's second own turn, or its last own turn if the game ended sooner.
    let end: Snapshot | undefined, turns = 0;
    for (const s of snaps) if (s.turnPlayer === name && s.turn <= 2 && s.sides[name]) { end = s; turns = s.turn; }
    const board: Record<string, number> = {};
    for (const m of end ? [end.sides[name].active, ...end.sides[name].bench] : []) if (m) { const k = m.line[0] ?? m.name; board[k] = (board[k] ?? 0) + 1; }
    // The player who decided ("B decided to go second"); a `coin` event can name the player who only called the flip.
    const won = choice && choice.player === name ? (choice.card?.toLowerCase() as 'first' | 'second') : null;
    sides.push({ deck, opp, board, turns, wentFirst: firstSeq?.turnPlayer ? firstSeq.turnPlayer === name : null, chose: won });
  }
}

const pct = (x: number) => `${Math.round(100 * x)}%`;
const pct1 = (x: number) => `${(100 * x).toFixed(1)}%`;
const decks = [...new Set([...sides.map(s => s.deck), ...Object.keys(REAL_RECORDS)])].sort((a, b) => sides.filter(s => s.deck === b).length - sides.filter(s => s.deck === a).length);
const stats = (xs: Side[]) => {
  const names = [...new Set(xs.flatMap(s => Object.keys(s.board)))];
  return names.map(n => {
    const c = xs.map(s => s.board[n] ?? 0);
    return { name: n, mean: c.reduce((a, b) => a + b, 0) / xs.length, share: c.filter(x => x > 0).length / xs.length, median: [...c].sort((a, b) => a - b)[Math.floor(xs.length / 2)] };
  }).sort((a, b) => b.share - a.share || b.mean - a.mean);
};
// A plan's board: the Pokémon on at least --min-share of sides, at the copies most sides with one have (the median
// among them), most often in play first.
const boardOf = (xs: Side[]) => Object.fromEntries(stats(xs).filter(p => p.share >= minShare).map(p => {
  const c = xs.map(s => s.board[p.name] ?? 0).filter(x => x > 0).sort((a, b) => a - b);
  return [p.name, c[Math.floor((c.length - 1) / 2)]];
}));

const plans: Record<string, Plan> = {};
console.log(`${split} split, games ${from} to ${to}${split === 'val' && from === '0000' ? ' (whole split)' : ''}: ${rows.length} games, ${sides.length} sides with a sim deck (engine-test games left out), ${failed} games failed to replay.\n`);
for (const deck of decks) {
  const xs = sides.filter(s => s.deck === deck);
  if (!xs.length) { console.log(`## ${deck}: no sides\n`); continue; }
  const plan = SETUP_PLANS[deck];
  const short = xs.filter(s => s.turns < 2).length;
  const first = xs.filter(s => s.wentFirst === true).length, known = xs.filter(s => s.wentFirst !== null).length;
  const ch = { first: xs.filter(s => s.chose === 'first').length, second: xs.filter(s => s.chose === 'second').length };
  const nch = ch.first + ch.second;
  const choose = nch >= 10 && Math.max(ch.first, ch.second) >= (2 / 3) * nch ? (ch.first > ch.second ? 'first' : 'second') : undefined;
  console.log(`## ${deck}: ${xs.length} sides${short ? ` (${short} ended before their second turn: board at their last turn)` : ''}`);
  console.log(`Went first ${first} of ${known}; coin-toss winner chose first ${ch.first}, second ${ch.second}${choose ? ` -> choose ${choose}` : ''}${plan?.choose ? ` (plan: ${plan.choose})` : ''}.\n`);
  console.log('| Pokémon (as it came into play) | mean copies | share with 1+ | plan board |');
  console.log('|---|---|---|---|');
  const st = stats(xs);
  for (const p of st.filter(p => p.share >= 0.05 || plan?.board[p.name])) console.log(`| ${p.name} | ${p.mean.toFixed(2)} | ${pct1(p.share)} | ${plan?.board[p.name] ?? ''} |`);
  for (const n of Object.keys(plan?.board ?? {})) if (!st.some(p => p.name === n)) console.log(`| ${n} | 0.00 | 0% | ${plan!.board[n]} |`);
  const board = boardOf(xs);
  // The plan's own matchup additions, as counted here.
  for (const v of plan?.vs ?? []) {
    const ys = xs.filter(s => s.opp && SETUP_PLANS[s.opp]?.match.some(n => v.oppHas.includes(n)));
    console.log(`\nPlan addition against ${v.oppHas.join('/')} (${ys.length} sides): ${Object.keys(v.board).map(n => `${n} in play by turn 2 on ${pct1(ys.filter(s => s.board[n]).length / Math.max(1, ys.length))} (other opponents ${pct1(xs.filter(s => !ys.includes(s) && s.board[n]).length / Math.max(1, xs.length - ys.length))})`).join(', ')}.`);
  }
  // Matchup additions: a Pokémon on --min-share of the sides against one opponent (10+ sides) but under it overall.
  const vs: Plan['vs'] = [];
  for (const opp of decks.filter(o => o !== deck)) {
    const ys = xs.filter(s => s.opp === opp);
    if (ys.length < 10) continue;
    const extra = Object.fromEntries(Object.entries(boardOf(ys)).filter(([n]) => !(n in board)));
    if (Object.keys(extra).length) {
      vs.push({ opp, oppHas: SETUP_PLANS[opp]?.match ?? [], board: extra });
      console.log(`\nAgainst ${opp} (${ys.length} sides): ${Object.keys(extra).map(n => `${n} on ${pct(ys.filter(s => s.board[n]).length / ys.length)} (overall ${pct(st.find(p => p.name === n)!.share)})`).join(', ')}.`);
    }
  }
  plans[deck] = { board, ...(vs.length ? { vs } : {}), ...(choose ? { choose } : {}), source: `${split} ${from === '0000' ? 'split' : `window ${from} to ${to}`}, ${xs.length} sides` };
  const same = plan && JSON.stringify(Object.entries(board).sort()) === JSON.stringify(Object.entries(plan.board).sort());
  console.log(`\nDerived board: ${JSON.stringify(board)}${plan ? (same ? ' (same as SETUP_PLANS)' : `; SETUP_PLANS: ${JSON.stringify(plan.board)}`) : ''}\n`);
}
const jsonOut = arg('json');
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(plans, null, 1) + '\n');

// ---- Real records (REAL_RECORDS' shape; the whole split in the window, engine-test games kept) ----
// Only games where both sides play the simulator's build of their deck (`sameList`), as scripts/fullbench-split.ts counts.
const floors = new Map(fs.readFileSync(join(dir, 'decks.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as { game: string; side: string; floor: Record<string, number> }).map(d => [`${d.game}|${d.side}`, d.floor]));
const vsRec: Record<string, Record<string, [number, number]>> = {};
for (const r of rows) {
  const a = r.playerSimDeck, b = r.opponentSimDeck, won = r.winner === 'player' ? 1 : 0;
  if (!a || !b || a === b || !sameList(a, floors.get(`${r.id}|player`) ?? {}) || !sameList(b, floors.get(`${r.id}|opponent`) ?? {})) continue;
  for (const [x, y, w] of [[a, b, won], [b, a, 1 - won]] as const) { const p = ((vsRec[x] ??= {})[y] ??= [0, 0]); p[0] += w; p[1]++; }
}
const sortObj = <T,>(o: Record<string, T>) => Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]]));
// Every pair REAL_RECORDS has, [0, 0] where the window has no game, so the result drops in for it.
for (const [a, o] of Object.entries(REAL_RECORDS)) for (const b of Object.keys(o)) (vsRec[a] ??= {})[b] ??= [0, 0];
const recs = sortObj(Object.fromEntries(Object.entries(vsRec).map(([k, v]) => [k, sortObj(v)])));
const pooled = Object.fromEntries(Object.entries(recs).map(([k, v]) => [k, Object.values(v).reduce<[number, number]>((s, x) => [s[0] + x[0], s[1] + x[1]], [0, 0])]));
const nGames = Object.values(recs).reduce((n, o) => n + Object.values(o).reduce((m, x) => m + x[1], 0), 0) / 2;
console.log(`## Records: ${nGames} games between two different sim decks\n`);
console.log('| deck | ' + decks.join(' | ') + ' | pooled |');
console.log('|---|' + decks.map(() => '---').join('|') + '|---|');
for (const a of decks) {
  const cell = (r?: [number, number]) => (r?.[1] ? `${r[0]}–${r[1] - r[0]} (${pct(r[0] / r[1])})` : '');
  console.log(`| ${a} | ${decks.map(b => (a === b ? '–' : cell(recs[a]?.[b]))).join(' | ')} | ${cell(pooled[a])} |`);
}
if (split === 'train' && from === '2026-10-14' && to === '2026-12-13') {
  // REAL_RECORDS also holds Kangaskhan/Ogerpon's later games, which this crawl doesn't have.
  for (const [b, [w, n]] of Object.entries(LATER_RECORDS)) for (const [x, y, k] of [['kangaskhanOgerpon', b, w], [b, 'kangaskhanOgerpon', n - w]] as const) {
    const [w0, n0] = recs[x]?.[y] ?? [0, 0];
    (recs[x] ??= {})[y] = [w0 + k, n0 + n];
  }
  const diffs = Object.entries(REAL_RECORDS).flatMap(([a, o]) => Object.entries(o).filter(([b, r]) => JSON.stringify(recs[a]?.[b]) !== JSON.stringify(r)).map(([b, r]) => `${a} v ${b}: REAL_RECORDS ${JSON.stringify(r)}, here ${JSON.stringify(recs[a]?.[b] ?? null)}`));
  console.log(diffs.length ? `\nDifferences from REAL_RECORDS:\n${diffs.join('\n')}` : '\nSame as REAL_RECORDS.');
}
const recOut = arg('records');
// One line a deck, as REAL_RECORDS is written.
const lines = (o: Record<string, unknown>) => `{\n${Object.entries(o).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n }`;
if (recOut) fs.writeFileSync(recOut, `{\n "split": "${split}", "from": "${rows.map(r => r.date).sort()[0]}", "to": "${rows.map(r => r.date).sort().at(-1)}", "games": ${nGames},\n "vs": ${lines(recs)},\n "pooled": ${lines(sortObj(pooled))}\n}\n`);
