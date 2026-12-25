// The rules check replays real fullbench games through the simulator (scripts/sim-rules-check.ts).
// Games from the simulator split (not the engine test set) that replay to the end.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gameRows } from '../../../scripts/solver-dataset';
import type { GameRecord } from '../../library';
import { cleanTurns } from '../../solver/heldout';
import { checkGame, deckFor, keyFor, type CheckInput } from '../replayCheck';

const record: GameRecord = {
  id: '', log: '', deck: '', swap: false, source: 'manual', addedAt: '2026-11-01T00:00:00Z', playedOn: '2026-11-01',
  user: '', opponent: '', userDeck: '', oppDeck: '', turns: 0,
};
const dir = join(__dirname, 'fixtures', 'rules-check');
const games = JSON.parse(readFileSync(join(dir, 'games.json'), 'utf8')) as Pick<CheckInput, 'id' | 'simDecks' | 'floors'>[];
const logOf = (id: string) => readFileSync(join(dir, `${id}.txt`), 'utf8');
const check = (id: string, log = logOf(id)) => checkGame({ ...games.find(x => x.id === id)!, log });
/** The log with one line (1-based) changed, so the simulator disagrees with it there. */
const edited = (id: string, line: number, from: string, to: string) => {
  const lines = logOf(id).split('\n');
  if (!lines[line - 1].includes(from)) throw new Error(`line ${line} is "${lines[line - 1]}"`);
  lines[line - 1] = lines[line - 1].replace(from, to);
  return lines.join('\n');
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

  // The board is compared when the next action starts, so `line` alone would put these in the turn after.
  it.each([
    ['t3aPdQMA0k1k9Alf', 128, 'for 200 damage', 'for 190 damage', 130],
    ['0REKDz4-XTlwYUAX', 65, 'for 250 damage', 'for 240 damage', 70],
    ['jm0YLQFDQL56Ri5l', 49, 'for 60 damage', 'for 50 damage', 51],
  ])("dates a wrong closing attack to the attack, not the next turn's header (%s)", (id, attack, was, now, header) => {
    const log = edited(id, attack, was, now);
    expect(check(id, log).divergence).toMatchObject({ kind: 'board', line: header, from: attack });
    // Through to the held-out list: the turn the attack closes isn't clean, the turns before it are.
    const { rows } = gameRows({ ...record, id: `${id}-edited`, log }, { includeConceded: true });
    const rowEndLines = rows.map(r => r.endLine);
    const before = rowEndLines.filter(l => l < attack).length;
    expect(rowEndLines[before]).toBeGreaterThanOrEqual(attack);
    expect(rowEndLines[before]).toBeLessThan(header);
    expect(cleanTurns({ id, rowEndLines, simulated: true, divergedFrom: check(id, log).divergence!.from })).toBe(before);
  });

  it("keeps a turn that ended on its own line when only the Checkup after it goes wrong", () => {
    const id = '0REKDz4-XTlwYUAX';
    const lines = logOf(id).split('\n');
    expect(lines[72]).toBe('Opponent ended their turn.');
    const d = check(id, edited(id, 75, '1 damage counter was', '2 damage counters were')).divergence!;
    expect(d.kind).toBe('board');
    expect(d.from).toBeGreaterThan(73);
    expect(d.from).toBeLessThanOrEqual(75);
  });

  // Line 156 takes the last Prize cards in the simulator. In these logs it only does 100 damage, or the ending differs.
  it.each([
    ['the log goes on to another turn', ['', "Opponent's Turn", 'Opponent drew a card.', 'You conceded. Opponent wins.'], 158],
    ['the log ends by a concession', ['Opponent conceded. Player wins.'], 157],
    ['the log names another winner', ['Opponent took all of their Prize cards. Opponent wins.'], 157],
  ])('stops when the simulator ends the game but %s', (_, ending, line) => {
    const id = 't3aPdQMA0k1k9Alf';
    const lines = edited(id, 156, 'for 280 damage', 'for 100 damage').split('\n').slice(0, 156);
    const log = [...lines, ...ending].join('\n');
    const d = check(id, log).divergence;
    expect(d).toMatchObject({ kind: 'game over', line, from: 156 });
    const rowEndLines = gameRows({ ...record, id: `${id}-${line}-${ending.length}`, log }, { includeConceded: true }).rows.map(r => r.endLine);
    expect(cleanTurns({ id, rowEndLines, simulated: true, divergedFrom: d!.from })).toBe(rowEndLines.filter(l => l < 156).length);
  });

  it("dates a move the simulator doesn't offer to that move, so the turn before it stays confirmed", () => {
    // The first action of the Opponent's turn after line 130's header, on a card in neither deck.
    const id = 't3aPdQMA0k1k9Alf';
    const lines = logOf(id).split('\n');
    const at = lines.findIndex((l, i) => i > 130 && /^Opponent played /.test(l));
    lines[at] = "Opponent played Acerola's Mischief.";
    const d = check(id, lines.join('\n')).divergence!;
    expect(d.line).toBe(at + 1);
    expect(d.from).toBe(at + 1);
  });

  it('builds a 60-card deck from the log floor, filled from the simulator deck', () => {
    expect(deckFor('zoroark', { "N's Zoroark ex": 3 }, {}).keys).toHaveLength(60);
    expect(keyFor("N's Zoroark ex")).toBeTruthy();
  });
});
