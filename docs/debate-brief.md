# Debate brief: "best move" policy for a Pokemon TCG Live battle-review app

## Product
A mobile-first web app (React + TypeScript, runs fully in the browser, no server). The user pastes the text
Battle Log exported from Pokemon TCG Live. The app replays the game on a mat, chess-review style, and for each
of the USER's turns shows what the "engine" thinks the best play was, with labels like Best / Good / Inaccuracy /
Mistake, plus a one-sentence reason a human player can understand.

## What the policy can know (hard constraints)
- Only what the log says. Lines look like:
  "Turn # 3 - Avin's Turn", "Avin drew Ultra Ball.", "Opp drew a card.", "Avin played Ralts to the Bench.",
  "Avin attached Basic Psychic Energy to Kirlia in the Active Spot.", "Avin evolved Ralts to Kirlia on the Bench.",
  "Avin's Gardevoir ex used Miracle Force on Opp's Iron Valiant ex for 220 damage.", "Opp's Cleffa was Knocked Out!",
  "Avin took 2 Prize cards.", "Opp retreated Manaphy to the Bench.", "- Avin discarded Basic Psychic Energy."
- The user's own draws are named (so we can reconstruct the user's hand fairly well); the opponent's draws are hidden.
- NO card database at runtime (network may be unavailable). We do not know HP, attack costs, attack damage,
  weakness, abilities, or trainer effects, EXCEPT what the log reveals (observed attack damage, KO thresholds:
  damage at KO >= HP, which attacks a Pokemon has used). A small hand-written table of very common staples
  (e.g. Rare Candy, Ultra Ball, Nest Ball, Boss's Orders, Professor's Research, Iono, Switch) is acceptable.
- Prize value can be guessed from names ("ex"/"V" = 2, "VMAX"/"Mega ... ex" = 3, otherwise 1).
- Optionally the user pastes their 60-card decklist.
- Must run instantly in a phone browser (target < 200 ms per turn analysed), deterministic, explainable.

## Kaggle reference (PTCG-ABC competition, Pokemon Co. + Kaggle, 2026)
- Official sample agent: rule-based priority scores per option (Ability 30000, play Pokemon 20000, Evolve 9000+energy,
  attach energy ~8000, Boss's Orders 3200 only if attack plan has a target, Retreat 2000 only if plan needs a different
  attacker, Attack 1000). Attack planner enumerates attacker x attack x target; target value =
  prizes*1000 + energies*150 + tools*100 + stage bonus + HP; non-KO scaled by damage/HP; +50000 if it takes the last prize.
- Lesson from a competitor blog: "priority is not value" (attacking is most valuable but ends the turn, so it goes last),
  and greedy per-action choices fail when they ignore the whole turn (e.g. shuffling away the Supporter you needed).
- Search/RL: IS-MCTS with determinization + PPO self-play (pointer network over legal options) exist; one team's ladder
  showed a scripted pilot (880 TrueSkill mu) beating their own search agent (660) and RL+MCTS (580). No clear winner.

## Positions
- A "Priority scorer": rule-based per-action priorities + attack/target planner, closest to the official sample.
- B "Whole-turn evaluator": enumerate plausible action sequences for the turn (beam search) and score the resulting
  board with a static evaluation function (prize race, KO threats both ways, energy/evolution development, bench, hand).
- C "Determinized sampler": sample the hidden information (opponent hand, prizes) consistent with the log, simulate
  the opponent's likely reply (do they KO us next turn?) and score candidate turns by average outcome (IS-MCTS-lite).
