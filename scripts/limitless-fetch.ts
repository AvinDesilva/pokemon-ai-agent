// Fetches recent Standard decklists from Limitless's online tournaments (play.limitlesstcg.com/api, no key needed for
// tournament data), for the replay-only decks (scripts/replay-decks.ts, src/sim/replayDecks.ts).
//
//   npx tsx scripts/limitless-fetch.ts --out <file.json> [--from 2026-12-01] [--to 2026-12-21] [--min-players 30] [--max 40]
//
// Writes { fetchedAt, source, from, to, lists: LimitlessList[] }. Player names are left out: a list keeps its tournament
// id, date, size, placing, Limitless's deck type and its cards. Runs on the owner's Mac (the cloud sessions' network
// doesn't reach Limitless). One request at a time, with a pause between, to stay well inside the API's rate limits.
import { writeFileSync } from 'node:fs';
import type { LimitlessList } from '../src/sim/replayDecks';

const API = 'https://play.limitlesstcg.com/api';
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const out = arg('out');
if (!out) { console.error('Usage: npx tsx scripts/limitless-fetch.ts --out <file.json> [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--min-players 30] [--max 40]'); process.exit(1); }
const from = arg('from') ?? '0000';
const to = arg('to') ?? '9999';
const minPlayers = +(arg('min-players') ?? 30);
const max = +(arg('max') ?? 40);

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function get<T>(path: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${API}${path}`, { headers: { accept: 'application/json' } });
    if (r.ok) return r.json() as Promise<T>;
    if (r.status !== 429 || attempt >= 3) throw new Error(`${path}: HTTP ${r.status}`);
    await sleep(5000 * (attempt + 1));
  }
}

interface Tournament { id: string; name: string; date: string; format: string; players: number }
interface Standing { placing: number | null; deck?: { id: string; name: string }; decklist?: Record<string, { count: number; set: string; number: string; name: string }[]> }

const picked: Tournament[] = [];
for (let page = 1; picked.length < max && page <= 20; page++) {
  const ts = await get<Tournament[]>(`/tournaments?game=PTCG&format=STANDARD&limit=50&page=${page}`);
  if (!ts.length) break;
  for (const t of ts) {
    const day = t.date.slice(0, 10);
    if (day >= from && day <= to && t.players >= minPlayers && picked.length < max) picked.push(t);
  }
  if (ts.at(-1)!.date.slice(0, 10) < from) break;
  await sleep(500);
}

const lists: LimitlessList[] = [];
for (const t of picked) {
  const standings = await get<Standing[]>(`/tournaments/${t.id}/standings`);
  for (const s of standings) {
    if (!s.decklist) continue;
    const cards = Object.values(s.decklist).flat().map(c => ({ count: c.count, set: c.set, number: c.number, name: c.name }));
    lists.push({ tournament: t.id, date: t.date.slice(0, 10), players: t.players, placing: s.placing, deck: s.deck ? { id: s.deck.id, name: s.deck.name } : undefined, cards });
  }
  console.log(`${t.date.slice(0, 10)} ${t.players} players: ${standings.filter(s => s.decklist).length} lists`);
  await sleep(500);
}
writeFileSync(out, JSON.stringify({ fetchedAt: new Date().toISOString(), source: API, from, to, lists }));
console.log(`${lists.length} lists from ${picked.length} tournaments -> ${out}`);
