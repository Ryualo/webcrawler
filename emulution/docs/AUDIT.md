# Audit of the original project

The original source is kept unchanged in `legacy/`. Everything below comes from reading that source or from running it without a display (`tools/legacy_baseline.py`). The README was not used as evidence.

## What was there

One Python/pygame file, `persistent_evolution.py`, holds the whole game: prey and predator blobs with a small neural network, eight-letter DNA, 22 personality names, terrain, weather, hazards, plants, elite and apex ranks, and a vault of the best genomes on disk. `utils.py` and `plants.py` support it. Five more modules (`environment.py`, `event_system.py`, `achievements.py`, `statistics_analyzer.py`, `config.json`) are never imported by the game.

## What we measured

One core of a cloud Xeon, Python 3.13, pygame 2.6.

| Question | Result |
|---|---|
| Cost of one update | 11.9–13.1 ms with 24.7 organisms on average (two runs) |
| Throughput | 1,900–2,100 organism updates per second |
| Do predators use their brains? | No. With every weight set to zero they moved exactly as before (difference 0.0) |
| Do hungry predators hunt? | They stood still 87% of the time |
| Does DNA mutate at birth? | No: 0 of 27 births changed a letter |
| Do 22 personalities occur? | 3 do. All predators are SCAVENGER; prey are 85% FORAGER and 15% PASSIVE |
| Is movement independent of the frame rate? | No. Distance covered in 3 s was 281 at 15 fps and 44 at 120 fps, a factor of 6.3 |
| Does the vault keep both kinds? | No: 0 predators and 16 prey in three saved generations |

## What reading the code explained

| Finding | Consequence |
|---|---|
| A predator's velocity is overwritten after its network has run | Predator evolution could not affect behaviour |
| "Intelligence" is the mean size of the weights, and it is used to choose who is saved | Selection favoured large numbers, not success |
| Personality compares averages of random weights with fixed thresholds | The averages always land in the same narrow band |
| Every eye ray checks every object | Cost rises with the square of the population |
| Smell reads the wall clock | A paused or slow game smells differently |
| The vault is written when a group has died out | The extinct group is saved as empty |
| The README describes a 5-12-2 network | The code has 12-24-16-2, without bias |
| The network display draws the wrong weight matrix as its output layer | The picture did not show the real brain |

## What was kept

- Blobs, blue flowering plants, hunters against grazers, one food web.
- The network: a 12-24-16-2 brain sits exactly inside the new one. A test compares outputs with values recorded from the original.
- The eight DNA letters, now a neutral marker by which organisms recognise relatives.
- All 22 personality names, now read from what an organism does. A test shows that all of them can occur.
- Elite and apex, with the original thresholds as the entry condition. An organism must also have offspring and be in the top 15% or 3% of recent lives of its kind.
- The five-minute weather cycle, the three hazards, terrain modifiers, seed dispersal, and reseeding half from saved genomes and half fresh.
- Achievements and written analysis, which existed but were never connected.
- Old vault files: `generation_history.json` imports directly, and the 16 supplied genomes load.

## What was replaced, and why

| Replaced | By | Reason |
|---|---|---|
| Python and pygame | TypeScript in the browser | The brief asks for a web app that works offline on phones |
| Objects in lists | Typed arrays and spatial grids | Throughput; see [BENCHMARKS.md](BENCHMARKS.md) |
| Updates tied to frames | Fixed steps of 0.1 s in a worker | The same evolution at every frame rate |
| Selection by weight size | Birth and death, plus a gene bank scored by lifetime success | Selection has to act on behaviour |
| Hand-written predator movement | The brain drives both kinds | Otherwise hunting cannot evolve |
| One JSON file on disk | Checksummed files and transactional saves with a previous copy | An interrupted write could destroy the vault |

## Plan that followed

1. **Intelligence and evolution:** engine, brain, senses, memory, learning, genetics, then experiments with controls.
2. **Performance, graphics and world:** world generator, 2D renderer, quality levels, file formats, benchmarks.
3. **Web, 3D and persistence:** interface, 3D view, offline use, saves, optional sync, deployment files.
