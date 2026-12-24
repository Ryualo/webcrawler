# Experiments

`npm run experiments` repeats all of this in about five minutes on four cores. Seeds are fixed and raw results are in `experiments/results/`. Brackets hold 95% bootstrap intervals; an interval that contains 0 is reported as "no clear difference".

"Ancestors" are 40 genomes bred with this engine that ship with the game. "Food per second" is measured on clones placed in unfamiliar worlds without births or deaths, so differences come from the genes, or from learning there.

## Short answers

| Question | Answer |
|---|---|
| Do organisms develop different strategies? | **Yes, between individuals.** Activity, restlessness and idleness are inherited |
| Can behavioural specialisation emerge? | **Bodies specialise by climate. We found no clear behavioural specialisation by climate** |
| Does cooperation sometimes improve survival? | **Yes, slightly.** Sharers beat non-sharers in direct competition |
| Can organisms retain useful experiences? | **They retain them. Usefulness is shown for short-term memory and for learning in untrained minds, not for remembered places** |
| Do environments produce different outcomes? | **Yes.** 10 of 28 traits differ between climates; chance would give 1.4 |
| Can less intelligent organisms succeed? | **Alone, yes, in all four climates tested. Against full brains, no** |
| Is the simulation stable over many generations? | **Yes:** 213–266 generations without an extinction, but diversity falls by 37–50% |
| Can weaker hardware keep up? | **The simulation, yes. Graphics on real devices were not measured;** see [BENCHMARKS.md](BENCHMARKS.md) |

## 1. Does selection improve behaviour?

Random founders evolved for 15 minutes of world time, in six worlds. In the control world the parent of each birth was drawn at random. Brains were then compared in identical bodies.

| Food per second | Founders | Random parents | Selected |
|---|---|---|---|
| Whole organism | 0.63 | 1.81 | 2.47 |
| Brain only | 0.69 | 2.00 | 2.69 |

Selection beats the control by 34% for brains alone (+0.69 [0.37, 1.06]). The control improves too, because starving organisms still die there. Its gain is therefore not pure drift, and the 34% is a cautious estimate of the effect of selection.

This shows better foraging. It does not show intelligence in a wider sense.

## 2. What does each ability contribute?

The same ancestors in 24 worlds, with one ability switched off.

| Without | Plenty of food | Little food |
|---|---|---|
| Hidden layers | −39% | −35% |
| Short-term memory (recurrent links) | −18% | −19% |
| Eyes | −15% | −17% |
| Remembered places | no clear difference | no clear difference |
| Learning | no clear difference | no clear difference |
| Hearing | no clear difference | no clear difference |
| Sharing | no clear difference | no clear difference |

## 3. Does learning within a lifetime help?

The same genomes with learning on and off, in 48 worlds, measured after a learning period.

- Untrained random minds: **+14%** food (+0.15 [0.09, 0.21]).
- Evolved ancestors: no clear difference (−1%, [−0.32, 0.11]).

Learning helps minds that do not yet know what to do. Once evolution has built the behaviour in, it adds nothing we can measure.

## 4. Direct competition

Half of a population lacks one ability; both halves share a world for six minutes. Twenty worlds. A share above 0.5 means that the ability pays for itself.

| Ability | Final share | |
|---|---|---|
| Hidden layers | 0.99 | clear advantage |
| Sharing food | 0.57 | advantage |
| Hearing | 0.52 | no clear difference |
| Remembered places | 0.50 | no clear difference |
| Learning | 0.45 | no clear difference |

## 5. Climates

Six climates with three populations each, all from the same ancestors, for 15 minutes of world time. Ten traits differ at p < 0.05: smell, climate preference, jaw, outcrossing, swimming, colour tone, feelers, flagella, hearing and brood size. The number of hunters per grazer ranges from 0.13 (arid) to 0.35 (temperate).

## 6. Are strategies inherited?

Grazers from 18 populations were placed in identical bodies in two unfamiliar worlds, with learning off. The table compares each genome's behaviour in the two worlds.

| Behaviour | Correlation | Shuffled control |
|---|---|---|
| Idleness | 0.87 | −0.07 |
| Activity | 0.84 | −0.04 |
| Restlessness | 0.75 | 0.05 |
| Foraging | 0.24 | 0.00 |
| Sociality | 0.14 | −0.02 |

Aggression and caution stayed at zero because this test has no hunters. No behaviour differed clearly between climates.

## 7. Cooperation and communication

Twenty worlds in four climates.

- Food sharing is common: 56 to 1,377 gifts per minute per 100 organisms.
- It is **not** aimed at relatives. Receivers were as related to the giver as anyone the giver met (+0.005 [−0.018, 0.025]). An earlier run with eight worlds had suggested otherwise; the larger sample does not support it.
- One call is 16% stronger near hunters (+0.023 [0.014, 0.032]).
- Listeners do not turn in response (correlations from −0.02 to 0.07). Calls carry some information, but we found no sign that anyone uses it. **This is not communication yet.**

## 8. Simple organisms

Populations without hidden layers, remembered places or learning lived alone in four climates. After ten minutes all eight were alive, with 96 to 260 organisms.

## 9. Long runs

Fifty minutes of world time each.

| Climate | Generations | Grazers | Mean hunters | Diversity | Extinctions |
|---|---|---|---|---|---|
| Temperate | 244 | 81–224 | 44 | 0.179 → 0.112 | 0 |
| Archipelago | 266 | 58–191 | 49 | 0.170 → 0.102 | 0 |
| Arid | 245 | 64–224 | 22 | 0.193 → 0.097 | 0 |
| Volcanic | 213 | 72–211 | 7 | 0.165 → 0.088 | 0 |

A rescue rule adds newcomers when a group is close to collapse. It supplied 63 of 2,636 births in the volcanic world, where hunters are scarce, and at most 4 elsewhere. The player can switch it off.

## Not tested

Territorial behaviour, coordinated movement of groups, collective defence and competition between groups. The engine allows them, but we have no evidence for them.
