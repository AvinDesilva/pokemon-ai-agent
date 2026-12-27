# Poffin can find a Pokémon that attacks this turn

a search Item that puts Basic Pokémon onto the Bench (Buddy-Buddy Poffin, Nest Ball, Hop's Bag) may now find another
Basic than the user took, when that Pokémon can attack this turn. Before, the engine's lines only used the Pokémon the log
showed, so on turn 1 Poffin for Budew, a retreat and Itchy Pollen was never considered. The target must be in the user's
deck list (or, without one, shown earlier in the game) and not known to be a Prize card. Which Pokémon is best to set up is
still not judged: only lines that attack with what they found are added, and none on a turn the opponent's last attack or their
Active Pokémon's Ability (Oceanic Curse, Daunting Gaze) stops Items.
