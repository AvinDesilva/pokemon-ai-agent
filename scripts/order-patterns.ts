// Step 0 of docs/turn-order-and-resources-plan.md: how often the patterns the plan targets happen in real games.
//
//   npx tsx scripts/order-patterns.ts <prepared dir> [--json out.json]
//
// Reads only the value model's training games (splits/train.bundle.json) less the engine regression set
// (splits/engine-test.json). The held-out test bundle is never read. Only the uploader's turns count ("Player"):
// theirs are the draws the log names.
//
// Each top-level action of a turn is tagged:
//   - reveal: a Trainer or Ability that draws, searches or looks at the deck (Nest Ball, Research, Recon Directive);
//   - mixed: a reveal with a cost that commits (Ultra Ball's discard, Research's whole hand, an Iono-style shuffle);
//   - commit: everything else that can't be taken back (attach, evolve, bench, retreat, Stadium, other Trainers and
//     Abilities). The attack ends the turn's count.
// This is pattern counting only: whether waiting was worth anything is the engine's job in step 2.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseLog, type LogEvent } from '../src/engine/parser';
import { trainer, pokemon, withCardIds } from '../src/engine/cards';

const args = process.argv.slice(2);
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : undefined;
const dir = args.find(a => !a.startsWith('--') && a !== jsonOut);
if (!dir) { console.error('Usage: npx tsx scripts/order-patterns.ts <prepared dir> [--json out.json]'); process.exit(1); }

const REVEAL = /\bdraws? (?:\d+ |a |that many |cards? )|\bdraw (?:until|cards?)\b|search your deck|look at the top/i;
const COST_HAND = /discard your hand|each player shuffles their hand|shuffle your hand|put your hand on the bottom/i;
const COST_SOME = /discard (?:\d+|a|an|another|up to \d+|any number of)(?: other)? cards? from your hand|you must discard/i;

type Tag = { kind: 'reveal' | 'mixed' | 'commit'; what: string; card?: string; handCost?: boolean };

function tag(e: LogEvent): Tag | null {
  switch (e.kind) {
    case 'attach': return { kind: 'commit', what: 'attach', card: e.card };
    case 'evolve': return { kind: 'commit', what: 'evolve', card: e.card };
    case 'playToSpot': return e.spot === 'bench' ? { kind: 'commit', what: 'bench', card: e.card } : null;
    case 'retreat': return { kind: 'commit', what: 'retreat' };
    case 'playStadium': return { kind: 'commit', what: 'stadium', card: e.card };
    case 'playTrainer': {
      const t = (trainer(e.card ?? '')?.t ?? '').replace(/\s+/g, ' ');
      // What only the opponent draws (Special Red Card) reveals nothing to the player.
      const reveal = REVEAL.test(t.replace(/Your opponent [^.]*\./gi, ' '));
      const hand = COST_HAND.test(t), some = COST_SOME.test(t);
      if (reveal && (hand || some)) return { kind: 'mixed', what: 'trainer', card: e.card, handCost: hand };
      return { kind: reveal ? 'reveal' : 'commit', what: 'trainer', card: e.card };
    }
    case 'ability': {
      const ab = pokemon(e.card ?? '')?.ab?.find(a => a.n === e.attack);
      const t = (ab?.t ?? '').replace(/\s+/g, ' ');
      if (!t) return null;
      const reveal = REVEAL.test(t), hand = COST_HAND.test(t), cost = hand || COST_SOME.test(t);
      return { kind: reveal ? (cost ? 'mixed' : 'reveal') : 'commit', what: 'ability', card: e.card, handCost: reveal && hand };
    }
    default: return null;
  }
}

const testIds = new Set((JSON.parse(readFileSync(join(dir, 'splits', 'engine-test.json'), 'utf8')) as string[]));
const bundle = JSON.parse(readFileSync(join(dir, 'splits', 'train.bundle.json'), 'utf8')) as { games: { id: string; log: string }[] };
const games = bundle.games.filter(g => !testIds.has(g.id.replace(/^fullbench-/, '')));

const c = {
  games: games.length, turns: 0, withReveal: 0, withRevealAndCommit: 0, mixedOnly: 0, handCostByCard: {} as Record<string, number>,
  commitBeforeReveal: 0, revealsAllFirst: 0,
  commitBeforeRevealBy: {} as Record<string, number>,
  attachBeforeReveal: 0,
  mixedBeforePureReveal: 0,
  handCostPlayed: 0, handCostAfterNoAttach: 0, handCostDiscardedBasicEnergyNoAttach: 0, handCostDiscardedPlayable: 0,
  revealsPerTurn: {} as Record<string, number>,
  examples: { attachBeforeReveal: [] as string[], mixedBeforePureReveal: [] as string[], energyDiscardedNoAttach: [] as string[], playableLost: [] as string[] },
};
const bump = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };

for (const g of games) {
  const p = parseLog(g.log);
  withCardIds(p.cardIds, () => {
    const evs = p.events;
    const turns = new Map<number, LogEvent[]>();
    for (const e of evs) if (e.turnPlayer === 'Player' && e.seq > 0) { if (!turns.has(e.seq)) turns.set(e.seq, []); turns.get(e.seq)!.push(e); }
    for (const [seq, tes] of turns) {
      c.turns++;
      const tags: { e: LogEvent; t: Tag }[] = [];
      for (const e of tes) {
        if (e.sub || e.player !== 'Player') continue;
        // The attack ends the turn. The parser reads an attack that names no damage ("X used Call for Family.") as an
        // Ability line, so check the name against the card's attacks.
        if (e.kind === 'attack' || (e.kind === 'ability' && pokemon(e.card ?? '')?.at.some(a => a.n === e.attack))) break;
        const t = tag(e);
        if (t) tags.push({ e, t });
      }
      const reveals = tags.filter(x => x.t.kind !== 'commit');
      bump(c.revealsPerTurn, String(Math.min(reveals.length, 5)) + (reveals.length >= 5 ? '+' : ''));
      if (!reveals.length) continue;
      c.withReveal++;
      // A mixed card's cost happens first, so it is a commitment for any reveal after it, and a reveal for any commit before it.
      // Turns whose only commitment is a mixed card's own cost are counted apart: nothing could have waited.
      const commits = tags.filter(x => x.t.kind === 'commit');
      if (commits.length) c.withRevealAndCommit++;
      else if (reveals.some(x => x.t.kind === 'mixed')) c.mixedOnly++;
      const lastReveal = Math.max(...reveals.map(x => x.e.idx));
      const early = tags.filter(x => x.t.kind === 'commit' && x.e.idx < lastReveal);
      const earlyMixed = tags.filter(x => x.t.kind === 'mixed' && x.e.idx < lastReveal);
      if (commits.length) {
        if (early.length || earlyMixed.length) {
          c.commitBeforeReveal++;
          for (const w of new Set([...early.map(x => x.t.what), ...earlyMixed.map(() => 'mixed cost')])) bump(c.commitBeforeRevealBy, w);
        } else c.revealsAllFirst++;
      }
      const where = `${g.id.replace(/^fullbench-/, '')} half-turn ${seq}`;
      if (early.some(x => x.t.what === 'attach')) {
        c.attachBeforeReveal++;
        if (c.examples.attachBeforeReveal.length < 15) c.examples.attachBeforeReveal.push(where);
      }
      const pure = reveals.filter(x => x.t.kind === 'reveal');
      if (reveals.some(m => m.t.kind === 'mixed' && pure.some(r => r.e.idx > m.e.idx))) {
        c.mixedBeforePureReveal++;
        if (c.examples.mixedBeforePureReveal.length < 15) c.examples.mixedBeforePureReveal.push(where);
      }
      // A whole-hand cost (Research, Iono-style): what it threw away that could have been played first.
      for (const m of reveals.filter(x => x.t.handCost)) {
        c.handCostPlayed++;
        bump(c.handCostByCard, m.t.card ?? '?');
        const attachedBefore = tags.some(x => x.t.what === 'attach' && x.e.idx < m.e.idx);
        if (!attachedBefore) c.handCostAfterNoAttach++;
        const i = evs.indexOf(m.e);
        const lost: string[] = [];
        for (let j = i + 1; j < evs.length && evs[j].sub; j++) if (['discard', 'discardFrom', 'shuffleN', 'shuffleHand'].includes(evs[j].kind)) lost.push(...(evs[j].cards ?? (evs[j].card ? [evs[j].card!] : [])));
        if (!attachedBefore && lost.some(x => /^basic \w+ energy$/i.test(x))) {
          c.handCostDiscardedBasicEnergyNoAttach++;
          if (c.examples.energyDiscardedNoAttach.length < 15) c.examples.energyDiscardedNoAttach.push(where);
        }
        if (lost.some(x => trainer(x)?.k === 'Item' || (pokemon(x)?.st === 0))) { c.handCostDiscardedPlayable++; if (c.examples.playableLost.length < 15) c.examples.playableLost.push(`${where}: ${m.t.card} lost ${lost.filter(x => trainer(x)?.k === 'Item' || (pokemon(x)?.st === 0)).join(', ')}`); }
      }
    }
  });
}

const pct = (n: number, d: number) => `${n} (${((100 * n) / Math.max(1, d)).toFixed(1)}%)`;
console.log(`Training games read: ${c.games} (engine-test and the held-out test bundle left out)`);
console.log(`Uploader turns: ${c.turns}`);
console.log(`  with a draw or search: ${pct(c.withReveal, c.turns)}`);
console.log(`  draws or searches per turn: ${JSON.stringify(c.revealsPerTurn)}`);
console.log(`  with both a draw/search and a commitment: ${c.withRevealAndCommit}`);
console.log(`    commitment before the last draw/search: ${pct(c.commitBeforeReveal, c.withRevealAndCommit)}`);
console.log(`      by commitment: ${JSON.stringify(c.commitBeforeRevealBy)}`);
console.log(`    every draw/search before any commitment: ${pct(c.revealsAllFirst, c.withRevealAndCommit)}`);
console.log(`  with a draw/search and no commitment but a discard or whole-hand cost: ${c.mixedOnly}`);
console.log(`  Energy attached before a draw/search: ${pct(c.attachBeforeReveal, c.withReveal)}`);
console.log(`  a card with a discard or whole-hand cost before a pure draw/search: ${pct(c.mixedBeforePureReveal, c.withReveal)}`);
console.log(`Whole-hand cards (Research, Lillie's, Iono, Judge, Unfair Stamp) played (plays, not turns): ${c.handCostPlayed}`);
console.log(`  by card: ${JSON.stringify(c.handCostByCard)}`);
console.log(`  before any attachment that turn: ${pct(c.handCostAfterNoAttach, c.handCostPlayed)}`);
console.log(`  of those, threw away or shuffled away a Basic Energy (could have attached it first): ${c.handCostDiscardedBasicEnergyNoAttach}`);
console.log(`  threw away or shuffled away an Item or Basic Pokémon: ${pct(c.handCostDiscardedPlayable, c.handCostPlayed)}`);
console.log('Examples:', JSON.stringify(c.examples, null, 1));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(c, null, 1));
