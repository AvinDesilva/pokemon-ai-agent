// What Budew's Item lock (Itchy Pollen) is worth, for docs/item-lock-value.md.
//
//   npx tsx scripts/item-lock.ts sim  [--games 4000] [--seed 60000000] [--jobs 4] [--json events.json]
//   npx tsx scripts/item-lock.ts real <prepared dir>
//   npx tsx scripts/item-lock.ts labels <prepared dir> [--jobs 4]
//
// sim: the simulator's Dragapult and N's Zoroark lists (the two with Budew) against every other deck in DECKS. At each
// Itchy Pollen the game is played on with the lock, without it, and with an extra Prize card (src/sim/itemLock.ts).
// real: what players did on the turn after Itchy Pollen, against the same decks on the same turn of the game without
// it, and how often the locking side won. Real games can't be played twice, so this shows what goes with a lock, not what
// the lock causes.
// labels: how the engine rates the turns players ended with Itchy Pollen today, and if a lock were worth more points. It
// adds the points to the line played and to each of the engine's lines that locks, among the lines a review keeps.
// real and labels read the train split less the engine regression set, never the held-out test games.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { trainer, withCardIds } from '../src/engine/cards';
import { parseLog, type LogEvent } from '../src/engine/parser';
import { tryAnalyze } from '../src/engine/analyze';
import { ENGINE_VERSION, labelFor, W, type Label, type PlanStep } from '../src/engine/policy';
import { DECKS } from '../src/sim/index';
import { lockEvents, lockValue, type Estimate, type LockEvent, type TurnUse } from '../src/sim/itemLock';

const [mode, ...args] = process.argv.slice(2);
const arg = (name: string, d: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : d; };
const USES = ['items', 'evolved', 'supporter', 'attacked', 'prizes'] as const satisfies readonly (keyof TurnUse)[];
const USE_NAMES = 'Items played | Evolutions | Supporters | Attacked | Prize cards taken';
const row = (...cells: (string | number)[]) => console.log(`| ${cells.join(' | ')} |`);

type Tagged = LockEvent & { deck: string; against: string };

function simPair(deck: string, against: string, g0: number, g1: number): Tagged[] {
  const names = Object.keys(DECKS), seed = Number(arg('seed', '60000000')) + (names.indexOf(deck) * names.length + names.indexOf(against)) * 1_000_000;
  const out: Tagged[] = [];
  for (let g = g0; g < g1; g++) {
    const seat = (g % 2) as 0 | 1, [a, b] = seat === 0 ? [deck, against] : [against, deck];
    for (const e of lockEvents(DECKS[a], DECKS[b], seed + g, seat)) out.push({ ...e, deck, against });
  }
  return out;
}

/** Runs this script in another process and reads the JSON it prints. */
const run = <T>(argv: string[]) => new Promise<T>((res, rej) => {
  const ch = spawn('npx', ['tsx', process.argv[1], ...argv], { stdio: ['ignore', 'pipe', 'inherit'] });
  const buf: Buffer[] = [];
  ch.stdout.on('data', d => buf.push(d));
  ch.on('close', code => (code === 0 ? res(JSON.parse(Buffer.concat(buf).toString())) : rej(new Error(`worker exited ${code}`))));
});

async function sim() {
  const games = Number(arg('games', '4000')), jobs = Number(arg('jobs', '4'));
  const work = arg('worker', '');
  if (work) {
    const out = work.split(';').flatMap(x => { const [d, o, g0, g1] = x.split(','); return simPair(d, o, +g0, +g1); });
    process.stdout.write(JSON.stringify(out));
    return;
  }
  const pairs = ['dragapult', 'zoroark'].flatMap(d => Object.keys(DECKS).filter(o => o !== d).map(o => [d, o]));
  const part = (k: number) => pairs.map(([d, o]) => [d, o, Math.floor(k * games / jobs), Math.floor((k + 1) * games / jobs)].join(',')).join(';');
  const events = (await Promise.all(Array.from({ length: jobs }, (_, k) => run<Tagged[]>(['sim', '--seed', arg('seed', '60000000'), '--worker', part(k)])))).flat();
  if (arg('json', '')) writeFileSync(arg('json', ''), JSON.stringify(events));

  const pts = (e: Estimate, by = 1) => `${(e.mean * by).toFixed(by === W.prizes ? 0 : 1)} (${(e.lo * by).toFixed(by === W.prizes ? 0 : 1)} to ${(e.hi * by).toFixed(by === W.prizes ? 0 : 1)})`;
  console.log(`${games} games a pair, ${events.length} locks.\n`);
  row('Locks', 'Count', 'Lock adds to win chance, points of %', 'A Prize card adds, points of %', `Lock on the engine's scale (Prize card = ${W.prizes})`);
  row('---', '---', '---', '---', '---');
  const line = (name: string, es: LockEvent[]) => {
    if (es.length < 100) { row(name, es.length, 'too few', '', ''); return; }
    const v = lockValue(es);
    row(name, v.events, pts(v.lock, 100), pts(v.prize, 100), pts(v.ratio, W.prizes));
  };
  line('All', events);
  for (const [t, name] of [[2, "Opponent's 2nd turn"], [3, '3rd turn'], [4, '4th turn']] as const) line(name, events.filter(e => e.turn === t));
  line('5th turn or later', events.filter(e => e.turn >= 5));
  for (const h of [0, 1, 2]) line(`${h} Items in their hand`, events.filter(e => e.held === h));
  line('3 or more Items in their hand', events.filter(e => e.held >= 3));
  for (const d of ['dragapult', 'zoroark']) line(`Played by ${d}`, events.filter(e => e.deck === d));
  for (const o of Object.keys(DECKS)) line(`Against ${o}`, events.filter(e => e.against === o));

  console.log('\nThe locked turn itself, means:\n');
  row('Turn', 'Copy', USE_NAMES);
  row(...Array(7).fill('---'));
  for (const [name, es] of [['2nd', events.filter(e => e.turn === 2)], ['3rd', events.filter(e => e.turn === 3)], ['All', events]] as const) {
    for (const c of ['lock', 'free'] as const) row(name, c === 'lock' ? 'Locked' : 'Not locked', ...USES.map(u => mean(es.map(e => e.used[c][u])).toFixed(2)));
  }
}
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;

/** One player's turn in a real game. */
interface RealTurn extends TurnUse { game: string; deck: string; turn: number; locked: boolean; facedBudew: boolean; won: boolean }

interface Game { id: string; log: string; user: string; opponent: string; userDeck: string; oppDeck: string; winner?: string }
/** The train games outside the engine regression set. */
function trainGames(dir: string): Game[] {
  const read = (f: string) => JSON.parse(readFileSync(join(dir, 'splits', f), 'utf8'));
  const left = new Set(read('engine-test.json') as string[]);
  return (read('train.bundle.json') as { games: Game[] }).games.filter(g => !left.has(g.id.replace(/^fullbench-/, '')));
}

function realTurns(dir: string): RealTurn[] {
  const out: RealTurn[] = [];
  for (const g of trainGames(dir)) {
    if (!g.winner) continue;
    const parsed = parseLog(g.log);
    withCardIds(parsed.cardIds, () => {
      const evs = parsed.events;
      const heads = evs.filter(e => e.kind === 'turn' && e.player);
      let lastAttack: string | undefined;
      heads.forEach((h, i) => {
        const me = h.player!, them = me === g.user ? g.opponent : g.user;
        const end = heads[i + 1]?.idx ?? evs.length;
        const mine = evs.filter(e => e.idx > h.idx && e.idx < end);
        const by = (kind: LogEvent['kind']) => mine.filter(e => e.kind === kind && e.player === me);
        const kindOf = (e: LogEvent) => trainer(e.card ?? '')?.k;
        const attack = by('attack').at(-1)?.attack;
        // The last turn of a conceded game is cut short, so it says nothing about what the lock stopped.
        const whole = !!heads[i + 1];
        if (whole) out.push({
          game: g.id, deck: me === g.user ? g.userDeck : g.oppDeck, turn: Math.ceil((i + 1) / 2), locked: lastAttack === 'Itchy Pollen',
          facedBudew: evs.some(e => e.idx < h.idx && e.card === 'Budew' && (e.player === them || e.owner === them)), won: g.winner === me,
          items: by('playTrainer').filter(e => kindOf(e) === 'Item').length, supporter: by('playTrainer').filter(e => kindOf(e) === 'Supporter').length,
          evolved: by('evolve').length, attacked: +!!attack, prizes: by('prize').reduce((n, e) => n + (e.count ?? 1), 0),
        });
        lastAttack = attack;
      });
    });
  }
  return out;
}

function real() {
  const turns = realTurns(args[0]);
  const locked = turns.filter(t => t.locked);
  console.log(`${new Set(turns.map(t => t.game)).size} games, ${locked.length} locked turns in ${new Set(locked.map(t => t.game)).size} games. Items on locked turns: ${locked.reduce((n, t) => n + t.items, 0)}.\n`);
  // Each locked turn is set beside the unlocked turns of the same deck on the same turn of the game.
  const key = (t: RealTurn) => `${t.deck}|${t.turn}`;
  const compare = (name: string, ls: RealTurn[], pool: RealTurn[]) => {
    const groups = new Map<string, RealTurn[]>();
    for (const t of pool) groups.set(key(t), [...(groups.get(key(t)) ?? []), t]);
    const matched = ls.filter(t => (groups.get(key(t))?.length ?? 0) >= 5);
    if (!matched.length) return;
    const beside = (f: (t: RealTurn) => number) => mean(matched.map(t => mean(groups.get(key(t))!.map(f))));
    row(name, 'Locked', matched.length, ...USES.map(u => mean(matched.map(t => t[u])).toFixed(2)), `${(100 * mean(matched.map(t => +t.won))).toFixed(0)}%`);
    row(name, 'Not locked', '', ...USES.map(u => beside(t => t[u]).toFixed(2)), `${(100 * beside(t => +t.won)).toFixed(0)}%`);
  };
  row('Turn', '', 'Locked turns matched', USE_NAMES, 'Won by the player whose turn it was');
  row(...Array(9).fill('---'));
  const free = turns.filter(t => !t.locked);
  for (const [name, f] of [['2nd', (t: RealTurn) => t.turn === 2], ['3rd', (t: RealTurn) => t.turn === 3], ['All', () => true]] as const) compare(name, locked.filter(f), free);
  compare('All, other side had shown Budew', locked, free.filter(t => t.facedBudew));
}

/** A rated turn that ended with Itchy Pollen: the scores of the line played and of the engine's lines, and which lock. */
interface LockTurn { turn: number; label: Label; ruled: boolean; actual: number; lines: { score: number; locks: boolean }[] }

function lockTurns(dir: string, k: number, jobs: number): LockTurn[] {
  const locks = (plan: PlanStep[]) => plan.some(s => s.text.includes('Itchy Pollen'));
  const games = trainGames(dir).filter(g => g.log.includes(`${g.user}'s Budew used Itchy Pollen`));
  return games.filter((_, i) => i % jobs === k).flatMap(g => {
    const a = tryAnalyze(g.log, '');
    if ('error' in a) return [];
    return a.reviews.flatMap(r => {
      const last = a.parsed.events.filter(e => e.idx > r.startEvent && e.idx <= r.endEvent && e.kind === 'attack' && e.player === a.user).at(-1);
      if (a.user !== g.user || r.label === 'Unrated' || last?.attack !== 'Itchy Pollen') return [];
      // Without what the engine itself gives the lock, so the table's points are the lock's whole worth.
      const lines = [{ score: r.engineScore - r.engineTerms.added, locks: locks(r.plan) }, ...r.alternatives.map(x => ({ score: x.score - x.terms.added, locks: locks(x.plan) }))];
      const best = Math.max(r.engineScore, ...r.alternatives.map(x => x.score));
      return [{ turn: r.turn, label: r.label, ruled: labelFor(Math.max(0, best - r.actualScore)) !== r.label, actual: r.actualScore - r.actualTerms.added, lines }];
    });
  });
}

async function labels() {
  const jobs = Number(arg('jobs', '4')), work = arg('worker', '');
  if (work) { process.stdout.write(JSON.stringify(lockTurns(args[0], Number(work), jobs))); return; }
  const turns = (await Promise.all(Array.from({ length: jobs }, (_, k) => run<LockTurn[]>(['labels', args[0], '--jobs', `${jobs}`, '--worker', `${k}`])))).flat();
  const kept = turns.filter(t => !t.ruled);
  console.log(`Engine ${ENGINE_VERSION}: ${turns.length} rated turns ended with Itchy Pollen; ${turns.length - kept.length} left out, whose label a rule set and not the gap.\n`);
  console.log(`As the engine rates them: ${['Best', 'Good', 'Inaccuracy', 'Mistake'].map(l => `${l} ${Math.round(100 * kept.filter(t => t.label === l).length / kept.length)}%`).join(', ')}.\n`);
  row('Points for the lock', 'Turns', 'Best', 'Good', 'Inaccuracy', 'Mistake', "Engine's line locks too");
  row(...Array(7).fill('---'));
  for (const [name, f] of [['', () => true], [", player's 1st turn", (t: LockTurn) => t.turn === 1], [', 2nd turn', (t: LockTurn) => t.turn === 2], [', later', (t: LockTurn) => t.turn > 2]] as const) {
    const ts = kept.filter(f);
    for (const x of [0, 25, 50, 75, 100, 150, 200]) {
      const n: Record<string, number> = {};
      let same = 0;
      for (const t of ts) {
        const lines = t.lines.map(l => ({ ...l, score: l.score + (l.locks ? x : 0) }));
        const top = lines.reduce((a, l) => (l.score > a.score ? l : a)), mine = t.actual + x;
        const label = labelFor(Math.max(0, top.score - mine));
        n[label] = (n[label] ?? 0) + 1;
        same += +(top.locks || mine >= top.score);
      }
      row(`${x}${name}`, ts.length, ...['Best', 'Good', 'Inaccuracy', 'Mistake'].map(l => `${Math.round(100 * (n[l] ?? 0) / ts.length)}%`), `${Math.round(100 * same / ts.length)}%`);
    }
  }
}

if (mode === 'sim') await sim();
else if (mode === 'labels' && args[0]) await labels();
else if (mode === 'real' && args[0]) real();
else { console.error('Usage: npx tsx scripts/item-lock.ts sim [--games 4000] [--seed 60000000] [--jobs 4] [--json events.json] | real <prepared dir> | labels <prepared dir> [--jobs 4]'); process.exit(1); }
