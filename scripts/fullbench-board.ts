// The board check on the fullbench games: at every turn start, the engine's replayed board against fullbench's.
//
//   npx tsx scripts/fullbench-board.ts <crawl dir> [--set dev|test] [--raw] [--list out.json] [--state-list out.json]
//
// --set dev (the default) is the training games outside the engine regression set: use it to find what to fix. --set
// test is the regression set, for reports only (scripts/fullbench-set.ts).
// <crawl dir> holds games/<id>.json (fullbench's own boards) and prepared/ (logs and splits). fullbench's board is a
// reconstruction from the same log, with errors of its own, so by default it is corrected first (see correctedBoards);
// --raw compares with it as it is. A turn start counts as wrong when any Pokémon in play differs in name or damage
// (copies of one name are matched by damage, so which copy is which doesn't matter). It also grades each Pokémon by
// identity: fullbench gives every Pokémon in play an id, which is paired with the replay's own Pokémon as they come into
// play, so a hit put on the wrong one of two same-named copies counts as wrong. The ids are only this check's answer
// key: the engine never reads them. --list writes, for each Pokémon that first goes wrong (by identity), the turn and
// the log lines before it.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tryAnalyze } from '../src/engine/analyze';
import { setArg, setIds } from './fullbench-set';

// fullbench's own board, with the errors it provably makes corrected (it is a reconstruction from the same log):
//  a) it never applies "moved a damage counter" (singular), and misses some "moved N damage counters" (52 of 365);
//  b) it puts every "X's P took N damage." line of one attack on the same copy of P, though each hits a different one;
//  c) it keeps a Pokemon in play after the log shows it shuffled into the deck or discarded;
//  d) with several copies, it can Knock Out a copy other than the most damaged one;
//  e) Handheld Fan moves an Energy from the Attacking Pokemon, but fullbench only adds it to the Benched one (13 of 13
//     in the test set; every other Energy move it applies both ways);
//  f) Sacred Ash shuffles Pokemon from the discard pile, but fullbench takes a same-named Pokemon out of play; and it
//     leaves the Pokemon Scoop Up Cyclone put in the hand in play.
/** key: who the Pokemon really is (its id, or the id it stands for after a corrected Knock Out); sure: false when a
 *  corrected spread made which copy got which hit a guess. */
type M = { id: number; key: number; sure: boolean; n: string; d: number; e: string[]; t: string[] };
type View = Record<'a' | 'b', M[]>;
interface FixCount { move: number; spread: number; left: number; ko: number; fan: number; ash: number }
function correctedBoards(steps: any[], count: FixCount): View[] {
  const revived = new Map<number, { side: string; m: M; want: number }>(); const off = new Map<number, number>(); const eOff = new Map<number, string[]>(); const gone = new Set<number>(); const alias = new Map<number, number>(); const unsure = new Set<number>();
  const sideOf = (who: string): 'a' | 'b' => (/^player$/i.test(who) ? 'a' : 'b');
  const other = (s: 'a' | 'b'): 'a' | 'b' => (s === 'a' ? 'b' : 'a');
  const view = (b: any): View => {
    const v: View = { a: [], b: [] };
    for (const r of revived.values()) v[r.side as 'a' | 'b'].push({ ...r.m, e: [...r.m.e], t: [...r.m.t] });
    for (const k of ['a', 'b'] as const) {
      for (const m of [b[k].active, ...b[k].bench].filter(Boolean)) {
        if (gone.has(m.id)) continue;
        const e = [...(m.e ?? [])];
        for (const c of eOff.get(m.id) ?? []) { const i = e.indexOf(c); if (i >= 0) e.splice(i, 1); }
        v[k].push({ id: m.id, key: alias.get(m.id) ?? m.id, sure: !unsure.has(m.id), n: m.n.trim(), d: m.d + (off.get(m.id) ?? 0), e, t: m.t ?? [] });
      }
    }
    return v;
  };
  const out: View[] = [];
  let prevV: View = { a: [], b: [] };
  steps.forEach((s: any) => {
    let cur = view(s.board);
    const subs: string[] = s.sub.filter((x: unknown) => typeof x === 'string');
    const main = /^(Player|Opponent)'s (.+?) used (.+?)(?: on (player|opponent)'s (.+?) for (\d+) damage)?\./i.exec(s.text);
    const played = /^(Player|Opponent) played (.+?)\.$/i.exec(s.text);
    const actor = main?.[1] ?? played?.[1]; const actCard = main?.[2] ?? played?.[2];
    const copies = (v: View, side: 'a' | 'b', n: string) => v[side].filter(m => m.n === n);
    // a) counter moves it missed
    for (const x of subs) {
      const m = /^(Player|Opponent) moved (a|\d+) damage counters? from (Player|Opponent)'s (.+?) to (Player|Opponent)'s (.+?)\.$/i.exec(x);
      if (!m) continue;
      const n = m[2] === 'a' ? 10 : 10 * +m[2];
      m.splice(2, 1);
      const fs = sideOf(m[2]);
      const before = copies(prevV, fs, m[3]).reduce((t, c) => t + c.d, 0), after = copies(cur, fs, m[3]).reduce((t, c) => t + c.d, 0);
      if (before !== after) continue;
      const src = copies(cur, fs, m[3]).sort((p, q) => q.d - p.d)[0];
      const ts = /Adrena-Brain/i.test(s.text) ? other(sideOf(m[1])) : sideOf(m[4]);
      const dst = copies(cur, ts, m[5])[0];
      if (!src || !dst || src.d < n) continue;
      off.set(src.id, (off.get(src.id) ?? 0) - n); off.set(dst.id, (off.get(dst.id) ?? 0) + n); count.move++;
      cur = view(s.board);
    }
    // b) an attack's hits, spread over different copies
    const hits = new Map<string, number[]>();
    if (main?.[4] && main[6]) hits.set(`${sideOf(main[4])}|${main[5]}`, [+main[6]]);
    for (const x of subs) { const m = /^(Player|Opponent)'s (.+?) took (\d+) damage\.$/i.exec(x); if (m) { const k = `${sideOf(m[1])}|${m[2]}`; hits.set(k, [...(hits.get(k) ?? []), +m[3]]); } }
    for (const [k, amounts] of hits) {
      if (amounts.length < 2 || !subs.some(x => / took \d+ damage\.$/.test(x))) continue;
      const [side, n] = k.split('|') as ['a' | 'b', string];
      const cs = copies(cur, side, n); if (cs.length < 2) continue;
      const delta = (c: M) => c.d - (prevV[side].find(p => p.id === c.id)?.d ?? 0);
      if (cs.filter(c => delta(c) > 0).length >= Math.min(amounts.length, cs.length)) continue;
      const order = cs.sort((p, q) => delta(q) - delta(p));
      const want = [...amounts].sort((p, q) => q - p);
      order.forEach((c, j) => { const w = j < want.length ? (j === order.length - 1 ? want.slice(j).reduce((t, a) => t + a, 0) : want[j]) : 0; off.set(c.id, (off.get(c.id) ?? 0) + w - delta(c)); });
      for (const c of order) unsure.add(c.id);
      count.spread++; cur = view(s.board);
    }
    // c) a Pokemon that left play
    if (actor && actCard) {
      const side = sideOf(actor);
      const left = subs.some(x => {
        const sh = new RegExp(`^${actor} shuffled \\d+ cards? into their deck: (.+)$`, 'i').exec(x);
        if (sh) return sh[1].split(/,\s*/).includes(actCard);
        return x === `${actor} shuffled ${actCard} into their deck.` || (!!main && x === `${actor} discarded ${actCard}.`);
      });
      if (left && copies(cur, side, actCard).length === copies(prevV, side, actCard).length && copies(cur, side, actCard).length) {
        gone.add(copies(cur, side, actCard)[0].id); count.left++; cur = view(s.board);
      }
    }
    // Scoop Up Cyclone: "moved X's N cards to their hand: Solrock, Basic Fighting Energy" (a Pokemon and its cards).
    if (played && /^Scoop Up Cyclone$/.test(played[2])) {
      const side = sideOf(played[1]);
      for (const x of subs) {
        const mv = /^(?:Player|Opponent) moved (?:player|opponent)'s \d+ cards? to their hand: (.+)$/i.exec(x);
        if (!mv) continue;
        const listed = mv[1].split(/,\s*/);
        const was = prevV[side].filter(p => listed.includes(p.n)); const now = cur[side].filter(c => listed.includes(c.n));
        if (was.length && now.length === was.length) {
          const pick = now.find(c => [...c.e, ...c.t].every(k => listed.includes(k))) ?? now[0];
          gone.add(pick.id); count.left++; cur = view(s.board);
        }
      }
    }
    for (const x of subs) {
      const d = /^(Player|Opponent) discarded (.+?)\.$/i.exec(x);
      if (!d || !subs.some(y => /discarded Area Zero Underdepths/.test(y))) continue;
      const side = sideOf(d[1]);
      if (cur[side].length > 6 && copies(cur, side, d[2]).length && copies(cur, side, d[2]).length === copies(prevV, side, d[2]).length) { gone.add(copies(cur, side, d[2])[0].id); count.left++; cur = view(s.board); }
    }
    // e) Handheld Fan: the Energy comes off the attacker, the Active Pokemon of the side it is attached for.
    if (/^Handheld Fan was activated\.$/.test(s.text)) {
      for (const x of subs) {
        const m = /^(Player|Opponent) attached (.+?) to .+$/i.exec(x);
        const act = m && s.board[sideOf(m[1])].active;
        if (!m || !act || !(act.e ?? []).includes(m[2])) continue;
        eOff.set(act.id, [...(eOff.get(act.id) ?? []), m[2]]); count.fan++; cur = view(s.board);
      }
    }
    // f) Sacred Ash shuffles Pokemon from the discard pile into the deck, but fullbench takes a Pokemon of that name out of
    //    play: keep it in play (as it last was) until the log Knocks it Out or evolves it.
    if (/^(Player|Opponent) played Sacred Ash\.$/.test(s.text)) {
      const side = sideOf(s.text.split(' ')[0]);
      const listed = subs.flatMap(x => /shuffled \d+ cards? into their deck: (.+)$/.exec(x)?.[1].split(/,\s*/) ?? []);
      for (const p of prevV[side]) {
        if (cur[side].some(c => c.id === p.id) || revived.has(p.id) || !listed.includes(p.n)) continue;
        revived.set(p.id, { side, m: { ...p }, want: prevV[side].filter(q => q.n === p.n).length }); count.ash++;
      }
      cur = view(s.board);
    }
    for (const [id, r] of revived) {
      const ko = new RegExp(`^(Player|Opponent)'s ${r.m.n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} was Knocked Out!$`).exec(s.text);
      const ev = new RegExp(`evolved ${r.m.n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} to `).test(s.text);
      const raw = [s.board[r.side].active, ...s.board[r.side].bench].filter(Boolean).filter((m: any) => m.n.trim() === r.m.n).length;
      if ((ko && sideOf(ko[1]) === r.side) || (ev && sideOf(s.text.split(' ')[0]) === r.side) || raw >= r.want) { revived.delete(id); cur = view(s.board); }
    }
    // d) Knock Outs of the most damaged copy
    const ko = /^(Player|Opponent)'s (.+?) was Knocked Out!$/i.exec(s.text);
    if (ko) {
      const side = sideOf(ko[1]); const n = ko[2];
      const was = copies(prevV, side, n), now = copies(cur, side, n);
      const removed = was.filter(p => !now.some(c => c.id === p.id));
      const top = Math.max(...was.map(p => p.d));
      if (removed.length === 1 && removed[0].d < top) {
        const right = now.find(c => c.d === top);
        // fullbench removed the less damaged copy: the survivor is really the one it removed, so give it that damage.
        if (right) { off.set(right.id, (off.get(right.id) ?? 0) + removed[0].d - right.d); alias.set(right.id, removed[0].key); count.ko++; cur = view(s.board); }
      }
    }
    out.push(cur); prevV = cur;
  });
  return out;
}

const args = process.argv.slice(2);
const listOut = args.includes('--list') ? args[args.indexOf('--list') + 1] : undefined;
const stateOut = args.includes('--state-list') ? args[args.indexOf('--state-list') + 1] : undefined;
if (args.includes('--state-list') && (!stateOut || stateOut.startsWith('--'))) { console.error('--state-list needs a file path'); process.exit(1); }
const dir = args.find((a, i) => !a.startsWith('--') && a !== listOut && args[i - 1] !== '--state-list' && args[i - 1] !== '--set');
const set = setArg(args);
if (!dir) { console.error('Usage: npx tsx scripts/fullbench-board.ts <crawl dir> [--set dev|test] [--raw] [--list out.json] [--state-list out.json]'); process.exit(1); }
const raw = args.includes('--raw');
const ids = setIds(join(dir, 'prepared'), set);
// The converter's line order (scripts/fullbench-prep.ts toLog), to find the step each log line came from.
const fixOwners = (t: string) => t.replace(/\b(player|opponent)'s\b/g, (_, w: string) => `${w[0].toUpperCase()}${w.slice(1)}'s`);
const LIST_SUB = /^(.*?\b\d+ cards?\b[^:]*?): (.+)$/;
const fc: FixCount = { move: 0, spread: 0, left: 0, ko: 0, fan: 0, ash: 0 };
let stateWrongTurns = 0, stateWrongMons = 0, uncertainTurns = 0, certainWrongTurns = 0, copyMons = 0, copyRight = 0; const stateList: typeof list = [];
let turns = 0, wrongTurns = 0, mons = 0, wrongMons = 0, idWrongTurns = 0, idWrongMons = 0;
const list: { id: string; line: number; diffs: string[]; lines: string[] }[] = [];
for (const id of ids) {
  const g = JSON.parse(readFileSync(join(dir, 'games', `${id}.json`), 'utf8'));
  const stepOf: number[] = [];
  g.steps.forEach((s: any, i: number) => {
    if (s.kind === 'turn' && s.turn > 0) stepOf.push(i);
    stepOf.push(i);
    for (const x of s.sub) { stepOf.push(i); if (LIST_SUB.exec(fixOwners(typeof x === 'string' ? x : JSON.stringify(x)))) stepOf.push(i); }
  });
  const fixed = correctedBoards(g.steps, fc);
  const text = readFileSync(join(dir, 'prepared', 'logs', `${id}.txt`), 'utf8');
  const lines = text.split('\n');
  const a = tryAnalyze(text, '', false);
  if ('error' in a) continue;
  // Pair the replay's Pokemon (uid) with fullbench's (key) at the end of each step, as each first appears: same side,
  // same name, in board order (Active first).
  // A fullbench Pokemon is paired only at the step it first appears; one the replay missed then stays unpaired (and
  // counts as wrong) rather than pairing later with another copy of that name.
  const toUid = new Map<number, number>(); const paired = new Set<number>(); const appeared = new Set<number>();
  const snapAt = new Map(a.snaps.map(s => [s.eventIdx, s]));
  const evs = a.parsed.events;
  if (!raw) evs.forEach((e, k) => {
    const st = stepOf[e.line - 1]; const nextSt = evs[k + 1] ? stepOf[evs[k + 1].line - 1] : -1;
    if (st === undefined || st === nextSt) return;
    const snap = snapAt.get(e.idx); if (!snap) return;
    for (const [nm, key] of [['Player', 'a'], ['Opponent', 'b']] as const) {
      const sd = snap.sides[nm]; if (!sd) continue;
      const ours = [sd.active, ...sd.bench].filter(Boolean).filter(m => !paired.has(m!.uid));
      for (const f of fixed[st][key].filter(m => !appeared.has(m.key))) {
        appeared.add(f.key);
        const m = ours.find(o => o!.name === f.n);
        if (m) { toUid.set(f.key, m.uid); paired.add(m.uid); ours.splice(ours.indexOf(m), 1); }
      }
    }
  });
  let prevLine = 1; let prevBad = new Set<string>();
  for (const e of a.parsed.events) {
    if (e.kind !== 'turn' || e.idx === 0) continue;
    const st = stepOf[e.line - 1];
    const snap = a.snaps.find(s => s.eventIdx === e.idx - 1);
    if (!st || !snap) { prevLine = e.line; continue; }
    const diffs: string[] = []; const bad = new Set<string>();
    for (const [nm, key] of [['Player', 'a'], ['Opponent', 'b']] as const) {
      const b = g.steps[st - 1].board[key];
      const ref = (raw ? [b.active, ...b.bench].filter(Boolean).map((m: any) => ({ n: m.n.trim(), d: m.d })) : fixed[st - 1][key]).map(m => `${m.n}|${m.d}`).sort();
      const sd = snap.sides[nm];
      const ours = sd ? [sd.active, ...sd.bench].filter(Boolean).map(m => `${m!.name}|${m!.damage}`).sort() : [];
      const left = [...ours]; const miss: string[] = [];
      for (const k of ref) { mons++; const i = left.indexOf(k); if (i >= 0) left.splice(i, 1); else { miss.push(k); wrongMons++; } }
      if (miss.length || left.length) {
        diffs.push(`${nm}: fullbench [${miss}] ours [${left}]`);
        for (const k of [...miss, ...left]) bad.add(nm + k.split('|')[0]);
      }
    }
    turns++;
    if (diffs.length) wrongTurns++;
    // By board state: what the review sees. Copies of a name with the same damage, Energy and Tools are interchangeable,
    // so which one the log meant doesn't matter; anything else that differs does.
    if (!raw) {
      const sig = (n: string, d: number, e: string[], t: string[]) => `${n}|${d}|${[...e].sort().join('+')}|${[...t].sort().join('+')}`;
      const stDiffs: string[] = [];
      for (const [nm, key] of [['Player', 'a'], ['Opponent', 'b']] as const) {
        const sd = snap.sides[nm];
        const left = sd ? [sd.active, ...sd.bench].filter(Boolean).map(m => sig(m!.name, m!.damage, m!.energy, m!.tools)) : [];
        const miss: string[] = [];
        for (const f of fixed[st - 1][key]) { const k = sig(f.n, f.d, f.e, f.t); const i = left.indexOf(k); if (i >= 0) left.splice(i, 1); else miss.push(k); }
        stateWrongMons += miss.length + Math.max(0, left.length - miss.length);
        if (miss.length || left.length) stDiffs.push(`${nm}: fullbench [${miss.join(', ')}] ours [${left.join(', ')}]`);
      }
      // Turn starts the replay marks uncertain (a same-name pick no line settled) are left out of training; the rest are
      // graded apart. Of those, the Pokemon with a same-named copy unlike it in play: is its state fullbench's?
      const uncertain = !!snap.unsure?.length;
      if (uncertain) uncertainTurns++;
      else {
        if (stDiffs.length) certainWrongTurns++;
        for (const [nm, key] of [['Player', 'a'], ['Opponent', 'b']] as const) {
          const sd = snap.sides[nm]; if (!sd) continue;
          const ours = [sd.active, ...sd.bench].filter(Boolean).map(m => m!);
          const ref = fixed[st - 1][key].map(f => sig(f.n, f.d, f.e, f.t));
          for (const m of ours) {
            const k = sig(m.name, m.damage, m.energy, m.tools);
            if (!ours.some(o => o.uid !== m.uid && o.name === m.name && sig(o.name, o.damage, o.energy, o.tools) !== k)) continue;
            copyMons++;
            const i = ref.indexOf(k); if (i >= 0) { ref.splice(i, 1); copyRight++; }
          }
        }
      }
      if (stDiffs.length) { stateWrongTurns++; stateList.push({ id, line: e.line, diffs: stDiffs.map(d => uncertain ? `(uncertain) ${d}` : d), lines: [] }); }
    }
    // By identity: each of fullbench's Pokemon against the replay's Pokemon paired with it.
    const idDiffs: string[] = [];
    if (!raw) {
      const idBad = new Set<string>();
      for (const [nm, key] of [['Player', 'a'], ['Opponent', 'b']] as const) {
        const sd = snap.sides[nm];
        const ours = sd ? [sd.active, ...sd.bench].filter(Boolean) : [];
        const seen = new Set<number>(); const unsureRef: string[] = [];
        for (const f of fixed[st - 1][key]) {
          if (!f.sure) { unsureRef.push(`${f.n}|${f.d}`); continue; }
          const uid = toUid.get(f.key); const m = ours.find(o => o!.uid === uid);
          if (m) seen.add(m.uid);
          if (!m || m.name !== f.n || m.damage !== f.d) { idWrongMons++; idDiffs.push(`${nm}: fullbench ${f.n}#${f.key}|${f.d} ours ${m ? `${m.name}|${m.damage}` : 'none'}`); idBad.add(`${nm}${f.n}`); }
        }
        // The rest of ours: copies whose hits fullbench piled on one Pokemon are graded by name and damage only (which
        // copy got which hit is a guess there); anything else of ours is a Pokemon fullbench doesn't have.
        for (const m of ours) {
          if (seen.has(m!.uid)) continue;
          const i = unsureRef.indexOf(`${m!.name}|${m!.damage}`);
          if (i >= 0) { unsureRef.splice(i, 1); continue; }
          idWrongMons++; idDiffs.push(`${nm}: fullbench none ours ${m!.name}|${m!.damage}`); idBad.add(`${nm}${m!.name}`);
        }
        for (const k of unsureRef) { idWrongMons++; idDiffs.push(`${nm}: fullbench ${k} ours none`); idBad.add(`${nm}${k.split('|')[0]}`); }
      }
      if (idDiffs.length) idWrongTurns++;
      bad.clear(); idBad.forEach(x => bad.add(x));
    }
    const shown = raw ? diffs : idDiffs;
    if (shown.length && [...bad].some(x => !prevBad.has(x))) list.push({ id, line: e.line, diffs: shown, lines: lines.slice(prevLine - 1, e.line - 1).filter(l => l.trim()) });
    prevBad = bad; prevLine = e.line;
  }
}
console.log(JSON.stringify({ set, games: ids.length, reference: raw ? 'fullbench as is' : 'fullbench corrected', corrections: raw ? undefined : fc, turnStarts: turns, wrongTurnStarts: wrongTurns, pokemon: mons, wrongPokemon: wrongMons, ...(raw ? {} : { byIdentity: { wrongTurnStarts: idWrongTurns, wrongPokemon: idWrongMons }, byState: { wrongTurnStarts: stateWrongTurns, wrongPokemon: stateWrongMons, uncertainTurnStarts: uncertainTurns, certainWrongTurnStarts: certainWrongTurns, copiesThatDiffer: { pokemon: copyMons, matchFullbench: copyRight } } }), firstDivergences: list.length }, null, 2));
if (listOut) writeFileSync(listOut, JSON.stringify(list, null, 1));
if (stateOut) writeFileSync(stateOut, JSON.stringify(stateList, null, 1));
