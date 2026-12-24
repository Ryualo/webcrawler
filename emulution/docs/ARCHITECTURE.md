# Architecture

```
src/engine/   the simulation. No DOM, no rendering, no clock, no network. Runs in Node and in a worker.
src/host/     runs the engine in a worker: speed, pause, commands, snapshots
src/render/   2D (WebGL2) and 3D (three.js, loaded when first needed) views of the same snapshot
src/ui/       menus, panels, inspector, charts
src/persist/  IndexedDB saves, files, optional vault, service worker
netlify/      the vault function, the only server code; the game works without it
```

Dependencies point one way: the engine imports nothing from the other folders.

## Decisions

**Fixed time.** The world advances in steps of 0.1 s. The host decides how many steps to run and the screen interpolates between them. A test gets the same world, bit for bit, at 15, 30, 60 and 144 fps. If a device cannot keep up with the chosen speed, the host reports the speed it reaches; work does not pile up.

**Determinism.** The engine has its own random generator and its own sine, exponential and tanh, because browsers may round these differently. A seed is therefore meant to give the same world everywhere. We confirmed this for repeated runs and loaded saves in Node; Firefox and Safari were not tested. One terrain checksum is pinned in a test: changing the generator would break shared world codes, so it must be deliberate.

**Memory layout.** Every property is one typed array indexed by slot, allocated once and reused. Neighbours, food and scents are found through grids rebuilt by counting sort.

**Brain.** 42 inputs, 24 and 16 hidden neurons, 12 outputs, plus direct input-to-output links; 2,088 weights. Four outputs return as inputs on the next thought. We chose a fixed shape over structural evolution (NEAT) because every brain then has the same layout and cost. The direct links let simple organisms work without using the hidden layers.

**Scheduling.** Each organism thinks every second step, spread by id. Light mode uses every fourth step.

**Memory and learning.** An organism can remember a few places for food and danger; genes set how long. Learning adjusts three motor outputs by reward. These changes are stored apart from the genome and never inherited; a test checks this.

**Genetics.** 28 traits of one byte, four letters each, after the eight-letter marker: 120 letters. Crossover takes whole neurons from one parent, so a working neuron is not torn apart. Mutation strength and preference for crossover are genes.

**No scripted cooperation.** Giving food, calling and breeding are outputs of the brain. Nothing rewards sharing or calling directly.

**One world, two views.** Both renderers draw the same snapshot. Zooming in fades to 3D and then tilts the camera. Terrain edits change the existing 3D scene instead of rebuilding it.

**Graphics quality** changes rendering only. On first start the app times each level, waits for the GPU, and recommends one. The player can override it. Adaptive resolution lowers the pixel count before anything else.

**Files.** `.gene` is readable JSON; traits are stored by name, so later versions can add traits. `.emulution` is the complete state, compressed. Both carry a version and a checksum. A damaged file is refused as a whole.

**Saves.** A save and the copy it replaces are written in one transaction. If the newest copy is damaged, the previous one opens.

**Vault instead of accounts.** Sync uses a random key made on the device. The key yields a storage address and an encryption key, so the server holds only encrypted data and needs no email or password. A lost key cannot be recovered.

## Considered and not built

| Idea | Why not | Alternative in place |
|---|---|---|
| Structural evolution (NEAT) | Brains of different shapes cost more per thought; no measured need | Fixed shape with direct links |
| Simulation on the GPU | Software rendering and older phones would lose the simulation itself | Worker with typed arrays |
| Email accounts | Needs personal data and a user database | Vault key |
| Shared live worlds | Needs a game server | World codes, `.emulution` files, vault |
