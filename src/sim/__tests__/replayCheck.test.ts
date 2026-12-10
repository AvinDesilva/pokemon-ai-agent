// The rules check replays real fullbench games through the simulator (scripts/sim-rules-check.ts).
// Games from the simulator split (not the engine test set) that replay to the end.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkGame, deckFor, keyFor, type CheckInput } from '../replayCheck';

const dir = join(__dirname, 'fixtures', 'rules-check');
const games = JSON.parse(readFileSync(join(dir, 'games.json'), 'utf8')) as Pick<CheckInput, 'id' | 'simDecks' | 'floors'>[];
const check = (id: string) => {
  const g = games.find(x => x.id === id)!;
  return checkGame({ ...g, log: readFileSync(join(dir, `${id}.txt`), 'utf8') });
};

describe('rules check', () => {
  for (const { id } of games) {
    it(`replays ${id} to the end`, () => {
      const r = check(id);
      expect(r.divergence).toBeUndefined();
      expect(r.actions).toBeGreaterThan(30);
    });
  }

  it('replays an Ability the log shows only as a switch line (Subjugating Chains)', () => {
    expect(check('0REKDz4-XTlwYUAX').unnamedAbilities).toBe(1);
  });

  it("follows the log where TCG Live broke Festival Grounds' rule (Poison on a Pokémon with Energy)", () => {
    expect(check('jm0YLQFDQL56Ri5l').logBreaksRule).toEqual([112, 136]);
  });

  it('tries a copy pick the other way when a later line shows it was the other copy (cg3I: which Drakloak evolved)', () => {
    expect(check('cg3IhEokdAGpmyzb').rewinds).toEqual([179]);
  });

  it('builds a 60-card deck from the log floor, filled from the simulator deck', () => {
    expect(deckFor('zoroark', { "N's Zoroark ex": 3 }, {}).keys).toHaveLength(60);
    expect(keyFor("N's Zoroark ex")).toBeTruthy();
  });
});
