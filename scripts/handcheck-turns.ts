// Ordinary turns for the hand-check page (docs/draw-supporter-plan.md, "The review sample"): turns with no draw Supporter
// to play, rated blind by reviewers so their labels can tune the engine (tuning.ts) beyond draw Supporters.
//
//   npx tsx scripts/handcheck-turns.ts <prepared dir> --out general.json [--skip draw-sample.json] [--per 8]
//
// Reads only the training games outside the engine regression set (scripts/fullbench-meta.ts). Picks up to --per turns of
// each engine label (Best, Good, Inaccuracy, Mistake), one per game, from games not in --skip (the draw-Supporter
// sample), seeded so the pick is the same each run. A turn qualifies when the player held no draw Supporter and no
// Meowth ex at its start and played none, the board is certain, and the engine rated it: the draw check never runs on
// it, so the first pass's label is the engine's verdict. Each item has the same shape as scripts/draw-check.ts's.
import { readFileSync, writeFileSync } from 'node:fs';
import { tryAnalyze } from '../src/engine/analyze';
import type { Mon } from '../src/engine/game';
import { rng, seedOf } from '../src/engine/order';
import { turnDraw } from '../src/engine/parser';
import { supporterDraws, benchTutor } from '../src/engine/effects';
import { trainer } from '../src/engine/cards';
import { trainingGames } from './fullbench-meta';

const args = process.argv.slice(2);
const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const out = opt('--out'), skipFile = opt('--skip'), per = Number(opt('--per') ?? 8);
const dir = args.find(a => !a.startsWith('--') && ![out, skipFile, opt('--per')].includes(a));
if (!dir || !out) { console.error('Usage: npx tsx scripts/handcheck-turns.ts <prepared dir> --out general.json [--skip sample.json] [--per 8]'); process.exit(1); }

const skip = new Set<string>(skipFile ? (JSON.parse(readFileSync(skipFile, 'utf8')) as { game: string }[]).map(x => x.game) : []);
const isDraw = (c: string) => trainer(c)?.k === 'Supporter' && ((supporterDraws(c, 0, 6) ?? 0) > 0 || /draw cards until you have/i.test(trainer(c)?.t ?? ''));
const view = (m: Mon | null) => (m ? { n: m.name, e: [...m.energy], t: [...m.tools], d: m.damage } : null);

const r = rng(seedOf('handcheck-general-32'));
const games = trainingGames(dir).filter(g => !skip.has(g.id));
for (let i = games.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [games[i], games[j]] = [games[j], games[i]]; }
const want = ['Best', 'Good', 'Inaccuracy', 'Mistake'];
const picked: Record<string, unknown[]> = Object.fromEntries(want.map(l => [l, []]));
for (const g of games) {
  if (want.every(l => picked[l].length >= per)) break;
  const a = tryAnalyze(g.log, '', false);
  if ('error' in a) continue;
  const evs = a.parsed.events;
  const ok = a.reviews.filter(rv => {
    if (!want.includes(rv.label) || picked[rv.label].length >= per || rv.uncertain || rv.liveBug) return false;
    const at = (turnDraw(evs, rv.startEvent, a.user)?.idx ?? rv.startEvent) + 1;
    const hand = [...a.snaps[at].sides[a.user].handKnown, ...(a.hidden[at] ?? [])];
    const played = evs.slice(rv.startEvent + 1, rv.endEvent + 1).filter(e => !e.sub && e.kind === 'playTrainer' && e.player === a.user).map(e => e.card ?? '');
    return !hand.some(c => isDraw(c) || !!benchTutor(c)) && !played.some(isDraw);
  });
  if (!ok.length) continue;
  const rv = ok[Math.floor(r() * ok.length)];
  const at = (turnDraw(evs, rv.startEvent, a.user)?.idx ?? rv.startEvent) + 1;
  const s = a.snaps[at];
  const side = (who: string) => ({ a: view(s.sides[who].active), b: s.sides[who].bench.map(m => view(m)!), p: s.sides[who].prizesLeft, deck: s.sides[who].deck, discard: s.sides[who].discard.length });
  picked[rv.label].push({
    key: `${g.id}#${rv.seq}`, game: g.id, seq: rv.seq, turn: rv.turn, kind: 'general', me: a.userDeck, opp: a.oppDeck,
    mine: side(a.user), theirs: side(a.opponent), ...(s.stadium ? { stadium: s.stadium.name } : {}),
    hand: [...s.sides[a.user].handKnown, ...(a.hidden[at] ?? [])], handUnknown: Math.max(0, s.sides[a.user].handUnknown - (a.hidden[at]?.length ?? 0)),
    played: evs.slice(rv.startEvent + 1, rv.endEvent + 1).filter(e => e.player === a.user || !e.sub).map(e => e.raw).filter(Boolean).slice(0, 60),
    engine: { label: rv.label, gap: rv.gap, plan: rv.plan.map(p => p.text), reason: rv.reason, notes: rv.notes },
  });
}
const items = want.flatMap(l => picked[l]);
writeFileSync(out, JSON.stringify(items, null, 1));
console.log(`${items.length} turns: ${want.map(l => `${l} ${picked[l].length}`).join(', ')}`);
