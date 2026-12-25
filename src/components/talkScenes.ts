// What Rotom and the reader can say to each other about a turn (Talk.tsx draws it): the scenes of the talk and the
// replies each one offers. Kept apart from the component so tests can walk the talk without rendering it.
import type { Label, Highlight } from '../engine/policy';
import type { HumanLabel } from '../library';

/** A line on the turn's page: the reader's own (yours) or one the engine scored. */
export interface Row { key: string; name: string; rest: string; accuracy: number | null; label: Label; plan?: { text: string }[]; hl?: Highlight; yours?: boolean; solver?: number }

/** Where the talk is: Rotom's verdict, the list of lines, one line on the board, why, or the steps of rating the turn. */
export type Scene =
  | { k: 'root' } | { k: 'lines' } | { k: 'line'; key: string } | { k: 'why' }
  | { k: 'rate' } | { k: 'sure'; label: HumanLabel }
  /** A final answer (calibration), asked once more before it's saved. */
  | { k: 'lock'; label: HumanLabel; confidence: 1 | 2 | 3 };

/** What the replies depend on. */
export interface TalkCtx {
  rows: Row[]; hasLabel: boolean; labelMode: boolean; final: boolean; atTurnEnd: boolean; canSkip: boolean; editing: boolean;
  /** The reader can skip rating this turn and hear what Rotom found (their own games; never a gold game). */
  canPeek?: boolean;
  /** The turn has no label and Rotom has already said what it found: the reader can still rate it, as feedback. */
  canFeedback?: boolean;
  /** Every turn is rated or skipped, so the game's results are ready on the last page (their own games). */
  canFinish?: boolean;
}

/** One reply: what it says, its key on the keyboard, and a tag at its right end (a line's score, a label). */
export interface Reply { id: string; text: string; key?: string; tag?: { label?: Label | HumanLabel; accuracy?: number | null; text?: string } }

export const RATE: { label: HumanLabel; text: string; key: string }[] = [
  { label: 'Best', text: 'I played it perfectly.', key: '1' },
  { label: 'Good', text: 'Pretty good, but not perfect.', key: '2' },
  { label: 'Inaccuracy', text: 'I slipped up a little.', key: '3' },
  { label: 'Mistake', text: 'That was a mistake.', key: '4' },
  { label: 'Unsure', text: "Honestly, I'm not sure.", key: 'U' },
];
export const SURE: { c: 1 | 2 | 3; text: string }[] = [{ c: 3, text: 'Very sure.' }, { c: 2, text: 'Fairly sure.' }, { c: 1, text: 'Just a hunch.' }];
const BACK = "Let's talk about something else.";

/** The replies Rotom offers in a scene, in order. Numbered from 1 for the keyboard where they have no key of their own. */
export function talkReplies(s: Scene, c: TalkCtx): Reply[] {
  const alts = c.rows.filter(r => !r.yours);
  const yours = c.rows.find(r => r.yours);
  const tag = (r: Row) => ({ label: r.label, accuracy: r.accuracy });
  const out: Reply[] = [];
  switch (s.k) {
    case 'rate':
      out.push(...RATE.map(r => ({ id: `l:${r.label}`, text: r.text, key: r.key, tag: { label: r.label } })));
      if (c.canPeek && !c.editing && !c.canFeedback) out.push({ id: 'peek', text: 'Just tell me what you found.' });
      if (!c.atTurnEnd) out.push({ id: 'end', text: 'Take me to the end of the turn first.' });
      if (c.editing) out.push({ id: 'cancel', text: 'Never mind, keep my label.' });
      else if (c.canFeedback) out.push({ id: 'cancel', text: 'Never mind.' });
      else if (c.canSkip) out.push({ id: 'skip', text: "Let's skip this one for now." });
      return out;
    case 'sure':
      return [...SURE.map(x => ({ id: `c:${x.c}`, text: x.text })), { id: 'rate', text: 'Wait, let me pick again.' }];
    case 'lock':
      return [{ id: 'lock', text: 'Yes, lock it in.' }, { id: 'rate', text: 'Wait, let me pick again.' }];
    case 'lines':
      out.push(...c.rows.map(r => ({ id: `line:${r.key}`, text: r.yours ? 'What I did.' : `${r.name}.`, tag: tag(r) })));
      out.push({ id: 'root', text: 'Never mind.' });
      break;
    case 'line': {
      const r = c.rows.find(x => x.key === s.key);
      if (r?.plan) out.push({ id: 'replay', text: 'Play it again.' });
      if (c.rows.length > 1) out.push({ id: 'lines', text: 'Show me another line.' });
      if (r && !r.yours) out.push({ id: 'why', text: 'Why is it better?' });
      out.push({ id: 'root', text: BACK });
      break;
    }
    case 'why':
      if (alts[0]) out.push({ id: `line:${alts[0].key}`, text: 'Show me your line, then.', tag: tag(alts[0]) });
      out.push({ id: 'root', text: BACK });
      break;
    case 'root':
      // Asked as the engine would answer: a better line, or just another way when yours was as good.
      if (alts[0]) {
        const better = (alts[0].accuracy ?? -1) > (yours?.accuracy ?? -1);
        out.push({ id: `line:${alts[0].key}`, text: better ? 'What would you have played?' : 'Was there another way to play it?', tag: tag(alts[0]) });
      }
      if (yours) out.push({ id: `line:${yours.key}`, text: 'Show me what I did again.', tag: tag(yours) });
      if (alts.length > 1) out.push({ id: 'lines', text: 'What else could I have done?', tag: { text: `${alts.length} lines` } });
      out.push({ id: 'why', text: 'Why that rating?' });
      // A turn Rotom spoke about first can still be rated. The label is saved as feedback, not as a blind one.
      if (c.canFeedback) out.push({ id: 'rate', text: "Here's how I'd rate it." });
      if ((c.labelMode || c.canPeek) && c.hasLabel && !c.final) out.push({ id: 'relabel', text: "I'd like to change my label." });
      if (c.labelMode && c.canSkip) out.push({ id: 'next', text: 'On to the next turn to label.' });
      if (c.canFinish) out.push({ id: 'results', text: 'How did I do this game?' });
      break;
  }
  return out;
}

