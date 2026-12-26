# Ignition Energy lasts one turn and provides 3 on an Evolution Pokémon

Ignition Energy is discarded at the end of the turn, so a line that attaches it gets nothing for next turn: no ready
attacker, no Energy in play. On an Evolution Pokémon it provides 3 Colorless Energy, so one pays for Talonflame ex's
Talon Hunt; it counted as 1 everywhere, and the engine never offered that attack. Attack costs, Retreat Costs, attacks
that count attached Energy and the replay's check of which copy could attack all count it the same way (energyOn in
cards.ts). The discard is applied to the player's own board and the engine's lines alike. Cards placed before a
draw, partway through the turn, keep it: the attack after the draw can still use it.
