# WORLDWALK

A 3D world explorer for the browser. Spin the globe, find an address, pick a building, rebuild it and its surroundings from open map data, then walk through it floor by floor.

It needs no account, API key or server.

**Interiors are simulated.** Open data almost never records what is inside a building. Rooms, doors and furniture are generated from the outline, the use and the number of floors, and are labelled as simulated on screen and in exported files.

## Start

Node 22 or later.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173. Without an internet connection, open **Projects** and choose a stored place: real map data for four neighbourhoods ships with the app.

`npm run build` type-checks and writes a static site to `dist/`. `npm run preview` serves it.

## Use

1. **Search** for a place, address or coordinates, or drag the globe.
2. **Click a building** to see what is on record about it, or use **Select an area** and draw a rectangle.
3. **Open in 3D** rebuilds it with its surroundings.
4. **Look inside** cuts it open at a floor. **Edit plan** opens the drawing board. **Walk in** takes you through the door.
5. **Projects** saves everything in this browser, or as a file. **Export** writes GLB.

| | Desktop | Touch |
|---|---|---|
| Walk | W A S D or arrow keys, Shift to run | Left stick |
| Look | Drag, or click to capture the mouse | Drag |
| Zoom | Wheel | Pinch |
| Doors, lifts | E, or click | Tap |
| Change floor | `[` and `]`, or the floor list | Floor list |
| Leave | Esc | Stop walking |

Stairs can be climbed on foot.

## What is real and what is not

Every value carries its origin, shown by a word and a line style:

| Mark | Meaning |
|---|---|
| Recorded | In the source dataset |
| Derived | Computed from recorded values, or a machine estimate from aerial images |
| Assumed | A default, which you can change in Settings |
| Edited | Set by you |

Interiors have one of three labels: **simulated** (generated), **contributed** (mapped, drawn or uploaded by someone) and **verified** (a reviewer compared it with the building and said how). Editing a verified interior turns it back into a contributed one, and an imported file cannot declare itself verified.

## Data

| Source | Used for | Licence |
|---|---|---|
| [Overture Maps](https://overturemaps.org) | Buildings, streets, water, trees | ODbL |
| OpenStreetMap through Overpass | Buildings if Overture fails or you prefer it; mapped indoor rooms | ODbL |
| Photon, then Nominatim | Search | ODbL |
| AWS Terrain Tiles | Elevation | Mixed open licences |
| EOX Sentinel-2 cloudless 2016, NASA GIBS, USGS, OSM tiles | Optional base maps | CC BY 4.0, open, public domain, ODbL |
| Natural Earth, GeoNames | Offline names and borders | Public domain, CC BY 4.0 |

No Google data or imagery is used. If one source fails, the app tries the next, says which one it used, and falls back to bundled names for search. Results are cached in the browser.

Overpass, Photon and Nominatim are volunteer-run and meant for light use. Requests to them are spaced out and Nominatim never receives keystrokes, but a site with many visitors should run its own copies; set the addresses as shown in [`.env.example`](.env.example).

## Uploads and privacy

The Library takes floor plan images, GLB/GLTF, OBJ, PLY and STL models or scans, and indoor GeoJSON. Everything stays in the browser. **Nothing is ever published by the app.** Images are redrawn on import, which removes hidden location data.

To pass an item on, someone other than its author has to approve it against a checklist (rights, no people or personal details, right building, and consent of the residents for homes). Then it can be exported as a package with its licence. Changing the item withdraws the approval. Project files leave uploads out unless you turn that on.

This is a local workflow, not access control: whoever uses the browser can type any reviewer name. A public library would need a server with accounts.

## Quality

The app starts with a guess from the graphics chip, memory and cores, then measures frame times. If frames are slow it lowers resolution first, then moves from High to Balanced to Low. Screen size alone never counts as a sign of a fast device. Settings has a manual choice.

Without WebGL you get a 2D map, building details and the plan editor. A lost graphics context is rebuilt with your work intact.

## Tests

```bash
npm test
```

```bash
npx playwright install chromium
```

```bash
npm run build && npm run test:e2e
```

- **Unit and component tests** (Vitest) cover coordinates, footprints, heights, floor generation, room placement, collision, model export, layout rules, quality switching, provider failures and saving. One of them walks through generated buildings step by step and checks that every room can be reached, stairs included.
- **Browser tests** (Playwright) run the production build with the network stubbed, at desktop, tablet and phone size.
- **Live tests** use the real services: `npm run test:live` and `npm run test:e2e:live`. Behind a proxy, add `NODE_USE_ENV_PROXY=1`.

### What has been tested on real hardware

None of it yet. All browser tests ran in headless Chromium with software graphics. "Tablet" and "phone" are Chromium with an iPad's and an iPhone's screen size and touch input; they are not Safari. Frame rates on real graphics chips, Safari, Firefox and physical phones still need checking.

## Deploy

`dist/` is a static site for any host.

- Under a sub-path, build with `WORLDWALK_BASE=/path/ npm run build`.
- Serve over HTTPS: browsers require it for location access.
- Files in `assets/` have content hashes and can be cached for good. Do not cache `index.html`.
- A content security policy must allow `blob:` workers, WebAssembly, and connections to the data sources above.

## Structure

| Module | Where |
|---|---|
| GlobeEngine, FlatMap, BasicMap | `src/map` |
| GeographicSearch, GeographicDataProvider, BuildingDataProvider | `src/data` (`geocoding.ts`, `service.ts`, `providers.ts`) |
| TerrainEngine | `src/terrain` |
| BuildingReconstructionEngine | `src/reconstruction` |
| ProceduralInteriorEngine | `src/interior` |
| InteriorNavigationEngine | `src/navigation` |
| SceneEngine, AssetManager | `src/scene` |
| RenderingQualityManager | `src/quality` |
| LocalStorageManager | `src/storage` |
| ImportExportManager | `src/io` |
| ResponsiveInterface | `src/ui` (`layout.ts`) |
| Wiring | `src/app/controller.ts` |

To add a building source, implement `BuildingDataProvider` and register it in `src/app/services.ts`.

## Known limits

- The ground in the 3D scene is flat, even on hills. The globe shows terrain.
- Rooms follow straight walls. Curved and strongly slanted buildings get rooms trimmed to their outline.
- Facades are generated. Windows and doors do not match the real ones unless an entrance is mapped.
- Uploaded models can be placed and seen, but you can walk through them.
- Up to about 3 km² can be rebuilt at once.
- Coverage varies: many buildings have only an outline.
