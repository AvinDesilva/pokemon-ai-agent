// Prepares a fullbench.gg replay crawl (index.json + games/<id>.json) as a clean dataset (docs/fullbench-dataset.md):
//
//   npx tsx scripts/fullbench-prep.ts <crawl dir> --out <dir>
//
// For every game it checks the JSON, converts it to a TCG Live style log, runs the engine on that log and compares the
// engine's replayed board with the board fullbench recorded at the start of each turn. It writes:
//   games.jsonl          one row per game: date, decks, result, ending, status (ok, duplicate, invalid, notStandard for
//                        an Expanded game, parseError), parse and board checks
//   logs/<id>.txt        the converted log (paste into the app, or feed parser tests)
//   decks.jsonl          per game and side, the fewest copies of each card the deck must hold (a deck list floor)
//   bundle.json          the kept games as a Battle Review export (Battle logs → Import; scripts/solver-dataset.ts)
//   report.md            counts, archetypes, parse failures, unread line patterns, board mismatches
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tryAnalyze, type Analysis } from '../src/engine/analyze';
import { logHealth } from '../src/engine/health';
import { endingOf } from '../src/engine/winfit';
import type { Side } from '../src/engine/game';
import { archetypeKey, exportBundle, type GameRecord } from '../src/library';
import { allKeys, cardByKey, nameKey } from '../src/engine/cards';
import { isLegal } from '../src/meta/legality';

// ---- fullbench shapes ----------------------------------------------------------------------------------------------
interface FbMon { id: number; n: string; d: number; e: string[]; t: string[]; c: unknown[]; s: number }
interface FbSide { active: FbMon | null; bench: FbMon[]; h: (string | null)[]; hand: number; discard: number; dc: string[]; prizes: number }
interface FbStep { turn: number; who: 'player' | 'opponent' | null; kind: string; text: string; sub: unknown[]; fx: unknown[]; board: { a: FbSide; b: FbSide; stadium: string | null } }
interface FbGame { id: string; url: string; result: 'WIN' | 'LOSS'; turns: number; went: 'first' | 'second'; player_deck: string; opponent_deck: string; date: string; title: string; steps: FbStep[] }

const args = process.argv.slice(2);
const outDir = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
const inDir = args.find(a => !a.startsWith('--') && a !== outDir);
if (!inDir || !outDir) { console.error('Usage: npx tsx scripts/fullbench-prep.ts <crawl dir> --out <dir>'); process.exit(1); }
mkdirSync(join(outDir, 'logs'), { recursive: true });

const index = JSON.parse(readFileSync(join(inDir, 'index.json'), 'utf8')) as { crawled_at: string; games: { id: string; file: string }[] };
const crawled = new Date(index.crawled_at);

// ---- helpers ----------------------------------------------------------------------------------------------------------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "Dec 1 · 3:35 PM" has no year: the latest such date on or before the crawl. Day only (the time zone is the crawler's). */
function isoDate(s: string): string | undefined {
  const m = /^([A-Za-z]{3})\w*\s+(\d{1,2})/.exec(s.trim());
  if (!m) return undefined;
  const mon = MONTHS.indexOf(m[1].toLowerCase());
  if (mon < 0) return undefined;
  let y = crawled.getUTCFullYear();
  if (mon > crawled.getUTCMonth()) y--;
  return `${y}-${String(mon + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

// fullbench writes owners in lower case ("on opponent's Mew ex"); TCG Live capitalises the player's name.
const fixOwners = (t: string) => t.replace(/\b(player|opponent)'s\b/g, (_, w: string) => `${w[0].toUpperCase()}${w.slice(1)}'s`);
// "Player drew 2 cards: A, B" and "2 cards were discarded from Player's X: A, B" become TCG Live's line plus a bullet list.
const LIST_SUB = /^(.*?\b\d+ cards?\b[^:]*?): (.+)$/;

// "X put N damage counters on X's P." names the placer's side as the owner even when P is the other player's (Cursed
// Blast, Phantom Dive, Freezing Shroud): 1,216 of 1,711 such lines across 288 of the 739 replays. The step's "hit"
// effects name the Pokémon by id, so the owner is taken from the board that holds that id under that name.
const PUT = /^(Player|Opponent) put (a|\d+) damage counters? on (player|opponent)'s (.+)\.$/i;
function placementOwners(steps: FbStep[], i: number): (sub: string) => string {
  const s = steps[i];
  const hits = ((s.fx ?? []) as { k?: string; id?: number }[]).filter(h => h.k === 'hit' && typeof h.id === 'number');
  const used = new Set<number>();
  // (The attack's own damage is a separate "attack" effect, so it is never taken for a placement.)
  const boards = [steps[i - 1]?.board ?? s.board, s.board];
  const sidesWith = (id: number, name: string) => new Set((['a', 'b'] as const).filter(k =>
    boards.some(b => [b[k].active, ...b[k].bench].some(m => m && m.id === id && m.n.trim() === name.trim()))));
  return sub => {
    const m = PUT.exec(sub);
    if (!m) return sub;
    for (const [j, h] of hits.entries()) {
      if (used.has(j)) continue;
      const sides = sidesWith(h.id!, m[4]);
      if (!sides.size) continue;
      used.add(j);
      if (sides.size !== 1) return sub;
      const owner = sides.has('a') ? 'player' : 'opponent';
      return `${m[1]} put ${m[2]} damage counter${m[2] === 'a' ? '' : 's'} on ${owner}'s ${m[4]}.`;
    }
    return sub;
  };
}

// Some replays (16 of the 2026-12-19 crawl, all uploaded within minutes on Dec 9) carry a step's effects in its own
// text instead of in its sub lines, with the players named PlayerA (the uploader) and PlayerB: "Player played Ultra
// Ball: PlayerA discarded 2 cards., Latias ex, Dusclops, PlayerA drew Talonflame ex., PlayerA shuffled their deck."
const INLINE = /\bPlayer[AB]\b/;
const inlineNames = (t: string) => t.replace(/\bPlayerA\b/g, 'Player').replace(/\bPlayerB\b/g, 'Opponent');
/**
 * Such a step's text, split into its own line and its effects as sub lines. An item that is a sentence (it ends in "."
 * or ":", or names a player) starts an effect; a bare card name after it belongs to that effect's card list. Items after
 * "Damage breakdown:" are its bullet list, as TCG Live writes it.
 */
function splitInline(raw: string): { head: string; subs: { line: string; list: string[] }[] } {
  // In an inline replay every step's effects follow its first colon, also where no PlayerA/PlayerB is named ("Battle Cage
  // was activated: Damage to Snorunt was prevented.", "Player took a mulligan: Cards revealed from Mulligan 1, ...").
  const text = inlineNames(raw);
  const at = text.indexOf(': ');
  if (at < 0) return { head: text, subs: [] };
  const head = /[.!]$/.test(text.slice(0, at)) ? text.slice(0, at) : `${text.slice(0, at)}.`;
  const groups: { line: string; list: string[] }[] = [];
  for (const item of text.slice(at + 2).split(/, /)) {
    const last = groups[groups.length - 1];
    if (last?.line === 'Damage breakdown:' || (last && !/[.:]$/.test(item) && !/^(Player|Opponent)\b|\b(was|were)\b/.test(item))) last.list.push(item);
    else groups.push({ line: item, list: [] });
  }
  return { head, subs: groups };
}

/** The TCG Live style log, and for each of its lines the step it came from. */
function toLog(g: FbGame): { text: string; stepOfLine: number[] } {
  const lines: string[] = [];
  const stepOfLine: number[] = [];
  const push = (s: string, i: number) => { lines.push(s); stepOfLine.push(i); };
  const inline = g.steps.some(s => INLINE.test(s.text));
  g.steps.forEach((s, i) => {
    if (s.kind === 'turn' && s.turn > 0) push('', i);
    const { head, subs } = inline ? splitInline(s.text) : { head: s.text, subs: [] };
    push(fixOwners(head), i);
    const owned = placementOwners(g.steps, i);
    for (const x of subs) {
      push(`- ${fixOwners(owned(x.line))}`, i);
      // One bullet per breakdown line ("Base damage: 30 damage"); a card list goes on one bullet line.
      for (const b of x.line === 'Damage breakdown:' ? x.list : x.list.length ? [x.list.join(', ')] : []) push(`   • ${b}`, i);
    }
    for (const x of s.sub) {
      const t = fixOwners(typeof x === 'string' ? owned(x) : JSON.stringify(x));
      const m = LIST_SUB.exec(t);
      if (m) { push(`- ${m[1]}.`, i); push(`   • ${m[2]}`, i); } else push(`- ${t}`, i);
    }
  });
  return { text: lines.join('\n') + '\n', stepOfLine };
}

type Ending = 'prizes' | 'board' | 'conceded' | 'timeout' | 'deckout' | 'unknown';
function fbEnding(last: string): Ending {
  if (/conceded/i.test(last)) return 'conceded';
  if (/inactive|time/i.test(last)) return 'timeout';
  if (/deck ran out/i.test(last)) return 'deckout';
  if (/Prize cards? taken|took all (of )?their Prize/i.test(last)) return 'prizes';
  if (/Benched|Knocked Out all/i.test(last)) return 'board';
  return 'unknown';
}

/** Problems with the JSON itself; any of them drops the game. */
function validate(g: FbGame): string[] {
  const bad: string[] = [];
  for (const k of ['id', 'result', 'turns', 'went', 'player_deck', 'opponent_deck', 'date', 'steps'] as const) if (g[k] === undefined) bad.push(`missing ${k}`);
  if (!Array.isArray(g.steps) || g.steps.length < 10) { bad.push('fewer than 10 steps'); return bad; }
  if (g.steps.some(s => typeof s.text !== 'string' || !s.board?.a || !s.board?.b)) bad.push('step without text or board');
  const last = g.steps[g.steps.length - 1];
  if (last.kind !== 'win') bad.push('no result line at the end');
  else if (/Player wins/.test(last.text) !== (g.result === 'WIN')) bad.push(`result ${g.result} but last line says "${last.text}"`);
  const choice = g.steps.find(s => /decided to go (first|second)/.test(s.text));
  if (choice) {
    const chooserFirst = /go first/.test(choice.text);
    const playerFirst = choice.who === 'player' ? chooserFirst : !chooserFirst;
    if (playerFirst !== (g.went === 'first')) bad.push(`went ${g.went} but the log says otherwise`);
  }
  for (let i = 1; i < g.steps.length; i++) if (g.steps[i].turn < g.steps[i - 1].turn) { bad.push('turn numbers go backwards'); break; }
  return bad;
}

/** The public game, seen from neither side: what both uploads of one game share. */
function publicFingerprint(g: FbGame): string {
  const firstIs = g.went === 'first' ? 'player' : 'opponent';
  const role = (w: string) => (w.toLowerCase() === firstIs ? 'P1' : 'P2');
  const pub = g.steps.filter(s => ['bench', 'evolve', 'attack', 'ko', 'promote', 'retreat', 'stadium', 'attach'].includes(s.kind))
    .map(s => s.text.replace(/\b(Player|Opponent|player|opponent)\b/g, w => role(w)));
  return createHash('sha1').update(pub.join('\n')).digest('hex').slice(0, 16);
}

// Board check: the engine's replayed board against fullbench's, at the start of every turn.
interface Mismatch { field: string; turnStep: number; engine: string; fullbench: string }
const monKey = (name: string, dmg: number, energy: number) => `${name}|${dmg}|${energy}`;
function compareSide(fb: FbSide, s: Side, who: string, step: number, out: Mismatch[]) {
  const add = (field: string, e: unknown, f: unknown) => { if (String(e) !== String(f)) out.push({ field: `${who}.${field}`, turnStep: step, engine: String(e), fullbench: String(f) }); };
  add('active', s.active?.name ?? '-', fb.active?.n ?? '-');
  add('bench', s.bench.map(m => m.name).sort().join(', '), fb.bench.map(m => m.n).sort().join(', '));
  add('prizes', s.prizesLeft, fb.prizes);
  add('discard', s.discard.length, fb.discard);
  const eng = [s.active, ...s.bench].filter(Boolean).map(m => monKey(m!.name, m!.damage, m!.energy.length)).sort().join('; ');
  const fbm = [fb.active, ...fb.bench].filter(Boolean).map(m => monKey(m!.n, m!.d, m!.e.length)).sort().join('; ');
  if (s.bench.map(m => m.name).sort().join() === fb.bench.map(m => m.n).sort().join() && (s.active?.name === fb.active?.n)) {
    add('damage+energy', eng, fbm); // same Pokémon in play: compare damage and energy counts
  }
  if (who === 'Player') add('handSize', s.handKnown.length + s.handUnknown, fb.hand);
}
function boardCheck(a: Analysis, g: FbGame, stepOfLine: number[]) {
  const out: Mismatch[] = [];
  let compared = 0;
  for (const snap of a.snaps) {
    const ev = a.parsed.events[snap.eventIdx];
    if (!ev || ev.kind !== 'turn') continue;
    const step = stepOfLine[ev.line - 1];
    const b = g.steps[step]?.board;
    if (!b || !snap.sides.Player || !snap.sides.Opponent) continue;
    compared++;
    compareSide(b.a, snap.sides.Player, 'Player', step, out);
    compareSide(b.b, snap.sides.Opponent, 'Opponent', step, out);
  }
  return { compared, out };
}

/** The fewest copies of each card a side's deck holds: the most fullbench ever showed outside the deck at once, or the engine's count. */
function deckFloor(g: FbGame, side: 'a' | 'b', engineSeen: Record<string, number>): Record<string, number> {
  const floor: Record<string, number> = { ...engineSeen };
  for (const st of g.steps) {
    const s = st.board[side];
    const c: Record<string, number> = {};
    const add = (n: string | null | undefined) => { if (n) c[n] = (c[n] ?? 0) + 1; };
    for (const m of [s.active, ...s.bench]) if (m) { add(m.n); m.e.forEach(add); m.t.forEach(add); }
    s.h.forEach(add); s.dc.forEach(add);
    for (const [k, v] of Object.entries(c)) if (v > (floor[k] ?? 0)) floor[k] = v;
  }
  return floor;
}

/**
 * The simulator's DECKS key (src/sim/decks.ts) a fullbench deck name maps to, checked against the cards seen. Variants
 * with a different partner (Dragapult Blaziken, Ogerpon Meganium) get none: the simulator doesn't have them.
 */
function simDeck(name: string, floor: Record<string, number>): string | null {
  const has = (c: string) => (floor[c] ?? 0) > 0;
  if (has('Mega Kangaskhan ex') && has('Mega Rayquaza ex')) return 'kangaskhanRayquaza';
  if (has('Mega Kangaskhan ex') && has('Teal Mask Ogerpon ex')) return 'kangaskhanOgerpon';
  const byName: Record<string, string> = {
    'Dragapult': 'dragapult', "N's Zoroark": 'zoroark', 'Festival Lead': 'festival', 'Seaking Festival Lead': 'festival',
    'Alakazam Dudunsparce': 'alakazam', 'Alakazam Dusknoir': 'alakazam', 'Mega Excadrill': 'excadrill',
  };
  return byName[name] ?? null;
}

/**
 * The cards fullbench shows for this game (in play, attached, in a hand or the discard) that no Standard deck could play
 * on its date: an Expanded game (Radiant Greninja, Quick Ball, Arven after rotation). A name the card data lacks counts,
 * since the card data holds every card legal since the 2023 rotation. Basic Energy is always legal.
 */
let keysByName: Map<string, string[]> | undefined;
function notStandard(g: FbGame, date: string): string[] {
  if (!keysByName) {
    keysByName = new Map();
    for (const k of allKeys()) { const n = nameKey(cardByKey(k)!.n); keysByName.set(n, [...(keysByName.get(n) ?? []), k]); }
  }
  const names = new Set<string>();
  for (const st of g.steps) for (const side of [st.board.a, st.board.b]) {
    for (const m of [side.active, ...side.bench]) if (m) [m.n, ...m.e, ...m.t].forEach(n => names.add(n));
    for (const n of [...side.h, ...side.dc]) if (n) names.add(n);
  }
  // fullbench's discard pile sometimes holds a line's words instead of a card ("Risky Ruins to the Stadium Spot", "3 cards
  // from their Metagross"): a name the card data lacks counts only when it reads like a card name.
  const junk = (n: string) => /:| to the | from their |^\d/.test(n);
  return [...names].filter(n => n && !/^Basic \w+ Energy$/.test(n)).filter(n => {
    const keys = keysByName!.get(nameKey(n));
    return keys ? !keys.some(k => isLegal(k, date)) : !junk(n);
  }).sort();
}

// ---- run --------------------------------------------------------------------------------------------------------------
const files = readdirSync(join(inDir, 'games')).filter(f => f.endsWith('.json')).sort();
const rows: Record<string, unknown>[] = [];
const decks: string[] = [];
const records: GameRecord[] = [];
const unreadPatterns: Record<string, { n: number; games: Set<string>; example: string }> = {};
const unknownCards: Record<string, number> = {};
const mismatchFields: Record<string, number> = {};
const mismatchExamples: Record<string, Mismatch & { game: string }> = {};
const byPublic = new Map<string, string>();
const byContent = new Map<string, string>();
let boardsCompared = 0;

for (const f of files) {
  let g: FbGame;
  const raw = readFileSync(join(inDir, 'games', f), 'utf8');
  try { g = JSON.parse(raw) as FbGame; } catch (e) { rows.push({ id: f, status: 'invalid', problems: [`bad JSON: ${(e as Error).message}`] }); continue; }
  const problems = validate(g);
  const date = isoDate(g.date ?? '');
  if (!date) problems.push(`unreadable date "${g.date}"`);
  const row: Record<string, unknown> = {
    id: g.id, url: g.url, date, playerDeck: g.player_deck, opponentDeck: g.opponent_deck, result: g.result, went: g.went,
    winner: g.result === 'WIN' ? 'player' : 'opponent', firstPlayer: g.went === 'first' ? 'player' : 'opponent',
    firstKo: (() => { const k = g.steps?.find(s => s.kind === 'ko'); return k ? { turn: k.turn, victim: /^Player's/.test(k.text) ? 'player' : 'opponent' } : null; })(),
    turns: g.turns, steps: g.steps?.length, ending: g.steps?.length ? fbEnding(g.steps[g.steps.length - 1].text) : 'unknown',
  };
  if (problems.length) { rows.push({ ...row, status: 'invalid', problems }); continue; }
  const illegal = notStandard(g, date!);
  if (illegal.length) { rows.push({ ...row, status: 'notStandard', illegal }); continue; }

  // Dedupe: the same file twice, or one game uploaded by both players (same public actions, sides swapped).
  const content = createHash('sha1').update(JSON.stringify(g.steps)).digest('hex');
  const pub = publicFingerprint(g);
  const dupOf = byContent.get(content) ?? byPublic.get(pub);
  byContent.set(content, byContent.get(content) ?? g.id);
  byPublic.set(pub, byPublic.get(pub) ?? g.id);
  row.publicHash = pub;
  if (dupOf) row.duplicateOf = dupOf;

  const { text, stepOfLine } = toLog(g);
  writeFileSync(join(outDir, 'logs', `${g.id}.txt`), text);
  const a = tryAnalyze(text, '', false);
  if ('error' in a) { rows.push({ ...row, status: dupOf ? 'duplicate' : 'parseError', parseError: a.error }); continue; }

  const h = logHealth(a);
  for (const u of h.unread) {
    const pat = u.raw.replace(/^- /, '').replace(/\b(Player|Opponent)\b/g, 'X').replace(/\d+/g, 'N').slice(0, 110);
    const p = (unreadPatterns[pat] ??= { n: 0, games: new Set(), example: u.raw });
    p.n++; p.games.add(g.id);
  }
  for (const u of h.unknownCards) unknownCards[u.name] = (unknownCards[u.name] ?? 0) + 1;
  const bc = boardCheck(a, g, stepOfLine);
  boardsCompared += bc.compared;
  const badFields = new Set<string>();
  for (const m of bc.out) {
    const k = m.field.replace(/^(Player|Opponent)\./, '');
    if (!badFields.has(m.field)) { badFields.add(m.field); mismatchFields[k] = (mismatchFields[k] ?? 0) + 1; }
    mismatchExamples[k] ??= { ...m, game: g.id };
  }
  const firstDiverge = bc.out.reduce((x, m) => Math.min(x, m.turnStep), Infinity);
  const engineWinner = a.winner;
  const resultAgrees = engineWinner ? (engineWinner === 'Player') === (g.result === 'WIN') : null;
  const userOk = a.user === 'Player';
  Object.assign(row, {
    status: dupOf ? 'duplicate' : 'ok',
    engine: {
      user: a.user, userOk, winner: engineWinner ?? null, resultAgrees, ending: endingOf(a), playerArchetype: a.userDeck, opponentArchetype: a.oppDeck,
      unreadLines: h.unread.length, unknownCards: h.unknownCards.map(u => u.name), ratedTurns: h.turns - h.unrated.length, unratedTurns: h.unrated.length,
      boardFixes: h.fixes.length, boardsCompared: bc.compared, boardMismatches: bc.out.length,
      firstBoardMismatchTurn: Number.isFinite(firstDiverge) ? g.steps[firstDiverge].turn : null,
    },
  });
  rows.push(row);
  if (dupOf) continue;

  const last = a.snaps[a.snaps.length - 1];
  for (const [side, name, deck] of [['a', 'Player', g.player_deck], ['b', 'Opponent', g.opponent_deck]] as const) {
    const floor = deckFloor(g, side, last.sides[name]?.seen ?? {});
    const n = Object.values(floor).reduce((x, y) => x + y, 0);
    const sim = simDeck(deck, floor);
    row[name === 'Player' ? 'playerSimDeck' : 'opponentSimDeck'] = sim;
    decks.push(JSON.stringify({ game: g.id, date, side: name === 'Player' ? 'player' : 'opponent', deck, simDeck: sim, won: (g.result === 'WIN') === (name === 'Player') ? 1 : 0, cardsSeen: n, floor }));
  }
  records.push({
    id: `fullbench-${g.id}`, log: text, deck: '', swap: false, source: 'manual', addedAt: `${date}T12:00:00.000Z`,
    user: 'Player', opponent: 'Opponent', userDeck: archetypeKey(g.player_deck), oppDeck: archetypeKey(g.opponent_deck),
    winner: g.result === 'WIN' ? 'Player' : 'Opponent', turns: g.steps.filter(s => s.kind === 'turn' && s.who === 'player').length,
    playedOn: date, wentFirst: g.went === 'first',
  });
}

writeFileSync(join(outDir, 'games.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
writeFileSync(join(outDir, 'decks.jsonl'), decks.join('\n') + '\n');
writeFileSync(join(outDir, 'bundle.json'), JSON.stringify(exportBundle(records, [], index.crawled_at)));

// ---- report -----------------------------------------------------------------------------------------------------------
const count = <T,>(xs: T[], key: (x: T) => string) => xs.reduce<Record<string, number>>((o, x) => { const k = key(x); o[k] = (o[k] ?? 0) + 1; return o; }, {});
const table = (o: Record<string, number>, head: [string, string], limit = 40) =>
  [`| ${head[0]} | ${head[1]} |`, '|---|---:|', ...Object.entries(o).sort((x, y) => y[1] - x[1]).slice(0, limit).map(([k, v]) => `| ${k} | ${v} |`)].join('\n');
const ok = rows.filter(r => r.status === 'ok') as (Record<string, unknown> & { engine: Record<string, unknown> })[];
const eng = (k: string) => ok.map(r => r.engine[k] as number);
const sum = (xs: number[]) => xs.reduce((x, y) => x + y, 0);
const dates = ok.map(r => r.date as string).sort();
// Archetype win rates from the uploader's side (fullbench names both decks).
const wr: Record<string, { g: number; w: number }> = {};
for (const r of ok) { const k = r.playerDeck as string; (wr[k] ??= { g: 0, w: 0 }).g++; if (r.result === 'WIN') wr[k].w++; }
const report = `# fullbench dataset report

Crawled ${index.crawled_at} from fullbench.gg public replays (games with more than 5 turns). ${files.length} files.

## Status
${table(count(rows, r => r.status as string), ['status', 'games'])}

Kept games: ${ok.length}, played ${dates[0]} to ${dates.at(-1)}.

Invalid games: ${rows.filter(r => r.status === 'invalid').map(r => `${r.id} (${(r.problems as string[]).join('; ')})`).join(', ') || 'none'}.

Not Standard (a card no Standard deck could play on the game's date; left out): ${rows.filter(r => r.status === 'notStandard').length} games. Most common such cards: ${Object.entries(count(rows.flatMap(r => (r.illegal as string[] | undefined) ?? []), c => c)).sort((x, y) => y[1] - x[1]).slice(0, 15).map(([c, n]) => `${c} (${n})`).join(', ') || 'none'}.

Duplicates: ${rows.filter(r => r.status === 'duplicate').map(r => `${r.id} = ${r.duplicateOf}`).join(', ') || 'none'}.

Parse errors: ${rows.filter(r => r.status === 'parseError').map(r => `${r.id}: ${r.parseError}`).join('; ') || 'none'}.

## Engine checks on kept games
- Engine picked "Player" as the exporting user: ${ok.filter(r => r.engine.userOk).length} of ${ok.length}.
- Engine's winner agrees with fullbench's result: ${ok.filter(r => r.engine.resultAgrees === true).length}; disagrees: ${ok.filter(r => r.engine.resultAgrees === false).length}; no winner read: ${ok.filter(r => r.engine.resultAgrees === null).length}.
- Unread log lines: ${sum(eng('unreadLines'))} in ${ok.filter(r => (r.engine.unreadLines as number) > 0).length} games.
- Turns rated: ${sum(eng('ratedTurns'))}; unrated (engine can't simulate a card): ${sum(eng('unratedTurns'))} (${Math.round(100 * sum(eng('unratedTurns')) / Math.max(1, sum(eng('ratedTurns')) + sum(eng('unratedTurns'))))}%).
- Board corrections the replay had to make: ${sum(eng('boardFixes'))}.
- Turn-start boards compared with fullbench's: ${boardsCompared}; games with at least one mismatch: ${ok.filter(r => (r.engine.boardMismatches as number) > 0).length}.

### Engine ending vs fullbench ending
${table(count(ok, r => `${r.ending} → ${r.engine.ending}`), ['fullbench → engine', 'games'])}

### Board mismatches by field (games with at least one)
${table(mismatchFields, ['field', 'games'])}

Examples:
${Object.entries(mismatchExamples).map(([k, m]) => `- ${k}: game ${m.game}, step ${m.turnStep}: engine \`${m.engine}\` vs fullbench \`${m.fullbench}\``).join('\n')}

### Unread line patterns (most common)
${['| pattern | lines | games | example |', '|---|---:|---:|---|', ...Object.entries(unreadPatterns).sort((x, y) => y[1].n - x[1].n).slice(0, 40)
  .map(([k, v]) => `| ${k.replace(/\|/g, '/')} | ${v.n} | ${v.games.size} | ${v.example.replace(/\|/g, '/').slice(0, 100)} |`)].join('\n')}

### Cards the card data doesn't know
${table(unknownCards, ['card', 'games'])}

## Dataset shape (kept games)
${table(count(ok, r => r.date as string), ['date', 'games'], 60)}

${table(count(ok, r => `${r.result} (went ${r.went})`), ['result', 'games'])}

${table(count(ok, r => r.ending as string), ['ending', 'games'])}

### Uploader decks (win rate)
${['| deck | games | win rate |', '|---|---:|---:|', ...Object.entries(wr).sort((x, y) => y[1].g - x[1].g).map(([k, v]) => `| ${k} | ${v.g} | ${Math.round(100 * v.w / v.g)}% |`)].join('\n')}

### Simulator decks (games where at least one side maps to src/sim DECKS)
${table(count(ok.flatMap(r => [r.playerSimDeck, r.opponentSimDeck].filter(Boolean) as string[]).map(k => ({ k })), x => x.k), ['DECKS key', 'sides'])}

Games with both sides mapped: ${ok.filter(r => r.playerSimDeck && r.opponentSimDeck).length}.

### Opponent decks
${table(count(ok, r => r.opponentDeck as string), ['deck', 'games'])}
`;
writeFileSync(join(outDir, 'report.md'), report);
console.log(`${ok.length} kept of ${files.length}. Report: ${join(outDir, 'report.md')}`);
