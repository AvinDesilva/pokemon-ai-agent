import { describe, expect, it } from 'vitest';
import { toPlayer } from '../logText';

const read = (line: string) => toPlayer(line, 'Player', 'Opponent');

describe('toPlayer', () => {
  it('says "your" for the player\'s own cards', () => {
    expect(read('Player shuffled their deck.')).toBe('You shuffled your deck.');
    expect(read("Player moved Player's Genesect ex to their hand.")).toBe('You moved your Genesect ex to your hand.');
    expect(read('Player took all of their Prize cards. Player wins.')).toBe('You took all of your Prize cards. You win.');
    expect(read('- Player shuffled 12 cards into their deck.')).toBe('- You shuffled 12 cards into your deck.');
  });
  it("leaves the opponent's lines saying \"their\"", () => {
    expect(read('Opponent shuffled their deck.')).toBe('Opponent shuffled their deck.');
    expect(read("Player put Opponent's Dunsparce into their hand.")).toBe("You put Opponent's Dunsparce into their hand.");
  });
  it('capitalises "your" only where it opens a sentence', () => {
    expect(read("Player's Doublade was Knocked Out!")).toBe('Your Doublade was Knocked Out!');
    expect(read("Opponent's Metang used Beam on Player's Honedge.")).toBe("Opponent's Metang used Beam on your Honedge.");
  });
  it('works with the names a saved game uses', () => {
    expect(toPlayer('PlayerMe shuffled their deck.', 'PlayerMe', 'PlayerOpp')).toBe('You shuffled your deck.');
    expect(toPlayer('PlayerOpp ended their turn.', 'PlayerMe', 'PlayerOpp')).toBe('Opponent ended their turn.');
  });
});
