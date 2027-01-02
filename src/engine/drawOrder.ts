// A line may only use a card once the player holds it. The engine builds a line from every card the player could use
// this turn (policy.ts `resources`): the hand at the start of the turn plus what their own draws and searches found
// during it (a Judge, a Teal Dance, a Bug Catching Set). It writes the line's steps as a group (Bench, Evolve, Attach,
// Abilities, attack), so a card found halfway through the turn could show up in a step before the draw that found it,
// and a line could use what a draw found without making that draw at all.
//
// orderLine puts the steps in an order the player could really play: a step waits until the cards it plays are in hand
// and the Pokémon it names are in play, and the draws that found those cards are written into the line as steps of
// their own, at the point they happen. A draw happens as it did in the turn: the same card (or the same Ability) brings
// the same cards, since that is what the player saw when they made it. A card a hand shuffle (Judge, Lillie's
// Determination) or a discard sent away is gone after that draw. A line that can't be ordered this way (it uses a card
// whose draw it never makes) is dropped.
//
// lineHand then follows an ordered line from start to end and says what its player still holds: the one place that does.
// The next-turn score (policy.ts `outsFor`) reads the hand from there.
import { type LogEvent } from './parser';
import { attachSource, type Snapshot, type Mon } from './game';
import { pokemon, trainer } from './cards';
import { copyName, findCopy, plainStep } from './copies';
import { freesRetreat, handOnly, isRetreatTool, tutor } from './effects';
import { isRandomReveal } from './order';

/** One of the user's own draws or searches this turn: what set it off, and what it put in their hand. */
export interface Find {
  /** The Trainer card played, or the Ability used. */
  by: string;
  /** For an Ability: the Pokémon that used it. */
  user?: string;
  ability: boolean;
  /** Cards it put in the hand (or straight onto the Bench: Buddy-Buddy Poffin). */
  gains: string[];
  /** Of those, the Pokémon it put straight onto the Bench. */
  benched?: string[];
  /** The whole hand went back into the deck (Judge, Iono, Lillie's Determination) or to the discard pile (Professor's
   *  Research) first. */
  wipes?: 'deck' | 'discard';
  /** The hand it sent into the deck. */
  sent?: string[];
  /** A Stadium already in play, used (Academy at Night): no card was played from the hand. */
  field?: boolean;
  /** Of the gains, those that came from the discard pile (Night Stretcher) or the board (Wally's Compassion), not the deck. */
  recovered?: string[];
  /** Of those, the ones from the discard pile: a line can take back only what is in its own. */
  fromDiscard?: string[];
  /** Other hand cards it sent away (Ultra Ball's discards). */
  lost: string[];
  /** One of the user's Pokémon left play with it (Run Away Draw shuffles its user into the deck): the engine's lines
   *  don't take a Pokémon off the board for a draw, so they can't use what this one found. */
  leaves?: boolean;
  /** A card's effect as it was attached or later (Enriching Energy, Lucky Helmet), not a card or an Ability played for it:
   *  `by` names the card. */
  attached?: boolean;
}

/** It took cards back from the user's Pokémon in play (Wally's Compassion): on a line's board those are still where they
 *  were, so a line gets them only by a step of its own that takes them off. */
const fromPlay = (f: Find) => without(f.recovered ?? [], f.fromDiscard ?? []).length > 0;

/** A Find of the turn itself: `idx`, the event that set it off; `random`, the player couldn't know what it would bring (a
 *  draw, a look at the top of the deck), so the review starts a new stage after it (Stage in policy.ts). */
export type TurnFind = Find & { idx: number; random: boolean };

export interface Step {
  text: string;
  /** Cards the step takes from play to the hand (Tuck Tail) or into the deck (Teleporter): its text doesn't name them all. */
  returns?: { to: 'hand' | 'deck'; cards: string[] };
  /** Cards the step sends from play to the discard pile (Energy paid to retreat, a Pokémon its own Ability Knocks Out). */
  discards?: string[];
}

const countOf = (xs: string[]) => { const c: Record<string, number> = {}; for (const x of xs) c[x] = (c[x] ?? 0) + 1; return c; };
const listOf = (c: Record<string, number>) => Object.entries(c).flatMap(([x, n]) => Array<string>(Math.max(0, n)).fill(x));
const without = (cards: string[], remove: string[]) => { const r = countOf(remove); return cards.filter(c => (r[c] ?? 0) > 0 ? (r[c]--, false) : true); };

// A hand reset that comes before the draw: into the deck (Judge, Lillie's Determination, N), to its bottom (Iono), or to
// the discard pile (Professor's Research). Amarys's "at the end of this turn ... discard your hand" is not one, nor is a
// card that only shuffles the opponent's hand (Special Red Card).
const WIPE_DECK = /(?<!your opponent )shuffles? (?:your|their|his or her) hand (?:into (?:your|their|his or her) deck|and puts? it on the bottom of (?:your|their|his or her) deck)/i;
const WIPE_DISCARD = /discard your hand and draw/i;
const isSupporter = (c: string) => trainer(c)?.k === 'Supporter';
/** The cards a player sends to the discard pile by playing them: Items and Supporters (a Tool, a Stadium, Energy and a Pokémon stay in play). */
const spent = (cards: string[]) => cards.filter(c => trainer(c)?.k === 'Item' || isSupporter(c));
const wipeOf = (text?: string): Find['wipes'] => !text ? undefined : WIPE_DECK.test(text) ? 'deck' : WIPE_DISCARD.test(text) ? 'discard' : undefined;

/**
 * The user's draws and searches between events `from` and `to` (inclusive), in the order they made them, read from the
 * hand before and after each of their Trainer cards and Abilities. One that found nothing (no `gains`) matters only to
 * what a line still holds (lineHand). `inHand(i)`: the user's hand at snapshot i (named cards and those the log names
 * later).
 */
export function turnFinds(evs: LogEvent[], snaps: Snapshot[], user: string, from: number, to: number, inHand: (i: number) => string[]): TurnFind[] {
  const out: TurnFind[] = [];
  for (let i = from; i <= to; i++) {
    const e = evs[i];
    // "Enriching Energy was activated.": the log names no player, so the draws under it say whose it was.
    if (!e.sub && e.kind === 'activated' && e.card) {
      let j = i + 1;
      while (j <= to && evs[j].sub) j++;
      const drew = evs.slice(i + 1, j).some(s => s.player === user && (s.kind === 'draw' || s.kind === 'drawHidden'));
      const gains = drew && snaps[j] ? without(inHand(j), inHand(i)) : [];
      if (gains.length) out.push({ idx: i, random: true, by: e.card, ability: false, gains, lost: [], attached: true });
      continue;
    }
    if (e.sub || e.player !== user || !e.card) continue;
    if (e.kind !== 'playTrainer' && e.kind !== 'ability') continue;
    let j = i + 1;
    while (j <= to && evs[j].sub) j++;
    if (!snaps[i] || !snaps[j]) continue;
    const before = inHand(i), after = inHand(j);
    const subs = evs.slice(i + 1, j);
    const benched = subs.flatMap(s => s.player === user && s.kind === 'drawManyToBench' ? s.cards ?? [] : s.player === user && s.kind === 'drawToBench' && s.card ? [s.card] : []);
    const ability = e.kind === 'ability';
    const text = ability ? undefined : trainer(e.card)?.t;
    const wipes = wipeOf(text);
    // After a hand shuffle the whole hand is new, a card held before and drawn again included.
    // Otherwise: what the hand has over the cards that stayed in it. A Teal Dance that attaches an Energy and draws the same
    // kind leaves the hand as it was, but the one in it now is a new card.
    const attached = subs.flatMap(s => s.player === user && s.kind === 'attach' && s.card ? [s.card] : []);
    const paid = [...(attachSource(e) === 'hand' ? attached : []), ...subs.flatMap(s => s.player === user && s.kind === 'discard' ? s.cards ?? (s.card ? [s.card] : []) : [])];
    const inBoth = without(before, paid);
    const got = wipes ? after : without(after, inBoth);
    const gains = [...got, ...benched];
    // Cards it took from the hand as part of the effect (Teal Dance's Energy) aren't sent away; nor is the card itself.
    const lost = wipes ? [] : without(without(before, without(after, got)), [...(ability ? [] : [e.card]), ...attached]);
    // A play that found nothing still counts when it cost cards (Academy at Night), or when it was a search that failed.
    if (!gains.length && !lost.length && !(text && (handOnly(text) || tutor(e.card)))) continue;
    const field = !ability && !without(before, after).includes(e.card) && !wipes;
    const ids = (sn: Snapshot) => { const sd = sn.sides[user]; return sd ? [...(sd.active ? [sd.active] : []), ...sd.bench].map(m => m.uid) : []; };
    const now = new Set(ids(snaps[j]));
    const leaves = ids(snaps[i]).some(u => !now.has(u));
    const elsewhere = (sn: Snapshot) => {
      const sd = sn.sides[user];
      return [...sd.discard, ...[...(sd.active ? [sd.active] : []), ...sd.bench].flatMap(m => [...m.line, ...m.energy, ...m.tools])];
    };
    const recovered = without(gains, without(gains, without(elsewhere(snaps[i]), elsewhere(snaps[j]))));
    const fromDiscard = without(recovered, without(recovered, without(snaps[i].sides[user]?.discard ?? [], snaps[j].sides[user]?.discard ?? [])));
    out.push({ idx: i, random: isRandomReveal(e), by: ability ? e.attack ?? e.card : e.card, user: ability ? e.card : undefined, ability, gains, lost, ...(benched.length ? { benched } : {}), ...(recovered.length ? { recovered } : {}), ...(fromDiscard.length ? { fromDiscard } : {}),
      ...(field ? { field } : {}), ...(wipes ? { wipes } : {}), ...(wipes === 'deck' ? { sent: without(before, ability ? [] : [e.card]) } : {}), ...(leaves ? { leaves } : {}) });
  }
  return out;
}

interface Parsed {
  text: string;
  returns?: Step['returns'];
  discards?: string[];
  /** Hand cards an Ability discards as its price. */
  paid: string[];
  /** Energy it attaches from the discard pile (Wondrous Patch, Seething Spirit). */
  fromPile: string[];
  /** Hand cards the step plays. */
  needs: string[];
  /** Pokémon (by name) that must be in play. */
  requires: string[];
  /** Pokémon it puts into play, and the one it replaces (an evolution). */
  gives?: string; replaces?: string;
  /** Cards it puts into the hand from the deck (the engine's own search lines: "Ultra Ball: search your deck for X";
   *  Crispin's "Basic Fire Energy to your hand"). */
  toHand: string[];
  /** An Energy it attaches from a Prize card just taken: the hand gets that card only with the line's Prize cards. */
  fromPrize?: string;
  /** The Trainer it plays, or the Ability it uses, so a draw it sets off happens with it. */
  trigger?: string;
  /** The turn's attack, or something after it: these stay at the end. */
  last: boolean;
  /** A once-per-turn Ability ("Pokémon|Ability"): each use needs another copy of the Pokémon in play. */
  once?: string;
  /** It names a copy ("2nd Benched X"), counted on the board as the line was written: it keeps its place after the
   *  steps before it that bring a Pokémon of that name into play or evolve one. */
  copy: boolean;
  /** The user's Pokémon it names, by place in the text (refsIn), and the uid of one it benches. */
  refs: Ref[]; uid: number;
}

const plain = (name: string) => plainStep(name).trim();

/** The user's Pokémon in play by uid and name only, to follow which copy a step means while the steps change places. */
interface Spots { active: { uid: number; name: string } | null; bench: { uid: number; name: string }[] }
const spotsOf = (names: string[]): Spots => {
  const all = names.map((name, uid) => ({ uid, name }));
  return { active: all[0] ?? null, bench: all.slice(1) };
};
const spotted = (s: Spots, uid: number) => [...(s.active ? [s.active] : []), ...s.bench].find(m => m.uid === uid);

/** The places in a step's text that name one of the user's own Pokémon in play (the forms policy.ts writes). */
const NAMED = [
  /^(.+?): /d, /^Attach .+? to (.+)$/d, /^(?:Evolve|Rare Candy) (.+) into /d, /^Retreat (.+?) for (.+?)(?: \(.*\))?$/d,
  / Energy to ([^,()]+)/dg, /(?:: bring up | brings up )(.+?)(?: \(.*\))?$/d, /: move .+? from (.+?) to (?!the other )(.+?)(?: \([^()]+\))?$/d, /; (.+) moves up$/d,
  / moves \d+ damage counters? from (.+?) to /d, /: heal all damage from (.+?);/d,
];
/** `sure`: false when a plain name fits several copies (some steps name none): its text is left as it is. */
interface Ref { from: number; to: number; uid: number; sure: boolean }
/** Those places, each with the Pokémon it means on this board. An attack names the attacker, always the Active, and theirs. */
function refsIn(text: string, s: Spots): Ref[] {
  const out: Ref[] = [];
  if (/ uses /.test(text)) return out;
  for (const re of NAMED) for (const m of re.global ? text.matchAll(re) : [re.exec(text)]) {
    for (const span of (m?.indices ?? []).slice(1) as ([number, number] | undefined)[]) {
      const mon = span && findCopy(s, text.slice(...span));
      if (mon && !out.some(r => r.from < span[1] && span[0] < r.to)) out.push({ from: span[0], to: span[1], uid: mon.uid, sure: copyName(s, mon) === text.slice(...span) });
    }
  }
  return out.sort((a, b) => a.from - b.from);
}
/** The step's text with each of those Pokémon named as it stands on this board. */
function renamed(text: string, refs: Ref[], s: Spots): string {
  return [...refs].reverse().reduce((t, r) => {
    const mon = spotted(s, r.uid);
    return mon && r.sure ? t.slice(0, r.from) + copyName(s, mon) + t.slice(r.to) : t;
  }, text);
}
/** Does step `b` put on the Pokémon that retreats in step `s` the Energy that pays for it, or a Tool that makes it cheaper?
 *  Or bring in the Pokémon whose Ability makes it free (Latias ex)? */
function paysRetreat(b: Parsed, s: Parsed): boolean {
  if (!/^Retreat /.test(s.text) || !s.refs.length) return false;
  if (b.gives && freesRetreat(b.gives) && / \(no Retreat Cost\)$/.test(s.text)) return true;
  const paid = s.discards ?? [];
  const moved = b.text.match(/: move (?:\d+ )?(.+? Energy) from /)?.[1];
  return b.refs.some((r, i) => r.uid === s.refs[0].uid && (/^Attach /.test(b.text) ? b.needs.some(c => paid.includes(c) || isRetreatTool(c))
    : moved ? i === b.refs.length - 1 && paid.includes(moved) : paid.some(c => b.text.slice(0, r.from).endsWith(`${c} to `))));
}
/** Plays a step's changes to who stands where. `uid`: for the Pokémon it benches. */
function moveSpots(s: Spots, text: string, refs: Ref[], uid: number): void {
  let m: RegExpMatchArray | null;
  if ((m = text.match(/^Bench (.+)$/))) { s.bench.push({ uid, name: m[1] }); return; }
  const first = refs[0] && spotted(s, refs[0].uid);
  if ((m = text.match(/^(?:Evolve|Rare Candy) .+ into (.+)$/))) { if (first) first.name = m[1]; return; }
  if (/ is Knocked Out: they take /.test(text) && first) {
    if (s.active === first) s.active = null;
    s.bench = s.bench.filter(x => x !== first);
    return;
  }
  if (!/^Retreat |: bring up | brings up | moves up$/.test(text)) return;
  const last = refs[refs.length - 1];
  const up = last && s.bench.find(x => x.uid === last.uid);
  if (!up) return;
  s.bench = s.bench.filter(x => x !== up);
  if (s.active && !/\(it goes into your deck\)/.test(text)) s.bench.push(s.active);
  s.active = up;
}

/** The Energy a step's text says it attaches: "2 Basic Psychic Energy to Golett, Basic Fire Energy to Mew ex". */
const energyIn = (what: string, times = 1) => what.split(/,\s*/).flatMap(part => {
  const en = part.match(/^(?:attach )?(?:(\d+) )?(.*?Energy) to /);
  return en ? Array<string>(Number(en[1] ?? 1) * times).fill(en[2]) : [];
});

/** What a step plays from the hand and what it needs in play, read from its text (the forms policy.ts writes). */
function parse(text: string, inPlay: (n: string) => boolean): Parsed {
  const t = text.trim();
  // A step that names what it found ("Meowth ex: Last-Ditch Catch; you get Boss's Orders"): the step, and those cards to the hand.
  const sf = splitFound(t);
  if (sf.found.length) { const q = parse(sf.text, inPlay); q.text = text; q.toHand.push(...sf.found); return q; }
  const p: Parsed = { text, needs: [], requires: [], last: false, toHand: [], fromPile: [], paid: [], copy: plainStep(t) !== t, refs: [], uid: -1 };
  let m: RegExpMatchArray | null;
  if (/ uses /.test(t) || /^Festival Lead:/.test(t) || /^Discard their /.test(t) || / goes back to your hand/.test(t)) { p.last = true; return p; }
  if ((m = t.match(/^Bench (.+)$/))) { p.needs = [m[1]]; p.gives = m[1]; return p; }
  if ((m = t.match(/^(Evolve|Rare Candy) (.+) into (.+)$/))) {
    p.needs = m[1] === 'Rare Candy' ? ['Rare Candy', m[3]] : [m[3]];
    p.requires = [plain(m[2])]; p.gives = m[3]; p.replaces = plain(m[2]);
    return p;
  }
  if ((m = t.match(/^Attach (.+?)( \(from the Prize card just taken\))? to (.+)$/))) {
    if (m[2]) p.fromPrize = m[1]; else p.needs = [m[1]];
    p.requires = [plain(m[3])];
    return p;
  }
  if ((m = t.match(/^Retreat (.+?) for (.+?)(?: \(.*\))?$/))) { p.requires = [plain(m[2])]; return p; }
  // A search the line makes itself (not the turn's own): the card it names comes from the deck.
  if ((m = t.match(/^(.+?): search your deck for (.+)$/))) { p.needs = [m[1]]; p.toHand = m[2].split(', '); return p; }
  // "X: ...", "X on Y" (a gust): X is a Trainer from the hand or a Pokémon using an Ability.
  m = t.match(/^(.+?): (.+)$/) ?? t.match(/^(.+?) on (.+)$/);
  if (!m) return p;
  const by = m[1], what = m[2];
  const mon = plain(by);
  if (trainer(by) && !inPlay(by)) {
    p.needs = [by]; p.trigger = by;
    if (/from your discard pile/i.test(trainer(by)!.t)) p.fromPile = energyIn(what);
    for (const part of what.split(/,\s*/)) {
      const h = part.match(/^([^;]+?) to your hand$/);
      if (h) { p.toHand.push(h[1]); continue; }
      // The Pokémon it acts on must be in play: "attach X to P", "bring up P", "heal 30 from P", "move X from A to B".
      const on = part.match(/^(?:attach )?(?:\d+ )?.*?Energy to (.+)$/) ?? part.match(/^bring up (.+?)(?: \(.*\))?$/) ?? part.match(/^heal \S+(?: damage)? from ([^;]+)/);
      if (on) p.requires.push(plain(on[1]));
      const mv = part.match(/^move .+? from (.+?) to (?:the other )?(.+?)(?: \([^()]+\))?$/);
      if (mv) p.requires.push(plain(mv[1]), plain(mv[2]));
    }
  } else if (pokemon(mon)) {
    p.requires = [mon];
    const ab = what.replace(/ (?:×\d+|\().*$/, '').trim();
    p.trigger = ab;
    // An Ability that attaches Energy from the hand (Teal Dance) plays that Energy.
    const abText = pokemon(mon)?.ab?.find(x => x.n === ab)?.t ?? '';
    if (/once during your turn/i.test(abText)) p.once = `${mon}|${ab}`;
    const energy = energyIn(what.replace(/^[^(]*\(/, ''), Number(what.match(/ ×(\d+)/)?.[1] ?? 1));
    if (/attach[^.]*from your hand/i.test(abText)) p.needs.push(...energy);
    else if (/attach[^.]*from your discard pile/i.test(abText)) p.fromPile = energy;
    // An Ability paid with a card from the hand (Mortal Shuriken).
    if ((m = what.match(/ \(discarding a (Basic \w+ Energy) from your hand\)/))) { p.needs.push(m[1]); p.paid = [m[1]]; }
  }
  return p;
}

/** The cards a line's own searches take from the deck ("Ultra Ball: search your deck for X", "Last-Ditch Catch; you get X"). */
export const searchedFor = (plan: Step[]): string[] => plan.flatMap(s => parse(s.text, () => false).toHand);

/** What a step that drew says it found, after its own text: "...; you get Teal Mask Ogerpon". */
export const FOUND = '; you get ';
/**
 * The step for a draw the line makes without a step of its own (the user's Supporter, an Item the line doesn't show, a
 * draw-only Ability): "Judge; you get A, B, C, D (your hand went into your deck first)",
 * "Pidgeot ex: Quick Search; you get Rare Candy". components/lineSteps.ts reads these.
 */
export const findStep = (f: Find) => `${f.ability && f.user ? `${f.user}: ${f.by}` : f.by}${foundText(f)}`;
const WIPE_TEXT = { deck: ' (your hand went into your deck first)', discard: ' (your hand went to the discard pile first)' } as const;
const foundText = (f: Find) => `${FOUND}${f.gains.join(', ')}${f.wipes ? WIPE_TEXT[f.wipes] : f.lost.length ? ` (${f.lost.join(', ')} went to the discard pile)` : ''}`;
/** Reads FOUND off a step: the step's own text, the cards found, and where the hand went first / what it sent away. */
export function splitFound(text: string): { text: string; found: string[]; wipes?: 'deck' | 'discard'; lost: string[] } {
  const i = text.indexOf(FOUND);
  if (i < 0) return { text, found: [], lost: [] };
  let rest = text.slice(i + FOUND.length);
  const wipes = rest.endsWith(WIPE_TEXT.deck) ? 'deck' as const : rest.endsWith(WIPE_TEXT.discard) ? 'discard' as const : undefined;
  if (wipes) rest = rest.slice(0, -WIPE_TEXT[wipes].length);
  const lostM = wipes ? null : rest.match(/ \((.+) went to the discard pile\)$/);
  if (lostM) rest = rest.slice(0, -lostM[0].length);
  return { text: text.slice(0, i), found: rest.split(', ').filter(Boolean), ...(wipes ? { wipes } : {}), lost: lostM ? lostM[1].split(', ') : [] };
}

/** An Ability that only draws or searches (no Energy to attach): the engine has no step for it, a line just uses what it found. */
const drawOnly = (f: Find) => f.ability && !pokemon(f.user ?? '')?.at?.some(a => a.n === f.by) && !/attach[^.]*Energy/i.test(pokemon(f.user ?? '')?.ab?.find(x => x.n === f.by)?.t ?? 'attach Energy');

/** An Ability that goes off when its Pokémon is played from the hand onto the Bench (Last-Ditch Catch). */
const onBench = (f: Find) => /when you play this Pok[eé]mon from your hand onto your Bench/i.test(pokemon(f.user ?? '')?.ab?.find(x => x.n === f.by)?.t ?? '');

/** An ordered line: its steps, and the Trainers its written-in draws play (Judge, a Bug Catching Set). lineHand says what it
 *  still holds. */
export interface Ordered { plan: Step[]; played: string[] }

/**
 * The line's steps in an order the player could play them, with the draws it relies on written in, or null when there is
 * none. startHand: the hand at the start of the turn (after its draw). startMons: the names of the user's Pokémon in play.
 * finds: the user's draws this turn (turnFinds), in order. supporter: may the line make the turn's Supporter draws (it
 * plays the user's Supporter rather than another)? discard: the user's discard pile at the start of the turn.
 */
export function orderLine(plan: Step[], startHand: string[], startMons: string[], finds: Find[], supporter: boolean, discard: string[] = []): Ordered | null {
  finds = finds.filter(f => f.gains.length);
  // First with each draw as late as it can be (a hand shuffle after the cards it would send away are played); failing
  // that, with each draw as soon as it helps (a draw-only Ability before its Pokémon evolves away).
  return orderWith(plan, startHand, startMons, finds, supporter, discard, false) ?? orderWith(plan, startHand, startMons, finds, supporter, discard, true);
}

/** The cards a step takes back from play into the hand. */
export const returned = (s: Step) => s.returns?.to === 'hand' ? s.returns.cards : [];

function orderWith(plan: Step[], startHand: string[], startMons: string[], finds: Find[], supporter: boolean, discard: string[], eager: boolean): Ordered | null {
  let hand = countOf(startHand);
  const play = countOf(startMons);
  const pile = countOf(discard);
  const toPile = (cs: string[]) => { for (const c of cs) pile[c] = (pile[c] ?? 0) + 1; };
  const fromPile = (cs: string[]) => { for (const c of cs) if (pile[c]) pile[c]--; };
  const inPlay = (n: string) => (play[n] ?? 0) > 0;
  const has = (c: string, n = 1) => (hand[c] ?? 0) >= n;
  // Who stands where as the line is written, to read which copy each step means; and as it is ordered, to name it there.
  const written = spotsOf(startMons), spots = spotsOf(startMons);
  const steps = plan.map((s, i): Parsed => {
    const p = parse(s.text, inPlay);
    p.refs = refsIn(s.text, written); p.uid = startMons.length + i;
    moveSpots(written, s.text, p.refs, p.uid);
    return { ...p, ...(s.discards ? { discards: s.discards } : {}), ...(s.returns ? { returns: s.returns, toHand: [...p.toHand, ...returned(s)] } : {}) };
  });
  // Nothing to order: every card the line plays was in hand at the start. (The common case: the line stays as written.)
  const needAll = countOf(steps.flatMap(s => s.needs));
  // (Unless it benches a Pokémon whose on-Bench search the user made: that search is written in after it.)
  const benchSearch = steps.some(s => s.gives && !s.replaces && finds.some(f => f.ability && f.user === s.gives && onBench(f)));
  if (!benchSearch && Object.entries(needAll).every(([c, n]) => has(c, n))) return { plan, played: [] };

  const allowed = finds.map(f => !f.leaves && (f.ability || !isSupporter(f.by) || supporter));
  // One Supporter per turn: a line whose own steps play one can't make a Supporter's draw on top (a second copy of it).
  const ownSupporter = steps.some(s => s.needs.some(isSupporter));
  // A card taken back from the discard pile (Night Stretcher) must be in the line's own by then.
  const canRecover = (f: Find) => Object.entries(countOf(f.fromDiscard ?? [])).every(([c, n]) => (pile[c] ?? 0) >= n);
  const done = finds.map(() => false);
  const out: Step[] = [];
  const played: string[] = [];
  const take = (i: number) => {
    const f = finds[i];
    done[i] = true;
    fromPile(f.fromDiscard ?? []);
    if (f.wipes === 'discard') toPile(listOf(hand));
    if (f.wipes) hand = {};
    for (const c of f.lost) if (has(c)) hand[c]--;
    toPile(f.lost);
    for (const c of f.gains) hand[c] = (hand[c] ?? 0) + 1;
  };
  const usedOnce: Record<string, number> = {};
  const onceOk = (key: string, mon: string) => (play[mon] ?? 0) > (usedOnce[key] ?? 0);
  // `before`: the pending steps written ahead of it, for a step that names a copy.
  const ready = (s: Parsed, before: Parsed[] = []) => Object.entries(countOf(s.needs)).every(([c, n]) => has(c, n)) && s.requires.every(inPlay)
    && (!s.once || onceOk(s.once, s.requires[0]))
    && (!s.copy || !before.some(b => s.requires.some(r => r === b.gives || r === b.replaces)))
    // An attachment to a Pokémon the line heals first with a card that takes its Energy off (Wally's Compassion).
    && !(/^Attach /.test(s.text) && before.some(b => b.returns && /: heal /.test(b.text) && b.refs[0]?.uid === s.refs[0]?.uid))
    && !before.some(b => paysRetreat(b, s));
  const apply = (s: Parsed) => {
    const text = renamed(s.text, s.refs, spots);
    moveSpots(spots, s.text, s.refs, s.uid);
    if (s.once) usedOnce[s.once] = (usedOnce[s.once] ?? 0) + 1;
    for (const c of s.needs) hand[c]--;
    toPile([...spent(s.needs), ...s.paid, ...(s.discards ?? [])]);
    fromPile(s.fromPile);
    if (s.replaces) play[s.replaces]--;
    if (s.gives) play[s.gives] = (play[s.gives] ?? 0) + 1;
    for (const c of s.toHand) hand[c] = (hand[c] ?? 0) + 1;
    // The draw this step sets off, as the turn made it: the next one by the same card, or the same Ability of that Pokémon.
    // A step that names what it searched out (Petrel, Crispin) made its own search instead, and one that takes cards back
    // from play (Wally's Compassion) gets those of the Pokémon it names, even if that is none.
    const fi = s.trigger === undefined || s.toHand.length || s.returns ? -1 : finds.findIndex((f, i) => !done[i] && allowed[i] && canRecover(f) && f.by === s.trigger
      && (!f.ability || !f.user || f.user === s.requires[0]));
    if (fi < 0) { out.push({ text, ...(s.returns ? { returns: s.returns } : {}), ...(s.discards ? { discards: s.discards } : {}) }); benchFind(s); return; }
    const f = finds[fi];
    take(fi);
    out.push({ text: `${text}${foundText(f)}`, ...(s.discards ? { discards: s.discards } : {}) });
  };
  // The user's search by an Ability that goes off as its Pokémon is benched from the hand (Meowth ex's Last-Ditch Catch):
  // written in right after the line benches that Pokémon, as its own step.
  const benchFind = (s: Parsed) => {
    if (!s.gives || s.replaces) return;
    const i = finds.findIndex((f, j) => !done[j] && allowed[j] && f.ability && f.user === s.gives && onBench(f));
    if (i < 0 || !onceOk(`${s.gives}|${finds[i].by}`, s.gives)) return;
    usedOnce[`${s.gives}|${finds[i].by}`] = (usedOnce[`${s.gives}|${finds[i].by}`] ?? 0) + 1;
    out.push({ text: findStep(finds[i]) });
    take(i);
  };
  // A draw no step of the line makes: a Trainer from the hand the line doesn't show (the user's Supporter, a Bug Catching
  // Set), or a draw-only Ability of a Pokémon in play.
  const runFind = (pending: Parsed[]) => {
    const want = countOf(pending.flatMap(s => s.needs));
    const short = (c: string) => (want[c] ?? 0) > (hand[c] ?? 0);
    const triggers = new Set(pending.flatMap(s => s.trigger ? [s.trigger] : []));
    const free = (f: Find, i: number) => !done[i] && allowed[i] && !fromPlay(f) && !triggers.has(f.by) && canRecover(f)
      // (An on-Bench search goes off only as the line benches its Pokémon: benchFind, not here.)
      && (f.ability ? drawOnly(f) && !onBench(f) && inPlay(f.user ?? '') && onceOk(`${f.user}|${f.by}`, f.user ?? '')
        : has(f.by) && !(ownSupporter && isSupporter(f.by)));
    // A draw helps when it finds a card a waiting step needs, or the card for a draw that does (a Bug Catching Set Judge found).
    const helps = (f: Find, depth = 0): boolean => f.gains.some(c => short(c)
      || (depth < 3 && finds.some((g, j) => !done[j] && allowed[j] && !g.ability && g.by === c && g !== f && helps(g, depth + 1))));
    const i = finds.findIndex((f, j) => free(f, j) && helps(f));
    if (i < 0) return false;
    const f = finds[i];
    if (f.ability) usedOnce[`${f.user}|${f.by}`] = (usedOnce[`${f.user}|${f.by}`] ?? 0) + 1;
    else { hand[f.by]--; toPile(spent([f.by])); played.push(f.by); }
    out.push({ text: findStep(finds[i]) });
    take(i);
    return true;
  };

  const cut = steps.findIndex(s => s.last);
  let pending = cut < 0 ? steps : steps.slice(0, cut);
  const tail = cut < 0 ? [] : steps.slice(cut);
  while (pending.length) {
    if (eager && runFind(pending)) continue;
    const i = pending.findIndex((s, j) => ready(s, pending.slice(0, j)));
    if (i >= 0) { apply(pending[i]); pending = [...pending.slice(0, i), ...pending.slice(i + 1)]; continue; }
    if (!runFind(pending)) return null;
  }
  while (!tail.every(s => ready(s))) if (!runFind(tail)) return null;
  for (const s of tail) apply(s);
  return { plan: out.map((s, i) => onlyBenched(s, out.slice(i + 1), finds)), played };
}

/** A search that puts what it finds straight onto the Bench (Buddy-Buddy Poffin) takes only what the line benches after it:
 *  the step leaves out the rest, which stay in the deck. */
function onlyBenched(s: Step, later: Step[], finds: Find[]): Step {
  const f = finds.find(x => x.benched?.length && s.text === findStep(x));
  if (!f) return s;
  const gains = without(f.gains, notBenched(f, later.map(x => x.text)));
  return gains.length ? { ...s, text: findStep({ ...f, gains }) } : s;
}
/** What `f` put straight onto the Bench in the user's turn that these later steps don't bench. */
const notBenched = (f: Find, later: string[]) => Object.entries(countOf(f.benched ?? []))
  .flatMap(([c, n]) => Array<string>(Math.max(0, n - later.filter(t => t === `Bench ${c}`).length)).fill(c));

/** What a line leaves its player holding, and how its deck differs from the one the user's own turn left. */
export interface LineHand {
  /** The hand next turn starts from, before its draw. */
  hand: string[];
  /** The hand after the steps the line shows, before the draws it doesn't show: what it could still play as it is written. */
  shown: string[];
  /** The Trainers played for the draws it doesn't show. */
  unshown: string[];
  /** Cards among the unseen ones (deck and Prizes) after the line but not after the user's turn (a draw it didn't make, a
   *  card it shuffled in), and the reverse. */
  deckBack: string[]; deckOut: string[];
}
export interface LineHandOptions {
  /** May the line make the turn's Supporter draws (as in orderLine)? */
  supporter: boolean;
  /** The user's discard pile at the start of the turn. */
  discard?: string[];
  /** The Prize cards the line takes, by name: those the user's own Prizes turned out to be. */
  prizes?: string[];
  /** What the line's attack puts in the hand. */
  attack?: string[];
}

/**
 * The one place that says what a line still holds when it ends. It follows an ordered line (orderLine) step by step from the
 * hand at the start of the turn: a card played, discarded or sent away by a hand shuffle leaves the hand, and a card found
 * joins it. What became of a card it played doesn't matter (a Dusclops Knocked Out by its own Cursed Blast isn't held).
 *
 * The user's draws that no step shows count too, made after the line's other plays, as long as the line could still make
 * them: the line is free to, and only leaves them out because nothing it plays needs them. It can't when it already played
 * another Supporter, when the cards they took back never reached its discard pile, or when they came before a hand shuffle
 * the line shows (their cards went into the deck with the rest). So a line is never better (or worse) than the user's turn
 * just for missing the luck of their draw. Last come its Prize cards and what its attack drew.
 */
export function lineHand(plan: Step[], startHand: string[], startMons: string[], finds: Find[], o: LineHandOptions): LineHand {
  let hand = countOf(startHand);
  const drawn: string[] = []; const shuffled: string[] = [];
  // Cards the line played or paid (Ultra Ball's discards) before anything here says it held them: they come off what it
  // finds later. What it paid is settled by a hand shuffle.
  const owed: string[] = []; let unpaid: string[] = [];
  const done = finds.map(() => false);
  const has = (c: string) => (hand[c] ?? 0) > 0;
  const pile = countOf(o.discard ?? []);
  const toPile = (cs: string[]) => { for (const c of cs) pile[c] = (pile[c] ?? 0) + 1; };
  const fromPile = (cs: string[]) => { for (const c of cs) if (pile[c]) pile[c]--; };
  /** What a draw of the user's brings this line: less the cards it took back that aren't in the line's discard pile. */
  const brings = (f: Find) => {
    const missing = Object.entries(countOf(f.fromDiscard ?? [])).flatMap(([c, n]) => Array<string>(Math.max(0, n - (pile[c] ?? 0))).fill(c));
    return without(f.gains, missing);
  };
  const lose = (c: string) => { toPile([c]); if (has(c)) hand[c]--; else unpaid.push(c); };
  const play = (c: string) => { if (has(c)) hand[c]--; else owed.push(c); };
  const gain = (cs: string[], recovered: string[] = []) => {
    for (const c of cs) {
      const debt = [unpaid, owed].find(d => d.includes(c));
      if (debt) debt.splice(debt.indexOf(c), 1); else hand[c] = (hand[c] ?? 0) + 1;
    }
    drawn.push(...without(cs, recovered));
  };
  const wipe = (to: 'deck' | 'discard') => { if (to === 'deck') shuffled.push(...listOf(hand)); else toPile(listOf(hand)); hand = {}; unpaid = []; };
  const allowed = (f: Find) => !f.leaves && (f.ability || !isSupporter(f.by) || o.supporter);

  const steps = plan.map(s => {
    const f = splitFound(s.text);
    const p = parse(f.text, () => false);
    // A draw written in with no text of its own ("Judge; you get ..."): the card itself is what the step plays.
    const bare = !p.trigger && !p.needs.length && f.found.length > 0 && !!trainer(f.text);
    return { ...f, p, discards: s.discards ?? [], own: !!s.returns, back: returned(s), sent: s.returns?.to === 'deck' ? s.returns.cards : [], by: bare ? f.text : p.trigger, needs: bare ? [f.text] : p.needs };
  });
  const sameCards = (a: string[], b: string[]) => a.length === b.length && !without(a, b).length;
  steps.forEach((s, i) => {
    const by = (f: Find, j: number) => !done[j] && f.by === s.by && (!f.ability || !f.user || f.user === s.p.requires[0]);
    // The user's draw the step makes: the one its text names, or (a line that needed nothing it found, so its text doesn't
    // say) the next one by the same card or Ability. A step that names what it searched out itself made no draw of theirs.
    // (One that fills the Bench names only what the line benched.)
    const named = (f: Find) => sameCards(f.gains, s.found) || (!!f.benched?.length && sameCards(without(f.gains, notBenched(f, plan.slice(i + 1).map(x => x.text))), s.found));
    const fi = s.found.length ? finds.findIndex((f, j) => by(f, j) && named(f))
      : s.p.toHand.length || s.own || !s.by ? -1 : finds.findIndex((f, j) => by(f, j) && allowed(f));
    const f = fi >= 0 ? finds[fi] : undefined;
    if (f) done[fi] = true;
    // The line's own search with an Item that fills the Bench stands in for the user's play of that Item.
    if (!f && s.p.toHand.length) {
      const j = finds.findIndex((g, x) => !done[x] && !g.ability && !!g.benched?.length && s.needs.includes(g.by));
      if (j >= 0) done[j] = true;
    }
    if (!(f?.field && !s.needs.every(has))) s.needs.forEach(play);
    toPile([...spent(s.needs), ...s.p.paid, ...s.discards]);
    fromPile(s.p.fromPile);
    if (s.p.fromPrize) owed.push(s.p.fromPrize);
    const wipes = s.wipes ?? f?.wipes;
    if (wipes) wipe(wipes);
    (s.lost.length ? s.lost : f?.lost ?? []).forEach(lose);
    // A Pokémon the search puts straight onto the Bench (Buddy-Buddy Poffin) is never in the hand: one the line doesn't
    // bench afterwards stays in the deck.
    // (A step that names only what the line benches has left it out already.)
    const unused = f && !(s.found.length && !sameCards(f.gains, s.found)) ? notBenched(f, plan.slice(i + 1).map(x => x.text)) : [];
    gain(without([...s.p.toHand, ...(s.found.length ? s.found : f ? brings(f) : [])], unused), f?.recovered);
    fromPile(f?.fromDiscard ?? []);
    gain(s.back, s.back);
    shuffled.push(...s.sent);
  });

  const shown = listOf(hand);
  const inPlay = new Set([...startMons, ...steps.flatMap(s => s.p.gives ? [s.p.gives] : [])]);
  const unshown: string[] = [];
  const playedSupporter = steps.some(s => s.needs.some(isSupporter));
  const lastWipe = finds.reduce((k, f, j) => done[j] && f.wipes ? j : k, -1);
  finds.forEach((f, j) => {
    if (done[j] || !allowed(f) || fromPlay(f) || j < lastWipe) return;
    if (!f.ability && playedSupporter && isSupporter(f.by)) return;
    const found = brings(f);
    if (f.fromDiscard && !found.length) return;
    // Set off by a card attached: made too, unless the line keeps that card in hand.
    if (f.attached) { if (!has(f.by)) gain(found); return; }
    if (f.ability ? !drawOnly(f) || onBench(f) || !inPlay.has(f.user ?? '') : !f.field && !has(f.by)) return;
    if (!f.ability && !f.field) { hand[f.by]--; toPile(spent([f.by])); unshown.push(f.by); }
    if (f.wipes) wipe(f.wipes);
    f.lost.forEach(lose);
    gain(without(found, f.benched ?? []), f.recovered);
    fromPile(f.fromDiscard ?? []);
  });

  const late = [...(o.prizes ?? []), ...(o.attack ?? [])];
  const back = [...shuffled, ...finds.flatMap(f => without(f.gains, f.recovered ?? []))];
  const out = [...drawn, ...finds.flatMap(f => f.sent ?? [])];
  return { hand: [...listOf(hand), ...without(late, [...owed, ...unpaid])], shown, unshown, deckBack: without(back, out), deckOut: without(out, back) };
}

/** The names of a side's Pokémon in play. */
export const monNames = (s: { active: Mon | null; bench: Mon[] }) => [...(s.active ? [s.active] : []), ...s.bench].map(m => m.name);
