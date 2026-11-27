# Round 1 openings (condensed by moderator)

## A: Priority scorer
Rebuild state from log (hand from named draws, board, energy, HP floor = largest damage survived, KO proves damage >= HP).
Pick attack plan first (attacker x observed attack x target; target value = prizes*1000 + energy*150 + tools*100 + stage + hpFloor;
non-KO scaled by dmg/hp; +50000 last prize). Score other actions against the plan with a fixed table (ability 30000, play basic 20000,
evolve 9000, attach-to-planned 8500, Boss 3200 only if target benched, retreat 2000 only if attacker benched, attack 1000) plus 3
sequencing rules (search before shuffle-draw, hand-discarding Supporter last, attack last). Labels from a checklist of failed checks
(missed KO, missed last prize, missed attach, missed evolution, wrong sequencing, left 2-prizer open when could wall) with points;
Best 0 / Good <500 / Inaccuracy <2000 / Mistake. Cap at "Good" when user did something the engine can't model.
Critique: B searches over states it invents (no card text), its eval is as hand-tuned as A's but less readable. C samples from a deck
never seen; "will they KO us" = compare opp max observed damage vs our remaining HP, a single feature.
Weakness: greedy; misses whole-turn plans (holding Iono, setting up for 2 turns).

## B: Whole-turn evaluator
Beam search (width 12, depth 8) over canonical turn sequences (develop -> draw/search -> attach -> reposition -> attack) using known
hand cards; unknown trainers = pass. Static eval terms: prizeLead 180, koNow 250, exposure -120 (opp best observed dmg >= our active HP
lower bound) * prize value, readyNext 90 (attackers powered per observed costs), evoLine 40, benchDepth 15, benchLiab -30 (benched
2-prizers bossable), handRes 12, supporterUnused -25. Labels by relative delta (Best <=5%, Good <=15%, Inaccuracy <=35%, Mistake >35%
or missed KO / last prize). Reason = term with largest gap. Cap at Inaccuracy when state uncertain.
Critique: A ranks actions not turns; its priority constants have no value meaning so thresholds are arbitrary. C's sampled opponent
reply needs the card DB we don't have; B's exposure term covers "do they KO us next turn".
Weakness: hand-tuned weights; beam may miss lines relying on unknown trainer effects.

## C: Determinized sampler
B's turn generator + 64 sampled "worlds" of interpretable binary features (opp has gust? energy drop? evolves?) using hypergeometric
odds from copies seen and opp hand size. One-ply greedy opp reply with observed damage (stage defaults otherwise), HP from KO evidence
or stage defaults. Score = mean P(win) from a prize-race table. Common random numbers, seeded by log hash. Labels in win-prob points
(Best <0.02, Good <0.05, Inaccuracy <0.12, Mistake >=0.12); cap at Good if within 2 std errors. Reasons cite world split
("In 70% of plausible opponent hands, Boss's Orders on benched Kirlia takes 2 prizes").
Critique: A's priorities give no comparable gap; B's fixed penalties treat 10% and 90% gust risk the same.
Weakness: false precision from priors early game; biggest build. Fallback to B-style eval before opp reveals an attacker.
