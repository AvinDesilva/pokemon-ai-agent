// The Claude labeling loop (Phase 4): a game exported as a "revised battle log" for Claude to label, and Claude's reply
// read back as labels. The export is blind like human labeling: after each of the user's turns it shows the board, the
// hand and the engine's candidate lines, shuffled and lettered, but nothing the engine thinks of them (no labels, scores,
// gaps, reasons or which line it picked), so Claude's labels stay a fair test of the engine's.
import type { Analysis } from './analyze';
import type { Mon, Side } from './game';
import type { TurnReview } from './policy';
import { lookup, withCardIds } from './cards';
import { HUMAN_LABELS, type HumanLabel, type LabelInput } from '../library';

export const ME = 'Me';
export const OPP = 'Opp';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export const CLAUDE_PROMPT = `You are labeling a Pokémon TCG game for Battle Review, a tool that checks a move engine against human judgment.
Below is the battle log from Pokémon TCG Live. "${ME}" is the player whose turns you label; "${OPP}" is the opponent.
After each of ${ME}'s turns there is a block marked ">>> LABEL TURN n" with the board and ${ME}'s hand at the start of
that turn and some candidate lines from a search. The candidates are in no particular order and one may be what ${ME}
actually played. Read the log lines of the turn to see what was played.

Rate each of ${ME}'s turns:
- Best: no better line existed.
- Good: close to the best line; a small edge was left.
- Inaccuracy: a clearly better line existed.
- Mistake: a much better line existed (it cost a Prize card, a Knock Out or the game).
- Unsure: you can't tell from what is shown.
Judge each turn only on what ${ME} knew at that point (the board, ${ME}'s hand, what the opponent had shown), not on
what happened in later turns.
Be aware that you have an advantage ${ME} didn't: the log goes on past each turn, so you can see what the opponent
drew and played next, which cards came off the Prize cards and how the game ended. Hindsight like that makes a turn
look better or worse than it was. Before you label a turn, set aside everything after its LABEL TURN block. If the
only reason a line looks wrong is something ${ME} couldn't have known then, that is not a mistake: rate the decision,
not how it turned out.
Give a confidence from 1 (low) to 3 (high). If a better line existed, give it in
"better": a candidate letter (for example "B") or your own line in a few words. "note" is optional: one short reason.

Reply with only this JSON, one entry for every LABEL TURN block:
{"battleReview":1,"game":"GAME_ID","labels":[{"turn":1,"label":"Good","confidence":2,"better":"B","note":"..."}]}`;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replaces the two players' names with Me / Opp (longer name first, so one name inside the other is safe). */
function anonymiser(user: string, opp: string): (s: string) => string {
  const pairs = ([[user, ME], [opp, OPP]] as const).filter(([n]) => n).sort((a, b) => b[0].length - a[0].length);
  const re = pairs.length ? new RegExp(pairs.map(([n]) => escape(n)).join('|'), 'g') : null;
  const to = new Map<string, string>(pairs);
  return s => (re ? s.replace(re, m => to.get(m) ?? m) : s);
}

/** Mulberry32 seeded from FNV-1a of the key: the same game and turn always shuffle the same way. */
function rng(key: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(xs: T[], key: string): T[] {
  const out = [...xs]; const r = rng(key);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const counted = (names: string[]) => {
  const c = new Map<string, number>();
  for (const n of names) c.set(n, (c.get(n) ?? 0) + 1);
  return [...c].map(([n, k]) => (k > 1 ? `${k}x ${n}` : n));
};

function mon(m: Mon): string {
  const card = lookup(m.name);
  const bits = [
    card && card.s === 'P' ? `${card.hp} HP` : '',
    m.damage ? `${m.damage} damage` : '',
    m.energy.length ? `Energy: ${counted(m.energy).join(', ')}` : '',
    m.tools.length ? `Tool: ${m.tools.join(', ')}` : '',
    m.status ?? '',
  ].filter(Boolean);
  return bits.length ? `${m.name} (${bits.join('; ')})` : m.name;
}

const side = (s: Side | undefined, who: string) => !s ? `${who}: –` :
  `${who}: Active ${s.active ? mon(s.active) : 'none'}; Bench ${s.bench.length ? s.bench.map(mon).join(', ') : 'empty'}; `
  + `Prizes left ${s.prizesLeft}; hand ${s.handKnown.length + s.handUnknown}; discard ${s.discard.length}`;

/** The candidate lines of a turn, in the shuffled order the export prints them (index 0 is "A"). */
export function candidates(r: TurnReview, gameId: string): string[] {
  // The gust odds a hand-disruption step prints are the engine's own evaluation, so they stay out.
  const lines = r.alternatives.map(alt => alt.plan.map(p => p.text.replace(/\s*\(their gust odds [^)]*\)/g, '')).join('; ')).filter(Boolean);
  return shuffle([...new Set(lines)], `${gameId}#${r.seq}`);
}

/** The game as a revised battle log for Claude: the prompt, then the log with a LABEL TURN block after each of the user's turns. */
export function exportForClaude(a: Analysis, gameId: string): string {
  return withCardIds(a.parsed.cardIds, () => {
    const anon = anonymiser(a.user, a.opponent);
    const after = new Map<number, TurnReview>(a.reviews.map(r => [r.endEvent, r]));
    const out: string[] = [CLAUDE_PROMPT.replace('GAME_ID', gameId), '', `Game: ${gameId}`, `${ME}: ${a.userDeck || 'deck unknown'}`, `${OPP}: ${a.oppDeck || 'deck unknown'}`, '', '--- BATTLE LOG ---'];
    const block = (r: TurnReview) => {
      const i = r.startEvent + 1;
      const snap = a.snaps[i];
      const mine = snap?.sides[a.user];
      const inferred = (a.hidden[i] ?? []).slice(0, mine?.handUnknown ?? 0);
      const unknown = Math.max(0, (mine?.handUnknown ?? 0) - inferred.length);
      const hand = mine ? [...counted([...mine.handKnown, ...inferred]), ...(unknown ? [`${unknown} unknown`] : [])] : [];
      const cands = candidates(r, gameId);
      out.push(
        '',
        `>>> LABEL TURN ${r.turn}`,
        `Board at the start of the turn:`,
        `  ${side(mine, ME)}`,
        `  ${side(snap?.sides[a.opponent], OPP)}`,
        ...(snap?.stadium ? [`  Stadium: ${snap.stadium.name} (${snap.stadium.owner === a.user ? ME : OPP})`] : []),
        `${ME}'s hand at the start: ${hand.length ? hand.join(', ') : 'empty'}`,
        'Candidate lines (in no particular order):',
        ...(cands.length ? cands.map((c, k) => `  ${LETTERS[k] ?? k + 1}. ${anon(c)}`) : ['  none found']),
        '<<<',
        '',
      );
    };
    for (const e of a.parsed.events) {
      out.push(anon(e.raw));
      const r = after.get(e.idx);
      if (r) block(r);
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
  });
}

export interface ImportedLabel { review: TurnReview; input: LabelInput }
export type ClaudeImport = { labels: ImportedLabel[]; skipped: string[] } | { error: string };

/** The first JSON object in the text that parses (Claude may wrap it in a ```json fence or a sentence). */
function findJson(text: string): unknown {
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map(m => m[1]);
  for (const t of [...fenced, text]) {
    for (let s = t.indexOf('{'); s >= 0; s = t.indexOf('{', s + 1)) {
      let depth = 0; let str = false; let esc = false;
      for (let i = s; i < t.length; i++) {
        const c = t[i];
        if (str) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') str = false; continue; }
        if (c === '"') str = true;
        else if (c === '{') depth++;
        else if (c === '}' && --depth === 0) {
          try { return JSON.parse(t.slice(s, i + 1)); } catch { break; }
        }
      }
    }
  }
  return undefined;
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** Reads Claude's reply into labels for this game's turns, skipping (with a reason) entries it can't use. */
export function parseClaudeLabels(text: string, a: Analysis, gameId: string): ClaudeImport {
  const data = findJson(text);
  if (!isObj(data) || !Array.isArray(data.labels)) return { error: "I couldn't find the labels in that reply. Paste Claude's whole answer, including the JSON." };
  if (data.game !== undefined && String(data.game) !== gameId) return { error: `Those labels are for another game (${String(data.game)}). Open that game, or export this one again.` };
  const byTurn = new Map(a.reviews.map(r => [r.turn, r]));
  const labels: ImportedLabel[] = []; const skipped: string[] = []; const seen = new Set<number>();
  for (const x of data.labels) {
    if (!isObj(x)) { skipped.push('an entry that isn\'t a label'); continue; }
    const turn = Number(x.turn);
    const r = byTurn.get(turn);
    if (!r) { skipped.push(`turn ${String(x.turn)} isn't one of your turns`); continue; }
    if (seen.has(turn)) { skipped.push(`turn ${turn} appears twice (kept the first)`); continue; }
    const label = HUMAN_LABELS.find(l => l.toLowerCase() === String(x.label ?? '').trim().toLowerCase()) as HumanLabel | undefined;
    if (!label) { skipped.push(`turn ${turn}: "${String(x.label)}" isn't a label`); continue; }
    const c = x.confidence === undefined ? 2 : Number(x.confidence);
    if (![1, 2, 3].includes(c)) { skipped.push(`turn ${turn}: confidence ${String(x.confidence)} isn't 1, 2 or 3`); continue; }
    seen.add(turn);
    const cands = candidates(r, gameId);
    const better = typeof x.better === 'string' ? x.better.trim() : '';
    const k = /^[A-Z]\.?$/i.test(better) ? LETTERS.indexOf(better[0].toUpperCase()) : -1;
    const line = k >= 0 && cands[k] ? `${LETTERS[k]}: ${cands[k]}` : better;
    const note = typeof x.note === 'string' ? x.note.trim() : '';
    const betterLine = [line, note && `(${note})`].filter(Boolean).join(' ') || undefined;
    labels.push({ review: r, input: { label, confidence: c as 1 | 2 | 3, betterLine } });
  }
  return { labels, skipped };
}
