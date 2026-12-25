# INFINITE

A first-person exploration game for the browser. You are not exploring an infinite world. You are exploring a world that keeps rebuilding itself around what you remember of it.

There are no enemies, objectives or timers. Everything (terrain, buildings, trees, textures, sound) is generated from a seed while you play; there are no downloaded assets apart from two open-licensed fonts (Jost and Cormorant Garamond).

## Run it

Needs Node 22 or newer.

```bash
npm install
```

```bash
npm run dev
```

Production build, written to `dist/`:

```bash
npm run build
```

```bash
npm run preview
```

`npm run build:single` writes the whole game as one HTML file to `dist-single/`.

## Controls

| | |
|---|---|
| W A S D | Walk |
| Mouse | Look (drag if the browser refuses to capture the pointer) |
| Shift | Sprint |
| Space | Jump |
| E | Interact |
| J | Journal |
| Esc or P | Pause |
| F3 | Performance monitor |

## Deploy

The game is a static site with relative paths, so any static host works.

**Netlify.** Import the repository and set *Base directory* to `infinite`. `netlify.toml` supplies the rest (`npm run build`, publish `dist`). Or drag `dist/` onto the Netlify dashboard.

**Cloudflare Pages.** Import the repository, set *Root directory* to `infinite`, build command `npm run build`, output directory `dist`, and add the environment variable `NODE_VERSION=22`.

Both read `public/_headers` for caching and a content security policy.

## How it is put together

| Folder | Role |
|---|---|
| `src/core` | Seeded random numbers, noise, shared types |
| `src/world` | Biomes, terrain, buildings, interiors; runs in Web Workers and is a pure function of seed, position and recorded changes |
| `src/engine` | WebGL 2 renderer: materials, vegetation, water, shadows, lighting, post-processing |
| `src/graphics` | Presets, hardware detection, adaptive quality |
| `src/player` | Input, collision, movement |
| `src/director` | What the player has seen, and what the world does about it |
| `src/interact`, `src/audio`, `src/save` | Things to read, synthesised sound, IndexedDB saves |
| `src/game` | One session of play, doors, passages |
| `src/ui`, `src/state` | React interface, Zustand store |

Interiors are separate spaces joined to buildings by bent corridors. Both ends of a corridor are identical, so the step from one to the other cannot be seen, and a door can lead anywhere.

## Tests

```bash
npm test
```

```bash
npm run build && npm run e2e
```

The browser tests need Playwright, which is not a dependency of the game (`npm i -D playwright && npx playwright install chromium`). Run one suite by name: `npm run e2e play`. Suites: `play`, `persist`, `stream`, `ui`, `presets`, `nostorage`, `fallback`.

Add `?debug` to the address to get `window.__infinite` in the console.
