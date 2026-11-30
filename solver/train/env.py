"""The environment interface self-play needs (docs/solver-aws.md, stages 2-3), kept apart from any one simulator.

Battle Review's own engine replays logs and plans one turn; it can't play whole games, so self-play runs on a
simulator behind this interface. The first candidate is CABT, the engine of the Kaggle Pokémon TCG AI Battle Challenge
(a Python package `cg` over a closed C++ library). Its licence for use outside the competition must be confirmed
before using it here; nothing from it is vendored in this repository.

A CABT adapter would map:
- `reset(deck_a, deck_b)`  -> cg.game.battle_start with two 60-card deck lists (card ids from the competition's CSV)
- `observe(player)`        -> cg.api.to_observation_class(obs_dict): obs.current (board, hands, discard, prize counts)
                              and obs.select (context, options, minCount, maxCount)
- `legal(player)`          -> obs.select.option; an action is a list of option indices, minCount..maxCount long
- `step(action)`           -> cg.game.battle_select
- `result()`               -> cg.game.battle_finish
`encode` then turns an observation into the network's input. Keep it shared with the app's request encoding
(src/solver/encode.ts) where the two overlap, so a value fitted in self-play can also score Battle Review's lines.
"""
from __future__ import annotations

from typing import Any, Protocol, Sequence


class Env(Protocol):
    def reset(self, deck_a: Sequence[str], deck_b: Sequence[str], seed: int | None = None) -> None: ...

    def to_act(self) -> int | None:
        """The player (0 or 1) who must choose now, or None once the game is over."""

    def observe(self, player: int) -> Any:
        """What `player` may know now: hidden cards (their opponent's hand, both decks, Prize cards) are absent."""

    def legal(self, player: int) -> tuple[Sequence[Any], int, int]:
        """The options to choose from, and how few and how many of them to choose."""

    def step(self, choice: Sequence[int]) -> None: ...

    def result(self) -> float | None:
        """1 if player 0 won, 0 if player 1 won, 0.5 for a draw, None while the game goes on."""


def play(env: Env, agents: Sequence[Any], deck_a: Sequence[str], deck_b: Sequence[str], seed: int | None = None, max_steps: int = 5000) -> tuple[float, list[tuple[int, Any, Sequence[int]]]]:
    """Plays one game. agents[i](observation, legal) returns option indices. Returns the result and the trajectory."""
    env.reset(deck_a, deck_b, seed)
    traj: list[tuple[int, Any, Sequence[int]]] = []
    for _ in range(max_steps):
        p = env.to_act()
        if p is None:
            break
        obs = env.observe(p)
        choice = agents[p](obs, env.legal(p))
        traj.append((p, obs, choice))
        env.step(choice)
    r = env.result()
    return (0.5 if r is None else r), traj
