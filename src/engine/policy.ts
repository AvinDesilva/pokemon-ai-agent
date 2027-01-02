// "Engine" move policy. Outcome of the agent debate (see docs/ and the debate summary):
//  - B: generate whole turns in a canonical order and score the END-OF-TURN board with labelled terms.
//  - A: attack planner (attacker x attack x target) and hard overrides (missed KO / missed winning KO)
//       that set the label floor and the reason.
//  - C: the opponent's threat is a probability (closed-form odds they hold a gust card), not a flat penalty.
//  - All: when the user did something the engine can't simulate and the engine found nothing better,
//    the turn is "Unrated" rather than "Best": the engine can't claim the turn was right.
// Card facts (HP, attack costs and damage, weakness, retreat, abilities) come from the card database,
// with log-learned facts as a fallback. Effects simulated from card text live in effects.ts.
// Phase 2b (simulated, for both players where it applies): HP from attached Tools and Energy (Hero's Cape, Growing Grass
// Energy), damage boosts from attached cards (Brave Bangle, Maximum Belt, Defiance Band) and from this turn's Trainers
// (Kieran, Black Belt's Training, Premium Power Pro; Gladion's Final Battle only when the user played it, since the engine
// can't check it was the last card in hand), retreat-reducing Tools (Air Balloon, Rescue Board), Crispin, "return to hand"
// attacks (Tuck Tail), and Festival Lead (attacking twice).
// Version 8: attack locks for a turn (Mega Brave, Eon Blade), snipe attacks with no printed damage (Roaring Scream,
// Cruel Arrow) reaching the Bench, Energy Abilities limited to a type or the Bench and their damage counters (Psychic
// Embrace), and "when you evolve, attach Energy from your deck" (Infernal Reign).
// Not simulated yet: Luxurious Cape (its extra Prize card), Tools for classes the card data doesn't record (Ancient,
// Future), Tools that act on the opponent's turn (Rocky Helmet, Survival Brace), and Energy searches that end the turn or
// stop attacks (Misty's Vitality, Geeta). Return-to-hand attacks are read from the log ("moved X's 4 cards to their hand");
// a turn whose return line the replay couldn't read is marked Unrated.

// ENGINE_VERSION and its changelog are written at merge, from src/engine/changes/<slug>.md: a PR leaves them alone
// (docs/engine-versions.md).
/**
 * Bump whenever the policy or the card data changes, so stored human labels can be compared against the engine they were made with.
 * 5: card data from TCGdex instead of pokemon-tcg-data (adds Black Bolt, White Flare and the Energy sets, fixes a few cards'
 *    stage, Prize value and free attack costs; a name with no set id now resolves to its newest main-set printing).
 * 6: the replay reads Adrena-Brain's damage-counter moves (onto the opponent's Pokemon, whatever owner the log names),
 *    Pokemon Checkup's Poison damage, and puts Subjugating Chains' Poison on the Pokemon that came up; a turn's review
 *    ends before Checkup.
 * 7: the replay reads heal lines (Jumbo Ice Cream) and Tuck Tail's return to the hand, and a card Night Stretcher takes
 *    from the discard pile leaves the discard pile.
 * 8: attacks locked for a turn ("During your next turn, this Pokémon can't use Mega Brave") aren't planned on that turn,
 *    by either player; snipe attacks with no printed damage (Roaring Scream, Cruel Arrow) do their damage, and reach the
 *    Bench without a gust; a Prize card taken during a turn isn't usable earlier in it; Psychic Embrace and other
 *    Energy Abilities limited to one type (or to the Bench), with their damage counters; Infernal Reign and other
 *    "when you evolve, attach Energy from your deck" Abilities.
 * 9: board fixes from two AI reviews. With two same-named Pokemon (two Mega Absol ex, two Munkidori) the replay now puts
 *    Energy on the copy later lines prove had it (the cards listed when one is Knocked Out; a second Adrena-Brain that
 *    turn; an attack the switched-in copy couldn't pay for). Risky Ruins' damage counters go on the Pokemon just benched
 *    whatever owner the log names; Special Red Card's and Great Haul Net's lines no longer throw the hand count off; and
 *    "prevent all damage from attacks done to this Pokémon" (Chaos Crawler, also through Memory Helix) is kept on the
 *    board. The log check lists each correction.
 * 10: engine lines from the same reviews. Search cards (Team Rocket's Transceiver -> Petrel -> a card the engine uses),
 *    from the deck list or, without one, the user's cards seen in the game. Energy Switch from any Pokemon to any other.
 *    Kaleidowaltz spreads "just enough" Energy (one to each Ability that needs it, what each attacker lacks). Adrena-Brain
 *    also aims at Benched Pokemon for free damage, two Munkidori may pick different targets, and a Prize Energy taken by
 *    a Knock Out before the attack can switch on another Munkidori. A Knock Out of their Active before the attack brings
 *    up a new one. Attacks don't hit a Pokemon shielded by Chaos Crawler (a Knock Out by effect still works), and Mew ex
 *    can use its Bench's attacks (Memory Helix). Scoring: Energy counts only where its Pokemon can use it; readiness
 *    weighs attacks by damage; a winning line scores only the win; a no-attack switch into a bigger, unready Prize is
 *    dropped; listed alternatives that skip Prizes the best line takes are left out; the look-ahead shortlist is 12
 *    distinct plans. A disruption Item shuffled away by the user's own Lillie's Determination is noted.
 * 11: fairness fixes (docs/engine-evaluation-roadmap.md, Phase A). A turn is judged only on HP limits the log showed
 *    before it. The look-ahead's chance of drawing a gust for next turn is the turn's one draw from the user's unseen
 *    cards (and any hand cards the log never named), not a flat 15%; a line's own hand shuffle (Judge) counts its draws.
 *    The paste screen now requires a deck list (without one, the cards the game showed stand in). After a deck search,
 *    the Prize cards it showed (named when taken later) leave the cards the user can search for or draw. The missed-KO
 *    minimum label holds only when the Knock Out wins, removes their only Pokemon ready to attack, or beats the user's
 *    line by more than a Good gap; a line that trails the best only on Prize cards is still listed. format.ts holds the
 *    format's rules and card lists (one Supporter a turn, ACE SPEC, gusts). New notes: a Knock Out that turns on their
 *    Unfair Stamp, Special Red Card, Briar or Counter Catcher, where the user's line and the engine's differ; and, with
 *    a saved deck list, a discard of the last copy the user could still get of a card their game needs.
 * 12: weight fitting (Phase B). No label changes. Each line keeps the unweighted values of ADDED terms (new terms that
 *    start at weight 0) in `raw`, with their weighted sum in Terms.added, so tuning.ts can fit them additively with sign
 *    limits and a prior toward 0. The win chart gains an intercept, a went-first flag and a late-game Prize-lead term,
 *    all at 0, which winfit.ts (Stats → "Fit the win chart") fits to saved games' results and checks on later games.
 * 13: the opponent's card counts (Phase C, decks.ts). Their deck type, named only from the Pokemon they had shown before
 *    the turn, sets how many gusts and Energy of each type they play (from Limitless lists); what is left is that count
 *    less the copies visible now, and zero means zero. Without a deck type the old defaults hold (about 3 gusts and 12
 *    Energy). Cards the log showed them taking into their hand (a search names them; so would a revealed hand) count as
 *    held: a known Boss's Orders makes their gust certain. Their next attachment is the Energy their attacker's best
 *    attack lacks, at the odds they hold one (no longer a flat 85%; Dragon Pokemon such as Dragapult ex used to get a
 *    Colorless Energy), and none once that Energy has run out, which can leave them no Pokemon ready to attack. Claw of
 *    Darkness chooses its discard among the cards they were known to hold, by how much it weakens their next turn, with a
 *    note when the user's choice did less (when the log doesn't name the card taken, the user's line gets the best one).
 *    An Ability that attaches Energy from the hand (Teal Dance) needs an Energy card of its own. In a swapped review (the
 *    log's exporter is the opponent) only the hand cards the user saw (revealed searches, cards back from play) count,
 *    and their Prize cards no longer count as shown. A revealed hand is the whole hand.
 * 14: the replay reads a card whose name has its own "'s" (Ethan's Ho-Oh ex) as that card when the line names no
 *    owner (Golden Flame's Energy was lost before), Ruler's Roar's "shuffled their cards", and trainingcourt.app's Prize
 *    count lines (the turn's draw is found past them, so the review starts after it).
 * 15: the replay reads "put a damage counter on" (one counter: Froslass's Freezing Shroud, Munkidori), and fullbench.gg
 *    replays get their own reader (fullbenchReader.ts) for the lines fullbench words its own way.
 * 16: far fewer Unrated turns (302 -> under 20 of 992 on the fullbench test games). Abilities, attacks and Trainers that
 *    only draw, search, look at the deck or discard from the hand (Run Errand, Flip the Script, Recon Directive) no longer
 *    blind a turn: an engine line can use what they found, as with a draw Supporter. Energy acceleration in its common
 *    wordings (effects.ts energyAccel: Wondrous Patch, Sinister Surge, Metal Maker, Golden Flame, Electric Streamer,
 *    Janine's Secret Art, Misty's Vitality as a line that can't attack), Cursed Blast and Mortal Shuriken, Powerful Hand
 *    (2 counters per card in hand), Abyss Eye, N's Plan, Wally's Compassion, Teleporter (a switch), Heave-Ho Catcher (a
 *    gust with the evolution), Enriching Melody, Overflowing Wishes, Gormandizer, Slight Shift, Expelling Tornado, Matcha
 *    Spin, and Seek Inspiration (engine lines get the damage the user's copy did). Festival Lead's Ability line and snipes
 *    logged with no damage line no longer blind a turn. With no set ids (fullbench), a name resolves to the printing that
 *    has the attacks and Abilities the log used it for (Metang with Metal Maker). Labels move: most of the old Unrated
 *    turns become Best, and turns that were capped at Inaccuracy because of an Ability the engine couldn't simulate can now
 *    be Mistakes.
 * 17: Phantom Dive's "put 6 damage counters on your opponent's Benched Pokémon in any way you like" (and Hollow Hands,
 *    Hex Hurl) is planned: one line per placement (each set of Pokemon the counters Knock Out together, all on one of the
 *    three where they weigh most, an even split between two). The look-ahead's follow-up counts the damage counters the
 *    user's Adrena-Brain can move next turn (Munkidori that already has its Darkness Energy), on the attack's target or
 *    alone. The follow-up's Knock Out on their Active counts only if it stays there: with no attack worth making they may
 *    retreat (the Energy, one more attachment, or no Retreat Cost) or play a switching card, and then only a gust reaches
 *    it (not after a Knock Out this turn: the Pokemon they promote is already their pick).
 *    Seek Inspiration (Slowking) is an attack drawn from the deck: each Pokemon without a Rule Box among their unknown
 *    cards, by its copies left, lends its strongest attack (Destined Fight Knocks Out the defender), and the opponent's
 *    reply and threat weigh each outcome by its odds; the review rates a turn that used it when the log names the copy.
 *    Their hand disruption next turn (Judge; Unfair Stamp only after the line's Knock Out) can take away a gust the user
 *    holds: the follow-up's gust odds mix keeping it with redrawing one.
 *    The follow-up's Knock Out no longer counts the target's damage twice (pressure now and the Knock Out).
 * 18: the board keeps Energy and Tools on the right Pokemon more often (from the fullbench board check): a discard the card
 *    text takes from the hand or the top of the deck (Mortal Shuriken, Hammer-lanche) leaves the Pokemon's Energy alone;
 *    Energy put back in the hand or deck (Ninja Spinner, Wally's Compassion, Torrential Pump) comes off the Pokemon; a
 *    retreat cost or a Knock Out list comes off the copy that holds those cards; a copied attack (Genome Hacking) reads the
 *    text of the card it came from. A board where the log never said which of two unlike same-named copies got something
 *    is marked uncertain (TurnReview.uncertain): the review says so, and the training sets leave it out. An Energy that
 *    could be on either of two Benched copies is replayed on each: a later line only one world explains settles it. An
 *    Ability that attaches "to this Pokémon" (Teal Dance) attaches to the copy that used it.
 *    Only a copy in play since before the turn can evolve; which of several did is settled the same way. Also: Crashing
 *    Headbutt's discard from the opponent's deck, Expelling Tornado, Scoop Up Cyclone, Ruler's Roar (the copy just
 *    played), Sinister Surge's counters (the Pokemon it attached to), and a retreat cost the discard pile already ends
 *    with. Where Energy Switch took its Energy from, which copy took a Benched hit and which copy used an Ability that acts
 *    on itself are guesses too; and a copy whose twin left play stays uncertain. An uncertain turn is reviewed again on
 *    every board the doubt allows (worlds.ts): when they all give the same rating and best line the review says so, and
 *    when the training row is the same too the turn is trained on after all. Every other pick among unlike copies (which
 *    copy moved up to the Active Spot, used an Ability, took a Benched hit, gave up Energy Switch's Energy, or a line named
 *    by name alone) is replayed on each other copy too, judged only by lines about that Pokemon's family.
 * 19: review fixes to 17. A disruption that lets the user choose what to
 *    keep (Xerosic's Machinations) no longer takes away the gust they hold. Destined Fight drawn by Seek Inspiration
 *    gives the user the Prize card for the attacker it Knocks Out too (threat, reply and follow-up net it off; nothing
 *    comes back when it wins them the game). "Their Active may leave" applies whenever it stood in front this turn, told
 *    by the Pokemon put in after a Knock Out, not by any Prize card taken. Unfair Stamp's odds are weighted by the line's
 *    chance of a Knock Out (SimBoard.koOdds), not switched on by any expected Prize card.
 * 20 (PR #51): a Knock Out on a side's last Pokemon in play wins the game whatever the Prize cards: the line's own Knock
 *    Out, and their reply on the user's board (fixed until they attack). Not the user's follow-up: they may Bench more
 *    first. A Destined Fight trade of both sides' last Pokemon is a tie.
 * 21: Abilities that move Energy between your own Pokemon as often as you like (Solar Transfer, Wash Out, Fire Off,
 *    Bubble Gathering) are simulated: lines gather that Energy onto one Pokemon (all of it, or just enough for the
 *    Active's attack), and a turn that used one is no longer unrated for it.
 * 22: Punk Up (Marnie's Grimmsnarl ex) is simulated like Infernal Reign: its Energy from the deck, onto
 *    Marnie's Pokemon only, so turns that used it are no longer Unrated. The defender's own Abilities count in the damage
 *    and Knock Out odds: no damage from the attackers they block (Mysterious Rock Inn against Pokemon ex, Armor Tail,
 *    Well-Baked Body), N less a hit (Bronze Body, Diamond Coat), and from full HP a hit leaves it at 10 HP (Sturdy,
 *    Resolute Heart). Team Rocket's Watchtower switches them off where it applies.
 * 23: card data: Weakness and Resistance for the Black Bolt and White Flare Pokemon (the TCGdex data left them out, so
 *    damage against Genesect ex, Zekrom ex and the rest ignored them). The reader puts counters an attack can only
 *    place on the Bench (Phantom Dive) on the Benched copy when a same-named copy is Active. Both found by the
 *    simulator rules check (src/sim/replayCheck.ts). Also found by it: Risky Ruins on a second same-named Benched
 *    Pokemon hit the first copy; "1 counter on Dreepy", then "5 on Dreepy" in one Phantom Dive are two copies; card
 *    names with a doubled space matched nothing; 36 older-set cards real decks use were missing from the card data
 *    (scripts/import-legacy-ptcg.mjs). Known TCG Live bugs: a board where TCG Live dealt damage the card rules forbid
 *    (Poison on a Pokemon with Energy under Festival Grounds) keeps the log's damage but is flagged (Snapshot.liveBug,
 *    TurnReview.liveBug): the review says so and training leaves it out, since the tool is practice for real-life play.
 *    Missed Knock Outs the rules check traced: counters moved onto one of two same-named Pokemon (Adrena-Brain) were put
 *    on the first copy with no doubt flagged (now a pick a later line settles; a Knock Out with less damage than the HP
 *    counts against the pick); Energy an attack discards from the player's Pokemon, listed under a Pokemon that didn't
 *    have it, comes off the one that did (Bellowing Thunder).
 * 24 (23 is the simulator rules check, PR #59): the look-ahead's follow-up counts next turn's outs, not just a gust
 *    (Outs; docs/turn-order-and-resources-plan.md, Part 2). From the hand each line keeps and the deck it leaves (less
 *    what it searched out), plus next turn's draws: the Energy the attack is missing, by type, instead of one more Energy
 *    of any kind for sure; a switching card to bring a Benched attacker up when the Active can't retreat (instead of an
 *    even chance); the Evolution card (or the Stage 2 and Rare Candy); and a draw Supporter, whose draws count in those
 *    outs. A held card counts only as far as it survives their hand disruption, as the held gust did. A line's own
 *    Judge-style shuffle redraws them all. A Special Energy held or left in the deck counts as an attachment, and a
 *    switching Ability in play (Subjugating Chains) brings a Benched attacker up. The hand a line keeps is the user's real
 *    end-of-turn hand, adjusted by how the line's board and Trainers differ (the old gust odds read `res` less the line's
 *    Trainers, which kept both a draw Supporter's shuffled-away hand and what it drew). Without a saved deck list, the
 *    unknown cards the game never showed are taken to be like the shown ones (withUnshown). The last copies of needed
 *    cards the user's line discards are a new term, `retention`, at weight 0. Labels move on 70 of 992 engine-test turns.
 * 25 (23 is PR #59's, 24 the next-turn outs, PR #64): the order check
 *    (order.ts, plan Part 1 step 2). Each turn step is tagged commit, reveal or mixed; where a commitment sits next to a
 *    random draw, both orders are scored over sampled draws from the deck list (or a guessed one), deepening until the
 *    verdict holds. It fills TurnReview.order only when asked for (scripts, the app's background worker), and its
 *    notes stay hidden until the agreement gate passes (ORDER.ship). Labels don't change.
 * 26 (23 is the simulator rules check, 24 the next-turn outs, 25 the order check): the TCG Live reader reads "- Me chose Do the Wave", the line TCG
 *    Live prints under Festival Lead (and Seek Inspiration, Night Joker) for the attack picked. Only the fullbench reader
 *    read it before, so a pasted TCG Live game's Festival Lead turns came back Unrated. A "chose" line naming no attack
 *    or Ability is still unread.
 *    The promote check (promoteCheck): after the user's Active is Knocked Out on the opponent's turn, each other Benched
 *    Pokemon that could attack gets the next turn reviewed again from the Active Spot, without that turn's draw. A choice
 *    better by more than a Good gap is a note on the turn and TurnReview.promote; the turn's label doesn't change. It is
 *    skipped when the chosen Pokemon could step aside at no cost beyond its own Energy (a switching card, a payable or
 *    free retreat), where the review's own lines already cover it.
 * 27 (PR 67, 2026-12-11; from Avin's TCG Live Paralysis game, src/sample/realLogParalysis.txt): card ids with a
 *    suffix ("(me6_34_ph) Rotom") are stripped like the others; before, the name kept the id and the card data didn't
 *    find it. Special Conditions: Poisoned and Burned are markers (Mon.markers) beside Asleep, Confused or Paralyzed
 *    (Mon.status), so Paralysis no longer wipes Poison and its Checkup damage. Paralysis ends at the Checkup after its
 *    owner's next turn (TCG Live writes no line for it), and "is no longer Asleep" lines are read (statusEnd).
 * 28 (2026-12-12; from Avin's TCG Live game src/sample/realLogJudgeDraws.txt): a line plays a card only once the user
 *    holds it (drawOrder.ts). A line is built from every card the user could use this turn, the cards their own draws
 *    and searches found included, and its steps came grouped by kind, so a Teal Mask Ogerpon ex that only the user's
 *    Judge drew was benched in the first step, as if it had been in hand all along. Each line is now put in an order the
 *    user could play: a step waits for the cards it plays and the Pokemon it names, and the draws it relies on are written
 *    in where they happen ("Judge; you get A, B, C, D (your hand went into your deck first)", "...Teal Dance (...); you
 *    get X"). A draw brings what it brought in the turn, since that is what the user saw when they made it. A card a hand
 *    shuffle sends away is played before it or not at all. A line that uses a draw it never makes (an Ability's draw
 *    without the Ability, a Supporter's draws while it plays another Supporter, what a Precious Trolley found when the
 *    Petrel that found the Trolley isn't played) is dropped. A draw that takes its own Pokémon out of play (Run Away Draw)
 *    isn't one the lines can make, so a turn whose only better lines used it can come out Unrated (the engine doesn't
 *    simulate it). The mat's hand follows the written-in draws. A Judge or Item written in for its draw counts as played
 *    (its disruption is scored, the hand kept for next turn drops it), and any other disruption card must still be in
 *    hand after the line's hand shuffles. Iono and N count as hand resets; Professor's Research sends the hand to the
 *    discard pile; Amarys is no reset.
 * 29 (2026-12-12; the cards of Avin's two Ogerpon / Mega Venusaur ex lists, checked card by card): under Forest of
 *    Vitality a Grass Pokemon played or evolved this turn may evolve into a Grass Pokemon (engine lines, lower stages
 *    first, so Bulbasaur > Ivysaur > Mega Venusaur ex in one turn; the replay's pick of which copy evolved too). Retreat
 *    Costs are paid by the Energy provided, so under Wild Growth a Basic Grass Energy pays 2 (the engine's retreats, the
 *    opponent's escape odds, the next-turn switch odds). "For each Grass Energy attached to this Pokemon" counts that type
 *    only, boosted Energy twice (Giant Bouquet, Bug's Cannon). Jewel Breaker's 230 against a Tera Pokemon (Tera listed by
 *    name, effects.ts isTera). Jungle Dump's heal and Wood Hammer's recoil apply to the engine's own attacker. Growl and
 *    Bind Down put their effect on the Defending Pokemon (Mon.weak, Mon.noRetreat) in the replay and on engine lines, and
 *    the look-ahead reads them for that Pokemon's next turn (AttackCtx.attackSeq); a turn that used them is no longer
 *    blind. Push Down on an engine line sends the Defending Pokemon to the Bench and brings up their Benched Pokemon with
 *    the most Energy. Lillie's Determination counts 8 cards at 6 Prize cards. Scoop Up Cyclone is read from the log
 *    ("moved ... to their hand") instead of blinding the turn. Not done: engine lines don't play a Stadium (Forest of
 *    Vitality) from hand, or use Growl / Bind Down / Scoop Up Cyclone themselves.
 * 30 (2026-12-12; from Avin's report, src/sample/realLogJudgeDraws.txt and fullbench game 75IVzACpFM5DIfIy): a turn the
 *    opponent's concession cut short isn't reviewed (cutShortByConcession). When they conceded before the user attacked
 *    or ended the turn, the user never finished it, and the engine marked it a Mistake for the attack it never got to
 *    make. A turn that attacked and then saw the concession (after its Knock Out) is still reviewed, as is a turn the
 *    user conceded themselves.
 * 31 (2026-12-15; from Avin's report on a Dragapult ex game, turn 4): an Ability that searches the deck for a Trainer
 *    when its Pokemon is benched from the hand (effects.ts benchTutor: Meowth ex's Last-Ditch Catch) is used by the
 *    engine's lines. Before, a line benched Meowth ex as a plain Basic and never searched. Now a line that benches it
 *    either searches for a Supporter it plays this turn (searchVariants, like Team Rocket's Petrel; the found Supporter
 *    still needs the turn's Supporter play) or, failing that, takes the Supporter worth most next turn (a gust first)
 *    into the hand it keeps, out of the deck for next turn's outs. The search is written in right after "Bench Meowth
 *    ex" ("Meowth ex: Last-Ditch Catch; you get Boss's Orders"). When the user used Last-Ditch Catch themselves, what
 *    they found is already among the turn's cards, and orderLine now writes their search in right after the line
 *    benches Meowth ex. Only one "Last-Ditch" Ability a turn. Next turn's outs
 *    (outsFor) count a Meowth ex kept in hand, with room on the Bench, as holding a Supporter left in the deck (a gust, a
 *    draw Supporter), so a line that keeps it for next turn isn't scored below one that spends it now; not after a hand
 *    shuffle, which sends it into the deck.
 * 32 (2026-12-16; docs/draw-supporter-plan.md): draw Supporters (Lillie's
 *    Determination, Professor's Research, Iono, Judge) are valued by every hand they could draw, never the one they did
 *    (drawCheck.ts, checkDrawSupporters). For each draw Supporter the turn could play (held, or fetched by Meowth ex's
 *    Last-Ditch Catch), 16 hands are sampled from the saved or guessed deck list less what the player could see, the best
 *    finish of the turn is found for each, and the average is the Supporter's value. A Supporter whose cost takes the hand
 *    (Research, Lillie's, Iono) may follow a few blind commitments (bench, attach, evolve, retreat, Rare Candy). Where the
 *    player played one, the turn is judged at that moment in two parts: the choice before the draw (its average against
 *    the same Supporter after other placements, another draw Supporter, or a play without one that takes more Prize
 *    cards; the score has no term for the extra cards a draw gives beyond next turn's outs, so a quiet turn can't mark a
 *    draw down), and the finish after it on the real hand (the best line that played it too). The worse of the two is
 *    the turn's gap. Where they played none, a draw Supporter worth more than their line raises the gap. Like the order
 *    check it is slow, so it runs only when asked (ReviewOptions.draw): the app's background worker, whose result now
 *    replaces the turn's label, gap, plan and notes when it finishes, and scripts/draw-check.ts. The first pass's labels
 *    don't change.
 * 33 (2026-12-17): which of several same-named copies a log line meant (game.ts, replayOnce; TCG Live names no copy,
 *    only the spot). Teal Dance's Energy goes on a copy that hadn't used it this turn in the spot the line names: it
 *    used to go on any copy, so the Active could take a Benched copy's Energy. A retreat cost comes off the copy that
 *    retreated, not the first copy holding that Energy. Scoop Up Cyclone takes the copy whose cards are exactly the
 *    list, and the Active only when another Pokémon moves up on the next line. An attachment "in the Active Spot" with
 *    no such Active, and a damage breakdown's "N attached Energy" the board doesn't give (Myriad Leaf Shower counts both
 *    Active Pokémon), count against the board's picks, so the replay tries the other copies; a breakdown still off
 *    after that takes the missing Energy from the other copies and leaves the turn's board uncertain.
 * 34 (2026-12-17; after 33, PR #81): fewer turns left out as "Board uncertain" (worlds.ts). The other boards an
 *    uncertain turn is checked on drop those that are the replay's own board, or another one, with like Benched copies
 *    trading cards and damage, at the turn's start and its end (the Bench has no order; when a copy came into play or
 *    used an Ability before this turn is all one), and those that the turn's own damage breakdowns rule out ("N
 *    attached Energy" for Myriad Leaf Shower). A turn with no other board left is sure after all: trained on, and
 *    marked so in the app's first pass too (no re-review needed). The app's background job (orderCheckGame) now runs
 *    the re-reviews for the other uncertain turns, so their note says when the rating and best line hold either way.
 *    A turn whose boards all give the same rating and best line is trained on too, even when the training row differs
 *    (sameEitherWay 'review'; its row is the replay's board; trainable). No label changes.
 * 35 (2026-12-19; after 34, PR #82): an uncertain turn whose possible boards give different ratings is rated by the mean
 *    of the boards' gaps (worlds.ts, rateOverBoards; each board counted alike, the replay's own included), not by the
 *    replay's board alone. The label is the mean gap's band, kept between the best and the worst board's own labels (a
 *    missed KO's floor that holds on every board still holds); the best line shown is still the replay board's, and
 *    TurnReview.boards keeps each board's label for the note ("Rated on 3 possible boards (Good on 2, Mistake on 1)"),
 *    and the reason starts by saying the rating is the average. When another board can't be rated, the replay board's
 *    rating stands and the note says so (TurnReview.boardUnrated).
 *    Such a turn still isn't trained on. The worlds check now reviews every board instead of stopping at the first
 *    that disagrees. In the app the averaged rating comes from the background job (orderCheckGame), which replaces the
 *    first pass's label like the draw check's does. Not over a draw-check verdict (the other boards were reviewed
 *    without the check); after such a verdict the uncertain note no longer says the rating holds on every board, since
 *    that was checked against the first pass's rating only.
 * 36 (2026-12-19): the reader takes the lines the 2026-12-19 fullbench crawl left unread (1,087 lines in the Standard
 *    games). TCG Live wording, seen in pasted logs too: "Effects of Phantom Dive did not affect X." and "X cannot be
 *    affected by Special Conditions." (nothing happens), "X revealed 2 cards." (Weaponized Swords; nothing moves).
 *    fullbench's own wording (fullbenchReader.ts): "was healed for N damage", "placed N damage counters on", Night
 *    Stretcher's "moved Basic Grass Energy to their hand." with no owner, "used Academy at Night." / "used Dudunsparce.",
 *    "'s effect was triggered.", "has recovered from all Special Conditions.", and lines where nothing happens (Tera
 *    effect, Prize cards shuffled, VSTAR Power used, "was not healed", "7 cards were drawn."). The replay puts the
 *    Pokémon Transformation Tome brings from the discard pile (or Ditto from the deck) in the other one's place with its
 *    attached cards and damage, takes the second Transformation Tome out of the hand, and starts both boards over with 1
 *    Prize card each at "Entering Sudden Death.".
 * 37 (2026-12-24, PR #120): the engine takes the user's Prize cards as known only after a card that searches the whole
 *    deck, read from the card's text. Before, it also counted cards that only draw or look at the top of the deck (Teal
 *    Dance, Recon Directive, Bug Catching Set), so it used Prizes the player couldn't have known, and it missed some
 *    searches (Hilda, Cyrano, Talon Hunt, Fan Call). A new set of Prizes (Redeemable Ticket, Team Rocket's Bother-Bot,
 *    a card put into the Prizes, Sudden Death) now needs its own search, and Prizes taken from a later set don't count
 *    as known in an earlier one. The replay's search dots and the Prize check use the same rule.
 * 38 (2026-12-24, PR #121): a line that benched Meowth ex, found a card to hold with Last-Ditch Catch (Boss's Orders)
 *    and then played a Supporter that shuffles or discards the hand (Lillie's Determination, Professor's Research) was
 *    scored as still holding that card next turn. Now, if the line benches another Meowth ex after its last such draw,
 *    the search is made then and the card is held; otherwise the line makes no search and doesn't count the card as
 *    held.
 * 39 (2026-12-24, PR #124): when the player searched out a card (Last-Ditch Catch, Poké Pad, Fighting Gong) and a
 *    suggested line makes that search before a Supporter that shuffles or discards the hand, the line was still scored
 *    as holding the card next turn, because the player's real hand did. The card no longer counts as held; after a
 *    shuffle it counts as back in the deck, unless the line played it and it left play. A copy from a Prize card or an
 *    attack still counts as held.
 * 40 (2026-12-24, PR #131): the hand a suggested line keeps for next turn is now worked out in one place (drawOrder.ts,
 *    lineHand), by following the line's own steps from the hand at the start of the turn. Before, it started from the
 *    player's real hand at the end of their turn and adjusted it for how the two boards differ, so a line could still
 *    hold a card it had played and lost because the player's copy stayed in play: Energy paid to retreat, a Dusclops
 *    Knocked Out by its own Cursed Blast. It could also hold what the player drew in a way the line never did: with an
 *    Ability whose Pokémon the line doesn't bench (Flip the Script) or that shuffles its Pokémon away (Run Away Draw),
 *    with a different attack (Talon Hunt), or from more Prize cards than the line takes. And a line that plays another
 *    Supporter now keeps the hand the player's Lillie's Determination shuffled away, and its deck keeps what that drew.
 *    The player's other draws that a line doesn't show still count as made after its plays, unless the line already
 *    played another Supporter, the draw came before a hand shuffle the line shows, or it took back a card (Night
 *    Stretcher) that isn't in the line's own discard pile. A line can't be built on a second Supporter or on such a
 *    card either. Special Red Card no longer counts as shuffling the player's own hand. A line can attach Energy that
 *    Wally's Compassion returned to the hand, and can't play a disruption card that only a draw it doesn't show would
 *    find.
 * 41 (2026-12-24, PR #136): an attack with a flat bonus ("this attack does 80 more damage") no longer adds its printed
 *    damage again for every Energy or Benched Pokémon its text mentions. Ninja Spinner did 360 with two Water Energy
 *    and 480 with three; it does 120, or 200 when a Water Energy goes back to the hand, and a line that takes the bonus
 *    loses that Energy. Chrono Burst and Jungle Whip give up all their Energy for theirs, so a line only does it for a
 *    better chance of a Knock Out. Bonuses for damage counters on the attacker's own Bench (Dusk Raid, Proud Fangs,
 *    Lightning Rampage, Revenge Buster, Raging Cannon) or an Energy there (Shadowy Whip) count only when they are
 *    there.
 * 42 (2026-12-25, PR #140): an attack that stops the opponent playing Items on their next turn (Budew's Itchy Pollen)
 *    scores 100 points when that turn is their 4th or earlier, and nothing later; one that needs a coin flip scores
 *    half. The value was measured with the simulator's bots (docs/item-lock-value.md): the lock adds about 0.4 of what
 *    a Prize card does. It scored only its 10 damage before, so lines that retreated Budew looked free. The engine also
 *    plans Itchy Pollen when its damage is stopped, for example by Grass Resistance. A line no longer attacks with an
 *    Asleep or Paralyzed Pokémon.
 * 43 (2026-12-25, PR #143): "If <condition>, this attack does N more damage" is now counted when the board shows the
 *    condition: the defender (a Pokémon ex, an Evolution, a type, damage counters, a Special Condition, its Retreat
 *    Cost, Tool or Resistance), the attacker (damage, Tool, Energy, extra Energy, moved up from the Bench or evolved
 *    this turn), Prize cards, the attacker's Bench, a Stadium, the discard pile, and a Knock Out last turn. Gale
 *    Thrust, Maximum Drilling and Mortal Crunch now do their full damage, for both sides. Metallic Hammer and Riotous
 *    Blasting can discard their Energy for the bonus. An attack whose damage isn't affected by Weakness no longer
 *    doubles. Coin flips are still left at the printed damage.
 * 44 (2026-12-25, PR #148): Dynamic Blaze's line now discards the attacker's Energy when its bonus applies. "Knocked
 *    Out by damage from an attack" now needs an attack, so a Knock Out by damage counters, an Ability or a Pokémon
 *    Checkup no longer turns Retaliate and its kin on. A line discards Metallic Hammer's Energy only for a better
 *    chance of a Knock Out.
 * 45 (2026-12-25, PR #147): an attack's damage seen later in the log no longer reaches back into earlier turns: a turn
 *    reads only the hits made before it ended. Attacks whose damage counts cards in play or in a hand are worked out
 *    from the board instead, for both sides: Energy discarded from the board (Voltaic Hammer, Bellowing Thunder,
 *    Erasure Ball), where a line gives up the fewest cards that Knock Out, or all of them when none do; Energy across a
 *    side (Storm Emerald); Pokémon in play (Rumbling Bees, Rocket Rush, Tenacious Tail); damage counters on the Bench
 *    (Raging Curse); and the cards in a hand (Resentful Refrain). The opponent's next turn also counts Buddy Boost and
 *    Pyro Dance (a Basic Energy of either type, or one of each, from the hand), by the odds they hold the cards, and
 *    tries each number of Energy cards their Abilities could add, not just all or none.
 * 46 (2026-12-25, PR #154): The opponent's reply and next-turn threats now count "Knocked Out by damage from an attack"
 *    bonuses (Retaliate, Vengeful Fang) after a line Knocks Out their Pokémon by damage, and bonuses that read a
 *    discard pile. Your own follow-up turn counts them the same way. Discard piles are read as they stood when the turn
 *    started.
 * 47 (2026-12-25, PR #153): without a saved deck list, the cards a line can search for and next turn's odds come from
 *    the player's cards shown by the end of that turn, not from everything the whole game went on to show. A turn is no
 *    longer marked down for not searching out a card that first appears later. With a saved deck list nothing changes.
 *    Known limit: without a deck list, a line can search only for a copy that was shown by then and is now out of view
 *    (a second copy of a Basic, when only the one in play was ever shown, can't be found), so some real missed searches
 *    go unmarked.
 * 48 (2026-12-26, PR #157): a suggested line could play a card the player only drew later in the turn: "Trade, then
 *    Boss's Orders" before anyone knew that Trade would find it, so a turn could be a Mistake for not being lucky. The
 *    turn is now cut at each random reveal (a draw, a look at the top of the deck, a search a coin decides, a Prize
 *    card taken before the attack). Lines start from the real board and hand at each of those moments, with the
 *    Supporter, Energy attachment, retreat and Abilities already used gone, and may hold only the cards in hand then
 *    and what their own searches find. A line that starts partway says so: "After your second Trade, holding Judge".
 *    Some labels get harsher too: a line the player could really have played after a draw used to be lost behind one
 *    that couldn't be played. Also fixed: Energy attached from the deck or the discard pile by an Ability (Ruler's
 *    Roar, Dynamotor) and a Pokémon evolved straight from the deck (Salvatore) no longer count as cards held from the
 *    start of the turn. An attack that counts the hand (Powerful Hand) counts the hand of that moment, not the cards a
 *    later draw brought. The draw and order checks no longer use an Ability again that the turn had already used. The
 *    replay fixes the same reading of the log: a Stadium used for its effect (Grand Tree) isn't paid from the hand a
 *    second time, a Pokémon it evolves comes from the deck, and a Prize card is held only once it is taken, also when
 *    other lines stand between the two in the log.
 * 49 (2026-12-26, PR #159): the look-ahead gave next turn one drawn card, plus a draw Supporter's, however many draw
 *    Abilities a line kept in play, so keeping an N's Zoroark ex or a Dudunsparce was worth nothing for what it finds.
 *    The odds of next turn's Boss's Orders, switch, Energy and Evolution cards now count the draws of the Abilities
 *    still in play after the opponent's reply, read from the card text: from the Active Spot only (Run Errand), at the
 *    price of a card (Trade) or an Energy (Teal Dance, Lunar Cycle), up to a hand size, one use a turn for all copies,
 *    and only after a Knock Out (Flip the Script). An Item that finds the Energy (Fighting Gong, Night Stretcher) can
 *    pay for it. The draws also count when the hand is shuffled away first, and they count for Boss's Orders, because
 *    an Ability doesn't use up the Supporter. A Pokémon the player put back into the deck this turn to draw (Run Away
 *    Draw) brings nothing for a line that keeps it, so nobody is marked down for what that draw missed. Also fixed: a
 *    hand that an attack counts (Powerful Hand) loses the Energy an Ability attached from it (Teal Dance, Electric
 *    Streamer) and gains the card drawn for it (Teal Dance).
 * 50 (2026-12-26, PR #161): the background draw check valued only draw Supporters, so a turn with a Trade or a Run
 *    Errand was still compared, with the cards it really drew, against lines from before the draw. Each draw an Ability
 *    or an Item makes is now judged before its cards are known: the choice is worth the average, over sampled hands, of
 *    the best finish after it, and it costs points only when another choice does better over the same hands (another
 *    card for Trade's discard, other cards placed before it, the draw before the Supporter, or a play without the draw
 *    that takes more Prize cards, from just before it or from where that part of the turn began). What the player did
 *    after the last draw is judged on the real hand. The other choice is picked on one set of hands and scored on
 *    another, and a gap too close to a label's boundary to call gets the milder label. The note names the odds of the
 *    card that helps most ("Trade: draw 2 (finds Boss's Orders 19% of the time)"). A draw of cards the player had put
 *    on top of the deck (Ciphermaniac's Codebreaking) isn't judged this way. It needs a deck list, as the draw check
 *    did; the first review's labels don't change.
 * 51 (2026-12-26, PR #162): Ignition Energy is discarded at the end of the turn, so a line that attaches it gets
 *    nothing for next turn: no ready attacker, no Energy in play. On an Evolution Pokémon it provides 3 Colorless
 *    Energy, so one pays for Talonflame ex's Talon Hunt; it counted as 1 everywhere, and the engine never offered that
 *    attack. Attack costs, Retreat Costs, attacks that count attached Energy and the replay's check of which copy could
 *    attack all count it the same way (energyOn in cards.ts). The discard is applied to the player's own board and the
 *    engine's lines alike. Cards placed before a draw, partway through the turn, keep it: the attack after the draw can
 *    still use it.
 * 52 (2026-12-26, PR #163): a Special Energy counted as 1 Colorless Energy (Ignition Energy aside), so the engine never
 *    saw the attacks it pays for. Now its text is read: Neo Upper Energy provides 2 of any type on a Stage 2 Pokémon,
 *    Prism Energy any type on a Basic, Legacy and Luminous Energy any type (Luminous only while it is the sole Special
 *    Energy), Team Rocket's Energy 2 in any mix of Psychic and Darkness, Double Turbo Energy 2 Colorless, and the typed
 *    ones (Growing Grass, Voltaic Lightning, Telepathic Psychic...) their type. It counts for attack and Retreat Costs,
 *    for attacks and Abilities that count or need a type of Energy (Ninja Spinner returns a Neo Upper Energy to the
 *    hand), and for the replay's check of which copy could attack. Reversal Energy still counts as 1 Colorless Energy.
 * 53 (2026-12-27, PR #165): the engine's lines benched every Basic Pokémon in hand, or every one worth a single Prize
 *    card, so a line could bench Meowth ex for a card it already held and lose its Last-Ditch Catch for next turn. Now
 *    a line benches a Pokémon that searches when it is benched only when that scores more than 30 points higher than
 *    keeping it, in the first review and in the background draw check. A line with no exact twin is held to the best
 *    line that ends on the same attack, unless it plays the card it found. The best line is also tried with each
 *    Pokémon it benches, and with all of them, kept in hand, and keeps them there when that scores higher.
 * 54 (2026-12-27, PR #169): the look-ahead let the opponent attack next turn only with the Pokémon they had in play as
 *    they stood, so a powered Drakloak never became a Dragapult ex. Now the evolution that helps their attack most
 *    counts by the odds they have the card: known in hand, or, by the copies decks like theirs play, among their
 *    unnamed hand cards, their draw and what their Abilities draw or look at. Both boards are played out, so the user's
 *    follow-up counts it too. Searches and Rare Candy aren't counted. They evolve only where it leaves the user worse
 *    off over both turns.
 * 55 (2026-12-27, PR #171): a search Item that puts Basic Pokémon onto the Bench (Buddy-Buddy Poffin, Nest Ball, Hop's
 *    Bag) may now find another Basic than the user took, when that Pokémon can attack this turn. Before, the engine's
 *    lines only used the Pokémon the log showed, so on turn 1 Poffin for Budew, a retreat and Itchy Pollen was never
 *    considered. The target must be in the user's deck list (or, without one, shown earlier in the game) and not known
 *    to be a Prize card. Which Pokémon is best to set up is still not judged: only lines that attack with what they
 *    found are added, and none on a turn the opponent's last attack or their Active Pokémon's Ability (Oceanic Curse,
 *    Daunting Gaze) stops Items.
 * 56 (2026-12-27, PR #173): "attackers ready" tried only one more Basic Energy on each Pokémon, so a Special Energy the
 *    player still held never made one ready. In Itchy's Mega Greninja ex game, Ninja Spinner put Neo Upper Energy back
 *    into the hand, and the engine counted Mega Greninja ex as out of Energy next turn. Now a Special Energy a line
 *    keeps in hand is tried too. When the background draw check recommends another of the review's lines, the scores
 *    and the reason shown are that line's.
 * 57 (2026-12-28, PR #177): A Knock Out's list is read when it is one card: TCG Live writes that line without the "- ",
 *    and the replay took the card off a same-named Pokémon still in play (and put it in the discard pile twice), then
 *    moved Energy between the copies to make sense of it. A Tool goes to a copy that has none, and a Knock Out on a
 *    copy the replay hadn't damaged counts against the pick of which copy came up. A Knock Out no longer settles a
 *    doubt between other Pokémon that share its earlier Stage. "X played a card." (the Bench cut to 5 when Area Zero
 *    Underdepths leaves play) is read as the discard it is, not as a Trainer named "a card".
 * 58 (2026-12-29, PR #181): `orderLine` moves the steps that wait for a drawn card behind the ones that don't. A step
 *    that names one of several same-named Pokémon ("Benched N's Zorua") kept its text when a retreat, a Switch or
 *    Subjugating Chains moved ahead of it, so it then meant another copy: a line attached its Energy to one N's Zorua
 *    and attacked with another. Each step now follows the Pokémon it means and names it where it stands when the step
 *    is played. A retreat paid with Energy the line attaches first also waits for that Energy. The boards the lines are
 *    scored on were right already, so this changes the text and order of a line's steps, not its score.
 * 59 (2026-12-30, PR #186): Lines in the log name the printing they mean, such as (me4_100) Mega Greninja ex. Of
 *    same-named Pokémon of different printings, the replay now picks the one the line names instead of guessing by
 *    name, so those turns are no longer marked uncertain for that.
 * 60 (2026-12-30, PR #183): A line that played Wally's Compassion named the Pokémon without saying which copy when two
 *    shared its name. If the line healed a copy with no Energy, it was also given the Energy the player's own Wally's
 *    Compassion had returned from the other copy, and could attach it. The step now names the copy, and the line gets
 *    back only the Energy that copy had. A line also no longer attaches Energy that the player's own play took off a
 *    Pokémon in play while that Energy is still on it on the line's board. Lines that needed such Energy are no longer
 *    offered. The usual way to play the card, heal and then attach an Energy again, is now a line of the engine's own,
 *    scored on the healed board.
 * 61 (2026-12-30, PR #184): When a line waits for a drawn card, its retreat could be written ahead of the step that
 *    pays for it: an Ability or a card that puts the Energy on the Pokémon, an Air Balloon, or the Latias ex that makes
 *    it free. The retreat now waits for those steps, as it already did for an Energy attached from the hand. A Tool put
 *    on the Active before the attack also names the copy it goes on, so it stays with the attacker when a switch comes
 *    later. The boards the lines are scored on were right already, so this changes the text and order of a line's
 *    steps, not its score.
 * 62 (2027-01-02, PR #188): a line that filled the last Bench spot gave nothing up, so the engine could bench a fifth
 *    Pokémon for a few points and leave no room for Fezandipiti ex or Meowth ex later. Now a full Bench costs 10 points
 *    while such a Pokémon (one whose Ability searches the deck as it is benched, or draws after a Knock Out) is still
 *    to come by the player's deck list or, without one, the cards they had shown. The size was measured with the
 *    simulator (docs/bench-room-value.md). Benching that Pokémon itself costs nothing. The Bench counts as 8 under Area
 *    Zero Underdepths for a player with a Tera Pokémon in play. The simulator's planner doesn't use it. The score
 *    breakdown names each added term.
 * 63 (2027-01-02, PR #192): two effects of Lillie's Clefairy ex the engine missed without a note. An attack that does
 *    more damage "for each Benched Pokémon (both yours and your opponent's)" (Full Moon Rondo, Toucannon's Feather
 *    Rondo) counted only its base damage; it now counts both Benches. And Fairy Zone, which makes the Weakness of the
 *    opponent's Dragon Pokémon Psychic, was ignored; an attacker's side with it in play now hits Dragon Pokémon such as
 *    Dragapult ex for Weakness, unless a Stadium switches the Ability off. Also a new note, which changes no label: the
 *    review names the always-on Abilities, and the attack damage that hangs on a count or a condition, that are in
 *    play, could matter this turn and that the engine doesn't read (`unread.ts`).
 */
export const ENGINE_VERSION = 63;
import evolutionCounts from './evolution-counts.json';
import { deepCopy } from './copy';
import { copyName, plainStep } from './copies';
import { type ParsedLog, type LogEvent, isUnread, turnDraw } from './parser';
import { type Snapshot, type Side, type Mon, attachSource, evolvesFromDeck, attackText, clearConditions, hasCondition, inferHiddenHand, setCondition, visibleCounts } from './game';
import { type DeckEntry, deckSearchEvents, newPrizeSets, prizeSetAround } from './prizes';
import { ORDER, MOVABLE, turnScript, tagStep, isRandomReveal, drawFrom, rng, seedOf, sampleHands, poolWithout, guessOwnList, valueOfWaiting, settled, orderText, type OrderCheck, type OrderLevel, type TurnStep } from './order';
import type { MetaModel } from '../meta/meta';
import { trainer, pokemon, energyType, energyOn, energyOfType, givesType, isOfType, lastsOneTurn, canPay, evolutionCost, type TypeLetter } from './cards';
import {
  borrowsBenchAttacks,
  type Knowledge, type AttackCtx, prizeValue, koChance, koOf, koSelfOf, hasRuleBox, bestAttack, attackCost, hpEstimate, maxHp,
  isBasicPokemon, evolvesFrom, basicOf, retreatFor, locked, knowledgeBefore, type PlannedAttack,
} from './knowledge';
import { unreadEffects, type UnreadEffect } from './unread';
import { returned, turnFinds, orderLine, lineHand, searchedFor, monNames, FOUND, type TurnFind, type Step, type LineHand } from './drawOrder';
import { STEP, type StepCost } from './stepCheck';
import { DRAW, chance, drawCost, drawPlan, drawText, leastWorth, meanDiff, type DrawCheck, type DrawOption, type StageDraw } from './drawCheck';
import { isGust, gustBasicOnly, isSupporter, comebacksTurnedOn, type Comeback, type PrizeState } from './format';
import {
  type OppCards, type DeckPrior, oppCards, deckTypeOf, gustChance, pAny, energyChance, energyKinds, refreshHand, discardFromHand, wantedEnergy, oddsKey, isEnergyCard,
} from './decks';
import {
  type Stadium, type Disruption, type DamageBoost, isTera, abilitiesOn, accelAbility, eachKindAbility, eachKindFits, deckAttach, expectedDeckAttach, moveEnergy, energyMoveAbility, freeRetreat, boostedTypes,
  counterMove, exactCounterKO, abilitySwitch, healItem, handDisruption, attackDiscardsFromHand, energyUnits,
  isRetreatTool, energyBackBonus, toolHelps, turnBoost, boostDamage, energySearchSupporter, returnsToHand, attacksTwice,
  accelFits, onEvolveAttach, attackLock, attackShield, snipeAttack, tutor, benchItem, benchTutor, benchCaller, handOnly, energyAccel, accelTargets, type Accel,
  drawAbility, energyItem, counterPlace, selfShuffleSwitch, evolveGust, megaFullHeal, effectAttack, evolveHeal, boardAttack, copiesAttack, devolveItem,
  spreadCounters, itemLockOdds, activeItemLock, supporterDraws, evolvesSameTurn, retreatDiscard, attackSelf, defenderEffect, pushesOut, scoopsUp,
} from './effects';

export type Label = 'Best' | 'Good' | 'Inaccuracy' | 'Mistake' | 'Unrated';

/** added: the terms in ADDED, weighted and summed. termLabel names the ones a turn's lines score. */
export interface Terms { prizes: number; win: number; reply: number; followUp: number; exposure: number; readyNext: number; pressure: number; evolution: number; bench: number; energy: number; added: number }
export const TERM_LABEL: Record<keyof Terms, string> = {
  prizes: 'Prizes this turn', win: 'Winning now', reply: 'Their next attack', followUp: 'Your next attack',
  exposure: 'Risk after that', readyNext: 'Attackers ready',
  pressure: 'Damage on board', evolution: 'Evolutions', bench: 'Bench', energy: 'Energy that does something',
  added: 'Other',
};
/** A term's name on a turn: `added` goes by the weighted ADDED terms either line scored. */
export function termLabel(t: keyof Terms, r: { engineRaw: Raw; actualRaw: Raw }): string {
  if (t !== 'added') return TERM_LABEL[t];
  const used = Object.entries(ADDED).filter(([key, a]) => a.w && ((r.engineRaw[key] ?? 0) || (r.actualRaw[key] ?? 0))).map(([, a]) => a.label);
  return used.length ? used.map((l, i) => (i ? l[0].toLowerCase() + l.slice(1) : l)).join(' and ') : TERM_LABEL.added;
}

/** `from`: the step opens a line that starts partway through the turn, on the board just before this event (its snapshot). */
export type PlanStep = Step & {
  from?: number;
  /** Which of two same-named Pokémon a gust brings up, by what it carries: for a step's note, where the text names neither. */
  which?: string;
};
export interface Highlight { attacker?: string; target?: string; attachTo?: string; gust?: string; benched?: string[]; evolved?: string[] }
/** Another line the engine scored for the turn: its steps, its score and how it compares with the engine's best. */
/**
 * The look-ahead's raw parts, before weighting: their reply's expected Prize cards and chance to win (less what it gives
 * back when it Knocks Out its own attacker too), and your follow-up's. reply = -(W.prizes·replyPrizes + W.win·replyWin); followUp = LOOK.follow·(W.prizes·followPrizes +
 * W.win·followWin). A weight fit (tuning.ts) needs them to re-weight the look-ahead along with W.
 */
export interface LookParts { replyPrizes: number; replyWin: number; followPrizes: number; followWin: number }
export const lookParts = (d?: { reply: { prizes: number; pWin: number; back?: number; backWin?: number }; follow: { prizes: number; pWin: number } }): LookParts =>
  ({ replyPrizes: (d?.reply.prizes ?? 0) - (d?.reply.back ?? 0), replyWin: (d?.reply.pWin ?? 0) - (d?.reply.backWin ?? 0), followPrizes: d?.follow.prizes ?? 0, followWin: d?.follow.pWin ?? 0 });

/**
 * terms and look: the line's score by term (they sum to its score) and its look-ahead parts; raw: the unweighted value of
 * each ADDED term. A weight fit (tuning.ts) needs all three to re-score the line.
 */
export interface Alternative { plan: PlanStep[]; highlight: Highlight; score: number; accuracy: number; label: Label; terms: Terms; look: LookParts; raw: Raw }

/** The review's line for a turn whose board a known TCG Live bug changed (TurnReview.liveBug). */
export function liveBugNote(notes: string[]): string {
  return `TCG Live bug: ${notes.join('; ')}. The card rules don't allow this, so the board follows the log but this turn is rated by the real rules and isn't used for training.`;
}

/**
 * Does training use this turn? Not when a TCG Live bug changed its board (liveBug), nor when its board is uncertain and
 * the boards the doubt allows don't all give the same rating and best line (sameEitherWay, worlds.ts).
 */
export const trainable = (r: Pick<TurnReview, 'uncertain' | 'sameEitherWay' | 'liveBug'>): boolean => !r.liveBug && (!r.uncertain?.length || !!r.sameEitherWay);

/**
 * The review's line for a turn whose starting board is uncertain (TurnReview.uncertain). After a draw-check verdict
 * (TurnReview.draw), which the other boards weren't checked with, it says the rating holds for the most likely board
 * only: sameEitherWay compared the first pass's rating, and judged the boards at the turn's start and end alone.
 */
export function uncertainNote(r: Pick<TurnReview, 'uncertain' | 'sameEitherWay' | 'boards' | 'draw' | 'boardUnrated'>): string {
  const u = r.uncertain ?? [];
  const same = r.draw ? undefined : r.sameEitherWay;
  const names = [...new Set(u)].map(x => { const i = x.indexOf(': '); return i < 0 ? x : `${x.slice(0, i)}'s ${x.slice(i + 2)}`; });
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0];
  const why = `the log doesn't say which copy of ${list} some cards or damage went to`;
  if (same === 'training') return `Board uncertain (${why}), but the rating, the best line and the training inputs are the same either way.`;
  if (same === 'review') return `Board uncertain (${why}), but the rating and the best line are the same either way, so this turn is used for training (on the most likely board).`;
  if (r.draw) {
    const used = r.sameEitherWay ? 'The first-pass rating was the same on every board, so this turn is used for training (on the most likely board).' : "This turn isn't used for training.";
    return `Board uncertain: ${why}. The draw check's rating is for the most likely board; the other boards weren't checked with it. ${used}`;
  }
  if (r.boards) {
    const counts = new Map<Label, number>();
    for (const l of r.boards.labels) counts.set(l, (counts.get(l) ?? 0) + 1);
    const list = [...counts].map(([l, n]) => `${l} on ${n}`).join(', ');
    return `Board uncertain: ${why}. Rated on ${r.boards.labels.length} possible boards (${list}); the rating is from their average gap, and the best line shown is for the most likely board (${r.boards.replayLabel} there). This turn isn't used for training.`;
  }
  if (r.boardUnrated) return `Board uncertain: ${why}. Another possible board couldn't be rated, so the rating is for the most likely board. This turn isn't used for training.`;
  return `Board uncertain: ${why}. This turn isn't used for training.`;
}

/**
 * The review's line for effects in play that the engine doesn't read, or reads only in part (TurnReview.unread): names them, and says the rating
 * leaves them out.
 */
export function unreadNote(list: UnreadEffect[]): string {
  const names = list.map(u => `${u.theirs ? "your opponent's" : 'your'} ${u.name} (${u.part === 'ability' ? u.effect : `${u.effect}'s ${u.part === 'extra' ? 'extra ' : ''}damage`})`);
  const all = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  return `Not fully counted in this rating: ${all}. Weigh ${list.length > 1 ? 'them' : 'it'} yourself.`;
}

export interface TurnReview {
  turn: number;            // the user's own turn number
  seq: number;
  startEvent: number;
  endEvent: number;
  label: Label;
  gap: number;
  accuracy: number | null; // null when Unrated
  engineScore: number;
  actualScore: number;
  engineTerms: Terms;
  actualTerms: Terms;
  /** The look-ahead parts behind engineTerms and actualTerms (see LookParts). */
  engineLook: LookParts;
  actualLook: LookParts;
  /** The ADDED terms' unweighted values behind engineTerms and actualTerms. */
  engineRaw: Raw;
  actualRaw: Raw;
  plan: PlanStep[];
  highlight: Highlight;
  reason: string;
  /**
   * Why the engine's line scored above the player's, from the score's terms: `plan` where that is one of the
   * alternatives, else the best of them. The draw check replaces `reason` with its own sentence; this stays. Absent when
   * the player's turn did as well.
   */
  lineReason?: string;
  notes: string[];
  engineBetter: boolean;
  /** Cards the engine let itself use this turn. */
  resources: string[];
  /** Of those, cards we only know were in hand because they were revealed later. */
  inferred: string[];
  /** The engine's best few distinct lines (best first), each scored against the best. Empty when it found none. */
  alternatives: Alternative[];
  /**
   * Pokemon on the board at the turn's start that the log named ambiguously ("Owner: Name"; see Snapshot.unsure): the
   * board is uncertain, so the turn is flagged in the review and left out of training. Absent when the board is sure.
   */
  uncertain?: string[];
  /**
   * For an uncertain turn, set when every board the doubt allows gives the same rating and best line ('review'), and the
   * same training row too ('training'). Either way the turn is trained on after all (trainable). See worlds.ts.
   */
  sameEitherWay?: 'review' | 'training';
  /**
   * For an uncertain turn whose boards give different ratings: each board's label (the replay's first), and the replay
   * board's own label and gap. label, gap and accuracy are then the mean over the boards (rateOverBoards in worlds.ts).
   */
  boards?: { labels: Label[]; replayLabel: Label; replayGap: number };
  /** For an uncertain turn, set when another board the doubt allows couldn't be rated: the replay board's rating stands. */
  boardUnrated?: boolean;
  /**
   * The turn's starting board carries damage a known TCG Live bug dealt against the card rules (Snapshot.liveBug). The
   * turn is still rated by the real rules, flagged in the review, and never trained on.
   */
  liveBug?: string[];
  /**
   * Effects in play this turn that could matter and that the engine doesn't count (unread.ts). Shown as a note only
   * (unreadNote): the label, the score and training don't use it.
   */
  unread?: UnreadEffect[];
  /**
   * The order check (order.ts): would the same cards in another order have done better over sampled draws? Set only
   * when the review ran with ReviewOptions.order and the turn has a draw with a commitment that could go on its other
   * side. Shown as a note only once ORDER.ship is on.
   */
  order?: OrderCheck;
  /** Why the order check didn't run on this turn, when it was asked for ('no deck list': no saved or guessed list). */
  orderSkipped?: string;
  /**
   * The draw check (drawCheck.ts): each draw Supporter the turn could play (or did), and each draw an Ability or an Item
   * made, valued over the hands it could draw. Set only when the review ran with ReviewOptions.draw and the turn had one. When it
   * ran, the turn's label, gap, accuracy and plan are the check's (draw.labelBefore holds the first pass's label).
   */
  draw?: DrawCheck;
  /** Why the draw-Supporter check didn't run on this turn, when it was asked for ('no deck list'). */
  drawSkipped?: string;
  /** The player's own steps that cost points, in order (stepCheck.ts). Set with ReviewOptions.draw, when any did; notes only. */
  steps?: StepCost[];
  /**
   * The Pokemon the user put in front after their Active was Knocked Out on the opponent's turn, when another Benched
   * Pokemon would have given this turn a better best line (by more than a Good gap). See promoteCheck.
   */
  promote?: PromoteCheck;
  /** The best engine line without the user's own line; set only on the promote check's own runs. */
  lineBest?: { score: number; plan: PlanStep[] };
}

/** A promote the engine would have made differently: `chosen` went in, `better` scores `gap` more on this turn. */
export interface PromoteCheck { chosen: string; better: string; gap: number; label: Label; plan: PlanStep[] }

/** Options for reviewGame's own extra runs. */
export interface ReviewOptions {
  /** Run the order check (slow: a background job in the app). `meta`: the lists that complete a guessed deck list. */
  order?: { meta?: MetaModel };
  /** Run the draw-Supporter check (drawCheck.ts; slow: the same background job). `meta`: as for the order check. */
  draw?: { meta?: MetaModel };
  /** Skip the promote check (the promote check's own runs, and worlds.ts's re-reviews). */
  noPromoteCheck?: boolean;
  /** A card the turn's lines may not use: the turn's draw, which the promote was chosen before. */
  withoutCard?: string;
  /** Only the lines the turn's start offered, not those after a draw (the promote check: its other board ends there). */
  startOnly?: boolean;
  /** How many lines the look-ahead re-ranks (LOOK.top by default). */
  top?: number;
}

/** The promote check's look-ahead shortlist per other choice: smaller than LOOK.top, since it runs once per choice. */
const PROMOTE_TOP = 6;

/** The most Pokemon the "ready next turn" term counts. */
export const READY_MAX = 3;

/** Points per unit for each term of a board's score (the About page shows these). */
export const W = { prizes: 250, win: 3000, exposure: -120, readyNext: 90, pressure: 80, evolution: 40, bench: 15, energy: 20 };

/**
 * Terms added from Phase B on (docs/engine-evaluation-roadmap.md, Phases C-E). Each starts at weight 0, so it changes no
 * score or label until tuning.ts fits it and a person adopts the fitted weight here (itemLock's was measured instead). A line keeps each term's unweighted
 * value in `raw`, and Terms.added is their weighted sum.
 *  - w: points per unit (0 to start).
 *  - unit: a guess at how many points one unit might be worth: the fit's step size and the scale of its prior.
 *  - sign: the sign the fitted weight must keep (1: helps the player, -1: hurts, 0: either).
 */
export interface AddedTerm { label: string; w: number; unit: number; sign: -1 | 0 | 1 }
/** The unweighted values of the ADDED terms for one line. */
export type Raw = Record<string, number>;
/** The opponent's last own turn on which stopping their Items is worth anything (docs/item-lock-value.md). */
export const ITEM_LOCK_TURNS = 4;
/** Each ADDED term's definition and how to read its value from a line's end-of-turn board. */
const ADDED_TERMS: (AddedTerm & { key: string; value: (b: SimBoard, c: EvalCtx) => number })[] = [
  // Phase E retention (docs/turn-order-and-resources-plan.md, Part 2 item 4): minus the last copies the user could still
  // get of a card their game needs that the line discarded (SimBoard.lostLast). Only the user's own line discards today.
  { key: 'retention', label: 'Last copies discarded', w: 0, unit: 40, sign: 1, value: b => -(b.lostLast ?? 0) },
  // An attack that stops the opponent's Items next turn (Itchy Pollen). Its weight was measured with the simulator
  // (docs/item-lock-value.md) and adopted by Avin on 2026-12-24: 0.4 of a Prize card through the opponent's 4th turn,
  // nothing from their 5th on.
  { key: 'itemLock', label: 'Item lock', w: 100, unit: 100, sign: 1, value: (b, c) => (c.seq !== undefined && Math.ceil((c.seq + 1) / 2) <= ITEM_LOCK_TURNS ? b.itemLock ?? 0 : 0) },
  // A full Bench while a Pokémon players keep a spot for (benchCaller: Fezandipiti ex, Meowth ex) is still to come, so
  // benching that Pokémon itself costs nothing. Measured with the simulator (docs/bench-room-value.md): filling the last spot then cost about 8 points, and Avin asked for the
  // simulator's size on 2026-12-30.
  { key: 'benchRoom', label: 'Open Bench spot', w: 10, unit: 10, sign: 1, value: (b, c) => (b.me.bench.length >= benchSize(b.me, c.stadium) && callersToCome(b.me, c) ? -1 : 0) },
];
/** Bench spots: 8 under Area Zero Underdepths for a player with a Tera Pokémon in play, else 5. */
const benchSize = (me: SimSide, stadium: Stadium) => (stadium?.name === 'Area Zero Underdepths' && mons(me).some(m => isTera(m.name)) ? 8 : 5);
/** Is a Pokémon worth keeping a Bench spot for still to come, with this side in play? One Fezandipiti ex is enough. */
const callersToCome = (me: SimSide, c: EvalCtx) => Object.entries(c.callers ?? {}).some(([name, n]) => {
  const inPlay = mons(me).filter(m => m.line.includes(name)).length;
  return n > inPlay && (!inPlay || !!benchTutor(name));
});
export const ADDED: Record<string, AddedTerm> = Object.fromEntries(ADDED_TERMS.map(({ key, label, w, unit, sign }) => [key, { label, w, unit, sign }]));

/** The most a line can trail the engine's best and still get each label (points of score). */
export const LABEL_GAPS = { best: 15, good: 60, inaccuracy: 150 };
/** A line benches a Pokémon whose Ability searches when it is benched (Meowth ex) only when that scores more than this over
 *  keeping it in hand. Set by hand, clear of the 15 to 20 points one more Pokémon on the Bench is often worth. */
export const BENCH_SEARCH_BAR = 30;
/** Accuracy (0-100) for a line that trails the best by `gap` points: 100 at no gap, falling to 1/e (about 37) at ACCURACY_SCALE. */
export const ACCURACY_SCALE = 250;
export const accuracyFor = (gap: number) => Math.round(100 * Math.exp(-gap / ACCURACY_SCALE));
export const labelFor = (gap: number): Label => (gap <= LABEL_GAPS.best ? 'Best' : gap <= LABEL_GAPS.good ? 'Good' : gap <= LABEL_GAPS.inaccuracy ? 'Inaccuracy' : 'Mistake');

const gustText = (c: string) => trainer(c)?.t ?? '';
const isSwitch = (c: string) => /switch your active pok[eé]mon with 1 of your benched/i.test(trainer(c)?.t ?? '') || ['Switch', 'Switch Cart', 'Escape Rope'].includes(c);

/** hand: cards in hand, where it matters (Powerful Hand) and is known. `promoted`: the uid of the Active this side put in after a Knock Out during the turn (it didn't stand in front). */
/** `discard`: its discard pile at the turn's start. `lost`: an attack's damage Knocked Out one of its Pokémon on the other
 *  side's last turn (Retaliate and discard-pile bonuses read both). */
/** `heldEnergy`: the Special Energy this side keeps in hand for next turn (the user's; see readyNextTurn). */
interface SimSide { active: Mon | null; bench: Mon[]; prizesLeft: number; hand?: number; promoted?: number; discard?: string[]; lost?: boolean; heldEnergy?: string[] }
/** The board with the Special Energy left in the user's hand. */
const holding = (b: SimBoard, hand: string[]): SimBoard => {
  const heldEnergy = [...new Set(hand.filter(c => isEnergyCard(c) && !/^basic /i.test(c)))];
  return heldEnergy.length ? { ...b, me: { ...b.me, heldEnergy } } : b;
};
/** `koOdds`: the chance the line Knocked Out at least one of their Pokemon (prizesTaken is an expected value, so it can't
 *  tell); undefined on the actual board, where the Prize cards taken are real. */
interface SimBoard { me: SimSide; opp: SimSide; prizesTaken: number; koOdds?: number; lostLast?: number; /** The odds the line's attack stops the opponent's Items next turn. */ itemLock?: number }
/** `t` is the only Pokemon `side` has in play: Knocking it Out wins the game, whatever the Prize cards. */
const lastInPlay = (side: SimSide, t: Mon) => mons(side).every(m => m.uid === t.uid);
/** The line won the game: its last Prize card, or a sure Knock Out (0.9 or more) that left them no Pokemon in play. */
const lineWins = (b: SimBoard) => b.me.prizesLeft <= 0.01 || (!mons(b.opp).length && koOddsOf(b) >= 0.9);
/** The chance the turn Knocked Out one of their Pokemon (Unfair Stamp's condition). */
const koOddsOf = (b: SimBoard) => b.koOdds ?? (b.prizesTaken > 0 ? 1 : 0);

const cloneSide = (s: Side | SimSide): SimSide => ({
  active: s.active ? deepCopy(s.active) : null, bench: deepCopy(s.bench), prizesLeft: s.prizesLeft,
  hand: 'handUnknown' in s ? s.handKnown.length + s.handUnknown : s.hand,
  discard: s.discard,
  ...('lost' in s && s.lost ? { lost: true } : {}),
  ...('promoted' in s && s.promoted !== undefined ? { promoted: s.promoted } : {}),
});
const mons = (s: SimSide) => (s.active ? [s.active, ...s.bench] : [...s.bench]);
const countOf = (arr: string[]) => arr.reduce<Record<string, number>>((m, c) => ((m[c] = (m[c] ?? 0) + 1), m), {});

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

/**
 * Odds the opponent can gust next turn (decks.ts: their deck type's gusts left, or one known in hand). `deck`: their deck
 * type as of the turn (null: the old default of about 3).
 */
export function gustOdds(opp: Side, deck: DeckPrior | null = null, stadium?: Stadium): number {
  return gustChance(oppCards(opp, stadium, deck));
}

/** Odds the opponent holds an Energy card of any kind they could attach next turn. */
export function energyOdds(opp: Side, deck: DeckPrior | null = null, stadium?: Stadium): number {
  const o = oppCards(opp, stadium, deck);
  return energyChance(o, energyKinds(o));
}

/** myEnergy: the Basic Energy kinds the user plays, for "one more attachment powers it up". */
/** pAttach: odds the opponent can attach an Energy next turn (lower after a hand refresh); `opp`, when given, refines it
 *  to the Energy each attacker of theirs lacks (decks.ts). */
/** seq: the half-turn under review; a Pokemon whose shield was set on it is safe from attacks on the next one. */
interface EvalCtx { k: Knowledge; pGust: number; pAttach: number; stadium: Stadium; oppSeen: Record<string, number>; myEnergy: string[]; seq?: number; opp?: OppCards;
  /** Copies the user has of each Pokémon worth keeping a Bench spot for (benchCaller), less those discarded by the turn's start. */
  callers?: Record<string, number> }

/**
 * Is `t` safe from attacks ("prevent all damage from attacks done to this Pokémon") on the half-turn `seq`? A shield set on
 * one half-turn holds during the next. `exactKO`: the attack Knocks Out by its effect, which only an "and effects of"
 * shield stops.
 */
const shielded = (t: Mon, seq: number | undefined, exactKO = false) =>
  seq !== undefined && !!t.shield && t.shield.seq === seq - 1 && (!exactKO || t.shield.effects);

/** Attack context for `att` hitting `t` on `def`'s side. */
function atkCtx(att: SimSide, def: SimSide, t: Mon, attBoost: TypeLetter[], defBoost: TypeLetter[], stadium: Stadium): AttackCtx {
  return {
    defender: t, own: att.active ?? undefined, stadium, myBench: att.bench.length, oppBench: def.bench.length, myBoost: attBoost, oppBoost: defBoost, myHand: att.hand,
    attackerTaken: Math.max(0, 6 - att.prizesLeft), defenderTaken: Math.max(0, 6 - def.prizesLeft), lenders: att.bench,
    theirs: mons(def), theirHand: def.hand, lost: att.lost, discard: att.discard,
  };
}

/**
 * Odds the opponent plays a hand-disruption card on the user next turn that gives them a random new hand (Judge,
 * Unfair Stamp, Iono...), and the hand the user is left with if they do: each such card they hold (known) or may draw
 * (their copies left among the unknown cards; without a deck type, none but those they hold), allowed by its condition
 * (Unfair Stamp needs a Knock Out this turn, so its odds are weighted by `koOdds`, the chance of one; a Prize limit
 * counts the user's Prize cards left). `draws`: the user's new
 * hand, weighted by each card's odds. Only one of them is played (one Supporter a turn). A disruption that lets the user
 * choose what to keep (Xerosic's Machinations: discard down to 3) doesn't count: they keep the gust they hold.
 */
export function oppDisruption(o: OppCards | undefined, userPrizes: number, koOdds: number): { p: number; draws: number } {
  if (!o) return { p: 0, draws: 0 };
  const names = new Set([...o.handKnown, ...(o.deck ? Object.keys(o.left) : [])]);
  let none = 1; let w = 0; let drawsW = 0;
  for (const card of names) {
    const d = handDisruption(card);
    if (!d || !d.random || (d.maxOppPrizes !== undefined && userPrizes > d.maxOppPrizes)) continue;
    const p = (o.handKnown.includes(card) ? 1 : pAny(o.unknown, o.left[card] ?? 0, o.handUnknown + 1)) * (d.needKoLastTurn ? koOdds : 1);
    if (p <= 0) continue;
    none *= 1 - p; w += p;
    drawsW += p * (d.to === 'prizes' ? userPrizes : d.to);
  }
  return { p: 1 - none, draws: w > 0 ? drawsW / w : 0 };
}

const topDeckCache = new WeakMap<OppCards, { name: string; p: number }[]>();

/**
 * What the top card of the opponent's deck may be, for an attack that uses it (Seek Inspiration): each Pokemon without a
 * Rule Box among their unknown cards, by its copies left (deck type) or, without one, one copy of each such Pokemon they
 * have shown, over all the cards the log hasn't named.
 */
function oppTopDeck(c: EvalCtx): { name: string; p: number }[] | undefined {
  const o = c.opp;
  if (!o) return undefined;
  const hit = topDeckCache.get(o);
  if (hit) return hit;
  const n = Math.max(1, o.unknown);
  const counts: [string, number][] = o.deck
    ? Object.entries(o.left)
    : Object.keys(c.oppSeen).map(name => [name, 1] as [string, number]);
  const out = counts.filter(([name, v]) => v > 0 && !!pokemon(name) && !hasRuleBox(name)).map(([name, v]) => ({ name, p: Math.min(1, v / n) }));
  topDeckCache.set(o, out);
  return out;
}

/** Does the Energy attached to this Pokémon pay its Retreat Cost? */
const paysRetreat = (k: Knowledge, m: Mon, boost: TypeLetter[]) => retreatDiscard(m, retreatFor(k, m), boost) !== null;

/** The end of this side's own turn, before Checkup: Energy that lasts one turn is discarded (Ignition Energy). */
function endTurn(s: SimSide) {
  for (const m of mons(s)) if (m.energy.some(lastsOneTurn)) m.energy = m.energy.filter(e => !lastsOneTurn(e));
}

/** Pokemon Checkup after the turn: Poison puts 1 damage counter, Burn 2, on the Active. */
function checkup(s: SimSide) {
  if (!s.active) return;
  if (hasCondition(s.active, 'Poisoned')) s.active.damage += 10;
  if (hasCondition(s.active, 'Burned')) s.active.damage += 20;
}

const TYPE_NAME: Record<string, string> = { G: 'Grass', R: 'Fire', W: 'Water', L: 'Lightning', P: 'Psychic', F: 'Fighting', D: 'Darkness', M: 'Metal' };

/**
 * The opponent's Pokemon after their next turn's energy: one manual attachment, plus any energy-acceleration Abilities on
 * their board we understand (e.g. Teal Dance on this Pokemon). Without `opp`, the attachment is a Basic Energy of its own
 * type and `p` is undefined (the caller's flat odds apply). With `opp` (their card counts, decks.ts), it is the Energy its
 * hardest-hitting attack lacks, and `p` the odds they hold one: 0 attachments when they have no Energy left, in which case
 * only Abilities that take Energy from the discard pile still add any.
 */
/** `fewer`: with Abilities that attach from the hand, the attachment with fewer of their Energy cards, down to none, each
 *  where they are likelier to hold what it takes. */
function withAttach(m: Mon, board: Mon[], stadium: Stadium, onBench: boolean, opp?: OppCards): { mon: Mon; p?: number; bare: Mon; fewer?: { mon: Mon; p: number }[] } {
  const accel: { e: string; fromHand: boolean }[] = [];
  for (const o of board) {
    if (!abilitiesOn(o.name, stadium)) continue;
    const ab = accelAbility(o.name);
    if (ab && (ab.self ? o.uid === m.uid : accelFits(ab, m, onBench)) && TYPE_NAME[ab.type]) accel.push({ e: `Basic ${TYPE_NAME[ab.type]} Energy`, fromHand: ab.from === 'hand' });
    // Buddy Boost: a Fire Energy, a Lightning Energy, or one of each.
    const each = eachKindAbility(o.name);
    if (each && eachKindFits(each, m)) accel.push(...each.types.filter(t => TYPE_NAME[t]).map(t => ({ e: `Basic ${TYPE_NAME[t]} Energy`, fromHand: true })));
  }
  if (!opp) {
    const t = pokemon(m.name)?.ty?.[0];
    return { mon: { ...m, energy: [...m.energy, t && TYPE_NAME[t] ? `Basic ${TYPE_NAME[t]} Energy` : 'Colorless Energy', ...accel.map(a => a.e)] }, bare: m };
  }
  // With no Energy card to attach, only Abilities that take Energy from the discard pile add any.
  const fromDiscard = accel.filter(a => !a.fromHand).map(a => a.e);
  const bare = { ...m, energy: [...m.energy, ...fromDiscard] };
  const kinds = energyKinds(opp);
  if (!kinds.length) return { mon: bare, p: 1, bare };
  // An Ability that attaches from the hand (Teal Dance) needs an Energy card of its own, of a type they may still hold.
  const fromHand = accel.filter(a => a.fromHand && kinds.includes(a.e)).map(a => a.e);
  const extra = [...fromDiscard, ...fromHand];
  const want = wantedEnergy(m.name, m.energy, kinds, boostedTypes(board, stadium), extra);
  const t = pokemon(m.name)?.ty?.[0];
  const own = t && TYPE_NAME[t] ? `Basic ${TYPE_NAME[t]} Energy` : '';
  const pick = want.kinds.includes(own) ? own : want.kinds[0];
  // The odds they hold every Energy card this takes: each kind the hand Abilities take, as if independent, then one more
  // for the attachment (one of `want`) on top of the Ability cards that are of those kinds too. Never likelier than holding
  // that many Energy cards of all those kinds together. With no deck type, their Energy is split evenly between the kinds.
  const odds = (want: string[], hand: string[]) => {
    let p = 1;
    const need = Object.entries(countOf(hand));
    for (const [e, n] of need) p *= energyChance(opp, [e], n, 1 / need.length);
    const shared = hand.filter(e => want.includes(e)).length;
    const held = energyChance(opp, want, shared);
    return held > 0 ? Math.min(p * energyChance(opp, want, shared + 1) / held, energyChance(opp, [...new Set([...want, ...hand])], hand.length + 1)) : 0;
  };
  const p = odds(want.kinds, fromHand);
  const mon = { ...m, energy: [...m.energy, pick, ...extra] };
  if (!fromHand.length) return { mon, p, bare };
  // The full variant has every Energy the others have, so it hits at least as hard: one with fewer Ability cards adds
  // something only when they are likelier to manage it. The kinds they likeliest hold stay longest.
  const byOdds = [...fromHand].sort((a, b) => energyChance(opp, [b]) - energyChance(opp, [a]));
  const fewer: { mon: Mon; p: number }[] = [];
  let last = p;
  for (let n = byOdds.length - 1; n >= 0; n--) {
    const some = byOdds.slice(0, n);
    const w = wantedEnergy(m.name, m.energy, kinds, boostedTypes(board, stadium), [...fromDiscard, ...some]);
    const pn = odds(w.kinds, some);
    if (pn <= last) continue;
    last = pn;
    fewer.push({ mon: { ...m, energy: [...m.energy, w.kinds.includes(own) ? own : w.kinds[0], ...fromDiscard, ...some] }, p: pn });
  }
  return { mon, p, bare, ...(fewer.length ? { fewer } : {}) };
}

/**
 * The opponent's board if they evolve next turn: for each Pokemon, an evolution of it we've seen in their deck
 * but not all copies of which are in play (Bayleef -> Meganium once a Meganium has shown up).
 */
function evolvedOpp(opp: SimSide, c: EvalCtx): SimSide | null {
  const inPlay = countOf(mons(opp).map(m => m.name));
  let changed = false;
  const out = cloneSide(opp);
  for (const m of mons(out)) {
    const evo = Object.keys(c.oppSeen).find(n => evolvesFrom(c.k, n) === m.name && (inPlay[n] ?? 0) < c.oppSeen[n]);
    if (evo) { m.name = evo; m.line.push(evo); clearConditions(m); m.lock = undefined; inPlay[evo] = (inPlay[evo] ?? 0) + 1; changed = true; }
  }
  return changed ? out : null;
}

type Threat = { loss: number; by?: string; dmg?: number; victim?: string };

/**
 * Odds the Active attacks normally next turn given its Special Condition. Confused: a coin flip, unless it
 * retreats first (then it isn't the attacker). Asleep/Paralyzed: likely can't attack.
 */
function statusOdds(m: Mon): number {
  if (m.status === 'Confused') return 0.5;
  if (m.status === 'Paralyzed') return 0;
  if (m.status === 'Asleep') return 0.5;
  return 1;
}

/**
 * The ways `m` can attack `t`: its best attack once `t` is the Active (at once if it is; otherwise only if they bring it
 * up, with odds `gust`), and, for a Benched `t`, a snipe that hits it where it is (Roaring Scream, Cruel Arrow).
 */
function attackOptions(k: Knowledge, m: Mon, ctx: AttackCtx, onActive: boolean, gust: number): { atk: PlannedAttack; reach: number }[] {
  const out: { atk: PlannedAttack; reach: number }[] = [];
  const up = bestAttack(k, m, { ...ctx, benched: false });
  if (up) out.push({ atk: up, reach: onActive ? 1 : gust });
  if (!onActive) {
    const s = bestAttack(k, m, { ...ctx, benched: true, snipeOnly: true });
    if (s) out.push({ atk: s, reach: 1 });
  }
  return out;
}

/** `when`: 'next' for their next turn (a lock from their last attack holds); 'now' for a later one (it has worn off). */
function lossFrom(opp: SimSide, me: SimSide, c: EvalCtx, when: 'now' | 'next' = 'next'): Threat {
  let best: Threat = { loss: 0 };
  const oppBoost = boostedTypes(mons(opp), c.stadium);
  const myBoost = boostedTypes(mons(me), c.stadium);
  for (const a0 of mons(opp)) {
    const isActive = opp.active?.uid === a0.uid;
    const act = isActive ? statusOdds(a0) : !opp.active ? 1 : 0.6; // a benched attacker needs a switch or retreat
    const pw = withAttach(a0, mons(opp), c.stadium, !isActive, c.opp);
    const powered = pw.mon;
    const pe1 = pw.p ?? c.pAttach;
    for (const t of mons(me)) {
      // A shield set on this turn holds during their next one.
      if (when === 'next' && shielded(t, c.seq === undefined ? undefined : c.seq + 1)) continue;
      const ctx = { ...atkCtx(opp, me, t, oppBoost, myBoost, c.stadium), twice: attacksTwice(a0.name, c.stadium), when, topDeck: oppTopDeck(c), attackSeq: when === 'next' && c.seq !== undefined ? c.seq + 1 : undefined };
      for (const [m, pe] of [[a0, 1], [powered, pe1], ...(pw.fewer ?? []).map(f => [f.mon, f.p])] as [Mon, number][]) {
        for (const o of attackOptions(c.k, m, ctx, me.active?.uid === t.uid, c.pGust)) {
          // An attack that Knocks Out its own attacker too (Destined Fight) gives the user that Prize card back, unless the
          // Knock Out on `t` wins them the game.
          // (The victim's value stays uncapped: a Knock Out that wins them the game is no smaller a threat for it.)
          // Nothing comes back when the Knock Out wins them the game: their last Prize card, or the user's last Pokemon.
          // (A trade of both sides' last Pokemon is a tie: the Prize card back nets it to nothing.)
          const self = prizeValue(t.name) >= opp.prizesLeft || (lastInPlay(me, t) && mons(opp).length > 1) ? 0 : koSelfOf(o.atk);
          // A trade that hands the user the game counts as the user's win, as in bestReply.
          const back = self * (self > 0 && userWinsTrade(a0, t, opp, me) ? W.win / W.prizes : Math.min(prizeValue(a0.name), me.prizesLeft));
          const l = act * pe * o.reach * (koOf(c.k, t, o.atk) * prizeValue(t.name) - back);
          if (l > best.loss) best = { loss: l, by: a0.name, dmg: o.atk.damage, victim: t.name };
        }
      }
    }
  }
  return best;
}

function expectedLoss(b: SimBoard, c: EvalCtx): Threat {
  const best = lossFrom(b.opp, b.me, c);
  const evo = evolvedOpp(b.opp, c);
  if (evo) {
    const e = lossFrom(evo, b.me, c);
    if (0.6 * e.loss > best.loss) return { ...e, loss: 0.6 * e.loss };
  }
  return best;
}

/** Damage at which a ready attacker counts in full: below it, by share (Mind Bend's 60 counts for half). */
export const READY_FULL_DAMAGE = 120;

/**
 * How ready this Pokemon is to attack next turn, after one more Basic Energy of a kind the user plays or a Special Energy
 * they hold (`held`: a Neo Upper Energy put back into the hand pays for Ninja Spinner again) (0-1): its hardest-hitting
 * attack it could then pay for, by damage up to READY_FULL_DAMAGE (a Knock Out by effect, Terminal Period, counts in
 * full), or half for an attack that only fetches Energy for the next attacker (Kaleidowaltz).
 */
function readyNextTurn(m: Mon, c: EvalCtx, boost: TypeLetter[], held: string[] = []): number {
  const card = pokemon(m.name);
  if (!card) {
    const cost = attackCost(c.k, m.name);
    return cost !== null && m.energy.length + 1 >= cost ? 1 : 0;
  }
  const options = [...(c.myEnergy.length ? c.myEnergy : ['Colorless Energy']), ...held];
  let best = 0;
  for (const a of card.at) {
    if (!options.some(e => canPay(a.c, energyOn(m, e), boost))) continue;
    const dmg = exactCounterKO(a.t) ? READY_FULL_DAMAGE : parseInt(a.d, 10) || 0;
    best = Math.max(best, dmg > 0 ? Math.min(1, dmg / READY_FULL_DAMAGE) : deckAttach(m.name, a.n)?.isAttack ? 0.5 : 0);
  }
  return best;
}

/** An Ability that needs an Energy type on its own Pokemon to work (Adrena-Brain: Darkness), switched on by that Energy. */
function abilityOn(m: Mon, stadium: Stadium): boolean {
  const cm = counterMove(m.name);
  return !!cm?.needType && abilitiesOn(m.name, stadium) && energyOfType(m, cm.needType).length > 0;
}

/**
 * Energy that does something where it is: up to the cost of the Pokemon's costliest attack (or its evolutions'), or the
 * one Energy its Ability needs (Munkidori's Darkness). A third Energy on Munkidori, or Energy on a Pokemon that never attacks, counts for nothing.
 */
function usefulEnergy(m: Mon, stadium: Stadium): number {
  const card = pokemon(m.name);
  if (!card) return m.energy.length;
  const cost = Math.max(evolutionCost(m.name), ...card.at.map(a => a.c.length));
  return Math.max(Math.min(energyOn(m).length, cost), abilityOn(m, stadium) ? 1 : 0);
}

function evalBoard(b: SimBoard, c: EvalCtx): { total: number; terms: Terms; raw: Raw; threat: Threat } {
  const my = mons(b.me);
  const threat = expectedLoss(b, c);
  let ready = 0;
  const myBoost = boostedTypes(my, c.stadium);
  // Attackers that can attack next turn (by how hard they hit; see readyNextTurn), or as half of one, a Pokemon whose
  // Ability its Energy has switched on (a Munkidori with Darkness).
  for (const m of my) ready += Math.max(readyNextTurn(m, c, myBoost, b.me.heldEnergy), abilityOn(m, c.stadium) ? 0.5 : 0);
  let pressure = 0;
  for (const o of mons(b.opp)) {
    if (o.damage <= 0) continue;
    pressure += prizeValue(o.name) * Math.min(1, o.damage / maxHp(c.k, o));
  }
  const terms: Terms = {
    prizes: W.prizes * b.prizesTaken,
    win: W.win * (lineWins(b) ? 1 : 0),
    reply: 0,
    followUp: 0,
    exposure: W.exposure * threat.loss,
    readyNext: W.readyNext * Math.min(READY_MAX, ready),
    pressure: W.pressure * pressure,
    evolution: W.evolution * my.reduce((n, m) => n + m.line.length - 1, 0),
    bench: W.bench * Math.min(4, b.me.bench.length),
    energy: W.energy * my.reduce((n, m) => n + usefulEnergy(m, c.stadium), 0),
    added: 0,
  };
  // A line that wins the game is worth the win and its Prize cards; the rest of the board no longer matters.
  const won = terms.win > 0;
  if (won) for (const t of ['exposure', 'readyNext', 'pressure', 'evolution', 'bench', 'energy'] as const) terms[t] = 0;
  const raw: Raw = {};
  for (const t of ADDED_TERMS) { raw[t.key] = won ? 0 : t.value(b, c); terms.added += t.w * raw[t.key]; }
  return { total: Object.values(terms).reduce((a, x) => a + x, 0), terms, raw, threat };
}

// ---------------------------------------------------------------------------------------------------------
// Look-ahead (re-ranks the best few lines). One-turn scoring can't see that a turn's setup decides who has to
// attack next, and who is then left in front. So for the top lines and the user's own board we play out:
//   1. their reply: the opponent's best attack next turn, split into "it KOs" and "it doesn't";
//   2. your follow-up: your best attack after that, by next turn's outs (Energy, evolution, switch, gust: Outs);
//   3. the risk after that: how open your follow-up attacker is to their next reply.
// ---------------------------------------------------------------------------------------------------------
export const LOOK = { top: 12, follow: 0.8, later: 0.7 };

/**
 * Odds the user has a gust for next turn: at least one of `gusts` gust cards among `draws` of the `unknown` cards they
 * can't name (deck, Prize cards not yet known, and hand cards the log never named). `draws` is those unnamed hand cards
 * plus the turn's one draw: drawing more takes a Supporter, and Boss's Orders needs the turn's Supporter itself.
 */
export function ownGustOdds(gusts: number, unknown: number, draws = 1): number {
  if (unknown <= 0 || gusts <= 0) return 0;
  const k = Math.min(unknown, Math.max(0, draws));
  return 1 - choose(Math.max(0, unknown - gusts), k) / choose(unknown, k);
}

/** `self`: the odds the attack Knocks Out its own attacker too (Destined Fight); `back`/`backWin`: the Prize cards the user
 *  takes for it, and the odds that wins them the game. All 0 when the attack wins the opponent the game. */
interface Reply { q: number; prizes: number; pWin: number; self: number; back: number; backWin: number; a0?: Mon; attacker?: Mon; target?: Mon; dmg: number; /** Its Knock Out is by the attack's damage. */ byDamage?: boolean;
  /** The attacker evolves first: from what, the odds, and the odds the attack then Knocks Out or wins. */ evolves?: { from: string; p: number; q: number; pWin: number } }

/**
 * A trade (Destined Fight Knocks Out both Actives) that wins the user the game: the attacker's Prize cards are their last,
 * or it was the opponent's last Pokemon in play while the user still has one after losing `t` (with neither left, it's
 * no win for either).
 */
function userWinsTrade(a0: Mon, t: Mon, opp: SimSide, me: SimSide): boolean {
  return prizeValue(a0.name) >= me.prizesLeft || (mons(opp).length === 1 && mons(me).some(m => m.uid !== t.uid));
}

/** The opponent's best attack next turn, by expected Prize cards taken (a winning KO counts most), less what it gives
 *  back when it Knocks Out its own attacker too. */
function bestReply(me: SimSide, opp: SimSide, c: EvalCtx): Reply {
  let best: Reply & { score: number } = { score: 0, q: 0, prizes: 0, pWin: 0, self: 0, back: 0, backWin: 0, dmg: 0 };
  const oppBoost = boostedTypes(mons(opp), c.stadium);
  const myBoost = boostedTypes(mons(me), c.stadium);
  for (const a0 of mons(opp)) {
    const act = opp.active?.uid === a0.uid ? statusOdds(a0) : !opp.active ? 1 : 0.6;
    const pw = withAttach(a0, mons(opp), c.stadium, opp.active?.uid !== a0.uid, c.opp);
    const powered = pw.mon;
    const pe1 = pw.p ?? c.pAttach;
    for (const t of mons(me)) {
      if (shielded(t, c.seq === undefined ? undefined : c.seq + 1)) continue;
      const ctx = { ...atkCtx(opp, me, t, oppBoost, myBoost, c.stadium), twice: attacksTwice(a0.name, c.stadium), when: 'next' as const, topDeck: oppTopDeck(c), attackSeq: c.seq === undefined ? undefined : c.seq + 1 };
      const onActive = me.active?.uid === t.uid;
      // The reply is one attack on one target, so it gusts at most once: well within the format's limits (format.ts).
      for (const [m, pe] of [[a0, 1], [powered, pe1], ...(pw.fewer ?? []).map(f => [f.mon, f.p])] as [Mon, number][]) for (const { atk, reach } of attackOptions(c.k, m, ctx, onActive, c.pGust)) {
        const q = act * pe * reach * koOf(c.k, t, atk);
        const pv = prizeValue(t.name);
        const wins = pv >= opp.prizesLeft || lastInPlay(me, t);
        // A trade of both sides' last Pokemon in play (Destined Fight) leaves neither with one: no win for them either.
        const tie = lastInPlay(me, t) && mons(opp).length === 1 ? act * pe * reach * koSelfOf(atk) : 0;
        const pWin = wins ? q - tie : 0;
        const self = wins ? 0 : act * pe * reach * koSelfOf(atk);
        const pvBack = Math.min(prizeValue(a0.name), me.prizesLeft);
        const backWin = !wins && userWinsTrade(a0, t, opp, me) ? self : 0;
        const score = (wins ? pWin * W.win / W.prizes : q * pv) - (backWin ? backWin * W.win / W.prizes : self * pvBack);
        if (score > best.score) best = { score, q, prizes: q * Math.min(pv, opp.prizesLeft), pWin, self, back: self * pvBack, backWin, a0, attacker: m, target: t, dmg: atk.damage, byDamage: !atk.counters && !atk.ko };
      }
    }
  }
  return best;
}

/** Switching cards an opponent with no deck type is taken to have left (Switch, Escape Rope, Prime Catcher...). */
const DEFAULT_SWITCHES = 2;

/** Odds they hold a card that switches their Active with a Benched Pokemon next turn. */
function switchOdds(o?: OppCards): number {
  if (!o) return 0;
  if (o.handKnown.some(isSwitch)) return 1;
  const n = o.deck ? Object.entries(o.left).reduce((x, [card, v]) => x + (isSwitch(card) ? v : 0), 0) : DEFAULT_SWITCHES;
  return pAny(o.unknown, n, o.handUnknown + 1);
}

/**
 * Odds the opponent moves `m`, their Active, to the Bench on their turn when it has no attack worth making: by retreating
 * (it has the Energy, or one more attachment pays for it, or it has no Retreat Cost) or with a switching card.
 */
function escapeOdds(m: Mon, opp: SimSide, c: EvalCtx): number {
  if (!opp.bench.length) return 0;
  let retreat = 0;
  // Bind Down this turn: it can't retreat on their next one.
  if (m.status !== 'Asleep' && m.status !== 'Paralyzed' && (m.noRetreat === undefined || m.noRetreat !== c.seq)) {
    const cost = retreatFor(c.k, m);
    // Wild Growth: a Basic Grass Energy pays 2 (and so does the one they attach, if it is one).
    const boost = boostedTypes(mons(opp), c.stadium);
    const have = energyUnits(energyOn(m), boost);
    if (have >= cost || freeRetreat(mons(opp), m, c.stadium)) retreat = 1;
    else if (have + (boost.length ? 2 : 1) >= cost) retreat = c.pAttach;
  }
  return 1 - (1 - retreat) * (1 - switchOdds(c.opp));
}

/**
 * Damage the user's Adrena-Brain moves can add next turn (10 a counter): each Pokemon with the Ability that already has
 * the Energy it needs (the turn's attachment goes to the attacker), up to the counters on the user's own Pokemon.
 * Counters, not damage: no Weakness or boosts.
 */
function followUpCounters(me: SimSide, c: EvalCtx): number {
  const own = mons(me).reduce((n, m) => n + m.damage / 10, 0);
  if (own <= 0) return 0;
  let reach = 0;
  for (const m of mons(me)) {
    const cm = counterMove(m.name);
    if (cm && abilitiesOn(m.name, c.stadium) && (!cm.needType || energyOfType(m, cm.needType).length > 0)) reach += cm.count;
  }
  return Math.min(own, reach) * 10;
}

/** `koShare`: the odds of the Knock Out on `target`, from the expected Prize cards and its Prize value on the board it was
 *  played out on (their Pokémon may have evolved there). */
interface FollowUp { prizes: number; pWin: number; loss3: number; by?: string; target?: string; tuid?: number; koShare?: number; value: number }

/**
 * Next turn's outs (docs/turn-order-and-resources-plan.md, Part 2): the odds the user has each card the follow-up attack
 * needs, from the hand a line leaves, the deck it leaves and next turn's draws, discounted by their hand disruption.
 *  - gust: a gust (Boss's Orders, Prime Catcher...).
 *  - switch: a switching card, to bring a Benched attacker up when the Active can't retreat.
 *  - energy: per Basic Energy kind the user plays, the odds of one to attach.
 *  - evolve: per Pokemon name, what it may evolve into next turn (the next stage, or a Stage 2 with Rare Candy) and the
 *    odds of having the card(s).
 *  - supporter: the odds of a draw Supporter, whose draws already count in the other outs (not in the gust's: Boss's
 *    Orders needs the turn's Supporter itself).
 * Draw Abilities still in play after their reply (Trade, Teal Dance) add their draws to all of these, the gust too.
 * A bare number is the old gust-only look-ahead (scenario tests): one more Energy of each kind for sure, no switch odds
 * and no evolution.
 */
export interface Outs {
  gust: number; switch?: number; energy?: Record<string, number>; evolve?: Record<string, { into: string; p: number }[]>; supporter?: number;
}
/** By board: the user's Pokémon still in play after their reply (draw Abilities find more), and whether one was Knocked Out. */
export type NextOuts = number | Outs | ((me: SimSide, ko: boolean) => Outs);

/**
 * How many cards the draw Abilities in play bring on the user's next turn (Trade, Run Errand, Teal Dance...), on average.
 * `hand`: how many cards they hold then; `energy(kind, i)`: the odds they have the (i+1)-th Energy card of a kind to pay
 * with. `ko`: one of their Pokémon was Knocked Out on the turn between (Flip the Script). Evolutions still to come don't count.
 * `skip`: Pokémon (uid) whose draws don't count.
 */
function abilityDraws(me: SimSide, stadium: Stadium, ko: boolean, hand: number, energy: (kind: string, i: number) => number, skip?: Set<number>): number {
  let total = 0; let h = hand;
  const spent: Record<string, number> = {};
  const all = mons(me);
  const used = new Set<string>();
  const abs = all.flatMap(m => { const a = !skip?.has(m.uid) && abilitiesOn(m.name, stadium) ? drawAbility(m.name) : null; return a ? [{ m, a }] : []; })
    // "Until you have N" first: the other draws only leave it less.
    .sort((x, y) => +(y.a.until !== undefined) - +(x.a.until !== undefined));
  for (const { m, a } of abs) {
    const front = me.active?.uid === m.uid;
    if ((a.active && !front) || (a.needKo && !ko) || (a.needs && !all.some(x => x.name === a.needs)) || (a.once && used.has(a.name))) continue;
    if (a.leaves && (front || all.length < 2)) continue; // the Active stays: the look-ahead has it in front
    if (a.benchTo && !me.bench.length) continue;
    if (a.ownEnergy && !m.energy.includes(a.ownEnergy)) continue;
    const pays = a.cards + (a.energy ? 1 : 0);
    if (h < pays) continue;
    const p = a.energy ? energy(a.energy, spent[a.energy] ?? 0) : 1;
    const n = a.until !== undefined ? Math.max(0, a.until - (h - pays)) : a.draws + (front ? a.activeMore : 0);
    if (p <= 0 || n <= 0) continue;
    if (a.energy) spent[a.energy] = (spent[a.energy] ?? 0) + 1;
    used.add(a.name);
    total += p * n; h += p * (n - pays);
  }
  return total;
}

/** Your best attack on the turn after their reply, and how open it leaves the attacker. `next`: the outs you have for it
 *  (Outs), or just the odds you can gust then (1 when you hold a gust; else the odds you draw one, ownGustOdds). */
function bestFollowUp(me: SimSide, opp: SimSide, c: EvalCtx, next: NextOuts, escape = 0, ko = false): FollowUp {
  const outs: Outs = typeof next === 'number' ? { gust: next } : typeof next === 'function' ? next(me, ko) : next;
  const gustNext = outs.gust;
  const myBoost = boostedTypes(mons(me), c.stadium);
  const oppBoost = boostedTypes(mons(opp), c.stadium);
  const canMove = (m: Mon) => {
    if (!me.active || me.active.uid === m.uid) return 1;
    if (freeRetreat(mons(me), me.active, c.stadium)) return 1;
    // An Ability in play that switches a Benched Pokemon of its kind in (Pecharunt ex's Subjugating Chains).
    if (mons(me).some(x => {
      const sw = abilitiesOn(x.name, c.stadium) ? abilitySwitch(x.name) : null;
      return !!sw && (!sw.type || !!pokemon(m.name)?.ty?.includes(sw.type)) && (!sw.except || m.name !== sw.except);
    })) return 1;
    const retreat = energyUnits(energyOn(me.active), boostedTypes(mons(me), c.stadium)) >= retreatFor(c.k, me.active) ? 0.9 : 0;
    // Without switch odds (the old look-ahead): half a chance when the Active can't pay its Retreat Cost.
    if (outs.switch === undefined) return retreat || 0.5;
    return 1 - (1 - retreat) * (1 - outs.switch);
  };
  // The Energy next turn's attachment may add: each kind the user plays, for sure (old) or by the odds they have one.
  const kinds = outs.energy && Object.keys(outs.energy).length ? Object.keys(outs.energy) : c.myEnergy.length ? c.myEnergy.slice(0, 3) : ['Colorless Energy'];
  const energyP = (e: string) => (outs.energy ? outs.energy[e] ?? (e === 'Colorless Energy' ? 1 : 0) : 1);
  // `pk`: the odds it Knocks Out, with what it needs (an Energy, an evolution) weighed by the odds the user has it; when
  // they don't, the same Pokemon's best attack without it.
  type Opt = { m: Mon; pm: Mon; t: Mon; koP: number; pk: number; dmg: number; quick: number; byDamage?: boolean };
  const opts: Opt[] = [];
  // Damage counters moved before that attack (Adrena-Brain): they add to the attack's target, or finish a Pokemon alone.
  const moved = followUpCounters(me, c);
  const quickOf = (pk: number, t: Mon) => { const pv = Math.min(prizeValue(t.name), me.prizesLeft); return pk * (pv >= me.prizesLeft ? W.win / W.prizes : pv); };
  for (const m of mons(me)) {
    const wm = canMove(m);
    // What it may be next turn: itself, or evolved (by the odds of the card).
    const forms: { mon: Mon; p: number }[] = [{ mon: m, p: 1 }];
    for (const ev of outs.evolve?.[m.name] ?? []) if (ev.p > 0) forms.push({ mon: { ...m, name: ev.into, line: [...m.line, ev.into] }, p: ev.p });
    // Each attachment option: no attachment (only with outs: the old look-ahead always attached), or one Energy of a kind.
    const adds: { e?: string; p: number }[] = [...(outs.energy ? [{ p: 1 }] : []), ...kinds.map(e => ({ e, p: energyP(e) })).filter(a => a.p > 0)];
    for (const t of mons(opp)) {
      const onActive = !opp.active || opp.active.uid === t.uid;
      // With counters moved onto it first, the attack lands on a Pokemon without full HP (no Sturdy, no full-HP cut).
      const hitT = moved > 0 ? { ...t, damage: t.damage + moved } : t;
      // Their Active may have left the Active Spot by then (escape): then only a gust brings it back.
      const stay = onActive && opp.active?.uid === t.uid ? 1 - escape + escape * gustNext : 1;
      let bare = 0; // its best odds with nothing it might not have (no evolution, no attachment)
      for (const f of forms) {
        const ctx = { ...atkCtx(me, opp, hitT, myBoost, oppBoost, c.stadium), twice: attacksTwice(f.mon.name, c.stadium), when: 'next' as const, attackSeq: c.seq === undefined ? undefined : c.seq + 2 };
        for (const a of adds) {
          const pm = a.e ? { ...f.mon, energy: [...f.mon.energy, a.e] } : f.mon;
          const need = f.p * a.p;
          for (const { atk, reach } of attackOptions(c.k, pm, ctx, onActive, gustNext)) {
            const dmg = atk.ko === 'exact' ? atk.damage : atk.damage + moved;
            const koP = atk.mix ? koOf(c.k, t, atk) : koChance(c.k, t, dmg);
            const wk = wm * reach * (atk.snipe ? 1 : stay) * koP;
            if (outs.energy && f.p === 1 && !a.e) bare = Math.max(bare, wk);
            const pk = need * wk + (1 - need) * bare;
            opts.push({ m, pm, t, koP, pk, dmg, quick: quickOf(pk, t), byDamage: !atk.counters && !atk.ko });
          }
        }
      }
    }
  }
  // The counters alone, with the Active staying where it is (and not attacking).
  if (moved > 0 && me.active) {
    for (const t of mons(opp)) {
      const koP = koChance(c.k, t, moved);
      if (koP > 0) opts.push({ m: me.active, pm: me.active, t, koP, pk: koP, dmg: moved, quick: quickOf(koP, t) });
    }
  }
  opts.sort((x, y) => y.quick - x.quick);
  // Not attacking at all is an option too: then the risk is just their next reply to this board.
  // (Both look two turns past this one, when a lock from their last attack has worn off.)
  const idle = lossFrom(opp, me, c, 'now').loss;
  let best: FollowUp = { prizes: 0, pWin: 0, loss3: idle, value: W.exposure * LOOK.later * idle };
  const seen = new Set<string>();
  for (const o of opts) {
    const key = `${o.m.uid}>${o.t.uid}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (seen.size > 4) break;
    const pv = Math.min(prizeValue(o.t.name), me.prizesLeft);
    // (Not their last Pokemon in play: they will likely Bench more on the turn between, which the look-ahead doesn't play.)
    const pWin = pv >= me.prizesLeft ? o.pk : 0;
    const prizes = o.pk * pv;
    let loss3 = 0;
    if (!pWin) {
      const me2 = cloneSide(me); const opp2 = cloneSide(opp);
      const i = me2.bench.findIndex(b => b.uid === o.m.uid);
      if (i >= 0) { const [nb] = me2.bench.splice(i, 1); if (me2.active) me2.bench.push(me2.active); me2.active = nb; }
      me2.active = { ...me2.active!, name: o.pm.name, line: o.pm.line, energy: o.pm.energy };
      const tgt = mons(opp2).find(x => x.uid === o.t.uid)!;
      if (o.koP >= 0.5) { if (opp2.active?.uid === tgt.uid) opp2.active = null; else opp2.bench = opp2.bench.filter(x => x.uid !== tgt.uid); }
      else tgt.damage += o.dmg;
      if (o.koP >= 0.5 && o.byDamage) opp2.lost = true;
      loss3 = lossFrom(opp2, me2, c, 'now').loss;
    }
    const value = W.prizes * prizes + W.win * pWin + W.exposure * LOOK.later * loss3;
    if (value > best.value) best = { prizes, pWin, loss3, by: o.pm.name, target: o.t.name, tuid: o.t.uid, value };
  }
  return best;
}

export interface LookDetail { reply: Reply; follow: FollowUp }

const EVOLUTIONS: Record<string, number> = evolutionCounts;

/** How many more cards the opponent's Abilities show them on their turn: draws (Trade), and looks that keep a card of
 *  the top few (Recon Directive). */
function oppAbilityLooks({ opp, ...b }: SimBoard, c: EvalCtx): number {
  const looks = mons(opp).reduce((n, m) => n + (abilitiesOn(m.name, c.stadium) ? (pokemon(m.name)?.ab ?? []).reduce((x, ab) =>
    x + +((ab.t ?? '').replace(/\s+/g, ' ').match(/^Once during your turn, you may look at the top (\d+) cards of your deck and put 1 of them into your hand/i)?.[1] ?? 0), 0) : 0), 0);
  // Their hand once they've drawn for the turn (after the line's Judge, if it plays one), and what a Knock Out this turn turns on.
  const hand = c.opp!.handKnown.length + c.opp!.handUnknown + 1, ko = koOddsOf({ opp, ...b });
  const draws = (k: boolean) => abilityDraws(opp, c.stadium, k, hand, () => c.pAttach);
  return looks + (1 - ko) * draws(false) + ko * draws(true);
}

interface Evolved { p: number; opp: SimSide; reply: Reply }
/** How many evolutions the look-ahead plays out for one board, the worst next attacks first. */
const EVO_TRIES = 3;

/**
 * The evolutions that make the opponent's next attack worse for the user, worst first, with the odds they make each: a
 * Pokémon of theirs evolves one stage (they had it in play before that turn) into a card they are known to hold, or have among
 * their unnamed hand cards, their draw and what their Abilities show them. The copies are the average in decks that play the
 * Pokémon it evolves from (evolution-counts.json; the deck types in decks.ts list no Pokémon), or as many as they have shown,
 * less those already used. Searches and Rare Candy don't count, so the odds read low. None on the first turn of the
 * player who went second (they can't evolve then).
 */
function replyEvolutions(b: SimBoard, c: EvalCtx, base: Reply): Evolved[] {
  const o = c.opp;
  if (!o || c.seq === undefined || c.seq < 2) return [];
  const cost = (r: Reply) => W.prizes * (r.prizes - r.back) + W.win * (r.pWin - r.backWin);
  const copies = (evo: string) => Math.max(EVOLUTIONS[evo] ?? 0, c.oppSeen[evo] ?? 0) - (o.out[evo] ?? 0);
  const names = new Set([...o.handKnown, ...Object.keys(c.oppSeen), ...Object.keys(EVOLUTIONS)]);
  const looks = o.handUnknown + 1 + Math.round(oppAbilityLooks(b, c));
  const found: (Evolved & { more: number })[] = [];
  const tried = new Set<string>();
  for (const m of mons(b.opp)) for (const evo of names) {
    if (!pokemon(evo) || evolvesFrom(c.k, evo) !== m.name) continue;
    const key = `${evo}|${m.uid === b.opp.active?.uid}|${m.damage}|${[...m.energy].sort().join()}|${m.tools.join()}`;
    if (tried.has(key)) continue;
    tried.add(key);
    const p = o.handKnown.includes(evo) ? 1 : pAny(o.unknown, copies(evo), looks);
    if (p <= 0) continue;
    const opp = cloneSide(b.opp);
    const e = mons(opp).find(x => x.uid === m.uid)!;
    // (It evolves on the turn it attacks: some attacks do more then, such as Kilowattrel's.)
    e.name = evo; e.line.push(evo); clearConditions(e); e.lock = undefined; e.enteredTurn = c.seq + 1;
    const reply = bestReply(b.me, opp, c);
    const more = p * (cost(reply) - cost(base));
    if (more <= 1e-9) continue;
    if (reply.a0?.uid === m.uid) reply.evolves = { from: m.name, p, q: reply.q, pWin: reply.pWin };
    found.push({ p, opp, reply, more });
  }
  return found.sort((x, y) => y.more - x.more).slice(0, EVO_TRIES);
}

type Look = { reply: number; followUp: number; exposure: number; detail?: LookDetail };

/** Two more turns played out from the end of this one. Replaces the one-turn "exposure" estimate. Where the opponent may
 *  evolve into a better attack first, both boards are played out and weighed by the odds (replyEvolutions). */
function lookAhead(b: SimBoard, c: EvalCtx, next: NextOuts): Look {
  if (lineWins(b)) return { reply: 0, followUp: 0, exposure: 0 };
  const r = bestReply(b.me, b.opp, c);
  const stay = playOut(b, c, next, r);
  // They needn't evolve: not into a bigger target the user then Knocks Out for more than the attack was worth. Of the
  // evolutions that do pay, the one that costs the user most by its odds.
  const sum = (l: Look) => l.reply + l.followUp + l.exposure;
  let best: { evo: Evolved; up: Look; cost: number } | null = null;
  for (const evo of replyEvolutions(b, c, r)) {
    const up = playOut({ ...b, opp: evo.opp }, c, next, evo.reply);
    const cost = evo.p * (sum(stay) - sum(up));
    if (cost > (best?.cost ?? 0)) best = { evo, up, cost };
  }
  if (!best) return stay;
  const { evo, up } = best;
  const mix = (x: number, y: number) => (1 - evo.p) * x + evo.p * y;
  const [s, u] = [stay.detail!, up.detail!];
  // The words come from the likelier board, or the one with an attack to name (reasonFor then says it takes an evolution).
  const sr = evo.p > 0.5 || !s.reply.attacker ? u.reply : s.reply;
  const sf = evo.p > 0.5 ? u.follow : s.follow;
  const reply: Reply = { ...sr };
  for (const f of ['q', 'prizes', 'pWin', 'self', 'back', 'backWin'] as const) reply[f] = mix(s.reply[f], u.reply[f]);
  const follow: FollowUp = { ...sf };
  for (const f of ['prizes', 'pWin', 'loss3'] as const) follow[f] = mix(s.follow[f], u.follow[f]);
  // (Only where both boards' follow-ups aim at the same Pokémon do both count for it.)
  const share = (x: FollowUp) => (x.tuid === follow.tuid ? x.koShare ?? 0 : 0);
  follow.koShare = mix(share(s.follow), share(u.follow));
  return { reply: mix(stay.reply, up.reply), followUp: mix(stay.followUp, up.followUp), exposure: mix(stay.exposure, up.exposure), detail: { reply, follow } };
}

/** The look-ahead from one board of theirs, with their reply `r` (bestReply) on it. */
function playOut(b: SimBoard, c: EvalCtx, next: NextOuts, r: Reply): Look {
  // Their board after their turn: the attacker in front with its new Energy.
  const theirs = (s: SimSide, ko: boolean) => {
    const o = cloneSide(s);
    const a = r.a0 && mons(o).find(x => x.uid === r.a0!.uid);
    if (a && r.attacker) {
      a.energy = [...r.attacker.energy];
      if (o.active?.uid !== a.uid) { o.bench = o.bench.filter(x => x.uid !== a.uid); if (o.active) o.bench.push(o.active); o.active = a; }
    } else if (o.active) o.active = withAttach(o.active, mons(o), c.stadium, false, c.opp).mon;
    else if (o.bench.length) { // they promote: assume their sturdiest Pokemon
      const i = o.bench.reduce((bi, m, j) => (maxHp(c.k, m) - m.damage > maxHp(c.k, o.bench[bi]) - o.bench[bi].damage ? j : bi), 0);
      [o.active] = o.bench.splice(i, 1);
    }
    if (ko) o.prizesLeft -= r.prizes / Math.max(r.q, 1e-9);
    delete o.lost; // what the line did to them is a turn old now
    return o;
  };
  // Branch 1: they Knock Out r.target.
  let f1: FollowUp = { prizes: 0, pWin: 0, loss3: 0, value: 0 };
  if (r.q > 0 && r.pWin < r.q) {
    const me1 = cloneSide(b.me);
    if (me1.active?.uid === r.target!.uid) me1.active = null; else me1.bench = me1.bench.filter(x => x.uid !== r.target!.uid);
    if (mons(me1).length) {
      if (r.byDamage) me1.lost = true;
      const keep = bestFollowUp(me1, theirs(b.opp, true), c, next, 0, true);
      // Destined Fight: by the odds it Knocked Out their attacker too, it is gone (they promote) and the user has taken its
      // Prize card; when that won the user the game, nothing follows (the reply counts the win).
      const s = r.self > 0 ? Math.min(1, r.self / r.q) : 0;
      f1 = keep;
      if (s > 0) {
        let gone: FollowUp = { prizes: 0, pWin: 0, loss3: 0, value: 0 };
        if (!r.backWin) {
          const o = theirs(b.opp, true);
          if (o.active?.uid === r.a0!.uid) o.active = null; else o.bench = o.bench.filter(x => x.uid !== r.a0!.uid);
          if (!o.active && o.bench.length) {
            const i = o.bench.reduce((bi, m, j) => (maxHp(c.k, m) - m.damage > maxHp(c.k, o.bench[bi]) - o.bench[bi].damage ? j : bi), 0);
            [o.active] = o.bench.splice(i, 1);
          }
          const me2 = cloneSide(me1);
          me2.prizesLeft -= r.back / r.self;
          if (mons(o).length) gone = bestFollowUp(me2, o, c, next, 0, true);
        }
        const mix1 = (k: 'prizes' | 'pWin' | 'loss3') => (1 - s) * keep[k] + s * gone[k];
        f1 = { ...keep, prizes: mix1('prizes'), pWin: mix1('pWin'), loss3: mix1('loss3') };
      }
    }
  }
  // Branch 2: no Knock Out. With no attack to make, their Active may retreat or switch out of a Knock Out: the one that
  // stood in front this turn, not one they promote after a Knock Out (they chose it already, see theirs). Its Energy
  // before their attachment: escapeOdds counts that attachment itself.
  const after = theirs(b.opp, false);
  // (Prize cards taken don't tell: they are expected values, and a Benched Knock Out leaves the Active where it stood.)
  const stood = b.opp.active && b.opp.active.uid !== b.opp.promoted ? b.opp.active : null;
  const f0 = bestFollowUp(cloneSide(b.me), after, c, next, r.a0 || !stood ? 0 : escapeOdds(stood, b.opp, c));
  const pKoNoWin = r.q - r.pWin;
  const mix = (k: 'prizes' | 'pWin' | 'loss3') => pKoNoWin * f1[k] + (1 - r.q) * f0[k];
  const main = pKoNoWin > 1 - r.q ? f1 : f0;
  const follow: FollowUp = { prizes: mix('prizes'), pWin: mix('pWin'), loss3: mix('loss3'), by: main.by, target: main.target, tuid: main.tuid, value: 0 };
  const aim = mons(b.opp).find(m => m.uid === follow.tuid);
  const pv = aim ? Math.min(prizeValue(aim.name), b.me.prizesLeft) : 0;
  if (pv > 0) follow.koShare = Math.min(1, follow.prizes / pv);
  return {
    reply: -(W.prizes * (r.prizes - r.back) + W.win * (r.pWin - r.backWin)),
    followUp: LOOK.follow * (W.prizes * follow.prizes + W.win * follow.pWin),
    exposure: W.exposure * LOOK.later * follow.loss3,
    detail: { reply: r, follow },
  };
}

/** Full score: the one-turn terms, with exposure replaced by the look-ahead. */
function evalDeep(b: SimBoard, c: EvalCtx, next: NextOuts): { total: number; terms: Terms; raw: Raw; detail?: LookDetail } {
  const one = evalBoard(b, c);
  const la = lookAhead(b, c, next);
  const terms: Terms = { ...one.terms, reply: la.reply, followUp: la.followUp, exposure: la.exposure };
  // The follow-up's Knock Out already pays for the damage on its target: take that Pokemon's pressure off, by the odds.
  const f = la.detail?.follow;
  const t = f?.tuid !== undefined ? mons(b.opp).find(m => m.uid === f.tuid) : undefined;
  if (t && t.damage > 0 && f) {
    terms.pressure -= W.pressure * prizeValue(t.name) * Math.min(1, t.damage / maxHp(c.k, t)) * (f.koShare ?? 0);
  }
  return { total: Object.values(terms).reduce((a, x) => a + x, 0), terms, raw: one.raw, detail: la.detail };
}

/** claw: the line's attack discards a card from the opponent's hand. supporterFree: the line doesn't rely on the
 *  Supporter the user actually played, so it may play its own. */
interface Candidate { board: SimBoard; plan: PlanStep[]; hl: Highlight; koP: number; uses: string[]; claw?: boolean; supporterFree?: boolean;
  /** Trainers its written-in draws play (drawOrder.ts: the user's Judge, a Bug Catching Set). */
  implicit?: string[] }

/** What is left of a hand after a line: the cards its steps take back count (Ninja Spinner's Energy). */
const keptBy = (hand: string[], c: Candidate): string[] => without([...hand, ...c.plan.flatMap(returned)], c.uses);

interface GenArgs {
  start: Snapshot; user: string; opp: string; res: string[]; k: Knowledge; seq: number; ownTurn: number;
  canAttack: boolean; canSupporter: boolean; stadium: Stadium;
  /** One of the user's Pokemon was Knocked Out during the opponent's last turn. */
  koLastTurn?: boolean;
  /** An attack's damage Knocked Out one of the user's Pokémon during the opponent's last turn (Retaliate). */
  koByAttack?: boolean;
  /** The lines only place cards before a draw, and the turn goes on from their boards: nothing is discarded at its end yet
   *  (Ignition Energy). */
  midTurn?: boolean;
  /** May the line play a Supporter gust (Boss's Orders)? False when it would be a second Supporter this turn. */
  supporterGust: boolean;
  /** Energy a search-and-attach attack actually fetched this turn (null: it wasn't used). */
  fetched: string[] | null; defaultEnergy: string;
  /** Energy an "when you evolve, attach from your deck" Ability (Infernal Reign) actually fetched this turn. */
  fetchedEvolve: string[] | null;
  /** True when the line doesn't rely on a Supporter the user played (so it may spend the Supporter itself). */
  supporterFree?: boolean;
  /** Supporters the user played this turn (a line that isn't supporterFree may play only these). */
  played?: string[];
  /** The Basic Energy kinds the user plays, most used first (for Crispin). */
  myEnergy?: string[];
  /** Cards the user played this turn, and the Abilities they used ("Lunatone|Lunar Cycle"): an effect with a condition
   *  the engine doesn't check is open to a line only if the user used it. */
  usedNow?: string[]; abilitiesUsed?: string[];
  /** The size of the line's hand when it attacks, given the cards it played from it (Powerful Hand counts them). */
  handAfter?: (played: string[]) => number;
  /** A copying attack the user used this turn and the damage it did (Seek Inspiration): see AttackCtx.copied. */
  copied?: AttackCtx['copied'];
  /** Mid-turn starts (the order check): the turn's Energy attachment, or its retreat, is already spent. */
  attachDone?: boolean; retreatDone?: boolean;
  /** Mid-turn starts (Stage, in reviewGame): the damage boosts already played this turn, the Abilities already used (by the uid of
   *  the Pokémon), and the Active the turn began with. */
  boosts?: DamageBoost[]; spent?: Map<number, Set<string>>; startActive?: number;
  /** Basic Pokémon the line keeps in hand instead of benching. */
  hold?: (card: string) => boolean;
  /** One copy of this Basic stays off the Bench: in the hand or, found by a search that benches it (Buddy-Buddy Poffin), in the deck. */
  holdOne?: string;
}

/** May this Pokémon still use this Ability, given those used so far this turn (GenArgs.spent)? */
function abilityLeft(spent: GenArgs['spent'], m: Mon, ability: string): boolean {
  if (!spent?.size) return true;
  const text = pokemon(m.name)?.ab?.find(a => a.n === ability)?.t ?? '';
  if (/can[’']t use more than 1 /i.test(text) && [...spent.values()].some(s => s.has(ability))) return false;
  return !spent.get(m.uid)?.has(ability) || /as often as you like/i.test(text);
}

/**
 * Ways to spread fetched Energy: all on one Pokemon, split between two, or "just enough": first the one Energy each
 * Ability needs (Darkness for each Munkidori without it), then what each attacker still lacks for its costliest attack
 * (or only the main attacker), and the rest on the main attacker.
 */
function placements(me: SimSide, pool: string[], to: 'any' | 'bench' | 'self' | 'eachBench', stadium: Stadium): { side: SimSide; text: string }[] {
  if (to === 'eachBench') {
    // Overflowing Wishes: one to each Benched Pokemon.
    const s = cloneSide(me);
    s.bench.forEach((m, i) => { if (pool[i]) m.energy.push(pool[i]); });
    return s.bench.length && pool.length ? [{ side: s, text: `1 ${pool[0]} to each Benched Pokémon` }] : [];
  }
  const targets = to === 'self' ? (me.active ? [me.active] : []) : to === 'bench' ? me.bench : mons(me);
  const uids = targets.map(t => t.uid);
  const out: { side: SimSide; text: string }[] = [];
  const give = (split: [number, string[]][]) => {
    const s = cloneSide(me);
    const parts: string[] = [];
    const named = new Set<string>();
    for (const [uid, en] of split) {
      if (!en.length) continue;
      const m = mons(s).find(x => x.uid === uid)!;
      m.energy.push(...en);
      parts.push(`${en.length} to ${named.has(m.name) ? 'the other ' : ''}${m.name}`);
      named.add(m.name);
    }
    out.push({ side: s, text: parts.join(', ') });
  };
  for (const u of uids) give([[u, pool]]);
  if (pool.length >= 2) {
    const h = Math.ceil(pool.length / 2);
    for (let i = 0; i < uids.length; i++) for (let j = 0; j < uids.length; j++) {
      if (i !== j) give([[uids[i], pool.slice(0, h)], [uids[j], pool.slice(h)]]);
    }
  }
  // Just enough. Attackers by their hardest hit, so the main attacker comes first.
  const boost = boostedTypes(mons(me), stadium);
  const hit = (m: Mon) => Math.max(0, ...(pokemon(m.name)?.at ?? []).map(a => (exactCounterKO(a.t) ? 300 : parseInt(a.d, 10) || 0)));
  const attackers = targets.filter(m => hit(m) > 0).sort((x, y) => hit(y) - hit(x));
  if (!attackers.length) return out;
  for (const all of [true, false]) {
    const left = [...pool];
    const gave = new Map<number, string[]>();
    const have = (m: Mon) => [...m.energy, ...(gave.get(m.uid) ?? [])];
    const put = (m: Mon, e: string) => { left.splice(left.indexOf(e), 1); gave.set(m.uid, [...(gave.get(m.uid) ?? []), e]); };
    for (const m of targets) {
      const need = counterMove(m.name)?.needType;
      const e = need && !energyOfType({ name: m.name, energy: have(m) }, need).length ? left.find(x => energyType(x) === need) : undefined;
      if (e) put(m, e);
    }
    for (const m of all ? attackers : attackers.slice(0, 1)) {
      const cost = (pokemon(m.name)?.at ?? []).reduce((c, a) => (a.c.length > c.length ? a.c : c), '');
      for (let guard = 0; left.length && !canPay(cost, energyOn({ name: m.name, energy: have(m) }), boost) && guard < 8; guard++) {
        // An Energy of a type the cost still needs, else any (for Colorless).
        const unmet = [...cost].filter(c => c !== 'C');
        for (const u of energyOn({ name: m.name, energy: have(m) })) { const i = unmet.findIndex(t => isOfType(u, t as TypeLetter)); if (i >= 0) unmet.splice(i, 1); }
        const e = left.find(x => unmet.includes(energyType(x))) ?? left[0];
        put(m, e);
      }
    }
    for (const e of [...left]) put(attackers[0], e);
    give([...gave]);
  }
  return out;
}

/**
 * An Energy-acceleration effect (energyAccel) used once on this side, greedily: each Energy goes where it lets an attack
 * be paid for (the Active first), else to a Pokemon whose attacks need its type, else the Active, else the first that
 * fits. Takes from `pool` (hand or discard counts; null for the deck, which is taken to hold what it looks for). Returns
 * what it did, or null when it attached nothing. `self`: the Pokemon whose Ability it is.
 */
function applyAccel(k: Knowledge, me: SimSide, a: Accel, pool: Record<string, number> | null, defaultEnergy: string, stadium: Stadium, self?: Mon): string | null {
  const boost = boostedTypes(mons(me), stadium);
  const fits = (m: Mon) => (a.to === 'self' ? m.uid === self?.uid : accelTargets(a, m, m !== me.active));
  const take = (want?: TypeLetter): string | undefined => {
    if (!pool) return want ? `Basic ${TYPE_NAME[want] ?? 'Colorless'} Energy` : /^basic /i.test(defaultEnergy) ? defaultEnergy : undefined;
    const e = Object.keys(pool).find(n => pool[n] > 0 && /^basic \w+ energy$/i.test(n) && (!a.type || energyType(n) === a.type) && (!want || energyType(n) === want));
    return e;
  };
  const gain = (m: Mon, e: string) => {
    const atks = (pokemon(m.name)?.at ?? []).filter(x => x.d || snipeAttack(x.t) || exactCounterKO(x.t));
    if (atks.some(x => !canPay(x.c, energyOn(m), boost) && canPay(x.c, energyOn(m, e), boost))) return 3;
    if (atks.some(x => !canPay(x.c, energyOn(m), boost) && x.c.includes(energyType(e)))) return 2;
    return evolutionCost(m.name) > energyOn(m).length ? 1 : 0;
  };
  const room = (m: Mon) => !a.counters || m.damage + 10 * a.counters < maxHp(k, m);
  const parts: string[] = [];
  const give = (m: Mon, e: string) => {
    m.energy.push(e); if (pool) pool[e]--;
    m.damage += 10 * a.counters;
    if (a.poisonsActive && m === me.active) setCondition(m, 'Poisoned', 0);
    parts.push(`${e} to ${copyName(me, m)}`);
  };
  const pick = (e: string, among: Mon[]) => among.filter(room).map((m, i) => ({ m, v: gain(m, e) * 10 + (m === me.active ? 5 : 0) - i * 0.01 }))
    .sort((x, y) => y.v - x.v)[0]?.m;
  const targets = mons(me).filter(fits);
  if (!targets.length) return null;
  if (a.to === 'each') {
    for (const m of targets.slice(0, a.most ?? targets.length)) {
      const e = take(); if (!e || !room(m)) continue;
      give(m, e);
    }
  } else {
    let one: Mon | undefined;
    for (let i = 0; i < a.count; i++) {
      // A type an attack still needs, from what the pool holds; else whatever fits.
      const kinds = a.type ? [a.type] : [...new Set((pool ? Object.keys(pool).filter(n => pool[n] > 0) : [defaultEnergy]).map(energyType))];
      let best: { m: Mon; e: string; v: number } | undefined;
      for (const t of kinds) {
        const e = take(t); if (!e) continue;
        const m = a.to === 'one' && one ? (room(one) ? one : undefined) : pick(e, targets);
        if (!m) continue;
        const v = gain(m, e);
        if (!best || v > best.v) best = { m, e, v };
      }
      if (!best) break;
      give(best.m, best.e); one = best.m;
    }
  }
  return parts.length ? parts.join(', ') : null;
}

/** Asleep and Paralyzed Pokemon can't attack (rulebook p. 16). */
const cantAttack = (m: Mon) => m.status === 'Asleep' || m.status === 'Paralyzed';

/** An attack `me`'s Active can use now, its own or one a Benched Pokemon lends it, that stops the opponent's Items next turn. */
function lockAttack(me: SimSide, stadium: Stadium) {
  const m = me.active, c = m && pokemon(m.name);
  if (!m || !c || cantAttack(m)) return undefined;
  const lent = borrowsBenchAttacks(c) ? me.bench.flatMap(b => pokemon(b.name)?.at ?? []) : [];
  return [...c.at, ...lent].find(a => itemLockOdds(a.t) > 0 && canPay(a.c, energyOn(m), boostedTypes(mons(me), stadium)) && !locked(m, a.n));
}

function boardKey(me: SimSide, op: SimSide, taken: number): string {
  const m = (x: Mon | null) => x ? `${x.name}:${[...x.energy].sort().join(',')}:${[...x.tools].sort().join(',')}:${x.damage}:${x.status ?? ''}${x.markers?.join('') ?? ''}` : '-';
  return [m(me.active), me.bench.map(m).sort().join('|'), m(op.active), op.bench.map(m).sort().join('|'), taken].join('#');
}

/** A switch Ability that can bring `newA` up (Pecharunt ex's Subjugating Chains), and the Special Condition it gives. */
function chainSwitch(me: SimSide, newA: Mon, stadium: Stadium, spent?: GenArgs['spent']): { by: string; ability: string; status?: string } | null {
  for (const m of mons(me)) {
    if (!abilitiesOn(m.name, stadium)) continue;
    const sw = abilitySwitch(m.name);
    if (!sw || !abilityLeft(spent, m, sw.ability)) continue;
    if (sw.except && newA.name === sw.except) continue;
    if (sw.type && !pokemon(newA.name)?.ty.includes(sw.type)) continue;
    return { by: m.name, ability: sw.ability, status: sw.status };
  }
  return null;
}

interface CounterVariant { me: SimSide; op: SimSide; steps: PlanStep[]; taken: number; target?: string; attachTo?: string }

/**
 * Damage-counter moves before the attack (Munkidori's Adrena-Brain: up to 3 counters from your most damaged Pokemon to
 * one of theirs). Targets: their Active (stopping at exactly N counters when your Active can use Terminal Period), up to
 * 2 Benched Pokemon the counters would Knock Out, and the Benched Pokemon where the counters weigh most (for a turn whose
 * attack Knocks Out the Active anyway, they are free damage). With two users, each may pick its own target. Always
 * includes the "no move" variant. `spent`: the Abilities already used this turn. Returns copies.
 */
function counterVariants(me: SimSide, op: SimSide, k: Knowledge, stadium: Stadium, canAttack: boolean, spent?: GenArgs['spent'], hand: string[] = []): CounterVariant[] {
  const out: CounterVariant[] = [{ me: cloneSide(me), op: cloneSide(op), steps: [], taken: 0 }];
  out.push(...blastVariants(me, op, k, stadium, hand, spent));
  const users = mons(me).filter(m => {
    const cm = counterMove(m.name);
    return !!cm && abilityLeft(spent, m, cm.ability) && abilitiesOn(m.name, stadium) && (!cm.needType || energyOfType(m, cm.needType).length > 0);
  });
  const own = mons(me).reduce((n, m) => n + m.damage / 10, 0);
  if (!users.length || own <= 0) return out;
  const reach = Math.min(own, users.reduce((n, m) => n + counterMove(m.name)!.count, 0));
  let goal: number | undefined;
  if (canAttack && me.active) {
    const boost = boostedTypes(mons(me), stadium);
    for (const a of pokemon(me.active.name)?.at ?? []) {
      const x = exactCounterKO(a.t);
      if (x && canPay(a.c, energyOn(me.active), boost)) goal = x.n;
    }
  }
  const left = (m: Mon) => maxHp(k, m) - m.damage;
  const targets = op.active ? [op.active.uid] : [];
  for (const t of [...op.bench].sort((a, b) => left(a) - left(b)).slice(0, 2)) if (left(t) <= reach * 10) targets.push(t.uid);
  const weight = (m: Mon) => prizeValue(m.name) * Math.min(1, (m.damage + 30) / maxHp(k, m));
  const pressure = op.bench.filter(t => !targets.includes(t.uid)).sort((a, b) => weight(b) - weight(a))[0];
  if (pressure) targets.push(pressure.uid);
  // Who aims where: everyone at one target, or (with two or more users) the first at one and the rest at another.
  const plans: number[][] = targets.map(t => users.map(() => t));
  if (users.length >= 2) for (const a of targets) for (const b of targets) if (a !== b) plans.push(users.map((_, i) => (i === 0 ? a : b)));
  for (const aim of plans) {
    const m2 = cloneSide(me); const o2 = cloneSide(op);
    const steps: PlanStep[] = [];
    let taken = 0; let last: string | undefined;
    for (const [i, u] of users.entries()) {
      const tgt = mons(o2).find(x => x.uid === aim[i]);
      if (!tgt) continue; // Knocked Out already
      const isActive = o2.active?.uid === tgt.uid;
      const cm = counterMove(u.name)!;
      const want = isActive && goal !== undefined ? Math.min(cm.count, goal - tgt.damage / 10) : cm.count;
      const src = mons(m2).filter(x => x.damage > 0).sort((a, b) => b.damage - a.damage)[0];
      if (!src || want <= 0) continue;
      const n = Math.min(want, src.damage / 10);
      src.damage -= n * 10; tgt.damage += n * 10;
      last = tgt.name;
      let text = `${u.name}: ${cm.ability} moves ${n} damage counter${n > 1 ? 's' : ''} from ${src.name} to ${tgt.name}`;
      if (tgt.damage >= maxHp(k, tgt)) {
        taken += Math.min(prizeValue(tgt.name), m2.prizesLeft - taken);
        if (isActive) o2.active = null; else o2.bench = o2.bench.filter(x => x.uid !== tgt.uid);
        text += ', Knocking it Out';
      }
      steps.push({ text });
    }
    if (!steps.length) continue;
    out.push({ me: m2, op: o2, steps, taken, target: last });
  }
  return out;
}

/**
 * Cursed Blast (selfKoCounters): a Benched Dusknoir or Dusclops puts its damage counters on one of the opponent's Pokemon
 * and is Knocked Out, so the opponent takes its Prize cards. One per line, at their Active, at each Benched Pokemon it
 * Knocks Out, and at their best Prize card. Never when its Prize cards would win them the game.
 */
function blastVariants(me: SimSide, op: SimSide, k: Knowledge, stadium: Stadium, hand: string[], spent?: GenArgs['spent']): CounterVariant[] {
  const out: CounterVariant[] = [];
  for (const b of mons(me)) {
    const sb = abilitiesOn(b.name, stadium) ? counterPlace(b.name) : null;
    if (!sb || !abilityLeft(spent, b, sb.ability)) continue;
    if (sb.selfKO && (b === me.active || op.prizesLeft - prizeValue(b.name) <= 0)) continue;
    if (sb.activeOnly && b !== me.active) continue;
    if (sb.discard && !hand.some(c => /^basic \w+ energy$/i.test(c) && energyType(c) === sb.discard)) continue;
    const left = (m: Mon) => maxHp(k, m) - m.damage;
    const kos = op.bench.filter(t => left(t) <= sb.count * 10);
    const best = [...op.bench].sort((x, y) => prizeValue(y.name) * Math.min(1, (y.damage + sb.count * 10) / maxHp(k, y)) - prizeValue(x.name) * Math.min(1, (x.damage + sb.count * 10) / maxHp(k, x)))[0];
    const aims = [...new Set([op.active, ...kos, best].filter((x): x is Mon => !!x).map(x => x.uid))];
    for (const uid of aims) {
      const m2 = cloneSide(me); const o2 = cloneSide(op);
      const tgt = mons(o2).find(x => x.uid === uid)!;
      tgt.damage += sb.count * 10;
      let taken = 0; let text = `${b.name}: ${sb.ability} puts ${sb.count} damage counters on ${tgt.name}`;
      if (tgt.damage >= maxHp(k, tgt)) {
        taken = Math.min(prizeValue(tgt.name), m2.prizesLeft);
        if (o2.active?.uid === uid) o2.active = null; else o2.bench = o2.bench.filter(x => x.uid !== uid);
        text += ', Knocking it Out';
      }
      if (sb.selfKO) {
        m2.bench = m2.bench.filter(x => x.uid !== b.uid);
        o2.prizesLeft -= prizeValue(b.name);
        text += ` (${b.name} is Knocked Out: they take ${prizeValue(b.name)} Prize card${prizeValue(b.name) > 1 ? 's' : ''})`;
      } else if (sb.discard) text += ` (discarding a Basic ${TYPE_NAME[sb.discard] ?? ''} Energy from your hand)`;
      out.push({ me: m2, op: o2, steps: [{ text, ...(sb.selfKO ? { discards: [...b.line, ...b.energy, ...b.tools] } : {}) }], taken, target: tgt.name });
    }
  }
  return out;
}

/** Did an attack's damage Knock Out one of `user`'s Pokémon in this turn's events (not counters, a Checkup or an Ability)? */
function knockedOutByAttack(turn: LogEvent[], user: string): boolean {
  const hit = new Set<string>();
  for (const e of turn) {
    if (e.kind === 'checkup') break;
    if (e.kind === 'attack' && e.targetOwner === user && e.damage! > 0) hit.add(e.target!);
    // Damage to a Pokémon the attack's line doesn't name: "- Me's Budew took 30 damage."
    const took = e.sub ? /^(.+?)'s (.+?) took \d+ damage\.?$/.exec(e.raw.replace(/’/g, "'")) : null;
    if (took && took[1] === user) hit.add(took[2]);
    if (e.kind === 'ko' && e.owner === user && hit.has(e.card!)) return true;
  }
  return false;
}

/** What a line's attack may hang on beyond its board: the Active at the turn's start, a Knock Out by an attack last turn, the discard pile. */
interface TurnFacts { from?: number; lost?: boolean; discard?: string[] }

/** One attack in a line: the best attack the Active can pay for, with this turn's boosts. Mutates `op`. */
interface Strike { koP: number; taken: number; claw: boolean; text: string; target: string; atkText?: string; atkName?: string; back?: PlannedAttack['back'] }
function strike(k: Knowledge, me: SimSide, op: SimSide, stadium: Stadium, turn: DamageBoost[], takenSoFar: number, seq?: number, copied?: AttackCtx['copied'], facts?: TurnFacts): Strike | null {
  if (!me.active || !op.active || cantAttack(me.active)) return null;
  const myB = boostedTypes(mons(me), stadium); const opB = boostedTypes(mons(op), stadium);
  const left = me.prizesLeft - takenSoFar;
  // The Active, or a Benched Pokemon a snipe can reach (Roaring Scream): whichever takes more Prize cards.
  const aim = (t: Mon, onBench: boolean) => {
    const ctx = atkCtx(me, op, t, myB, opB, stadium);
    const movedUp = facts?.from !== undefined && me.active!.uid !== facts.from;
    const atk = bestAttack(k, me.active!, { ...ctx, movedUp, lost: facts?.lost, discard: facts?.discard, copied, attackerTaken: (ctx.attackerTaken ?? 0) + takenSoFar, turn, attackSeq: seq, ...(onBench ? { benched: true, snipeOnly: true } : {}) });
    if (!atk) return null;
    // Chaos Crawler and the like: the attack does nothing to it this turn (a Knock Out by effect still works, unless the
    // shield stops effects too).
    if (shielded(t, seq, !!atk.ko || !!atk.counters)) return null;
    const koP = koOf(k, t, atk);
    return { atk, tgt: t, onBench, koP, value: koP * Math.min(prizeValue(t.name), left) };
  };
  let best = aim(op.active, false);
  for (const b of op.bench) {
    const p = aim(b, true);
    if (p && p.value > 0 && (!best || p.value > best.value)) best = p;
  }
  if (!best) return null;
  const { atk, tgt, onBench, koP } = best;
  const where = onBench ? ' (on the Bench)' : '';
  const what = atk.ko === 'exact'
    ? `${atk.name}: Knocks Out ${tgt.name} (exactly ${tgt.damage / 10} damage counters)`
    : atk.ko === 'effect' ? `${atk.name}: Knocks Out ${tgt.name} (it has a Special Condition)`
    : atk.counters ? `${atk.name}: ${atk.damage / 10} damage counters on ${tgt.name}${koP >= 0.9 ? ', Knocking it Out' : koP >= 0.5 ? ', likely a KO' : ''}`
    : `${atk.name} for ${atk.fromDb ? '' : '~'}${atk.damage} on ${tgt.name}${where}${koP >= 0.9 ? ', Knocking it Out' : koP >= 0.5 ? ', likely a KO' : ''}`;
  const payers = (atk.back?.from ?? []).map(uid => mons(me).find(m => m.uid === uid));
  const paid = !atk.back ? '' : atk.back.to === 'discard'
    ? `, discarding ${atk.back.cards.map((e, i) => (!payers[i] || payers[i] === me.active ? e : `${e} from ${payers[i].name}`)).join(' and ')}`
    : `, putting ${atk.back.cards.join(' and ')} back into your ${atk.back.to}`;
  tgt.damage += atk.ko ? 0 : atk.damage;
  let taken = 0;
  if (koP >= 0.5) {
    if (!atk.ko && !atk.counters) op.lost = true;
    taken = koP * Math.min(prizeValue(tgt.name), left);
    if (onBench) op.bench = op.bench.filter(x => x.uid !== tgt.uid); else op.active = null;
  }
  // What the attack does to its user afterwards: Jungle Dump heals 30, Wood Hammer does 30 to itself.
  // Ninja Spinner's bonus takes a Water Energy off it; Bellowing Thunder's damage, Energy off any of its side's Pokemon.
  atk.back?.cards.forEach((e, i) => {
    const m = payers[i] ?? me.active!;
    m.energy.splice(m.energy.indexOf(e), 1);
  });
  const own = attackSelf(atk.text);
  if (own.heal || own.recoil) me.active.damage = Math.max(0, me.active.damage - own.heal) + own.recoil;
  // On a Defending Pokemon still standing: Growl, Bind Down for their next turn; Push Down sends it to the Bench (they
  // choose the new Active: taken to be the one with the most Energy, their likeliest attacker).
  if (!onBench && op.active?.uid === tgt.uid) {
    const fx = defenderEffect(atk.text);
    if (fx && seq !== undefined) {
      if (fx.less) tgt.weak = { seq, less: fx.less };
      if (fx.noRetreat) tgt.noRetreat = seq;
    }
    if (pushesOut(atk.text) && op.bench.length) {
      const oppB = boostedTypes(mons(op), stadium);
      const i = op.bench.reduce((bi, b, j) => (energyUnits(energyOn(b), oppB) > energyUnits(energyOn(op.bench[bi]), oppB) ? j : bi), 0);
      const up = op.bench[i];
      clearConditions(tgt); tgt.lock = undefined; tgt.shield = undefined;
      op.bench.splice(i, 1, tgt); op.active = up;
    }
  }
  // "During your next turn, this Pokémon can't use ...": the look-ahead's follow-up attack respects it.
  const lock = attackLock(atk.text);
  if (lock) me.active.lock = { ...lock, pending: true };
  const shield = attackShield(atk.text);
  if (shield && seq !== undefined) me.active.shield = { seq, ...shield };
  return { koP, taken, claw: attackDiscardsFromHand(atk.text), text: `${me.active.name} uses ${what}${paid}`, target: tgt.name, atkText: atk.text, atkName: atk.name, ...(atk.back ? { back: atk.back } : {}) };
}

/** Most spreads tried for one attack (after removing ones that leave the same board). */
const SPREAD_MAX = 8;

/** Fewest of `n` damage counters that Knock Out `m` (by koChance's 0.9 bar), or null if `n` can't. */
function countersToKO(k: Knowledge, m: Mon, n: number): number | null {
  for (let c = 1; c <= n; c++) if (koChance(k, m, c * 10) >= 0.9) return c;
  return null;
}

/** `koOdds`: the chance its counters Knock Out at least one Pokemon. */
interface Spread { op: SimSide; taken: number; text: string; target?: string; koOdds: number }

/**
 * Ways to place an attack's "N damage counters on your opponent's (Benched) Pokemon in any way you like" (Phantom Dive),
 * after its damage: every set of Pokemon the counters can Knock Out together (the rest on the Pokemon where they weigh
 * most), all N on each of the three Pokemon where they weigh most, and an even split between the top two. "Weigh":
 * Prize value times the share of its HP that would be gone, as for Adrena-Brain's targets. `left`: Prize cards the user
 * still needs. Returns copies; with no target the counters go nowhere.
 */
function spreadVariants(k: Knowledge, op: SimSide, sp: { n: number; benchOnly: boolean }, left: number, atkName = 'The attack'): Spread[] {
  const targets = [...op.bench, ...(!sp.benchOnly && op.active ? [op.active] : [])];
  if (!targets.length) return [{ op: cloneSide(op), taken: 0, text: `${atkName}: no Benched Pokémon to put damage counters on`, koOdds: 0 }];
  const weight = (m: Mon) => prizeValue(m.name) * Math.min(1, (m.damage + sp.n * 10) / maxHp(k, m));
  const byWeight = [...targets].sort((a, b) => weight(b) - weight(a));
  const plans: Map<number, number>[] = [];
  // Knock Outs: every set of Pokemon (of the five cheapest to finish) the counters can finish together.
  const koable = targets.map(m => ({ m, c: countersToKO(k, m, sp.n) })).filter((x): x is { m: Mon; c: number } => x.c !== null)
    .sort((a, b) => a.c - b.c).slice(0, 5);
  const fits = (mask: number) => koable.reduce((n, x, i) => n + (mask & (1 << i) ? x.c : 0), 0) <= sp.n;
  const masks: number[] = [];
  for (let mask = 1; mask < 1 << koable.length; mask++) if (fits(mask)) masks.push(mask);
  // Only the largest sets: a smaller one leaves counters over that the larger one turns into a Knock Out.
  for (const mask of masks.filter(a => !masks.some(b => b !== a && (a & b) === a))) {
    const set = koable.filter((_, i) => mask & (1 << i));
    const used = set.reduce((n, x) => n + x.c, 0);
    const plan = new Map(set.map(x => [x.m.uid, x.c]));
    const rest = byWeight.find(m => !plan.has(m.uid));
    if (sp.n > used) { const u = rest?.uid ?? set[0].m.uid; plan.set(u, (plan.get(u) ?? 0) + sp.n - used); }
    plans.push(plan);
  }
  for (const m of byWeight.slice(0, 3)) plans.push(new Map([[m.uid, sp.n]]));
  if (byWeight.length >= 2) plans.push(new Map([[byWeight[0].uid, Math.ceil(sp.n / 2)], [byWeight[1].uid, Math.floor(sp.n / 2)]]));
  const out: Spread[] = [];
  const seen = new Set<string>();
  for (const plan of plans) {
    const key = [...plan].sort((a, b) => a[0] - b[0]).map(([u, c]) => `${u}:${c}`).join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    const o = cloneSide(op);
    let taken = 0; let target: string | undefined; let none = 1;
    const parts: string[] = [];
    for (const [u, c] of plan) {
      const t = mons(o).find(x => x.uid === u)!;
      const p = koChance(k, t, c * 10);
      t.damage += c * 10;
      none *= 1 - p;
      let part = `${c} on ${t.name}`;
      if (p >= 0.5) {
        taken += p * Math.min(prizeValue(t.name), Math.max(0, left - taken));
        if (o.active?.uid === u) o.active = null; else o.bench = o.bench.filter(x => x.uid !== u);
        part += p >= 0.9 ? ' (Knocked Out)' : ' (likely Knocked Out)';
        target = t.name;
      }
      parts.push(part);
    }
    out.push({ op: o, taken, target, text: `${atkName}: ${sp.n} damage counters, ${parts.join(', ')}`, koOdds: 1 - none });
    if (out.length >= SPREAD_MAX) break;
  }
  return out;
}

/**
 * The uid of the Active `side` ends the turn with (snapshots `from`..`to`) if they put it in after their Active was Knocked
 * Out during it (it left play, rather than going to the Bench); undefined when it stood in front (or was gusted up).
 */
function promotedAfterKo(snaps: Snapshot[], side: string, from: number, to: number): number | undefined {
  let promoted: number | undefined;
  let koed = false;
  for (let i = from; i <= to && i < snaps.length; i++) {
    const s = snaps[i].sides[side];
    const prev = i > from ? snaps[i - 1].sides[side] : undefined;
    if (prev?.active && s.active?.uid !== prev.active.uid) {
      const gone = ![s.active, ...s.bench].some(m => m?.uid === prev.active!.uid);
      koed = gone;
      promoted = undefined;
    }
    if (koed && s.active) { promoted = s.active.uid; koed = false; }
  }
  const end = snaps[Math.min(to, snaps.length - 1)].sides[side];
  return end.active && end.active.uid === promoted ? promoted : undefined;
}

/** After a Knock Out, the opponent promotes the Benched Pokemon that gives up least to our next attack (Festival Lead's second one). */
function oppPromote(k: Knowledge, me: SimSide, op: SimSide, stadium: Stadium, turn: DamageBoost[]): void {
  if (op.active || !op.bench.length || !me.active) return;
  const score = (t: Mon) => {
    const ctx = atkCtx(me, op, t, boostedTypes(mons(me), stadium), boostedTypes(mons(op), stadium), stadium);
    const atk = bestAttack(k, me.active!, { ...ctx, defender: t, turn });
    const ko = atk ? koOf(k, t, atk) : 0;
    return ko * prizeValue(t.name) * 1000 - (maxHp(k, t) - t.damage);
  };
  const i = op.bench.reduce((bi, t, j) => (score(t) < score(op.bench[bi]) ? j : bi), 0);
  [op.active] = op.bench.splice(i, 1);
  op.promoted = op.active.uid;
}

const BOOST_VS: Record<DamageBoost['vs'], string> = { any: '', ex: ' to Pokémon ex', V: ' to Pokémon V', exOrV: ' to Pokémon ex and V' };

function generate({ start, user, opp, res, k, seq, ownTurn, canAttack, canSupporter, supporterGust, stadium, fetched, fetchedEvolve, defaultEnergy, supporterFree, played = [], myEnergy = [], usedNow = [], abilitiesUsed = [], handAfter, copied, attachDone = false, retreatDone = false, koByAttack = false, midTurn = false, boosts = [], spent, startActive = start.sides[user].active?.uid, hold, holdOne }: GenArgs): Candidate[] {
  const out: Candidate[] = [];
  const seenBoards = new Map<string, number>();
  const resCount = countOf(res);
  const has = (c: string) => (resCount[c] ?? 0) > 0;
  /** A Supporter needs this turn's Supporter: allowed on a line that doesn't rely on the one the user played, or if it is that one. */
  const mayPlay = (c: string) => !isSupporter(c) || (canSupporter && (!!supporterFree || played.includes(c)));
  const basics = res.filter(c => isBasicPokemon(k, c) && (pokemon(c) || k.mons[c]) && !hold?.(c)).filter((c, i, all) => c !== holdOne || i !== all.lastIndexOf(c));
  const evos = res.filter(c => !isBasicPokemon(k, c) && evolvesFrom(k, c));
  const candy = has('Rare Candy') ? res.filter(c => basicOf(k, c) && (pokemon(c)?.st === 2 || k.mons[c]?.candyFrom)) : [];
  const energies = [...new Set(res.filter(c => trainer(c) === undefined && /energy/i.test(c)))].slice(0, 3);
  const gusts = res.filter(c => isGust(c) && (trainer(c)?.k !== 'Supporter' || (canSupporter && supporterGust))).sort((a, b) => +gustBasicOnly(a) - +gustBasicOnly(b));
  const gustCard = gusts[0];
  // Item switches first; a Supporter switch (Kieran) only when nothing else brings the Pokemon up, since it costs the Supporter.
  const switchCard = res.find(c => isSwitch(c) && !isSupporter(c));
  const supSwitch = res.find(c => isSwitch(c) && isSupporter(c) && mayPlay(c));
  const moveCards = res.filter(c => moveEnergy(c));
  const twoPrizeBasics = basics.some(b => prizeValue(b) >= 2);
  const startDiscard = start.sides[user].discard;
  const healCard = res.find(c => healItem(c));
  const retreatTool = res.find(isRetreatTool);
  const tools = [...new Set(res.filter(c => trainer(c)?.k === 'Pokémon Tool' && !isRetreatTool(c)))];
  const boostCards = canAttack ? [...new Set(res.filter(c => turnBoost(c) && mayPlay(c) && (!turnBoost(c)!.lastCard || played.includes(c))))] : [];
  const crispin = res.find(c => energySearchSupporter(c) && mayPlay(c));
  const wally = res.find(c => megaFullHeal(c) && mayPlay(c));
  // Energy acceleration from Trainers (energyAccel): Items on every line, a Supporter as a line of its own (it spends the
  // turn's Supporter, so lines without it keep a Boss's Orders open).
  const accelOk = (c: string) => { const a = energyAccel(trainer(c)?.t); return !!a && (!a.conditional || usedNow.includes(c)); };
  const accelItems = [...new Set(res.filter(c => !isSupporter(c) && accelOk(c)))];
  const accelSups: (string | null)[] = [null, ...new Set(res.filter(c => isSupporter(c) && mayPlay(c) && accelOk(c) && !energySearchSupporter(c)))];
  const kinds = [...new Set([...myEnergy, defaultEnergy])].filter(e => /^basic \w+ energy$/i.test(e)).slice(0, 2);
  const left = (uses: string[], c: string) => (resCount[c] ?? 0) - uses.filter(u => u === c).length;
  /** Could this Pokemon attack now, or next turn after one more Energy of a kind the user plays? */
  const soon = (m: Mon, side: SimSide) => {
    const boost = boostedTypes(mons(side), stadium);
    return !!pokemon(m.name)?.at.some(x => (x.d || exactCounterKO(x.t)) && [null, ...kinds].some(e => canPay(x.c, e ? energyOn(m, e) : energyOn(m), boost)));
  };

  // Two lines that leave the same board: keep the one that spends fewer cards (attaching to Munkidori, not attaching to
  // Mega Audino ex and then moving it over with Energy Switch).
  /** `koOdds`: the chance the line Knocks Out at least one of their Pokemon (see SimBoard). */
  const push = (me: SimSide, op: SimSide, plan: PlanStep[], hl: Highlight, koP: number, taken: number, uses: string[], claw = false, koOdds = taken > 0 ? 1 : 0, itemLock = 0) => {
    if (!midTurn) endTurn(me);
    checkup(me); checkup(op);
    // (koOdds too: two lines can leave the same board with a different chance of a Knock Out, which Unfair Stamp reads.)
    const key = `${boardKey(me, op, taken)}#${koOdds.toFixed(3)}#${itemLock}${op.lost ? '#lost' : ''}`;
    const at = seenBoards.get(key);
    if (at !== undefined && (out[at].uses.length < uses.length || (out[at].uses.length === uses.length && out[at].plan.length <= plan.length))) return;
    me.prizesLeft -= taken;
    const c = { board: { me, opp: op, prizesTaken: taken, koOdds, itemLock }, plan, hl, koP, uses, claw, supporterFree };
    if (at !== undefined) out[at] = c; else { seenBoards.set(key, out.length); out.push(c); }
  };

  for (const benchMode of twoPrizeBasics ? ['all', 'safe'] : ['all']) {
    const me0 = cloneSide(start.sides[user]);
    const steps0: PlanStep[] = [];
    const hl0: Highlight = { benched: [], evolved: [] };
    for (const b of basics) {
      if (me0.bench.length >= 5) break;
      if (benchMode === 'safe' && prizeValue(b) >= 2) continue;
      me0.bench.push({ uid: -1000 - me0.bench.length, name: b, line: [b], energy: [], tools: [], damage: 0, enteredTurn: seq });
      steps0.push({ text: `Bench ${b}` }); hl0.benched!.push(b);
    }
    if (ownTurn > 1) {
      // "When you play this Pokémon from your hand to evolve, attach Energy from your deck" (Infernal Reign): onto the
      // Pokemon that evolved. What the user's own use of it fetched is used once; otherwise the most it can find.
      let fetchedLeft = fetchedEvolve;
      const onEvolve = (m: Mon) => {
        // Enriching Melody: heal all damage from the Pokemon worth most that has damage.
        const eh = abilitiesOn(m.name, stadium) ? evolveHeal(m.name) : null;
        const hurt = eh ? mons(me0).filter(x => x.damage > 0).sort((x, y) => prizeValue(y.name) * y.damage - prizeValue(x.name) * x.damage)[0] : undefined;
        if (hurt) { steps0.push({ text: `${m.name}: ${eh} (heal ${hurt.damage} from ${hurt.name})` }); hurt.damage = 0; }
        // Punk Up may spread its Energy over any of the user's Marnie's Pokemon; the engine's line puts it all on the one
        // that evolved, the Pokemon it powers up.
        const ie = onEvolveAttach(m.name);
        if (!ie || ie.isAttack || !abilitiesOn(m.name, stadium)) return;
        const pool = fetchedLeft ?? Array(expectedDeckAttach(ie)).fill(ie.type ? `Basic ${TYPE_NAME[ie.type]} Energy` : defaultEnergy);
        fetchedLeft = null;
        if (!pool.length) return;
        m.energy.push(...pool);
        steps0.push({ text: `${copyName(me0, m)}: ${ie.name} (${pool.length} ${pool[0]} to ${copyName(me0, m)})` });
      };
      // Forest of Vitality lets a Grass Pokemon played (or evolved) this turn evolve too, after any copy in play since
      // before the turn: lower stages first then, so Bulbasaur can go to Ivysaur and on to Mega Venusaur ex in one turn.
      const stageOf = (c: string) => pokemon(c)?.st ?? 1;
      const sameTurn = (evo: string) => evolvesSameTurn(stadium, evolvesFrom(k, evo)!, evo);
      const order = evos.some(sameTurn) ? [...evos].sort((a, b) => stageOf(a) - stageOf(b)) : evos;
      for (const evo of order) {
        const from = evolvesFrom(k, evo)!;
        const m = mons(me0).find(x => x.name === from && x.enteredTurn < seq) ?? (sameTurn(evo) ? mons(me0).find(x => x.name === from) : undefined);
        if (m) { const was = copyName(me0, m); m.name = evo; m.line.push(evo); m.enteredTurn = seq; clearConditions(m); m.lock = undefined; m.shield = undefined; steps0.push({ text: `Evolve ${was} into ${evo}` }); hl0.evolved!.push(evo); onEvolve(m); }
      }
      let candies = resCount['Rare Candy'] ?? 0;
      for (const st2 of candy) {
        if (candies <= 0) break;
        const from = basicOf(k, st2)!;
        const m = mons(me0).find(x => x.name === from && x.enteredTurn < seq);
        if (m) { const was = copyName(me0, m); m.name = st2; m.line.push(st2); m.enteredTurn = seq; clearConditions(m); m.lock = undefined; m.shield = undefined; candies--; steps0.push({ text: `Rare Candy ${was} into ${st2}` }); hl0.evolved!.push(st2); onEvolve(m); }
      }
    }

    // Crispin: one Basic Energy from the deck onto a Pokemon it powers up (else the Active), and one of a different type to
    // the hand (for this turn's attachment). If the user played it, what it put in hand is already in `res`.
    type Crisp = { attach?: [number, string]; hand?: string };
    const crispOpts: (Crisp | null)[] = [null];
    if (crispin) {
      const fresh = !played.includes(crispin);
      const boost = boostedTypes(mons(me0), stadium);
      const powers = (m: Mon, e: string) => !!pokemon(m.name)?.at.some(a => a.d && !canPay(a.c, energyOn(m), boost) && canPay(a.c, energyOn(m, e), boost));
      if (kinds.length >= 2) {
        for (const [i, e] of kinds.entries()) {
          const up = mons(me0).filter(m => powers(m, e)).slice(0, 2);
          for (const m of up.length ? up : me0.active ? [me0.active] : []) crispOpts.push({ attach: [m.uid, e], hand: fresh ? kinds[1 - i] : undefined });
        }
      } else if (kinds.length === 1 && fresh) crispOpts.push({ hand: kinds[0] }); // only one type in the deck: it goes to the hand
    }

    const opp0 = cloneSide(start.sides[opp]);
    const gustable = opp0.bench.map((t, i) => [t, i] as const).filter(([t]) => !gustCard || !gustBasicOnly(gustCard) || isBasicPokemon(k, t.name));
    // Without a gust card, an evolution that gusts as it comes into play (Heave-Ho Catcher), if this line evolves into it.
    const evoGustBy = gustCard ? undefined : hl0.evolved!.find(e => abilitiesOn(e, stadium) && evolveGust(e));
    const gustBy = gustCard ?? (evoGustBy ? `${evoGustBy}'s ${evolveGust(evoGustBy)}` : undefined);
    const gustOpts: (number | null)[] = [null, ...(gustBy && canAttack ? gustable.map(([, i]) => i) : [])];
    const actives: (number | null)[] = [null, ...me0.bench.map((_, i) => i)];

    for (const sup of accelSups) for (const cr of crispOpts) {
    if (sup && cr) continue; // Crispin is a Supporter too
    const supAccel = sup ? energyAccel(trainer(sup)!.t)! : null;
    const canAtk = canAttack && !supAccel?.endsTurn; // Misty's Vitality ends the turn
    const crHand = cr?.hand && !energies.includes(cr.hand) ? [cr.hand] : [];
    const attachOpts: ([number, string] | null)[] = [null];
    if (!attachDone) for (const m of mons(me0)) for (const en of [...energies, ...crHand]) attachOpts.push([m.uid, en]);

    for (const g of gustOpts) for (const a of actives) for (const at of attachOpts) {
      const me = cloneSide(me0); const op = cloneSide(opp0);
      const plan = [...steps0]; const hl: Highlight = { ...hl0 };
      const uses: string[] = [];
      const hand = countOf([...res, ...crHand]);
      /** A switch that puts up a Pokemon worth more Prize cards than the one it replaces (from a Pokemon with no Special
       *  Condition to escape); judged once the line's Energy is in place (see soon). */
      let exposed = false;
      if (cr) {
        uses.push(crispin!);
        const tgt = cr.attach && mons(me).find(x => x.uid === cr.attach![0])!;
        if (tgt) tgt.energy.push(cr.attach![1]);
        const parts = [tgt ? `attach ${cr.attach![1]} to ${copyName(me, tgt)}` : '', cr.hand ? `${cr.hand} to your hand` : ''].filter(Boolean);
        plan.push({ text: `${crispin}: ${parts.join(', ')}` });
      }
      if (at) {
        const m = mons(me).find(x => x.uid === at[0])!;
        m.energy.push(at[1]); hand[at[1]]--;
        plan.push({ text: `Attach ${at[1]} to ${copyName(me, m)}` }); hl.attachTo = m.name;
      }
      // energy-acceleration Abilities we understand (e.g. "attach a Basic Grass Energy from your hand to this Pokemon")
      const discardPool = countOf(startDiscard);
      const handBefore = { ...hand }; let drew = 0; // the cards drawn for an Energy taken from the hand (Teal Dance)
      for (const m of mons(me)) {
        if (!abilitiesOn(m.name, stadium)) continue;
        const ab = accelAbility(m.name);
        if (!ab || ab.counters || !abilityLeft(spent, m, ab.ability)) continue; // Abilities that cost damage counters go on the attacker, once it's chosen (below)
        for (let i = 0; i < ab.times; i++) {
          const pool = ab.from === 'hand' ? hand : discardPool;
          const en = Object.keys(pool).find(n => pool[n] > 0 && energyType(n) === ab.type);
          if (!en) break;
          const target = ab.self ? m : [me.active, ...me.bench].find(x => x && accelFits(ab, x, x !== me.active));
          if (!target) break;
          target.energy.push(en); pool[en]--;
          if (ab.from === 'hand') { const d = drawAbility(m.name); if (d?.name === ab.ability) drew += d.draws; }
          plan.push({ text: `${copyName(me, m)}: ${ab.ability} (${en} to ${copyName(me, target)})` });
        }
      }
      // Other Energy acceleration (energyAccel): Abilities in play, Items, and this line's Supporter.
      const poolFor = (a: Accel) => (a.from === 'hand' ? hand : a.from === 'discard' ? discardPool : null);
      for (const m of mons(me)) {
        if (!abilitiesOn(m.name, stadium) || accelAbility(m.name)) continue;
        for (const ab of pokemon(m.name)?.ab ?? []) {
          const a = energyAccel(ab.t);
          if (!a || a.endsTurn || (a.conditional && !abilitiesUsed.includes(`${m.name}|${ab.n}`)) || !abilityLeft(spent, m, ab.n)
            // (One that goes off as its Pokémon is benched: not for a Pokémon benched before this point of the turn.)
            || (a.onBench && (m.enteredTurn !== seq || (!!spent && m.uid >= 0)))) continue;
          for (let i = 0; i < a.times; i++) {
            const did = applyAccel(k, me, a, poolFor(a), defaultEnergy, stadium, m);
            if (!did) break;
            plan.push({ text: `${copyName(me, m)}: ${ab.n} (${did})` });
          }
        }
      }
      for (const c of [...accelItems, ...(sup ? [sup] : [])]) {
        const a = energyAccel(trainer(c)!.t)!;
        for (let n = left(uses, c); n > 0; n--) {
          const did = applyAccel(k, me, a, poolFor(a), defaultEnergy, stadium);
          if (!did) break;
          uses.push(c); plan.push({ text: `${c}: ${did}` });
          if (isSupporter(c)) break;
        }
      }
      // The Energy all of these took from the hand (Teal Dance, Electric Streamer).
      const fromHand = Object.keys(handBefore).flatMap(c => Array<string>(handBefore[c] - (hand[c] ?? 0)).fill(c));
      if (a !== null) {
        if (!me.active) continue;
        const newA = me.bench[a];
        const chain = chainSwitch(me, newA, stadium, spent);
        let status: string | undefined;
        let gone = false; // Teleporter: the old Active goes into the deck, not to the Bench
        // Asleep or Paralyzed Pokemon can't retreat (switching by card or Ability still works).
        // Nor can one under Bind Down from the opponent's last turn.
        const canRetreat = !retreatDone && me.active.status !== 'Asleep' && me.active.status !== 'Paralyzed' && me.active.noRetreat !== seq - 1;
        const teleport = abilitiesOn(me.active.name, stadium) ? selfShuffleSwitch(me.active.name) : null;
        if (switchCard) { plan.push({ text: `${switchCard}: bring up ${copyName(me, newA)}` }); uses.push(switchCard); }
        else if (canRetreat && freeRetreat(mons(me), me.active, stadium)) plan.push({ text: `Retreat ${copyName(me, me.active)} for ${copyName(me, newA)} (no Retreat Cost)` });
        else if (teleport && me.active.energy.length + me.active.tools.length === 0) {
          gone = true;
          plan.push({ text: `${copyName(me, me.active)}: ${teleport} (it goes into your deck); ${copyName(me, newA)} moves up`, returns: { to: 'deck', cards: [...me.active.line] } });
        } else if (chain) {
          status = chain.status;
          plan.push({ text: `${chain.by}: ${chain.ability} brings up ${copyName(me, newA)}${status ? ` (now ${status})` : ''}` });
        } else {
          // A retreat-reducing Tool from hand (Air Balloon) goes on first when it saves Energy.
          const cost0 = retreatFor(k, me.active);
          const bal = retreatTool && !me.active.tools.length ? retreatTool : undefined;
          const cost = bal ? Math.min(cost0, retreatFor(k, { ...me.active, tools: [bal] })) : cost0;
          // Wild Growth: a Basic Grass Energy pays 2 toward the cost.
          const paid = canRetreat ? retreatDiscard(me.active, cost, boostedTypes(mons(me), stadium)) : null;
          if (paid) {
            if (cost < cost0) { me.active.tools.push(bal!); uses.push(bal!); plan.push({ text: `Attach ${bal} to ${copyName(me, me.active)}` }); }
            for (const e of paid) me.active.energy.splice(me.active.energy.indexOf(e), 1);
            plan.push({ text: `Retreat ${copyName(me, me.active)} for ${copyName(me, newA)}`, ...(paid.length ? { discards: paid } : {}) });
          } else if (supSwitch && !uses.some(isSupporter)) {
            plan.push({ text: `${supSwitch}: bring up ${copyName(me, newA)}` }); uses.push(supSwitch);
          } else continue;
        }
        exposed = prizeValue(newA.name) > prizeValue(me.active.name) && !me.active.status && !me.active.markers;
        clearConditions(me.active); me.active.lock = undefined; me.active.shield = undefined;
        me.bench.splice(a, 1); if (!gone) me.bench.push(me.active); me.active = newA; if (status) setCondition(newA, status, seq);
      }
      if (g !== null) {
        if (gustCard && isSupporter(gustCard) && uses.some(isSupporter)) continue; // one Supporter per turn
        const t = op.bench[g];
        const twin = mons(op).some(m => m !== t && m.name === t.name);
        const which = twin ? [t.damage ? `${t.damage} damage` : 'undamaged', t.energy.length ? `${t.energy.join(' and ')} attached` : 'no Energy', ...t.tools].join(', ') : undefined;
        op.bench.splice(g, 1); if (op.active) { clearConditions(op.active); op.active.lock = undefined; op.active.shield = undefined; op.bench.push(op.active); }
        op.active = { ...t, status: gustCard && /new Active Pok[eé]mon is now Confused/i.test(gustText(gustCard)) ? 'Confused' : undefined };
        plan.push({ text: `${gustBy} on ${t.name}`, ...(which ? { which } : {}) }); hl.gust = t.name; if (gustCard) uses.push(gustCard);
      }

      // Energy Abilities that cost damage counters (Psychic Embrace), onto the attacker: until it can attack, or, when its
      // damage grows with its own damage counters (Balloon Blast, Roaring Scream), as often as it safely can. Never onto a
      // Pokemon it would Knock Out.
      // Lines are tried both with and without it, and only on a turn that can attack.
      const bases = [{ me, plan }];
      const embrace = mons(me).map(m => (abilitiesOn(m.name, stadium) ? { m, ab: accelAbility(m.name) } : null))
        .find(x => x?.ab && x.ab.counters > 0 && !x.ab.self && !x.ab.benchOnly);
      if (embrace && canAtk && me.active && accelFits(embrace.ab!, me.active, false)) {
        const ab = embrace.ab!; const me1 = cloneSide(me); const plan1 = [...plan]; const tgt = me1.active!;
        const pool = { ...(ab.from === 'hand' ? hand : discardPool) };
        const en = Object.keys(pool).find(n => pool[n] > 0 && energyType(n) === ab.type);
        const boost = boostedTypes(mons(me1), stadium);
        const scales = !!pokemon(tgt.name)?.at.some(x => /damage counter on this pok/i.test(x.t ?? '') && (!x.d || /[+×x]$/.test(x.d)));
        const ready = () => !!pokemon(tgt.name)?.at.some(x => (x.d || snipeAttack(x.t)) && canPay(x.c, energyOn(tgt), boost));
        let n = 0;
        while (en && pool[en] > 0 && n < 8 && tgt.damage + 10 * ab.counters < maxHp(k, tgt) && (scales || !ready())) {
          tgt.energy.push(en); tgt.damage += 10 * ab.counters; pool[en]--; n++;
        }
        if (n) {
          plan1.push({ text: `${embrace.m.name}: ${ab.ability} ×${n} (${en} to ${tgt.name}, ${n * ab.counters} damage counters)` });
          bases.push({ me: me1, plan: plan1 });
        }
      }

      // Energy Switch and friends ("Move a Basic Energy from 1 of your Pokémon to another of your Pokémon"): onto the
      // Active, or onto a Pokemon whose attack or Ability that Energy switches on or goes toward. One Energy per card; with two cards, two
      // Energy from the same Pokemon to the same one.
      // Each card moves its own count (Energy Switch 1, Poppy up to 2); two single-Energy cards can move 2 together. A
      // Supporter (Poppy) needs the turn's Supporter. Up to 6 moves that switch something on, and 4 onto the Active.
      // Abilities that move Energy as often as you like (Solar Transfer: energyMoveAbility) give an AbilityMove: Energy
      // gathered from any number of Pokemon onto one.
      type EnergyMove = { from: number; to: number; e: string; n: number; cards: string[] };
      type AbilityMove = { user: number; ability: string; to: number; parts: { from: number; e: string }[] };
      const moveOpts: (EnergyMove | AbilityMove | null)[] = [null];
      const boost = boostedTypes(mons(me), stadium);
      const switchesOn = (r: Mon, e: string) => {
        // `e` by what it gives on `r`, where it would be attached (a Neo Upper Energy is any type only on a Stage 2).
        const moved = { name: r.name, energy: [...r.energy, e] };
        const need = counterMove(r.name)?.needType;
        if (need && givesType(moved, e, need) && !energyOfType(r, need).length) return true;
        // An attack it can't pay for yet that needs this type: the Energy pays it now, or with this turn's attachment or
        // a Kaleidowaltz.
        return !!pokemon(r.name)?.at.some(x => (x.d || exactCounterKO(x.t)) && !canPay(x.c, energyOn(r), boost) && (canPay(x.c, energyOn(moved), boost) || [...x.c].some(t => givesType(moved, e, t as TypeLetter))));
      };
      for (const u of mons(me)) {
        const ab = abilitiesOn(u.name, stadium) ? energyMoveAbility(u.name) : null;
        if (!ab || !abilityLeft(spent, u, ab.ability)) continue;
        const movable = (d: Mon, e: string) => (!ab.basicOnly || /^basic /i.test(e)) && (!ab.type || givesType(d, e, ab.type));
        const targets = ab.to === 'self' ? [u] : ab.to === 'active' ? (me.active ? [me.active] : []) : mons(me);
        for (const r of targets) {
          const donors: Mon[] = mons(me).filter(d => d.uid !== r.uid && (!ab.benchOnly || d !== me.active));
          const pool: AbilityMove['parts'] = donors.flatMap(d => d.energy.filter(e => movable(d, e)).map(e => ({ from: d.uid, e })));
          if (!pool.length) continue;
          const toActive = r.uid === me.active?.uid;
          if (!toActive && !pool.some(p => switchesOn(r, p.e))) continue;
          // All of it (attacks that count Energy: Giant Bouquet), and on the Active just enough to pay for an attack it
          // can't use yet.
          moveOpts.push({ user: u.uid, ability: ab.ability, to: r.uid, parts: pool });
          if (toActive) {
            const got = [...r.energy]; const some: AbilityMove['parts'] = [];
            for (const p of pool) {
              if (pokemon(r.name)?.at.some(x => x.d && canPay(x.c, energyOn({ name: r.name, energy: got }), boost))) break;
              got.push(p.e); some.push(p);
            }
            if (some.length && some.length < pool.length) moveOpts.push({ user: u.uid, ability: ab.ability, to: r.uid, parts: some });
          }
        }
      }
      if (moveCards.length) {
        const cardSets: string[][] = [...new Set(moveCards)].map(c => [c]);
        const single = moveCards.filter(c => moveEnergy(c)!.count === 1 && !isSupporter(c));
        if (single.length >= 2) cardSets.push(single.slice(0, 2));
        const onOther: EnergyMove[] = []; const onActive: EnergyMove[] = [];
        for (const cards of cardSets) {
          if (cards.some(c => isSupporter(c) && (!mayPlay(c) || uses.some(isSupporter)))) continue;
          const most = cards.reduce((n, c) => n + moveEnergy(c)!.count, 0);
          const movable = (e: string) => cards.every(c => !moveEnergy(c)!.basicOnly || /^basic /i.test(e));
          const benchToActive = cards.some(c => moveEnergy(c)!.benchToActive); // N's Plan
          for (const r of mons(me)) for (const d of mons(me)) {
            if (d.uid === r.uid) continue;
            if (benchToActive && (r !== me.active || d === me.active)) continue;
            for (const e of new Set(d.energy.filter(movable))) {
              const toActive = r.uid === me.active?.uid;
              if (!toActive && !switchesOn(r, e)) continue;
              for (let n = cards.length; n <= Math.min(most, d.energy.filter(x => x === e).length); n++) (toActive ? onActive : onOther).push({ from: d.uid, to: r.uid, e, n, cards });
            }
          }
        }
        moveOpts.push(...onOther.slice(0, 6), ...onActive.slice(0, 4));
      }
      for (const base of bases) for (const mv of moveOpts) {
        const me2 = cloneSide(base.me); const plan2 = [...base.plan]; const uses2 = [...uses];
        if (mv && 'parts' in mv) {
          const r = mons(me2).find(x => x.uid === mv.to); const u = mons(me2).find(x => x.uid === mv.user);
          if (!r || !u) continue;
          // One step per Pokemon the Energy comes off and kind of Energy, each naming the Ability (so the step names the
          // Energy it moves: lineSteps reads it back).
          const by = new Map<string, { from: number; e: string; n: number }>();
          for (const p of mv.parts) {
            const d = mons(me2).find(x => x.uid === p.from);
            const i = d ? d.energy.indexOf(p.e) : -1;
            if (!d || i < 0) continue;
            d.energy.splice(i, 1); r.energy.push(p.e);
            const key = `${d.uid}|${p.e}`; const g = by.get(key);
            if (g) g.n++; else by.set(key, { from: d.uid, e: p.e, n: 1 });
          }
          if (!by.size) continue;
          for (const { from, e, n } of by.values()) {
            const d = mons(me2).find(x => x.uid === from)!;
            plan2.push({ text: `${copyName(me2, u)}: move ${n > 1 ? `${n} ${e}` : e} from ${copyName(me2, d)} to ${copyName(me2, r)} (${mv.ability})` });
          }
        } else if (mv) {
          const d = mons(me2).find(x => x.uid === mv.from); const r = mons(me2).find(x => x.uid === mv.to);
          if (!d || !r || d.energy.filter(x => x === mv.e).length < mv.n) continue;
          for (let i = 0; i < mv.n; i++) { d.energy.splice(d.energy.indexOf(mv.e), 1); r.energy.push(mv.e); }
          uses2.push(...mv.cards);
          const by = mv.cards.length > 1 && mv.cards.every(c => c === mv.cards[0]) ? `${mv.cards[0]} ×${mv.cards.length}` : mv.cards.join(' + ');
          plan2.push({ text: `${by}: move ${mv.n > 1 ? `${mv.n} ${mv.e}` : mv.e} from ${d.name} to ${d.name === r.name ? 'the other ' : ''}${r.name}` });
        }

        // Option 1: the best damaging attack, after any damage-counter moves (Adrena-Brain), healing Items, a Tool on the
        // Active (Hero's Cape, Brave Bangle) and a damage boost for the turn (Black Belt's Training, Kieran).
        const cvs = counterVariants(me2, op, k, stadium, canAtk, spent, res);
        // Wally's Compassion (megaFullHeal): heal a damaged Mega Evolution Pokemon ex fully; its Energy goes to the hand.
        const healed = new Set<CounterVariant>();
        if (wally && !uses2.some(isSupporter)) {
          for (const cv of [...cvs]) {
            for (const m of mons(cv.me).filter(x => /^Mega .+ ex$/.test(x.name) && x.damage > 0)) {
              const me5 = cloneSide(cv.me); const t = mons(me5).find(x => x.uid === m.uid)!;
              t.damage = 0; t.energy = [];
              const v: CounterVariant = { ...cv, me: me5, steps: [...cv.steps, { text: `${wally}: heal all damage from ${copyName(cv.me, m)}; its Energy goes to your hand`, returns: { to: 'hand', cards: [...m.energy] } }] };
              healed.add(v); cvs.push(v);
              // Then the turn's attachment, if the line hasn't made it: an Energy that came back, onto anyone, or one from the
              // hand onto the healed Pokemon (attached before the heal, it would have come back too).
              if (at || attachDone) continue;
              const fromHand = energies.filter(e => (hand[e] ?? 0) > 0);
              for (const to of mons(me5)) for (const e of new Set([...m.energy, ...(to === t ? fromHand : [])])) {
                const me6 = cloneSide(me5); const r = mons(me6).find(x => x.uid === to.uid)!;
                r.energy.push(e);
                const w: CounterVariant = { ...v, me: me6, steps: [...v.steps, { text: `Attach ${e} to ${copyName(me6, r)}` }], attachTo: r.name };
                healed.add(w); cvs.push(w);
              }
            }
          }
        }
        for (const cv of cvs) {
          const me3 = cv.me; const op2 = cv.op; const hl2 = { ...hl }; const plan3 = [...plan2, ...cv.steps]; const uses3 = [...uses2];
          if (healed.has(cv)) uses3.push(wally!);
          if (cv.attachTo) hl2.attachTo = cv.attachTo;
          // Their Active Knocked Out by damage counters: they put a new one up before the attack (and before any boost is chosen).
          if (!op2.active && me3.prizesLeft - cv.taken > 0.01) oppPromote(k, me3, op2, stadium, []);
          if (cv.target) hl2.target = cv.target;
          const heal = healCard && healItem(healCard)!;
          if (heal && me3.active && me3.active.damage > 0 && energyUnits(energyOn(me3.active), boostedTypes(mons(me3), stadium)) >= heal.minEnergy) {
            const healed = Math.min(heal.amount, me3.active.damage);
            me3.active.damage -= healed; uses3.push(healCard!);
            plan3.push({ text: `${healCard}: heal ${healed} from ${me3.active.name}` });
          }
          const toolOpts = [null, ...(me3.active ? tools.filter(t => left(uses3, t) > 0 && toolHelps(t, me3.active!)) : [])];
          for (const tool of toolOpts) {
          // A boost is worth trying only if it adds damage to this attacker and target, and the attack doesn't already KO.
          let koWithout = false;
          const helps = (tb: string) => !!me3.active && !!op2.active && boostDamage([turnBoost(tb)!], me3.active, op2.active, me3.prizesLeft > op2.prizesLeft) > 0;
          for (const tb of [null, ...boostCards.filter(helps)]) {
            if (tb && (koWithout || (isSupporter(tb) && uses3.some(isSupporter)))) continue;
            const me4 = cloneSide(me3); const op4 = cloneSide(op2); const hl4 = { ...hl2 }; const plan4 = [...plan3]; const uses4 = [...uses3];
            if (tool) { me4.active!.tools.push(tool); uses4.push(tool); plan4.push({ text: `Attach ${tool} to ${copyName(me4, me4.active!)}` }); }
            const turn = [...boosts, ...(tb ? [turnBoost(tb)!] : [])];
            if (handAfter) me4.hand = Math.max(0, handAfter([...uses4, ...fromHand, ...(tb ? [tb] : []), ...(hl4.benched ?? []), ...(hl4.evolved ?? []), ...(at ? [at[1]] : [])]) + drew);
            if (tb) { uses4.push(tb); plan4.push({ text: `${tb}: attacks do ${turnBoost(tb)!.amount} more damage this turn${BOOST_VS[turnBoost(tb)!.vs]}` }); }
            let koP = 0; let taken = cv.taken; let claw = false; let ret: 'must' | 'may' | null = null;
            // The chance no Pokemon of theirs is Knocked Out: the counters' Knock Outs are certain, an attack's by its odds.
            let noKo = cv.taken > 0 ? 0 : 1;
            const first = canAtk ? strike(k, me4, op4, stadium, turn, taken, seq, copied, { from: startActive, lost: koByAttack, discard: start.sides[user].discard }) : null;
            if (!tb && first && first.koP >= 0.9) koWithout = true;
            if (first) {
              koP = first.koP; taken += first.taken; claw = first.claw; ret = returnsToHand(first.atkText);
              noKo *= 1 - first.koP;
              hl4.attacker = me4.active!.name; hl4.target = first.target;
              plan4.push({ text: first.text, ...(!first.back ? {} : first.back.to === 'discard' ? { discards: first.back.cards } : { returns: { to: first.back.to, cards: first.back.cards } }) });
              // Festival Lead: attack again, on a new Active the opponent picks if the first attack Knocked Out theirs.
              if (ret !== 'must' && attacksTwice(me4.active!.name, stadium) && me4.prizesLeft - taken > 0.01) {
                oppPromote(k, me4, op4, stadium, turn);
                const second = strike(k, me4, op4, stadium, turn, taken, seq, copied, { from: startActive, lost: koByAttack, discard: start.sides[user].discard });
                if (second) {
                  koP = Math.max(koP, second.koP); taken += second.taken; claw ||= second.claw;
                  noKo *= 1 - second.koP;
                  plan4.push({ text: `Festival Lead: ${second.text.replace(/^.+? uses /, 'attacks again with ')}` }); hl4.target = second.target;
                }
              }
            } else if (tb) continue; // a boost with no attack does nothing
            let itemLock = itemLockOdds(first?.atkText);
            // An attack that does no damage here (Itchy Pollen into Grass Resistance) can still stop their Items.
            const bare = !first && canAtk && op4.active ? lockAttack(me4, stadium) : undefined;
            if (bare) {
              itemLock = itemLockOdds(bare.t);
              hl4.attacker = me4.active!.name;
              plan4.push({ text: `${me4.active!.name} uses ${bare.n}: they can't play Items next turn` });
            }
            if (!(g === null || first || bare || cv.steps.length)) continue;
            // Not attacking, so the switch gains nothing: don't hand them a bigger Prize to take.
            if (exposed && !first && !bare && me4.active && !soon(me4.active, me4)) continue;
            // Tuck Tail: the attacker goes back to the hand with its cards, and a Benched Pokemon moves up.
            if (ret && me4.active && me4.bench.length) {
              for (let i = 0; i < me4.bench.length; i++) {
                const me5 = cloneSide(me4); const back = me5.active!;
                const [nb] = me5.bench.splice(i, 1); me5.active = nb;
                const n = back.energy.length + back.tools.length + back.line.length - 1;
                push(me5, cloneSide(op4), [...plan4, { text: `${back.name} goes back to your hand${n ? ` with ${n} attached card${n > 1 ? 's' : ''}` : ''}; ${nb.name} moves up`, returns: { to: 'hand', cards: [...back.line, ...back.energy, ...back.tools] } }], hl4, koP, taken, uses4, claw, 1 - noKo);
              }
              if (ret === 'must') continue;
            }
            // "Put N damage counters on their Benched Pokemon in any way you like" (Phantom Dive): one line per placement.
            const sp = first ? spreadCounters(first.atkText) : null;
            if (sp && first) {
              for (const v of spreadVariants(k, op4, sp, me4.prizesLeft - taken, first.atkName)) {
                push(cloneSide(me4), v.op, [...plan4, { text: v.text }], { ...hl4 }, koP, taken + v.taken, uses4, claw, 1 - noKo * (1 - v.koOdds));
              }
              continue;
            }
            push(me4, op4, plan4, hl4, koP, taken, uses4, claw, 1 - noKo, itemLock);
          }
          }
        }

        // Option 3: an attack with no damage that changes their board (boardAttack: Slight Shift, Expelling Tornado, Matcha Spin).
        if (canAtk && me2.active && !cantAttack(me2.active)) {
          const act = me2.active; const myBoost = boostedTypes(mons(me2), stadium);
          for (const x of pokemon(act.name)?.at ?? []) {
            const ba = !x.d ? boardAttack(x.t) : null;
            if (!ba || !canPay(x.c, energyOn(act), myBoost) || locked(act, x.n)) continue;
            if ((ba.kind === 'spread' || ba.kind === 'multiply') && ba.conditional && !abilitiesUsed.includes(`${act.name}|${x.n}`)) continue;
            const o3 = cloneSide(op);
            let taken = 0; let text = '';
            if (ba.kind === 'moveOppEnergy') {
              // Off the Active (the attacker they'd use next) onto the Benched Pokemon that does least with it.
              if (!o3.active?.energy.length || !o3.bench.length) continue;
              const e = o3.active.energy.pop()!; o3.bench[o3.bench.length - 1].energy.push(e);
              text = `moves ${e} from ${o3.active.name} to ${o3.bench[o3.bench.length - 1].name}`;
            } else if (ba.kind === 'trimBench') {
              if (o3.bench.length <= ba.keep) continue;
              // Keep the ones least ready to attack (fewest Energy), shuffle the rest away.
              const order = [...o3.bench].sort((p, q) => p.energy.length - q.energy.length);
              const gone = order.slice(ba.keep); o3.bench = order.slice(0, ba.keep);
              text = `shuffles ${gone.map(g => g.name).join(', ')} into their deck`;
            } else {
              const kos: string[] = [];
              // Spiritual End: on the damaged Pokemon worth most once multiplied (Knock Outs first).
              const hit = ba.kind === 'multiply'
                ? mons(o3).filter(t => t.damage > 0).map(t => ({ t, v: (t.damage * ba.times >= maxHp(k, t) ? 1000 * prizeValue(t.name) : 0) + t.damage }))
                  .sort((p, q) => q.v - p.v).slice(0, ba.targets).map(x => x.t)
                : mons(o3);
              if (!hit.length) continue;
              for (const t of hit) {
                t.damage = ba.kind === 'multiply' ? t.damage * ba.times : t.damage + ba.counters * 10;
                if (t.damage >= maxHp(k, t)) { taken += Math.min(prizeValue(t.name), me2.prizesLeft - taken); kos.push(t.name); }
              }
              if (o3.active && kos.includes(o3.active.name) && o3.active.damage >= maxHp(k, o3.active)) o3.active = null;
              o3.bench = o3.bench.filter(t => t.damage < maxHp(k, t));
              text = `${ba.kind === 'multiply' ? `${['', '', 'doubles', 'triples', 'quadruples'][ba.times]} the damage counters on ${hit.map(t => t.name).join(' and ')}` : `${ba.counters} damage counters on each of their Pokémon`}${kos.length ? `, Knocking Out ${kos.join(', ')}` : ''}`;
            }
            push(cloneSide(me2), o3, [...plan2, { text: `${act.name} uses ${x.n}: ${text}` }], { ...hl, attacker: act.name }, taken ? 1 : 0, taken, uses2);
          }
        }

        // Option 2: an attack that fetches Energy from the deck and spreads it (Kaleidowaltz).
        if (g !== null || !canAtk || !me2.active || cantAttack(me2.active)) continue;
        const act = me2.active;
        const da = pokemon(act.name)?.at.map(x => deckAttach(act.name, x.n)).find(d => d?.isAttack);
        if (!da) continue;
        const myBoost = boostedTypes(mons(me2), stadium);
        if (!canPay(da.cost, energyOn(act), myBoost) || locked(act, da.name)) continue;
        const pool = fetched ?? Array(da.to === 'eachBench' ? me2.bench.length : expectedDeckAttach(da)).fill(da.type ? `Basic ${TYPE_NAME[da.type]} Energy` : defaultEnergy);
        for (const p of placements(me2, pool, da.to, stadium)) {
          const hl3 = { ...hl, attacker: act.name };
          const plan4 = [...plan2, { text: `${act.name} uses ${da.name}${fetched ? '' : ` (assuming ${pool.length} Energy)`}: ${p.text}` }];
          push(p.side, cloneSide(op), plan4, hl3, 0, 0, uses2);
        }
      }
    }
    }
  }
  return out;
}

function without(cards: string[], remove: string[]): string[] {
  const r = countOf(remove);
  return cards.filter(c => (r[c] ?? 0) > 0 ? (r[c]--, false) : true);
}

/** Cards the user could use this turn: known hand at the start, plus anything found and used during it. */
function resources(start: Side, end: Side, used: string[], inferred: string[]): string[] {
  const a = countOf(start.handKnown); const u = countOf(used); const e = countOf([...end.handKnown, ...inferred]);
  const out: string[] = [];
  for (const n of new Set([...Object.keys(a), ...Object.keys(u), ...Object.keys(e)])) {
    const c = Math.max(a[n] ?? 0, (u[n] ?? 0) + (e[n] ?? 0));
    for (let i = 0; i < c; i++) out.push(n);
  }
  return out;
}

function reasonFor(best: Terms, actual: Terms, mine?: LookDetail, theirs?: LookDetail, raw?: { best: Raw; actual: Raw }): string {
  const diffs = (Object.keys(best) as (keyof Terms)[]).map(t => [t, best[t] - actual[t]] as const).sort((x, y) => y[1] - x[1]);
  const [top, v] = diffs[0];
  if (v <= 0) return 'Your turn matches or beats the engine on every count.';
  switch (top) {
    case 'prizes': return 'It takes more Prize cards this turn.';
    case 'win': return 'It wins the game on the spot.';
    case 'reply': {
      const r = mine?.reply;
      const ko = (x: { q: number; pWin: number }) => (x.pWin > 0.3 ? ' and win the game' : x.q >= 0.5 ? ', a Knock Out' : '');
      if (r?.evolves && r.attacker && r.target) {
        const { from, p } = r.evolves;
        return `It gives up less next turn. As you played it, ${p >= 1 ? '' : `about ${Math.max(1, Math.round(100 * p))}% of the time `}their ${from} can evolve into ${r.a0!.name} and hit ${r.target.name} for about ${r.dmg}${ko(r.evolves)}.`;
      }
      return r?.attacker && r.target
        ? `It gives up less next turn. As you played it, ${r.a0!.name} can hit ${r.target.name} for about ${r.dmg}${ko(r)}.`
        : 'It gives up less to their next attack.';
    }
    case 'followUp': {
      const f = theirs?.follow;
      return f?.by && f.target ? `It sets up your next turn: ${f.by} can then Knock Out ${f.target}.` : 'It sets up a stronger attack for your next turn.';
    }
    case 'exposure': {
      const f = mine?.follow;
      return f?.by ? `It keeps your next attacker safer. As you played it, your next attack comes from ${f.by}, which is then open to a Knock Out.` : 'It leaves you less open over the next two turns.';
    }
    case 'readyNext': return 'It gets another attacker (or Ability) powered up for next turn.';
    case 'pressure': return 'It puts more damage on the Pokémon that matter.';
    case 'evolution': return 'It develops your evolution lines further.';
    case 'bench': return 'It builds a deeper Bench.';
    case 'energy': return 'It gets more Energy into play.';
    case 'added': {
      const gain = (key: string) => ADDED[key].w * ((raw?.best[key] ?? 0) - (raw?.actual[key] ?? 0));
      return gain('benchRoom') > gain('itemLock') ? 'It keeps a Bench spot open for a Pokémon you may need later.' : 'It stops their Item cards next turn.';
    }
  }
}

/** Card effects we can't simulate: anything not in the database, or that attaches, moves or places damage. */
function unmodeled(e: LogEvent, evs: LogEvent[]): string | null {
  // An effect the engine simulates still blinds the review if the replay couldn't read its log lines,
  // because then the user's end-of-turn board is wrong.
  const unread = () => { for (let i = e.idx + 1; i < evs.length && evs[i].sub; i++) if (isUnread(evs[i])) return true; return false; };
  if (e.kind === 'ability' && !e.sub && e.card) {
    if (accelAbility(e.card)?.ability === e.attack) return null;
    if (energyMoveAbility(e.card)?.ability === e.attack) return unread() ? `Engine can't simulate ${e.card}'s ${e.attack}: the log lines after it weren't recognised.` : null;
    if (e.attack && deckAttach(e.card, e.attack)?.isAttack) return null;
    if (e.attack && onEvolveAttach(e.card)?.name === e.attack) return null;
    const attackText = pokemon(e.card)?.at.find(a => a.n === e.attack)?.t;
    // Effects simulated elsewhere: Festival Lead (attacksTwice), snipes and Knock Outs by effect with no damage line,
    // Cursed Blast, Teleporter, Heave-Ho Catcher.
    const abText = pokemon(e.card)?.ab?.find(a => a.n === e.attack)?.t;
    const elsewhere = /may use an attack it has twice/i.test(abText ?? '') || !!snipeAttack(attackText) || !!effectAttack(attackText)
      || counterPlace(e.card)?.ability === e.attack || selfShuffleSwitch(e.card) === e.attack || evolveGust(e.card) === e.attack
      || evolveHeal(e.card) === e.attack || !!boardAttack(attackText) || copiesAttack(attackText)
      // Growl and Bind Down: the replay puts their effect on the Defending Pokemon (game.ts), and the look-ahead reads it.
      || !!defenderEffect(attackText);
    if (elsewhere || counterMove(e.card)?.ability === e.attack || abilitySwitch(e.card)?.ability === e.attack || exactCounterKO(attackText)) {
      return unread() ? `Engine can't simulate ${e.card}'s ${e.attack}: the log lines after it weren't recognised.` : null;
    }
    const own = pokemon(e.card)?.ab?.find(a => a.n === e.attack)?.t ?? pokemon(e.card)?.at.find(a => a.n === e.attack && !a.d)?.t;
    const acc = pokemon(e.card)?.ab?.some(a => a.n === e.attack) ? energyAccel(own) : null;
    if (handOnly(own) || (acc && !acc.endsTurn)) return unread() ? `Engine can't simulate ${e.card}'s ${e.attack}: the log lines after it weren't recognised.` : null;
    const isAttack = pokemon(e.card)?.at.some(a => a.n === e.attack);
    return `Engine can't simulate ${e.card}'s ${e.attack}${isAttack ? ' (an attack with no damage)' : ''}.`;
  }
  if (e.kind === 'playTrainer' && !e.sub && e.card) {
    const t = trainer(e.card);
    if (!t) return `${e.card} isn't in the card database, so the engine doesn't know what it does.`;
    if (isGust(e.card) || isSwitch(e.card) || moveEnergy(e.card) || e.card === 'Rare Candy') return null;
    // Strange Timepiece and the like, when the user evolves again later in the turn: what it does is the evolution's
    // Ability (Psychic Draw), which the log names.
    const reEvolves = devolveItem(e.card) && evs.slice(e.idx + 1).some(x => x.turn === e.turn && x.seq === e.seq && x.kind === 'evolve' && x.player === e.player);
    if (healItem(e.card) || energySearchSupporter(e.card) || energyAccel(t.t) || megaFullHeal(e.card) || reEvolves || scoopsUp(e.card)) return unread() ? `Engine can't simulate ${e.card}: the log lines after it weren't recognised.` : null;
    if (/attach|move|damage counter|devolve|heal/i.test(t.t)) return `Engine can't simulate ${e.card}.`;
  }
  return null;
}

/** Hand-disruption cards the user held but didn't play (the engine doesn't score them, so it points them out). */
function unusedDisruption(res: string[], used: string[], oppPrizes: number): string[] {
  const out: string[] = [];
  if (oppPrizes > 3) return out; // disruption matters most when they're close to winning
  for (const c of new Set(res)) {
    if (used.includes(c) || (isSupporter(c) && used.some(isSupporter))) continue;
    const t = trainer(c)?.t ?? '';
    if (!/your opponent shuffles their hand|each player shuffles their hand|discards cards from their hand until/i.test(t)) continue;
    const lim = t.match(/only if your opponent has (\d+) or fewer Prize cards/i);
    if (lim && oppPrizes > +lim[1]) continue;
    out.push(c);
  }
  return out;
}

/**
 * Opponent-side odds after the given disruption, from their card counts (decks.ts; `deck`: their deck type as of the
 * turn). A refreshed (random) hand changes their gust and Energy odds, and the cards they were known to hold go back
 * among the unknown ones; a hand they choose to keep (Xerosic) doesn't, since they keep their best cards. An attack that
 * discards from their hand (`claw`) takes `take`: a card they were known to hold, or else one of the cards the log never
 * named, taken to be the gust if they showed one.
 */
function oppCtx(base: Omit<EvalCtx, 'pGust' | 'pAttach' | 'opp'>, opp: Side, ds: Disruption[], claw: boolean, deck: DeckPrior | null = null, take?: string): EvalCtx {
  let o = oppCards(opp, base.stadium, deck);
  for (const d of ds) if (d.random) o = refreshHand(o, d.to === 'prizes' ? opp.prizesLeft : d.to);
  if (claw) o = discardFromHand(o, take);
  return { ...base, opp: o, pGust: gustChance(o), pAttach: energyChance(o, energyKinds(o)) };
}

/**
 * Cards a line's hand-discarding attack (Claw of Darkness) could take that the engine can tell apart: each card they
 * were known to hold after the line's disruption (a random new hand has none), and undefined for one of the cards the
 * log never named. `userTookNamed`: the user's own Claw took a card the log had named, though they saw the unnamed ones
 * too, so on their hand as it was (no refresh first) an unnamed card is no option the engine may credit itself with.
 */
function clawTakes(opp: Side, ds: Disruption[], userTookNamed = false): (string | undefined)[] {
  const fresh = ds.some(d => d.random);
  const named = fresh ? [] : [...new Set(opp.handKnown)];
  const unnamed = (fresh || opp.handUnknown > 0) && !(userTookNamed && !fresh);
  const out = [...(unnamed ? [undefined] : []), ...named];
  return out.length ? out : [undefined];
}

/**
 * The best discard for a hand-discarding line and its score. A discard that leaves their odds as another one already
 * tried does (a card the engine doesn't count, such as a second copy) would score the same, so it isn't scored again.
 */
function bestTake(takes: (string | undefined)[], ctxOf: (take?: string) => EvalCtx, score: (cx: EvalCtx) => ReturnType<typeof evalDeep>) {
  let pick: { take?: string; cx: EvalCtx; e: ReturnType<typeof evalDeep> } | undefined;
  const tried = new Set<string>();
  for (const take of takes) {
    const cx = ctxOf(take);
    const key = cx.opp ? oddsKey(cx.opp) : String(take);
    if (tried.has(key)) continue;
    tried.add(key);
    const e = score(cx);
    if (!pick || e.total > pick.e.total) pick = { take, cx, e };
  }
  return pick!;
}

/** The line with its hand-discarding attack's choice written in, after the attack. */
function withTake(c: Candidate, take: string): Candidate {
  const plan = [...c.plan];
  const atk = plan.findIndex(p => / uses /.test(p.text));
  plan.splice(atk >= 0 ? atk + 1 : plan.length, 0, { text: `Discard their ${take} (the log showed it going to their hand)` });
  return { ...c, plan };
}

function withDisruption(c: Candidate, d: Disruption, opp: Side, before: number, after: number): Candidate {
  const n = d.to === 'prizes' ? opp.prizesLeft : d.to;
  const pct = (x: number) => `${Math.round(100 * x)}%`;
  const step = { text: `${d.card}: their hand ${d.random ? `becomes ${n} new cards` : `drops to ${n}`} (their gust odds ${pct(before)} → ${pct(after)})` };
  const plan = [...c.plan];
  // The line already plays this card for its draw (drawOrder.ts): that step says what it does to their hand too.
  const own = plan.findIndex(p => p.text.startsWith(`${d.card}${FOUND}`));
  if (own >= 0) plan[own] = { text: `${step.text}${plan[own].text.slice(d.card.length)}` };
  else {
    const atk = plan.findIndex(p => / uses /.test(p.text));
    plan.splice(atk >= 0 ? atk : plan.length, 0, step);
  }
  return { ...c, plan, uses: [...c.uses, d.card] };
}

/**
 * Cards that may still be in the user's deck at the start of a turn: their deck list (or, without one, every card of
 * theirs the game showed: a player knows their own list) less what they can see outside the deck then, and less the
 * cards that reach their hand later in the turn (`gotLater`). Prize cards the user knows (`prized`, see knownPrizes)
 * come off too; any other card here may still be prized.
 */
function deckPool(deck: DeckEntry[], seenEnd: Record<string, number>, start: Side, stadium: Snapshot['stadium'], hiddenStart: string[], gotLater: string[], prized: string[] = []): Record<string, number> {
  const total: Record<string, number> = deck.length ? Object.fromEntries(deck.map(d => [d.name, d.count])) : { ...seenEnd };
  const vis = visibleCounts(start, stadium);
  for (const c of [...hiddenStart, ...gotLater, ...prized]) vis[c] = (vis[c] ?? 0) + 1;
  const out: Record<string, number> = {};
  for (const [c, n] of Object.entries(total)) if (n - (vis[c] ?? 0) > 0) out[c] = n - (vis[c] ?? 0);
  return out;
}

/** EvalCtx.callers: from the user's deck list or, without one, the cards of theirs shown so far. */
function callersOf(deck: DeckEntry[], seen: Record<string, number>, discard: string[]): Record<string, number> {
  const all: Record<string, number> = deck.length ? {} : { ...seen };
  for (const d of deck) all[d.name] = (all[d.name] ?? 0) + d.count;
  const gone = countOf(discard);
  return Object.fromEntries(Object.entries(all).filter(([c, n]) => benchCaller(c) && n > (gone[c] ?? 0)).map(([c, n]) => [c, n - (gone[c] ?? 0)]));
}

/**
 * Without a deck list, `deckPool` holds only cards the game showed, so a card never shown counts as absent and the outs
 * read low (a short game shows few of the Energy left in the deck). The unknown cards the pool doesn't account for are
 * taken to be like the cards shown: each card gets its share of them by the copies the game showed, up to 4 copies in
 * all (Basic Energy has no cap). Counts may be fractional.
 */
function withUnshown(pool: Record<string, number>, seen: Record<string, number>, unknown: number): Record<string, number> {
  const left = unknown - Object.values(pool).reduce((a, v) => a + v, 0);
  const shown = Object.values(seen).reduce((a, v) => a + v, 0);
  if (left <= 0 || shown <= 0) return pool;
  const out = { ...pool };
  for (const [c, n] of Object.entries(seen)) {
    const cap = /^basic \w+ energy$/i.test(c) ? Infinity : Math.max(0, 4 - n);
    const add = Math.min(cap, (left * n) / shown);
    if (add > 0) out[c] = (out[c] ?? 0) + add;
  }
  return out;
}

/** The plan with `steps` right after the step that benches `mon` from the hand, or null when it doesn't bench it. */
function afterBench(plan: PlanStep[], mon: string, steps: PlanStep[]): PlanStep[] | null {
  const i = plan.findIndex(p => p.text === `Bench ${mon}`);
  return i < 0 ? null : [...plan.slice(0, i + 1), ...steps, ...plan.slice(i + 1)];
}

/** The step that opens a line starting partway through the turn: which draw it comes after, and what of it the line plays. */
function stageStep(after: { text: string; got: string[] }, at: number, c: Candidate): PlanStep {
  const plays = [...new Set(after.got)].filter(x => c.uses.includes(x) || c.plan.some(p => p.text.includes(x)));
  return { text: `${after.text}${plays.length ? `, holding ${plays.join(' and ')}` : ''}`, from: at };
}

/** A line that starts by searching the deck (Team Rocket's Transceiver, then Team Rocket's Petrel) for `target`.
 *  `by`: the search is the Ability of a Pokémon the line benches (Meowth ex's Last-Ditch Catch); `uses` then holds only
 *  the Trainers it plays. */
interface SearchVariant { res: string[]; steps: PlanStep[]; uses: string[]; supporter: boolean; target: string; by?: string }

/**
 * The turn's cards if a search card in them is played for something else in the deck: one variant per useful target
 * (`wanted` above 0, best first), at most `max`. A search card the user played gives back what it found. Search cards
 * that find search cards chain (Transceiver finds Petrel, Petrel finds Energy Switch). A variant that spends the turn's
 * Supporter on the search can't play a Supporter it finds. A Pokémon in `benchers` searches with its Ability when a line
 * benches it from the hand (benchTutor: Meowth ex's Last-Ditch Catch).
 */
function searchVariants(res: string[], pool: Record<string, number>, found: Map<string, string[]>, wanted: (c: string) => number, benchers: string[] = [], max = 6): SearchVariant[] {
  const out: SearchVariant[] = [];
  const fits = (t: NonNullable<ReturnType<typeof tutor>>, c: string) => {
    const tr = trainer(c);
    if (!tr || (pool[c] ?? 0) <= 0 || (t.named && !c.includes(t.named))) return false;
    return t.find === 'Trainer' || tr.k === t.find;
  };
  for (const T of new Set(res)) {
    const bt = benchers.includes(T) ? benchTutor(T) : null;
    const t = bt ?? tutor(T);
    if (!t) continue;
    // A Pokémon's Ability leaves the Pokémon to be benched; a Trainer is played, and gives back what the user's play of it found.
    const base = bt ? res : without(res, [T, ...(found.get(T) ?? []).slice(0, 1)]);
    const head = bt ? { uses: [] as string[], supporter: false, by: T, text: (X: string) => `${T}: ${bt.ability}${FOUND}${X}` }
      : { uses: [T], supporter: isSupporter(T), by: undefined, text: (X: string) => `${T}: search your deck for ${X}` };
    for (const X of Object.keys(pool)) {
      if (X === T || !fits(t, X)) continue;
      const tx = tutor(X);
      if (tx) {
        for (const Y of Object.keys(pool)) {
          if (Y === X || Y === T || !fits(tx, Y) || wanted(Y) <= 0) continue;
          out.push({ res: [...base, Y], uses: [...head.uses, X], supporter: head.supporter || isSupporter(X), target: Y, by: head.by,
            steps: [{ text: head.text(X) }, { text: `${X}: search your deck for ${Y}` }] });
        }
      } else if (wanted(X) > 0) out.push({ res: [...base, X], uses: head.uses, supporter: head.supporter, target: X, by: head.by, steps: [{ text: head.text(X) }] });
    }
  }
  // The most useful targets first; for each, the chain that keeps the Supporter free, then the shortest.
  const seen = new Set<string>();
  return out.filter(v => !(v.supporter && isSupporter(v.target)))
    .sort((a, b) => wanted(b.target) - wanted(a.target) || +a.supporter - +b.supporter || a.uses.length - b.uses.length)
    .filter(v => !seen.has(v.target) && !!seen.add(v.target)).slice(0, max);
}

/** What this Basic's best attack for one Energy at most is worth in the order targets are tried: an Item lock first, then
 *  damage. 0 when it couldn't attack for anything the turn it comes into play. */
const quickAttack = (c: string) => Math.max(0, ...(pokemon(c)?.at ?? []).filter(a => a.c.length <= 1).map(a => (parseInt(a.d, 10) || 0) + 1000 * itemLockOdds(a.t)));
/** "When you play this Pokémon from your hand onto your Bench": it does nothing for one a search puts there. */
const fromHandOnly = (c: string) => !!pokemon(c)?.ab?.some(a => /from your hand onto your Bench/i.test(a.t));

/** Lines that put another Basic onto the Bench with a search Item, to attack with it this turn. `targets`: all it finds. */
interface BenchVariant { res: string[]; step: PlanStep; card: string; targets: string[]; attacker: string }

/**
 * The turn's cards if a search Item that fills the Bench (Buddy-Buddy Poffin, Nest Ball) had found a Basic that can attack at
 * once (Budew's Itchy Pollen). `found`: what the user's own play of each Item found: one of those makes way for the attacker
 * when the Item can't find another. `inPlay`: names on the board (with a copy there, the attack doesn't need the search). An Item the user didn't play finds, beside the attacker, the Basic most of their deck evolves
 * from. Only attackers: which Pokémon is best to set up depends on a plan the engine can't see, so it doesn't second-guess that.
 */
function benchVariants(res: string[], pool: Record<string, number>, found: Map<string, string[]>, inPlay: string[] = [], max = 6): BenchVariant[] {
  const out: BenchVariant[] = [];
  const evolvers = (c: string) => Object.entries(pool).reduce((n, [x, k]) => n + (pokemon(x)?.ef === c ? k : 0), 0);
  for (const T of new Set(res)) {
    const b = benchItem(T);
    if (!b) continue;
    const fits = Object.keys(pool).filter(c => {
      const p = pokemon(c);
      return !!p && p.st === 0 && pool[c] > 0 && (!b.maxHp || p.hp <= b.maxHp) && (!b.named || c.includes(b.named)) && !fromHandOnly(c);
    });
    const own = found.get(T);
    const base = without(res, [T, ...(own ?? [])]);
    for (const attacker of fits.filter(c => quickAttack(c) > 0 && !inPlay.includes(c) && !base.includes(c) && !own?.includes(c)).sort((x, y) => quickAttack(y) - quickAttack(x) || x.localeCompare(y))) {
      const partner = fits.filter(c => c !== attacker && evolvers(c) > 0).sort((x, y) => evolvers(y) - evolvers(x) || x.localeCompare(y))[0];
      const sets = own ? [...(own.length < b.count ? [[attacker, ...own]] : []), ...own.map((_, i) => [attacker, ...own.filter((__, j) => j !== i)]), [attacker]]
        : [...(partner && b.count > 1 ? [[attacker, partner]] : []), [attacker]]; // (alone too: the Bench may have room for one)
      const seen = new Set<string>();
      for (const targets of sets) {
        const key = [...targets].sort().join('|');
        if (seen.has(key)) continue;
        seen.add(key);
        // (The found Pokémon first: they go down before the Bench fills up.)
        out.push({ res: [...targets, ...base], step: { text: `${T}: search your deck for ${targets.join(', ')}` }, card: T, targets, attacker });
      }
    }
  }
  return out.slice(0, max);
}

/**
 * The user's Prize cards they know of before event `before`: once they have searched their deck (and so seen every
 * card in it), the cards still missing are their Prize cards. The engine can't see the deck, so it learns which cards
 * those were from the Prize cards the user takes later (prizeCardsSeen). Before any search, none are known. `newSets`
 * (newPrizeSets in prizes.ts): where the Prizes became a new set. Only a search of this set counts, and only the Prizes
 * taken before the next one were in it.
 */
function knownPrizes(snaps: Snapshot[], user: string, searches: number[], before: number, newSets: number[] = []): string[] {
  const at = Math.min(before, snaps.length - 1);
  const { from, to } = prizeSetAround(newSets, at, snaps.length - 1);
  if (!searches.some(i => i >= from && i < before)) return [];
  return without(snaps[to].sides[user].prizeCardsSeen, snaps[at].sides[user].prizeCardsSeen);
}

/**
 * The missed-Knock-Out rule: the least label a turn gets when the engine's best line Knocks Out and the user took no
 * Prize card. It holds only when the Knock Out mattered: it wins the game (Mistake), it removes the opponent's only
 * Pokemon ready to attack next turn, or the engine prefers the Knock Out line by more than a Good gap (Inaccuracy).
 * Otherwise a setup turn that scores about as well isn't marked down (pros skip Knock Outs for good reasons).
 */
function missedKoFloor(a: { koP: number; prizesTaken: number; wins: boolean; onlyAttacker: boolean; gap: number }): Label | null {
  if (a.koP < 0.9 || a.prizesTaken > 0) return null;
  if (a.wins) return 'Mistake';
  return a.onlyAttacker || a.gap > LABEL_GAPS.good ? 'Inaccuracy' : null;
}

/** Could this Pokemon attack next turn, after one more Energy (and the Energy Abilities on its board)? */
function canAttackNext(k: Knowledge, m: Mon, side: SimSide, stadium: Stadium, opp?: OppCards): boolean {
  const pw = withAttach(m, mons(side), stadium, side.active?.uid !== m.uid, opp);
  const p = pw.p !== 0 ? pw.mon : pw.fewer?.find(f => f.p > 0)?.mon ?? pw.bare;
  const card = pokemon(m.name);
  if (!card) {
    const cost = attackCost(k, m.name);
    return cost !== null && p.energy.length >= cost;
  }
  const boost = boostedTypes(mons(side), stadium);
  return card.at.some(a => ((parseInt(a.d, 10) || 0) > 0 || !!exactCounterKO(a.t) || !!snipeAttack(a.t)) && canPay(a.c, energyOn(p), boost) && !locked(m, a.n, 'next'));
}

/** The opponent's only Pokemon that could attack next turn, if exactly one could. */
function onlyAttacker(k: Knowledge, opp: SimSide, stadium: Stadium, cards?: OppCards): Mon | undefined {
  const ready = mons(opp).filter(m => canAttackNext(k, m, opp, stadium, cards));
  return ready.length === 1 ? ready[0] : undefined;
}

/**
 * A card the user's game still needs, for the last-copy note: a Pokemon with an Ability, or a Basic Energy of a type an
 * attack or Ability of one of their Pokemon in play needs. Returns what needs it.
 */
function neededBy(card: string, side: Side): string | undefined {
  if (pokemon(card)?.ab?.length) return `its ${pokemon(card)!.ab![0].n}`;
  if (!/^basic \w+ energy$/i.test(card)) return undefined;
  const t = energyType(card);
  for (const m of [side.active, ...side.bench]) {
    if (!m) continue;
    const a = pokemon(m.name)?.at.find(x => x.c.includes(t));
    if (a) return `${m.name}'s ${a.n}`;
    if (counterMove(m.name)?.needType === t) return `${m.name}'s ${counterMove(m.name)!.ability}`;
  }
  return undefined;
}

/**
 * Copies of `card` the user could still get after a discard: their deck list's count less the copies in play, in the
 * discard pile, and known to be Prize cards. Copies in hand or in the deck count. Null when the list doesn't name the
 * card (an old list, or a name it writes differently): then nothing is known.
 */
function copiesLeft(card: string, deck: DeckEntry[], side: Side, prized: string[]): number | null {
  const total = deck.find(d => d.name === card)?.count;
  if (total === undefined) return null;
  let out = total - side.discard.filter(c => c === card).length - prized.filter(c => c === card).length;
  for (const m of [side.active, ...side.bench]) if (m) out -= [...m.line, ...m.energy, ...m.tools].filter(c => c === card).length;
  return out;
}

/**
 * A line's Prize cards left, in whole cards, for the comeback notes. A line's count is an expectation (chance of the
 * Knock Out × its Prize cards), so only a sure Knock Out (0.9 or more) counts; otherwise the line took none.
 */
function prizesAfter(koP: number, before: number, expectedLeft: number): number {
  return koP >= 0.9 ? Math.round(expectedLeft) : before;
}

/** A comeback card a Knock Out turns on for the opponent, as a note (`who`: "Your" or "The engine's"). */
function comebackNote(who: string, c: Comeback, p: PrizeState): string {
  return `${who} Knock Out turns on their ${c.card}${c.typical ? '' : ' (they have shown one this game)'}: ${c.why(p)}.`;
}

/**
 * The opponent's side as the user could know it, at each snapshot. When the log was exported by the opponent
 * (`oppExported`: a swapped review, as analyze decided it), the log names their draws and Prize cards, which the user never
 * saw. Then only the hand cards both players saw (Side.handPublic: revealed searches, cards back from the board or the
 * discard pile, a revealed hand) stay named, the rest of their hand counts as unknown, their Prize cards are no longer
 * named, and `seen` counts only what was public, most at once so far.
 */
function publicView(snaps: Snapshot[], opp: string, oppExported: boolean): (i: number) => Side {
  const at = (i: number) => snaps[Math.min(i, snaps.length - 1)].sides[opp];
  if (!oppExported) return at;
  const pub = (sd: Side): Side => {
    const hand = sd.handPublic ?? [];
    return { ...sd, handKnown: [...hand], handPublic: [...hand], handUnknown: sd.handUnknown + sd.handKnown.length - hand.length, prizeCardsSeen: [] };
  };
  const seen: Record<string, number>[] = [];
  let run: Record<string, number> = {};
  for (const sn of snaps) {
    const sd = sn.sides[opp];
    if (sd) {
      const v = visibleCounts(pub(sd), sn.stadium);
      if (Object.entries(v).some(([c, n]) => n > (run[c] ?? 0))) {
        run = { ...run };
        for (const [c, n] of Object.entries(v)) if (n > (run[c] ?? 0)) run[c] = n;
      }
    }
    seen.push(run);
  }
  return i => {
    const j = Math.min(i, snaps.length - 1);
    return { ...pub(at(j)), seen: seen[j] };
  };
}

/**
 * Whether the opponent conceded during the user's turn (events after `from`, before `to`) before the user attacked or
 * ended it. The concession line names the winner ("Opponent conceded. Player wins."), so the side that conceded is read
 * from who wins, not from the wording, which says "You" or "Opponent" as seen by whoever saved the log. A turn that
 * ended with an attack is complete even when the concession comes after its Knock Out, and is still reviewed.
 */
export function cutShortByConcession(evs: LogEvent[], from: number, to: number, user: string, opp: string): boolean {
  const names = [user, opp].filter(Boolean).sort((x, y) => y.length - x.length).map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const conceded = (raw: string) => /\bconceded\b/i.test(names.length ? raw.replace(new RegExp(names.join('|'), 'g'), ' ') : raw);
  for (let i = from + 1; i < to; i++) {
    const e = evs[i];
    if (e.sub) continue;
    if (e.player === user && (e.kind === 'attack' || e.kind === 'endTurn')) return false;
    if (e.kind !== 'concede' && !(e.kind === 'win' && conceded(e.raw))) continue;
    const win = e.kind === 'win' ? e : evs.slice(i + 1).find(x => x.kind === 'win');
    return !!win && win.player === user;
  }
  return false;
}

/** `oppExported`: the log was exported by `opp` (a swapped review), so their hand as the log names it is private. */
export function reviewGame(parsed: ParsedLog, snaps: Snapshot[], k0: Knowledge, user: string, opp: string, deck: DeckEntry[] = [], oppExported = false, only?: Set<number>, opts: ReviewOptions = {}): TurnReview[] {
  const evs = parsed.events;
  const out: TurnReview[] = [];
  const headers = evs.filter(e => e.kind === 'turn');
  const hidden = inferHiddenHand(parsed, snaps, user);
  const searches = deckSearchEvents(parsed, user);
  const newSets = newPrizeSets(parsed, snaps, user);
  const oppView = publicView(snaps, opp, oppExported);
  headers.forEach((h, hi) => {
    if (h.player !== user || (only && !only.has(h.idx))) return;
    // What the log taught about cards (HP limits, an attack's damage) only up to this turn: nothing learned later may judge
    // it. What the user's own attack did this turn counts.
    const k = knowledgeBefore(k0, h.idx, headers[hi + 1]?.idx ?? evs.length);
    const nextH = headers[hi + 1];
    // The turn ends before Pokemon Checkup: the review applies Checkup itself, to the actual board and the engine's.
    const nextIdx = nextH ? nextH.idx : evs.length;
    // The opponent conceded before the user finished the turn: there is nothing to judge, so it isn't reviewed.
    if (cutShortByConcession(evs, h.idx, nextIdx, user, opp)) return;
    const checkupAt = evs.slice(h.idx + 1, nextIdx).find(e => e.kind === 'checkup');
    const endEvent = (checkupAt ? checkupAt.idx : nextIdx) - 1;
    let startEvent = h.idx;
    const d = turnDraw(evs, h.idx, user);
    if (d) startEvent = d.idx;
    const start = snaps[startEvent + 1];
    const end = snaps[endEvent + 1];
    const used: string[] = [];
    const usedAt: number[] = []; // where each was used
    const neverHeld: string[] = []; // of those, the cards that came into play from the discard pile or the deck
    const fromHand: string[] = []; // of those, the cards played from the hand (not benched straight from the deck)
    const abilitiesUsed: string[] = [];
    let copied: AttackCtx['copied'];
    const notes: string[] = [];
    let fetched: string[] | null = null; // by a search-and-attach attack (Kaleidowaltz)
    let fetchedEvolve: string[] | null = null; // by a search-and-attach Ability (Infernal Reign)
    const viaSupporter: string[] = []; // cards a Supporter the user played found for them
    let lastTop: LogEvent | undefined;
    let actualClaw = false;
    let actualTake: string | undefined; // the card the user's hand-discarding attack took (Claw of Darkness)
    let clawName: string | undefined;
    let actualLock = 0; // the odds the user's attack stops the opponent's Items next turn (Itchy Pollen)
    const tucked: Mon[] = []; // Pokemon whose attack must put them back in the hand (Tuck Tail)
    for (const e of evs.slice(startEvent + 1, endEvent + 1)) {
      if (!e.sub) lastTop = e;
      if (e.sub && actualClaw && lastTop?.kind === 'attack' && lastTop.player === user) {
        if (e.kind === 'discard' && e.player === opp && e.cards?.length) actualTake ??= e.cards[0];
        if (e.kind === 'discardFrom' && e.targetOwner === opp && /^hand$/i.test(e.target ?? '') && e.card) actualTake ??= e.card;
      }
      if (e.player !== user) continue;
      if (e.sub && lastTop?.kind === 'playTrainer' && lastTop.player === user && isSupporter(lastTop.card ?? '')) {
        if (e.kind === 'draw' && e.card) viaSupporter.push(e.card);
        if (e.kind === 'drawHidden' && e.cards) viaSupporter.push(...e.cards);
      }
      if (['playToSpot', 'playTrainer', 'evolve', 'playStadium', 'drawToBench'].includes(e.kind) && e.card) { used.push(e.card); usedAt.push(e.idx); }
      if (['playToSpot', 'playTrainer', 'evolve', 'playStadium'].includes(e.kind) && e.card) fromHand.push(e.card);
      if ((e.kind === 'ability' || e.kind === 'attack') && !e.sub && e.card && e.attack) {
        abilitiesUsed.push(`${e.card}|${e.attack}`);
        if (copiesAttack(pokemon(e.card)?.at.find(a => a.n === e.attack)?.t)) {
          // Its damage: the attack line's, else the first damage line under it (a copied spread such as Trifrost).
          let dmg = e.damage;
          for (let i = e.idx + 1; dmg === undefined && i < evs.length && evs[i].sub; i++) if (evs[i].kind === 'damageCounters') dmg = (evs[i].count ?? 0) * 10;
          if (dmg) copied = { attack: e.attack, damage: dmg };
        }
      }
      if (e.sub && e.card && lastTop && ((e.kind === 'attach' && lastTop.kind === 'ability' && attachSource(lastTop) === 'discard')
        || (e.kind === 'evolve' && evolvesFromDeck(lastTop)))) neverHeld.push(e.card);
      if (e.kind === 'drawManyToBench') { used.push(...(e.cards ?? [])); usedAt.push(...(e.cards ?? []).map(() => e.idx)); }
      const da = e.kind === 'attach' && e.sub && lastTop?.kind === 'ability' && lastTop.card && lastTop.attack ? deckAttach(lastTop.card, lastTop.attack) : null;
      if (da && e.card) {
        if (da.isAttack) (fetched ??= []).push(e.card); else (fetchedEvolve ??= []).push(e.card);
      } else if (e.kind === 'attach' && e.card && (!e.sub || (lastTop?.kind === 'ability' && !['deck', 'move'].includes(attachSource(lastTop))))) { used.push(e.card); usedAt.push(e.idx); fromHand.push(e.card); }
      const atkText = e.kind === 'attack' && e.card ? pokemon(e.card)?.at.find(a => a.n === e.attack)?.t : undefined;
      if (e.kind === 'attack' && !e.sub) actualLock = itemLockOdds(e.card && e.attack && snaps[e.idx]?.sides[user] ? attackText(snaps[e.idx].sides[user], e.card, e.attack) : undefined);
      if (attackDiscardsFromHand(atkText)) { actualClaw = true; clawName = e.attack; }
      const before = snaps[e.idx]?.sides[user]?.active;
      if (before && returnsToHand(atkText) === 'must' && before.name === e.card) tucked.push(before);
      const n = unmodeled(e, evs);
      if (n && !notes.includes(n)) notes.push(n);
    }
    // The board is only right if the replay took the Pokemon off it ("moved X's N cards to their hand").
    const endMons = [end.sides[user].active, ...end.sides[user].bench];
    for (const t of tucked) {
      if (endMons.some(m => m?.uid === t.uid)) notes.push(`Engine can't simulate ${t.name} going back to your hand: the log line for it wasn't recognised.`);
    }
    // A Prize card taken this turn reaches the hand after what took it (the attack, as a rule), so the turn couldn't have
    // used it: the cards each Prize event brought (named, or hidden and revealed later) come off the turn's cards. They
    // still count for next turn (holdsGust, below).
    const inHand = (i: number) => [...snaps[i].sides[user].handKnown, ...(hidden[i] ?? [])];
    const gained: string[] = [];
    // Prize cards taken before the turn's attack (a Knock Out by damage counters) could be used after that Knock Out.
    const isAttack = (e: LogEvent) => e.player === user && !e.sub && !!e.card && !!e.attack
      && (e.kind === 'attack' || (e.kind === 'ability' && !!snaps[e.idx]?.sides[user] && attackText(snaps[e.idx].sides[user], e.card, e.attack) !== undefined));
    const attackAt = evs.slice(startEvent + 1, endEvent + 1).find(isAttack)?.idx ?? Infinity;
    const prizeAt: { idx: number; after: number; n: number }[] = []; // each time: where, the event after it, and how many of `gained`
    /** How many of `gained` were in the hand before event `at`. */
    const prizesBefore = (at: number) => prizeAt.filter(x => x.idx < at).reduce((n, x) => n + x.n, 0);
    const playedEvent = new Set(['playTrainer', 'playToSpot', 'playStadium', 'attach', 'evolve', 'ability', 'attack', 'retreat', 'draw', 'drawHidden', 'turn', 'endTurn']);
    const newPrizes: string[] = []; // of all taken, those the user hadn't worked out were Prizes
    for (const p of evs.slice(startEvent + 1, endEvent + 1)) {
      if (p.kind !== 'prize' || p.player !== user) continue;
      let j = p.idx + 1;
      // (Other lines can come between: cards discarded with the Pokémon, Battle Cage.)
      for (let i = j; i <= endEvent && evs[i].kind !== 'prize' && !(playedEvent.has(evs[i].kind) && !evs[i].sub); i++) {
        if (evs[i].kind === 'addedToHand' || evs[i].kind === 'cardAddedHidden') j = i + 1;
      }
      const got = without(inHand(j), inHand(p.idx));
      gained.push(...got);
      newPrizes.push(...without(got, knownPrizes(snaps, user, searches, p.idx, newSets)));
      prizeAt.push({ idx: p.idx, after: j, n: got.length });
    }
    const inferredEnd = hidden[endEvent + 1] ?? [];
    const inferred = without(inferredEnd, gained);
    const res = without(without(resources(start.sides[user], end.sides[user], used, inferredEnd), gained), opts.withoutCard ? [opts.withoutCard] : []);
    const first = h.seq === 1;
    const stadium = end.stadium;
    const userSeen = end.sides[user].seen;
    const myEnergy = Object.keys(userSeen).filter(n => /^basic \w+ energy$/i.test(n)).sort((a, b) => userSeen[b] - userSeen[a]);
    const defaultEnergy = myEnergy[0] ?? 'Colorless Energy';
    // The opponent's next-turn odds come from their hand at the START of this turn, changed only by the disruption the
    // line itself plays: an engine line must not inherit the user's own Judge or Special Red Card.
    const oppStart = oppView(startEvent + 1);
    // Their deck type, from the Pokemon they had shown by the start of the turn: it sets their card counts (decks.ts).
    const deckType = deckTypeOf(oppStart.seen);
    const callers = callersOf(deck, userSeen, start.sides[user].discard);
    const ctxFor = (ds: Disruption[], claw: boolean, take?: string) =>
      oppCtx({ k, stadium, oppSeen: oppView(endEvent + 1).seen, myEnergy, seq: h.seq, callers }, oppStart, ds, claw, deckType, take);
    const prevH = headers[hi - 1];
    const koLastTurn = !!prevH && (snaps[prevH.idx]?.sides[opp]?.prizesLeft ?? 0) > oppStart.prizesLeft;
    const koByAttack = !!prevH && knockedOutByAttack(parsed.events.slice(prevH.idx, h.idx), user);
    const gen = { start, user, opp, k, seq: h.seq, koLastTurn, koByAttack, ownTurn: h.count ?? 1, canAttack: !first, canSupporter: !first, stadium, fetched, fetchedEvolve, defaultEnergy, myEnergy, usedNow: used, abilitiesUsed, copied,
      startActive: start.sides[user].active?.uid };
    const playedSupporters = used.filter(isSupporter);
    // What the user's attack put in their hand (Talon Hunt): no line can play it, since the attack ends the turn.
    const attackEvent = Number.isFinite(attackAt) ? evs[attackAt] : undefined;
    const viaAttack = attackEvent ? without(without(inHand(endEvent + 1), inHand(attackAt)), gained.slice(prizesBefore(attackAt))) : [];
    // What the user's cards, Abilities and attack attached or benched straight from the deck. (Buddy-Buddy Poffin's Pokemon are
    //   among its draws.)
    const deckAttached: { by: string; card: string; idx: number }[] = [];
    const deckBenched: { card: string; idx: number }[] = [];
    {
      let top: LogEvent | undefined;
      for (const e of evs.slice(startEvent + 1, endEvent + 1)) {
        if (!e.sub) top = e;
        if (!e.sub || e.player !== user || !top) continue;
        if (e.kind === 'attach' && e.card && top.card && attachSource(top) === 'deck') deckAttached.push({ by: top.attack ?? top.card, card: e.card, idx: e.idx });
        if (top.kind !== 'playTrainer' && top.kind !== 'ability') deckBenched.push(...(e.kind === 'drawManyToBench' ? e.cards ?? [] : e.kind === 'drawToBench' && e.card ? [e.card] : []).map(card => ({ card, idx: e.idx })));
      }
    }
    const lastCopyNotes: string[] = [];
    const lastCopies: { idx: number }[] = [];
    // The last copy the user could still get of a card their game needs, discarded (only with a saved deck list): a note, and
    // the retention term on the user's line. A copy
    // counts as a Prize card only once a deck search before the discard had shown it was missing from the deck.
    if (deck.length) {
      let cause: LogEvent | undefined;
      for (const e of evs.slice(startEvent + 1, endEvent + 1)) {
        if (!e.sub) cause = e;
        if (e.kind !== 'discard' || e.player !== user || !e.cards || cause?.player !== user) continue;
        const after = snaps[e.idx + 1].sides[user];
        const prized = knownPrizes(snaps, user, searches, cause.idx, newSets);
        for (const c of new Set(e.cards)) {
          const need = neededBy(c, snaps[e.idx].sides[user]);
          const left = copiesLeft(c, deck, after, prized);
          if (!need || left === null || left > 0) continue;
          const inPrizes = prized.filter(x => x === c).length;
          const n = `${cause.card ? `${cause.card} discarded` : 'You discarded'} your last ${c} you could still get${inPrizes ? ` (${inPrizes === 1 ? 'the other copy is a Prize card' : `${inPrizes} more are Prize cards`}, as your deck search had shown)` : ''}. You need it for ${need}.`;
          if (!lastCopyNotes.includes(n)) { lastCopyNotes.push(n); lastCopies.push({ idx: e.idx }); }
        }
      }
    }
    const finds = turnFinds(evs, snaps, user, startEvent + 1, endEvent, inHand);
    const startHand = [...start.sides[user].handKnown, ...(hidden[startEvent + 1] ?? [])];
    // Cards the line may use that no draw explains (a card the log names only later) count as held from the start. Never in
    // the hand: what the attack found or benched, Energy an Ability attached from the discard pile (Dynamotor), a Pokémon a
    // card evolved from the deck (Salvatore), and a Stadium counted again when it was used.
    const extra = without(res, [...startHand, ...finds.flatMap(f => f.gains), ...viaAttack, ...deckBenched.map(x => x.card), ...neverHeld]);
    const extraHeld = without(extra, finds.filter(f => f.field).map(f => f.by));
    // The turn in stages (docs/realistic-draws-plan.md, "The rule"): it is cut at each random reveal, a draw or a look at
    // the top of the deck, and a Prize card taken before the attack. Each stage's lines start from the real board and hand
    // at that moment, with what the turn has used up by then, and may use only what is in that hand and what searches made
    // from it found (a search is the player's choice, a draw isn't). So no line holds a card before it was drawn, and
    // none plays a Supporter again that was already played.
    interface Stage {
      /** The event the stage starts before (and its snapshot). */
      at: number; snap: Snapshot; hand: string[];
      /** The user's draws and searches from here on; of those, the ones a line may make (searches whose card it can hold). */
      finds: TurnFind[]; searches: TurnFind[];
      res: string[]; extra: string[];
      /** What the turn did before it: hand disruption, Prize cards taken, last copies thrown away. */
      ds: Disruption[]; taken: number; lost: number;
      gen: Partial<GenArgs> & Required<Pick<GenArgs, 'handAfter'>>;
      /** The step that opens its lines ("After your second Trade"), with the cards that reveal brought. None at the start. */
      after?: { text: string; got: string[] };
    }
    const plays = evs.slice(startEvent + 1, endEvent + 1).filter(e => !e.sub && e.player === user);
    // Itchy Pollen on their last turn: no Items this turn. (One played anyway means a coin flip failed.)
    const itemsLocked = !plays.some(e => e.kind === 'playTrainer' && !!e.card && trainer(e.card)?.k === 'Item')
      && evs.slice(headers[headers.indexOf(h) - 1]?.idx ?? 0, startEvent).some(e => e.player === opp && !e.sub && e.kind === 'attack' && !!e.card && !!e.attack
        && !!snaps[e.idx]?.sides[opp] && itemLockOdds(attackText(snaps[e.idx].sides[opp], e.card, e.attack)) > 0);
    const nth = (n: number) => ['first', 'second', 'third', 'fourth', 'fifth'][n - 1] ?? `${n}th`;
    /** The event a stage opened by this one starts before: after its own lines and a new Active Pokémon's. */
    const settledAt = (i: number) => {
      while (i <= endEvent && (evs[i].sub || ['nowActive', 'prize', 'addedToHand', 'cardAddedHidden'].includes(evs[i].kind))) i++;
      return i;
    };
    /** What the turn had used up before event `at`: its Abilities, by the copy the replay gives each one to (Mon.abilityUsed)
     *  and by any (-1), and the damage boosts it had played. */
    const spentBy = (at: number) => {
      const before = plays.filter(e => e.idx < at);
      const usedBy = (name?: string) => new Set(before.flatMap(e => e.kind === 'ability' && e.attack && (!name || e.card === name) ? [e.attack] : []));
      return {
        spent: new Map([[-1, usedBy()], ...mons(cloneSide(snaps[at].sides[user])).filter(m => m.abilityUsed === h.seq).map(m => [m.uid, usedBy(m.name)] as const)]),
        boosts: before.flatMap(e => (e.kind === 'playTrainer' && e.card && turnBoost(e.card)) || []),
      };
    };
    /** A stage's GenArgs.handAfter: from a hand of `size` cards, `held` those with a name. A card played that isn't among them
     *  came from a search, which costs its own card and what it discarded, and leaves whatever else it found. */
    const handAfterFrom = (size: number, held: string[], searches: TurnFind[]) => (cards: string[]) => {
      let n = size;
      const left = countOf(held);
      const open = [...searches];
      const todo = [...cards];
      while (todo.length) {
        const c = todo.pop()!;
        if (!left[c]) {
          const i = open.findIndex(f => f.gains.includes(c) && !f.benched?.includes(c));
          if (i < 0) continue; // (it never was in the hand: Energy Crispin found, a Pokémon benched from the deck)
          const [f] = open.splice(i, 1);
          const got = without(f.gains, f.benched ?? []);
          for (const x of got) left[x] = (left[x] ?? 0) + 1;
          n += got.length - f.lost.length;
          if (!f.ability && !f.field && !cards.includes(f.by)) todo.push(f.by);
        }
        left[c]--; n--;
      }
      return n;
    };
    const lostBefore = (at: number) => lastCopies.filter(x => x.idx < at).length;
    const stageAt = (at: number, after?: Stage['after']): Stage => {
      const snap = snaps[at]; const side = snap.sides[user];
      const before = plays.filter(e => e.idx < at);
      const hand = without(inHand(at), opts.withoutCard ? [opts.withoutCard] : []);
      const here = finds.filter(f => f.idx >= at);
      const held = after ? [...hand] : [...hand, ...extra];
      const searches: TurnFind[] = [];
      for (const f of here) {
        if (f.random || !(f.ability || f.field || held.includes(f.by))) continue;
        searches.push(f); held.push(...f.gains);
      }
      const played = before.flatMap(e => e.kind === 'playTrainer' && e.card ? [e.card] : []);
      return {
        at, snap, hand, finds: here, searches, res: held, extra: after ? [] : extra,
        ds: played.map(handDisruption).filter((d): d is Disruption => !!d), taken: start.sides[user].prizesLeft - side.prizesLeft, lost: lostBefore(at), after,
        gen: {
          start: snap, canSupporter: !first && !side.supporterPlayed,
          handAfter: handAfterFrom(side.handKnown.length + side.handUnknown, after ? hand : [...hand, ...extraHeld], searches),
          ...(after ? { attachDone: side.energyAttached, retreatDone: before.some(e => e.kind === 'retreat'), ...spentBy(at) } : {}),
        },
      };
    };
    const stages: Stage[] = [stageAt(startEvent + 1)];
    // (The promote check asks what the turn's start offered: its other boards end there.)
    if (!opts.startOnly) {
      const cuts = [
        // Energy an Ability looked for at the top of the deck and attached (Ruler's Roar): it never was in the hand.
        ...plays.filter(e => e.kind === 'ability' && e.idx < attackAt && isRandomReveal(e) && attachSource(e) === 'deck'
          && evs[e.idx + 1]?.sub && evs[e.idx + 1].kind === 'attach').map(e => ({ from: e.idx, at: settledAt(e.idx + 1), text: `After your ${e.attack}`, got: [] as string[] })),
        ...finds.filter(f => f.random && f.gains.length && f.idx < attackAt).map(f => {
          const same = finds.filter(g => g.random && g.by === f.by);
          return { from: f.idx, at: settledAt(f.idx + 1), text: `After your ${same.length > 1 ? `${nth(same.indexOf(f) + 1)} ` : ''}${f.by}`, got: f.gains };
        }),
        ...prizeAt.flatMap((p, i) => p.idx < attackAt && p.n
          ? [{ from: p.idx, at: settledAt(p.after), text: 'After taking a Prize card', got: gained.slice(prizeAt.slice(0, i).reduce((n, x) => n + x.n, 0)).slice(0, p.n) }] : []),
      ].filter(c => c.at <= endEvent + 1 && c.at < snaps.length).sort((x, y) => x.at - y.at || x.from - y.from);
      // Two at one moment (a draw that also took a Prize card) are one stage.
      cuts.forEach((c, i) => { if (cuts[i + 1]?.at !== c.at) stages.push(stageAt(c.at, { text: c.text, got: cuts.filter(x => x.at === c.at).flatMap(x => x.got) })); });
    }
    // A Pokémon whose Ability searches when it is benched from the hand (Meowth ex's Last-Ditch Catch) searches too, unless
    // the user used a "Last-Ditch" Ability this turn: then what it found is already among the turn's cards.
    const lastDitchUsed = abilitiesUsed.some(a => /\|Last-Ditch/.test(a));
    const benchSearches = (c: string) => {
      const bt = benchTutor(c);
      return !!bt && !abilitiesUsed.includes(`${c}|${bt.ability}`) && !(lastDitchUsed && /^Last-Ditch/.test(bt.ability));
    };
    /** The lines from one stage. */
    const linesFrom = (st: Stage, hold?: (card: string) => boolean, holdOne?: string): Candidate[] => {
    const { res } = st;
    const side0 = st.snap.sides[user];
    const gen1 = { ...gen, ...st.gen, hold, holdOne };
    // The Supporter the user played from here on, unless it draws: what it found isn't here yet, so the line is free of it.
    const playedSupporters = st.searches.filter(f => !f.ability && isSupporter(f.by)).map(f => f.by);
    for (const e of plays) if (e.idx >= st.at && e.kind === 'playTrainer' && e.card && isSupporter(e.card) && !finds.some(f => f.idx === e.idx)) playedSupporters.push(e.card);
    const viaSupporter = st.searches.filter(f => !f.ability && isSupporter(f.by)).flatMap(f => f.gains);
    const tutorFound = new Map<string, string[]>(); // what each search card the user played found (Team Rocket's Petrel)
    for (const f of st.searches) if (!f.ability && tutor(f.by)) tutorFound.set(f.by, [...(tutorFound.get(f.by) ?? []), ...f.gains]);
    const cands = generate({ ...gen1, res, supporterGust: !playedSupporters.length || playedSupporters.some(isGust), supporterFree: !playedSupporters.length, played: playedSupporters });
    // A line that spends the turn's Supporter on an unplayed Supporter the engine can simulate (a gust, disruption, switch,
    // damage boost or Crispin) instead loses the played Supporter and what it found.
    const simulated = (c: string) => isGust(c) || !!handDisruption(c) || isSwitch(c) || (!!turnBoost(c) && !turnBoost(c)!.lastCard) || energySearchSupporter(c);
    const otherSupporter = (c: string) => isSupporter(c) && simulated(c) && !playedSupporters.includes(c);
    if (playedSupporters.length && !playedSupporters.some(isGust) && res.some(otherSupporter)) {
      cands.push(...generate({ ...gen1, res: without(res, [...playedSupporters, ...viaSupporter]), supporterGust: true, supporterFree: true }));
    }
    // Search cards (Team Rocket's Transceiver, Team Rocket's Petrel): lines that search the deck for a card the engine can
    // use, then use it. Only lines that do use what they found are kept.
    const benchers = [...new Set(res)].filter(c => benchSearches(c) && !hold?.(c));
    let pool0: Record<string, number> | undefined;
    const startPool = () => pool0 ??= deckPool(deck, userSeen, side0, st.snap.stadium, hidden[st.at] ?? [],
      without(res, [...side0.handKnown, ...(hidden[st.at] ?? [])]), knownPrizes(snaps, user, searches, st.at, newSets));
    const oppBench = st.snap.sides[opp].bench.length > 0;
    const wanted = (c: string) => {
      if (isGust(c)) return !first && oppBench ? 6 : 0;
      if (moveEnergy(c)) return 5;
      if (isSwitch(c)) return 4;
      if (healItem(c) || handDisruption(c)) return 3;
      if ((turnBoost(c) && !turnBoost(c)!.lastCard) || trainer(c)?.k === 'Pokémon Tool' || c === 'Rare Candy' || energySearchSupporter(c)) return 2;
      return 0;
    };
    if (res.some(c => tutor(c)) || benchers.length) {
      const pool = startPool();
      const taken = side0.prizesLeft - end.sides[user].prizesLeft;
      for (const v of searchVariants(res, pool, tutorFound, wanted, benchers)) {
        const needsSupporter = v.supporter || isSupporter(v.target);
        if (needsSupporter && !gen1.canSupporter) continue; // no Supporter on the first turn of the game, nor a second one in a turn
        // Giving up a Supporter the user played (a draw Supporter the engine can't value) is only shown to be better
        // when the search line takes more Prize cards.
        const givesUp = needsSupporter && without(playedSupporters, v.uses).length > 0;
        // Spending the Supporter on the search (or on what it found) gives up the one the user played, and what that found.
        const args = needsSupporter
          ? { res: without(v.res, [...without(playedSupporters, v.uses), ...without(viaSupporter, v.uses.flatMap(t => (tutorFound.get(t) ?? []).slice(0, 1)))]), supporterGust: !v.supporter, supporterFree: !v.supporter, canSupporter: !v.supporter, played: [] }
          : { res: v.res, supporterGust: !playedSupporters.length || playedSupporters.some(isGust), supporterFree: !playedSupporters.length, played: playedSupporters };
        for (const c of generate({ ...gen1, ...args, canSupporter: gen1.canSupporter && (args.canSupporter ?? true),
          // (What it searched out was never in the hand before; a Trainer that searched left it.)
          handAfter: cs => gen1.handAfter(without(cs, [v.target])) - (v.by ? 0 : 1) })) {
          if (!c.uses.includes(v.target) || (givesUp && c.board.prizesTaken <= taken)) continue;
          if (v.by) {
            // The Ability goes off as the line benches its Pokémon; a line that doesn't bench it can't search with it.
            const plan = afterBench(c.plan, v.by, v.steps);
            if (!plan) continue;
            cands.push({ ...c, plan, uses: [...v.uses, ...c.uses] });
            continue;
          }
          cands.push({ ...c, plan: [...v.steps, ...c.plan], uses: [...v.uses, ...c.uses] });
        }
      }
    }

    // A search Item that fills the Bench (Buddy-Buddy Poffin), finding a Basic that attacks this turn instead of what the user
    // took. Searching shows the whole deck, so a Pokémon the user's own search showed to be a Prize card isn't there to find.
    // (Nor while an Ability of their Active stops Items: Oceanic Curse. A line that first brings up another Pokémon isn't tried.)
    const theirActive = st.snap.sides[opp].active;
    const abilityLock = !!theirActive && activeItemLock(theirActive.name) && abilitiesOn(theirActive.name, st.snap.stadium);
    if (!first && !itemsLocked && !abilityLock && res.some(benchItem)) {
      const own = new Map<string, string[]>();
      let at = st.at;
      for (const e of plays) {
        if (e.idx < st.at || e.kind !== 'playTrainer' || !e.card || !benchItem(e.card)) continue;
        // (One that found nothing isn't among the searches, but it showed the deck too.)
        if (!own.has(e.card)) own.set(e.card, st.searches.find(f => f.idx === e.idx)?.benched ?? []);
        at = Math.max(at, e.idx + 1);
      }
      // Without a deck list the pool is what the game has shown, and this turn's Prize cards and what the attack found came too late.
      const late = deck.length ? [] : [...gained, ...viaAttack];
      const pool = deckPool(deck, userSeen, side0, st.snap.stadium, hidden[st.at] ?? [],
        [...without(res, [...side0.handKnown, ...(hidden[st.at] ?? [])]), ...late], knownPrizes(snaps, user, searches, at, newSets));
      for (const v of benchVariants(res, pool, own, monNames(side0))) {
        for (const c of generate({ ...gen1, res: v.res, supporterGust: !playedSupporters.length || playedSupporters.some(isGust), supporterFree: !playedSupporters.length, played: playedSupporters,
          // (What it found was never in the hand; the Item left it.)
          handAfter: cs => gen1.handAfter(without(cs, v.targets)) - 1 })) {
          if (!c.plan.some(p => p.text.startsWith(`${v.attacker} uses `)) || !v.targets.every(t => c.plan.some(p => p.text === `Bench ${t}`))) continue;
          cands.push({ ...c, plan: [v.step, ...c.plan], uses: [v.card, ...c.uses] });
        }
      }
    }

    // A line that benches such a Pokémon without searching for a card to play this turn still uses its Ability: it takes
    // the Supporter worth most next turn (a gust first) into the hand it keeps.
    for (const by of benchers) {
      const bt = benchTutor(by)!;
      const later = (c: string) => (isGust(c) ? 6 : wanted(c));
      for (let i = 0; i < cands.length; i++) {
        const c = cands[i];
        if (c.plan.some(p => p.text.startsWith(`${by}: ${bt.ability}`) || /^[^:]+: Last-Ditch/.test(p.text))) continue;
        // From the deck as this line leaves it: not a card its own search (Team Rocket's Petrel) already took.
        const pool = { ...startPool() };
        for (const x of searchedFor(c.plan)) if (pool[x]) pool[x]--;
        const fit = (x: string) => (pool[x] ?? 0) > 0 && !!trainer(x) && (bt.find === 'Trainer' || trainer(x)!.k === bt.find) && (!bt.named || x.includes(bt.named));
        const pick = Object.keys(pool).filter(fit).sort((a, b) => later(b) - later(a) || pool[b] - pool[a] || a.localeCompare(b))[0];
        if (!pick) continue;
        const step = `${by}: ${bt.ability}${FOUND}${pick}`;
        const plan = afterBench(c.plan, by, [{ text: step }]);
        if (plan) cands[i] = { ...c, plan };
      }
    }

    // Each line in an order the user could play it: a card their own searches found this turn only after that search
    // (written into the line), and never from a search the line doesn't make (drawOrder.ts). Lines with no such order are
    // dropped.
    const mons0 = monNames(side0);
    return cands.flatMap(c => {
      const o = orderLine(c.plan, [...st.hand, ...st.extra], mons0, st.searches, !c.supporterFree && !c.uses.some(x => isSupporter(x) && !playedSupporters.includes(x)), side0.discard);
      if (!o) return [];
      // (The discard piles as at the turn's start, like the user's own board: see actualBoard.)
      const board = !st.after ? c.board : { ...c.board, me: { ...c.board.me, discard: start.sides[user].discard }, opp: { ...c.board.opp, discard: start.sides[opp].discard }, prizesTaken: c.board.prizesTaken + st.taken, lostLast: st.lost, ...(st.taken > 0 ? { koOdds: 1 } : {}) };
      return [{ ...c, board, plan: o.plan, ...(o.played.length ? { implicit: o.played } : {}) }];
    });
    };
    /** May the line make the draws of the Supporter the user played? Not when it plays another. */
    const ownSupporter = (c: Candidate) => !c.uses.some(x => isSupporter(x) && !playedSupporters.includes(x));
    const prizesTaken = start.sides[user].prizesLeft - end.sides[user].prizesLeft;
    // Next turn's outs: 1 for a card the line keeps in hand, else the odds that one is among the cards the user can't name
    // at the end of the turn and reaches their hand: the hand cards the log never named, and the turn's draw (plus a draw
    // Supporter's, for every out but the gust). The pool is their deck list (without one, the cards shown by the turn's end:
    // never later ones) less what they can see and their known Prizes.
    const meEnd = end.sides[user];
    const prizedEnd = knownPrizes(snaps, user, searches, endEvent + 1, newSets);
    const poolEnd = deckPool(deck, userSeen, meEnd, end.stadium, inferredEnd, [], prizedEnd);
    const unnamedHand = Math.max(0, meEnd.handUnknown - inferredEnd.length);
    const unknownEnd = meEnd.deck + meEnd.prizesLeft - prizedEnd.length + unnamedHand;
    // Next turn's outs (Outs) for a line: the hand it keeps (`kept`), the deck it leaves (the user's end-of-turn pool, less
    // `deckOut` and plus `deckBack`, LineHand in drawOrder.ts), next turn's draws, and their hand disruption.
    // `shuffle`: the line's own hand shuffle (Judge, Unfair Stamp): the hand it kept goes back into the deck, and the user
    // draws the card's count now plus one next turn (their disruption isn't counted on top).
    const endHand = [...meEnd.handKnown, ...inferredEnd];
    // What a line holds for next turn comes from drawOrder.ts (lineHand), which follows the line's own steps. The rest of what
    // it needs to know about the user's turn:
    // - what the user's attack put in their hand (Talon Hunt), for a line that makes the same attack. (An attack that takes its
    //   own Pokemon back to the hand says so in the line's step.)
    //   Ninja Spinner's Energy isn't among them: a line that takes that bonus says so in its step too.
    const usedText = attackEvent ? attackText(snaps[attackAt].sides[user], attackEvent.card!, attackEvent.attack!) : undefined;
    const paid = energyBackBonus(usedText);
    const attackDrew = attackEvent && !returnsToHand(usedText) && !paid ? viaAttack : [];
    /** The Energy their attack put back into their hand (Ninja Spinner). */
    const tookBack = paid?.to === 'hand' ? viaAttack : [];
    // - the Energy their attack shuffled into the deck (Chrono Burst): a line that doesn't, still has it attached.
    const attacker = paid?.to === 'deck' ? snaps[attackAt].sides[user].active : null;
    const shuffledIn = attacker ? without(attacker.energy, mons(snaps[endEvent + 1].sides[user]).find(m => m.uid === attacker.uid)?.energy ?? []) : [];
    /** The cards of a stage's hand the log never names. */
    const unnamedAt = (st: Stage) => {
      const sd = st.snap.sides[user];
      return Math.max(0, sd.handKnown.length + sd.handUnknown - st.hand.length - (st.after ? 0 : extraHeld.length));
    };
    /** `d`: a hand-disruption card the line plays on top of its steps. */
    const holds = (c: Candidate, d: Disruption | null, st: Stage): LineHand => {
      const sameAttack = !!attackEvent && c.plan.some(p => p.text.includes(` uses ${attackEvent.attack}`));
      // The line's Prize cards are the ones the user's turned out to be, as many as it takes.
      const had = prizesBefore(st.at);
      const prizes = gained.slice(had, had + Math.round(c.board.prizesTaken - st.taken));
      const h = lineHand(c.plan, [...st.hand, ...(st.after ? [] : extraHeld)], monNames(st.snap.sides[user]), st.finds, {
        supporter: ownSupporter(c) && !(d && isSupporter(d.card) && !playedSupporters.includes(d.card)), prizes, attack: sameAttack ? attackDrew : [],
        discard: st.snap.sides[user].discard,
      });
      // What the user's turn took from the deck or the Prizes and the line's didn't is still unseen after the line (but a card
      // they had worked out was a Prize never counted as unseen).
      const unseen = [...(sameAttack ? [] : attackDrew), ...without(newPrizes, [...gained.slice(0, had), ...prizes]),
        ...deckAttached.filter(a => a.idx >= st.at && !c.plan.some(p => p.text.includes(a.by))).map(a => a.card),
        ...without(deckBenched.filter(x => x.idx >= st.at).map(x => x.card), c.plan.flatMap(p => /^Bench (.+)$/.exec(p.text)?.[1] ?? []))];
      return { ...h, deckBack: [...h.deckBack, ...unseen], deckOut: [...h.deckOut, ...shuffledIn] };
    };
    const outsPool = deck.length ? poolEnd : withUnshown(poolEnd, userSeen, unknownEnd);
    const evoCards = Object.keys(outsPool).filter(c => !!evolvesFrom(k, c) || !!basicOf(k, c));
    // Pokémon the user put back into the deck this turn to draw (Run Away Draw). A line that keeps one gets nothing for next
    // turn's draw: the user's own is judged by the cards that came, so odds against it would be judging luck. The
    // draw itself is judged by its odds in checkStageDraws.
    const leftDrawing = new Set(evs.slice(startEvent + 1, endEvent + 1).flatMap(e => {
      if (e.kind !== 'ability' || e.player !== user || !e.card) return [];
      const a = drawAbility(e.card);
      if (!a?.leaves || a.name !== e.attack) return [];
      const next = evs.slice(e.idx + 1, endEvent + 1).find(x => !x.sub);
      const after = new Set(mons(cloneSide((next ? snaps[next.idx] : end).sides[user])).map(m => m.uid));
      return mons(cloneSide(snaps[e.idx].sides[user])).filter(m => m.name === e.card && !after.has(m.uid)).map(m => m.uid);
    }));
    interface AbilityDraws { kept: number; shuffled: number }
    // `deck`: the cards left to draw, where they aren't the real end of the turn's (the draw check's sampled hands).
    const outsFor = (kept: string[], board: SimBoard | undefined, o: OppCards | undefined, line?: Pick<LineHand, 'deckOut' | 'deckBack'>, shuffle?: Disruption, deck?: Record<string, number>): NextOuts => {
      const pool = { ...(deck ?? outsPool) };
      for (const c of line?.deckOut ?? []) if (pool[c]) pool[c]--;
      for (const c of line?.deckBack ?? []) pool[c] = (pool[c] ?? 0) + 1;
      // The promote check's re-reviews leave out the turn's draw (ReviewOptions.withoutCard): it isn't held next turn either.
      const hand = without(kept, opts.withoutCard ? [opts.withoutCard] : []);
      const unknown = (deck ? Object.values(deck).reduce((t, v) => t + v, 0) : unknownEnd) - (line?.deckOut?.length ?? 0) + (line?.deckBack?.length ?? 0);
      const prizesLeft = board?.me.prizesLeft ?? meEnd.prizesLeft;
      const dis = shuffle ? { p: 0, draws: 0 } : oppDisruption(o, prizesLeft, board ? koOddsOf(board) : prizesTaken > 0 ? 1 : 0);
      const inPool = (f: (c: string) => boolean) => Object.entries(pool).reduce((n, [c, v]) => n + (f(c) ? v : 0), 0);
      const shuffleDraws = shuffle ? (shuffle.selfDraw === 'prizes' ? prizesLeft : shuffle.selfDraw ?? 0) + 1 : 0;
      // A Pokémon held that searches as it is benched (Meowth ex's Last-Ditch Catch), with room on the Bench next turn,
      // holds what it can find: a Supporter left in the deck counts as held.
      const room = (board?.me.bench.length ?? meEnd.bench.length) < 5;
      const tutors = room ? hand.flatMap(c => benchTutor(c) ?? []) : [];
      const viaTutor = (f: (c: string) => boolean) => tutors.some(t => inPool(c => f(c) && !!trainer(c) && (t.find === 'Trainer' || trainer(c)!.k === t.find) && (!t.named || c.includes(t.named))) > 0);
      /** Odds of at least one card `f` matches next turn, with `draws` draws (held: 1, unless a shuffle takes it). */
      // (A hand shuffle, the line's own or their disruption, sends Meowth ex into the deck: then it finds nothing.)
      // `more`: the cards their draw Abilities bring on top, with the hand as it is, and after such a shuffle.
      const oddsWith = (more: AbilityDraws) => (f: (c: string) => boolean, draws: number) => {
        const held = hand.filter(f).length;
        if (shuffle) return ownGustOdds(inPool(f) + held, unknown + hand.length, shuffleDraws + more.shuffled);
        const g = held || viaTutor(f) ? 1 : ownGustOdds(inPool(f), unknown, draws + more.kept);
        if (dis.p <= 0) return g;
        return (1 - dis.p) * g + dis.p * ownGustOdds(inPool(f) + held, unknown + hand.length, Math.round(dis.draws) + 1 + more.shuffled);
      };
      const base = unnamedHand + 1;
      const drawn = (me: SimSide, ko: boolean): AbilityDraws => {
        // An Energy card that pays an Ability's cost, or an Item that finds one (Fighting Gong, Night Stretcher).
        const isKind = (kind: string) => {
          const inDeck = inPool(c => c === kind) > 0; const inPile = !!me.discard?.includes(kind);
          return (c: string) => {
            if (kind === 'any' ? isEnergyCard(c) : c === kind) return true;
            const from = kind === 'any' ? null : energyItem(c, kind);
            return from === 'deck' ? inDeck : from === 'discard' && inPile;
          };
        };
        // The Energy it costs: one held for each use, then the odds of drawing one more.
        const kept = (kind: string, i: number) => { const held = hand.filter(isKind(kind)).length; return i < held ? 1 : i === held ? ownGustOdds(inPool(isKind(kind)), unknown, base) : 0; };
        const n = shuffle ? shuffleDraws : Math.round(dis.draws) + 1;
        const fresh = (kind: string, i: number) => (i ? 0 : ownGustOdds(inPool(isKind(kind)) + hand.filter(isKind(kind)).length, unknown + hand.length, n));
        return {
          kept: shuffle ? 0 : Math.round(abilityDraws(me, stadium, ko, hand.length + base, kept, leftDrawing)),
          shuffled: shuffle || dis.p > 0 ? Math.round(abilityDraws(me, stadium, ko, n, fresh, leftDrawing)) : 0,
        };
      };
      const byDraws = new Map<string, Outs>();
      return (me, ko) => {
        const extra = drawn(me, ko);
        const key = `${extra.kept}|${extra.shuffled}`;
        const hit = byDraws.get(key);
        if (hit) return hit;
        const odds = oddsWith(extra);
        // A draw Supporter next turn adds its draws to every out but the gust (Boss's Orders needs the Supporter itself).
        // Its draws: the most among those held, else among those left in the deck.
        const drawsOf = (c: string) => supporterDraws(c, hand.length + base + extra.kept, prizesLeft) ?? 0;
        const sups = [...new Set([...hand, ...Object.keys(pool)])].filter(c => drawsOf(c) > 0);
        const supporter = sups.length ? odds(c => drawsOf(c) > 0, base) : 0;
        const heldSup = sups.filter(c => hand.includes(c));
        const supDraws = Math.max(0, ...(heldSup.length ? heldSup : sups).map(drawsOf));
        const more = base + Math.round(supporter * supDraws);
        // The Basic Energy kinds the user plays, and any Special Energy held or left in the deck (Legacy Energy, Prism
        // Energy): the four likeliest.
        const energy: Record<string, number> = {};
        for (const e of myEnergy.slice(0, 3)) energy[e] = odds(c => c === e, more);
        const special = [...new Set([...hand, ...Object.keys(pool)])].filter(c => isEnergyCard(c) && !/^basic /i.test(c) && !(c in energy))
          .map(e => [e, odds(c => c === e, more)] as const).sort((a, b) => b[1] - a[1]);
        for (const [e, p] of special.slice(0, Math.max(1, 4 - Object.keys(energy).length))) if (p > 0) energy[e] = p;
        const evolve: Record<string, { into: string; p: number }[]> = {};
        const candy = odds(c => c === 'Rare Candy', more);
        for (const x of new Set([...evoCards, ...hand.filter(c => !!evolvesFrom(k, c) || !!basicOf(k, c))])) {
          const px = odds(c => c === x, more);
          const from = evolvesFrom(k, x);
          if (from) (evolve[from] ??= []).push({ into: x, p: px });
          const basic = basicOf(k, x);
          if (basic && (pokemon(x)?.st === 2 || k.mons[x]?.candyFrom)) (evolve[basic] ??= []).push({ into: x, p: px * candy });
        }
        const outs: Outs = { gust: odds(isGust, base), switch: odds(isSwitch, more), energy, evolve, supporter };
        byDraws.set(key, outs);
        return outs;
      };
    };
    const actualBoard: SimBoard = { me: cloneSide(end.sides[user]), opp: cloneSide(end.sides[opp]), prizesTaken, lostLast: lastCopies.length, itemLock: actualLock };
    // The piles as the engine's lines have them (at the turn's start), so both sides of the comparison read the same.
    actualBoard.me.discard = start.sides[user].discard; actualBoard.opp.discard = start.sides[opp].discard;
    if (knockedOutByAttack(parsed.events.slice(h.idx, endEvent + 1), opp)) actualBoard.opp.lost = true;
    actualBoard.opp.promoted = promotedAfterKo(snaps, opp, startEvent + 1, endEvent + 1);
    endTurn(actualBoard.me); checkup(actualBoard.me); checkup(actualBoard.opp);
    const actualDis = used.map(handDisruption).filter((d): d is Disruption => !!d);
    const actualGust = outsFor(endHand, actualBoard, ctxFor(actualDis, actualClaw, actualTake).opp);
    const userTookNamed = actualTake !== undefined && oppStart.handKnown.includes(actualTake);
    // A Claw of Darkness whose discard the log doesn't name: the user saw the hand, so their line gets the best discard it
    // could have been.
    const rateActual = (outs: NextOuts, hand: string[]) => {
      const board = holding(actualBoard, hand);
      return actualClaw && actualTake === undefined
        ? bestTake(clawTakes(oppStart, actualDis), t => ctxFor(actualDis, true, t), x => evalDeep(board, x, outs)).e
        : evalDeep(board, ctxFor(actualDis, actualClaw, actualTake), outs);
    };
    const actual = rateActual(actualGust, endHand);

    // Shortlist by the one-turn score, then re-rank the shortlist with the look-ahead, trying each disruption card the
    // line could still play on top of it.
    const ctx0 = ctxFor([], false);
    // One line per plan, Bench steps aside (the best-scoring Bench for it), so near-copies don't crowd out a line only
    // the look-ahead tells apart.
    // (What a search Item puts onto the Bench counts as Bench steps do.)
    const benchCard = (t: string) => { const m = t.match(/^(.+?)(?:: search your deck for |; you get )/); return m && benchItem(m[1]) ? m[1] : plainStep(t); };
    const planKey = (c: Candidate) => c.plan.filter(p => !/^Bench /.test(p.text)).map(p => benchCard(p.text)).join('|');
    let best: { c?: Candidate; e: ReturnType<typeof evalDeep> } = { e: actual };
    type Scored = { c: Candidate; at: number; total: number; terms: Terms; look: LookParts; raw: Raw };
    const scored: Scored[] = [];
    // The Pokémon a line benches, and the same line without those steps and the searches they make: two lines with one key
    // differ only in what they bench.
    const benched = (c: Candidate) => [...new Set(c.plan.flatMap(p => /^Bench (.+)$/.exec(p.text)?.[1] ?? []))];
    const heldKey = (c: Candidate) => {
      const found = benched(c).flatMap(b => { const bt = benchTutor(b); return bt ? [`${b}: ${bt.ability}${FOUND}`] : []; });
      // (Nor a search Item that only fills the Bench: a line that benches none of what it found doesn't play it.)
      return planKey({ ...c, plan: c.plan.filter(p => !found.some(f => p.text.startsWith(f)) && !benchItem(benchCard(p.text))) });
    };
    /** The attack a line ends on, or '' without one. */
    const attackStep = (c: Candidate) => { const p = c.plan.findLast(x => / uses /.test(x.text)); return p ? plainStep(p.text) : ''; };
    /** Does the line play the card that benching this Pokémon found? */
    const playsFound = (c: Candidate, name: string) => {
      const by = `${name}: ${benchTutor(name)?.ability}${FOUND}`;
      const at = c.plan.findIndex(p => p.text.startsWith(by));
      return at >= 0 && c.plan.slice(at + 1).some(p => p.text.includes(c.plan[at].text.slice(by.length)));
    };
    const evals = new Map<Candidate, ReturnType<typeof evalDeep>>();
    let bestLine: { c: Candidate; st: Stage; score: (c: Candidate) => Scored[]; lines: Scored[] } | undefined;
    for (const st of stages) {
      const disruptors = [...new Set(st.res)].map(handDisruption).filter((d): d is Disruption => !!d)
        .filter(d => (d.maxOppPrizes === undefined || oppStart.prizesLeft <= d.maxOppPrizes) && (!d.needKoLastTurn || koLastTurn));
      const ctx1 = ctxFor(st.ds, false);
      const keys = new Set<string>();
      const shortlist = linesFrom(st).map(c => ({ c, one: evalBoard(c.board, ctx1).total })).sort((x, y) => y.one - x.one)
        .filter(x => !keys.has(planKey(x.c)) && !!keys.add(planKey(x.c))).slice(0, opts.top ?? LOOK.top);
      const scoreLine = (c: Candidate): Scored[] => {
        const out: Scored[] = [];
        const left = without(st.res, c.uses);
        // A disruption card played on top of the line must still be in hand when the line ends.
        const { shown } = holds(c, null, st);
        const canPlay = (d: Disruption) => left.includes(d.card) && shown.includes(d.card) && (!isSupporter(d.card)
          || (!!st.gen.canSupporter && !c.uses.some(isSupporter) && (!!c.supporterFree || playedSupporters.includes(d.card))));
        for (const d of [null, ...disruptors.filter(canPlay)]) {
          const ds = d ? [...st.ds, d] : st.ds;
          const held = holds(c, d, st);
          const kept = d && !held.unshown.includes(d.card) ? without(held.hand, [d.card]) : held.hand;
          const g = outsFor(kept, c.board, ctxFor(ds, false).opp, held, d?.selfShuffle ? d : undefined);
          // The hand their reply finds is the one the line ends with (lineHand), its draws after the attack was chosen included.
          // A hand shuffle on top leaves what it draws.
          const hand = d?.selfShuffle ? (d.selfDraw === 'prizes' ? c.board.me.prizesLeft : d.selfDraw ?? 0) : kept.length + unnamedAt(st);
          const board = holding({ ...c.board, me: { ...c.board.me, hand } }, d?.selfShuffle ? [] : kept);
          // A hand-discarding attack: the discard that weakens their reply most (each card they were known to hold).
          const { take, cx, e } = bestTake(c.claw ? clawTakes(oppStart, ds, userTookNamed) : [undefined], t => ctxFor(ds, !!c.claw, t), x => evalDeep(board, x, g));
          // The disruption step's gust odds are its own: what a Claw of Darkness takes afterwards isn't the disruption's doing.
          const withD = d ? withDisruption(c, d, oppStart, ctx1.pGust, c.claw ? ctxFor(ds, false).pGust : cx.pGust) : c;
          const played = take ? withTake(withD, take) : withD;
          const line = st.after ? { ...played, plan: [stageStep(st.after, st.at, played), ...(played.plan.length ? played.plan : [{ text: 'Pass' }])] } : played;
          out.push({ c: line, at: st.at, total: e.total, terms: e.terms, look: lookParts(e.detail), raw: e.raw });
          evals.set(line, e);
        }
        return out;
      };
      const top = (xs: Scored[]) => Math.max(...xs.map(x => x.total));
      // The same lines with a Pokémon whose Ability searches when it is benched (Meowth ex) kept in hand: its one search is
      // still there next turn. A line benches it only when that scores more than BENCH_SEARCH_BAR higher. A line
      // can have no such twin (it attaches to it, or a search filled the room it left): unless it plays what it found, it is
      // held to the best line that keeps the Pokémon and ends on the same attack.
      const searchers = new Set(shortlist.flatMap(x => benched(x.c)).filter(benchTutor));
      const keeping = new Map<string, Candidate>();
      const keepingAttack = new Map<string, Candidate>();
      if (searchers.size) {
        for (const x of linesFrom(st, c => searchers.has(c)).map(c => ({ c, one: evalBoard(c.board, ctx1).total })).sort((x, y) => y.one - x.one)) {
          const key = heldKey(x.c), attack = attackStep(x.c);
          if (!keeping.has(key)) keeping.set(key, x.c);
          if (!keepingAttack.has(attack)) keepingAttack.set(attack, x.c);
        }
      }
      const keptScores = new Map<Candidate, Scored[]>();
      const inPool = new Set<string>();
      for (const { c } of shortlist) {
        let from = c;
        let mine = scoreLine(c);
        const mineSearch = benched(c).filter(b => searchers.has(b));
        const keep = !mineSearch.length ? undefined
          : keeping.get(heldKey(c)) ?? (mineSearch.some(b => playsFound(c, b)) ? undefined : keepingAttack.get(attackStep(c)));
        if (keep) {
          const kept = keptScores.get(keep) ?? scoreLine(keep);
          keptScores.set(keep, kept);
          if (top(mine) - top(kept) <= BENCH_SEARCH_BAR) { mine = kept; from = keep; }
        }
        // (Two lines can come down to the same one once neither benches it.)
        const text = from.plan.map(p => p.text).join('|');
        if (inPool.has(text)) continue;
        inPool.add(text);
        scored.push(...mine);
        for (const x of mine) if (x.total > best.e.total) { best = { c: x.c, e: evals.get(x.c)! }; bestLine = { c: from, st, score: scoreLine, lines: mine }; }
      }
    }
    // The best line again with each Pokémon it benches, or all of them, kept in hand: a Benched Pokémon can be a target. Then
    // with one less, or none, of those a search would put onto the Bench (Buddy-Buddy Poffin), which stay in the deck. That comes
    // second, from the line the first pass left, to leave a spot open rather than trade the Pokémon for one in hand: which
    // of the two is better to set up depends on a plan the engine can't see.
    if (bestLine) {
      const { st, score } = bestLine;
      let { c: line, lines } = bestLine;
      const all = benched(line); const key = heldKey(line);
      const found = new Set([...st.searches.flatMap(f => f.benched ?? []), ...line.plan.flatMap(p => { const m = p.text.match(/^(.+?): search your deck for (.+)$/); return m && benchItem(m[1]) ? m[2].split(', ') : []; })]);
      const copies = (n: string) => line.plan.filter(p => p.text === `Bench ${n}`).length;
      let held: (c: string) => boolean = () => false;
      const tryHold = (hold: (c: string) => boolean, one?: string) => {
        // (A Pokémon the line already keeps in hand stays there.)
        const cx = ctxFor(st.ds, false);
        const c = linesFrom(st, x => hold(x) || (!!benchTutor(x) && !all.includes(x)), one).filter(x => heldKey(x) === key)
          .map(c => ({ c, one: evalBoard(c.board, cx).total })).sort((x, y) => y.one - x.one)[0]?.c;
        if (!c) return;
        const kept = score(c);
        if (Math.max(...kept.map(x => x.total)) <= best.e.total) return;
        // It takes the benching line's place, so the alternatives don't show both.
        scored.splice(0, scored.length, ...scored.filter(x => !lines.includes(x)), ...kept);
        lines = kept; line = c; held = hold;
        for (const x of kept) if (x.total > best.e.total) best = { c: x.c, e: evals.get(x.c)! };
      };
      for (const n of all) if (!found.has(n)) tryHold(c => c === n);
      if (all.length > 1) tryHold(() => true);
      for (const n of benched(line).filter(n => found.has(n))) {
        const before = held;
        if (copies(n) > 1) tryHold(before, n);
        tryHold(c => before(c) || c === n);
      }
    }
    const gap = Math.max(0, best.e.total - actual.total);
    let label: Label = labelFor(gap);
    const rank = (l: Label) => ['Best', 'Good', 'Inaccuracy', 'Mistake'].indexOf(l);
    const wins = !!best.c && lineWins(best.c.board);
    const lone = best.c ? onlyAttacker(k, cloneSide(start.sides[opp]), stadium, ctx0.opp) : undefined;
    const removesLone = !!lone && !!best.c && !mons(best.c.board.opp).some(m => m.uid === lone.uid);
    if (best.c && best.c.koP >= 0.9 && prizesTaken === 0) {
      const floor = missedKoFloor({ koP: best.c.koP, prizesTaken, wins, onlyAttacker: removesLone, gap });
      if (floor && rank(label) < rank(floor)) label = floor;
      notes.unshift(wins ? 'You had a KO that would have won the game.'
        : removesLone ? `You had a KO available on ${lone!.name}, their only Pokémon ready to attack next turn.`
        : 'You had a KO available.');
    }
    const blind = notes.some(n => /simulate|database/.test(n));
    if (blind && label === 'Mistake' && !wins) label = 'Inaccuracy';
    if (blind && label === 'Best') label = 'Unrated';
    const tgt = best.c?.hl.target;
    if (tgt && hpEstimate(k, tgt).known === 'guess') notes.push(`${tgt}'s HP is a guess (~${hpEstimate(k, tgt).hp}); it isn't in the card database.`);
    const engineBetter = !!best.c && gap > 15;
    if (engineBetter) {
      for (const c of new Set(best.c!.uses)) {
        if (inferred.includes(c) && !used.includes(c)) notes.push(`${c} was in your hand this turn (it was revealed later in the game).`);
      }
    }
    // A hand-disruption Item shuffled away by the user's own "shuffle your hand into your deck" Supporter (Lillie's
    // Determination) could have been played first: Items don't use up the Supporter.
    const shuffledAway = new Set<string>();
    for (const e of evs.slice(startEvent + 1, endEvent + 1)) {
      if (e.kind !== 'playTrainer' || e.player !== user || !e.card || !/shuffle your hand into your deck/i.test(trainer(e.card)?.t ?? '')) continue;
      const held = [...snaps[e.idx].sides[user].handKnown, ...(hidden[e.idx] ?? [])];
      for (const c of new Set(held)) {
        const d = handDisruption(c);
        if (!d || trainer(c)?.k !== 'Item') continue;
        if ((d.maxOppPrizes !== undefined && oppStart.prizesLeft > d.maxOppPrizes) || (d.needKoLastTurn && !koLastTurn)) continue;
        notes.push(`${e.card} shuffled ${c} back into your deck. Playing ${c} first would have cost nothing.`);
        shuffledAway.add(c);
      }
      break;
    }
    for (const c of unusedDisruption(res, used, start.sides[opp].prizesLeft)) {
      if (shuffledAway.has(c)) continue;
      notes.push(`You had ${c} available. The engine doesn't score hand disruption, so weigh it yourself.`);
    }
    // The user's hand-discarding attack (Claw of Darkness): a card they were known to hold whose loss would have weakened
    // their reply more than the one the user took.
    if (actualClaw && actualTake !== undefined) {
      const named = clawTakes(oppStart, actualDis, userTookNamed).filter((t): t is string => !!t && t !== actualTake);
      const pick = named.length ? bestTake(named, t => ctxFor(actualDis, true, t), x => evalDeep(holding(actualBoard, endHand), x, actualGust)) : undefined;
      const better = pick && pick.e.total - actual.total > LABEL_GAPS.best ? { take: pick.take! } : undefined;
      if (better) {
        notes.push(`${clawName ?? 'Your attack'} could have discarded their ${better.take} (the log showed it going to their hand)${actualTake ? ` instead of ${actualTake}` : ''}: it would have weakened their next turn more.`);
      }
    }
    // Comeback cards a Knock Out turns on for the opponent (notes only, judged on the cards they had shown before this
    // turn). Only where the user's line and the engine's differ: a card both lines turn on doesn't tell them apart.
    if (best.c) {
      const bestAt = scored.find(x => x.c === best.c)!.at;
      const handEnd = meEnd.handKnown.length + meEnd.handUnknown;
      const meBefore = start.sides[user].prizesLeft;
      const mine: PrizeState = { meBefore, meAfter: meEnd.prizesLeft, oppLeft: end.sides[opp].prizesLeft, myHand: handEnd };
      // The engine's line ends with about as many cards in hand as the user's, give or take the cards each plays.
      const theirs: PrizeState = {
        meBefore, meAfter: prizesAfter(best.c.koP, meBefore, best.c.board.me.prizesLeft), oppLeft: Math.round(best.c.board.opp.prizesLeft),
        myHand: Math.max(0, handEnd + usedAt.filter(i => i >= bestAt).length - best.c.uses.length),
      };
      const a = comebacksTurnedOn(mine, oppStart.seen); const b = comebacksTurnedOn(theirs, oppStart.seen);
      for (const c of a) if (!b.includes(c)) notes.push(comebackNote('Your', c, mine));
      for (const c of b) if (!a.includes(c)) notes.push(comebackNote("The engine's", c, theirs));
    }
    for (const n of lastCopyNotes) if (!notes.includes(n)) notes.push(n);
    // The order check (plan Part 1): the same cards in another order, scored over sampled draws.
    let order: OrderCheck | undefined;
    let orderSkipped: string | undefined;
    if (opts.order) {
      const r = checkTurnOrder();
      // The note shows from the review card (OrderNote), once ORDER.ship is on: it isn't one of the review's notes.
      if (typeof r === 'string') orderSkipped = r; else order = r;
    }
    function checkTurnOrder(): OrderCheck | string | undefined {
      const script = turnScript(evs, startEvent + 1, endEvent, user);
      const draws = script.filter(s => s.how === 'draw' && s.drew > 0);
      if (!draws.length) return undefined;
      const lastCommit = Math.max(-1, ...script.filter(s => s.kind === 'commit').map(s => s.idx));
      // The commitments on either side of a draw that could have gone on the other side: a run of movable ones right
      // before it (case "commit": the player committed first), else right after it, made with cards held before it.
      const pick = (): { R: TurnStep; C: TurnStep[]; playedFirst: 'commit' | 'reveal' } | undefined => {
        for (const R of draws) {
          const i = script.indexOf(R);
          const C: TurnStep[] = [];
          for (let j = i - 1; j >= 0 && script[j].kind === 'commit' && MOVABLE.has(script[j].what); j--) {
            // What the draw needs stays first: the Pokemon whose Ability draws, benched or evolved just before.
            if (R.what === 'ability' && script[j].card === R.card) break;
            C.unshift(script[j]);
          }
          // A cost that would take one of those cards (Research's discard, Judge's shuffle) leaves no same-cards order
          // but this one: committing first is the only way to play them (plan, Decisions 6).
          const lostToCost = (c: TurnStep) => c.what !== 'retreat' && !!c.card && (R.cost === 'hand' || R.lost.includes(c.card));
          if (C.length && !C.some(lostToCost)) return { R, C, playedFirst: 'commit' };
        }
        for (const R of draws) {
          if (R.idx > lastCommit) continue; // nothing to move after it
          const i = script.indexOf(R);
          const held = [...inHand(R.idx)];
          const C: TurnStep[] = [];
          for (let j = i + 1; j < script.length && script[j].kind === 'commit' && MOVABLE.has(script[j].what); j++) {
            const c = script[j].card;
            if (script[j].what !== 'retreat' && (!c || !held.includes(c))) break;
            if (c && script[j].what !== 'retreat') held.splice(held.indexOf(c), 1);
            C.push(script[j]);
          }
          if (C.length) return { R, C, playedFirst: 'reveal' };
        }
        return undefined;
      };
      const p = pick();
      if (!p) return undefined;
      const { R, C, playedFirst } = p;
      // The cards the player couldn't see when they drew: their deck list, or a guessed one, less what they could see.
      const seenNow: Record<string, number> = { ...snaps[R.idx].sides[user].seen };
      for (const [c, n] of Object.entries(countOf(inHand(R.idx)))) seenNow[c] = Math.max(seenNow[c] ?? 0, n);
      const listed = deck.length ? deck : Object.entries(guessOwnList(seenNow, opts.order!.meta) ?? {}).map(([name, count]): DeckEntry => ({ name, count, kind: pokemon(name) ? 'pokemon' : trainer(name) ? 'trainer' : 'energy' }));
      if (!listed.length) return 'no deck list';
      const prizedR = knownPrizes(snaps, user, searches, R.idx, newSets);
      const later = script.filter(s => s.idx > R.idx);
      const laterDraws = later.filter(s => s.how === 'draw' && s.drew > 0 && s.idx < lastCommit);
      const laterGot = later.flatMap(s => s.got);
      // The board both orders start from is the one just before the commitments. Where the player drew first, that is
      // after the draw, so what the draw itself did to the board (Run Away Draw takes Dudunsparce off it) holds in both.
      const revealFirst = snaps[C[0].idx];
      // Each hand is the one held when the draw happens, less the draw's own card and its cost.
      const handAt = (cards: string[]) => {
        const h = R.what === 'trainer' && R.card ? without(cards, [R.card]) : [...cards];
        return R.cost === 'hand' ? [] : R.cost === 'some' ? without(h, R.lost.filter(c => h.includes(c))) : h;
      };
      // (The draw itself is an Ability used in both orders.)
      const spentR = spentBy(Math.max(R.idx, C[C.length - 1].idx) + 1);
      const cCards = C.filter(c => c.what !== 'retreat' && c.card).map(c => c.card!);
      const heldBefore = inHand(playedFirst === 'commit' ? C[0].idx : R.idx);
      const hCommit = handAt(without(heldBefore, cCards));
      const hReveal = handAt(heldBefore);
      const retreatedBefore = (i: number) => script.some(s => s.what === 'retreat' && s.idx < i);
      const retreatC = C.some(c => c.what === 'retreat');
      const retreat0 = retreatedBefore(C[0].idx);
      // Same cards only (plan, Decisions 5): the commitments are played in both orders, and either order may place them
      // anywhere (the same Energy onto another Pokemon). A line keeps them when its plan plays each of them: read from its
      // steps, since its end board may have lost them again (Tuck Tail takes the Pokemon and its Energy back to the hand).
      const esc = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const stepFor = (what: string, card: string) => what === 'bench' ? new RegExp(`^Bench ${esc(card)}$`)
        : what === 'evolve' ? new RegExp(`into ${esc(card)}(?:$|[ ,;)])`) : new RegExp(`^Attach ${esc(card)} to `);
      const wantOf = (cs: TurnStep[]) => [...new Set(cs.map(x => `${x.what}|${x.card}`))].map(k => {
        const [what, card] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
        return { re: stepFor(what, card), n: cs.filter(y => `${y.what}|${y.card}` === k).length };
      });
      // After the draw, only the commitments still in hand must be played: a cost that took one can't be undone.
      const left = [...hReveal];
      const after = wantOf(C.filter(x => x.what !== 'retreat' && x.card && left.includes(x.card) && !!left.splice(left.indexOf(x.card), 1)));
      const keepsAll = wantOf(C.filter(x => x.what !== 'retreat' && x.card));
      const keeps = (c: Candidate, want: typeof after) => want.every(x => c.plan.filter(p => x.re.test(plainStep(p.text))).length >= x.n);
      const supporterBefore = (snap: Snapshot) => snap.sides[user].supporterPlayed || (R.what === 'trainer' && isSupporter(R.card ?? ''));
      const withBoard = (me: SimSide): Snapshot => ({ ...revealFirst, sides: { ...revealFirst.sides, [user]: {
        ...revealFirst.sides[user], active: me.active, bench: me.bench,
        energyAttached: revealFirst.sides[user].energyAttached || C.some(c => c.what === 'attach') } } });
      // Committing first means placing the commitments blind, before the draw: every way generate can play just those
      // cards (the player's own placement among them), with no attack yet. The best placement on average is that order's
      // value; the reveal-first order picks its placement per hand. Their difference is the value of waiting.
      const placementCands = generate({ ...gen, start: revealFirst, res: cCards, canAttack: false, canSupporter: false, supporterGust: false, supporterFree: false, midTurn: true, played: [],
        attachDone: revealFirst.sides[user].energyAttached, retreatDone: retreat0, ...spentR })
        .filter(c => keeps(c, keepsAll) && (retreatC || c.board.me.active?.uid === revealFirst.sides[user].active?.uid));
      // The board once the last commitment is done, with the Pokemon a retreat brought up already in the Active Spot
      // (the log names it on the next line).
      let doneAt = playedFirst === 'commit' ? R.idx : C[C.length - 1].idx + 1;
      while (doneAt < evs.length && (evs[doneAt].sub || evs[doneAt].kind === 'nowActive')) doneAt++;
      const realAfter = snaps[doneAt].sides[user];
      const placements: Snapshot[] = [withBoard({ ...cloneSide(realAfter) }),
        ...placementCands.map(c => ({ c, one: evalBoard(c.board, ctx0).total })).sort((x, y) => y.one - x.one).slice(0, 2).map(x => withBoard(x.c.board.me))];
      /** The best finish of the turn from a board, with a hand: the engine's shortlist, scored with the look-ahead. */
      const finished = new Map<string, number>();
      const finish = (tag: string, snap: Snapshot, hand: string[], want: typeof after | null, retreated: boolean): number => {
        // Hands that differ only in cards no line can use score alike (see useful).
        const key = `${tag}|${hand.filter(useful).sort().join(',')}`;
        const hit = finished.get(key);
        if (hit !== undefined) return hit;
        const sup = supporterBefore(snap);
        const cs = generate({ ...gen, start: snap, res: hand, canSupporter: !first && !sup, supporterGust: !sup, supporterFree: !sup, played: [],
          attachDone: snap.sides[user].energyAttached, retreatDone: retreated, ...spentR }).filter(c => !want || keeps(c, want));
        let best = -Infinity;
        // The review's own shortlist (one line per plan, Bench steps aside, LOOK.top of them), so a finish finds what a
        // review would: a shorter list cut lines the look-ahead prefers (an attack after a retreat).
        const seenKeys = new Set<string>();
        const short = cs.map(c => { const kept = keptBy(hand, c); const board = holding(c.board, kept); return { c, kept, board, one: evalBoard(board, ctx0).total }; }).sort((x, y) => y.one - x.one)
          .filter(x => !seenKeys.has(planKey(x.c)) && !!seenKeys.add(planKey(x.c))).slice(0, LOOK.top);
        for (const { kept, board } of short) best = Math.max(best, evalDeep(board, ctx0, outsFor(kept, board, ctx0.opp)).total);
        finished.set(key, best);
        return best;
      };
      const poolR = deckPool(listed, {}, snaps[R.idx].sides[user], snaps[R.idx].stadium, hidden[R.idx] ?? [], [], prizedR);
      // A card the engine can play: Pokemon, Energy, and the Trainers generate knows. Hands that differ only in other
      // cards (draw Supporters, Nest Ball) score alike, so they are merged.
      const useful = (c: string) => !trainer(c) || isGust(c) || isSwitch(c) || !!moveEnergy(c) || !!healItem(c) || !!turnBoost(c)
        || trainer(c)?.k === 'Pokémon Tool' || c === 'Rare Candy' || !!energyAccel(trainer(c)?.t) || energySearchSupporter(c) || isRetreatTool(c);
      const seed = seedOf(`${parsed.events.length}|${h.idx}|${R.idx}`);
      let topPlacements: number[] = [];
      /** One depth: sample the first draw and the next `depth - 1` draws after it; later finds as they really were. */
      const level = (depth: number): OrderLevel => {
        const deeper = laterDraws.slice(0, depth - 1);
        const realLater = without(laterGot, deeper.flatMap(s => s.got));
        // The sampled draws, shared by both orders so each hand is compared like for like. The cards a whole-hand cost
        // shuffles back aren't added to the pool (a few cards in a deck of dozens).
        const samples: { cards: string[]; w: number }[] = [];
        const r = rng(seed);
        const walk = (pool: Record<string, number>, got: string[], d: number, w: number) => {
          const n = d === 0 ? R.drew : deeper[d - 1].drew;
          const k = ORDER.samples[Math.min(d, ORDER.samples.length - 1)];
          for (const hs of sampleHands(pool, n, k, r, useful)) {
            if (d < deeper.length) walk(poolWithout(pool, hs.cards), [...got, ...hs.cards], d + 1, w * hs.w);
            else samples.push({ cards: [...got, ...hs.cards], w: w * hs.w });
          }
        };
        walk(poolR, [], 0, 1);
        const revealScores = samples.map(x => finish('reveal', revealFirst, [...hReveal, ...x.cards, ...realLater], after, retreat0));
        // Each placement's scores over the same hands; the best on average is committing first.
        let commitScores: number[] = [];
        let commitMean = -Infinity;
        // Drawing first can always pick, per hand, any placement committing first could have made (when the draw's
        // cost leaves those cards in hand), so its score per hand is at least the best placement's. This keeps the two
        // searches honest with each other: the review's shortlist can miss a line that a placement forces.
        const canPlace = after.reduce((n, x) => n + x.n, 0) === keepsAll.reduce((n, x) => n + x.n, 0);
        const bestPlaced: number[] = samples.map(() => -Infinity);
        const means: { i: number; m: number }[] = [];
        // Deeper levels only re-score the two placements that did best at depth 1: deeper draws refine the value, they
        // rarely change which blind placement is best, and each placement costs a full set of finishes.
        const tried = depth === 1 ? placements.map((_, i) => i) : topPlacements;
        for (const i of tried) {
          const sc = samples.map(x => finish(`commit${i}`, placements[i], [...hCommit, ...x.cards, ...realLater], null, retreat0 || retreatC));
          const m = sc.reduce((t, v, j) => t + (Number.isFinite(v) ? v : 0) * samples[j].w, 0);
          means.push({ i, m: sc.every(Number.isFinite) ? m : -Infinity });
          if (canPlace) sc.forEach((v, j) => { bestPlaced[j] = Math.max(bestPlaced[j], v); });
          if (sc.every(Number.isFinite) && m > commitMean) { commitMean = m; commitScores = sc; }
        }
        if (depth === 1) topPlacements = means.sort((a, b) => b.m - a.m).slice(0, 2).map(x => x.i);
        let played = 0, other = 0, wins = 0;
        samples.forEach((x, i) => {
          // A hand where the same cards can't all be played after the draw counts as no better than committing first.
          const c = commitScores[i] ?? revealScores[i];
          const rv = Math.max(Number.isFinite(revealScores[i]) ? revealScores[i] : c, bestPlaced[i]);
          const pl = playedFirst === 'commit' ? c : rv, ot = playedFirst === 'commit' ? rv : c;
          played += pl * x.w; other += ot * x.w;
          if (ot - pl > ORDER.settle) wins += x.w;
        });
        return { depth, played: Math.round(played), other: Math.round(other), hands: samples.length, otherWins: +wins.toFixed(3) };
      };
      const levels: OrderLevel[] = [level(1)];
      while (levels.length <= laterDraws.length) {
        const next = level(levels.length + 1);
        levels.push(next);
        if (settled(levels[levels.length - 2], next, playedFirst)) break;
      }
      const last = levels[levels.length - 1];
      const value = valueOfWaiting(last, playedFirst);
      const base = { reveal: R.card ?? R.what, revealIdx: R.idx, commits: C.map(c => ({ what: c.what, card: c.card, idx: c.idx })), playedFirst, value: Math.round(value), pool: deck.length ? 'list' as const : 'guessed' as const, levels };
      const text = orderText(base);
      const mag = Math.abs(value);
      return {
        ...base, depth: last.depth,
        show: !text ? 'none' : mag > ORDER.note ? 'note' : mag > ORDER.settle ? 'detail' : 'none',
        ...(text ? { text } : {}),
        followed: playedFirst === 'reveal' ? value > ORDER.settle : value < -ORDER.settle,
      };
    }
    /** A card a line can play: hands that differ only in other cards score alike, so sampled hands are merged on these. */
    const playable = (c: string) => !trainer(c) || isGust(c) || isSwitch(c) || !!moveEnergy(c) || !!healItem(c) || !!turnBoost(c)
      || trainer(c)?.k === 'Pokémon Tool' || c === 'Rare Candy' || !!energyAccel(trainer(c)?.t) || energySearchSupporter(c) || isRetreatTool(c);
    interface Finish { score: number; plan: PlanStep[]; prizes: number; by?: Candidate }
    interface FinishFrom {
      snap: Snapshot; cx: EvalCtx; retreated: boolean; supporter: boolean; spent: Partial<GenArgs>;
      /** Hand cards the log never named, for an attack that counts the hand. */
      unnamed?: number;
      /** Prize cards taken, and last copies lost, earlier in the turn. */
      taken?: number; lost?: number;
    }
    /**
     * The best finish of the turn from a board with a hand: the review's shortlist, scored with the look-ahead. It knows
     * only what the player could at that moment: `deckLeft` is the deck this hand leaves, never the real end of the turn's.
     */
    const bestFinish = (f: FinishFrom, hand: string[], deckLeft: Record<string, number>): Finish => {
      const free = finishWith(f, hand, deckLeft);
      if (!free.by || !benched(free.by).some(benchTutor)) return free;
      // The review's own rule for a Pokémon that searches when it is benched.
      const kept = finishWith(f, hand, deckLeft, c => !!benchTutor(c));
      return free.score - kept.score <= BENCH_SEARCH_BAR ? kept : free;
    };
    const finishWith = (f: FinishFrom, hand: string[], deckLeft: Record<string, number>, hold?: (card: string) => boolean, only?: (c: Candidate) => boolean): Finish => {
      const all = generate({ ...gen, hold, start: f.snap, res: hand, canSupporter: f.supporter, supporterGust: f.supporter, supporterFree: f.supporter, played: [],
        attachDone: f.snap.sides[user].energyAttached, retreatDone: f.retreated, ...f.spent, handAfter: cs => hand.length + (f.unnamed ?? 0) - cs.length });
      const cs = only ? all.filter(only) : all;
      const seenKeys = new Set<string>();
      const taken = f.taken ?? 0;
      const short = cs.map(c => (taken || f.lost ? { ...c, board: { ...c.board, prizesTaken: c.board.prizesTaken + taken, lostLast: f.lost, ...(taken ? { koOdds: 1 } : {}) } } : c))
        .map(c => { const kept = keptBy(hand, c); const board = holding(c.board, kept); return { c, kept, board, one: evalBoard(board, f.cx).total }; }).sort((x, y) => y.one - x.one)
        .filter(x => !seenKeys.has(planKey(x.c)) && !!seenKeys.add(planKey(x.c))).slice(0, LOOK.top);
      let best: Finish = { score: -Infinity, plan: [], prizes: 0 };
      for (const { c, kept, board } of short) {
        const s = evalDeep(board, f.cx, outsFor(kept, board, f.cx.opp, undefined, undefined, deckLeft)).total;
        if (s > best.score) best = { score: s, plan: c.plan.length ? c.plan : [{ text: 'Pass' }], prizes: c.board.prizesTaken, by: c };
      }
      return best;
    };
    /** The player's 60 as they stood at event `at`: the saved list, or one guessed from the cards seen by then. */
    const listAt = (at: number, meta: MetaModel | undefined): DeckEntry[] => {
      if (deck.length) return deck;
      const seenNow: Record<string, number> = { ...snaps[at].sides[user].seen };
      for (const [c, n] of Object.entries(countOf(inHand(at)))) seenNow[c] = Math.max(seenNow[c] ?? 0, n);
      return Object.entries(guessOwnList(seenNow, meta) ?? {}).map(([name, count]): DeckEntry => ({ name, count, kind: pokemon(name) ? 'pokemon' : trainer(name) ? 'trainer' : 'energy' }));
    };
    const unseenAt = (listed: DeckEntry[], at: number) => deckPool(listed, {}, snaps[at].sides[user], snaps[at].stadium, hidden[at] ?? [], [], knownPrizes(snaps, user, searches, at, newSets));
    /** Did the user put cards of their choice on top of the deck earlier this turn (Ciphermaniac's Codebreaking)? A draw after
     *  it is no chance. */
    const stacked = (at: number) => plays.some(e => e.idx < at && /on top of (?:it|your deck)/i.test((e.kind === 'playTrainer' ? trainer(e.card ?? '')?.t
      : e.kind === 'ability' ? pokemon(e.card ?? '')?.ab?.find(a => a.n === e.attack)?.t : undefined) ?? ''));
    /** The turn's draws other than a Supporter's (Trade, Run Errand, an Item that draws), up to the attack. */
    const otherDraws = turnScript(evs, startEvent + 1, endEvent, user)
      .filter(d => d.how === 'draw' && d.drew > 0 && d.idx < attackAt && !(d.what === 'trainer' && isSupporter(d.card ?? '')) && !stacked(d.idx));
    /**
     * The draws of Abilities and Items (docs/realistic-draws-plan.md, step 3), each judged before its cards were known: the
     * choice the player made is worth the average, over sampled hands, of the best finish after it, and is compared with the
     * other choices over the same hands. What the player did after the turn's last draw is judged on the real hand (tailGap).
     */
    interface StageCheck { draws: StageDraw[]; gap: number; choiceGap: number; tailGap: number; tail?: typeof scored[number]; plan?: PlanStep[]; from?: number; byLine?: Candidate; /** byLine is a play without the draw, that takes more Prize cards than the draw does on average. */ sure?: boolean; pool: 'list' | 'guessed'; unseen: Record<string, number> }
    const countedDown = (pool: Record<string, number>) => Object.fromEntries(Object.entries(pool).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
    const onBoardNames = (sd: SimSide) => mons(sd).flatMap(m => [...m.line, ...m.energy, ...m.tools]);
    /** A hand's cards, the one worth least to a board first (a draw's price). */
    const worthOn = (side: Side) => {
      const board = onBoardNames(cloneSide(side));
      return (hand: string[]) => leastWorth(hand, playable, isGust, c => { const b = evolvesFrom(k, c); return !!b && board.includes(b); });
    };
    /** The draws the board's other Abilities still have this turn, one after the other, from the top of `stream` (it is used up). */
    const drawOn = (from: FinishFrom, held: string[], stream: string[], worth: (hand: string[]) => string[]): { hand: string[]; drew: string[]; spent: Map<number, Set<string>> } => {
      let hand = [...held]; const drew: string[] = [];
      const side = cloneSide(from.snap.sides[user]);
      const spent = new Map(from.spent.spent ?? []);
      for (const m of mons(side)) {
        const a = abilitiesOn(m.name, from.snap.stadium) ? drawAbility(m.name) : null;
        if (!a || a.energy || a.ownEnergy || a.leaves || (a.active && side.active?.uid !== m.uid) || (a.needKo && !koLastTurn) || (a.needs && !mons(side).some(x => x.name === a.needs))) continue;
        if (!abilityLeft(spent, m, a.name) || hand.length < a.cards) continue;
        // Its price is the card worth least to the hand at that point, picked before its own draw.
        for (let j = 0; j < a.cards; j++) hand = without(hand, [worth(hand)[0]]);
        const got = stream.splice(0, a.until !== undefined ? Math.max(0, a.until - hand.length - (from.unnamed ?? 0)) : a.draws + (side.active?.uid === m.uid ? a.activeMore : 0));
        drew.push(...got); hand.push(...got);
        spent.set(m.uid, new Set([...(spent.get(m.uid) ?? []), a.name])); spent.set(-1, new Set([...(spent.get(-1) ?? []), a.name]));
      }
      return { hand, drew, spent };
    };
    /**
     * What the player really went on to do after the draw at `D` is one more finish from there: the engine can miss a line they
     * found (an attack it can't fully read). It counts only on hands that hold the cards it took, and is scored with that hand's
     * own leftovers, never the ones the player really drew: so where the engine finds the line too, what came changes nothing.
     * Their searches still find the same. Only for their own choice, so it can only raise it. `post`: the first event after the
     * draw; `pool`: the unseen cards at it. Gives the score for a hand (`held` before the draw), or -Infinity.
     */
    const ownLine = (D: number, post: number, pool: Record<string, number>) => {
      const usedAfter = without(used.filter((_, i) => usedAt[i] >= post), neverHeld);
      const searchedAfter = finds.filter(f => f.idx > D && !f.random).flatMap(f => f.gains);
      const handGone = plays.some(e => e.idx > D && e.kind === 'playTrainer' && !!e.card && drawCost(e.card) !== 'none');
      const cache = new Map<string, number>();
      return (held: string[], hand: string[], drew: string[]): number => {
        if (without(usedAfter.filter(playable), [...held, ...searchedAfter, ...drew]).length) return -Infinity;
        const key = `${hand.length}|${hand.filter(playable).sort().join(',')}`;
        let own = cache.get(key);
        if (own === undefined) {
          const left = [...(handGone ? [] : without([...hand, ...searchedAfter], usedAfter)), ...tookBack];
          cache.set(key, own = rateActual(outsFor(left, actualBoard, ctxFor(actualDis, actualClaw, actualTake).opp, undefined, undefined, poolWithout(pool, drew)), left).total);
        }
        return own;
      };
    };
    function checkStageDraws(): StageCheck | string | undefined {
      if (!otherDraws.length) return undefined;
      const supAt = plays.find(e => e.kind === 'playTrainer' && !!e.card && isSupporter(e.card) && (supporterDraws(e.card, 0, 6) !== null) && e.idx < attackAt)?.idx ?? -1;
      const out: StageDraw[] = [];
      let choice: { gap: number; plan?: PlanStep[]; from?: number; by?: Candidate } = { gap: 0 };
      let unseen: Record<string, number> | undefined;
      for (const R of otherDraws) {
        const D = R.idx;
        const listed = listAt(D, opts.draw!.meta);
        if (!listed.length) return 'no deck list';
        // The stage the choice was made in: since the last card the player saw at random.
        const S = [...stages].reverse().find(s => s.at <= D) ?? stages[0];
        const post = settledAt(D + 1);
        const pre = snaps[D].sides[user]; const now = snaps[post].sides[user];
        // (A draw that shuffles the hand into the deck first, Unfair Stamp, can draw those cards again.)
        const handBack = R.cost === 'hand' && /shuffles? (?:your|their) hand into/i.test(trainer(R.card ?? '')?.t ?? '') ? without(inHand(D), [R.card!]) : [];
        const poolD = unseenAt(listed, D); for (const c of handBack) poolD[c] = (poolD[c] ?? 0) + 1;
        const poolS = unseenAt(listed, S.at);
        unseen ??= poolD;
        const handD = inHand(D);
        const handMine = without(inHand(post), R.got); // what the draw's cost left
        const ds = plays.filter(e => e.idx < D && e.kind === 'playTrainer' && e.card).map(e => handDisruption(e.card!)).filter((d): d is Disruption => !!d);
        const retreatedBy = (at: number) => plays.some(e => e.kind === 'retreat' && e.idx < at);
        const unnamedIn = (at: number) => Math.max(0, snaps[at].sides[user].handUnknown - (hidden[at]?.length ?? 0));
        const ability = R.what === 'ability' && R.card ? drawAbility(R.card) : null;
        const abName = evs[D].attack ?? '';
        // Which Pokémon drew, and what drawing did to the board: Energy it attached or discarded, a Pokémon put back.
        const preMons = mons(cloneSide(pre)); const postMons = mons(cloneSide(now));
        const wentBack = preMons.find(m => !postMons.some(x => x.uid === m.uid));
        const drawer = ability?.leaves ? wentBack : preMons.find(m => m.name === R.card && m.abilityUsed !== h.seq && postMons.some(x => x.uid === m.uid && x.abilityUsed === h.seq)) ?? preMons.find(m => m.name === R.card);
        /** The same draw made from another board of this turn; undefined where it couldn't be. */
        const afterDraw = (side: Side, spent: Partial<GenArgs>): { side: Side; spent: Partial<GenArgs> } | undefined => {
          if (!ability || ability.energy || ability.ownEnergy || !drawer) return undefined;
          const sd = deepCopy(side);
          const who = [sd.active, ...sd.bench].find(m => m?.uid === drawer.uid);
          if (!who || who.name !== R.card || (ability.active && sd.active?.uid !== drawer.uid) || (ability.leaves && sd.active?.uid === drawer.uid)) return undefined;
          if (!abilityLeft(spent.spent, mons(cloneSide(side)).find(m => m.uid === who.uid)!, abName)) return undefined;
          if (ability.leaves) sd.bench = sd.bench.filter(m => m.uid !== who.uid);
          const sp = new Map(spent.spent ?? []);
          sp.set(-1, new Set([...(sp.get(-1) ?? []), abName])); sp.set(who.uid, new Set([...(sp.get(who.uid) ?? []), abName]));
          return { side: sd, spent: { ...spent, spent: sp } };
        };
        interface Choice { key: string; pays?: string; from: FinishFrom; hand: string[]; what: string; before: string[]; n: number;
          /** Made at the draw itself, after any search the turn made before it. */
          late?: boolean }
        const count = (hand: number) => (ability?.until !== undefined ? Math.max(0, ability.until - hand) : R.drew);
        const spentPost = spentBy(post);
        const basis = { taken: start.sides[user].prizesLeft - pre.prizesLeft, lost: lostBefore(D) };
        const from = (snap: Snapshot, at: number, spent: Partial<GenArgs>): FinishFrom => ({ snap, cx: ctxFor(ds, false), retreated: retreatedBy(at), supporter: !first && !snap.sides[user].supporterPlayed, spent, unnamed: unnamedIn(at), ...basis });
        const mine: Choice = { key: 'mine', from: from(snaps[post], D, spentPost), hand: handMine, what: abName || R.card || 'the draw', before: [], n: R.drew, late: true };
        const choices: Choice[] = [];
        // Costs: another card for the price (Trade's discard), the two worth least to the hand.
        const paid = ability?.cards === 1 ? R.lost[0] : undefined;
        const worth = worthOn(pre);
        if (paid) {
          for (const y of worth(handD).filter(c => c !== paid).slice(0, DRAW.costs)) {
            const side = { ...now, discard: [...without(now.discard, [paid]), y] };
            choices.push({ ...mine, key: `cost|${y}`, pays: y, from: { ...mine.from, snap: { ...snaps[post], sides: { ...snaps[post].sides, [user]: side } } }, hand: [...without(handMine, [y]), ...(handMine.includes(y) ? [paid] : [])], what: `${abName}, discarding ${y} instead of ${paid}` });
          }
        }
        // Since the last random card, what else could have come before this draw.
        const between = plays.filter(e => e.idx >= S.at && e.idx < D);
        // Cards placed blind (attach, evolve, bench, retreat) are judged from the last play that wasn't one, such as a search:
        // the board and hand there are the player's own.
        const placedLast = [...between].reverse().findIndex(e => !MOVABLE.has(tagStep(e)?.what ?? ''));
        const blindPlays = placedLast < 0 ? between : between.slice(between.length - placedLast);
        const spentS = S.after ? spentBy(S.at) : {};
        interface Spot { at: number; hand: string[]; spent: Partial<GenArgs>; late: boolean }
        const stageStart: Spot = { at: S.at, hand: S.hand, spent: spentS, late: false };
        const placeAt = blindPlays.length === between.length ? S.at : settledAt(between[between.length - blindPlays.length - 1].idx + 1);
        const placing: Spot = placeAt === S.at ? stageStart : { at: placeAt, hand: inHand(placeAt), spent: spentBy(placeAt), late: true };
        const payFrom = (hand: string[]) => (ability?.cards ? without(hand, [paid && hand.includes(paid) ? paid : worth(hand)[0]].filter((c): c is string => !!c)) : hand);
        const choiceFrom = (key: string, P: Spot, side: Side, hand: string[], what: string, before: string[], retreated: boolean) => {
          const a = afterDraw(side, P.spent);
          if (!a || hand.length < (ability?.cards ?? 0)) return;
          const left = payFrom(hand);
          choices.push({ key, hand: left, what, before, n: count(left.length + unnamedIn(P.at)), late: P.late,
            from: { ...from({ ...snaps[P.at], sides: { ...snaps[P.at].sides, [user]: a.side } }, P.at, a.spent), retreated } });
        };
        if (blindPlays.length) {
          // The best two other ways to place them. Drawing first is the order check's question, which leaves the label alone.
          const seenKeys = new Set<string>();
          const cs = generate({ ...gen, start: snaps[placing.at], res: placing.hand, canAttack: false, canSupporter: false, supporterGust: false, supporterFree: false, midTurn: true, played: [],
            // (No search is made here, so one that searches when benched waits for the finish after the draw.)
            hold: c => !!benchTutor(c),
            attachDone: snaps[placing.at].sides[user].energyAttached, retreatDone: retreatedBy(placing.at), ...placing.spent })
            .filter(c => c.plan.length && c.plan.every(p => /^(Bench |Attach |Evolve |Retreat |Rare Candy)/.test(plainStep(p.text))))
            .map(c => ({ c, one: evalBoard(c.board, mine.from.cx).total })).sort((x, y) => y.one - x.one)
            .filter(x => !seenKeys.has(planKey(x.c)) && !!seenKeys.add(planKey(x.c))).slice(0, DRAW.placements);
          const side0 = snaps[placing.at].sides[user];
          for (const { c } of cs) {
            const me = c.board.me;
            const placed = [...without(onBoardNames(me), onBoardNames(cloneSide(side0))), ...c.uses.filter(x => !!trainer(x) && trainer(x)!.k !== 'Pokémon Tool')];
            const attached = c.plan.some(p => /^Attach /.test(plainStep(p.text)) && !!p.text.match(/Energy/));
            choiceFrom(`place|${planKey(c)}`, placing, { ...side0, active: me.active, bench: me.bench, energyAttached: side0.energyAttached || attached } as Side, without(placing.hand, placed),
              `${c.plan.map(p => p.text.charAt(0).toLowerCase() + p.text.slice(1)).join(' and ')}, then ${abName}`, c.plan.map(p => p.text),
              retreatedBy(placing.at) || c.plan.some(p => /^Retreat /.test(plainStep(p.text))));
          }
        }
        if (between.some(e => e.kind === 'playTrainer' && !!e.card && isSupporter(e.card))) {
          choiceFrom('first', stageStart, snaps[S.at].sides[user], S.hand, `${abName} before the Supporter`, [], retreatedBy(S.at));
        }
        // One stream of hands, shared by every choice: the unseen cards in a random order, from the top. A card the player had
        // searched out by then is skipped for the choices made after that search.
        const found = Object.entries(poolS).flatMap(([c, n]) => Array<string>(Math.max(0, n - (poolD[c] ?? 0))).fill(c));
        const gone = Object.entries(poolD).some(([c, n]) => n > (poolS[c] ?? 0)); // cards went back into the deck since
        const r = rng(seedOf(`${parsed.events.length}|${h.idx}|${D}|draws`));
        const cache = new Map<string, Finish>();
        const ownFinish = ownLine(D, post, poolD);
        const deals: string[][] = [];
        const deal = (i: number) => { while (deals.length <= i) deals.push(drawFrom(gone ? poolD : poolS, DRAW.deep, r)); return deals[i]; };
        /** A choice's finish on hand `i`: its draw, then the draws its other Abilities still have, one after the other. */
        const finishOf = (c: Choice, i: number): Finish => {
          const stream = [...deal(i)];
          if (!gone && c.late) for (const x of found) { const j = stream.indexOf(x); if (j >= 0) stream.splice(j, 1); }
          let hand = [...c.hand]; const drew: string[] = [];
          const got = stream.splice(0, c.n); drew.push(...got); hand.push(...got);
          const more = drawOn(c.from, hand, stream, worth);
          hand = more.hand; drew.push(...more.drew);
          const key = `${c.key}|${hand.length}|${hand.filter(playable).sort().join(',')}`;
          let f = cache.get(key);
          if (!f) cache.set(key, f = bestFinish({ ...c.from, spent: { ...c.from.spent, spent: more.spent } }, hand, poolWithout(gone || c.late ? poolD : poolS, drew)));
          const own = c.key === 'mine' ? ownFinish(c.hand, hand, drew) : -Infinity;
          return own > f.score ? { score: own, plan: [], prizes: prizesTaken } : f;
        };
        const hands = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i);
        const mean = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;
        // Pick the best other choice on one set of hands, score it on another.
        const setA = hands(0, DRAW.samples);
        const mineA = setA.map(i => finishOf(mine, i));
        if (mineA.some(f => !Number.isFinite(f.score))) continue;
        const minePrizes = mean(mineA.map(f => f.prizes));
        const alts: { v: number; score: (i: number) => number; choice?: Choice; none?: Finish; at?: number }[] = [];
        for (const c of choices) {
          const v = mean(setA.map(i => finishOf(c, i).score));
          if (Number.isFinite(v)) alts.push({ v, score: i => finishOf(c, i).score, choice: c });
        }
        // The best play without the draw, from the board just before it and found the same way: a draw that costs nothing the play needs still leaves it. Like a
        // play without a draw Supporter it counts only when it takes more Prize cards: the score has no term for the cards a
        // draw adds beyond next turn's outs.
        // And the best one from where the stage began: a Knock Out the plays before the draw gave up (an Energy attached to the
        // wrong Pokémon) is still missed after it.
        const nones = [{ at: D, f: bestFinish(from(snaps[D], D, spentBy(D)), handD, poolD) }];
        if (between.length) nones.push({ at: S.at, f: bestFinish({ ...from(snaps[S.at], S.at, spentS), cx: ctxFor(S.ds, false), taken: S.taken, lost: S.lost }, S.hand, poolS) });
        for (const { at, f } of nones) if (f.prizes > minePrizes + 0.25) alts.push({ v: f.score, score: () => f.score, none: f, at });
        const alt = alts.sort((a, b) => b.v - a.v)[0];
        // One clearly no better on the first set needs no second.
        const dA = meanDiff(alt ? setA.map(i => alt.score(i) - finishOf(mine, i).score) : []);
        const worse = !alt || dA.mean + 2 * dA.se < LABEL_GAPS.best;
        let setB = worse ? [] : hands(DRAW.samples, DRAW.samples);
        const over = () => meanDiff(setB.map(i => alt.score(i) - finishOf(mine, i).score));
        let d = worse ? { mean: 0, se: dA.se } : over();
        const bounds = [LABEL_GAPS.best, LABEL_GAPS.good, LABEL_GAPS.inaccuracy];
        const near = () => bounds.filter(b => Math.abs(d.mean - b) < 2 * d.se);
        while (!worse && near().length && setB.length < DRAW.most) { setB = hands(DRAW.samples, setB.length * 2); d = over(); }
        // Still unclear at the largest set: the milder label.
        const unclear = worse ? [] : near().filter(b => d.mean > b);
        const cg = Math.max(0, Math.round(unclear.length ? Math.min(...unclear) : d.mean));
        const all = [...setA, ...setB];
        const value = mean(all.map(i => finishOf(mine, i).score));
        // The card a line can use that the draw is likeliest to add for the most points, and the odds of drawing it.
        const adds = [...new Set(all.flatMap(i => deal(i).slice(0, R.drew)))].filter(c => playable(c) && (poolD[c] ?? 0) > 0 && !handMine.includes(c)).map(c => {
          const w = all.filter(i => deal(i).slice(0, R.drew).includes(c));
          return { c, up: w.length >= 2 ? (mean(w.map(i => finishOf(mine, i).score)) - value) * w.length : 0 };
        }).sort((a, b) => b.up - a.up)[0];
        const helps = adds && adds.up > 0 ? { card: adds.c, p: +chance(poolD[adds.c] ?? 0, Object.values(poolD).reduce((a, n) => a + n, 0), R.drew).toFixed(3) } : undefined;
        const steps = (c: Choice): PlanStep[] => [...c.before.map(text => ({ text })), { text: `${R.card}: ${abName}${c.pays ? ` (discard ${c.pays})` : ''}` }, { text: 'Then the best play for what you draw' }];
        const what = !alt ? undefined : alt.none ? `the best play without ${mine.what}` : alt.choice!.what;
        out.push({ what: mine.what, ...(R.card ? { card: R.card } : {}), idx: D, draws: R.drew, value: Math.round(value), hands: all.length, se: +d.se.toFixed(1), gap: cg,
          ...(helps ? { finds: helps } : {}), ...(alt && cg > DRAW.edge ? { better: { what: what!, value: Math.round(value + d.mean) } } : {}) });
        if (alt && cg > choice.gap) {
          choice = { gap: cg, plan: alt.none ? alt.none.plan : steps(alt.choice!), from: alt.at ?? (alt.choice!.key.startsWith('place|') ? placing.at : alt.choice!.late ? D : S.at), by: alt.none?.by };
        }
      }
      if (!out.length) return undefined;
      const lastDraw = Math.max(supAt, ...otherDraws.map(x => x.idx));
      const tail = scored.filter(x => x.at > lastDraw).sort((a, b) => b.total - a.total)[0];
      const tailGap = Math.max(0, Math.round((tail?.total ?? -Infinity) - actual.total));
      const byTail = tailGap >= choice.gap;
      return { draws: out, gap: Math.max(tailGap, choice.gap), choiceGap: choice.gap, tailGap, tail, pool: deck.length ? 'list' : 'guessed', unseen: unseen!,
        ...(byTail ? (tail && tailGap > DRAW.edge ? { plan: tail.c.plan, byLine: tail.c } : {}) : { plan: choice.plan, from: choice.from, byLine: choice.by, sure: !!choice.by }) };
    }
    /**
     * What each of the player's own decisions cost (stepCheck.ts): the best finish from the board before it, less the best
     * finish from the board after it, with only the hand held then. After the turn's last draw both are played out with the
     * real hand. Before a draw both are averaged over the same sampled draws, so what was really drawn changes nothing. The
     * draws themselves are never graded (checkStageDraws and checkDrawSupporters do that). Notes only: no label, gap or score
     * reads it.
     */
    function checkSteps(): StepCost[] | undefined {
      // Where the engine can't follow the turn, its misreading would look like the player's mistake. A doubt that only comes
      // up during the turn doesn't count, as for the turn's rating (TurnReview.uncertain).
      if (blind || first || start.unsure?.length || snaps.slice(startEvent + 1, endEvent + 2).some(s => s.liveBug?.length)) return undefined;
      // A turn called Best never lists a costly step: the two would contradict each other.
      if ((drawCheck?.label ?? label) === 'Best') return undefined;
      const isAttackLine = (e: LogEvent) => e.kind === 'attack' || (e.kind === 'ability' && !!pokemon(e.card ?? '')?.at.some(a => a.n === e.attack));
      // (An attack ends the turn: what the log lists after it, a second Festival Lead attack or the end itself, is no choice.)
      const attacked = plays.find(isAttackLine)?.idx ?? Infinity;
      const steps = plays.filter(e => e.idx <= attacked && (isAttackLine(e) || e.kind === 'endTurn' || tagStep(e)));
      const listed = listAt(startEvent + 1, opts.draw!.meta);
      if (!steps.length || !listed.length) return undefined;
      /** The board and hand before event `at`, and what the turn had used up by then. */
      const spotAt = (at: number): { from: FinishFrom; hand: string[]; pool: Record<string, number> } => {
        const side = snaps[at].sides[user];
        const before = plays.filter(e => e.idx < at);
        const ds = before.flatMap(e => (e.kind === 'playTrainer' && e.card && handDisruption(e.card)) || []);
        return {
          from: { snap: snaps[at], cx: ctxFor(ds, false), retreated: before.some(e => e.kind === 'retreat'), supporter: !side.supporterPlayed, spent: spentBy(at),
            unnamed: Math.max(0, side.handUnknown - (hidden[at]?.length ?? 0)), taken: start.sides[user].prizesLeft - side.prizesLeft, lost: lostBefore(at) },
          hand: inHand(at), pool: unseenAt(listAt(at, opts.draw!.meta), at),
        };
      };
      /** Can the engine tell what this step is worth? A Trainer it doesn't play, or a search for a card it can't use, would
       *  only show as the cards it cost. */
      const graded = (e: LogEvent) => {
        if (isRandomReveal(e) || e.kind === 'playStadium') return false;
        if (isAttackLine(e) || e.kind === 'endTurn') return true;
        const t = tagStep(e)!;
        const found = finds.filter(f => f.idx === e.idx).flatMap(f => f.gains);
        if (t.how) return found.length > 0 && found.every(playable);
        return t.what === 'trainer' ? playable(e.card ?? '') : t.what !== 'ability';
      };
      const mean = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;
      const planLine = (plan: PlanStep[]) => plan.map(p => (p.text === 'Pass' ? 'End your turn without it' : p.which ? `${p.text} (the one: ${p.which})` : p.text)).join(', then ');
      const out: StepCost[] = [];
      /** Backwards over a run of steps: a step's after is the next one's before, and never beats it, since what the player
       *  went on to do was open to them all along. */
      const settle = (run: LogEvent[], values: (number[] | undefined)[], end: number[], better: (i: number) => string | undefined, room = Infinity, asRated?: (i: number) => number) => {
        let after = end; let left = room;
        for (let i = run.length - 1; i >= 0; i--) {
          const v = values[i];
          if (!v || !v.every(Number.isFinite)) continue;
          const d = meanDiff(v.map((x, j) => x - after[j]));
          if (d.mean <= 0) continue;
          after = v;
          if (d.mean - 2 * d.se <= STEP.edge || !graded(run[i])) continue;
          const text = better(i);
          const cost = Math.round(Math.min(d.mean, left, asRated ? mean(v) - asRated(i) : Infinity));
          if (!text || cost <= STEP.edge) continue;
          left -= cost;
          out.push({ idx: run[i].idx, cost, better: text });
        }
      };
      // The turn is cut where the player saw cards they couldn't have chosen: each run of steps ends at one, or at the turn's end.
      const cuts = stages.slice(1).map(st => st.at);
      const runs = [startEvent + 1, ...cuts].map((at, i) => ({ at, next: cuts[i] as number | undefined }));
      for (const { at, next } of runs) {
        const run = steps.filter(e => e.idx >= at && (next === undefined || e.idx < next));
        if (!run.length) continue;
        if (next === undefined) {
          // Only where the review's own lines from here beat the player's too, and no more than they do: a turn is never
          // called Best with a costly finish.
          const room = Math.max(...scored.filter(x => x.at >= at).map(x => x.total)) - actual.total;
          if (!(room > STEP.edge)) continue;
          const fs = run.map(e => { const s = spotAt(e.idx); return bestFinish(s.from, s.hand, s.pool); });
          // The turn as it ended, rated with the same deck as the finishes (without a saved list the review's own has less in it).
          const left = unseenAt(listAt(endEvent + 1, opts.draw!.meta), endEvent + 1);
          const ended = rateActual(outsFor(endHand, actualBoard, ctxFor(actualDis, actualClaw, actualTake).opp, undefined, undefined, left), endHand).total;
          settle(run, fs.map(f => [f.score]), [ended], i => planLine(fs[i].plan), room, i => {
            // An attack is worth at least what the engine expects of it, so a coin flip or a card it turned up costs nothing.
            const e = run[i];
            if (!isAttackLine(e)) return -Infinity;
            const s = spotAt(e.idx);
            return finishWith(s.from, s.hand, s.pool, undefined, c => c.plan.length === 1 && c.plan[0].text.startsWith(`${e.card} uses ${e.attack}`)).score;
          });
          continue;
        }
        const R = turnScript(evs, startEvent + 1, endEvent, user).find(d => d.idx === run[run.length - 1].idx && d.how === 'draw' && d.drew > 0);
        // (A run that ends at a Prize card, a look at the deck or cards the player put on top isn't graded.)
        if (!R || run.length < 2 || stacked(R.idx)) continue;
        const ev = evs[R.idx];
        const name = R.what === 'ability' ? ev.attack! : R.card!;
        const ability = R.what === 'ability' ? drawAbility(R.card!) : null;
        if (R.what === 'ability' && (!ability || ability.energy || ability.ownEnergy)) continue;
        const pre = snaps[R.idx].sides[user]; const post = snaps[settledAt(R.idx + 1)].sides[user];
        const has = (sd: Side, uid: number) => [sd.active, ...sd.bench].find(m => m?.uid === uid);
        const drawer = ability && [pre.active, ...pre.bench].find(m => !!m && m.name === R.card && m.abilityUsed !== h.seq && (ability.leaves ? !has(post, m.uid) : has(post, m.uid)?.abilityUsed === h.seq));
        if (ability && !drawer) continue;
        const worth = worthOn(pre);
        const base = spotAt(at);
        const atR = unseenAt(listAt(R.idx, opts.draw!.meta), R.idx);
        const gone = Object.entries(atR).some(([c, n]) => n > (base.pool[c] ?? 0)); // cards went back into the deck since
        const r = rng(seedOf(`${parsed.events.length}|${h.idx}|${R.idx}|steps`));
        const deals: string[][] = [];
        const deal = (i: number) => { while (deals.length <= i) deals.push(drawFrom(gone ? atR : base.pool, DRAW.deep, r)); return [...deals[i]]; };
        const own = ownLine(R.idx, settledAt(R.idx + 1), atR);
        /** The draw made from a board and hand of this run: undefined where it couldn't be. */
        const drawFromSpot = (key: string, at: number, from: FinishFrom, held: string[], pool: Record<string, number>): ((i: number) => Finish) | undefined => {
          const sd = deepCopy(from.snap.sides[user]);
          let hand = [...held]; let n = R.drew;
          const spent = new Map(from.spent.spent ?? []);
          if (ability) {
            const who = has(sd, drawer!.uid);
            if (!who || who.name !== R.card || (ability.active && sd.active?.uid !== who.uid) || (ability.leaves && sd.active?.uid === who.uid) || hand.length < ability.cards) return undefined;
            if (!abilityLeft(spent, mons(cloneSide(sd)).find(m => m.uid === who.uid)!, name)) return undefined;
            if (ability.leaves) sd.bench = sd.bench.filter(m => m.uid !== who.uid);
            for (let j = 0; j < ability.cards; j++) hand = without(hand, [hand.includes(R.lost[j]) ? R.lost[j] : worth(hand)[0]]);
            if (ability.until !== undefined) n = Math.max(0, ability.until - hand.length - (from.unnamed ?? 0));
            spent.set(-1, new Set([...(spent.get(-1) ?? []), name])); spent.set(who.uid, new Set([...(spent.get(who.uid) ?? []), name]));
          } else {
            if (!hand.includes(name) || (isSupporter(name) && sd.supporterPlayed)) return undefined;
            hand = without(hand, [name]);
            if (R.cost === 'hand') hand = [];
            else if (R.lost.some(c => !hand.includes(c))) return undefined;
            else hand = without(hand, R.lost);
            if (isSupporter(name)) { n = supporterDraws(name, hand.length + (from.unnamed ?? 0), sd.prizesLeft) ?? n; sd.supporterPlayed = true; }
          }
          const next: FinishFrom = { ...from, snap: { ...from.snap, sides: { ...from.snap.sides, [user]: sd } }, supporter: from.supporter && !sd.supporterPlayed,
            unnamed: R.cost === 'hand' ? 0 : from.unnamed, spent: { ...from.spent, spent } };
          // Cards the run had searched out by then aren't there to draw.
          const found = gone ? [] : Object.entries(base.pool).flatMap(([c, k]) => Array<string>(Math.max(0, k - (pool[c] ?? 0))).fill(c));
          const cache = new Map<string, Finish>();
          return i => {
            const stream = deal(i);
            for (const x of found) { const j = stream.indexOf(x); if (j >= 0) stream.splice(j, 1); }
            const got = stream.splice(0, n);
            const more = drawOn(next, [...hand, ...got], stream, worth);
            const k2 = `${key}|${more.hand.length}|${more.hand.filter(playable).sort().join(',')}`;
            let v = cache.get(k2);
            if (v === undefined) cache.set(k2, v = bestFinish({ ...next, spent: { ...next.spent, spent: more.spent } }, more.hand, poolWithout(gone ? atR : pool, [...got, ...more.drew])));
            return at === R.idx ? { ...v, score: Math.max(v.score, own(hand, more.hand, [...got, ...more.drew])) } : v;
          };
        };
        const spots = run.map(e => ({ e, ...spotAt(e.idx) }));
        const tries = spots.map(s => {
          const list: { what: string; finish: (i: number) => Finish }[] = [];
          const now = drawFromSpot('now', s.e.idx, s.from, s.hand, s.pool);
          if (now) list.push({ what: `${name} first`, finish: now });
          // A draw that takes the hand leaves nothing to play after it: the best other ways to place cards first.
          if (R.cost === 'hand' && s.e.idx < R.idx) {
            const side0 = s.from.snap.sides[user];
            const seenKeys = new Set<string>();
            const cs = generate({ ...gen, start: s.from.snap, res: without(s.hand, [name]), canAttack: false, canSupporter: false, supporterGust: false, supporterFree: false, midTurn: true, played: [],
              hold: c => !!benchTutor(c), attachDone: side0.energyAttached, retreatDone: s.from.retreated, ...s.from.spent })
              .filter(c => c.plan.length && c.plan.every(p => /^(Bench |Attach |Evolve |Retreat |Rare Candy)/.test(plainStep(p.text))))
              .map(c => ({ c, one: evalBoard(c.board, s.from.cx).total })).sort((x, y) => y.one - x.one)
              .filter(x => !seenKeys.has(planKey(x.c)) && !!seenKeys.add(planKey(x.c))).slice(0, DRAW.placements);
            for (const { c } of cs) {
              const me = c.board.me;
              const placed = [...without(onBoardNames(me), onBoardNames(cloneSide(side0))), ...c.uses.filter(x => !!trainer(x) && trainer(x)!.k !== 'Pokémon Tool')];
              const attached = c.plan.some(p => /^Attach .*Energy/.test(plainStep(p.text)));
              const snap = { ...s.from.snap, sides: { ...s.from.snap.sides, [user]: { ...side0, active: me.active, bench: me.bench, energyAttached: side0.energyAttached || attached } as Side } };
              const f = drawFromSpot(`place|${planKey(c)}`, s.e.idx, { ...s.from, snap, retreated: s.from.retreated || c.plan.some(p => /^Retreat /.test(plainStep(p.text))) }, without(s.hand, placed), s.pool);
              if (f) list.push({ what: `${c.plan.map(p => p.text).join(', then ')}, then ${name}`, finish: f });
            }
          }
          return list;
        });
        // The best choice at each step on one set of hands, its cost on another: so a lucky set of hands marks nothing.
        const setA = Array.from({ length: DRAW.samples }, (_, i) => i); const setB = setA.map(i => i + DRAW.samples);
        const picked = tries.map(list => list.map(t => ({ t, v: mean(setA.map(i => t.finish(i).score)) })).filter(x => Number.isFinite(x.v)).sort((x, y) => y.v - x.v)[0]);
        const last = picked[picked.length - 1];
        // Nothing to mark when no board of the run beats the one the draw was made from.
        if (!last || picked.every(x => !x || x.v - last.v <= STEP.edge)) continue;
        const values = picked.map(x => x && setB.map(i => x.t.finish(i).score));
        settle(run.slice(0, -1), values.slice(0, -1), values[values.length - 1]!, i => {
          const x = picked[i];
          if (!x) return undefined;
          // The finish it leads to, when most hands lead to the same one.
          const times = new Map<string, number>();
          for (const j of setB) { const t = planLine(x.t.finish(j).plan); times.set(t, (times.get(t) ?? 0) + 1); }
          const [usual, n] = [...times].sort((a, b) => b[1] - a[1])[0];
          return `${x.t.what}${n > setB.length / 2 ? `, then usually: ${usual}` : ''}`;
        });
      }
      return out.sort((x, y) => x.idx - y.idx);
    }
    // The draw-Supporter check (drawCheck.ts): each draw Supporter the turn could play, valued over the hands it could
    // draw, never the one it did. Judged at the moment the player played their draw Supporter (the board and hand just
    // before it), or from the start of the turn when they played none.
    let drawCheck: DrawCheck | undefined;
    let drawSkipped: string | undefined;
    let drawPlanSteps: PlanStep[] | undefined;
    if (opts.draw && !first) {
      const sd = checkStageDraws();
      const r = typeof sd === 'string' ? sd : checkDrawSupporters(sd) ?? (sd && stagesOnly(sd));
      if (typeof r === 'string') drawSkipped = r;
      else if (r) { drawCheck = r.check; drawPlanSteps = r.plan; }
    }
    const stepCosts = opts.draw ? checkSteps() : undefined;
    /** The label for a gap one of the checks found. `by`: the line that beat the player's, for the missed Knock Out rule.
     *  `taken`: the player's Prize cards for that rule; 0 for a choice judged before its draw, whatever the draw then gave. */
    function checkedLabel(g: number, by: Candidate | undefined, taken = prizesTaken): Label {
      let lab: Label = labelFor(g);
      if (by && by.koP >= 0.9 && taken === 0 && g > LABEL_GAPS.best) {
        const wins = lineWins(by.board);
        const floor = missedKoFloor({ koP: by.koP, prizesTaken: taken, wins, onlyAttacker: !!lone && !mons(by.board.opp).some(m => m.uid === lone.uid), gap: g });
        if (floor && rank(lab) < rank(floor)) lab = floor;
      }
      if (blind && lab === 'Mistake' && !(by && lineWins(by.board))) lab = 'Inaccuracy';
      return blind && lab === 'Best' ? 'Unrated' : lab;
    }
    /** The verdict on a turn with other draws but no draw Supporter to play. */
    function stagesOnly(sd: StageCheck): { check: DrawCheck; plan?: PlanStep[] } {
      const base = {
        at: 'draw' as const, options: [], stages: sd.draws, tailGap: sd.tailGap, gapBefore: Math.round(gap), gap: sd.gap, labelBefore: label, label: checkedLabel(sd.gap, sd.byLine, sd.sure ? 0 : prizesTaken),
        pool: sd.pool, ...(sd.plan ? { line: sd.from === undefined ? {} : { from: sd.from } } : {}), unseen: countedDown(sd.unseen),
      };
      return { check: { ...base, text: drawText(base) }, plan: sd.plan };
    }
    function checkDrawSupporters(sd: StageCheck | undefined): { check: DrawCheck; plan?: PlanStep[] } | string | undefined {
      const isDraw = (c: string) => (supporterDraws(c, 0, 6) ?? 0) > 0 || /draw cards until you have/i.test(trainer(c)?.t ?? '');
      const played = playedSupporters.find(isDraw);
      const playAt = played ? evs.slice(startEvent + 1, endEvent + 1).find(e => !e.sub && e.kind === 'playTrainer' && e.player === user && e.card === played) : undefined;
      const D = playAt ? playAt.idx : startEvent + 1;
      const snapD = snaps[D];
      const sideD = snapD.sides[user];
      const handD = inHand(D);
      const handSize = sideD.handKnown.length + sideD.handUnknown;
      const prizes = sideD.prizesLeft;
      const supBefore = !!sideD.supporterPlayed;
      if (supBefore && !played) return undefined;
      const retreatedD = evs.slice(startEvent + 1, D).some(e => !e.sub && e.kind === 'retreat' && e.player === user);
      const spentD = spentBy(D);
      const drawsOf = (c: string) => supporterDraws(c, Math.max(0, handSize - 1), prizes) ?? 0;
      // The draw Supporters in hand, and those Meowth ex's Last-Ditch Catch could fetch (a Meowth ex held at that point,
      // with room on the Bench, its Ability not used this turn).
      const held = [...new Set(handD)].filter(c => isDraw(c) && isSupporter(c));
      const tutors = sideD.bench.length < 5 ? [...new Set(handD)].filter(c => benchSearches(c)) : [];
      if (!held.length && !tutors.length) return undefined;
      const listed = listAt(D, opts.draw!.meta);
      if (!listed.length) return 'no deck list';
      const poolD = unseenAt(listed, D);
      const fromDeck = tutors.flatMap(t => {
        const bt = benchTutor(t)!;
        return Object.keys(poolD).filter(c => (poolD[c] ?? 0) > 0 && isDraw(c) && isSupporter(c) && !held.includes(c)
          && (bt.find === 'Trainer' || trainer(c)?.k === bt.find) && (!bt.named || c.includes(bt.named))).map(c => ({ card: c, via: t }));
      });
      const opts0 = [...held.map(c => ({ card: c, via: undefined as string | undefined })), ...fromDeck]
        .filter(o => drawsOf(o.card) > 0)
        .sort((a, b) => +(b.card === played && !b.via) - +(a.card === played && !a.via) || drawsOf(b.card) - drawsOf(a.card) || a.card.localeCompare(b.card))
        .slice(0, DRAW.maxOptions);
      if (!opts0.length) return undefined;
      const finished = new Map<string, Finish>();
      const finish = (tag: string, snap: Snapshot, hand: string[], cx: EvalCtx, retreated: boolean, supporter: boolean, deckLeft: Record<string, number>) => {
        const key = `${tag}|${hand.filter(playable).sort().join(',')}`;
        let f = finished.get(key);
        if (!f) finished.set(key, f = bestFinish({ snap, cx, retreated, supporter, spent: spentD }, hand, deckLeft));
        return f;
      };
      // The best play from the same point without a draw Supporter (Boss's Orders, Crispin, or no Supporter at all).
      const other = finish('other', snapD, handD, ctx0, retreatedD, !supBefore, poolD);
      const withBoard = (me: SimSide, attached: boolean): Snapshot => ({ ...snapD, sides: { ...snapD.sides, [user]: {
        ...sideD, active: me.active, bench: me.bench, energyAttached: sideD.energyAttached || attached } } });
      const options: (DrawOption & { scores: number[]; w: number[]; plan: PlanStep[]; asIs?: number; asIsPrizes?: number })[] = [];
      for (const o of opts0) {
        const n = drawsOf(o.card);
        const cost = drawCost(o.card);
        const d = handDisruption(o.card);
        const cx = d ? ctxFor([d], false) : ctx0;
        const handNow = o.via ? handD : without(handD, [o.card]);
        // Where the Supporter must wait (its cost takes the hand, or Meowth ex must be benched first): the cards placed
        // blind before it, the player's board as it is among them. Else the hand stays for after the draw.
        type Placement = { snap: Snapshot; hand: string[]; before: string[]; retreated: boolean };
        const placements: Placement[] = [];
        if (!o.via) placements.push({ snap: snapD, hand: cost === 'none' ? handNow : [], before: [], retreated: retreatedD });
        if (o.via || cost !== 'none') {
          const cs = generate({ ...gen, start: snapD, res: handNow, canAttack: false, canSupporter: false, supporterGust: false, supporterFree: false, midTurn: true, played: [],
            hold: c => !!benchTutor(c) && c !== o.via,
            attachDone: sideD.energyAttached, retreatDone: retreatedD, ...spentD })
            // Only commitments go first (bench, attach, evolve, retreat, Rare Candy): a draw or search before the Supporter
            // would bring what it really found, which the player only saw later.
            .filter(c => c.plan.every(p => /^(Bench |Attach |Evolve |Retreat |Rare Candy)/.test(plainStep(p.text))))
            .filter(c => !o.via || c.plan.some(p => plainStep(p.text) === `Bench ${o.via}`));
          const seenKeys = new Set<string>();
          const top = cs.map(c => ({ c, one: evalBoard(c.board, cx).total })).sort((x, y) => y.one - x.one)
            .filter(x => x.c.plan.length && !seenKeys.has(planKey(x.c)) && !!seenKeys.add(planKey(x.c))).slice(0, DRAW.placements);
          const me0 = cloneSide(sideD);
          for (const { c } of top) {
            const placed = [...without(onBoardNames(c.board.me), onBoardNames(me0)), ...c.uses.filter(x => !!trainer(x))];
            placements.push({
              snap: withBoard(c.board.me, c.plan.some(p => /^Attach /.test(plainStep(p.text)))),
              hand: cost === 'none' ? without(handNow, placed) : [],
              before: c.plan.map(p => p.text).filter(t => !(o.via && t === `Bench ${o.via}`)),
              retreated: retreatedD || c.plan.some(p => /^Retreat /.test(plainStep(p.text))),
            });
          }
        }
        if (!placements.length) continue;
        const pool = o.via ? poolWithout(poolD, [o.card]) : poolD;
        const hands = sampleHands(pool, n, DRAW.samples, rng(seedOf(`${parsed.events.length}|${h.idx}|draw|${o.card}`)), playable);
        const total = hands.reduce((t, x) => t + x.w, 0) || 1;
        let bestP: { mean: number; scores: number[]; plan: PlanStep[]; before: string[] } | undefined;
        let asIs: number | undefined; // the board as the player left it when they played it (placement 0)
        let asIsPrizes = 0; // and the Prize cards its finishes take, on average
        placements.forEach((P, i) => {
          const fs = hands.map(x => finish(`${o.card}|${o.via ?? ''}|${i}`, P.snap, [...P.hand, ...x.cards], cx, P.retreated, false, poolWithout(pool, x.cards)));
          const scores = fs.map(f => (Number.isFinite(f.score) ? f.score : -Infinity));
          if (scores.some(s => !Number.isFinite(s))) return;
          const mean = scores.reduce((t, v, j) => t + v * hands[j].w, 0) / total;
          if (i === 0 && !o.via) { asIs = mean; asIsPrizes = fs.reduce((t, f, j) => t + f.prizes * hands[j].w, 0) / total; }
          // The plan shown is the finish of the likeliest hand (the merged group with the most samples).
          const j = hands.reduce((bj, x, jj) => (x.w > hands[bj].w ? jj : bj), 0);
          if (!bestP || mean > bestP.mean) bestP = { mean, scores, plan: fs[j].plan, before: P.before };
        });
        if (!bestP) continue;
        const bp = bestP;
        const beats = bp.scores.reduce((t, v, j) => t + (v > other.score + DRAW.edge ? hands[j].w : 0), 0) / total;
        options.push({ card: o.card, ...(o.via ? { via: o.via } : {}), draws: n, value: Math.round(bp.mean), hands: hands.length, beats: +beats.toFixed(3), before: bp.before,
          scores: bp.scores, w: hands.map(x => x.w / total), plan: bp.plan, asIs, asIsPrizes });
      }
      if (!options.length) return undefined;
      const pool: 'list' | 'guessed' = deck.length ? 'list' : 'guessed';
      const strip = (o: typeof options[number]): DrawOption => ({ card: o.card, ...(o.via ? { via: o.via } : {}), draws: o.draws, value: o.value, hands: o.hands, beats: o.beats, before: o.before,
        ...(o.asIs !== undefined && o.before.length ? { asPlayed: Math.round(o.asIs) } : {}) });
      const otherScore = Math.round(other.score);
      const playsIt = ({ c, at }: typeof scored[number]) => !!played && (at > D || c.uses.includes(played) || !!c.implicit?.includes(played) || c.plan.some(p => plainStep(p.text).startsWith(played)));
      let newGap: number;
      let plan: PlanStep[] | undefined;
      let from: number | undefined; // where that plan starts, when not at the start of the turn
      let finishGap: number | undefined, choiceGap: number | undefined;
      let better: DrawCheck['better'];
      let yours: { yours: number; beatsYours: number } | undefined;
      if (played) {
        const mine = options.find(o => o.card === played && !o.via);
        if (!mine) return undefined;
        // The finish, judged on the real hand: the best line that played the same Supporter (with what it really drew).
        const same = scored.filter(playsIt).sort((a, b) => b.total - a.total)[0];
        // (Another draw after it is judged by its own odds: checkStageDraws.)
        finishGap = sd ? sd.tailGap : Math.max(0, Math.round((same?.total ?? -Infinity) - actual.total));
        // The choice, judged before the draw: the best other play (from the same point, or any line of the review that
        // doesn't play it) against its average.
        const notIt = scored.filter(x => !playsIt(x)).sort((a, b) => b.total - a.total)[0];
        const otherOpt = options.filter(o => o !== mine).sort((a, b) => b.value - a.value)[0];
        // The player's choice is the Supporter played from the board as they left it; the same Supporter after placing
        // other cards first (evolving before Lillie's Determination shuffles the Stage 1 away) is another choice.
        const mineValue = mine.asIs ?? mine.value;
        // A play without a draw Supporter counts against it only when it takes more Prize cards than the Supporter's
        // finishes do on average (Boss's Orders for a Knock Out): the score has no term for the cards a draw adds to the
        // hand beyond next turn's outs, so a quiet turn would otherwise rate "keep the hand" above drawing 8.
        const minePrizes = (mine.asIs !== undefined ? mine.asIsPrizes : undefined) ?? 0;
        const alts: { v: number; plan: PlanStep[]; what: string; from?: number }[] = [];
        if (other.prizes > minePrizes + 0.25) alts.push({ v: other.score, from: D, plan: other.plan, what: 'the best play without a draw Supporter' });
        if (notIt && notIt.c.board.prizesTaken > minePrizes + 0.25) alts.push({ v: notIt.total, plan: notIt.c.plan.length ? notIt.c.plan : [{ text: 'Pass' }], what: 'the best play without a draw Supporter' });
        if (otherOpt) alts.push({ v: otherOpt.value, from: D, plan: drawPlan(strip(otherOpt), null), what: otherOpt.via ? `${otherOpt.card} (from ${otherOpt.via}'s Last-Ditch Catch)` : otherOpt.card });
        if (mine.before.length) alts.push({ v: mine.value, from: D, plan: drawPlan(strip(mine), null), what: `${mine.before.map(t => t.charAt(0).toLowerCase() + t.slice(1)).join(' and ')}, then ${played}` });
        const alt = alts.sort((a, b) => b.v - a.v)[0];
        choiceGap = alt ? Math.max(0, Math.round(alt.v - mineValue)) : 0;
        if (alt) better = { what: alt.what, value: Math.round(alt.v) };
        newGap = Math.max(finishGap, choiceGap, sd?.choiceGap ?? 0);
        if (sd && sd.gap >= choiceGap && sd.gap > DRAW.edge) ({ plan, from } = sd);
        else if (alt && choiceGap >= finishGap && choiceGap > DRAW.edge) ({ plan, from } = alt);
        else if (!sd && finishGap > DRAW.edge && same) plan = same.c.plan;
      } else {
        const top = [...options].sort((a, b) => b.value - a.value)[0];
        // Against what the player really ended with: they could still play it after the turn's other draws.
        const mineGap = sd ? sd.gap : gap;
        const over = top.value - actual.total;
        newGap = Math.max(mineGap, over);
        const beatsUser = top.scores.reduce((t, v, j) => t + (v > actual.total + DRAW.edge ? top.w[j] : 0), 0);
        yours = { yours: Math.round(actual.total), beatsYours: +beatsUser.toFixed(3) };
        if (over > mineGap && over > DRAW.edge) plan = drawPlan(strip(top), beatsUser);
        else if (sd) ({ plan, from } = sd);
      }
      newGap = Math.round(newGap);
      const lab = sd && newGap === Math.round(sd.gap) ? checkedLabel(newGap, sd.byLine, sd.sure ? 0 : prizesTaken) : checkedLabel(newGap, best.c);
      const base = {
        at: played ? 'supporter' as const : 'start' as const, ...(played ? { played } : {}), options: options.map(strip), other: otherScore,
        ...(finishGap !== undefined ? { finishGap } : {}), ...(choiceGap !== undefined ? { choiceGap } : {}), ...(better && (choiceGap ?? 0) > DRAW.edge ? { better } : {}),
        ...(yours ?? {}), ...(plan ? { line: from === undefined ? {} : { from } } : {}), gapBefore: Math.round(gap), gap: newGap, labelBefore: label, label: lab, pool, ...(sd ? { stages: sd.draws, tailGap: sd.tailGap } : {}),
        unseen: countedDown(poolD),
      };
      return { check: { ...base, text: drawText(base) }, plan };
    }
    // The check's verdict replaces the first pass's: the Supporter choice judged before its draw, the finish after it.
    const finalGap = drawCheck ? drawCheck.gap : gap;
    if (drawCheck) {
      label = drawCheck.label;
      if (finalGap <= LABEL_GAPS.best) for (let i = notes.length - 1; i >= 0; i--) if (/^You had a KO/.test(notes[i])) notes.splice(i, 1);
      if (drawCheck.text) notes.unshift(drawCheck.text);
    }
    const shownBetter = drawCheck ? finalGap > LABEL_GAPS.best : engineBetter;
    // The draw check can recommend a line of the review other than the best one (the best after the last draw): the terms and
    // the reason shown are that line's.
    const shown = drawPlanSteps && scored.find(x => x.c.plan === drawPlanSteps)?.c;
    const shownE = (shown && evals.get(shown)) ?? best.e;
    const unrated = label === 'Unrated';
    // The best few distinct lines, scored against the best of them (or the user's line, when it beat them all).
    const top = Math.max(best.e.total, actual.total);
    const seenPlans = new Set<string>();
    const alternatives: Alternative[] = [];
    // A line that leaves the same board for the same score is the user's own line: it's listed once, as theirs.
    const actualKey = boardKey(actualBoard.me, actualBoard.opp, prizesTaken);
    // A line that takes fewer Prize cards than the best one and trails it by more than an Inaccuracy isn't worth showing
    // (skipping a 3-Prize Knock Out isn't a real choice).
    // The exception matches the missed-KO rule: unless the best line wins or removes their only ready attacker, a line
    // that trails it only on Prize cards (it scores at least as well on everything else) is still shown.
    const bestPrizes = best.c ? best.c.board.prizesTaken : prizesTaken;
    const rest = (t: Terms, total: number) => total - t.prizes - t.win;
    const bestRest = rest(best.e.terms, best.e.total);
    const prizesOnly = (x: { terms: Terms; total: number }) => !wins && !removesLone && rest(x.terms, x.total) >= bestRest;
    for (const x of scored.sort((p, q) => q.total - p.total)) {
      const key = x.c.plan.map(p => plainStep(p.text)).join('|');
      if (seenPlans.has(key) || alternatives.length >= 3) continue;
      if (x.c.board.prizesTaken < bestPrizes && top - x.total > LABEL_GAPS.inaccuracy && !prizesOnly(x)) continue;
      if (Math.abs(x.total - actual.total) < 1 && boardKey(x.c.board.me, x.c.board.opp, x.c.board.prizesTaken) === actualKey) continue;
      seenPlans.add(key);
      const g = Math.max(0, top - x.total);
      alternatives.push({
        plan: x.c.plan.length ? x.c.plan : [{ text: 'Pass' }], highlight: x.c.hl, score: Math.round(x.total),
        accuracy: accuracyFor(g), label: labelFor(g), terms: x.terms, look: x.look, raw: x.raw,
      });
    }
    const plan = drawPlanSteps ?? (drawCheck && finalGap <= LABEL_GAPS.best ? [{ text: 'Your line' }] : best.c ? (best.c.plan.length ? best.c.plan : [{ text: 'Pass' }]) : [{ text: 'Your line' }]);
    const unread = unreadEffects([start, end], user, opp, k, plan.map(p => p.text).join(' > '), koByAttack);
    out.push({
      turn: h.count ?? 0, seq: h.seq, startEvent: h.idx, endEvent, label, gap: Math.round(finalGap),
      accuracy: unrated ? null : accuracyFor(finalGap),
      engineScore: Math.round(drawCheck ? actual.total + finalGap : best.e.total), actualScore: Math.round(actual.total),
      engineTerms: shownE.terms, actualTerms: actual.terms, engineLook: lookParts(shownE.detail), actualLook: lookParts(actual.detail),
      engineRaw: shownE.raw, actualRaw: actual.raw,
      plan,
      highlight: (shown ?? best.c)?.hl ?? {},
      reason: drawCheck && drawPlanSteps && drawCheck.text ? drawCheck.text
        : drawCheck && !shownBetter && !unrated ? 'Your turn matches or beats the engine once the draw is judged before you saw it.'
        : shownBetter ? reasonFor(best.e.terms, actual.terms, actual.detail, best.e.detail, { best: best.e.raw, actual: actual.raw })
        : unrated ? "Not rated: you used an effect the engine can't simulate, and it found nothing better, so it can't confirm this was the best line."
        : 'Your turn matches or beats the engine on every count.',
      ...(engineBetter && !unrated ? { lineReason: reasonFor(shownE.terms, actual.terms, actual.detail, shownE.detail, { best: shownE.raw, actual: actual.raw }) } : {}),
      notes, engineBetter: shownBetter, resources: res, inferred, alternatives,
      ...(start?.unsure?.length ? { uncertain: [...start.unsure] } : {}),
      ...(start?.liveBug?.length ? { liveBug: [...start.liveBug] } : {}),
      ...(unread.length ? { unread } : {}),
      ...(order ? { order } : {}), ...(orderSkipped ? { orderSkipped } : {}),
      ...(drawCheck ? { draw: drawCheck } : {}), ...(drawSkipped ? { drawSkipped } : {}), ...(stepCosts?.length ? { steps: stepCosts } : {}),
      // (scored is sorted best first above.)
      ...(opts.noPromoteCheck && scored.length ? { lineBest: { score: Math.round(scored[0].total), plan: scored[0].c.plan.length ? scored[0].c.plan : [{ text: 'Pass' }] } } : {}),
    });
  });
  if (!opts.noPromoteCheck) {
    for (const r of out) {
      const pc = promoteCheck(r, parsed, snaps, k0, user, opp, deck, oppExported);
      if (!pc) continue;
      r.promote = pc;
      r.notes.unshift(`Promote: ${pc.better} instead of ${pc.chosen} after the Knock Out would have given this turn a better line (${pc.label}, ${pc.gap} points): ${pc.plan.map(p => p.text).join(' > ')}. Judged without this turn's draw.`);
    }
  }
  return out;
}

/**
 * Swaps the Active `from` with the Benched `to` (by uid) in snapshots `a`..`b` (inclusive), where both are still there.
 * The board is otherwise as the log has it: the promote check asks what the turn could have done from the other Pokemon.
 */
function withActive(snaps: Snapshot[], user: string, from: number, to: number, a: number, b: number): Snapshot[] {
  const out = snaps.slice();
  for (let i = a; i <= b && i < snaps.length; i++) {
    const s = snaps[i].sides[user];
    const j = s.bench.findIndex(m => m.uid === to);
    if (s.active?.uid !== from || j < 0) continue;
    const bench = s.bench.slice();
    bench[j] = { ...s.active };
    out[i] = { ...snaps[i], sides: { ...snaps[i].sides, [user]: { ...s, active: { ...s.bench[j], upSeq: s.active.upSeq }, bench } } };
  }
  return out;
}

/**
 * The promote check: after the user's Active was Knocked Out on the opponent's turn, would another Benched Pokemon have
 * given the user's next turn a better line? Each other choice gets this turn reviewed again from it, with the turn's
 * draw taken out of its cards (the promote came before the draw), against the best line from the Pokemon the user chose
 * (with the draw, and the user's own line). So the check leans toward the user's choice. Known Prize cards stay out of
 * the cards a search can find, as in every review. Only gaps over a Good gap are reported.
 */
function promoteCheck(r: TurnReview, parsed: ParsedLog, snaps: Snapshot[], k0: Knowledge, user: string, opp: string, deck: DeckEntry[], oppExported: boolean): PromoteCheck | undefined {
  if (r.label === 'Unrated') return undefined;
  const evs = parsed.events;
  const headers = evs.filter(e => e.kind === 'turn');
  const hi = headers.findIndex(h => h.idx === r.startEvent);
  const prevH = headers[hi - 1];
  if (!prevH || prevH.player !== opp) return undefined;
  const d = turnDraw(evs, r.startEvent, user);
  const startSnap = (d ? d.idx : r.startEvent) + 1;
  const chosen = promotedAfterKo(snaps, user, prevH.idx + 1, startSnap);
  if (chosen === undefined) return undefined;
  // Where it went in: the first snapshot of the opponent's turn with it in front.
  let at = prevH.idx + 1;
  while (at < startSnap && snaps[at].sides[user].active?.uid !== chosen) at++;
  const choice = snaps[at].sides[user];
  const chosenName = choice.active!.name;
  // Only a Pokemon that could attack this turn (with one more Energy, or the Energy Abilities on its board) is tried: from
  // the chosen one, every line that retreats or switches to it is already in the review. A promote chosen for what it
  // takes (a sturdier wall) isn't checked yet.
  const k = knowledgeBefore(k0, r.startEvent);
  const mine = cloneSide(snaps[startSnap].sides[user]);
  const stadium = snaps[startSnap].stadium;
  // And only when the chosen one couldn't step aside for nothing but its own Energy: a switching card among the turn's
  // cards, no Retreat Cost (or a retreat Tool that makes it payable), or the Energy for it already attached. Otherwise
  // the review's own lines can bring the other Pokemon up, and a gap would be the look-ahead's shortlist, not the promote.
  const act = mine.active;
  const cards = d?.kind === 'draw' && d.card ? without(r.resources, [d.card]) : r.resources;
  if (!act) return undefined;
  const stuck = act.status === 'Asleep' || act.status === 'Paralyzed';
  const payable = (m: Mon) => paysRetreat(k, m, boostedTypes(mons(mine), stadium));
  const escapes = cards.some(isSwitch) || (!stuck && (freeRetreat(mons(mine), act, stadium) || payable(act)
    || (!act.tools.length && cards.some(c => isRetreatTool(c) && payable({ ...act, tools: [c] })))));
  if (escapes) return undefined;
  let top: { name: string; total: number; plan: PlanStep[] } | undefined;
  const tried = new Set<string>();
  for (const m of choice.bench) {
    // Same-named Pokemon in the same state are the same choice.
    const key = `${m.name}|${m.damage}|${m.energy.join(',')}|${m.tools.join(',')}`;
    if (m.name === chosenName || tried.has(key) || !canAttackNext(k, m, mine, stadium)) continue;
    tried.add(key);
    const alt = withActive(snaps, user, chosen, m.uid, at, startSnap);
    const rv = reviewGame(parsed, alt, k0, user, opp, deck, oppExported, new Set([r.startEvent]), { noPromoteCheck: true, startOnly: true, top: PROMOTE_TOP, withoutCard: d?.kind === 'draw' ? d.card : undefined })[0];
    if (!rv?.lineBest || rv.label === 'Unrated') continue;
    if (!top || rv.lineBest.score > top.total) top = { name: m.name, total: rv.lineBest.score, plan: rv.lineBest.plan };
  }
  if (!top) return undefined;
  const gap = Math.round(top.total - Math.max(r.engineScore, r.actualScore));
  if (gap <= LABEL_GAPS.good) return undefined;
  return { chosen: chosenName, better: top.name, gap, label: labelFor(gap), plan: top.plan };
}

/** A position to plan from, outside a log: the simulator's board (src/sim/toEngine.ts) at the start of a turn or mid-turn. */
export interface PlanInput {
  start: Snapshot; user: string; opp: string; k: Knowledge;
  /** The user's hand, by name. */
  hand: string[];
  /** The user's cards they can't see (deck, and Prize cards they haven't looked at), by name: for next turn's outs. */
  pool: Record<string, number>;
  /** The user's own turn number (1 for their first). */
  ownTurn: number;
  /** This turn's Supporter, Energy attachment or retreat is already spent. */
  supporterDone?: boolean; attachDone?: boolean; retreatDone?: boolean;
  /** How many lines the look-ahead re-ranks (LOOK.top by default). */
  top?: number;
}
export interface PlanResult { plan: PlanStep[]; highlight: Highlight; score: number; prizesTaken: number; uses: string[]; lines: number }

/**
 * The engine's best line for a turn from a position no log describes (the simulator's bot, docs/simulator.md). It is
 * the review's own search, without the parts only a log can feed (what a Supporter the user played found, Claw takes,
 * disruption cards): generate the turn's lines, shortlist by the one-turn score, re-rank the shortlist with the
 * look-ahead. Next turn's outs come from the hand the line keeps and the user's unseen cards. Used by no label.
 */
export function planTurn(inp: PlanInput): PlanResult | null {
  const { start, user, opp, k, hand, pool } = inp;
  const me = start.sides[user], op = start.sides[opp];
  const first = start.seq === 1;
  const seenE = me.seen;
  const myEnergy = Object.keys(seenE).filter(n => /^basic \w+ energy$/i.test(n)).sort((a, b) => seenE[b] - seenE[a]);
  const stadium = start.stadium;
  const canSup = !first && !inp.supporterDone;
  const cands = generate({
    start, user, opp, res: hand, k, seq: start.seq, ownTurn: inp.ownTurn, canAttack: !first, canSupporter: canSup,
    supporterGust: canSup, supporterFree: canSup, played: [], stadium, fetched: null, fetchedEvolve: null,
    defaultEnergy: myEnergy[0] ?? 'Colorless Energy', myEnergy, handAfter: cs => hand.length - cs.length,
    attachDone: !!inp.attachDone || me.energyAttached, retreatDone: !!inp.retreatDone,
  });
  if (!cands.length) return null;
  const ctx0 = oppCtx({ k, stadium, oppSeen: op.seen, myEnergy, seq: start.seq }, op, [], false, deckTypeOf(op.seen));
  const unknown = Object.values(pool).reduce((t, v) => t + v, 0);
  const inPool = (f: (c: string) => boolean) => Object.entries(pool).reduce((n, [c, v]) => n + (f(c) ? v : 0), 0);
  const outs = (kept: string[]): Outs => {
    const odds = (f: (c: string) => boolean) => (kept.some(f) ? 1 : ownGustOdds(inPool(f), unknown, 1));
    const energy: Record<string, number> = {};
    for (const e of myEnergy.slice(0, 3)) energy[e] = odds(c => c === e);
    const evolve: Record<string, { into: string; p: number }[]> = {};
    const candy = odds(c => c === 'Rare Candy');
    for (const x of new Set([...kept, ...Object.keys(pool)])) {
      const from = evolvesFrom(k, x);
      if (!from && !basicOf(k, x)) continue;
      const px = odds(c => c === x);
      if (from) (evolve[from] ??= []).push({ into: x, p: px });
      const basic = basicOf(k, x);
      if (basic && (pokemon(x)?.st === 2 || k.mons[x]?.candyFrom)) (evolve[basic] ??= []).push({ into: x, p: px * candy });
    }
    return { gust: odds(isGust), switch: odds(isSwitch), energy, evolve };
  };
  const planKey = (c: Candidate) => c.plan.filter(p => !/^Bench /.test(p.text)).map(p => plainStep(p.text)).join('|');
  const keys = new Set<string>();
  const shortlist = cands.map(c => { const kept = keptBy(hand, c); const board = holding(c.board, kept); return { c, kept, board, one: evalBoard(board, ctx0).total }; }).sort((x, y) => y.one - x.one)
    .filter(x => !keys.has(planKey(x.c)) && !!keys.add(planKey(x.c))).slice(0, inp.top ?? LOOK.top);
  let best: { c: Candidate; score: number } | undefined;
  for (const { c, kept, board } of shortlist) {
    const score = evalDeep(board, ctx0, outs(kept)).total;
    if (!best || score > best.score) best = { c, score };
  }
  return best ? { plan: best.c.plan, highlight: best.c.hl, score: best.score, prizesTaken: best.c.board.prizesTaken, uses: best.c.uses, lines: cands.length } : null;
}

/** Internals exposed for scenario tests. */
export const __test = {
  generate, evalDeep, evalBoard, spreadVariants, escapeOdds, switchOdds, oppDisruption, oppTopDeck, bestFollowUp, gustOdds, energyOdds, oppCtx, counterVariants, checkup, bestReply, missedKoFloor, onlyAttacker,
  abilityDraws, knownPrizes, neededBy, copiesLeft, prizesAfter, withUnshown, withAttach, lossFrom, clawTakes, bestTake, publicView, cloneSide, promotedAfterKo,
  searchVariants, benchVariants, afterBench, paysRetreat, reasonFor,
};
