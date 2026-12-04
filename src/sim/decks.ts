// The simulator's first two decks (docs/simulator.md): Avin's averaged meta lists (2026-11-30), rounded to 60 cards.
// Keys are TCGdex printings, so each card's numbers are exactly that printing's.
const list = (entries: [number, string][]) => entries.flatMap(([n, k]) => Array<string>(n).fill(k));

/** Dragapult ex with Munkidori (Fire, Psychic and Darkness Energy). */
export const DRAGAPULT = list([
  [4, 'sv06-128'],    // Dreepy TWM 128
  [4, 'sv06-129'],    // Drakloak TWM 129
  [3, 'sv06-130'],    // Dragapult ex TWM 130
  [2, 'sv06-95'],     // Munkidori TWM 95
  [2, 'me02.5-16'],   // Budew ASC 16
  [1, 'me03-62'],     // Meowth ex POR 62
  [1, 'me02.5-142'],  // Fezandipiti ex ASC 142
  [1, 'sv05-129'],    // Dudunsparce TEF 129
  [1, 'sv05-128'],    // Dunsparce TEF 128
  [4, 'me01-119'],    // Lillie's Determination MEG 119
  [4, 'sv05-144'],    // Buddy-Buddy Poffin TEF 144
  [4, 'me03-81'],     // Poké Pad POR 81
  [4, 'me03-71'],     // Crushing Hammer POR 71
  [3, 'me01-131'],    // Ultra Ball MEG 131
  [3, 'me01-114'],    // Boss's Orders MEG 114
  [3, 'me02.5-196'],  // Night Stretcher ASC 196
  [2, 'sv07-133'],    // Crispin SCR 133
  [2, 'me01-127'],    // Risky Ruins MEG 127
  [1, 'me03-76'],     // Judge POR 76
  [1, 'sv06-165'],    // Unfair Stamp TWM 165
  [1, 'me03-84'],     // Rosa's Encouragement POR 84
  [3, 'mee-10'],      // Fire Energy MEE 10
  [3, 'mee-13'],      // Psychic Energy MEE 13
  [3, 'mee-15'],      // Darkness Energy MEE 15
]);

/** N's Zoroark ex (Darkness). */
export const ZOROARK = list([
  [4, 'sv09-97'],     // N's Zorua JTG 97
  [4, 'sv09-98'],     // N's Zoroark ex JTG 98
  [2, 'me02.5-155'],  // N's Zekrom ASC 155
  [2, 'sv06-95'],     // Munkidori TWM 95
  [1, 'sv06.5-39'],   // Pecharunt ex SFA 39
  [1, 'sv09-116'],    // N's Reshiram JTG 116
  [1, 'me02.5-16'],   // Budew ASC 16
  [1, 'me03-62'],     // Meowth ex POR 62
  [1, 'me02.5-142'],  // Fezandipiti ex ASC 142
  [1, 'me01-88'],     // Yveltal MEG 88
  [4, 'me01-119'],    // Lillie's Determination MEG 119
  [4, 'sv05-144'],    // Buddy-Buddy Poffin TEF 144
  [4, 'me01-114'],    // Boss's Orders MEG 114
  [3, 'sv09-153'],    // N's PP Up JTG 153
  [3, 'me01-131'],    // Ultra Ball MEG 131
  [3, 'me03-81'],     // Poké Pad POR 81
  [2, 'me02.5-196'],  // Night Stretcher ASC 196
  [2, 'sv08-170'],    // Cyrano SSP 170
  [2, 'sv10-180'],    // Team Rocket's Watchtower DRI 180
  [2, 'sv08.5-95'],   // Binding Mochi PRE 95
  [2, 'sv09-152'],    // N's Castle JTG 152
  [1, 'me03-76'],     // Judge POR 76
  [1, 'sv09-143'],    // Black Belt's Training JTG 143
  [1, 'sv08.5-112'],  // Janine's Secret Art PRE 112
  [8, 'mee-15'],      // Darkness Energy MEE 15
]);

// Avin's lists of 2026-12-01. Four didn't come to 60; the fills (Avin: prefer Supporters and Tools, at most 4 copies)
// are marked "fill".

/** Grookey / Dipplin festival (Grass, Festival Grounds). The list had 61: Sacred Ash dropped. */
export const FESTIVAL = list([
  [4, 'sv06-15'],     // Thwackey TWM 15
  [3, 'sv06-18'],     // Dipplin TWM 18
  [3, 'sv06-14'],     // Grookey TWM 14
  [2, 'sv06-44'],     // Goldeen TWM 44
  [2, 'sv06-17'],     // Applin TWM 17
  [1, 'sv06-126'],    // Applin TWM 126
  [1, 'sv08.5-21'],   // Seaking PRE 21
  [1, 'sv05-23'],     // Rellor TEF 23
  [1, 'sv05-24'],     // Rabsca TEF 24
  [1, 'sv10-10'],     // Shaymin DRI 10
  [4, 'me01-119'],    // Lillie's Determination MEG 119
  [4, 'me03-81'],     // Poké Pad POR 81
  [4, 'sv05-144'],    // Buddy-Buddy Poffin TEF 144
  [4, 'sv06-149'],    // Festival Grounds TWM 149
  [3, 'me01-131'],    // Ultra Ball MEG 131
  [3, 'me02.5-181'],  // Air Balloon ASC 181
  [2, 'me01-114'],    // Boss's Orders MEG 114
  [2, 'sv10.5w-80'],  // Brave Bangle WHT 80
  [2, 'me05-77'],     // Gladion's Final Battle PBL 77
  [2, 'me02.5-196'],  // Night Stretcher ASC 196
  [1, 'sv06-163'],    // Secret Box TWM 163
  [1, 'sv06-154'],    // Kieran TWM 154
  [1, 'sv06-143'],    // Bug Catching Set TWM 143
  [1, 'me01-130'],    // Switch MEG 130
  [1, 'me01-117'],    // Forest of Vitality MEG 117
  [1, 'sv06-155'],    // Lana's Aid TWM 155
  [3, 'mee-9'],       // Grass Energy MEE 9
  [2, 'me03-86'],     // Growing Grass Energy POR 86
]);

/** Mega Kangaskhan ex with Mega Rayquaza ex (Fire and Lightning). The list had 57. */
export const KANGASKHAN_RAYQUAZA = list([
  [4, 'me01-104'],    // Mega Kangaskhan ex MEG 104
  [2, 'me06-84'],     // Mega Rayquaza ex DLR 84
  [2, 'me06-88'],     // Talonflame ex DLR 88
  [2, 'sv08-76'],     // Latias ex SSP 76
  [2, 'sv10-39'],     // Ethan's Ho-Oh ex DRI 39
  [2, 'me03-62'],     // Meowth ex POR 62
  [1, 'me02.5-142'],  // Fezandipiti ex ASC 142
  [1, 'sv06-77'],     // Iron Thorns ex TWM 77
  [4, 'me01-131'],    // Ultra Ball MEG 131
  [4, 'me06-95'],     // Legendary Pyroduct DLR 95
  [4, 'me01-115'],    // Energy Switch MEG 115
  [3, 'sv08-170'],    // Cyrano SSP 170
  [3, 'sv07-133'],    // Crispin SCR 133 (2, +1 fill)
  [3, 'me01-114'],    // Boss's Orders MEG 114 (2, +1 fill)
  [2, 'me03-76'],     // Judge POR 76
  [3, 'me01-119'],    // Lillie's Determination MEG 119 (2, +1 fill)
  [1, 'me01-130'],    // Switch MEG 130
  [1, 'me06-90'],     // Adventure Lantern DLR 90
  [1, 'me04-82'],     // Special Red Card CRI 82
  [1, 'sv06-165'],    // Unfair Stamp TWM 165
  [9, 'mee-10'],      // Fire Energy MEE 10
  [5, 'mee-12'],      // Lightning Energy MEE 12
]);

/** Alakazam (Psychic). The list had 58. */
export const ALAKAZAM = list([
  [4, 'me01-55'],     // Kadabra MEG 55
  [4, 'me01-54'],     // Abra MEG 54
  [3, 'me01-56'],     // Alakazam MEG 56
  [3, 'sv09-120'],    // Dunsparce JTG 120
  [2, 'sv05-129'],    // Dudunsparce TEF 129
  [2, 'sv09-56'],     // Lillie's Clefairy ex JTG 56
  [1, 'me02.5-142'],  // Fezandipiti ex ASC 142
  [1, 'sv06.5-40'],   // Genesect SFA 40
  [1, 'sv10-10'],     // Shaymin DRI 10
  [4, 'sv05-144'],    // Buddy-Buddy Poffin TEF 144
  [4, 'me03-81'],     // Poké Pad POR 81
  [4, 'me02-87'],     // Dawn PFL 87
  [4, 'sv10.5w-84'],  // Hilda WHT 84
  [3, 'me02-85'],     // Battle Cage PFL 85
  [2, 'me02-94'],     // Wondrous Patch PFL 94
  [2, 'me01-125'],    // Rare Candy MEG 125
  [3, 'me01-114'],    // Boss's Orders MEG 114 (2, +1 fill)
  [3, 'sv09-151'],    // Lillie's Pearl JTG 151 (2, +1 fill)
  [1, 'sv10-168'],    // Sacred Ash DRI 168
  [1, 'me04-82'],     // Special Red Card CRI 82
  [4, 'me03-88'],     // Telepathic Psychic Energy POR 88
  [2, 'mee-13'],      // Psychic Energy MEE 13
  [1, 'sv08-191'],    // Enriching Energy SSP 191
  [1, 'sv05-161'],    // Mist Energy TEF 161
]);

/** Mega Excadrill ex with Metang (Metal). The list had 57. */
export const EXCADRILL = list([
  [4, 'sv05-114'],    // Metang TEF 114
  [3, 'me05-46'],     // Drilbur PBL 46
  [3, 'sv05-113'],    // Beldum TEF 113
  [2, 'sv10.5b-67'],  // Genesect ex BLK 67
  [2, 'me05-65'],     // Mega Excadrill ex PBL 65
  [1, 'me04-59'],     // Beldum CRI 59
  [1, 'me04-61'],     // Metagross CRI 61
  [1, 'me02.5-142'],  // Fezandipiti ex ASC 142
  [1, 'me03-55'],     // Mega Skarmory ex POR 55
  [1, 'sv10-10'],     // Shaymin DRI 10
  [4, 'sv10-176'],    // Team Rocket's Petrel DRI 176
  [3, 'sv05-144'],    // Buddy-Buddy Poffin TEF 144
  [3, 'sv09-146'],    // Brock's Scouting JTG 146 (2, +1 fill)
  [3, 'me03-76'],     // Judge POR 76 (2, +1 fill)
  [2, 'sv10-178'],    // Team Rocket's Transceiver DRI 178
  [2, 'sv01-186'],    // Pokégear 3.0 SVI 186
  [1, 'me02-91'],     // Jumbo Ice Cream PFL 91
  [1, 'sv10-180'],    // Team Rocket's Watchtower DRI 180
  [1, 'sv10-164'],    // Energy Recycler DRI 164
  [1, 'me01-130'],    // Switch MEG 130
  [2, 'me01-114'],    // Boss's Orders MEG 114 (1, +1 fill)
  [1, 'sv08-185'],    // Precious Trolley SSP 185
  [1, 'sv08-177'],    // Gravity Mountain SSP 177
  [16, 'mee-16'],     // Metal Energy MEE 16
]);

/** Mega Kangaskhan ex with Teal Mask Ogerpon ex (several types, Area Zero Underdepths). The list had 58. */
export const KANGASKHAN_OGERPON = list([
  [4, 'me01-104'],    // Mega Kangaskhan ex MEG 104
  [3, 'me03-62'],     // Meowth ex POR 62
  [2, 'sv06-25'],     // Teal Mask Ogerpon ex TWM 25
  [2, 'sv08-76'],     // Latias ex SSP 76
  [2, 'sv09-56'],     // Lillie's Clefairy ex JTG 56
  [1, 'me02.5-142'],  // Fezandipiti ex ASC 142
  [1, 'sv06-64'],     // Wellspring Mask Ogerpon ex TWM 64
  [1, 'sv08-56'],     // Chien-Pao SSP 56
  [1, 'me06-88'],     // Talonflame ex DLR 88
  [1, 'sv05-123'],    // Raging Bolt ex TEF 123
  [1, 'sv05-25'],     // Iron Leaves ex TEF 25
  [1, 'me02.5-121'],  // Koraidon ex ASC 121
  [4, 'me01-131'],    // Ultra Ball MEG 131
  [4, 'sv07-133'],    // Crispin SCR 133
  [4, 'me01-115'],    // Energy Switch MEG 115
  [3, 'sv07-131'],    // Area Zero Underdepths SCR 131
  [3, 'me01-114'],    // Boss's Orders MEG 114 (2, +1 fill)
  [3, 'sv08-170'],    // Cyrano SSP 170 (2, +1 fill)
  [2, 'me02.5-196'],  // Night Stretcher ASC 196
  [1, 'sv05-145'],    // Ciphermaniac's Codebreaking TEF 145
  [1, 'sv07-135'],    // Glass Trumpet SCR 135
  [1, 'me03-76'],     // Judge POR 76
  [1, 'me04-82'],     // Special Red Card CRI 82
  [6, 'mee-9'],       // Grass Energy MEE 9
  [2, 'mee-13'],      // Psychic Energy MEE 13
  [2, 'mee-14'],      // Fighting Energy MEE 14
  [2, 'mee-12'],      // Lightning Energy MEE 12
  [1, 'mee-11'],      // Water Energy MEE 11
]);

export const DECKS: Record<string, string[]> = {
  dragapult: DRAGAPULT, zoroark: ZOROARK, festival: FESTIVAL, kangaskhanRayquaza: KANGASKHAN_RAYQUAZA,
  alakazam: ALAKAZAM, excadrill: EXCADRILL, kangaskhanOgerpon: KANGASKHAN_OGERPON,
};
