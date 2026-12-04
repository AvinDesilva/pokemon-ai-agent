"""Stage 3 (docs/solver-aws.md): AlphaStar-style league bookkeeping, independent of any simulator or learner.

The league holds frozen snapshots of past agents plus three kinds of learning agents:
- main agents (one per deck archetype here), which play the whole league with prioritised fictitious self-play
  (PFSP), and sometimes themselves;
- main exploiters, which only play the current main agents, and are reset to the starting policy once they beat them;
- league exploiters, which play the whole league with PFSP and are sometimes reset.
A learning agent is snapshotted into the league every `snapshot_every` games (AlphaStar used a time budget or a
win-rate threshold; a game count is simpler and cheap to change).

The actors call `league.match(learner)` to get an opponent and `league.record(a, b, result)` after each game.
"""
from __future__ import annotations

import random
from dataclasses import dataclass, field

MAIN, MAIN_EXPLOITER, LEAGUE_EXPLOITER, FROZEN = "main", "main_exploiter", "league_exploiter", "frozen"


@dataclass
class Player:
    id: str
    kind: str
    deck: str
    checkpoint: str
    games: int = 0
    parent: str | None = None
    next_snapshot: int = 0  # games at which the next snapshot is due (0: after `snapshot_every` games)


@dataclass
class League:
    snapshot_every: int = 2000
    self_play_share: float = 0.35
    exploiter_reset_win_rate: float = 0.7
    prior_games: float = 2.0  # pseudo-games at 50 % so a new pairing doesn't read as 0 % or 100 %
    rng: random.Random = field(default_factory=random.Random)
    players: dict[str, Player] = field(default_factory=dict)
    results: dict[tuple[str, str], list[float]] = field(default_factory=dict)  # (a, b) -> [a's wins, games]

    # ---- membership ----
    def add(self, p: Player) -> Player:
        self.players[p.id] = p
        return p

    def learners(self) -> list[Player]:
        return [p for p in self.players.values() if p.kind != FROZEN]

    def _of(self, *kinds: str) -> list[Player]:
        return [p for p in self.players.values() if p.kind in kinds]

    # ---- results ----
    def record(self, a: str, b: str, result: float) -> None:
        """result: 1 if a won, 0 if b won, 0.5 for a draw."""
        for x, y, r in ((a, b, result), (b, a, 1 - result)):
            w = self.results.setdefault((x, y), [0.0, 0.0])
            w[0] += r
            w[1] += 1
        for pid in {a, b}:  # a self-play game counts once
            self.players[pid].games += 1

    def win_rate(self, a: str, b: str) -> float:
        w, n = self.results.get((a, b), [0.0, 0.0])
        return (w + 0.5 * self.prior_games) / (n + self.prior_games)

    # ---- matchmaking ----
    @staticmethod
    def pfsp_weight(win_rate: float, mode: str = "hard") -> float:
        """AlphaStar's weightings: 'hard' (1-p)^2 favours opponents we lose to; 'variance' p(1-p) favours even games."""
        return (1 - win_rate) ** 2 if mode == "hard" else win_rate * (1 - win_rate)

    def _pfsp(self, learner: Player, pool: list[Player], mode: str = "hard") -> Player:
        pool = [p for p in pool if p.id != learner.id] or [learner]
        weights = [self.pfsp_weight(self.win_rate(learner.id, p.id), mode) + 1e-6 for p in pool]
        return self.rng.choices(pool, weights=weights)[0]

    def match(self, learner_id: str) -> Player:
        learner = self.players[learner_id]
        if learner.kind == MAIN:
            if self.rng.random() < self.self_play_share:
                return self.rng.choice(self._of(MAIN))
            return self._pfsp(learner, self._of(FROZEN, MAIN_EXPLOITER, LEAGUE_EXPLOITER))
        if learner.kind == MAIN_EXPLOITER:
            mains = self._of(MAIN)
            target = self.rng.choice(mains)
            # Against a main agent it can't beat yet, practise on that agent's past snapshots instead.
            if self.win_rate(learner.id, target.id) < 0.1:
                past = [p for p in self._of(FROZEN) if p.parent == target.id]
                if past:
                    return self._pfsp(learner, past, "variance")
            return target
        if learner.kind == LEAGUE_EXPLOITER:
            return self._pfsp(learner, self._of(FROZEN))
        raise ValueError(f"{learner_id} is frozen and doesn't learn")

    # ---- snapshots and resets ----
    def due_snapshot(self, learner_id: str) -> bool:
        p = self.players[learner_id]
        # A threshold, not an exact multiple: a learner's count also rises in other learners' matches, so it can step
        # past a multiple between checks.
        return p.kind != FROZEN and p.games >= (p.next_snapshot or self.snapshot_every)

    def snapshot(self, learner_id: str, checkpoint: str) -> Player:
        p = self.players[learner_id]
        sid, n = f"{p.id}@{p.games}", 1
        # After a reset the count starts again, so an id can come round twice: never replace an older snapshot.
        while sid in self.players:
            n += 1
            sid = f"{p.id}@{p.games}.{n}"
        p.next_snapshot = p.games + self.snapshot_every
        snap = Player(id=sid, kind=FROZEN, deck=p.deck, checkpoint=checkpoint, parent=p.id)
        return self.add(snap)

    def should_reset(self, learner_id: str) -> bool:
        """A main exploiter resets once it beats every main agent; a league exploiter resets at random (25 %)."""
        p = self.players[learner_id]
        if p.kind == MAIN_EXPLOITER:
            mains = self._of(MAIN)
            return bool(mains) and all(self.win_rate(p.id, m.id) >= self.exploiter_reset_win_rate for m in mains)
        if p.kind == LEAGUE_EXPLOITER:
            return self.rng.random() < 0.25
        return False

    def reset(self, learner_id: str, initial_checkpoint: str) -> None:
        p = self.players[learner_id]
        p.checkpoint = initial_checkpoint
        p.games = 0
        p.next_snapshot = 0
        for key in [k for k in self.results if learner_id in k]:
            del self.results[key]
