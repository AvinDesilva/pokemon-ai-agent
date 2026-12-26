// Turns a suggested line's steps (plain text from the engine, e.g. "Attach Fire Energy to Charmander") into what each step
// does on the board, so the turn page can play the line back one step at a time: the step's text is highlighted and the
// mat shows the board after that step with a marker for it (an Energy flying to the Pokémon, an arrow for an attack...).
// The engine keeps steps as text only, and saved reviews hold them that way, so the text is read here rather than
// changing what the engine stores. A step this can't read still plays: its text is highlighted with no marker.
import { clearConditions, type Snapshot, type Side, type Mon } from '../engine/game';
import type { Highlight, PlanStep } from '../engine/policy';
import type { LogEvent } from '../engine/parser';
import { lookup, pokemon, trainer } from '../engine/cards';
import { retreatFor, type Knowledge } from '../engine/knowledge';
import { findCopy, plainStep } from '../engine/copies';
import { splitFound } from '../engine/drawOrder';
import { stepText, type PlayedStep } from '../engine/summary';

/** How long each step of a line stays on the board while it plays, and the pause before the first. */
export const STEP_MS = 1800;
export const LEAD_MS = 700;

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

export interface PlayStep {
  text: string; board: Snapshot; fx: StepFx | null;
  /** For the player's own line: the index of the log's snapshot shown, so the hand under the board can show the cards
   * the log only names later. */
  at?: number;
}

const isEnergyCard = (c: string) => lookup(c)?.s === 'E' || /energy$/i.test(c);

let fresh = -1;
const newMon = (name: string, seq: number): Mon => ({ uid: fresh--, name, line: [name], energy: [], tools: [], damage: 0, enteredTurn: seq });

const mons = (s: Side) => [...(s.active ? [s.active] : []), ...s.bench];
/** A Pokémon a step names: plainly, or as the engine names one copy of several ("Active X", "2nd Benched X"). */
const find = (s: Side, name: string) => findCopy(s, name);
/** Takes a card out of the hand, if the hand shows it, so the hand under the board follows the line. */
const fromHand = (s: Side, card: string) => {
  const i = s.handKnown.indexOf(card);
  if (i >= 0) { s.handKnown.splice(i, 1); const p = s.handPublic?.indexOf(card) ?? -1; if (p >= 0) s.handPublic!.splice(p, 1); }
  else if (s.handUnknown > 0) s.handUnknown--;
};
/**
 * Plays a Trainer from the hand: an Item or a Supporter goes to the discard pile, a Stadium into play. A Pokémon Tool is
 * put on its Pokémon by the step itself.
 */
const playCard = (b: Snapshot, s: Side, card: string) => {
  // Only a card: a step can name something else here ("Pidgeot ex's Ability", a Pokémon it couldn't find).
  const k = trainer(card)?.k;
  if (!k) return;
  fromHand(s, card);
  if (k === 'Stadium') b.stadium = { name: card, owner: s.name };
  else if (k !== 'Pokémon Tool') s.discard.push(card);
};
/** Cards drawn or searched out: they leave the deck for the hand (named when the step names them). */
const toHand = (s: Side, cards: string[], unnamed = 0) => {
  s.handKnown.push(...cards);
  s.handUnknown += unnamed;
  s.deck = Math.max(0, s.deck - cards.length - unnamed);
};
/** Where an Ability or a card takes the Energy it attaches from, by its text. */
const energySource = (text = ''): 'hand' | 'discard' | 'deck' =>
  // "When you play this Pokémon from your hand to evolve it, ... search your deck" (Infernal Reign) is from the deck.
  /attach[^.]*from your hand/i.test(text) ? 'hand' : /search your deck/i.test(text) ? 'deck' : /discard pile/i.test(text) ? 'discard' : 'deck';
/** How many cards an Ability or a card draws, by its text ("draw a card", "draw 2 cards"). */
const draws = (text = '') => { const d = text.match(/draw (a|\d+) cards?/i); return d ? (d[1] === 'a' ? 1 : Number(d[1])) : 0; };
/** Takes one attached Energy card from wherever the step's source says. */
const takeEnergy = (s: Side, card: string, from: 'hand' | 'discard' | 'deck') => {
  if (from === 'hand') fromHand(s, card);
  else if (from === 'discard') { const i = s.discard.indexOf(card); if (i >= 0) s.discard.splice(i, 1); }
  else s.deck = Math.max(0, s.deck - 1);
};

/**
 * Brings a Benched Pokémon up to the Active Spot; the old Active goes to the end of the Bench, as in the engine's lines, so
 * a later step's "2nd Benched X" means the same copy here as it did there.
 */
const bringUp = (s: Side, name: string): Mon | undefined => {
  const mon = find(s, name);
  const i = mon ? s.bench.indexOf(mon) : -1;
  if (i < 0) return mon;
  const [up] = s.bench.splice(i, 1);
  if (s.active) s.bench.push(s.active);
  s.active = up;
  return up;
};

/**
 * Applies one step to a copy of the board and says what it did. me/op: the two sides' names; hl: the line's marks, which
 * name an attack's target when the text doesn't.
 */
export function applyStep(board: Snapshot, text: string, me: string, op: string, hl: Highlight | undefined,
  /** The once-per-turn Abilities used so far in the line, by uid and name, so the next use is another copy's. */
  used: Set<string> = new Set(),
  /** The game's card knowledge, for a Retreat Cost as the engine counts it (Tools that lower it). */
  k?: Knowledge,
  /** The cards the step says it discards (PlanStep.discards): for a retreat, the Energy the engine paid with. */
  discards?: string[]): { board: Snapshot; fx: StepFx | null } {
  // A step that drew or searched names what it found ("...; you get A, B", drawOrder.ts): the step itself, then those
  // cards into the hand (after the hand went into the deck for Judge or Iono, or to the discard pile for Professor's
  // Research).
  const found = splitFound(text.trim());
  if (found.found.length && board.sides[me]) {
    const u0 = board.sides[me].handUnknown;
    const r = applyStep(board, found.text, me, op, hl, used, k, discards);
    const b = r.board;
    const my = b.sides[me];
    let fx = r.fx;
    // A Trainer named alone ("Judge; you get ...") is played here; its marker is the card.
    if (!found.text.includes(':') && trainer(found.text)) {
      playCard(b, my, found.text);
      fx = { kind: 'card', card: found.text, label: found.text };
    }
    // The step's own unnamed draws (Teal Dance's "draw a card") are these cards.
    const unnamed = Math.max(0, my.handUnknown - u0);
    my.handUnknown -= unnamed; my.deck += unnamed;
    if (found.wipes === 'deck') my.deck += my.handKnown.length + my.handUnknown;
    if (found.wipes === 'discard') my.discard.push(...my.handKnown, ...Array<string>(my.handUnknown).fill('Unknown card'));
    if (found.wipes) { my.handKnown = []; my.handPublic = []; my.handUnknown = 0; }
    for (const c of found.lost) { fromHand(my, c); my.discard.push(c); }
    toHand(my, found.found);
    return { board: b, fx };
  }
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
    clearConditions(mon); mon.lock = undefined; mon.shield = undefined;
    fromHand(my, into);
    if (t.startsWith('Rare Candy')) playCard(b, my, 'Rare Candy');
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
    // The Retreat Cost's Energy goes to the discard pile, unless the step says there is none: the cards the engine paid
    // with (one can pay for more than 1: Ignition Energy, Wild Growth), else one card per Energy of the cost.
    const goes = my.active && find(my, m[1]) === my.active ? my.active : undefined;
    if (goes && !/no Retreat Cost/.test(t)) {
      const paid = discards ?? goes.energy.slice(0, k ? retreatFor(k, goes) : pokemon(goes.name)?.rc ?? 0);
      for (const e of paid) { const i = goes.energy.indexOf(e); if (i >= 0) my.discard.push(...goes.energy.splice(i, 1)); }
    }
    const up = bringUp(my, m[2]);
    return { board: b, fx: up ? { kind: 'switch', to: up.uid, label: 'Switch' } : null };
  }

  // An attack: "Charizard ex uses Burning Darkness for 180 on Pidgeot ex, Knocking it Out", and Festival Lead's second.
  const atk = t.match(/^(.+?) uses (.+)$/);
  const again = t.match(/^Festival Lead: attacks again with (.+)$/);
  if (atk || again) {
    // An attacker not on the board (an earlier step it couldn't read) falls back to the line's attacker or the Active.
    const attacker = (atk && find(my, atk[1])) || (hl?.attacker && find(my, hl.attacker)) || my.active || undefined;
    const rest = atk ? atk[2] : again![1];
    const named = rest.match(/ on (.+?)(?: \(on the Bench\))?(?:,|$)/)?.[1] ?? rest.match(/Knocks Out (.+?) \(/)?.[1];
    const target = (named && find(their, named)) || (hl?.target && find(their, hl.target)) || their.active || undefined;
    const dmg = Number(rest.match(/ for ~?(\d+) on /)?.[1] ?? 0) || 10 * Number(rest.match(/: (\d+) damage counters/)?.[1] ?? 0);
    const ko = /Knocks Out|Knocking it Out/.test(rest);
    if (target && dmg) target.damage += dmg;
    // "..., putting Basic Water Energy back into your hand" (Ninja Spinner): it comes off the attacker.
    // "..., discarding Basic Grass Energy from Teal Mask Ogerpon ex" (Bellowing Thunder): that Pokémon's.
    for (const part of rest.match(/, (?:putting (.+) back into your (?:hand|deck)|discarding (.+))$/)?.slice(1).find(Boolean)?.split(' and ') ?? []) {
      const [e, holder] = part.split(' from ');
      const giver = holder ? [my.active, ...my.bench].find(x => x?.name === holder && x.energy.includes(e)) : attacker;
      const i = giver?.energy.indexOf(e) ?? -1;
      if (i < 0) continue;
      giver!.energy.splice(i, 1);
      if (/your hand$/.test(rest)) my.handKnown.push(e); else if (/your deck$/.test(rest)) my.deck++; else my.discard.push(e);
    }
    return { board: b, fx: { kind: 'attack', from: attacker?.uid, to: target?.uid, label: ko ? 'KO' : 'Attack', damage: dmg || undefined, ko } };
  }

  // A gust: "Boss's Orders on Pidgeot ex" brings one of their Benched Pokémon up.
  if ((m = t.match(/^(.+?) on (.+)$/)) && (hl?.gust === m[2] || their.bench.some(x => x.name === m![2]))) {
    if (!find(my, m[1])) playCard(b, my, m[1]);
    const up = bringUp(their, m[2]);
    return { board: b, fx: up ? { kind: 'gust', to: up.uid, label: 'Gust' } : null };
  }

  // Moving Energy between your Pokémon: "Energy Switch: move Fire Energy from A to B", "...to the other A", and by an
  // Ability, which names its user first and the Ability last: "Mega Venusaur ex: move 2 Basic Grass Energy from A to B
  // (Solar Transfer)".
  if ((m = t.match(/^(.+?): move (?:(\d+) )?(.+?) from (.+?) to (?:the other )?(.+?)(?: \([^()]+\))?$/))) {
    const [, by, nStr, energy, fromName, toName] = m;
    const holds = (x: Mon) => x.energy.some(e => e === energy || e.includes(energy.replace(/ Energy$/, '')));
    // A step names the copy ("Benched X") when same-named Pokémon are in play; a plain name with two of them (older
    // text) means the one that still holds that Energy (an earlier step may have emptied the first).
    const plain = mons(my).filter(x => x.name === fromName);
    const src = plain.length > 1 ? plain.find(holds) ?? plain[0] : find(my, fromName);
    const dst = fromName === toName ? mons(my).find(x => x.name === toName && x !== src) : find(my, toName);
    if (!src || !dst) return { board: b, fx: null };
    for (let i = 0, n = Number(nStr ?? 1); i < n; i++) {
      const j = src.energy.findIndex(e => e === energy || e.includes(energy.replace(/ Energy$/, '')));
      dst.energy.push(j >= 0 ? src.energy.splice(j, 1)[0] : energy);
    }
    if (!find(my, by)) playCard(b, my, by);
    return { board: b, fx: { kind: 'move', from: src.uid, to: dst.uid, card: energy, label: 'Move' } };
  }

  // The Active leaves play and another moves up: "X goes back to your hand with 2 attached cards; Y moves up" (the
  // Pokémon and its cards go to the hand), "X: Teleport (it goes into your deck); Y moves up".
  if ((m = t.match(/^(.+?)(?:: .+ \(it goes into your deck\)| goes back to your hand.*); (.+) moves up$/))) {
    const gone = my.active && find(my, m[1]) === my.active ? my.active : undefined;
    if (gone && /back to your hand/.test(t)) my.handKnown.push(gone.name, ...gone.energy, ...gone.tools);
    const up = find(my, m[2]);
    const i = up ? my.bench.indexOf(up) : -1;
    if (!gone || i < 0) return { board: b, fx: null };
    my.active = my.bench.splice(i, 1)[0];
    return { board: b, fx: { kind: 'switch', to: my.active.uid, label: 'Switch' } };
  }

  // Switching your own Active: "Switch: bring up X", "A: Ability brings up X", "...; X moves up".
  if ((m = t.match(/(?:: bring up | brings up )(.+?)(?: \(.*\))?$/) ?? t.match(/; (.+) moves up$/))) {
    const up = bringUp(my, m[1]);
    const by = t.includes(':') ? t.split(':')[0] : '';
    if (by && !find(my, by)) playCard(b, my, by);
    return { board: b, fx: up ? { kind: 'switch', to: up.uid, label: 'Switch' } : null };
  }

  // Healing: "Potion: heal 30 from X", "A: Ability (heal 30 from X)", "Wally: heal all damage from X; ...".
  if ((m = t.match(/heal (\d+|all damage) from ([^;)]+)/))) {
    const mon = find(my, m[2].trim());
    if (!mon) return { board: b, fx: null };
    mon.damage = m[1] === 'all damage' ? 0 : Math.max(0, mon.damage - Number(m[1]));
    if (/its Energy goes to your hand/.test(t)) { my.handKnown.push(...mon.energy); mon.energy = []; }
    const by = t.split(':')[0];
    if (!find(my, by)) playCard(b, my, by);
    return { board: b, fx: { kind: 'heal', to: mon.uid, label: 'Heal' } };
  }

  // An Ability or a card that names its user: "A: Ability (2 Fire Energy to B)", "Crispin: ...", "Ultra Ball: search...".
  if ((m = t.match(/^(.+?): (.+)$/))) {
    const [, by, what] = m;
    // An Ability's user: of several copies with that name, the first that hasn't used this Ability yet in the line
    // (two Teal Dance steps are two Ogerpon's), with the Ability's text to tell where its Energy comes from.
    const abName = what.replace(/ (?:×\d+|\().*$/, '').trim();
    // Only a once-per-turn Ability moves on to the next copy; one usable as often as you like stays on the first.
    // A step that names the copy ("Benched X: Ability") is that copy; a plain name falls back to the first unused one.
    const named = plainStep(by) !== by ? find(my, by) : undefined;
    const base = named?.name ?? by;
    const copies = mons(my).filter(x => x.name === base);
    const abText = copies.length ? pokemon(base)?.ab?.find(x => x.n === abName)?.t : undefined;
    const once = /once during your turn/i.test(abText ?? '');
    const user = named ?? ((once && copies.find(x => !used.has(`${x.uid}:${abName}`))) || copies[0]);
    if (user && once) used.add(`${user.uid}:${abName}`);
    const cardText = user ? undefined : lookup(by)?.s === 'T' ? trainer(by)?.t : undefined;
    const source = energySource(abText ?? cardText);
    // Energy an Ability or a card puts on Pokémon, every part of it: "Ab (Fire Energy to B, Fire Energy to C)",
    // "Elesa: Psychic Energy to B, Psychic Energy to C", "Crispin: attach Fire Energy to B, ...", "(2 Fire Energy to B)",
    // and Psychic Embrace's "Ab ×3 (Psychic Energy to B, 6 damage counters)": 3 Energy and 60 damage. An Ability that
    // attaches to "this Pokémon" names its own user, so Energy for that name lands on the user.
    const times = Number(what.match(/ ×(\d+)/)?.[1] ?? 1);
    let first: Mon | undefined, firstCard = '';
    for (const part of what.replace(/^[^(]*\(/, '').split(/,\s*/)) {
      const toHandPart = part.match(/^(.+?) to your hand\)?$/);
      if (toHandPart) { toHand(my, [toHandPart[1]]); continue; }
      const en = part.match(/^(?:attach )?(?:(\d+) )?(.*?Energy) to (.+?)\)?$/);
      if (!en) continue;
      const to = en[3].trim();
      const dsts = to === 'each Benched Pokémon' ? my.bench : [user && (to === by || to === user.name) ? user : find(my, to)].filter((x): x is Mon => !!x);
      const dst = dsts[0];
      if (!dst) continue;
      for (const d of dsts) for (let i = 0, n = Number(en[1] ?? 1) * times; i < n; i++) { d.energy.push(en[2]); takeEnergy(my, en[2], source); }
      const counters = what.match(/(\d+) damage counters/);
      if (counters && !first) dst.damage += 10 * Number(counters[1]);
      if (!first) { first = dst; firstCard = en[2]; }
    }
    // "Ultra Ball: search your deck for X" puts X in the hand.
    const searched = what.match(/search your deck for (.+)$/);
    if (searched) toHand(my, [searched[1]]);
    // Cards the Ability or card draws (Teal Dance draws one once it attached), unnamed.
    // A step that says how many it draws ("Lillie's Determination: draw 8 cards") knows the case the card's text can't.
    const drawn = (!user && /^draw \d+ cards?$/.test(what) && draws(what)) || draws(abText ?? cardText) * (abText ? times : 1);
    if (drawn && !/discard your hand|shuffle your hand into your deck/i.test(cardText ?? '') && (first || !/attach/i.test(abText ?? cardText ?? ''))) toHand(my, [], drawn);
    if (!user) playCard(b, my, by);
    // A Supporter that discards your hand first ("Discard your hand and draw 7 cards").
    // Its hidden cards go too, as placeholders, so the discard count adds up.
    if (!user && /discard your hand/i.test(cardText ?? '')) {
      my.discard.push(...my.handKnown, ...Array<string>(my.handUnknown).fill('Unknown card'));
      my.handKnown = []; my.handPublic = []; my.handUnknown = 0;
      if (drawn) toHand(my, [], drawn);
    }
    // A Supporter that shuffles your hand into your deck first ("Shuffle your hand into your deck. Then, draw 6 cards").
    if (!user && /shuffle your hand into your deck/i.test(cardText ?? '')) {
      my.deck += my.handKnown.length + my.handUnknown;
      my.handKnown = []; my.handPublic = []; my.handUnknown = 0;
      if (drawn) toHand(my, [], drawn);
    }
    if (first) {
      // The Energy comes from the hand, the deck or the discard pile, never off the Ability's user: it flies up from
      // below the mat (moving Energy between Pokémon is a 'move' step).
      return { board: b, fx: { kind: 'attach', to: first.uid, card: firstCard, label: user ? 'Ability' : 'Energy' } };
    }
    if (user) return { board: b, fx: { kind: 'ability', to: user.uid, label: 'Ability' } };
    return { board: b, fx: { kind: 'card', card: by, label: by } };
  }

  return { board: b, fx: null };
}

/** The line played out from the board at the start of the turn: the board after each step, with that step's marker. */
export function playLine(start: Snapshot, plan: PlanStep[], me: string, op: string, hl?: Highlight, k?: Knowledge, snaps: Snapshot[] = []): PlayStep[] {
  const out: PlayStep[] = [];
  let board = start;
  const used = new Set<string>();
  for (const p of plan) {
    // A line that starts partway through the turn ("After your second Trade"): on the log's board at that moment.
    if (p.from !== undefined) {
      board = snaps[p.from] ?? board;
      out.push({ text: p.text, board, fx: null });
      continue;
    }
    let r: { board: Snapshot; fx: StepFx | null };
    // A step that fails leaves the board, and the Abilities marked used, as they were.
    const tried = new Set(used);
    try { r = applyStep(board, p.text, me, op, hl, tried, k, p.discards); for (const u of tried) used.add(u); } catch { r = { board, fx: null }; }
    out.push({ text: p.text, board: r.board, fx: r.fx });
    board = r.board;
  }
  return out;
}

/**
 * The player's own line played back from the log: each step shows the log's real board just after it (with the
 * effects it set off, such as the cards a search took, up to the next step) and a marker read from the log's event,
 * the same markers a suggested line uses. snaps[i + 1] is the board after event i. end: the turn's last event.
 * An attack shows the board as it hits, before a Knock Out takes its target off the mat.
 */
export function playOwnLine(snaps: Snapshot[], events: LogEvent[], steps: Pick<PlayedStep, 'text' | 'idx' | 'note'>[], me: string, op: string, end: number): PlayStep[] {
  return steps.map((s, n) => {
    const e = events[s.idx];
    const next = n + 1 < steps.length ? steps[n + 1].idx : end + 1;
    // An attack's Knock Out comes after what the attack itself does (Energy it attaches, logged as sub-steps), so it is
    // looked for up to your next play of your own. It is the target's: not your Pokémon Knocked Out by recoil, nor
    // another of theirs. The board stops at the Knock Out or the next step, whichever comes first, so boards only move
    // forward.
    const own = steps.slice(n + 1).find(x => !events[x.idx].sub);
    const ko = e.kind === 'attack'
      ? events.slice(s.idx + 1, own ? own.idx : end + 1).find(x => x.kind === 'ko' && x.owner !== me && x.card === e.target)
      : undefined;
    const at = Math.min(ko ? ko.idx : next, next, snaps.length - 1);
    const before = snaps[s.idx], after = snaps[at];
    return { text: stepText(s), board: after, fx: ownFx(e, before, after, me, op, !!ko), at };
  });
}

/** A step's marker from the log's event and the boards before and after it. */
function ownFx(e: LogEvent, before: Snapshot, after: Snapshot, me: string, op: string, ko: boolean): StepFx | null {
  const my = after.sides[me], was = before.sides[me];
  if (!my || !was) return null;
  const all = mons(my);
  const old = new Map(mons(was).map(m => [m.uid, m]));
  // A Pokémon the event names, in the spot it names when it names one.
  const named = (side: Side, name?: string) => {
    if (e.spot !== 'bench' && side.active?.name === name) return side.active;
    return side.bench.find(m => m.name === name) ?? (side.active?.name === name ? side.active : undefined);
  };
  switch (e.kind) {
    case 'drawToBench':
    case 'playToSpot': {
      const mon = all.find(m => !old.has(m.uid) && m.name === e.card) ?? named(my, e.card);
      return mon ? { kind: 'bench', to: mon.uid, label: e.spot === 'bench' ? 'Bench' : 'Active' } : null;
    }
    case 'attach': {
      const card = e.card ?? '';
      const energy = isEnergyCard(card);
      // A card can go on the opponent's Pokémon too (a Tool that hurts them): the log names whose it is.
      const on = (e.targetOwner && after.sides[e.targetOwner]) || my;
      const had = new Map(mons(before.sides[on.name] ?? was).map(m => [m.uid, m]));
      const grew = mons(on).find(m => { const o = had.get(m.uid); return m.name === e.target && (energy ? m.energy.length > (o?.energy.length ?? 0) : m.tools.length > (o?.tools.length ?? 0)); });
      const mon = grew ?? named(on, e.target);
      return mon ? { kind: energy ? 'attach' : 'tool', to: mon.uid, card, label: energy ? 'Energy' : 'Tool' } : null;
    }
    case 'evolve': {
      const mon = all.find(m => m.name === e.card && old.get(m.uid)?.name === e.from) ?? named(my, e.card);
      return mon ? { kind: 'evolve', to: mon.uid, label: 'Evolve' } : null;
    }
    case 'retreat':
      return my.active ? { kind: 'switch', to: my.active.uid, label: 'Switch' } : null;
    case 'ability': {
      // The copy that used it just now: a second copy's use leaves the first already marked as used.
      const mon = all.find(m => m.name === e.card && m.abilityUsed === after.seq && old.get(m.uid)?.abilityUsed !== after.seq) ?? named(my, e.card);
      return mon ? { kind: 'ability', to: mon.uid, label: 'Ability' } : null;
    }
    case 'attack': {
      const them = after.sides[e.targetOwner ?? op] ?? after.sides[op];
      const attacker = was.active?.name === e.card ? was.active : named(was, e.card);
      const hit = them && (them.active?.name === e.target ? them.active : mons(them).find(m => m.name === e.target));
      return { kind: 'attack', from: attacker?.uid, to: hit?.uid, label: ko ? 'KO' : 'Attack', damage: e.damage || undefined, ko };
    }
    case 'playTrainer':
    case 'playStadium':
      return e.card ? { kind: 'card', card: e.card, label: e.card } : null;
    default:
      return null;
  }
}
