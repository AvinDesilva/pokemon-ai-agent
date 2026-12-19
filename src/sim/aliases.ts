// Cards whose effect the simulator already has under another name. Many attacks, Abilities and Trainers are reprinted
// or reused word for word (Allure is Rapid Draw, Get Angry is Powerful Rage): where a card's text, with its own name
// taken out, is exactly the text of an effect the simulator has, the card uses that effect. Damage must match too where
// the effect works damage out itself, and every printing of a name must say the same thing, or the name is left alone.
//
// Avin's ask (2026-12-08): work a card out from its text when the simulator doesn't know its name.
import './cards';
import './cards2';
import './cards3';
import data from '../data/cards.json';
import type { Card } from '../engine/cards';
import { ABILITIES, ATTACKS, ENERGY_ON_ATTACH, TRAINERS } from './engine';

/** The text with the card's own name taken out, spacing and case evened. */
const norm = (t: string | undefined, name: string) => (t ?? '').split(name).join('@').replace(/\s+/g, ' ').trim().toLowerCase();

/** name -> the one text every printing gives it, or null when printings differ. */
function texts(entries: [string, string][]): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const [n, t] of entries) out.set(n, out.has(n) && out.get(n) !== t ? null : t);
  return out;
}

/** Simulated name for each text, and the names to alias: the same text under a name the simulator doesn't have. */
function link<T>(table: Record<string, T>, entries: [string, string][], known: (n: string) => boolean, aliases: Map<string, string>) {
  const byName = texts(entries);
  const source = new Map<string, string>();
  for (const [n, t] of byName) if (t && known(n) && !source.has(t)) source.set(t, n);
  // Effects that read their numbers from the card's own text stand for every wording they're printed with.
  for (const [n, t] of entries) if (READS_TEXT.has(n) && known(n) && !source.has(t)) source.set(t, n);
  // A name printed with several wordings (Allure: "Draw a card." and "Draw 2 cards.") takes an effect only if every
  // wording leads to the same one.
  const all = new Map<string, Set<string>>();
  for (const [n, t] of entries) if (!known(n)) all.set(n, (all.get(n) ?? new Set()).add(t));
  for (const [n, ts] of all) {
    const names = [...ts].map(t => source.get(t));
    if (names.some(f => f === undefined)) continue;
    // One effect (two names can share one, Pay Day and Rapid Draw).
    if (new Set(names.map(f => table[f!])).size !== 1) continue;
    table[n] = table[names[0]!];
    aliases.set(n, aliases.get(names[0]!) ?? names[0]!);
  }
}

/** Attacks whose effect takes its numbers from the attacking card's text (cards2.ts textNum). */
const READS_TEXT = new Set(['Rapid Draw', 'Psychic', 'Call for Family', 'Find a Friend', 'Whirlpool', 'Do the Wave', 'Protect Charge']);

/** Every name the simulator now plays by another card's effect, and that card. */
export const ALIASES = new Map<string, string>();

const cards = (data as unknown as { cards: Card[] }).cards;
const pokemon = cards.filter(c => c.s === 'P') as (Card & { at?: { n: string; d?: string; t?: string }[]; ab?: { n: string; t?: string }[] })[];
// Damage is part of the text only for effects that work it out themselves; the rest do the attacking card's printed damage.
const ownDamage = (n: string) => !!ATTACKS[n]?.base || !!ATTACKS[n]?.run;
// Only the kind of damage counts ("30+" works differently from "30"), not the number.
const attackText = (c: { n: string }, a: { n: string; d?: string; t?: string }) => `${norm(a.t, c.n)}|${a.d?.replace(/\d+/, '') ?? ''}`;
const strict = pokemon.flatMap(c => (c.at ?? []).filter(a => a.t).map(a => [a.n, `${norm(a.t, c.n)}|${a.d ?? ''}`] as [string, string]));
const loose = pokemon.flatMap(c => (c.at ?? []).filter(a => a.t).map(a => [a.n, attackText(c, a)] as [string, string]));
link(ATTACKS, strict, n => n in ATTACKS, ALIASES);
link(ATTACKS, loose, n => n in ATTACKS && !ownDamage(n), ALIASES);
link(ABILITIES, pokemon.flatMap(c => (c.ab ?? []).map(a => [a.n, norm(a.t, c.n)] as [string, string])), n => n in ABILITIES, ALIASES);
link(TRAINERS, cards.filter(c => c.s === 'T').map(c => [c.n, `${(c as { k?: string }).k}|${norm((c as { t?: string }).t, c.n)}`] as [string, string]), n => n in TRAINERS, ALIASES);
link(ENERGY_ON_ATTACH, cards.filter(c => c.s === 'E' && (c as { k?: string }).k !== 'Basic').map(c => [c.n, norm((c as { t?: string }).t, c.n)] as [string, string]), n => n in ENERGY_ON_ATTACH, ALIASES);
