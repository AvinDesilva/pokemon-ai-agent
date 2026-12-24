// The hand-check's full log for a turn, told to the player it belongs to: their name becomes "you".

/**
 * A log line with the player named `user` as "you" and the other player as "Opponent". The log says "their" for the
 * cards of whoever the line starts with, so on the player's own lines it becomes "your"; a line that also names the
 * opponent keeps it, since it could mean theirs.
 */
export function toPlayer(line: string, user: string, opponent: string): string {
  const mine = line.replace(/^\s*[-•]?\s*/, '').startsWith(`${user} `) && !line.includes(opponent);
  const text = line.replaceAll(`${user}'s`, 'your').replaceAll(user, 'you').replaceAll(opponent, 'Opponent');
  return (mine ? text.replace(/\btheir\b/g, 'your') : text)
    .replace(/(^\s*(?:[-•]\s*)?|[.!?]\s+)y(ou)/g, '$1Y$2') // "you" and "your" that open a sentence
    .replace(/\b([Yy]ou) wins\b/g, '$1 win');
}
