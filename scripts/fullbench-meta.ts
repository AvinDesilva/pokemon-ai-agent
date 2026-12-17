// Shared by scripts/order-check.ts and scripts/draw-check.ts: the fullbench training games outside the engine regression
// set, and the meta lists that complete a guessed deck list for them (fullbench games have no saved deck list).
//
// The games: splits/train.bundle.json less splits/engine-test.json. The held-out test bundle is never read. The meta
// lists are built from the other training games' deck floors (decks.jsonl), dated no later than the game, one list per
// deck name: each card at the most copies any one game showed, trimmed or padded to 60.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { keyOf } from '../src/engine/order';
import { buildMeta, type MetaList, type MetaModel } from '../src/meta/meta';

export interface TrainingGame { id: string; log: string; playedOn: string }

/** The training games outside the engine regression set, at most `max`, every n-th from the i-th with `shard` "i/n". */
export function trainingGames(dir: string, max = Infinity, shard?: string): TrainingGame[] {
  const testIds = new Set(JSON.parse(readFileSync(join(dir, 'splits', 'engine-test.json'), 'utf8')) as string[]);
  const bundle = JSON.parse(readFileSync(join(dir, 'splits', 'train.bundle.json'), 'utf8')) as { games: TrainingGame[] };
  return bundle.games.map(g => ({ ...g, id: g.id.replace(/^fullbench-/, '') })).filter(g => !testIds.has(g.id)).slice(0, max)
    .filter((_, n) => { if (!shard) return true; const [a, b] = shard.split('/').map(Number); return n % b === a - 1; });
}

interface Floor { game: string; date: string; deck: string; floor: Record<string, number> }
const isBasicEnergy = (n: string) => /^Basic \w+ Energy$/.test(n);

/** A function giving each training game its meta model, from the other training games' deck floors up to its date. */
export function metaFor(dir: string): (g: TrainingGame) => MetaModel {
  const testIds = new Set(JSON.parse(readFileSync(join(dir, 'splits', 'engine-test.json'), 'utf8')) as string[]);
  const bundle = JSON.parse(readFileSync(join(dir, 'splits', 'train.bundle.json'), 'utf8')) as { games: TrainingGame[] };
  const trainIds = new Set(bundle.games.map(g => g.id.replace(/^fullbench-/, '')).filter(id => !testIds.has(id)));
  const floors = readFileSync(join(dir, 'decks.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l) as Floor).filter(f => trainIds.has(f.game) && f.deck);
  function metaLists(game: string, date: string): MetaList[] {
    const by = new Map<string, Floor[]>();
    for (const f of floors) if (f.game !== game && f.date <= date) by.set(f.deck, [...(by.get(f.deck) ?? []), f]);
    const out: MetaList[] = [];
    for (const [deck, fs] of by) {
      const most: Record<string, number> = {}, games: Record<string, number> = {};
      for (const f of fs) for (const [c, n] of Object.entries(f.floor)) { most[c] = Math.max(most[c] ?? 0, n); games[c] = (games[c] ?? 0) + 1; }
      let cards = Object.entries(most).sort((a, b) => games[b[0]] - games[a[0]]).flatMap(([c, n]) => Array<string>(n).fill(c));
      if (cards.length > 60) cards = cards.slice(0, 60);
      const energy = Object.keys(most).filter(isBasicEnergy).sort((a, b) => most[b] - most[a])[0];
      while (cards.length < 60 && energy) cards.push(energy);
      const keys = cards.map(keyOf);
      if (keys.length !== 60 || keys.some(k => !k)) continue;
      out.push({ date: fs.map(f => f.date).sort().at(-1)!, cards: keys as string[], deck, weight: fs.length });
    }
    return out;
  }
  return g => buildMeta(metaLists(g.id, g.playedOn), { date: g.playedOn });
}
