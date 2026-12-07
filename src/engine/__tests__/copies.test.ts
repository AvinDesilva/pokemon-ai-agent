// Two Pokémon of the same name in play (an Active Teal Mask Ogerpon ex and a Benched one): each step names which copy,
// each copy's "once during your turn" Ability is used once, and the mat playback puts each step on that copy.
import { it, expect, describe } from 'vitest';
import { __test } from '../policy';
import { copyName, findCopy } from '../copies';
import { playLine } from '../../components/lineSteps';
import type { Knowledge } from '../knowledge';
import type { Mon, Side, Snapshot } from '../game';

const k: Knowledge = { mons: {} };
let uid = 1;
const G = 'Basic Grass Energy';
const D = 'Basic Darkness Energy';
const OG = 'Teal Mask Ogerpon ex';
const mon = (name: string, energy: string[] = [], damage = 0): Mon => ({ uid: uid++, name, line: [name], energy, tools: [], damage, enteredTurn: 0 });
const side = (name: string, active: Mon | null, bench: Mon[] = [], extra: Partial<Side> = {}): Side => ({
  name, active, bench, prizesLeft: 6, handKnown: [], handUnknown: 0, deck: 40, discard: [], seen: {}, prizeCardsSeen: [],
  supporterPlayed: false, energyAttached: true, ...extra,
});
const snap = (me: Side, opp: Side): Snapshot => ({ eventIdx: 0, turn: 3, seq: 5, sides: { me, opp } });
const gen = (start: Snapshot, res: string[] = []) => __test.generate({
  start, user: 'me', opp: 'opp', res, k, seq: 5, ownTurn: 3, canAttack: true, canSupporter: true, stadium: undefined,
  supporterGust: true, fetched: null, defaultEnergy: G, supporterFree: true,
});

describe('naming one copy of several', () => {
  const a = mon(OG); const b1 = mon(OG); const b2 = mon(OG); const other = mon('Genesect');
  const s = { active: a, bench: [other, b1, b2] };

  it('says Active or Benched (and which Benched) only when another copy is in play', () => {
    expect(copyName(s, a)).toBe(`Active ${OG}`);
    expect(copyName(s, b1)).toBe(`Benched ${OG}`); // the first of two Benched copies
    expect(copyName({ active: a, bench: [b1] }, b1)).toBe(`Benched ${OG}`);
    expect(copyName(s, b2)).toBe(`2nd Benched ${OG}`);
    expect(copyName(s, other)).toBe('Genesect');
  });

  it('finds the copy a name means, and plain names as before', () => {
    expect(findCopy(s, `Active ${OG}`)).toBe(a);
    expect(findCopy(s, `Benched ${OG}`)).toBe(b1);
    expect(findCopy(s, `2nd Benched ${OG}`)).toBe(b2);
    expect(findCopy(s, OG)).toBe(a);
    expect(findCopy(s, 'Genesect')).toBe(other);
    expect(findCopy({ active: mon('Pikachu'), bench: [b1] }, `Active ${OG}`)).toBe(b1); // stale label: falls back to the name
  });
});

describe('Teal Dance from two Teal Mask Ogerpon ex', () => {
  it('uses each copy once, on itself, and the steps say which copy', () => {
    const active = mon(OG, [G, G]);
    const bench = mon(OG);
    const start = snap(side('me', active, [bench]), side('opp', mon('Mega Darkrai ex', [D, D, D])));
    const cands = gen(start, [G, G]);
    for (const c of cands) {
      const dances = c.plan.filter(p => /: Teal Dance /.test(p.text)).map(p => p.text);
      expect(dances.length).toBeLessThanOrEqual(2);
      expect(new Set(dances).size).toBe(dances.length); // never the same copy twice
      for (const d of dances) expect(d).toMatch(new RegExp(`^(Active|Benched) ${OG}: Teal Dance \\(${G} to \\1 ${OG}\\)$`));
    }
    const both = cands.find(c => c.plan.filter(p => /: Teal Dance /.test(p.text)).length === 2)!;
    expect(both).toBeTruthy();
    const me = both.board.me;
    // Each copy took one Grass from its own Teal Dance (no attachment in this line's start: energyAttached is true).
    expect(me.active!.energy.filter(e => e === G).length).toBe(3);
    expect(me.bench[0].energy).toEqual([G]);
  });

  it('plays each Teal Dance onto its own copy on the mat', () => {
    const active = mon(OG, [G, G]);
    const start = snap(side('me', active, [mon('Meganium')]), side('opp', mon('Mega Darkrai ex')));
    const steps = playLine(start, [
      { text: `Bench ${OG}` },
      { text: `Attach ${G} to Meganium` },
      { text: `Active ${OG}: Teal Dance (${G} to Active ${OG})` },
      { text: `Benched ${OG}: Teal Dance (${G} to Benched ${OG})` },
      { text: `${OG} uses Myriad Leaf Shower for 150 on Mega Darkrai ex` },
    ], 'me', 'opp', {});
    const end = steps.at(-1)!.board.sides.me;
    expect(end.active!.energy).toEqual([G, G, G]);
    expect(end.bench[1].name).toBe(OG);
    expect(end.bench[1].energy).toEqual([G]);
    expect(steps[3].fx?.to).toBe(end.bench[1].uid);
  });

  it('keeps "2nd Benched" on the same copy after a retreat, as the engine orders the Bench', () => {
    const b1 = mon(OG); const b2 = mon(OG);
    const start = snap(side('me', mon('Genesect'), [b1, b2]), side('opp', mon('Mega Darkrai ex')));
    const steps = playLine(start, [
      { text: `Retreat Genesect for Benched ${OG}` },
      { text: `Benched ${OG}: Teal Dance (${G} to Benched ${OG})` },
    ], 'me', 'opp', {});
    const end = steps.at(-1)!.board.sides.me;
    expect(end.active!.uid).toBe(b1.uid);
    expect(end.bench.map(m => m.name)).toEqual([OG, 'Genesect']); // the old Active goes to the end, as in the engine
    expect(end.bench[0].uid).toBe(b2.uid);
    expect(end.bench[0].energy).toEqual([G]);
  });

  it('reads "Retreat Active X" (paying its Retreat Cost) and takes each Teal Dance Energy from the hand', () => {
    const a = mon(OG, [G, G]); const b = mon(OG);
    const me = side('me', a, [b], { handKnown: [G, G] });
    const steps = playLine(snap(me, side('opp', mon('Mega Darkrai ex'))), [
      { text: `Active ${OG}: Teal Dance (${G} to Active ${OG})` },
      { text: `Benched ${OG}: Teal Dance (${G} to Benched ${OG})` },
      { text: `Retreat Active ${OG} for Benched ${OG}` },
    ], 'me', 'opp', {});
    const after = steps[1].board.sides.me;
    expect(after.active!.energy).toEqual([G, G, G]);
    expect(after.bench[0].energy).toEqual([G]);
    expect(after.handKnown).toEqual([]);
    const end = steps[2].board.sides.me;
    expect(end.active!.uid).toBe(b.uid);
    expect(end.bench[0].energy.length).toBeLessThan(3); // the Retreat Cost went to the discard pile
  });
});
