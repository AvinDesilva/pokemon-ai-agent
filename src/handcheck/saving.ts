// Saving the hand-check's answers: how this device's copy and the server's are put together. Pure, so it is tested
// in node (saving.test.ts).

/** One reviewer's answer on one turn, as the page saves it on the device and on the server. */
export type Ans = { key: string; n: number; kind?: string; blind?: string; agree?: string; note?: string; engine?: string; engineVersion?: number; at?: string; ts?: number };

/** When an answer was last changed: ts, or for answers saved before it was kept, the date text in at. */
export const when = (x: Ans | undefined) => (x ? x.ts ?? (Date.parse(x.at ?? '') || 0) : -1);
/**
 * The device's answers and the server's, turn by turn: the copy changed last wins, so an answer saved on this device
 * while the server couldn't be reached isn't replaced by the server's older copy. Returns the merged answers and the
 * ids whose device copy is newer, which still need writing to the server.
 */
export function mergeAnswers(local: Record<string, Ans>, server: Record<string, Ans>): { merged: Record<string, Ans>; toWrite: string[] } {
  const merged: Record<string, Ans> = { ...server };
  const toWrite: string[] = [];
  for (const [id, a] of Object.entries(local)) {
    if (when(a) <= when(server[id])) continue;
    // A blind rating already on the server is final (the database refuses a change), so it and the engine rating it
    // was given against stay; only the device's newer agreement and note are taken.
    const sb = server[id]?.blind;
    merged[id] = sb ? { ...a, blind: sb, engine: server[id].engine, engineVersion: server[id].engineVersion } : a;
    if (merged[id].blind) toWrite.push(id);
  }
  return { merged, toWrite };
}


/** A turn's id in the answers: its game and turn. */
export const docId = (t: { game: string; seq: number }) => `${t.game}_${t.seq}`;
/** The levels a player can give for themselves, so their answers can be weighed. The database checks the same list. */
export const LEVELS = ['', 'Casual', 'Ladder (Great Ball or below)', 'Ladder (Ultra Ball or Master Ball)', 'League Cups / Challenges', 'Regionals or above'];

/** Text cut to at most `max` bytes in UTF-8 (how the database measures a note), never mid-character. */
export function cutBytes(text: string, max: number): string {
  const enc = new TextEncoder();
  if (enc.encode(text).length <= max) return text;
  let out = '', n = 0;
  for (const ch of text) { const b = enc.encode(ch).length; if (n + b > max) break; out += ch; n += b; }
  return out;
}
