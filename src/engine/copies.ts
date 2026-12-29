// Which copy a line's step means, when a side has two or more Pokémon of the same name in play (an Active Teal Mask
// Ogerpon ex and a Benched one). The engine writes the copy into the step text ("Active X", "Benched X", "2nd Benched X")
// and the mat playback (components/lineSteps.ts) reads it back with findCopy, so each step lands on the right Pokémon.
interface Named { uid: number; name: string }
interface Board { active: Named | null; bench: Named[] }

const ORD = ['', '', '2nd ', '3rd ', '4th ', '5th ', '6th ', '7th ', '8th '];

/** m's name in a step: plain when it is the only one of its name in play, else "Active X", "Benched X" or "2nd Benched X". */
export function copyName(s: Board, m: Named): string {
  const same = [...(s.active ? [s.active] : []), ...s.bench].filter(x => x.name === m.name);
  if (same.length < 2) return m.name;
  if (s.active?.uid === m.uid) return `Active ${m.name}`;
  const benched = s.bench.filter(x => x.name === m.name);
  const i = benched.findIndex(x => x.uid === m.uid);
  return benched.length < 2 ? `Benched ${m.name}` : `${ORD[i + 1] ?? `${i + 1}th `}Benched ${m.name}`;
}

/** The Pokémon a step's name means: copyName's labels, or a plain name (the Active first, then the Bench in order). */
export function findCopy<T extends { name: string }>(s: { active: T | null; bench: T[] }, label: string): T | undefined {
  const m = label.match(/^(?:(\d+)(?:st|nd|rd|th) )?(Active|Benched) (.+)$/);
  const name = m ? m[3] : label;
  if (m) {
    const [, nth, where] = m;
    if (where === 'Active') { if (s.active?.name === name) return s.active; }
    else {
      const hit = s.bench.filter(x => x.name === name)[nth ? +nth - 1 : 0];
      if (hit) return hit;
    }
  }
  return [...(s.active ? [s.active] : []), ...s.bench].find(x => x.name === name);
}

/**
 * A step's text with copyName's labels taken off, for telling lines apart: two lines that differ only in which of two
 * same-named copies did something stay one line (the best-scoring), as they were before steps named the copy, so
 * near-copies don't crowd other lines out of the look-ahead's shortlist.
 */
export const plainStep = (text: string) => text.replace(/\b(?:\d+(?:st|nd|rd|th) )?(?:Active|Benched) (?!Pok[eé]mon)/g, '');
