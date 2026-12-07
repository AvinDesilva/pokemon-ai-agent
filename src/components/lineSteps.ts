// Turns a suggested line's steps (plain text from the engine, e.g. "Attach Fire Energy to Charmander") into what each step
// does on the board, so the turn page can play the line back one step at a time: the step's text is highlighted and the
// mat shows the board after that step with a marker for it (an Energy flying to the Pokémon, an arrow for an attack...).
// The engine keeps steps as text only, and saved reviews hold them that way, so the text is read here rather than
// changing what the engine stores. A step this can't read still plays: its text is highlighted with no marker.
import type { Snapshot, Side, Mon } from '../engine/game';
import type { Highlight, PlanStep } from '../engine/policy';
import { lookup } from '../engine/cards';

export type StepKind = 'attach' | 'tool' | 'move' | 'evolve' | 'bench' | 'switch' | 'gust' | 'attack' | 'heal' | 'ability' | 'card' | 'pass';

/** One step on the board: what kind it is, and the Pokémon it moves from and lands on (by uid on the board after it). */
export interface StepFx {
  kind: StepKind;
  /** Where it starts: the attacker, the Pokémon Energy moves off, the Pokémon using an Ability. */
  from?: number;
  /** Where it lands: the Pokémon attached to, attacked, evolved, benched, brought up or healed. */
  to?: number;
  /** For an Energy or a Tool: the card, which sets the marker's colour. */
  card?: string;
  /** A short word for the marker on the Pokémon ("Attach", "Attack"...). */
  label: string;
  /** An attack's damage, when the step says. */
  damage?: number;
  /** The attack Knocks Out its target. */
  ko?: boolean;
}

export interface PlayStep { text: string; board: Snapshot; fx: StepFx | null }

const isEnergyCard = (c: string) => lookup(c)?.s === 'E' || /energy$/i.test(c);

let fresh = -1;
const newMon = (name: string, seq: number): Mon => ({ uid: fresh--, name, line: [name], energy: [], tools: [], damage: 0, enteredTurn: seq });

const mons = (s: Side) => [...(s.active ? [s.active] : []), ...s.bench];
const find = (s: Side, name: string) => mons(s).find(m => m.name === name);
/** Takes a card out of the hand, if the hand shows it, so the hand under the board follows the line. */
const fromHand = (s: Side, card: string) => {
  const i = s.handKnown.indexOf(card);
  if (i >= 0) { s.handKnown.splice(i, 1); const p = s.handPublic?.indexOf(card) ?? -1; if (p >= 0) s.handPublic!.splice(p, 1); }
  else if (s.handUnknown > 0) s.handUnknown--;
};
/** Brings a Benched Pokémon up to the Active Spot; the old Active goes to the Bench in its place. */
const bringUp = (s: Side, name: string): Mon | undefined => {
  const i = s.bench.findIndex(m => m.name === name);
  if (i < 0) return s.active?.name === name ? s.active : undefined;
  const up = s.bench[i];
  if (s.active) s.bench[i] = s.active; else s.bench.splice(i, 1);
  s.active = up;
  return up;
};

/**
 * Applies one step to a copy of the board and says what it did. me/op: the two sides' names; hl: the line's marks, which
 * name an attack's target when the text doesn't.
 */
export function applyStep(board: Snapshot, text: string, me: string, op: string, hl: Highlight | undefined): { board: Snapshot; fx: StepFx | null } {
  const b: Snapshot = structuredClone(board);
  const my = b.sides[me];
  const their = b.sides[op];
  if (!my || !their) return { board: b, fx: null };
  const t = text.trim();
  let m: RegExpMatchArray | null;

  if (/^pass$/i.test(t) || /^your line$/i.test(t)) return { board: b, fx: { kind: 'pass', label: 'Pass' } };

  // "Attach Fire Energy to Charmander", "Attach X (from the Prize card just taken) to Y", "Attach Bravery Charm to Y".
  if ((m = t.match(/^Attach (.+?)(?: \(from the Prize card just taken\))? to (.+)$/))) {
    const [, card, to] = m;
    const mon = find(my, to);
    if (!mon) return { board: b, fx: null };
    const energy = isEnergyCard(card);
    if (energy) mon.energy.push(card); else mon.tools.push(card);
    if (!/Prize card/.test(t)) fromHand(my, card);
    return { board: b, fx: { kind: energy ? 'attach' : 'tool', to: mon.uid, card, label: energy ? 'Energy' : 'Tool' } };
  }

  // "Evolve Charmander into Charmeleon", "Rare Candy Charmander into Charizard ex".
  if ((m = t.match(/^(?:Evolve|Rare Candy) (.+) into (.+)$/))) {
    const [, from, into] = m;
    const mon = find(my, from);
    if (!mon) return { board: b, fx: null };
    mon.name = into; mon.line = [...mon.line, into]; mon.enteredTurn = b.seq;
    fromHand(my, into);
    if (t.startsWith('Rare Candy')) fromHand(my, 'Rare Candy');
    return { board: b, fx: { kind: 'evolve', to: mon.uid, label: 'Evolve' } };
  }

  // "Bench Pidgey".
  if ((m = t.match(/^Bench (.+)$/))) {
    if (my.bench.length >= 8) return { board: b, fx: null };
    const mon = newMon(m[1], b.seq);
    my.bench.push(mon);
    fromHand(my, m[1]);
    return { board: b, fx: { kind: 'bench', to: mon.uid, label: 'Bench' } };
  }

  // "Retreat Pidgey for Charizard ex (no Retreat Cost)".
  if ((m = t.match(/^Retreat (.+?) for (.+?)(?: \(.*\))?$/))) {
    const up = bringUp(my, m[2]);
    return { board: b, fx: up ? { kind: 'switch', to: up.uid, label: 'Switch' } : null };
  }

  // An attack: "Charizard ex uses Burning Darkness for 180 on Pidgeot ex, Knocking it Out", and Festival Lead's second.
  const atk = t.match(/^(.+?) uses (.+)$/);
  const again = t.match(/^Festival Lead: attacks again with (.+)$/);
  if ((atk && find(my, atk[1])) || again) {
    const attacker = atk ? find(my, atk[1])! : (hl?.attacker ? find(my, hl.attacker) : my.active ?? undefined);
    const rest = atk ? atk[2] : again![1];
    const named = rest.match(/ on (.+?)(?: \(on the Bench\))?(?:,|$)/)?.[1] ?? rest.match(/Knocks Out (.+?) \(/)?.[1];
    const target = (named && find(their, named)) || (hl?.target && find(their, hl.target)) || their.active || undefined;
    const dmg = Number(rest.match(/ for ~?(\d+) on /)?.[1] ?? 0) || 10 * Number(rest.match(/: (\d+) damage counters/)?.[1] ?? 0);
    const ko = /Knocks Out|Knocking it Out/.test(rest);
    if (target && dmg) target.damage += dmg;
    return { board: b, fx: { kind: 'attack', from: attacker?.uid, to: target?.uid, label: ko ? 'KO' : 'Attack', damage: dmg || undefined, ko } };
  }

  // A gust: "Boss's Orders on Pidgeot ex" brings one of their Benched Pokémon up.
  if ((m = t.match(/^(.+?) on (.+)$/)) && (hl?.gust === m[2] || their.bench.some(x => x.name === m![2]))) {
    fromHand(my, m[1]);
    const up = bringUp(their, m[2]);
    return { board: b, fx: up ? { kind: 'gust', to: up.uid, label: 'Gust' } : null };
  }

  // Moving Energy between your Pokémon: "Energy Switch: move Fire Energy from A to B", "...to the other A".
  if ((m = t.match(/^(.+?): move (?:(\d+) )?(.+?) from (.+?) to (?:the other )?(.+)$/))) {
    const [, by, nStr, energy, fromName, toName] = m;
    const src = find(my, fromName);
    const dst = fromName === toName ? mons(my).find(x => x.name === toName && x !== src) : find(my, toName);
    if (!src || !dst) return { board: b, fx: null };
    for (let i = 0, n = Number(nStr ?? 1); i < n; i++) {
      const j = src.energy.findIndex(e => e === energy || e.includes(energy.replace(/ Energy$/, '')));
      dst.energy.push(j >= 0 ? src.energy.splice(j, 1)[0] : energy);
    }
    if (!find(my, by)) fromHand(my, by);
    return { board: b, fx: { kind: 'move', from: src.uid, to: dst.uid, card: energy, label: 'Move' } };
  }

  // Switching your own Active: "Switch: bring up X", "A: Ability brings up X", "...; X moves up".
  if ((m = t.match(/(?:: bring up | brings up )(.+?)(?: \(.*\))?$/) ?? t.match(/; (.+) moves up$/))) {
    const by = t.split(':')[0];
    const up = bringUp(my, m[1]);
    if (!find(my, by)) fromHand(my, by);
    return { board: b, fx: up ? { kind: 'switch', to: up.uid, label: 'Switch' } : null };
  }

  // Healing: "Potion: heal 30 from X", "A: Ability (heal 30 from X)", "Wally: heal all damage from X; ...".
  if ((m = t.match(/heal (\d+|all damage) from ([^;)]+)/))) {
    const mon = find(my, m[2].trim());
    if (!mon) return { board: b, fx: null };
    mon.damage = m[1] === 'all damage' ? 0 : Math.max(0, mon.damage - Number(m[1]));
    const by = t.split(':')[0];
    if (!find(my, by)) fromHand(my, by);
    return { board: b, fx: { kind: 'heal', to: mon.uid, label: 'Heal' } };
  }

  // An Ability or a card that names its user: "A: Ability (2 Fire Energy to B)", "Crispin: ...", "Ultra Ball: search...".
  if ((m = t.match(/^(.+?)(?: ×\d+)?: (.+)$/))) {
    const [, by, what] = m;
    const user = find(my, by);
    // Energy an Ability or a card puts on a Pokémon: "(Fire Energy to B)", "(2 Fire Energy to B)", "1 Fire Energy to each Benched Pokémon".
    const en = what.match(/\((?:(\d+) )?([^()]*?Energy) to ([^,)]+)/);
    const dst = en ? find(my, en[3].trim()) : undefined;
    if (en && dst) {
      for (let i = 0, n = Number(en[1] ?? 1); i < n; i++) dst.energy.push(en[2]);
      if (!user) fromHand(my, by);
      return { board: b, fx: { kind: 'attach', from: user?.uid, to: dst.uid, card: en[2], label: user ? 'Ability' : 'Energy' } };
    }
    if (user) return { board: b, fx: { kind: 'ability', to: user.uid, label: 'Ability' } };
    fromHand(my, by);
    return { board: b, fx: { kind: 'card', card: by, label: by } };
  }

  return { board: b, fx: null };
}

/** The line played out from the board at the start of the turn: the board after each step, with that step's marker. */
export function playLine(start: Snapshot, plan: PlanStep[], me: string, op: string, hl?: Highlight): PlayStep[] {
  const out: PlayStep[] = [];
  let board = start;
  for (const p of plan) {
    let r: { board: Snapshot; fx: StepFx | null };
    try { r = applyStep(board, p.text, me, op, hl); } catch { r = { board, fx: null }; }
    out.push({ text: p.text, board: r.board, fx: r.fx });
    board = r.board;
  }
  return out;
}
