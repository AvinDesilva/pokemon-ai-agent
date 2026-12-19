// The engine regression check on the fixed fullbench test set (docs/fullbench-dataset.md):
//
//   npx tsx scripts/fullbench-eval.ts <prepared dir> [--save baseline.json] [--baseline baseline.json]
//
// Runs the engine on every game in <prepared dir>/splits/engine-test.json and reports what it couldn't read or rate,
// the board corrections it made, and whether it found the right winner. --save writes the per-game numbers; --baseline
// compares with a saved run and lists the games that got worse, so an engine change shows what it broke and fixed.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tryAnalyze } from '../src/engine/analyze';
import { logHealth } from '../src/engine/health';
import { engineStamp, stampText } from './engine-stamp';

const args = process.argv.slice(2);
const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const save = opt('--save'), baseline = opt('--baseline');
const dir = args.find(a => !a.startsWith('--') && a !== save && a !== baseline);
if (!dir) { console.error('Usage: npx tsx scripts/fullbench-eval.ts <prepared dir> [--save f] [--baseline f]'); process.exit(1); }

interface GameScore { error?: string; unread: number; rated: number; unrated: number; fixes: number; winnerOk: boolean; labels: Record<string, number>; uncertain?: number; sameReview?: number; sameTraining?: number }
// engineVersion is the number the engine builds on; pending names a change that has none yet (docs/engine-versions.md).
interface Run { engineVersion: number; pending?: string[]; games: Record<string, GameScore> }

const ids = JSON.parse(readFileSync(join(dir, 'splits', 'engine-test.json'), 'utf8')) as string[];
// Test games from older formats (Expanded-era cards the card data doesn't hold): run and checked like the rest, but their
// numbers are reported apart, so the totals (and the zero-unrated target) cover Standard games only.
const oofFile = join(dir, 'splits', 'engine-out-of-format.json');
const outOfFormat = new Set<string>(existsSync(oofFile) ? (JSON.parse(readFileSync(oofFile, 'utf8')) as { ids: string[] }).ids : []);
const winners = new Map(readFileSync(join(dir, 'games.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l) as { id: string; winner: string }).map(r => [r.id, r.winner]));

const run: Run = { ...engineStamp(), games: {} };
for (const id of ids) {
  const a = tryAnalyze(readFileSync(join(dir, 'logs', `${id}.txt`), 'utf8'), '', false, { checkWorlds: true });
  if ('error' in a) { run.games[id] = { error: a.error, unread: 0, rated: 0, unrated: 0, fixes: 0, winnerOk: false, labels: {} }; continue; }
  const h = logHealth(a);
  const labels: Record<string, number> = {};
  for (const r of a.reviews) labels[r.label] = (labels[r.label] ?? 0) + 1;
  run.games[id] = {
    unread: h.unread.length, rated: h.turns - h.unrated.length, unrated: h.unrated.length, fixes: h.fixes.length,
    winnerOk: (a.winner === 'Player' ? 'player' : 'opponent') === winners.get(id), labels,
    // Rated turns whose board is uncertain, and those where every board the doubt allows gives the same verdict (and the
    // same training row): only the rest are left out of training for it (engine 34: 'review' turns are trained on too).
    uncertain: a.reviews.filter(r => r.uncertain && r.label !== 'Unrated').length,
    sameReview: a.reviews.filter(r => r.sameEitherWay).length,
    sameTraining: a.reviews.filter(r => r.sameEitherWay === 'training').length,
  };
}

const total = (r: Run, which: 'standard' | 'old' = 'standard') => {
  const g = Object.entries(r.games).filter(([id]) => outOfFormat.has(id) === (which === 'old')).map(([, s]) => s);
  const sum = (k: 'unread' | 'rated' | 'unrated' | 'fixes' | 'uncertain' | 'sameReview' | 'sameTraining') => g.reduce((x, s) => x + (s[k] ?? 0), 0);
  const labels: Record<string, number> = {};
  for (const s of g) for (const [k, v] of Object.entries(s.labels)) labels[k] = (labels[k] ?? 0) + v;
  return {
    games: g.length, errors: g.filter(s => s.error).length, winnerWrong: g.filter(s => !s.winnerOk).length,
    unreadLines: sum('unread'), ratedTurns: sum('rated'), unratedTurns: sum('unrated'),
    unratedShare: +(sum('unrated') / Math.max(1, sum('rated') + sum('unrated'))).toFixed(3), boardFixes: sum('fixes'),
    uncertainTurns: sum('uncertain'), sameEitherWay: sum('sameReview'), uncertainLeftOutOfTraining: sum('uncertain') - sum('sameReview'), labels,
  };
};

const now = total(run);
console.log(`Engine v${stampText(run)} on ${now.games} Standard games:`, JSON.stringify(now, null, 2));
if (outOfFormat.size) console.log(`Out of format (${outOfFormat.size} games, splits/engine-out-of-format.json):`, JSON.stringify(total(run, 'old')));
if (save) writeFileSync(save, JSON.stringify(run));
if (baseline) {
  const base = JSON.parse(readFileSync(baseline, 'utf8')) as Run;
  const was = total(base);
  console.log(`\nAgainst the baseline (engine v${stampText(base)}):`);
  for (const k of ['errors', 'winnerWrong', 'unreadLines', 'unratedTurns', 'boardFixes'] as const) console.log(`  ${k}: ${was[k]} → ${now[k]} (${now[k] - was[k] >= 0 ? '+' : ''}${now[k] - was[k]})`);
  const worse = Object.entries(run.games).filter(([id, s]) => {
    const b = base.games[id];
    return b && ((s.error && !b.error) || (!s.winnerOk && b.winnerOk) || s.unread > b.unread || s.unrated > b.unrated);
  });
  console.log(`  games that got worse: ${worse.length}${worse.length ? `: ${worse.slice(0, 20).map(([id]) => id).join(', ')}` : ''}`);
  if (worse.some(([, s]) => s.error) || now.winnerWrong > was.winnerWrong) process.exitCode = 1;
}
