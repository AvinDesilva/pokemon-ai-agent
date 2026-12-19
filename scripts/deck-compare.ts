// Compares deck lists in the simulator against the meta decks (docs/simulator.md, "Deck comparison"):
//
//   npx tsx scripts/deck-compare.ts --a listA.txt --b listB.txt [--games 500] [--seed 1] [--opp dragapult,zoroark] [--agent heuristic|scripted] [--calibrate 100]
//                                   [--md report.md] [--json report.json]
//
// --a / --b: a TCG Live deck export (a file), or a list name from COMPARE_LISTS or DECKS in src/sim/decks.ts. Opponents default to
// every DECKS list, weighted by the meta model (src/sim/beliefs.ts simMeta, today's date).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { basename } from 'node:path';
import { COMPARE_LISTS, DECKS, simMeta } from '../src/sim/index';
import { compareDecks, type CompareDeck, type CompareReport } from '../src/sim/compare';
import { deckKeys } from '../src/sim/deckList';

const arg = (name: string, d?: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
const deck = (spec: string): CompareDeck => {
  const named = COMPARE_LISTS[spec] ?? DECKS[spec];
  if (named) return { name: spec, keys: named };
  if (!existsSync(spec)) throw new Error(`${spec}: no such file or list (lists: ${[...Object.keys(COMPARE_LISTS), ...Object.keys(DECKS)].join(', ')})`);
  const d = deckKeys(readFileSync(spec, 'utf8'));
  for (const p of d.problems) console.warn(`${spec}: ${p}`);
  if (d.keys.length !== 60) throw new Error(`${spec}: ${d.keys.length} cards, not 60`);
  return { name: basename(spec).replace(/\.[^.]+$/, ''), keys: d.keys };
};
const decks = [arg('a'), arg('b')].filter((x): x is string => !!x).map(deck);
const games = Number(arg('games', '500'));
const meta = simMeta(new Date().toISOString().slice(0, 10));
const oppNames = arg('opp')?.split(',') ?? Object.keys(DECKS);
const opponents = oppNames.map(n => ({ name: n, keys: DECKS[n], weight: meta.decks[n] ?? 0 }));

const t0 = performance.now();
const r = compareDecks({ decks, opponents, games, seed: Number(arg('seed', '1')), agent: arg('agent', 'heuristic') as 'heuristic' | 'scripted', calibrate: Number(arg('calibrate', '100')), onProgress: (d, t) => { if (d % 1000 === 0) process.stderr.write(`${d}/${t}\r`); } });
const md = report(r);
console.log(md);
console.log(`\n${((performance.now() - t0) / 1000).toFixed(1)} s`);
const mdOut = arg('md'); if (mdOut) writeFileSync(mdOut, md);
const jsonOut = arg('json'); if (jsonOut) writeFileSync(jsonOut, JSON.stringify(r, null, 1));

function report(r: CompareReport): string {
  const p = (x: number) => `${(x * 100).toFixed(1)}%`;
  const ci = (x: { rate: number; lo: number; hi: number }) => `${p(x.rate)} (${p(x.lo)}–${p(x.hi)})`;
  const sp = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}`;
  const out: string[] = [`# Deck comparison: ${r.decks.map(d => d.name).join(' vs ')}`, '', `${r.games} games per list per opponent, ${r.agent} bots on both sides. Win rate with a 95% interval; a draw counts half.`, ''];
  out.push(`**Trust: ${r.trust.level}.** Bots: ${p(r.trust.bots.deckOutShare)} of games end in a deck-out, median ${r.trust.bots.medianTurns} turns, first Knock Out on turn ${r.trust.bots.medianFirstKO ?? '–'} (real games: 0%, 11, 4).`, '');
  for (const x of r.trust.reasons) out.push(`- ${x}`);
  out.push('', `| Opponent | ${r.decks.map(d => d.name).join(' | ')} |${r.diff.length ? ' Difference (points) |' : ''}`, `|---|${r.decks.map(() => '---|').join('')}${r.diff.length ? '---|' : ''}`);
  const opps = r.decks.find(d => d.matchups.length)?.matchups.map(m => m.opp) ?? [];
  for (const [i, o] of opps.entries()) {
    const dd = r.diff[i];
    const flag = r.decks.some(d => d.matchups[i]?.oppMisplayed) ? ' ⚠︎ bots misplay it' : '';
    const strength = r.oppStrength && r.oppTarget ? ` (bots ${p(r.oppStrength[o])}, real ${p(r.oppTarget[o].rate)} in ${r.oppTarget[o].games})` : '';
    out.push(`| ${o}${strength}${flag} | ${r.decks.map(d => (d.matchups[i] ? ci(d.matchups[i]) : '–')).join(' | ')} |${dd ? ` ${sp(dd.rate)} (${sp(dd.lo)} to ${sp(dd.hi)})${dd.clear ? '' : ', unclear'} |` : ''}`);
  }
  const od = r.diff.find(x => x.opp === 'overall');
  out.push(`| **Meta-weighted** | ${r.decks.map(d => (d.overall ? ci(d.overall) : '–')).join(' | ')} |${od ? ` ${sp(od.rate)} (${sp(od.lo)} to ${sp(od.hi)})${od.clear ? '' : ', unclear'} |` : ''}`);
  const ed = r.diff.find(x => x.opp === 'overall, evenly played decks');
  if (r.decks.some(d => d.overallEven)) out.push(`| **Meta-weighted, evenly played decks only** | ${r.decks.map(d => (d.overallEven ? ci(d.overallEven) : '–')).join(' | ')} |${ed ? ` ${sp(ed.rate)} (${sp(ed.lo)} to ${sp(ed.hi)})${ed.clear ? '' : ', unclear'} |` : ''}`);
  out.push('', 'How the games went: games ending in a deck-out, wins because the opponent decked out, losses because this list did, median turns, median first Knock Out turn.', '');
  out.push('| Opponent | ' + r.decks.map(d => d.name).join(' | ') + ' |', '|---|' + r.decks.map(() => '---|').join(''));
  for (const [i, o] of opps.entries()) out.push(`| ${o} | ${r.decks.map(d => { const m = d.matchups[i]; return m ? `${p(m.deckOutShare)}; won ${p(m.winsByDeckOut / m.games)}, lost ${p(m.lossesByDeckOut / m.games)}; ${m.medianTurns} turns; KO ${m.medianFirstKO ?? '–'}` : '–'; }).join(' | ')} |`);
  out.push('');
  for (const d of r.decks) {
    out.push(`**${d.name}**: ${d.coverage.unsupported.length ? `not simulated: ${d.coverage.unsupported.join(', ')}` : 'every card simulated'}${d.coverage.aliased.length ? `; by another card's text: ${d.coverage.aliased.join('; ')}` : ''}.`);
  }
  return out.join('\n');
}
