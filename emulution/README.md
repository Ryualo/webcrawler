# Emulution

An artificial-life world of blob creatures. Their bodies, senses and brains evolve by birth, mutation and death. It runs in the browser, on desktop and phone, and works offline after the first visit.

This is a rebuild of the original Python game, which is kept in `legacy/`. [docs/AUDIT.md](docs/AUDIT.md) explains what was kept and what was replaced.

## Run it

You need Node 22.18 or later.

```bash
npm install
```

```bash
npm run dev
```

## Publish it on Netlify

Connect the repository and set **Base directory** to `emulution`. `netlify.toml` supplies the rest. Any other static host works too: run `npm run build` and upload `dist/`. Only the optional vault needs Netlify.

## Play

- **Zoom in** and the map turns into a 3D landscape. **2D** and **3D** switch by hand.
- **Tap a creature** to see its life, genes and mind. Keep it in your collection or export it.
- **Shape the world:** feed, raise and dig land, enrich soil, start hazards, release creatures.
- **Worlds are shareable.** The same world code gives the same land.
- **Speed** goes up to 60×. If the device cannot keep up, the panel shows the speed it reaches.

## Your data

| | |
|---|---|
| `.emulution` | A whole world. It continues exactly where it was saved |
| `.gene` | One creature's inheritance |
| `generation_history.json` | The original game's vault; imports directly |

Worlds save automatically in the browser, and the previous version is kept in case the newest is damaged. Browsers can delete stored data, so export what matters to you. The optional vault syncs between devices with a random key. Data is encrypted before it leaves the device, and **a lost key cannot be recovered**.

## Check it

| Command | |
|---|---|
| `npm test` | engine, files and vault |
| `npm run build && npm run test:browser` | the built app in Chromium (needs Playwright, which is not a dependency) |
| `npm run experiments` | the experiments, about five minutes |
| `npm run bench` | engine speed |

- [Architecture and decisions](docs/ARCHITECTURE.md)
- [Experiments: what evolves here and what does not](docs/EXPERIMENTS.md)
- [Benchmarks](docs/BENCHMARKS.md)

## Limits

- It has not been deployed to Netlify yet. The vault was tested with a stand-in for Netlify's storage.
- It was tested in Chromium with software rendering, including phone-sized screens. Real phones, graphics cards, Firefox and Safari were not tested.
- Calls between creatures carry some information, but we found no sign that listeners use it.
- Remembering places and learning did not measurably help creatures that were already well evolved.
