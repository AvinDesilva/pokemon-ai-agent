// SYNTHETIC demo game, loaded by "Load sample game" on the home page. Made up, but every line follows a shape the parser
// reads, and the numbers follow the card data (HP, damage, Weakness), so the replay and the engine see a game that could
// have happened. The tests keep using sampleLog.ts, so this game can change without touching them.
//
// The story, so the demo shows a full review: Kestrel (Mega Lucario ex, weak to Psychic) plays into a Gardevoir ex deck,
// takes the first Prize card, falls behind 1-3 when Gardevoir ex Knocks Out Mega Lucario ex, ties 3-3 with the second
// Mega Lucario ex, stops a second Gardevoir ex by sending Kirlia up with Boss's Orders, and wins 6-3 through Confusion.
// On turn 5 the Energy just drawn stays in hand, so the engine has a slightly better line there (Good, not Best).
// The player's turns use only effects the engine simulates, so each one gets a rating.
export const DEMO_LOG = `Setup
Kestrel chose heads for the opening coin flip.
Morrow won the coin toss.
Morrow decided to go first.
Kestrel drew 7 cards for the opening hand.
- 7 drawn cards.
   • Riolu, Riolu, Ultra Ball, Basic Fighting Energy, Basic Fighting Energy, Basic Fighting Energy, Boss's Orders
Morrow drew 7 cards for the opening hand.
- 7 drawn cards.
Kestrel played Riolu to the Active Spot.
Kestrel played Riolu to the Bench.
Morrow played Ralts to the Active Spot.
Morrow played Ralts to the Bench.

Turn # 1 - Morrow's Turn
Morrow drew a card.
Morrow played Nest Ball.
- Morrow drew Munkidori and played it to the Bench.
- Morrow shuffled their deck.
Morrow attached Basic Psychic Energy to Ralts in the Active Spot.
Morrow ended their turn.

Turn # 1 - Kestrel's Turn
Kestrel drew Mega Lucario ex.
Kestrel played Ultra Ball.
- Kestrel discarded Basic Fighting Energy.
- Kestrel discarded Basic Fighting Energy.
- Kestrel drew Riolu.
- Kestrel shuffled their deck.
Kestrel played Riolu to the Bench.
Kestrel attached Basic Fighting Energy to Riolu in the Active Spot.
Kestrel's Riolu used Punch on Morrow's Ralts for 10 damage.
Kestrel ended their turn.

Turn # 2 - Morrow's Turn
Morrow drew a card.
Morrow played Rare Candy.
- Morrow evolved Ralts to Gardevoir ex on the Bench.
Morrow evolved Ralts to Kirlia in the Active Spot.
Morrow's Gardevoir ex used Psychic Embrace.
- Morrow attached Basic Psychic Energy to Kirlia in the Active Spot.
- Morrow put 2 damage counters on Morrow's Kirlia.
Morrow's Kirlia used Psyshot on Kestrel's Riolu for 60 damage.
Morrow ended their turn.

Turn # 2 - Kestrel's Turn
Kestrel drew Basic Fighting Energy.
Kestrel evolved Riolu to Mega Lucario ex in the Active Spot.
Kestrel attached Basic Fighting Energy to Mega Lucario ex in the Active Spot.
Kestrel's Mega Lucario ex used Aura Jab on Morrow's Kirlia for 130 damage.
- Kestrel attached Basic Fighting Energy to Riolu on the Bench.
- Kestrel attached Basic Fighting Energy to Riolu on the Bench.
Morrow's Kirlia was Knocked Out!
Kestrel took a Prize card.
A card was added to Kestrel's hand.
Morrow's Munkidori is now in the Active Spot.
Kestrel ended their turn.

Turn # 3 - Morrow's Turn
Morrow drew a card.
Morrow played Ralts to the Bench.
Morrow attached Basic Darkness Energy to Munkidori in the Active Spot.
Morrow played Switch.
- Morrow's Munkidori was switched with Morrow's Gardevoir ex to become the Active Pokémon.
Morrow's Gardevoir ex used Psychic Embrace.
- Morrow attached Basic Psychic Energy to Gardevoir ex in the Active Spot.
- Morrow put 2 damage counters on Morrow's Gardevoir ex.
Morrow's Gardevoir ex used Psychic Embrace.
- Morrow attached Basic Psychic Energy to Gardevoir ex in the Active Spot.
- Morrow put 2 damage counters on Morrow's Gardevoir ex.
Morrow's Gardevoir ex used Psychic Embrace.
- Morrow attached Basic Psychic Energy to Gardevoir ex in the Active Spot.
- Morrow put 2 damage counters on Morrow's Gardevoir ex.
Morrow's Gardevoir ex used Miracle Force on Kestrel's Mega Lucario ex for 380 damage.
Kestrel's Mega Lucario ex was Knocked Out!
Morrow took 3 Prize cards.
A card was added to Morrow's hand.
A card was added to Morrow's hand.
A card was added to Morrow's hand.
Kestrel's Riolu is now in the Active Spot.
Morrow ended their turn.

Turn # 3 - Kestrel's Turn
Kestrel drew Premium Power Pro.
Kestrel evolved Riolu to Mega Lucario ex in the Active Spot.
Kestrel played Premium Power Pro.
Kestrel's Mega Lucario ex used Mega Brave on Morrow's Gardevoir ex for 300 damage.
Morrow's Gardevoir ex was Knocked Out!
Kestrel took 2 Prize cards.
A card was added to Kestrel's hand.
A card was added to Kestrel's hand.
Morrow's Munkidori is now in the Active Spot.
Kestrel ended their turn.

Turn # 4 - Morrow's Turn
Morrow drew a card.
Morrow evolved Ralts to Kirlia on the Bench.
Morrow attached Basic Psychic Energy to Munkidori in the Active Spot.
Morrow's Munkidori used Mind Bend on Kestrel's Mega Lucario ex for 120 damage.
Kestrel's Mega Lucario ex is now Confused.
Morrow ended their turn.

Turn # 4 - Kestrel's Turn
Kestrel drew Basic Fighting Energy.
Kestrel attached Basic Fighting Energy to Mega Lucario ex in the Active Spot.
Kestrel played Boss's Orders.
- Morrow's Munkidori was switched with Morrow's Kirlia to become the Active Pokémon.
Kestrel flipped 1 coin, and 1 landed on heads.
Kestrel's Mega Lucario ex used Aura Jab on Morrow's Kirlia for 130 damage.
- Kestrel attached Basic Fighting Energy to Riolu on the Bench.
- Kestrel attached Basic Fighting Energy to Riolu on the Bench.
Morrow's Kirlia was Knocked Out!
Kestrel took a Prize card.
A card was added to Kestrel's hand.
Morrow's Munkidori is now in the Active Spot.
Kestrel ended their turn.

Turn # 5 - Morrow's Turn
Morrow drew a card.
Morrow played Ralts to the Bench.
Morrow's Munkidori used Mind Bend on Kestrel's Mega Lucario ex for 120 damage.
Kestrel's Mega Lucario ex is now Confused.
Morrow ended their turn.

Turn # 5 - Kestrel's Turn
Kestrel drew Basic Fighting Energy.
Kestrel flipped 1 coin, and 1 landed on heads.
Kestrel's Mega Lucario ex used Aura Jab on Morrow's Munkidori for 130 damage.
Morrow's Munkidori was Knocked Out!
Kestrel took a Prize card.
A card was added to Kestrel's hand.
Morrow's Ralts is now in the Active Spot.
Kestrel ended their turn.

Turn # 6 - Morrow's Turn
Morrow drew a card.
Morrow evolved Ralts to Kirlia in the Active Spot.
Morrow attached Basic Psychic Energy to Kirlia in the Active Spot.
Morrow's Kirlia used Psyshot on Kestrel's Mega Lucario ex for 60 damage.
Morrow ended their turn.

Turn # 6 - Kestrel's Turn
Kestrel drew Basic Fighting Energy.
Kestrel flipped 1 coin, and 1 landed on heads.
Kestrel attached Basic Fighting Energy to Mega Lucario ex in the Active Spot.
Kestrel's Mega Lucario ex used Mega Brave on Morrow's Kirlia for 270 damage.
Morrow's Kirlia was Knocked Out!
Kestrel took a Prize card.
A card was added to Kestrel's hand.
You took all of your Prize cards. Kestrel wins.`;

export const DEMO_DECKLIST = `Pokémon: 12
4 Riolu MEG 76
3 Mega Lucario ex MEG 77
2 Makuhita MEG 72
2 Hariyama MEG 73
1 Fezandipiti ex SFA 38

Trainer: 36
4 Lillie's Determination MEG 119
3 Boss's Orders MEG 114
2 Switch SVI 194
4 Ultra Ball SVI 196
3 Nest Ball SVI 181
4 Fighting Gong MEG 116
4 Premium Power Pro MEG 124
2 Night Stretcher SFA 61
2 Energy Retrieval SVI 171
2 Super Rod PAL 188
2 Pokégear 3.0 SVI 186
4 Iono PAL 185

Energy: 12
12 Basic Fighting Energy MEE 6

Total Cards: 60`;
