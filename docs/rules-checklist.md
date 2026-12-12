# Rules checklist

Source: *Pokémon Trading Card Game Rules*, Mega Evolution—Delta Reign web rulebook (2026, 45 pages). It replaces the 2023 Paradox Rift
rulebook, whose Mega Evolution section only covers the older XY-era Pokémon-EX. Rules below are paraphrased. Page numbers are PDF pages.
"Tested" points to [`src/engine/__tests__/rules.test.ts`](../src/engine/__tests__/rules.test.ts) unless noted.

| Rule | Page | Engine | Status |
|---|---|---|---|
| The player who goes first can't attack on their first turn. | 13 | `canAttack: !first` in `reviewGame` | Tested |
| The player who goes first can't play a Supporter on their first turn. | 12 | `canSupporter: !first` | Tested |
| One Supporter, one Stadium and one manual Energy attachment per turn. | 11–12 | One attach option per line. A line plays at most one Supporter (gust, disruption, Kieran, damage boost or Crispin); Crispin's second Energy goes to the hand | Tested (`policy-2b.test.ts`; fixed: Kieran used to count as a free Switch card) |
| Each Pokémon can have only 1 Pokémon Tool attached at a time. | 44 | `toolHelps` and the Air Balloon retreat step only use a Pokémon with no Tool | Tested (`policy-2b.test.ts`) |
| Damage effects from Trainer cards and other effects are added before Weakness and Resistance. Stop if the base damage is 0. | 20 | `dbDamage` adds `boostDamage` (Tools, Special Energy, this turn's Trainers) only when the damage is above 0 | Tested (`policy-2b.test.ts`) |
| A player can't evolve on their own first turn, and a Pokémon can't evolve on its first turn in play. A Stadium can lift the second rule (Forest of Vitality: Grass into Grass). | 12 | `ownTurn > 1`, `enteredTurn < seq`, or `evolvesSameTurn` in `effects.ts` (engine 29, 2026-12-12) | Tested (`ogerpon-venusaur.test.ts` for Forest of Vitality) |
| Retreat once per turn by discarding Energy equal to the Retreat Cost. Asleep or Paralyzed Pokémon can't retreat. | 12 | Retreat branch in `generate`. Switch cards and switching Abilities still work. | Tested (fixed: the engine used to retreat Asleep/Paralyzed Pokémon) |
| Energy pays a Retreat Cost by the Energy it provides: under Wild Growth a Basic Grass Energy provides 2 (discard Energy worth at least the cost). | 12 | `retreatDiscard` in `effects.ts`; `escapeOdds` counts Energy the same way (engine 29, 2026-12-12) | Tested (`ogerpon-venusaur.test.ts`; the engine used to count 1 per card) |
| Going to the Bench removes Special Conditions. | 12 | Status cleared on switch and retreat | Covered |
| Damage order: base damage, then attack effects, then Weakness, then Resistance, then effects on the defender. | 20 | `dbDamage` | Tested (fixed: Resistance was stored as −30 and subtracted, so it *added* 30) |
| Placed damage counters ignore Weakness and Resistance. | 20 | Adrena-Brain moves counters directly | Covered (`policy-absol.test.ts`) |
| "Up to X" on Abilities and Trainers means at least 1. On attacks it can be 0. | 21 | Adrena-Brain always moves ≥ 1 when used | Covered |
| Pokémon Checkup order is Poisoned, Burned, Asleep, Paralyzed. Poison places 1 counter. Burn places 2, then flip to recover. | 15–16 | `checkup()` on every simulated end-of-turn board | Tested. Not modelled: Knock Outs from Checkup damage. |
| Poisoned and Burned stay beside Asleep, Confused or Paralyzed (only one of those three at a time). Paralysis ends at the Checkup after its owner's next turn; TCG Live writes no line for it (2026-12-11). | 15–16 | Reader: `Mon.markers` beside `Mon.status`; the `turn` event ends Paralysis (`endCondition` in `game.ts`) | Tested (`log-rules.test.ts`, engine 27; Paralysis used to wipe Poison and never end) |
| Confused: flip before attacking; on tails the attack fails and the Pokémon takes 3 counters. | 16 | `statusOdds` gives 0.5 | The 3 self-counters aren't modelled |
| Mega Evolution Pokémon ex give up 3 Prize cards. They can be Basic, Stage 1 or Stage 2, with no special rules. | 24 | `prizeValue` uses the card data's `pv` (fallback: names `Mega … ex` count 3) | Tested |
| Pokémon ex give up 2 Prize cards, including Tera Pokémon ex. | 28 | `pv` | Tested |
| A deck holds at most 1 ACE SPEC card in total. | 26 | Not used by the engine (deck building) | — |
| Legendary Stadiums are two halves that are played together and count as one card in play. | 23 | `abilitiesOn` reads e.g. Legendary Pyroduct's text | Covered |
| You win by taking your last Prize card, or when the opponent can't replace a Knocked Out Active. If both win at once, play a tiebreaker game: 6 Prize cards, and the first to take a Prize wins. This replaces Sudden Death. | 21 | Win when Prize cards reach 0, or when a Knock Out leaves the other side no Pokémon in play (engine 20) | Tested (`last-in-play.test.ts`). Tiebreakers aren't modelled in the engine: a Destined Fight trade of both last Pokémon counts as a tie. The simulator plays the tiebreaker game (`startTiebreaker` in `src/sim/engine.ts`, `cards2.test.ts`) |
| A player who concedes loses the game, at any point, even during the other player's turn. | — | Reader: the concession line names the winner (`win` event). A user turn the opponent's concession cut short (before the user attacked or ended it) isn't reviewed: `cutShortByConcession` in `reviewGame` (engine 30, 2026-12-12) | Tested (`concession.test.ts`) |
| You can only play a card from your hand: a card your draw or search finds this turn can be played only after it, and a hand shuffle (Judge, Lillie's Determination) sends the cards still in hand back first. | — | `orderLine` in `src/engine/drawOrder.ts` orders each line's steps and writes in the draws it uses (engine 28, 2026-12-12) | Tested (`draw-order.test.ts`; fixed: lines played cards a later draw found) |
| You lose if you can't draw at the start of your turn. | 21 | — | Not modelled |
