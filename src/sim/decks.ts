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

export const DECKS: Record<string, string[]> = { dragapult: DRAGAPULT, zoroark: ZOROARK };
