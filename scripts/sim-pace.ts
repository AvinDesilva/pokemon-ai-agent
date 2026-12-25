// How soon real players' decks get going: REAL_PACE's numbers (src/sim/pace.ts; docs/simulator.md, "The gate"). For each side
// whose deck maps to one of the simulator's DECKS it replays the log and counts whether, by the end of the side's own
// third turn, an attacker was ready, had attacked, and had taken a Knock Out. Sides whose game ended sooner are left out.
//
//   npx tsx scripts/sim-pace.ts <prepared dir> [--from 2026-10-14] [--to 2026-12-13]
//
// Reads the train split only, without the engine regression set (splits/engine-test.json); the validation and held-out games
// are never read. Kangaskhan/Ogerpon counts only sides with the simulator's build (`sameList`).
import fs from 'node:fs';
import { join } from 'node:path';
import { pokemon } from '../src/engine/cards';
import { replay } from '../src/engine/game';
import { parseLog } from '../src/engine/parser';
import { sameList } from '../src/sim/compare';
import { DECKS } from '../src/sim/index';
import { PACE_ATTACKERS, PACE_MARKS, PACE_TURN, PaceSide, REAL_PACE, addPace, noPace, type PaceCount } from '../src/sim/pace';

interface Row { id: string; status: string; date: string; playerSimDeck: string | null; opponentSimDeck: string | null }
interface Game { id: string; log: string; user: string; opponent: string }

const args = process.argv.slice(2);
const arg = (name: string, d: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : d; };
const dir = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
if (!dir || !fs.existsSync(join(dir, 'games.jsonl'))) {
  console.error('Usage: npx tsx scripts/sim-pace.ts <prepared dir> [--from YYYY-MM-DD] [--to YYYY-MM-DD]');
  process.exit(1);
}
const from = arg('from', '2026-10-14'), to = arg('to', '2026-12-13');
const lines = <T>(f: string) => fs.readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as T);
const games = new Map((JSON.parse(fs.readFileSync(join(dir, 'splits', 'train.bundle.json'), 'utf8')) as { games: Game[] }).games.map(g => [g.id.replace(/^fullbench-/, ''), g]));
const engineTest = new Set(JSON.parse(fs.readFileSync(join(dir, 'splits', 'engine-test.json'), 'utf8')) as string[]);
const floors = new Map(lines<{ game: string; side: string; floor: Record<string, number> }>('decks.jsonl').filter(d => games.has(d.game)).map(d => [`${d.game}|${d.side}`, d.floor]));

const all: Record<string, PaceCount> = Object.fromEntries(Object.keys(DECKS).map(d => [d, noPace()]));
const known: Record<string, PaceCount> = Object.fromEntries(Object.keys(DECKS).map(d => [d, noPace()]));
const attacks: Record<string, Record<string, number>> = {};
let failed = 0;
for (const r of lines<Row>('games.jsonl')) {
  const g = games.get(r.id);
  if (r.status !== 'ok' || !g || engineTest.has(r.id) || r.date < from || r.date > to || (!r.playerSimDeck && !r.opponentSimDeck)) continue;
  const parsed = parseLog(g.log);
  let snaps;
  try { snaps = replay(parsed); } catch { failed++; continue; }
  for (const [deck, opp, me, side] of [[r.playerSimDeck, r.opponentSimDeck, g.user, 'player'], [r.opponentSimDeck, r.playerSimDeck, g.opponent, 'opponent']] as const) {
    if (!deck || !all[deck] || !sameList(deck, floors.get(`${r.id}|${side}`) ?? {})) continue;
    const pace = new PaceSide(deck);
    for (const s of snaps) {
      if (s.turnPlayer !== me || s.turn < 1) continue;
      pace.turn(s.turn);
      if (s.turn > PACE_TURN) break;
      for (const m of [s.sides[me].active, ...s.sides[me].bench]) if (m) pace.mon(m.name, m.energy);
      const e = parsed.events[s.eventIdx];
      if (!e) continue;
      if ((e.kind === 'attack' || e.kind === 'ability') && e.player === me && e.card && e.attack) {
        pace.attack(e.card, e.attack);
        if (!e.sub && (PACE_ATTACKERS[deck][e.card]?.includes(e.attack) || pokemon(e.card)?.at.some(a => a.n === e.attack))) { const k = `${e.card}: ${e.attack}`; (attacks[deck] ??= {})[k] = (attacks[deck][k] ?? 0) + 1; }
      }
      if (e.kind === 'ko' && e.owner && e.owner !== me) pace.ko();
    }
    const c = pace.count();
    addPace(all[deck], c);
    if (opp && opp !== deck) addPace(known[deck], c);
  }
}

const pct = (c: PaceCount) => PACE_MARKS.map(m => `${Math.round((100 * c[m]) / Math.max(1, c.sides))}%`).join(' | ');
console.log(`Train split, games ${from} to ${to}, by the end of the side's own turn ${PACE_TURN}; ${failed} games failed to replay.\n`);
console.log('| Deck | Sides | Ready | Attacked | Knock Out | Sides against a sim deck | Ready | Attacked | Knock Out |\n|---|---|---|---|---|---|---|---|---|');
for (const d of Object.keys(all)) console.log(`| ${d} | ${all[d].sides} | ${pct(all[d])} | ${known[d].sides} | ${pct(known[d])} |`);
console.log('\nAttacks used by then (* counted as a main attack):');
for (const [d, a] of Object.entries(attacks)) {
  console.log(`- ${d}: ${Object.entries(a).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, n]) => { const [c, atk] = k.split(': '); return `${k}${PACE_ATTACKERS[d]?.[c]?.includes(atk) ? '*' : ''} ${n}`; }).join(', ')}`);
}
console.log('\nREAL_PACE:');
for (const [d, c] of Object.entries(all)) console.log(`  ${d}: { sides: ${c.sides}, ready: ${c.ready}, attacked: ${c.attacked}, ko: ${c.ko} },`);
const diff = Object.keys(all).filter(d => JSON.stringify(all[d]) !== JSON.stringify(REAL_PACE[d]));
console.log(diff.length ? `\nDiffers from REAL_PACE: ${diff.join(', ')}` : '\nSame as REAL_PACE.');
