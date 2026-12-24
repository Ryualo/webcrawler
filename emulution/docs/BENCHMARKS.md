# Benchmarks

Machine: one cloud Xeon core, Node 22.24, no graphics card. Repeat with `npm run bench` (engine) and `npm run build && npm run bench:graphics` (graphics, in Chromium).

## Engine

| Organisms | Per step (median) | Organism updates per second | Highest speed | Core used at 1× |
|---|---|---|---|---|
| 25 | 0.09 ms | 236,000 | 945× | 0.1% |
| 100 | 0.32 ms | 302,000 | 302× | 0.3% |
| 200 | 0.60 ms | 269,000 | 135× | 0.7% |
| 400 | 1.80 ms | 218,000 | 54× | 1.8% |
| 800 | 2.27 ms | 338,000 | 42× | 2.4% |
| 1,600 | 5.08 ms | 313,000 | 20× | 5.1% |

Throughput stays between 218,000 and 338,000 updates per second from 25 to 1,600 organisms, so cost grows roughly in line with the population and not with its square. The worlds above 600 organisms are larger, which makes them less crowded; this is why 800 does better than 400.

### Compared with the original

| | Original | New | |
|---|---|---|---|
| Organisms | 24.7 | 25 | |
| Organism updates per second | 1,900–2,100 | 236,000 | about 115× |
| Work for one second of world time at 1× | 713–785 ms | 1.1 ms | about 700× |

The two do not do the same work. The original updates 60 times per second in Python with 12 inputs; the new engine updates 10 times per second in JavaScript with 42 inputs, memory and learning. Part of the second ratio comes from taking fewer steps.

### Other figures

| | |
|---|---|
| One brain evaluation (2,088 weights) | 3.1 µs |
| State of 400 organisms | 4.1 MB |
| Saved world with 400 organisms | 2.5 MB; 154 ms to write, 38 ms to open |
| Engine memory after 5 and after 55 minutes of world time | 12.5 and 12.8 MB |
| Page memory before and after 20 more minutes at 60× | 6.5 and 6.7 MB |

Light mode, where organisms think half as often, supported 205 living organisms against 164 in the same four worlds, without extinctions.

## Graphics

**These figures come from software rendering on the processor.** They compare the levels with each other. They do not predict the frame rate of a phone or a graphics card, and we had neither to test on. The view is 1280 × 720 and every frame waits until drawing has finished.

| Quality | Organisms | 2D, whole world | 2D, close | 3D | 3D triangles |
|---|---|---|---|---|---|
| Low | 100 | 78 ms | 91 ms | 65 ms | 255,000 |
| Low | 1,000 | 97 ms | 120 ms | 86 ms | 315,000 |
| Medium | 100 | 207 ms | 192 ms | 138 ms | 720,000 |
| Medium | 1,000 | 189 ms | 197 ms | 166 ms | 887,000 |
| High | 100 | 308 ms | 392 ms | 357 ms | 1,335,000 |
| High | 1,000 | 353 ms | 394 ms | 408 ms | 1,581,000 |

- Preparing a frame takes 0.1 to 1.6 ms of processor time at every level. The rest is drawing.
- The 3D view needs 20 to 22 draw calls, for 100 or for 1,000 organisms.
- Ten times as many organisms cost at most a third more per frame.
- Low takes roughly a quarter of the time of High.
- Simulation and drawing run in separate threads. In the browser test, 9× speed measured between 8.0× and 9.7× while software rendering kept the frame rate low.

After an edit to the land, updating the 3D scene takes 13 ms on Low and 39 ms on High. Building it again took 48 and 121 ms.

## Download size (compressed)

App 64 KB, 3D view 133 KB, loaded when first needed. The ancestors file is 480 KB before compression.
