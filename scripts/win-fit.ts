// Fits the win chart's weights (Phase B, src/engine/winfit.ts) to a Battle Review export, and prints the held-out check:
//
//   npx tsx scripts/win-fit.ts battle-review-export.json [--conceded] [--out proposal.json]
//
// The export is the file Battle logs → Export saves. Same result as Stats → "Fit the win chart".
import { readFileSync, writeFileSync } from 'node:fs';
import { buildWinDataset, proposeWin } from '../src/engine/winfit';
import { ENGINE_VERSION } from '../src/engine/policy';
import { WIN_KEYS } from '../src/engine/summary';
import { normalizeGame, type Bundle } from '../src/library';

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--out');
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
const includeConceded = args.includes('--conceded');
if (!file) { console.error('Usage: npx tsx scripts/win-fit.ts <export.json> [--conceded] [--out proposal.json]'); process.exit(1); }

const b = JSON.parse(readFileSync(file, 'utf8')) as Bundle;
if (b.schema !== 1 || !Array.isArray(b.games)) { console.error("That file isn't a Battle Review export."); process.exit(1); }
const p = proposeWin(buildWinDataset(b.games.map(normalizeGame), { includeConceded }), ENGINE_VERSION, { includeConceded });

const f = (x: number | null) => (x === null ? '–' : x.toFixed(4));
const v = p.validation;
console.log(`${p.dataset.games} games (${p.dataset.train} fitted, ${p.dataset.test} held out${p.dataset.testFrom ? `, ${p.dataset.testFrom} to ${p.dataset.testTo}` : ''}), ${p.dataset.points} positions`);
console.log(`Endings: ${JSON.stringify(p.dataset.endings)}  Left out: ${JSON.stringify(p.dataset.excluded)}`);
console.log(`Held out     log loss   Brier`);
console.log(`  today      ${f(v.current.logLoss)}     ${f(v.current.brier)}`);
console.log(`  fit        ${f(v.fitted.logLoss)}     ${f(v.fitted.brier)}`);
console.log(`  flat guess ${f(v.base.logLoss)}     ${f(v.base.brier)}`);
console.log(`  lean only  ${f(v.leanOnly.logLoss)}     ${f(v.leanOnly.brier)}`);
console.log('Weight        today   proposed');
for (const k of WIN_KEYS) console.log(`  ${k.padEnd(12)}${String(p.weights.current[k]).padStart(6)}   ${p.weights.proposed[k]}`);
console.log(p.gate.ready ? 'Ready for review.' : `Not ready: ${p.gate.reasons.join(' ')}`);
if (out) { writeFileSync(out, JSON.stringify(p, null, 1)); console.log(`Wrote ${out}`); }
